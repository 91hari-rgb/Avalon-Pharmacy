import { backupWarning, lastDue, type Plan, type Run } from '@/lib/backup-plan'
import { describe, expect, it } from 'vitest'
import { billPages, debitNotePages, PAGE_LINES, wrap, type BillText } from '@/lib/bill-text'
import { financialYear, isDay, parseExpiry, today } from '@/lib/dates'
import { isGstin, parseHalfRate, parseRate, showHalf, taxInside, taxOnTop } from '@/lib/gst'
import { parseImport } from '@/lib/import'
import { parseMoney } from '@/lib/money'
import { displayRows, toCsv } from '@/lib/reports'
import { pickFrom, whereIs } from '@/lib/place'
import { readScanQuantity } from '@/lib/scan'
import { parseAbha } from '@/lib/abha'
import { allocate, parseDiscount, priceSale, type SellableBatch } from '@/lib/sale-math'

const batch = (o: Partial<SellableBatch>): SellableBatch =>
  ({ id: 1, expiryDate: '2030-01-01', quantity: 10, unitsPerPack: 10, packPrice: 2000, cost: 1000, receivedQuantity: 10, ...o })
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
  it.each([0, -1, 1.5])('rejects quantity %s', (n) => expect(() => allocate([batch({})], n, NOW)).toThrow('whole number'))
})

describe('priceSale', () => {
  it('prices loose tablets and rounds the bill to the rupee', () => {
    const r = priceSale([{ batch: batch({ packPrice: 2275 }), quantity: 3, taxBps: 0 }], 0)
    expect(r).toMatchObject({ subtotal: 683, roundOff: 17, total: 700 })
  })
  it('takes GST out of the discounted price', () => {
    expect(priceSale([{ batch: batch({ packPrice: 11500 }), quantity: 10, taxBps: 500 }], 1000)).toMatchObject({ total: 10500, tax: 500 })
  })
  it('spreads any discount exactly, never beyond a line', () => {
    const items = [1, 333, 7, 1001].map((p, id) => ({ batch: batch({ id, packPrice: p, unitsPerPack: 1 }), quantity: 1, taxBps: 0 }))
    for (let d = 0; d <= 1342; d++) {
      const { lines } = priceSale(items, d)
      expect(lines.reduce((a, l) => a + l.gross - l.net, 0)).toBe(d)
      expect(lines.every((l) => l.net >= 0 && l.net <= l.gross)).toBe(true)
    }
  })
  it('rejects a discount above the bill', () => {
    expect(() => priceSale([{ batch: batch({}), quantity: 1, taxBps: 0 }], 201)).toThrow('more than the bill')
  })
})

describe('GST', () => {
  it('always splits evenly into CGST and SGST', () => {
    for (let n = 0; n < 3000; n += 7) expect([taxInside(n, 500) % 2, taxOnTop(n, 1800, false) % 2]).toEqual([0, 0])
    expect(taxInside(10500, 500)).toBe(500)
    expect([taxOnTop(10000, 500, false), taxOnTop(10000, 500, true)]).toEqual([500, 500])
  })
  it('checks the GSTIN check character', () => {
    expect(isGstin('27AAPFU0939F1ZV')).toBe(true)
    expect(['27AAPFU0939F1ZA', '72AAPFU0939F1ZV', '27AAPFU0939F1Z', ''].map(isGstin)).toEqual([false, false, false, false])
  })
})

it('reads dates the way they are written in a shop', () => {
  expect(['06/27', '2/2028', '12-26', '13/27', '0627', ''].map(parseExpiry)).toEqual(['2027-06-30', '2028-02-29', '2026-12-31', null, null, null])
  expect([financialYear('2027-03-31'), financialYear('2027-04-01'), financialYear('2099-12-01')]).toEqual(['26-27', '27-28', '99-00'])
  expect(today(new Date('2027-01-01T19:00:00Z'))).toBe('2027-01-02')
  expect([isDay('2027-02-28'), isDay('2027-02-30')]).toEqual([true, false])
})

