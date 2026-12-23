import Link from 'next/link'
import { addDays, currency, today } from '@/lib/config'
import { getDb } from '@/lib/db'
import { formatMoney } from '@/lib/format'
import { dashboard } from '@/lib/stock'
import { WriteOff } from './write-off'

export default async function Today() {
  const now = today()
  const data = await dashboard(getDb(), now, addDays(now, 90))
  const money = (n: number) => formatMoney(n, currency())
  return (
    <>
      <h1>Today, {now}</h1>
      <div className="stats">
        <div className="card">Bills<b>{data.bills}</b></div>
        <div className="card">Takings<b>{money(data.total)}</b></div>
        <div className="card">Gross profit, before running costs<b>{money(data.profit)}</b></div>
      </div>
      <section className="card">
        <h2>Expired or expiring within 90 days</h2>
        {data.expiring.length === 0 ? <p className="muted">No batches expire in the next 90 days.</p> : (
          <table>
            <thead><tr><th>Medicine</th><th>Batch</th><th>Expires</th><th className="num">Units left</th><th /></tr></thead>
            <tbody>
              {data.expiring.map(({ batch, medicine }) => {
                const expired = batch.expiryDate < now
                return (
                  <tr key={batch.id}>
                    <td>{medicine.name} {medicine.strength}</td>
                    <td>{batch.batchNo}</td>
                    <td className={expired ? 'bad' : 'warn'}>{batch.expiryDate}{expired && ' (expired)'}</td>
                    <td className="num">{batch.quantity}</td>
                    <td className="num">{expired && <WriteOff batchId={batch.id} quantity={batch.quantity} label={`${medicine.name}, batch ${batch.batchNo}`} />}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </section>
      <section className="card">
        <h2>At or below reorder level</h2>
        {data.low.length === 0 ? <p className="muted">Nothing needs reordering.</p> : (
          <table>
            <thead><tr><th>Medicine</th><th className="num">Units in date</th><th className="num">Reorder level</th></tr></thead>
            <tbody>
              {data.low.map(({ medicine, available }) => (
                <tr key={medicine.id}><td>{medicine.name} {medicine.strength}</td><td className="num">{available}</td><td className="num">{medicine.reorderLevel}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <p><Link href="/pos">Start a sale</Link></p>
    </>
  )
}
