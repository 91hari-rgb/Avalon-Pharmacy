import { parseExpiry } from './dates'
import { GST_RATES, parseRate } from './gst'
import { parseMoney } from './money'
import { openingRow } from './stock'
import type { z } from 'zod'

export const IMPORT_COLUMNS = ['name', 'manufacturer', 'hsn', 'gst', 'schedule', 'barcode', 'units_per_pack', 'batch', 'expiry', 'units', 'cost', 'mrp', 'price', 'rack', 'store_room'] as const
const OPTIONAL = ['manufacturer', 'schedule', 'barcode', 'price', 'rack', 'store_room']

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [[]]
  let cell = ''
  let quoted = false
  const s = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quoted) {
      if (c !== '"') cell += c
      else if (s[i + 1] === '"') { cell += '"'; i++ } else quoted = false
    } else if (c === '"' && cell === '') quoted = true
    else if (c === ',' || c === '\n') {
      rows.at(-1)!.push(cell.trim())
      cell = ''
      if (c === '\n') rows.push([])
    } else cell += c
  }
  rows.at(-1)!.push(cell.trim())
  return rows
}

/** Turns a spreadsheet of stock into rows, or a list of what to fix. */
export function parseImport(text: string, rates = GST_RATES) {
  const [head, ...body] = parseCsv(text)
  const names = head.map((h) => h.toLowerCase().replace(/\s+/g, '_'))
  const missing = IMPORT_COLUMNS.filter((c) => !OPTIONAL.includes(c) && !names.includes(c))
  if (missing.length) return { rows: [], errors: [`These columns are missing from the first row: ${missing.join(', ')}.`] }

  const rows: z.input<typeof openingRow>[] = []
  const errors: string[] = []
  body.forEach((cells, i) => {
    if (cells.every((c) => c === '')) return
    const get = (c: (typeof IMPORT_COLUMNS)[number]) => cells[names.indexOf(c)] ?? ''
    const say = (what: string) => errors.push(`Row ${i + 2}: ${what}`)
    const money = (c: 'cost' | 'mrp' | 'price', text = get(c)) => {
      const v = parseMoney(text)
      if (v === null) say(`${c} must be an amount like 22.75`)
      return v ?? 0
    }
    const taxBps = parseRate(get('gst')) ?? -1
    if (!rates.includes(taxBps)) say(`gst must be one of ${rates.map((r) => r / 100).join(', ')}. Add others on the GST rates page`)
    const schedule = (get('schedule') || 'none').toUpperCase().replace('NONE', 'none')
    if (!['none', 'H', 'H1', 'X'].includes(schedule)) say('schedule must be H, H1, X or empty')
    // Excel turns long barcodes into 8.90E+12, which loses the last digits.
    if (/^\d+(\.\d+)?e\+?\d+$/i.test(get('barcode'))) say('Excel has shortened the barcode. Format that column as Number with no decimals, then save again')
    const expiryDate = parseExpiry(get('expiry'))
    if (!expiryDate) say('expiry must look like 06/27')
    const row = {
      name: get('name'), manufacturer: get('manufacturer'), hsn: get('hsn'), taxBps, schedule: schedule as 'none', barcode: get('barcode'), rack: get('rack'), storeRoom: Number(get('store_room') || 0),
      unitsPerPack: Number(get('units_per_pack')), batchNo: get('batch'), expiryDate: expiryDate ?? '2000-01-01', units: Number(get('units')),
      packCost: money('cost'), packMrp: money('mrp'), packPrice: money('price', get('price') || get('mrp')),
    }
    const checked = openingRow.safeParse(row)
    if (checked.success) rows.push(row)
    else for (const issue of checked.error.issues) {
      if (issue.path[0] !== 'taxBps' && issue.path[0] !== 'schedule') say(`${String(issue.path[0]).replace(/[A-Z]/g, (x) => `_${x.toLowerCase()}`)}: ${issue.message}`)
    }
  })
  if (!rows.length && !errors.length) errors.push('There are no rows under the headings.')
  return { rows, errors }
}
