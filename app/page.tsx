import Link from 'next/link'
import { today, showDay, showExpiry } from '@/lib/dates'
import { backupWarning, getPlan, listRuns } from '@/lib/backup-plan'
import { getDb } from '@/lib/db'
import { showMoney } from '@/lib/money'
import { pageShop, pageUser } from '@/lib/session'
import { listStoreRoom } from '@/lib/shelf'
import { dashboard } from '@/lib/stock'

const SHOWN = 12

export default async function Today() {
  const user = await pageUser('pharmacist')
  await pageShop()
  const now = today()
  const [d, store] = await Promise.all([dashboard(getDb(), now), listStoreRoom(getDb(), now)])
  const warning = user.role === 'owner' ? backupWarning(...await Promise.all([getPlan(getDb()), listRuns(getDb(), 100).then((all) => all.map((r) => r.run))]), new Date()) : ''
  const refill = store.filter((r) => r.low).length
  const expired = d.expiring.filter((e) => e.batch.expiryDate < now).length
  return (
    <>
      <h1>Today, {showDay(now)}</h1>
      {warning && <p className="card warn">{warning} <Link href="/backup">Go to Backup</Link></p>}
      <div className="stats">
        <div className="card">Bills<b>{d.bills}</b></div>
        <div className="card">Sales, less returns<b>{showMoney(d.total)}</b></div>
        {user.role === 'owner' && <div className="card">Profit before shop costs<b>{showMoney(d.profit)}</b></div>}
        <div className="card">Expired batches on the shelf<b className={expired ? 'bad' : undefined}>{expired}</b></div>
        <div className="card"><Link href="/shelf">Shelves to refill</Link><b className={refill ? 'warn' : undefined}>{refill}</b></div>
      </div>
      <section className="card">
        <h2>Expired or expiring within 90 days</h2>
        {d.expiring.length === 0 ? <p className="muted">Nothing expires in the next 90 days.</p> : (
          <>
            <table>
              <thead><tr><th>Medicine</th><th>Batch</th><th>Expiry</th><th>Supplier</th><th className="num">Units left</th></tr></thead>
              <tbody>{d.expiring.slice(0, SHOWN).map(({ batch, medicine, supplier }) => (
                <tr key={batch.id}>
                  <td>{medicine.name}</td><td>{batch.batchNo}</td>
                  <td className={batch.expiryDate < now ? 'bad' : 'warn'}>{showExpiry(batch.expiryDate)}{batch.expiryDate < now && ' (expired)'}</td>
                  <td>{supplier?.name ?? 'Opening stock'}</td><td className="num">{batch.quantity}</td>
                </tr>
              ))}</tbody>
            </table>
            <p><Link href="/stock?show=expiring">Return or write off ({d.expiring.length} batches)</Link></p>
          </>
        )}
      </section>
      <section className="card">
        <h2>At or below reorder level</h2>
        {d.low.length === 0 ? <p className="muted">Nothing needs reordering.</p> : (
          <>
            <table>
              <thead><tr><th>Medicine</th><th>Manufacturer</th><th className="num">Units in date</th><th className="num">Reorder level</th></tr></thead>
              <tbody>{d.low.slice(0, SHOWN).map(({ medicine: m, available }) => (
                <tr key={m.id}><td>{m.name}</td><td>{m.manufacturer}</td><td className="num">{available}</td><td className="num">{m.reorderLevel}</td></tr>
              ))}</tbody>
            </table>
            <p><Link href="/reports/reorder">Full reorder list ({d.low.length})</Link></p>
          </>
        )}
      </section>
    </>
  )
}
