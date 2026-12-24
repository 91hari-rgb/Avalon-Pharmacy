'use client'

import { useRouter } from 'next/navigation'
import { useRef, useState, useTransition } from 'react'
import { Message } from '@/components/action-form'
import { showExpiry } from '@/lib/dates'
import { showMoney } from '@/lib/money'
import { needsNote, STOCK_REASONS, withNote } from '@/lib/reasons'
import { adjustStockAction, placeBatchAction, returnToSupplierAction, type Result } from '../actions'

interface Row {
  id: number; medicine: string; rack: string | null; batchNo: string; expiryDate: string; quantity: number
  packPrice: number; unitsPerPack: number; supplierId: number | null; supplier: string; storeRoom: number
}

export function BatchTable({ rows, suppliers, racks, today }: { rows: Row[]; racks: string[]; suppliers: { id: number; name: string }[]; today: string }) {
  const [picked, setPicked] = useState<Record<number, string>>({})
  const [supplierId, setSupplierId] = useState('')
  const [choice, setChoice] = useState('')
  const [note, setNote] = useState('')
  const router = useRouter()
  const act = useRef<HTMLElement>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [pending, start] = useTransition()

  const chosen = rows.filter((r) => picked[r.id] !== undefined)
  const one = chosen.length === 1 ? chosen[0] : null
  // Batches bought from one supplier can only go back to that supplier.
  const sources = [...new Set(chosen.map((r) => r.supplierId).filter((s) => s !== null))]
  const backTo = sources.length === 1 ? String(sources[0]) : supplierId

  const picks = choice || (chosen.length && chosen.every((r) => r.expiryDate < today) ? 'Expired' : '')
  const reason = withNote(picks, note)
  const noReason = !picks || needsNote(picks, note)

  const run = (work: () => Promise<Result>) => start(async () => {
    const r = await work()
    if (r.ok) { setPicked({}); setChoice(''); setNote('') }
    setMessage(r.ok ? { ok: true, text: r.data } : { ok: false, text: r.message })
  })
  async function writeOff(): Promise<Result> {
    for (const r of chosen) {
      const done = await adjustStockAction({ batchId: r.id, change: -Number(picked[r.id]), kind: 'write_off', reason })
      if (!done.ok) return { ok: false, message: `${r.medicine}, batch ${r.batchNo}: ${done.message}` }
      setPicked(({ [r.id]: _, ...rest }) => rest)
    }
    return { ok: true, data: 'Written off.' }
  }

  if (!rows.length) return <p className="card muted">No stock matches.</p>
  return (
    <>
      <section className="card">
        <table>
          <thead><tr><th><span className="muted">Pick</span></th><th>Medicine</th><th>Rack</th><th>Batch</th><th>Expiry</th><th>Supplier</th><th className="num">Price/pack</th><th className="num">On shelf</th><th className="num">In store room</th><th className="num">Units left</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}>
              <td><input type="checkbox" aria-label={`Pick ${r.medicine}, batch ${r.batchNo}`} checked={picked[r.id] !== undefined}
                onChange={(e) => setPicked(({ [r.id]: _, ...rest }) => (e.target.checked ? { ...rest, [r.id]: String(r.quantity) } : rest))} /></td>
              <td>{r.medicine}</td><td>{r.rack}</td><td>{r.batchNo}</td>
              <td className={r.expiryDate < today ? 'bad' : undefined}>{showExpiry(r.expiryDate)}{r.expiryDate < today && ' (expired)'}</td>
              <td>{r.supplier}</td><td className="num">{showMoney(r.packPrice)}</td><td className="num">{r.quantity - r.storeRoom}</td><td className="num">{r.storeRoom || ''}</td><td className="num">{r.quantity}</td>
            </tr>
          ))}</tbody>
        </table>
      </section>
      {chosen.length > 0 && (
        <div className="picked">
          <button onClick={() => act.current?.scrollIntoView()}>{chosen.length} picked: move, return or write off</button>
        </div>
      )}
      <section className="card" ref={act}>
        <h2>Move, return, write off or correct</h2>
        {chosen.length === 0 ? <p className="muted">Tick one or more batches above.</p> : (
          <div className="stack">
            {one && (
              // Shows the new figures after each save.
              <form key={`${one.id}|${one.rack}|${one.storeRoom}|${one.quantity}`} className="row" onSubmit={(e) => {
                e.preventDefault()
                const f = new FormData(e.currentTarget)
                run(() => placeBatchAction({ batchId: one.id, rack: String(f.get('rack')), storeRoom: Number(f.get('storeRoom')) }))
              }}>
                <datalist id="racks">{racks.map((r) => <option key={r} value={r} />)}</datalist>
                <label>Rack or row<input name="rack" list="racks" className="short" defaultValue={one.rack ?? ''} /></label>
                <label>Units in store room (of {one.quantity})<input name="storeRoom" type="number" min="0" max={one.quantity} defaultValue={one.storeRoom} required /></label>
                <button disabled={pending}>Save place</button>
                <span className="muted">To refill the shelf, use the Refill shelf page or lower this number. Both are recorded.</span>
              </form>
            )}
            {chosen.map((r) => (
              <label key={r.id}>{r.medicine}, batch {r.batchNo}: units (of {r.quantity})
                <input type="number" min="1" value={picked[r.id]} onChange={(e) => setPicked({ ...picked, [r.id]: e.target.value })} />
              </label>
            ))}
            <div className="row">
              <label>Reason
                <select value={picks} onChange={(e) => setChoice(e.target.value)}>
                  <option value="">Choose</option>{STOCK_REASONS.map((r) => <option key={r}>{r}</option>)}
                </select>
              </label>
              <label>Note{picks === 'Other' ? '' : ' (optional)'}<input value={note} maxLength={140} onChange={(e) => setNote(e.target.value)} /></label>
              {noReason && <span className="muted">{picks ? 'Say what happened in the note.' : 'Choose a reason to go on.'}</span>}
            </div>
            <div className="row">
              <label>Supplier
                <select value={backTo} disabled={sources.length === 1} onChange={(e) => setSupplierId(e.target.value)}>
                  <option value="">Choose</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
              <button disabled={pending || noReason || !backTo || sources.length > 1} onClick={() => start(async () => {
                const r = await returnToSupplierAction({ supplierId: Number(backTo), reason, items: chosen.map((c) => ({ batchId: c.id, quantity: Number(picked[c.id]) })) })
                if (r.ok) router.push(r.data)
                else setMessage({ ok: false, text: r.message })
              })}>Return to supplier</button>
              {sources.length > 1 && <span className="warn">These came from different suppliers. Return them separately.</span>}
            </div>
            <div className="row">
              <button className="plain" disabled={pending || noReason} onClick={() => confirm('Write off these units? This cannot be undone.') && run(writeOff)}>Write off units</button>
              {one && <button className="plain" disabled={pending || noReason || Number(picked[one.id]) === one.quantity}
                onClick={() => run(() => adjustStockAction({ batchId: one.id, change: Number(picked[one.id]) - one.quantity, kind: 'adjustment', reason }))}>
                Set count to {picked[one.id] || '…'}
              </button>}
            </div>
          </div>
        )}
        <Message value={message} />
      </section>
    </>
  )
}