it('parses money without floats', () => {
  expect(['12', '12.5', '0.07', '19.99'].map(parseMoney)).toEqual([1200, 1250, 7, 1999])
  expect(['', '-1', '1.234', '1e3', 'abc'].map(parseMoney)).toEqual([null, null, null, null, null])
})

it('stops names running as formulas in an exported file', () => {
  const csv = toCsv([{ title: 'T', columns: [['Name', 'text'], ['Amount', 'money']], rows: [['=1+1', -150], ['A "b", c', 5]] }])
  expect(csv).toContain(`"'=1+1","-1.50"`)
  expect(csv).toContain('"A ""b"", c","0.05"')
})

describe('parseImport', () => {
  const head = 'name,manufacturer,hsn,gst,schedule,units_per_pack,batch,expiry,units,cost,mrp,price\n'
  it('reads quoted cells, Windows line endings and a spreadsheet’s UTF-8 mark', () => {
    const r = parseImport(`\uFEFF${head}"Dolo, 650",Micro,3004,5,,15,B1,06/27,30,20.50,30,\r\n\r\n`)
    expect(r.errors).toEqual([])
    expect(r.rows).toMatchObject([{ name: 'Dolo, 650', taxBps: 500, schedule: 'none', expiryDate: '2027-06-30', units: 30, packCost: 2050, packMrp: 3000, packPrice: 3000 }])
  })
  it('says which row and column is wrong', () => {
    const r = parseImport(`${head}A,,30,5,,10,B,06/27,1,1,1,1\nB,,3004,12,Z,10,B,13/27,1.5,x,1,1`)
    expect(r.errors.join('\n')).toMatch(/Row 2.*HSN[\s\S]*Row 3.*gst[\s\S]*Row 3.*schedule[\s\S]*Row 3.*expiry[\s\S]*Row 3.*cost[\s\S]*Row 3.*units/)
  })
  it('names missing columns', () => expect(parseImport('name,hsn\nA,3004').errors[0]).toContain('batch'))
})

it.each(['rate', 'day', 'expiry', 'text'] as const)('labels the total row when the first column is a %s', (kind) => {
  const t = { title: 'T', columns: [['First', kind], ['Amount', 'money']] as [string, 'money'][], rows: [], total: ['Total', 100] }
  expect(displayRows(t).total).toEqual(['Total', '₹1.00'])
  expect(toCsv([t])).toContain('"Total","1.00"')
})

describe('dot matrix bill', () => {
  const item = { name: 'Paracetamol 650 mg extended release tablet with a long name', manufacturer: 'Long Maker Pharmaceuticals', hsn: '30049099', batch: 'BATCH-1234567890', expiry: '06/2028', mrp: 123456789, units: 100000, gst: '18%', discount: 0, amount: 123456789 }
  const bill = (n: number, o = {}): BillText => ({
    shop: { name: 'Shop', address: 'Long address '.repeat(20), ids: 'GSTIN 32AAPFU0939F1Z4  D.L. No. 1, 2' }, title: 'Tax invoice', invoiceNo: 'ABC/26-27/000001', date: '23/12/2026', paidBy: 'Paid by cash',
    people: ['Name: Patient', 'Prescribed by: Doctor'], items: Array.from({ length: n }, (_, i) => ({ ...item, name: `Item${i} ${item.name}` })),
    totals: [['Total', 100], ['Discount', -5], ['Round off', 5], ['TO PAY Rs.', 100]], gst: [5, 18].map((r) => ({ rate: `${r}%`, half: `${r / 2}%`, taxable: 12345678, tax: 1234568 })), billedBy: 'A', ...o,
  })
  it.each([[110, 0], [96, 0], [110, 9999999], [96, 9999999]])('always fits the paper at %i columns with discount %i, and prints every item once', (columns, discount) => {
    for (let n = 1; n <= 40; n++) {
      const b = bill(n)
      const pages = billPages({ ...b, items: b.items.map((i) => ({ ...i, discount })) }, columns)
      expect(pages.flat().join().includes('99999.99')).toBe(discount > 0)
      expect(pages.flat().join('\n')).toContain('CGST 9% 6172.84, SGST 9% 6172.84')
      const all = pages.flat().join('\n')
      expect(Math.max(...pages.flat().map((l) => l.length))).toBeLessThanOrEqual(columns)
      expect(Math.max(...pages.map((p) => p.length))).toBeLessThanOrEqual(PAGE_LINES)
      for (let i = 0; i < n; i++) expect(all.split(`Item${i} `)).toHaveLength(2)
      expect(all.match(/TO PAY/g)).toHaveLength(1)
      expect(all.match(/Continued/g)?.length ?? 0).toBe(pages.length - 1)
      if (pages.length > 1) expect(pages[1].join()).toContain(`Page 2 of ${pages.length}`)
    }
  })
  it('wraps names instead of cutting them, so the strength is never lost', () => {
    expect(wrap('Paracetamol 650 mg', 12)).toEqual(['Paracetamol', '650 mg'])
    expect(wrap('ABCDEFGH', 3)).toEqual(['ABC', 'DEF', 'GH'])
    expect(wrap('', 5)).toEqual([''])
  })
})

