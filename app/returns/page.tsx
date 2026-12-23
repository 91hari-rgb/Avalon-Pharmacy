import Link from 'next/link'
import { ReportTable } from '@/components/report-table'
import { addDays, today } from '@/lib/dates'
import { getDb } from '@/lib/db'
import { getReport } from '@/lib/reports'
import { pageShop, pageUser } from '@/lib/session'
import { listBatches } from '@/lib/stock'

export default async function Returns() {
  await pageUser('pharmacist')
  const shop = await pageShop()
  const db = getDb()
  const now = today()
  const [tables, expiring] = await Promise.all([
    getReport('returns').run(db, { from: addDays(now, -30), to: now, today: now }, shop),
    listBatches(db, { expiringBy: addDays(now, 90) }),
  ])
  const expired = expiring.filter((r) => r.batch.expiryDate < now).length
  return (
    <>
      <h1>Returns and write-offs</h1>
      <section className="card">
        <h2>A customer is bringing something back</h2>
        <form className="row" action="/sales">
          <label>Bill number or customer<input name="q" /></label>
          <button>Find the bill</button>
        </form>
        <p className="muted">Open the bill, then choose “Customer is returning something”.</p>
      </section>
      <section className="card">
        <h2>Stock is expired, damaged or not wanted</h2>
        <form className="row" action="/stock">
          <label>Medicine, batch, supplier or rack<input name="q" /></label>
          <button>Find the stock</button>
          <Link className="button" href="/stock?show=expiring">Expired ({expired}) or expiring in 90 days ({expiring.length - expired})</Link>
        </form>
        <p className="muted">Tick the batches and pick a reason. Then return them to the supplier for credit, or write them off if the supplier will not take them.</p>
      </section>
      <h2>Last 30 days</h2>
      {tables.map((t) => <ReportTable key={t.title} table={t} />)}
    </>
  )
}
