// Runs against a real Postgres, because locking and rollback are what is being tested.
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { autoBackup, checkFolders, makeBackup, runBackup, sha256, TABLES } from '@/lib/backup'
import { savePlan, succeeded } from '@/lib/backup-plan'
import { restoreZip } from '../scripts/restore-zip'
import { addSupplier, customerByPhone, customerDues, patientByAbha, recordPayment, saveShop, supplierDues } from '@/lib/accounts'
import { addUser, setActive, setPassword, signIn, userForToken } from '@/lib/auth'
import { connect } from '@/lib/db'
import { addRate, applyDueRates, cancelRateChange, changeRate, removeRate, undoRateChange } from '@/lib/gst-changes'
import { listStoreMoves, listStoreRoom, refillShelf } from '@/lib/shelf'
import { discardBill, holdBill, listHeldBills, openHeldBill } from '@/lib/held'
import { cancelOrder, createOrder, getOrder, suggestOrder } from '@/lib/orders'
import { batches, medicines as medicineTable, purchases, sales, storeMoves } from '@/lib/db/schema'
import { getReport, REPORTS, type ReportName } from '@/lib/reports'
import {
  adjustStock, dashboard, findSales, getSale, getShop, getDebitNote, importOpeningStock, listBatches, listRacks, placeBatch, receivePurchase, recordSale, returnSale, returnToSupplier, saveMedicine, searchSellable,
} from '@/lib/stock'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('Set TEST_DATABASE_URL to an empty database whose name ends in _test.')
// Every test wipes the tables, so never point this at real data.
if (!new URL(url).pathname.endsWith('_test')) throw new Error('TEST_DATABASE_URL must end in _test.')

const { db, pool } = connect(url)
const NOW = '2029-06-15'
const ctx = { userId: 1, today: NOW }
const KERALA = '32AAPFU0939F1Z4'
const OUTSIDE = '27AAPFU0939F1ZV'
const setShop = (o = {}) => saveShop(db, { name: 'Shop', address: 'Kozhikode', gstScheme: 'regular', gstin: KERALA, invoicePrefix: 'AP', ...o })

beforeAll(() => migrate(db, { migrationsFolder: 'drizzle' }))
beforeEach(async () => {
  await db.execute(sql`truncate backup_plan, backup_runs, store_moves, gst_changes, held_bills, purchase_orders, purchase_order_items, users, shop, medicines, suppliers, customers, purchases, batches, sales, sale_items, sale_returns, sale_return_items,
    purchase_returns, purchase_return_items, payments, stock_movements, counters restart identity cascade`)
  await db.execute(sql`insert into users (username, name, password_hash, role) values ('t', 'Tester', '00:00', 'owner')`)
  await setShop()
  await addSupplier(db, { name: 'Local', gstin: KERALA, openingBalance: 0 })
  await addSupplier(db, { name: 'Mumbai', gstin: OUTSIDE, openingBalance: 0 })
})
// Whatever a test did, the movement history must add up to the stock on hand.
afterEach(async () => {
  const { rows } = await db.execute(sql`select b.id from batches b left join stock_movements m on m.batch_id = b.id
    group by b.id having b.quantity <> coalesce(sum(m.quantity), 0)`)
  expect(rows).toEqual([])
})
afterAll(() => pool.end())

const medicine = (o = {}) => saveMedicine(db, { name: 'Test', hsn: '3004', unitsPerPack: 10, reorderLevel: 0, taxBps: 500, schedule: 'none', ...o })
let invoice = 0
type Line = { medicineId: number; batchNo?: string; expiryDate?: string; packs?: number; freePacks?: number; taxBps?: number; packPrice?: number; rack?: string; storePacks?: number }
/** Packs cost Rs 10 plus GST and sell for Rs 21 with GST in it. */
const receive = (lines: Line[], printedTotal?: number, o = {}) => {
  const full = lines.map((l) => ({ batchNo: 'B', expiryDate: '2030-01-31', packs: 1, freePacks: 0, packRate: 1000, discountBps: 0, taxBps: 500, packMrp: 2100, packPrice: 2100, ...l }))
  return receivePurchase(db, ctx, {
    supplierId: 1, supplierInvoiceNo: `S${++invoice}`, invoiceDate: NOW, lines: full,
    printedTotal: printedTotal ?? full.reduce((a, l) => a + l.packs * 1000 * (1 + l.taxBps / 10_000), 0), ...o,
  })
}
const sell = (items: { medicineId: number; quantity: number }[], expectedTotal: number, o = {}) =>
  recordSale(db, ctx, { requestId: randomUUID(), paymentMethod: 'cash', discount: 0, items, expectedTotal, ...o })
const stockLeft = async () => (await db.select().from(batches).orderBy(batches.id)).map((b) => b.quantity)
const report = async (name: ReportName) => getReport(name).run(db, { from: NOW, to: NOW, today: NOW }, (await getShop(db))!)