describe('scanning while the quantity box has the cursor', () => {
  const code = '8901234567894'
  it.each([
    ['12', code, '1', { kind: 'quantity' }],
    [code, code, '1', { kind: 'again', quantity: '2' }],
    [`5${code}`, code, '1', { kind: 'again', quantity: '6' }],
    ['8909999999999', code, '3', { kind: 'other', quantity: '3' }],
    ['ABC-1', '', '1', { kind: 'other', quantity: '1' }],
    ['', code, '1', { kind: 'other', quantity: '1' }],
    ['4711', '4711', '2', { kind: 'again', quantity: '3' }],
  ] as const)('reads %s', (text, barcode, before, expected) => expect(readScanQuantity(text, barcode, before)).toEqual(expected))
})

it('imports barcodes, and spots ones Excel has shortened', () => {
  const file = (code: string) => `name,hsn,gst,units_per_pack,batch,expiry,units,cost,mrp,barcode\nA,3004,5,10,B,06/27,1,1,1,${code}`
  expect(parseImport(file('8901234567894')).rows[0].barcode).toBe('8901234567894')
  expect(parseImport(file('8.90123E+12')).errors[0]).toContain('shortened')
})

it('says where a batch is and where to pick from', () => {
  const b = { rack: null, quantity: 100, storeRoom: 60 }
  expect(whereIs(b, 'A1')).toBe('Rack A1: 40, store room: 60')
  expect(whereIs({ ...b, rack: 'B2' }, 'A1')).toBe('Rack B2: 40, store room: 60')
  expect(whereIs({ ...b, storeRoom: 100 }, 'A1')).toBe('Store room: 100')
  expect(whereIs({ ...b, storeRoom: 0 }, null)).toBe('Shelf: 100')
  expect([pickFrom(b, 'A1', 40), pickFrom(b, 'A1', 50), pickFrom({ ...b, storeRoom: 100 }, 'A1', 5), pickFrom(b, null, 5)])
    .toEqual(['Rack A1', 'Rack A1, 10 from store room', '5 from store room', ''])
})

