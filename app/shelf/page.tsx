import { ActionForm } from '@/components/action-form'
import { showDay, showExpiry, today } from '@/lib/dates'
import { getDb } from '@/lib/db'
import { rackOf } from '@/lib/place'
import { pageShop, pageUser } from '@/lib/session'
import { listStoreMoves, listStoreRoom, MOVE_NAMES } from '@/lib/shelf'
import { refillShelfAction } from '../actions'

type Row = Awaited<ReturnType<typeof listStoreRoom>>[number]

function Rows({ rows }: { rows: Row[] }) {
  return (
    <table>
      <thead><tr><th>Medicine</th><th>Batch</th><th>Expiry</th><th>Rack</th><th className="num">On shelf, all batches</th><th className="num">Shelf minimum</th><th className="num">In store room</th><th>Units moved to shelf</th></tr></thead>
      <tbody>{rows.map(({ batch: b, medicine: m, shelf, suggested }) => (
        <tr key={b.id}>
          <td>{m.name}</td><td>{b.batchNo}</td><td>{showExpiry(b.expiryDate)}</td><td>{rackOf(b, m.rack)}</td>
          <td className={`num ${shelf <= m.shelfLevel ? 'bad' : ''}`}>{shelf}</td><td className="num">{m.shelfLevel}</td><td className="num">{b.storeRoom}</td>
          <td>
            <ActionForm action={refillShelfAction} button="Move">
              <input type="hidden" name="batchId" value={b.id} />
              <input name="quantity" type="number" min="1" max={b.storeRoom} defaultValue={suggested} required aria-label={`Units of ${m.name}, batch ${b.batchNo}, moved to the shelf`} />
            </ActionForm>
          </td>
        </tr>
      ))}</tbody>
    </table>
  )
}

export default async function Shelf({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await pageUser()
  await pageShop()
  const q = String((await searchParams).q ?? '')
  const db = getDb()
  const [rows, moves] = await Promise.all([listStoreRoom(db, today(), q), listStoreMoves(db, q)])
  const low = rows.filter((r) => r.low)
  const rest = rows.filter((r) => !r.low)
  return (
    <>
      <h1>Refill shelf</h1>
      <p>Bring stock out of the store room, put it on its rack, then enter how many units you moved.</p>
      <form className="card row"><label>Medicine name or barcode<input name="q" defaultValue={q} /></label><button>Find</button></form>
      <section className="card">
        <h2>Refill now</h2>
        <p className="muted">The shelf is at or below its minimum. The soonest batch to expire is shown. Set each minimum on the Medicines page.</p>
        {low.length ? <Rows rows={low} /> : <p className="muted">No shelf needs refilling.</p>}
      </section>
      <section className="card">
        <h2>Also in the store room</h2>
        {rest.length ? <Rows rows={rest} /> : <p className="muted">Nothing else.</p>}
      </section>
      <section className="card">
        <h2>Store room history</h2>
        {moves.length === 0 ? <p className="muted">Nothing recorded yet.</p> : (
          <table>
            <thead><tr><th>Date</th><th>Medicine</th><th>Batch</th><th>What happened</th><th className="num">Store room change</th><th className="num">Left in store room</th><th>By</th></tr></thead>
            <tbody>{moves.map(({ move: v, batchNo, medicine, by }) => (
              <tr key={v.id}><td>{showDay(v.movedOn)}</td><td>{medicine}</td><td>{batchNo}</td><td>{MOVE_NAMES[v.why]}</td><td className="num">{v.change > 0 && '+'}{v.change}</td><td className="num">{v.left}</td><td>{by}</td></tr>
            ))}</tbody>
          </table>
        )}
        {moves.length === 50 && <p className="muted">Showing the latest 50. The full list is in Reports.</p>}
      </section>
    </>
  )
}
