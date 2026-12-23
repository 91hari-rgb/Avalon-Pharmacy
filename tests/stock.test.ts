// Runs against a real Postgres, because locking and rollback are what is being tested.
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { connect } from '@/lib/db'
import { batches, purchases, saleItems, sales, stockMovements } from '@/lib/db/schema'
import { addMedicine, adjustStock, dashboard, listMedicines, receivePurchase, recordSale, searchSellable } from '@/lib/stock'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('Set TEST_DATABASE_URL to an empty database whose name ends in _test.')
// Every test wipes the tables, so never point this at real data.
if (!new URL(url).pathname.endsWith('_test')) throw new Error('TEST_DATABASE_URL must end in _test.')

const { db, pool } = connect(url)
const NOW = '2029-06-15'

beforeAll(() => migrate(db, { migrationsFolder: 'drizzle' }))
beforeEach(() => db.execute(sql`truncate medicines, suppliers, purchases, batches, sales, sale_items, stock_movements, counters restart identity cascade`))
afterAll(() => pool.end())

const medicine = (o = {}) => addMedicine(db, {
  name: 'Test', unitsPerPack: 10, reorderLevel: 0, taxBps: 0, prescriptionRequired: false, ...o,
})
let invoice = 0
const receive = (lines: { medicineId: number; batchNo?: string; expiryDate?: string; packs?: number }[], no = `S${++invoice}`) =>
  receivePurchase(db, {
    supplierName: 'Supplier', supplierInvoiceNo: no, purchasedOn: NOW,
    lines: lines.map((l) => ({ batchNo: 'B', expiryDate: '2030-01-01', packs: 1, packCost: 1000, packPrice: 2000, ...l })),
  }, NOW)
const sell = (items: { medicineId: number; quantity: number }[], expectedTotal: number, o = {}) =>
  recordSale(db, { requestId: randomUUID(), paymentMethod: 'cash', discount: 0, items, expectedTotal, ...o }, NOW)

/** For every batch, the movement history must add up to the stock on hand. */
async function expectHistoryMatchesStock() {
  const { rows } = await db.execute(sql`
    select b.id from batches b left join stock_movements m on m.batch_id = b.id
    group by b.id having b.quantity <> coalesce(sum(m.quantity), 0)`)
  expect(rows).toEqual([])
}

describe('recordSale', () => {
  it('splits across batches by expiry and records cost, movements and totals', async () => {
    const m = await medicine()
    await receive([{ medicineId: m.id, batchNo: 'LATE', expiryDate: '2031-01-01' }, { medicineId: m.id, batchNo: 'SOON', expiryDate: '2029-07-01' }])
    const sale = await sell([{ medicineId: m.id, quantity: 12 }], 2400)
    expect(sale).toMatchObject({ invoiceNo: 1, total: 2400, soldOn: NOW })
    const left = await db.select().from(batches).orderBy(batches.batchNo)
    expect(left.map((b) => [b.batchNo, b.quantity])).toEqual([['LATE', 8], ['SOON', 0]])
    expect((await db.select().from(saleItems)).map((i) => [i.quantity, i.cost])).toEqual([[10, 1000], [2, 200]])
    await expectHistoryMatchesStock()
  })

  it('leaves nothing behind when a later line is short', async () => {
    const [a, b] = [await medicine({ name: 'A' }), await medicine({ name: 'B' })]
    await receive([{ medicineId: a.id }, { medicineId: b.id }])
    await expect(sell([{ medicineId: a.id, quantity: 5 }, { medicineId: b.id, quantity: 11 }], 3200)).rejects.toThrow('B: Only 10')
    expect(await db.select().from(sales)).toEqual([])
    expect((await db.select().from(batches)).map((x) => x.quantity)).toEqual([10, 10])
    // The failed sale must not use up an invoice number either.
    expect((await sell([{ medicineId: a.id, quantity: 1 }], 200)).invoiceNo).toBe(1)
  })

  it('never oversells when many tills sell the last units at once', async () => {
    const m = await medicine()
    await receive([{ medicineId: m.id }])
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => sell([{ medicineId: m.id, quantity: 3 }], 600)))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3)
    for (const r of results) if (r.status === 'rejected') expect(r.reason.message).toContain('Only 1 in stock')
    expect((await db.select().from(batches))[0].quantity).toBe(1)
    expect((await db.select().from(sales)).map((s) => s.invoiceNo).sort()).toEqual([1, 2, 3])
    await expectHistoryMatchesStock()
  })

  it('does not deadlock when bills list the same medicines in opposite order', async () => {
    const [a, b] = [await medicine({ name: 'A' }), await medicine({ name: 'B' })]
    await receive([{ medicineId: a.id, packs: 10 }, { medicineId: b.id, packs: 10 }])
    const items = [{ medicineId: a.id, quantity: 1 }, { medicineId: b.id, quantity: 1 }]
    await Promise.all(Array.from({ length: 20 }, (_, i) => sell(i % 2 ? items : [...items].reverse(), 400)))
    expect((await db.select().from(batches)).map((x) => x.quantity)).toEqual([80, 80])
  })

  it('bills once when the same request arrives twice, even for the last units', async () => {
    const m = await medicine()
    await receive([{ medicineId: m.id }])
    const requestId = randomUUID()
    const go = () => sell([{ medicineId: m.id, quantity: 10 }], 2000, { requestId })
    const [x, y] = await Promise.all([go(), go()])
    expect(x.id).toBe(y.id)
    expect(await db.select().from(sales)).toHaveLength(1)
  })

  it('says so when a retried bill was edited after it had already been saved', async () => {
    const m = await medicine()
    await receive([{ medicineId: m.id }])
    const requestId = randomUUID()
    await sell([{ medicineId: m.id, quantity: 1 }], 200, { requestId })
    await expect(sell([{ medicineId: m.id, quantity: 2 }], 400, { requestId })).rejects.toThrow('already saved as invoice 1')
  })

  it('counts repeated lines for one medicine together', async () => {
    const m = await medicine()
    await receive([{ medicineId: m.id }])
    await expect(sell([{ medicineId: m.id, quantity: 6 }, { medicineId: m.id, quantity: 6 }], 2400)).rejects.toThrow('12 requested')
  })

  it('refuses expired stock, a changed total, and a missing prescription', async () => {
    const m = await medicine({ prescriptionRequired: true })
    await receive([{ medicineId: m.id }])
    const items = [{ medicineId: m.id, quantity: 1 }]
    await expect(sell(items, 200)).rejects.toThrow('needs a prescription')
    await expect(sell(items, 199, { prescriptionRef: 'Rx1' })).rejects.toThrow('prices changed')
    await expect(recordSale(db, { requestId: randomUUID(), paymentMethod: 'cash', discount: 0, items, expectedTotal: 200, prescriptionRef: 'Rx1' }, '2030-01-02')).rejects.toThrow('Only 0')
    expect((await sell(items, 200, { prescriptionRef: 'Rx1' })).prescriptionRef).toBe('Rx1')
  })
})