it.each([110, 96])('fits debit notes on the paper at %i columns, and prints every item once', (columns) => {
  for (let n = 1; n <= 40; n++) {
    const pages = debitNotePages({
      shop: { name: 'Shop '.repeat(12), address: 'Long address '.repeat(20), ids: 'GSTIN 32AAPFU0939F1Z4' }, no: 'DN/26-27/000001', date: '23/12/2026', supplier: 'Supplier '.repeat(30), reason: 'Recalled: '.repeat(20),
      items: Array.from({ length: n }, (_, i) => ({ name: `Item${i} Paracetamol 650 mg extended release tablet`, theirBill: 'INVOICE-123456789 of 05/12/2026', hsn: '30049099', batch: 'BATCH-1234567890', expiry: '06/2028', units: 100000, gst: '18%', taxable: 123456789, amount: 123456789 })),
      gst: ['GST 5%', 'GST 18%'], taxable: 100, tax: 5, total: 105,
    }, columns)
    const all = pages.flat().join('\n')
    expect(Math.max(...pages.flat().map((l) => l.length))).toBeLessThanOrEqual(columns)
    expect(Math.max(...pages.map((p) => p.length))).toBeLessThanOrEqual(PAGE_LINES)
    for (let i = 0; i < n; i++) expect(all.split(`Item${i} `)).toHaveLength(2)
    expect(all.match(/TOTAL Rs/g)).toHaveLength(1)
  }
})

it.each([['5', 500], ['12.5 %', 1250], ['0.25', 25], ['100', 10000], ['101', null], ['-5', null], ['', null], ['5.125', null]])('reads GST rate %s', (text, bps) => expect(parseRate(text)).toBe(bps))

it.each([['12345678901234', '12-3456-7890-1234'], ['12-3456 7890-1234', '12-3456-7890-1234'], ['Asha.K@ABDM', 'asha.k@abdm'], ['1234567890123', null], ['a@gmail.com', null], ['', null]])('reads ABHA %s', (text, abha) => expect(parseAbha(text)).toBe(abha))
it.each([['', 0], ['20', 2000], ['5%', 505], ['12.5 %', 1263], ['101%', null], ['abc', null]])('reads discount %s', (text, paise) => expect(parseDiscount(text, 10100)).toBe(paise))

describe('backup plan', () => {
  const plan = { frequency: 'daily', time: '20:00', weekday: 6, monthDay: 31 } as Plan
  it.each([
    ['daily', '2026-12-24T19:59', '2026-12-23T20:00'], ['daily', '2026-12-24T20:00', '2026-12-24T20:00'],
    ['weekly', '2026-12-24T21:00', '2026-12-19T20:00'], ['weekly', '2026-12-26T20:01', '2026-12-26T20:00'],
    ['monthly', '2027-03-01T08:00', '2027-02-28T20:00'], ['monthly', '2026-12-24T08:00', '2026-11-30T20:00'],
  ])('%s at %s was last due %s', (frequency, now, due) => {
    expect(lastDue({ ...plan, frequency: frequency as 'daily' }, new Date(`${now}+05:30`))).toEqual(new Date(`${due}+05:30`))
  })
  it('warns when a backup is missing, failed or old', () => {
    const now = new Date('2026-12-24T12:00Z')
    const run = (days: number, o = {}) => ({ fileName: 'a.zip', results: [], error: null, createdAt: new Date(now.getTime() - days * 86_400_000), ...o }) as unknown as Run
    expect(backupWarning(null, [], now)).toContain('No backup')
    expect(backupWarning(null, [run(0, { fileName: 'a.xlsx' })], now)).toContain('No backup')
    expect(backupWarning(null, [run(0, { results: [{ folder: 'a', error: 'x' }] }), run(1)], now)).toContain('did not finish')
    expect(backupWarning(null, [run(1)], now)).toBe('')
    expect(backupWarning(null, [run(3)], now)).toContain('3 days ago')
    expect(backupWarning({ ...plan, enabled: true, frequency: 'weekly' }, [run(7)], now)).toBe('')
  })
})

it.each([['2.5', 500], ['0', 0], ['0.125', 25], ['6.25%', 1250], ['50', 10000], ['50.5', null], ['2.501', null], ['', null], ['x', null]])('reads half a GST rate %s', (text, bps) => {
  expect(parseHalfRate(text)).toBe(bps)
  if (bps !== null) expect(parseHalfRate(showHalf(bps))).toBe(bps)
})