describe('recordSale', () => {
  it('splits across batches by expiry, with GST, cost and a yearly bill number', async () => {
    const m = await medicine()
    await receive([{ medicineId: m.id, batchNo: 'LATE' }, { medicineId: m.id, batchNo: 'SOON', expiryDate: '2029-07-31' }])
    const sale = await sell([{ medicineId: m.id, quantity: 15 }], 3200)
    expect(sale).toMatchObject({ invoiceNo: 'AP/29-30/000001', subtotal: 3150, roundOff: 50, total: 3200, tax: 150 })
    expect(await stockLeft()).toEqual([5, 0])
    expect((await getSale(db, sale.id))!.items.map((i) => [i.batch.batchNo, i.item.quantity, i.item.cost])).toEqual([['SOON', 10, 1000], ['LATE', 5, 500]])
    expect((await recordSale(db, { ...ctx, today: '2030-01-02' }, { requestId: randomUUID(), paymentMethod: 'cash', discount: 0, expectedTotal: 200, items: [{ medicineId: m.id, quantity: 1 }] })).invoiceNo).toBe('AP/29-30/000002')
  })

  it('leaves nothing behind when a later line is short', async () => {
    const [a, b] = [await medicine({ name: 'A' }), await medicine({ name: 'B' })]
    await receive([{ medicineId: a.id }, { medicineId: b.id }])
    await expect(sell([{ medicineId: a.id, quantity: 5 }, { medicineId: b.id, quantity: 11 }], 3400)).rejects.toThrow('B: Only 10')
    expect(await db.select().from(sales)).toEqual([])
    expect(await stockLeft()).toEqual([10, 10])
    expect((await sell([{ medicineId: a.id, quantity: 10 }], 2100)).invoiceNo).toBe('AP/29-30/000001')
  })

  it('never oversells when many tills sell the last units at once', async () => {
    const m = await medicine()
    await receive([{ medicineId: m.id }])
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => sell([{ medicineId: m.id, quantity: 3 }], 600)))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3)
    for (const r of results) if (r.status === 'rejected') expect(r.reason.message).toContain('Only 1 in stock')
    expect((await db.select().from(sales)).map((s) => s.invoiceNo.slice(-1)).sort()).toEqual(['1', '2', '3'])
  })

  it('does not deadlock when bills list the same medicines in opposite order', async () => {
    const [a, b] = [await medicine({ name: 'A' }), await medicine({ name: 'B' })]
    await receive([{ medicineId: a.id, packs: 10 }, { medicineId: b.id, packs: 10 }])
    const items = [{ medicineId: a.id, quantity: 1 }, { medicineId: b.id, quantity: 1 }]
    await Promise.all(Array.from({ length: 20 }, (_, i) => sell(i % 2 ? items : [...items].reverse(), 400)))
    expect(await stockLeft()).toEqual([80, 80])
  })

  it('bills once for a repeated request, and refuses one edited after it was saved', async () => {
    const m = await medicine()
    await receive([{ medicineId: m.id }])
    const requestId = randomUUID()
    const go = () => sell([{ medicineId: m.id, quantity: 10 }], 2100, { requestId })
    const [x, y] = await Promise.all([go(), go()])
    expect(x.id).toBe(y.id)
    await expect(sell([{ medicineId: m.id, quantity: 9 }], 1900, { requestId })).rejects.toThrow('already saved as AP/29-30/000001')
  })

  it('enforces prescription details by schedule', async () => {
    const [h, h1] = [await medicine({ name: 'H', schedule: 'H' }), await medicine({ name: 'H1', schedule: 'H1' })]
    await receive([{ medicineId: h.id }, { medicineId: h1.id }])
    const names = { customerName: 'Patient', doctorName: 'Doctor' }
    await expect(sell([{ medicineId: h.id, quantity: 10 }], 2100)).rejects.toThrow('patient’s and doctor’s names')
    await sell([{ medicineId: h.id, quantity: 10 }], 2100, names)
    await expect(sell([{ medicineId: h1.id, quantity: 10 }], 2100, names)).rejects.toThrow('addresses')
    await sell([{ medicineId: h1.id, quantity: 10 }], 2100, { ...names, customerAddress: 'Here', doctorAddress: 'There' })
    const [register] = await report('schedule')
    expect(register.rows).toEqual([[NOW, 'AP/29-30/000002', 'H1', 'H1', 'B', '2030-01-31', 10, null, 'Patient', 'Here', 'Doctor', 'There']])
  })

  it('charges no GST, and counts it as cost, for a composition shop', async () => {
    await setShop({ gstScheme: 'composition' })
    const m = await medicine()
    await receive([{ medicineId: m.id }])
    expect((await searchSellable(db, 'Test', NOW))[0].taxBps).toBe(0)
    const sale = await sell([{ medicineId: m.id, quantity: 10 }], 2100)
    expect(sale.tax).toBe(0)
    expect((await getSale(db, sale.id))!.items[0].item.cost).toBe(1050)
  })
})

describe('returnSale', () => {
  it('refunds part returns that add up exactly to the bill', async () => {
    const m = await medicine()
    await receive([{ medicineId: m.id }])
    const sale = await sell([{ medicineId: m.id, quantity: 7 }], 1400, { discount: 33 }) // 14.70 - 0.33 = 14.37
    const item = (await getSale(db, sale.id))!.items[0].item
    const back = (quantity: number) => returnSale(db, ctx, { saleId: sale.id, refundMethod: 'cash', resellable: true, reason: 'Not needed any more', items: [{ saleItemId: item.id, quantity }] })
    const notes = [await back(2), await back(2), await back(3)]
    expect(notes.reduce((a, n) => a + n.total, 0)).toBe(1400)
    expect(notes.reduce((a, n) => a + n.tax, 0)).toBe(sale.tax)
    expect(notes[2].creditNoteNo).toBe('CN/29-30/000003')
    await expect(back(1)).rejects.toThrow('Only 0 units')
    expect(await stockLeft()).toEqual([10])
    expect(await dashboard(db, NOW)).toMatchObject({ total: 0, profit: 0 })
  })
  it('does not over-refund when two returns arrive together, and keeps bad stock off the shelf', async () => {
    const m = await medicine()
    await receive([{ medicineId: m.id }])
    const sale = await sell([{ medicineId: m.id, quantity: 10 }], 2100)
    const item = (await getSale(db, sale.id))!.items[0].item
    const go = () => returnSale(db, ctx, { saleId: sale.id, refundMethod: 'upi', resellable: false, reason: 'Expired', items: [{ saleItemId: item.id, quantity: 10 }] })
    const results = await Promise.allSettled([go(), go()])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(await stockLeft()).toEqual([0])
  })
})

describe('receivePurchase', () => {
  it('counts free packs, trade discount and the printed total', async () => {
    const m = await medicine()
    const line = { medicineId: m.id, batchNo: 'b1', expiryDate: '2030-01-31', packs: 10, freePacks: 1, packRate: 1000, discountBps: 1000, taxBps: 500 as const, packMrp: 2100, packPrice: 2000 }
    const p = await receive([line], 9500)
    expect(p).toMatchObject({ taxable: 9000, tax: 450, roundOff: 50, total: 9500, interState: false })
    expect((await db.select().from(batches))[0]).toMatchObject({ batchNo: 'B1', quantity: 110, cost: 9000 })
    await expect(receive([line], 10500)).rejects.toThrow('printed total')
  })
  it('refuses repeats, expired goods, prices above MRP and GST from an unregistered supplier', async () => {
    const m = await medicine()
    await receive([{ medicineId: m.id }], undefined, { supplierInvoiceNo: 'same' })
    await expect(receive([{ medicineId: m.id }], undefined, { supplierInvoiceNo: 'SAME' })).rejects.toThrow('already been entered')
    await expect(receive([{ medicineId: m.id, expiryDate: '2029-06-14' }])).rejects.toThrow('already expired')
    await expect(receive([{ medicineId: m.id, packPrice: 2101 }])).rejects.toThrow('above the MRP')
    const s = await addSupplier(db, { name: 'Small', openingBalance: 0 })
    await expect(receive([{ medicineId: m.id }], undefined, { supplierId: s.id })).rejects.toThrow('no GSTIN')
    await receive([{ medicineId: m.id, taxBps: 0 }], undefined, { supplierId: s.id })
    await expect(receive([{ medicineId: m.id }, { medicineId: 999 }])).rejects.toThrow('Choose a medicine')
    expect(await db.select().from(purchases)).toHaveLength(2)
  })
})

