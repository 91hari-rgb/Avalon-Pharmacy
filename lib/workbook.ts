// Writes tables as an Excel workbook, one sheet each. An .xlsx file is a ZIP of XML files.
import { strToU8, zip, type AsyncZippable } from 'fflate'
import type { Kind, Table } from './reports'

/** Zips on another thread, so billing does not wait for a large backup. */
export const zipFiles = (files: AsyncZippable) => new Promise<Uint8Array>((done, fail) => zip(files, { level: 6 }, (e, data) => (e ? fail(e) : done(data))))

const MAX_ROWS = 1_048_575 // Excel's limit, less the heading
const STYLE: Record<Kind, number> = { text: 0, number: 0, money: 1, day: 2, expiry: 3, rate: 4 }
const escape = (s: string) => s.replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').slice(0, 32_000)
const words = (s: string, style = 0) => `<c t="inlineStr" s="${style}"><is><t xml:space="preserve">${escape(s)}</t></is></c>`
/** Excel counts days from the end of 1899. */
const serial = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000 + 25_569

function cell(value: string | number | null, kind: Kind) {
  if (value === null || value === '') return '<c/>'
  // Text stays text, so Excel cannot shorten a barcode or run a name as a formula.
  if (kind === 'text') return words(String(value))
  const n = kind === 'day' || kind === 'expiry' ? serial(String(value)) : kind === 'money' ? Number(value) / 100 : kind === 'rate' ? Number(value) / 10_000 : Number(value)
  return `<c s="${STYLE[kind]}"><v>${n}</v></c>`
}

export async function toXlsx(tables: Table[]) {
  const sheets = tables.flatMap((t) => Array.from({ length: Math.max(1, Math.ceil(t.rows.length / MAX_ROWS)) }, (_, i) => (
    { name: i ? `${t.title.slice(0, 26)} (${i + 1})` : t.title.slice(0, 31), columns: t.columns, rows: t.rows.slice(i * MAX_ROWS, (i + 1) * MAX_ROWS) }
  )))
  const xml = (s: string) => strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${s}`)
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const pack = 'http://schemas.openxmlformats.org/package/2006'
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': xml(`<Types xmlns="${pack}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${type}.worksheet+xml"/>`).join('')}</Types>`),
    '_rels/.rels': xml(`<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': xml(`<workbook xmlns="${main}" xmlns:r="${rel}"><sheets>${sheets.map((s, i) => `<sheet name="${escape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': xml(`<Relationships xmlns="${pack}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`),
    'xl/styles.xml': xml(`<styleSheet xmlns="${main}"><numFmts count="3"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="mm/yyyy"/><numFmt numFmtId="166" formatCode="0.##%"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6">${[0, 4, 164, 165, 166].map((f) => `<xf numFmtId="${f}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`).join('')}<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>`),
  }
  sheets.forEach((s, i) => {
    const widths = s.columns.map(([label, kind], c) => `<col min="${c + 1}" max="${c + 1}" width="${Math.max(label.length + 2, kind === 'text' ? 20 : 12)}" customWidth="1"/>`).join('')
    files[`xl/worksheets/sheet${i + 1}.xml`] = xml(`<worksheet xmlns="${main}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths}</cols><sheetData><row>${s.columns.map(([l]) => words(l, 5)).join('')}</row>${s.rows.map((r) => `<row>${r.map((v, c) => cell(v, s.columns[c][1])).join('')}</row>`).join('')}</sheetData></worksheet>`)
  })
  return zipFiles(files)
}