describe('receivePurchase', () => {
  it('rejects a repeated supplier invoice without adding stock', async () => {
    const m = await medicine()
    await receive([{ medicineId: m.id }], 'SAME')
    await expect(receive([{ medicineId: m.id }], 'SAME')).rejects.toThrow('already been entered')
    expect(await db.select().from(batches)).toHaveLength(1)
  })
  it('rejects expired goods and unknown medicines, saving nothing', async () => {
    const m = await medicine()
    await expect(receive([{ medicineId: m.id, expiryDate: '2029-06-14' }])).rejects.toThrow('already expired')
    await expect(receive([{ medicineId: m.id }, { medicineId: 999 }])).rejects.toThrow('Choose a medicine')
    expect(await db.select().from(purchases)).toEqual([])
  })
})

it('adjusts stock with a reason but never below zero', async () => {
  const m = await medicine()
  await receive([{ medicineId: m.id }])
  await adjustStock(db, { batchId: 1, change: -4, reason: 'Damaged' })
  await expect(adjustStock(db, { batchId: 1, change: -7, reason: 'Damaged' })).rejects.toThrow('below zero')
  expect((await db.select().from(stockMovements)).at(-1)).toMatchObject({ quantity: -4, reason: 'Damaged' })
  await expectHistoryMatchesStock()
})

it('rejects a duplicate barcode and treats search wildcards as text', async () => {
  await medicine({ barcode: '123' })
  await expect(medicine({ barcode: '123' })).rejects.toThrow('already uses that barcode')
  expect(await searchSellable(db, '%', NOW)).toEqual([])
  expect(await searchSellable(db, '123', NOW)).toHaveLength(1)
})

it('leaves expired units out of available stock and reports today correctly', async () => {
  const m = await medicine({ taxBps: 0, reorderLevel: 5 })
  await receive([{ medicineId: m.id, batchNo: 'A', expiryDate: '2029-07-01' }, { medicineId: m.id, batchNo: 'B' }])
  await sell([{ medicineId: m.id, quantity: 5 }], 900, { discount: 100 })
  const d = await dashboard(db, NOW, '2029-09-13')
  expect(d).toMatchObject({ bills: 1, total: 900, profit: 400, low: [] })
  expect(d.expiring.map((e) => e.batch.batchNo)).toEqual(['A'])
  expect((await listMedicines(db, '2029-08-01'))[0].available).toBe(10)
})