it('sends stock back only to the supplier it came from', async () => {
  const m = await medicine()
  await receive([{ medicineId: m.id }])
  await expect(returnToSupplier(db, ctx, { reason: 'Near expiry', supplierId: 2, items: [{ batchId: 1, quantity: 5 }] })).rejects.toThrow('different supplier')
  await expect(returnToSupplier(db, ctx, { reason: 'Near expiry', supplierId: 1, items: [{ batchId: 1, quantity: 11 }] })).rejects.toThrow('not that much left')
  expect(await returnToSupplier(db, ctx, { reason: 'Near expiry', supplierId: 1, items: [{ batchId: 1, quantity: 5 }] })).toMatchObject({ taxable: 500, tax: 25, debitNoteNo: 'DN/29-30/000001' })
  expect((await supplierDues(db)).find((s) => s.party.name === 'Local')!.due).toBe(525)
})

it('tracks customer credit through sale, return and payment', async () => {
  const m = await medicine()
  await receive([{ medicineId: m.id, packs: 2 }])
  await expect(sell([{ medicineId: m.id, quantity: 10 }], 2100, { paymentMethod: 'credit' })).rejects.toThrow('name and phone')
  const sale = await sell([{ medicineId: m.id, quantity: 20 }], 4200, { paymentMethod: 'credit', customerName: 'Asha', customerPhone: '9000000001' })
  const item = (await getSale(db, sale.id))!.items[0].item
  const items = [{ saleItemId: item.id, quantity: 10 }]
  await expect(returnSale(db, ctx, { saleId: sale.id, refundMethod: 'cash', resellable: true, reason: 'Not needed any more', items })).rejects.toThrow('comes off what')
  await returnSale(db, ctx, { saleId: sale.id, refundMethod: 'credit', resellable: true, reason: 'Not needed any more', items })
  await recordPayment(db, ctx, { party: 'customer', partyId: 1, amount: 1000, method: 'cash', paidOn: NOW })
  expect((await customerDues(db))[0].due).toBe(1100)
  const [cash] = await report('day')
  expect(cash.rows).toEqual([['CASH', 0, 1000, 0, 0, 1000]])
})

it('works out GST across purchases, sales, returns and write-offs', async () => {
  const m = await medicine()
  await receive([{ medicineId: m.id, packs: 10 }]) // GST 5.00 inside Kerala
  await receive([{ medicineId: m.id, packs: 10, batchNo: 'IG', expiryDate: '2031-01-31' }], undefined, { supplierId: 2 }) // IGST 5.00
  const sale = await sell([{ medicineId: m.id, quantity: 50 }], 10500) // GST 5.00
  const item = (await getSale(db, sale.id))!.items[0].item
  await returnSale(db, ctx, { saleId: sale.id, refundMethod: 'cash', resellable: true, reason: 'Not needed any more', items: [{ saleItemId: item.id, quantity: 10 }] }) // -1.00
  await adjustStock(db, ctx, { batchId: 1, change: -20, kind: 'write_off', reason: 'Damaged' }) // 1.00 to give back
  const [estimate, output, input] = await report('gst')
  expect(output.rows).toEqual([[500, 8000, 200, 200]])
  expect(input.rows).toEqual([[500, 20000, 250, 250, 500]])
  expect(estimate.rows).toEqual([['GST collected on sales', 400], ['Less GST paid on purchases', -1000], ['Add credit to give back', 100], ['Estimated credit to carry forward', 500]])
  const [b2c, , , hsn, , docs] = await report('gstr1')
  expect(b2c.rows).toEqual([[500, 8000, 200, 200]])
  expect(hsn.rows).toEqual([['3004', 500, 40, 8000, 200, 200]])
  expect(docs.rows).toEqual([['Bills', 'AP/29-30/000001', 'AP/29-30/000001', 1], ['Credit notes', 'CN/29-30/000001', 'CN/29-30/000001', 1]])
})

it('runs every report, with a value for every column', async () => {
  const m = await medicine()
  await receive([{ medicineId: m.id, packs: 5, expiryDate: '2029-07-31' }])
  const sale = await sell([{ medicineId: m.id, quantity: 10 }], 2100, { customerName: 'Clinic', customerGstin: KERALA, customerPhone: '9000000002', paymentMethod: 'credit' })
  await returnSale(db, ctx, { saleId: sale.id, refundMethod: 'credit', resellable: false, reason: 'Expired', items: [{ saleItemId: 1, quantity: 5 }] })
  await returnToSupplier(db, ctx, { reason: 'Near expiry', supplierId: 1, items: [{ batchId: 1, quantity: 5 }] })
  for (const name of Object.keys(REPORTS) as ReportName[]) {
    for (const t of await report(name)) for (const row of t.rows) expect(row, `${name}: ${t.title}`).toHaveLength(t.columns.length)
  }
})

