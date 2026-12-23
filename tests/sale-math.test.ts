import { describe, expect, it } from 'vitest'
import { today } from '@/lib/config'
import { parseMoney } from '@/lib/format'
import { allocate, priceSale, type SellableBatch } from '@/lib/sale-math'

const batch = (o: Partial<SellableBatch>): SellableBatch =>
  ({ id: 1, expiryDate: '2030-01-01', quantity: 10, unitsPerPack: 10, packCost: 1000, packPrice: 2000, ...o })
const NOW = '2029-06-15'

describe('allocate', () => {
  it('takes the soonest expiry first, whatever order batches arrived in', () => {
    const taken = allocate([batch({ id: 1, expiryDate: '2031-01-01' }), batch({ id: 2, expiryDate: '2029-07-01', quantity: 4 })], 6, NOW)
    expect(taken.map((t) => [t.batch.id, t.quantity])).toEqual([[2, 4], [1, 2]])
  })
  it('sells on the expiry date but not after it', () => {
    expect(allocate([batch({ expiryDate: NOW })], 1, NOW)).toHaveLength(1)
    expect(() => allocate([batch({ expiryDate: '2029-06-14' })], 1, NOW)).toThrow('Only 0 in stock')
  })
  it('reports how much is available when short', () => {
    expect(() => allocate([batch({ quantity: 3 })], 5, NOW)).toThrow('Only 3 in stock and in date, but 5 requested')
  })
  it.each([0, -1, 1.5])('rejects quantity %s', (n) => {
    expect(() => allocate([batch({})], n, NOW)).toThrow('whole number')
  })
})

describe('priceSale', () => {
  it('prices loose units from an awkward pack price without drift', () => {
    const b = batch({ packPrice: 2275 }) // 227.5 per tablet
    expect(priceSale([{ batch: b, quantity: 10, taxBps: 0 }], 0).total).toBe(2275)
    expect(priceSale([{ batch: b, quantity: 3, taxBps: 0 }], 0).total).toBe(683)
  })
  it('extracts tax from the discounted price', () => {
    const r = priceSale([{ batch: batch({ packPrice: 11500 }), quantity: 10, taxBps: 500 }], 1000)
    expect(r).toMatchObject({ subtotal: 11500, total: 10500, tax: 500 })
  })
  it('spreads any discount exactly, never beyond a line', () => {
    const items = [1, 333, 7, 1001].map((p, id) => ({ batch: batch({ id, packPrice: p, unitsPerPack: 1 }), quantity: 1, taxBps: 0 }))
    for (let d = 0; d <= 1342; d++) {
      const { lines } = priceSale(items, d)
      expect(lines.reduce((a, l) => a + l.discount, 0)).toBe(d)
      expect(lines.every((l) => l.discount >= 0 && l.discount <= l.gross)).toBe(true)
    }
  })
  it('rejects a discount above the bill', () => {
    expect(() => priceSale([{ batch: batch({}), quantity: 1, taxBps: 0 }], 201)).toThrow('more than the bill')
  })
})

it('parses money without floats', () => {
  expect(['12', '12.5', '0.07', '19.99'].map(parseMoney)).toEqual([1200, 1250, 7, 1999])
  expect(['', '-1', '1.234', '1e3', 'abc'].map(parseMoney)).toEqual([null, null, null, null, null])
})

it('uses the pharmacy time zone for today', () => {
  const old = process.env.PHARMACY_TIMEZONE
  process.env.PHARMACY_TIMEZONE = 'Pacific/Auckland'
  expect(today(new Date('2029-01-01T20:00:00Z'))).toBe('2029-01-02')
  if (old === undefined) delete process.env.PHARMACY_TIMEZONE
  else process.env.PHARMACY_TIMEZONE = old
})
