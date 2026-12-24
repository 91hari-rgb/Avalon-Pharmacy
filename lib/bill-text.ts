// Lays a bill out as plain fixed-width text for a dot matrix printer on continuous paper.
import { plainMoney } from './money'

/** Inches, with the font size that gives 10 or 12 characters to the inch. */
export const PAPERS = {
  'dot-12x6': { label: 'Dot matrix, 12 inches wide × 6 inches high', width: 12, height: 6, columns: 110, points: 12 },
  'dot-10x6': { label: 'Dot matrix, 10 inches wide × 6 inches high', width: 10, height: 6, columns: 96, points: 10 },
} as const
export type DotPaper = keyof typeof PAPERS
export const isDotPaper = (paper: string): paper is DotPaper => Object.hasOwn(PAPERS, paper)

/** Six lines to the inch, leaving two blank lines at each perforation. */
export const PAGE_LINES = 32

export interface BillText {
  shop: { name: string; address: string; ids: string }
  title: string
  invoiceNo: string
  date: string
  paidBy: string
  note?: string
  people: string[]
  items: { name: string; manufacturer: string; hsn: string; batch: string; expiry: string; mrp: number; units: number; gst: string; discount: number; amount: number }[]
  totals: [label: string, amount: number][]
  gst: { rate: string; half: string; taxable: number; tax: number }[]
  billedBy: string
}

/** Breaks at spaces where it can, and inside a word only when the word is too long. */
export function wrap(text: string, width: number): string[] {
  const lines: string[] = []
  let line = ''
  for (let word of text.trim().split(/\s+/)) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line)
      line = ''
    }
    while (word.length > width) {
      lines.push(word.slice(0, width))
      word = word.slice(width)
    }
    line = line ? `${line} ${word}` : word
  }
  return [...lines, line]
}

const bothEnds = (left: string, right: string, width: number) => left.slice(0, width - right.length - 1).padEnd(width - right.length) + right

type Column = [heading: string, width: number, right?: boolean]

interface Sheet {
  left: string[]
  right: string[]
  /** Printed above the table on every page. */
  intro: string[]
  layout: Column[]
  rows: string[][]
  foot: string[]
}

/** Returns pages, each a list of lines no wider than `columns` and no longer than PAGE_LINES. */
function sheetPages(s: Sheet, columns: number): string[][] {
  const row = (cells: string[]) => {
    const wrapped = cells.map((c, i) => wrap(c, s.layout[i][1]))
    return Array.from({ length: Math.max(...wrapped.map((w) => w.length)) }, (_, n) => (
      s.layout.map(([, w, right], i) => (right ? (wrapped[i][n] ?? '').padStart(w) : (wrapped[i][n] ?? '').padEnd(w))).join(' ').trimEnd()
    ))
  }
  const rule = '-'.repeat(columns)
  const items = s.rows.map(row)
  const head = (page: string) => {
    const right = [...s.right, page]
    return [
      ...Array.from({ length: Math.max(s.left.length, page ? 4 : 3) }, (_, i) => bothEnds(s.left[i] ?? '', right[i] ?? '', columns).trimEnd()),
      ...s.intro, rule, ...row(s.layout.map(([h]) => h)), rule,
    ]
  }
  const foot = [rule, ...s.foot]

  // One line is kept for "Continued", so a medicine is never split across the perforation.
  const room = PAGE_LINES - head('Page').length
  const pages: string[][] = [[]]
  for (const item of items) {
    if (pages.at(-1)!.length + item.length > room - 1) pages.push([])
    pages.at(-1)!.push(...item)
  }
  if (pages.at(-1)!.length + foot.length > room) pages.push([])
  return pages.map((body, i) => {
    const last = i === pages.length - 1
    return [...head(pages.length > 1 ? `Page ${i + 1} of ${pages.length}` : ''), ...body, ...(last ? foot : ['Continued on next page'.padStart(columns)])]
  })
}