it('imports opening stock once, all or nothing', async () => {
  const row = { name: 'Dolo 650', hsn: '3004', taxBps: 500 as const, schedule: 'none' as const, unitsPerPack: 15, batchNo: 'x1', expiryDate: '2030-01-31', units: 30, packCost: 2000, packMrp: 3000, packPrice: 3000 }
  await expect(importOpeningStock(db, ctx, [row, { ...row, batchNo: 'x2', packPrice: 3001 }])).rejects.toThrow('Row 3')
  expect(await stockLeft()).toEqual([])
  expect(await importOpeningStock(db, ctx, [row, { ...row, name: 'DOLO 650', batchNo: 'x2' }])).toEqual({ batches: 2, medicines: 1 })
  await expect(importOpeningStock(db, ctx, [row])).rejects.toThrow('already in stock')
  await importOpeningStock(db, ctx, [{ ...row, batchNo: 'x3', barcode: '8901234567894' }])
  expect((await searchSellable(db, '8901234567894', NOW)).map((m) => m.name)).toEqual(['Dolo 650'])
  await expect(importOpeningStock(db, ctx, [{ ...row, name: 'Other', batchNo: 'x4', barcode: '8901234567894' }])).rejects.toThrow('Row 2: barcode')
  const [dolo] = await searchSellable(db, 'dolo', NOW)
  expect(await sell([{ medicineId: dolo.id, quantity: 15 }], 3000)).toMatchObject({ total: 3000 })
})

describe('sign in', () => {
  const add = (username: string) => addUser(db, { username, name: 'N', role: 'cashier', password: 'correct horse' })
  it('accepts the right password, and locks after five wrong ones', async () => {
    await add('anu')
    const { token } = await signIn(db, ' Anu ', 'correct horse')
    expect(await userForToken(db, token)).toMatchObject({ username: 'anu', role: 'cashier' })
    expect(await userForToken(db, 'nonsense')).toBeNull()
    for (let i = 0; i < 5; i++) await expect(signIn(db, 'anu', 'wrong')).rejects.toThrow('Wrong username or password')
    await expect(signIn(db, 'anu', 'correct horse')).rejects.toThrow('Too many')
    await expect(signIn(db, 'nobody', 'x')).rejects.toThrow('Wrong username or password')
  })
  it('signs a person out when they are turned off or their password changes', async () => {
    const [a, me] = [await add('anu'), { id: 1, name: 'T', username: 't', role: 'owner' as const }]
    let { token } = await signIn(db, 'anu', 'correct horse')
    await setPassword(db, a.id, 'another password')
    expect(await userForToken(db, token)).toBeNull();
    ({ token } = await signIn(db, 'anu', 'another password'))
    await setActive(db, me, a.id, false)
    expect(await userForToken(db, token)).toBeNull()
    await expect(signIn(db, 'anu', 'another password')).rejects.toThrow('Wrong')
    await expect(setActive(db, me, 1, false)).rejects.toThrow('your own')
  })
  it('allows only one first owner', async () => {
    await db.execute(sql`truncate users cascade`)
    const go = (username: string) => addUser(db, { username, name: 'N', role: 'owner', password: 'long enough' }, true)
    const r = await Promise.allSettled([go('one'), go('two')])
    expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected'])
  })
})

describe('held bills', () => {
  const nobody = { customerPhone: '', customerName: '', customerAddress: '', customerGstin: '', doctorName: '', doctorAddress: '' }
  const hold = (id: string, medicineId: number, quantity = '10', people = nobody) =>
    holdBill(db, ctx, { id, discount: '', paymentMethod: 'cash', people, lines: [{ medicineId, quantity }] })

  it('keeps a bill as typed until it is charged, without touching stock', async () => {
    const m = await medicine()
    await receive([{ medicineId: m.id }])
    const [a, b] = [randomUUID(), randomUUID()]
    await hold(a, m.id, '')
    await hold(a, m.id)
    await hold(b, m.id, '1', { ...nobody, customerName: 'Asha' })
    expect((await listHeldBills(db)).map((h) => h.label)).toEqual(['Test', 'Asha'])
    expect((await openHeldBill(db, a)).lines).toEqual([{ medicineId: m.id, quantity: '10' }])
    expect(await stockLeft()).toEqual([10])
    await sell([{ medicineId: m.id, quantity: 10 }], 2100, { requestId: a })
    await expect(openHeldBill(db, a)).rejects.toThrow('no longer held')
    await expect(hold(a, m.id)).rejects.toThrow('already saved as AP/29-30/000001')
    await discardBill(db, b)
    expect(await listHeldBills(db)).toEqual([])
  })
  it('stays held when charging it fails', async () => {
    const m = await medicine()
    const id = randomUUID()
    await hold(id, m.id)
    await expect(sell([{ medicineId: m.id, quantity: 10 }], 2100, { requestId: id })).rejects.toThrow('Only 0')
    expect(await listHeldBills(db)).toHaveLength(1)
  })
})

describe('purchase orders', () => {
  it('suggests from sales, stock, reorder level and what is already coming', async () => {
    const [a, b, c, fresh] = [await medicine({ name: 'A' }), await medicine({ name: 'B', reorderLevel: 100 }), await medicine({ name: 'C', reorderLevel: 50 }), await medicine({ name: 'New', reorderLevel: 5 })]
    await receive([{ medicineId: a.id, packs: 7 }, { medicineId: b.id, packs: 10 }])
    await receive([{ medicineId: c.id }], undefined, { supplierId: 2 })
    const sale = await sell([{ medicineId: a.id, quantity: 70 }], 14700) // 70 units over the 7-day minimum is 10 a day
    const ask = async (days: number) => (await suggestOrder(db, 1, days, NOW)).map((s) => [s.name, s.packs])
    expect(await ask(15)).toEqual([['A', 15], ['B', 1], ['New', 1]]) // C comes from the other supplier
    const order = await createOrder(db, ctx, { supplierId: 1, items: [{ medicineId: a.id, packs: 14 }, { medicineId: b.id, packs: 1 }] })
    expect(order.orderNo).toBe('ORDER/29-30/000001')
    expect(await ask(15)).toEqual([['A', 1], ['New', 1]])
    await cancelOrder(db, order.id)
    await expect(cancelOrder(db, order.id)).rejects.toThrow('Only an open order')
    await returnSale(db, ctx, { saleId: sale.id, refundMethod: 'cash', resellable: true, reason: 'Not needed any more', items: [{ saleItemId: 1, quantity: 70 }] })
    expect(await ask(15)).toEqual([['B', 1], ['New', 1]])
  })
  it('is closed once by the invoice it arrives on', async () => {
    const m = await medicine()
    const { id: orderId } = await createOrder(db, ctx, { supplierId: 1, items: [{ medicineId: m.id, packs: 5 }] })
    const lines = [{ medicineId: m.id, packs: 3 }]
    await expect(receive(lines, undefined, { supplierId: 2, orderId })).rejects.toThrow('different supplier')
    expect(await stockLeft()).toEqual([])
    const results = await Promise.allSettled([receive(lines, undefined, { orderId }), receive(lines, undefined, { orderId })])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(await stockLeft()).toEqual([30])
    const o = (await getOrder(db, orderId))!
    expect([o.order.status, o.items[0].packs, o.items[0].arrived]).toEqual(['received', 5, 3])
    await expect(cancelOrder(db, orderId)).rejects.toThrow('Only an open order')
    await expect(createOrder(db, ctx, { supplierId: 1, items: [{ medicineId: m.id, packs: 1 }, { medicineId: m.id, packs: 1 }] })).rejects.toThrow('twice')
    await expect(createOrder(db, ctx, { supplierId: 99, items: [{ medicineId: m.id, packs: 1 }] })).rejects.toThrow('Choose a supplier')
  })
})

