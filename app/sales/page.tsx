import Link from 'next/link'
import { showDay } from '@/lib/dates'
import { getDb } from '@/lib/db'
import { showMoney } from '@/lib/money'
import { pageUser } from '@/lib/session'
import { findSales } from '@/lib/stock'

export default async function Bills({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await pageUser()
  const q = String((await searchParams).q ?? '')
  const rows = await findSales(getDb(), q)
  return (
    <>
      <h1>Bills</h1>
      <form className="card row"><label>Bill number, customer, doctor or ABHA<input name="q" defaultValue={q} /></label><button>Search</button></form>
      <section className="card">
        {rows.length === 0 ? <p className="muted">{q ? 'No bill matches.' : 'No bills yet.'}</p> : (
          <table>
            <thead><tr><th>Bill no.</th><th>Date</th><th>Customer</th><th>Doctor</th><th>Paid by</th><th className="num">Total</th></tr></thead>
            <tbody>{rows.map((s) => (
              <tr key={s.id}><td><Link href={`/sales/${s.id}`}>{s.invoiceNo}</Link></td><td>{showDay(s.soldOn)}</td><td>{s.customerName}</td><td>{s.doctorName}</td><td>{s.paymentMethod.toUpperCase()}</td><td className="num">{showMoney(s.total)}</td></tr>
            ))}</tbody>
          </table>
        )}
        {rows.length === 100 && <p className="muted">Showing the latest 100. Search to find older bills.</p>}
      </section>
    </>
  )
}