const widthOf = (columns: Column[]) => columns.reduce((a, [, w]) => a + w + 1, 0)
const shopLines = (shop: BillText['shop'], columns: number) => [shop.name.toUpperCase(), ...wrap(shop.address, columns - 36).slice(0, 2), shop.ids]
const sums = (gst: string[], totals: [string, number][], columns: number) => {
  const right = totals.map(([label, amount]) => `${label.padEnd(10)}${plainMoney(amount).padStart(11)}`)
  return Array.from({ length: Math.max(gst.length, right.length) }, (_, i) => bothEnds(gst[i] ?? '', right[i] ?? '', columns).trimEnd())
}

export function billPages(b: BillText, columns: number): string[][] {
  const wide = columns >= 110
  const off = b.items.some((i) => i.discount > 0)
  const fixed: Column[] = [
    ...(wide ? [['Mfr.', off ? 10 : 14] as Column] : []),
    ['HSN', 8], ['Batch', 12], ['Expiry', 7], ['MRP/pack', 9, true], ['Units', 6, true], ['GST', 5, true], ...(off ? [['Discount', 9, true] as Column] : []), ['Amount', 11, true],
  ]
  return sheetPages({
    left: shopLines(b.shop, columns),
    right: [b.title.toUpperCase(), `No. ${b.invoiceNo}`, `Date ${b.date}  ${b.paidBy}`],
    intro: [...(b.note ? [b.note.slice(0, columns)] : []), ...b.people.flatMap((p) => wrap(p, columns).slice(0, 2))],
    layout: [['No', 3], ['Medicine', columns - 4 - widthOf(fixed)], ...fixed],
    rows: b.items.map((i, n) => [
      String(n + 1), wide || !i.manufacturer ? i.name : `${i.name} (${i.manufacturer})`, ...(wide ? [i.manufacturer] : []),
      i.hsn, i.batch, i.expiry, plainMoney(i.mrp), String(i.units), i.gst, ...(off ? [plainMoney(i.discount)] : []), plainMoney(i.amount),
    ]),
    foot: [
      ...sums(b.gst.map((g) => `GST ${g.rate} incl: taxable ${plainMoney(g.taxable)}, CGST ${g.half} ${plainMoney(g.tax / 2)}, SGST ${g.half} ${plainMoney(g.tax / 2)}`), b.totals, columns),
      '', '', bothEnds(`Billed by ${b.billedBy}`, 'Registered pharmacist / authorised signatory', columns),
    ],
  }, columns)
}

export interface DebitNoteText {
  shop: BillText['shop']
  no: string
  date: string
  supplier: string
  reason: string
  items: { name: string; theirBill: string; hsn: string; batch: string; expiry: string; units: number; gst: string; taxable: number; amount: number }[]
  /** One line for each rate, such as "GST 5%: taxable 100.00, CGST 2.50, SGST 2.50". */
  gst: string[]
  taxable: number
  tax: number
  total: number
}

export function debitNotePages(d: DebitNoteText, columns: number): string[][] {
  const wide = columns >= 110
  const fixed: Column[] = [
    ...(wide ? [['Your bill', 14] as Column] : []),
    ['HSN', 8], ['Batch', 12], ['Expiry', 7], ['Units', 6, true], ['Taxable', 11, true], ['GST', 5, true], ['Amount', 11, true],
  ]
  return sheetPages({
    left: shopLines(d.shop, columns),
    right: ['DEBIT NOTE', `No. ${d.no}`, `Date ${d.date}`],
    intro: [`To: ${d.supplier}`, ...(d.reason ? [`Goods returned. Reason: ${d.reason}`] : [])].flatMap((p) => wrap(p, columns).slice(0, 2)),
    layout: [['No', 3], ['Medicine', columns - 4 - widthOf(fixed)], ...fixed],
    rows: d.items.map((i, n) => [
      String(n + 1), wide || !i.theirBill ? i.name : `${i.name}, your bill ${i.theirBill}`, ...(wide ? [i.theirBill] : []),
      i.hsn, i.batch, i.expiry, String(i.units), plainMoney(i.taxable), i.gst, plainMoney(i.amount),
    ]),
    foot: [
      ...sums(d.gst, [['Taxable', d.taxable], ['GST', d.tax], ['TOTAL Rs.', d.total]], columns),
      '', '', bothEnds(`Goods received by (name, sign, date)`, `For ${d.shop.name}, authorised signatory`.slice(0, columns - 40), columns),
    ],
  }, columns)
}