it('sorts slow stock by how long it has gone unsold', async () => {
  const on = (day: string) => ({ ...ctx, today: day })
  const row = { hsn: '3004', taxBps: 500 as const, schedule: 'none' as const, unitsPerPack: 10, expiryDate: '2031-01-31', units: 100, packCost: 1000, packMrp: 2000, packPrice: 2000 }
  const names = ['Never sold', 'Sold 60 days ago', 'Sold 59 days ago', 'Slow seller', 'Quick seller', 'Returned']
  await importOpeningStock(db, on('2029-01-01'), names.map((name) => ({ ...row, name, batchNo: 'O' })))
  await importOpeningStock(db, on('2029-05-17'), [{ ...row, name: 'Here 29 days', batchNo: 'N' }])
  await importOpeningStock(db, on('2029-01-01'), [{ ...row, name: 'Expired', batchNo: 'E', expiryDate: '2029-05-31' }])
  const idOf = async (name: string) => (await searchSellable(db, name, '2029-01-01'))[0].id
  const sellOn = async (day: string, name: string, quantity: number) =>
    recordSale(db, on(day), { requestId: randomUUID(), paymentMethod: 'cash', discount: 0, expectedTotal: quantity * 200, items: [{ medicineId: await idOf(name), quantity }] })
  await sellOn('2029-04-16', 'Sold 60', 1)
  await sellOn('2029-04-17', 'Sold 59', 1)
  await sellOn('2029-06-10', 'Slow', 5)
  await sellOn('2029-06-10', 'Quick', 60)
  const back = await sellOn('2029-06-10', 'Returned', 2)
  await returnSale(db, ctx, { saleId: back.id, refundMethod: 'cash', resellable: true, reason: 'Not needed any more', items: [{ saleItemId: (await getSale(db, back.id))!.items[0].item.id, quantity: 2 }] })
  const tables = await report('slow')
  expect(tables.map((t) => t.rows.map((r) => r[0]))).toEqual([['Never sold', 'Returned'], ['Sold 60 days ago'], ['Sold 59 days ago'], ['Slow seller']])
  expect(tables[3].rows[0]).toEqual(['Slow seller', null, '2031-01-31', 5, 95, 9500])
})

describe('where stock is kept', () => {
  const places = async () => (await db.select().from(batches).orderBy(batches.id)).map((b) => [b.rack, b.quantity, b.storeRoom])
  it('records the rack and store room as goods arrive', async () => {
    const m = await medicine()
    await expect(receive([{ medicineId: m.id, packs: 2, storePacks: 3 }])).rejects.toThrow('more packs in the store room')
    await receive([{ medicineId: m.id, packs: 5, rack: 'a1', storePacks: 3 }])
    await receive([{ medicineId: m.id, batchNo: 'C', rack: 'A1' }, { medicineId: m.id, batchNo: 'D', rack: 'Row 2' }])
    expect(await places()).toEqual([[null, 50, 30], [null, 10, 0], ['ROW 2', 10, 0]])
    expect((await searchSellable(db, 'Test', NOW))[0].rack).toBe('A1') // The first rack becomes the usual one
    expect(await listRacks(db)).toEqual(['A1', 'ROW 2'])
    expect((await listBatches(db, { storeRoom: true })).map((r) => r.batch.batchNo)).toEqual(['B'])
    expect((await listBatches(db, { query: 'row 2' })).map((r) => r.batch.batchNo)).toEqual(['D'])
  })
  it('sells from the shelf first, and moves without changing stock', async () => {
    const m = await medicine()
    await receive([{ medicineId: m.id, packs: 5, rack: 'A1', storePacks: 3 }])
    const sale = await sell([{ medicineId: m.id, quantity: 10 }], 2100)
    expect(await places()).toEqual([[null, 40, 30]])
    await sell([{ medicineId: m.id, quantity: 25 }], 5300)
    expect(await places()).toEqual([[null, 15, 15]])
    await returnSale(db, ctx, { saleId: sale.id, refundMethod: 'cash', resellable: true, reason: 'Not needed any more', items: [{ saleItemId: 1, quantity: 10 }] })
    expect(await places()).toEqual([[null, 25, 15]])
    await placeBatch(db, ctx, { batchId: 1, rack: 'B2', storeRoom: 5 })
    expect(await places()).toEqual([['B2', 25, 5]])
    await placeBatch(db, ctx, { batchId: 1, rack: 'a1', storeRoom: 0 })
    expect(await places()).toEqual([[null, 25, 0]])
    await expect(placeBatch(db, ctx, { batchId: 1, rack: 'A1', storeRoom: 26 })).rejects.toThrow('not that many')
  })
})

