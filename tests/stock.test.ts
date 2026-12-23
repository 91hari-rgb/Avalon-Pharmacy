// Runs against a real Postgres, because locking and rollback are what is being tested.
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { addSupplier, customerDues, recordPayment, saveShop, supplierDues } from '@/lib/accounts'
import { addUser, setActive, setPassword, signIn, userForToken } from '@/lib/auth'
import { connect } from '@/lib/db'
import { batches, purchases, sales } from '@/lib/db/schema'
import { getReport, REPORTS, type ReportName } from '@/lib/reports'
import {
  adjustStock, dashboard, getSale, getShop, importOpeningStock, receivePurchase, recordSale, returnSale, returnToSupplier, saveMedicine, searchSellable,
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
  await db.execute(sql`truncate users, shop, medicines, suppliers, customers, purchases, batches, sales, sale_items, sale_returns, sale_return_items,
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
type Line = { medicineId: number; batchNo?: string; expiryDate?: string; packs?: number; freePacks?: number; taxBps?: number; packPrice?: number }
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
    const back = (quantity: number) => returnSale(db, ctx, { saleId: sale.id, refundMethod: 'cash', resellable: true, items: [{ saleItemId: item.id, quantity }] })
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
    const go = () => returnSale(db, ctx, { saleId: sale.id, refundMethod: 'upi', resellable: false, items: [{ saleItemId: item.id, quantity: 10 }] })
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
  await expect(returnToSupplier(db, ctx, { supplierId: 2, items: [{ batchId: 1, quantity: 5 }] })).rejects.toThrow('different supplier')
  await expect(returnToSupplier(db, ctx, { supplierId: 1, items: [{ batchId: 1, quantity: 11 }] })).rejects.toThrow('not that much left')
  expect(await returnToSupplier(db, ctx, { supplierId: 1, items: [{ batchId: 1, quantity: 5 }] })).toMatchObject({ taxable: 500, tax: 25, debitNoteNo: 'DN/29-30/000001' })
  expect((await supplierDues(db)).find((s) => s.party.name === 'Local')!.due).toBe(525)
})

it('tracks customer credit through sale, return and payment', async () => {
  const m = await medicine()
  await receive([{ medicineId: m.id, packs: 2 }])
  await expect(sell([{ medicineId: m.id, quantity: 10 }], 2100, { paymentMethod: 'credit' })).rejects.toThrow('name and phone')
  const sale = await sell([{ medicineId: m.id, quantity: 20 }], 4200, { paymentMethod: 'credit', customerName: 'Asha', customerPhone: '9000000001' })
  const item = (await getSale(db, sale.id))!.items[0].item
  const items = [{ saleItemId: item.id, quantity: 10 }]
  await expect(returnSale(db, ctx, { saleId: sale.id, refundMethod: 'cash', resellable: true, items })).rejects.toThrow('comes off what')
  await returnSale(db, ctx, { saleId: sale.id, refundMethod: 'credit', resellable: true, items })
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
  await returnSale(db, ctx, { saleId: sale.id, refundMethod: 'cash', resellable: true, items: [{ saleItemId: item.id, quantity: 10 }] }) // -1.00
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
  await returnSale(db, ctx, { saleId: sale.id, refundMethod: 'credit', resellable: false, items: [{ saleItemId: 1, quantity: 5 }] })
  await returnToSupplier(db, ctx, { supplierId: 1, items: [{ batchId: 1, quantity: 5 }] })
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
