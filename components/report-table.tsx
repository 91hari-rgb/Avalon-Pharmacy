import Link from 'next/link'
import { debitNotePath } from '@/lib/reasons'
import { displayRows, type Table } from '@/lib/reports'

const numeric = new Set(['money', 'number', 'rate'])

export function ReportTable({ table: t }: { table: Table }) {
  const { rows, total } = displayRows(t)
  const cells = (row: string[]) => row.map((v, i) => (
    <td key={i} className={numeric.has(t.columns[i][1]) ? 'num' : undefined}>{v && t.columns[i][0] === 'Debit note' ? <Link href={debitNotePath(v)}>{v}</Link> : v}</td>
  ))
  return (
    <section className="card">
      <h2>{t.title}</h2>
      {t.rows.length === 0 ? <p className="muted">Nothing to show.</p> : (
        <table>
          <thead><tr>{t.columns.map(([label, kind], i) => <th key={i} className={numeric.has(kind) ? 'num' : undefined}>{label}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}>{cells(r)}</tr>)}</tbody>
          {total && <tfoot><tr>{cells(total)}</tr></tfoot>}
        </table>
      )}
    </section>
  )
}