it('keeps the reason, and never resells what is unsafe', async () => {
  const m = await medicine()
  await receive([{ medicineId: m.id, packs: 5 }])
  const sale = await sell([{ medicineId: m.id, quantity: 10 }], 2100)
  const back = (reason: string, resellable: boolean) => returnSale(db, ctx, { saleId: sale.id, refundMethod: 'cash', resellable, reason, items: [{ saleItemId: 1, quantity: 2 }] })
  await expect(back('Damaged or leaking: wet strip', true)).rejects.toThrow('cannot be sold again')
  await expect(back('Other', true)).rejects.toThrow('Choose a reason')
  await expect(back('Because', false)).rejects.toThrow('Choose a reason')
  await back('Damaged or leaking: wet strip', false)
  await back('Too many given', true)
  await returnToSupplier(db, ctx, { supplierId: 1, reason: 'Near expiry', items: [{ batchId: 1, quantity: 3 }] })
  expect((await db.select().from(batches))[0].quantity).toBe(50 - 10 + 2 - 3)
  const note = (await getDebitNote(db, 'DN-29-30-000001'))!
  expect(note).toMatchObject({ note: { reason: 'Near expiry', total: note.items[0].item.taxable + note.items[0].item.tax }, items: [{ item: { quantity: 3 }, medicine: { id: m.id }, purchase: { supplierId: 1 } }] })
  expect(await getDebitNote(db, 'DN-29-30-000002')).toBeNull()
  const [customers_, suppliers_, off] = await report('returns')
  expect(customers_.rows.map((r) => [r[5], r[6]])).toEqual([['Damaged or leaking: wet strip', 2], ['Too many given', 2]])
  expect(suppliers_.rows.map((r) => [r[5], r[6]])).toEqual([['Near expiry', 3]])
  expect(off.rows.map((r) => [r[3], r[4]])).toEqual([[`Damaged or leaking: wet strip (returned on ${sale.invoiceNo})`, 2]])
})

describe('changing GST rates', () => {
  const change = (o = {}, on = ctx) => changeRate(db, on, { fromBps: 500, toBps: 1200, hsn: '', name: '', except: [], adjustPrices: false, startsOn: NOW, note: '', ...o })
  const rates = async () => (await db.select().from(medicineTable).orderBy(medicineTable.id)).map((m) => m.taxBps)
  const prices = async () => (await db.select().from(batches).orderBy(batches.id)).map((b) => b.packPrice)
  const add = async (name: string, o = {}) => saveMedicine(db, { name, hsn: '3004', taxBps: 500, schedule: 'none', unitsPerPack: 10, reorderLevel: 0, ...o })

  it('uses the new rate on new bills and leaves old ones alone', async () => {
    const m = await add('A')
    await receive([{ medicineId: m.id, packs: 5 }])
    const before = await sell([{ medicineId: m.id, quantity: 10 }], 2100)
    await change()
    const after = await sell([{ medicineId: m.id, quantity: 10 }], 2100)
    expect([before.tax, after.tax]).toEqual([100, 226]) // 21.00 with 5% and with 12% inside
    expect((await getSale(db, before.id))!.items[0].item).toMatchObject({ taxBps: 500, tax: 100 })
    const credit = await returnSale(db, ctx, { saleId: before.id, refundMethod: 'cash', resellable: true, reason: 'Not needed any more', items: [{ saleItemId: 1, quantity: 10 }] })
    expect(credit.tax).toBe(100)
  })
  it('changes only what was picked, and can be undone', async () => {
    await add('A'); await add('B', { hsn: '30049099' }); await add('C', { hsn: '3005' }); await add('D', { taxBps: 1800 })
    const { id } = await change({ hsn: '3004', except: [1] })
    expect(await rates()).toEqual([500, 1200, 500, 1800])
    await expect(change({ hsn: '9999' })).rejects.toThrow('No medicine')
    await undoRateChange(db, id)
    expect(await rates()).toEqual([500, 500, 500, 1800])
    await expect(undoRateChange(db, id)).rejects.toThrow('cannot be undone')
  })
  it('does not undo what was changed again later', async () => {
    const a = await add('A'); await add('B')
    const { id } = await change()
    await saveMedicine(db, { name: 'A', hsn: '3004', taxBps: 1800, schedule: 'none', unitsPerPack: 10, reorderLevel: 0 }, a.id)
    await undoRateChange(db, id)
    expect(await rates()).toEqual([1800, 500])
  })
  it('moves selling prices with the tax, never above MRP, and puts them back', async () => {
    const m = await add('A')
    await receive([{ medicineId: m.id, packs: 1, packPrice: 1050 }, { medicineId: m.id, packs: 1, batchNo: 'C' }])
    const [low, top] = await prices()
    const { id } = await change({ adjustPrices: true })
    expect(await prices()).toEqual([1120, top]) // 10.50 is 10 + 5%, so 11.20. The other is already at its MRP.
    await undoRateChange(db, id)
    expect(await prices()).toEqual([low, top])
    await change({ toBps: 0, adjustPrices: true })
    expect(await prices()).toEqual([1000, Math.round(top / 1.05)])
  })
  it('waits for its date, then starts once even if two people arrive together', async () => {
    await add('A')
    await change({ startsOn: '2029-07-01' })
    await add('Added later')
    await applyDueRates(db, '2029-06-30')
    expect(await rates()).toEqual([500, 500])
    await Promise.all([applyDueRates(db, '2029-07-02'), applyDueRates(db, '2029-07-02')])
    expect(await rates()).toEqual([1200, 1200])
    await expect(cancelRateChange(db, 1)).rejects.toThrow('already started')
    await change({ fromBps: 1200, toBps: 0, startsOn: '2029-08-01' })
    await cancelRateChange(db, 2)
    await applyDueRates(db, '2029-08-02')
    expect(await rates()).toEqual([1200, 1200])
    await expect(change({ fromBps: 1200, toBps: 500, startsOn: '2029-06-01' })).rejects.toThrow('has passed')
  })
  it('keeps the list of rates', async () => {
    await expect(add('A', { taxBps: 1250 })).rejects.toThrow('12.5% is not one of your GST rates')
    await addRate(db, 1250); await addRate(db, 1250)
    expect((await getShop(db))!.gstRates).toEqual([0, 500, 1250, 1800, 4000])
    await add('A', { taxBps: 1250 })
    await expect(removeRate(db, 1250)).rejects.toThrow('still at 12.5%')
    await removeRate(db, 4000)
    await setShop() // Saving the shop details must not reset the list
    expect((await getShop(db))!.gstRates).toEqual([0, 500, 1250, 1800])
  })
})

describe('ABHA', () => {
  it('is kept on the bill, finds the patient again, and never passes to someone else on the same phone', async () => {
    const m = await medicine()
    await receive([{ medicineId: m.id }])
    const buy = (o: object) => sell([{ medicineId: m.id, quantity: 1 }], 200, { customerPhone: '9000000001', ...o })
    const abha = '12-3456-7890-1234'
    expect(await buy({ customerName: 'Asha', customerAddress: 'Here', customerAbha: ' 12345678901234 ' })).toMatchObject({ customerAbha: abha })
    expect(await patientByAbha(db, abha)).toEqual({ name: 'Asha', address: 'Here', phone: '9000000001' })
    expect((await findSales(db, '1234 5678901234')).length).toBe(1)
    await buy({ customerName: 'asha' })
    expect((await customerByPhone(db, '9000000001'))!.abha).toBe(abha)
    expect((await buy({ customerName: 'Balu' })).customerAbha).toBeNull()
    expect((await customerByPhone(db, '9000000001'))!.abha).toBeNull()
    await expect(buy({ customerName: 'Asha', customerAbha: '123' })).rejects.toThrow('14 digits')
    await expect(buy({ customerAbha: abha })).rejects.toThrow('patient’s name')
  })
})

describe('store room to shelf', () => {
  const adds = async () => {
    const [stock, moves] = [await db.select().from(batches).orderBy(batches.id), await db.select().from(storeMoves).orderBy(storeMoves.id)]
    for (const b of stock) expect(moves.filter((v) => v.batchId === b.id).reduce((a, v) => a + v.change, 0)).toBe(b.storeRoom)
    return moves.map((v) => [v.why, v.change, v.left])
  }
  it('records every way stock leaves the store room', async () => {
    const m = await medicine()
    await receive([{ medicineId: m.id, packs: 5, storePacks: 4 }])
    await refillShelf(db, ctx, { batchId: 1, quantity: 10 })
    await sell([{ medicineId: m.id, quantity: 20 }], 4200) // The shelf has exactly 20
    await sell([{ medicineId: m.id, quantity: 5 }], 1100)
    await placeBatch(db, ctx, { batchId: 1, rack: '', storeRoom: 20 })
    await placeBatch(db, ctx, { batchId: 1, rack: 'A1', storeRoom: 20 })
    await placeBatch(db, ctx, { batchId: 1, rack: 'A1', storeRoom: 22 })
    await adjustStock(db, ctx, { batchId: 1, change: -5, kind: 'write_off', reason: 'Expired' })
    expect(await adds()).toEqual([['received', 40, 40], ['refill', -10, 30], ['sold', -5, 25], ['refill', -5, 20], ['put_back', 2, 22], ['removed', -2, 20]])
    expect((await report('storeroom'))[0].rows).toHaveLength(6)
    expect((await listStoreMoves(db, 'nothing like it'))).toEqual([])
  })
  it('never moves more than is there, even when two people move it together', async () => {
    const m = await medicine()
    await receive([{ medicineId: m.id, packs: 2, storePacks: 2 }])
    const done = await Promise.allSettled([1, 2, 3].map(() => refillShelf(db, ctx, { batchId: 1, quantity: 8 })))
    expect(done.filter((d) => d.status === 'fulfilled')).toHaveLength(2)
    await adds()
    await expect(refillShelf(db, ctx, { batchId: 1, quantity: 0 })).rejects.toThrow()
  })
  it('lists shelves at their minimum, soonest expiry first, and skips expired stock', async () => {
    const a = await medicine({ name: 'A', shelfLevel: 15 })
    const b = await medicine({ name: 'B' })
    await receive([
      { medicineId: a.id, batchNo: 'LATE', packs: 5, storePacks: 4 }, { medicineId: a.id, batchNo: 'SOON', expiryDate: '2029-08-31', packs: 3, storePacks: 3 },
      { medicineId: b.id, batchNo: 'B1', packs: 2, storePacks: 1 },
    ])
    expect((await listStoreRoom(db, NOW)).map((r) => [r.batch.batchNo, r.shelf, r.low, r.suggested])).toEqual([['SOON', 10, true, 10], ['LATE', 10, false, 10], ['B1', 10, false, 10]])
    expect((await listStoreRoom(db, '2029-09-01', 'a')).map((r) => r.batch.batchNo)).toEqual(['LATE'])
  })
})

describe('backup and export', () => {
  const at = (text: string) => new Date(`${text}+05:30`)
  const target = url.replace(/[^/]+_test$/, 'avalon_restored_test')
  let dir = ''
  beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'avalon-test-')) })
  afterEach(async () => {
    rmSync(dir, { recursive: true, force: true })
    const { rows } = await db.execute<{ d: string }>(sql`select datname as d from pg_database where datname like 'avalon_restored_test%'`)
    for (const { d } of rows) await db.execute(sql`drop database ${sql.identifier(d)}`)
  })
  const plan = (o = {}) => savePlan(db, { enabled: true, frequency: 'daily', time: '20:00', weekday: 6, monthDay: 1, folders: [path.join(dir, 'one'), path.join(dir, 'two')], ...o })
  const trade = async () => {
    const m = await medicine({ name: '=Odd, "name"\nകേരളം', barcode: '8901234567894' })
    await receive([{ medicineId: m.id, packs: 5, storePacks: 2 }])
    const sale = await sell([{ medicineId: m.id, quantity: 10 }], 2100, { customerName: 'Asha', customerPhone: '9000000001', customerAbha: '12345678901234' })
    await returnSale(db, ctx, { saleId: sale.id, refundMethod: 'cash', resellable: true, reason: 'Not needed any more', items: [{ saleItemId: 1, quantity: 1 }] })
    await returnToSupplier(db, ctx, { supplierId: 1, reason: 'Expired', items: [{ batchId: 1, quantity: 2 }] })
    await recordPayment(db, ctx, { party: 'supplier', partyId: 1, amount: 500, method: 'upi', paidOn: NOW })
    await createOrder(db, ctx, { supplierId: 1, items: [{ medicineId: m.id, packs: 3 }] })
    await holdBill(db, ctx, { id: randomUUID(), discount: '', paymentMethod: 'cash', people: { customerPhone: '', customerName: '', customerAddress: '', customerGstin: '', doctorName: '', doctorAddress: '' }, lines: [{ medicineId: m.id, quantity: '1' }] })
    await changeRate(db, ctx, { fromBps: 500, toBps: 1200, hsn: '', name: '', except: [], adjustPrices: true, startsOn: NOW, note: '' })
  }
  const contents = async (d: typeof db) => Object.fromEntries(await Promise.all(TABLES.filter((t) => t !== 'backup_runs').map(async (t) => [t, (await d.execute(sql`select row_to_json(t)::text as j from ${sql.identifier(t)} t order by 1`)).rows])))

  it('covers every table, so a new one cannot be forgotten', async () => {
    const { rows } = await db.execute<{ t: string }>(sql`select table_name as t from information_schema.tables where table_schema = 'public'`)
    expect(rows.map((r) => r.t).filter((t) => t !== 'sessions').sort()).toEqual([...TABLES].sort())
  })
  it('saves the same file to both folders, and restores to exactly the same data', { timeout: 30_000 }, async () => {
    await trade()
    await plan()
    const run = await runBackup(db, 'manual', 1, at('2029-06-15T20:05'))
    expect(run).toMatchObject({ fileName: 'pharmacy_15_06_2029_20_05.zip', error: null })
    expect(succeeded(run)).toBe(true)
    const [one, two] = ['one', 'two'].map((f) => readFileSync(path.join(dir, f, run.fileName)))
    expect(one.equals(two)).toBe(true)
    expect(readdirSync(path.join(dir, 'one'))).toEqual([run.fileName])
    expect(await restoreZip(one, target)).toBeNull()
    const copy = connect(target)
    try {
      const [a, b] = [await contents(db), await contents(copy.db)]
      for (const t of TABLES.filter((x) => x !== 'backup_runs')) expect(a[t].length, `${t} has test rows`).toBeGreaterThan(0)
      expect(b).toEqual(a)
      // Numbering carries on after the restored rows.
      const m = await saveMedicine(copy.db, { name: 'New', hsn: '3004', unitsPerPack: 1, reorderLevel: 0, taxBps: 500, schedule: 'none' })
      expect(m.id).toBe(2)
      await expect(restoreZip(one, target)).rejects.toThrow('still running')
    } finally { await copy.pool.end() }
    expect(await restoreZip(one, target)).toMatch(/^avalon_restored_test_before_/)
  })
  it('restores a backup from an older version, and refuses damaged or newer ones', { timeout: 30_000 }, async () => {
    await trade()
    const files = unzipSync(await makeBackup(db))
    const about = JSON.parse(strFromU8(files['full-copy/about.json']))
    const drop: Record<string, string[]> = { customers: ['abha'], sales: ['customer_abha'], medicines: ['shelf_level'] }
    for (const [t, columns] of Object.entries(drop)) {
      const lines = strFromU8(files[`full-copy/${t}.jsonl`]).split('\n').map((l) => JSON.stringify(JSON.parse(l), (k, v) => (columns.includes(k) ? undefined : v)))
      files[`full-copy/${t}.jsonl`] = strToU8(lines.join('\n'))
    }
    const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8'))
    const older = { ...about, version: String(journal.entries[5].when), tables: about.tables.filter((t: { name: string }) => !['store_moves', 'backup_plan', 'backup_runs'].includes(t.name)).map((t: { name: string }) => ({ ...t, sha256: sha256(files[`full-copy/${t.name}.jsonl`]) })) }
    const pack = (a: object) => zipSync({ ...files, 'full-copy/about.json': strToU8(JSON.stringify(a)) })
    await restoreZip(pack(older), target)
    const copy = connect(target)
    // The later change that starts store room tracking ran on the restored rows.
    try { expect((await copy.db.select().from(storeMoves)).map((v) => [v.why, v.change])).toEqual([['opening', 20]]) } finally { await copy.pool.end() }
    await expect(restoreZip(pack({ ...older, version: '1' }), target)).rejects.toThrow('newer version')
    await expect(restoreZip(pack(about), target)).rejects.toThrow('damaged')
    await expect(restoreZip(strToU8('no'), target)).rejects.toThrow('not a backup')
  })
  it('says which folder failed and still saves to the other', async () => {
    writeFileSync(path.join(dir, 'file'), '')
    await plan({ folders: [path.join(dir, 'one'), path.join(dir, 'file', 'x')] })
    const run = await runBackup(db, 'manual', 1)
    expect(run.results.map((r) => !!r.error)).toEqual([false, true])
    expect(existsSync(path.join(dir, 'one', run.fileName))).toBe(true)
    await expect(checkFolders([path.join(dir, 'one'), path.join(dir, 'file')])).rejects.toThrow('not a folder')
    await expect(checkFolders(['relative', dir])).rejects.toThrow('full path')
    await expect(checkFolders(['/proc/no-such-drive/x', dir])).rejects.toThrow('plugged in')
    symlinkSync(path.join(dir, 'one'), path.join(dir, 'link'))
    await expect(checkFolders([path.join(dir, 'one'), path.join(dir, 'link')])).rejects.toThrow('same folder')
    await expect(plan({ folders: ['D:\\B', '"d:\\b\\"'] })).rejects.toThrow('must be different')
    await expect(plan({ folders: ['D:\\B', ' '] })).rejects.toThrow('at least two')
  })
  it('runs by itself once when due, catches up later, and retries a failure', async () => {
    await plan()
    await db.execute(sql`update backup_plan set saved_at = '2029-06-15T12:00+05:30'`)
    expect(await autoBackup(db, at('2029-06-15T19:59'))).toBeNull()
    expect(await autoBackup(db, at('2029-06-15T20:00'))).toMatchObject({ trigger: 'auto', createdBy: null })
    expect(await autoBackup(db, at('2029-06-15T20:01'))).toBeNull()
    expect(await autoBackup(db, at('2029-06-17T09:00'))).not.toBeNull() // Closed all of the 16th
    expect(await autoBackup(db, at('2029-06-17T09:01'))).toBeNull()
    writeFileSync(path.join(dir, 'file'), '')
    await db.execute(sql`update backup_plan set folders = ${sql`array[${path.join(dir, 'one')}, ${path.join(dir, 'file')}]`}`)
    expect(succeeded((await autoBackup(db, at('2029-06-17T20:00')))!)).toBe(false)
    expect(await autoBackup(db, at('2029-06-17T20:29'))).toBeNull()
    expect(await autoBackup(db, at('2029-06-17T20:30'))).not.toBeNull()
    await db.execute(sql`update backup_plan set enabled = false`)
    expect(await autoBackup(db, at('2029-06-20T20:00'))).toBeNull()
  })
})
