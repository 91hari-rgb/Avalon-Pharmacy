'use client'

import { useState, useTransition } from 'react'
import { Message } from '@/components/action-form'
import { showExpiry } from '@/lib/dates'
import { showMoney } from '@/lib/money'
import { adjustStockAction, returnToSupplierAction, type Result } from '../actions'

interface Row {
  id: number; medicine: string; rack: string | null; batchNo: string; expiryDate: string; quantity: number
  packPrice: number; unitsPerPack: number; supplierId: number | null; supplier: string
}

export function BatchTable({ rows, suppliers, today }: { rows: Row[]; suppliers: { id: number; name: string }[]; today: string }) {
  const [picked, setPicked] = useState<Record<number, string>>({})
  const [supplierId, setSupplierId] = useState('')
  const [reason, setReason] = useState('')
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [pending, start] = useTransition()

  const chosen = rows.filter((r) => picked[r.id] !== undefined)
  const one = chosen.length === 1 ? chosen[0] : null
  // Batches bought from one supplier can only go back to that supplier.
  const sources = [...new Set(chosen.map((r) => r.supplierId).filter((s) => s !== null))]
  const backTo = sources.length === 1 ? String(sources[0]) : supplierId

  const run = (work: () => Promise<Result>) => start(async () => {
    const r = await work()
    if (r.ok) { setPicked({}); setReason('') }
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
          <thead><tr><th><span className="muted">Pick</span></th><th>Medicine</th><th>Rack</th><th>Batch</th><th>Expiry</th><th>Supplier</th><th className="num">Price/pack</th><th className="num">Units left</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}>
              <td><input type="checkbox" aria-label={`Pick ${r.medicine}, batch ${r.batchNo}`} checked={picked[r.id] !== undefined}
                onChange={(e) => setPicked(({ [r.id]: _, ...rest }) => (e.target.checked ? { ...rest, [r.id]: String(r.quantity) } : rest))} /></td>
              <td>{r.medicine}</td><td>{r.rack}</td><td>{r.batchNo}</td>
              <td className={r.expiryDate < today ? 'bad' : undefined}>{showExpiry(r.expiryDate)}{r.expiryDate < today && ' (expired)'}</td>
              <td>{r.supplier}</td><td className="num">{showMoney(r.packPrice)}</td><td className="num">{r.quantity}</td>
            </tr>
          ))}</tbody>
        </table>
      </section>
      <section className="card">
        <h2>Return, write off or correct</h2>
        {chosen.length === 0 ? <p className="muted">Tick one or more batches above.</p> : (
          <div className="stack">
            {chosen.map((r) => (
              <label key={r.id}>{r.medicine}, batch {r.batchNo}: units (of {r.quantity})
                <input type="number" min="1" value={picked[r.id]} onChange={(e) => setPicked({ ...picked, [r.id]: e.target.value })} />
              </label>
            ))}
            <div className="row">
              <label>Supplier
                <select value={backTo} disabled={sources.length === 1} onChange={(e) => setSupplierId(e.target.value)}>
                  <option value="">Choose</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
              <button disabled={pending || !backTo || sources.length > 1} onClick={() => run(() => returnToSupplierAction({
                supplierId: Number(backTo), items: chosen.map((r) => ({ batchId: r.id, quantity: Number(picked[r.id]) })),
              }))}>Return to supplier</button>
              {sources.length > 1 && <span className="warn">These came from different suppliers. Return them separately.</span>}
            </div>
            <div className="row">
              <label>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Expired, broken, miscounted" /></label>
              <button className="plain" disabled={pending || !reason.trim()} onClick={() => confirm('Write off these units? This cannot be undone.') && run(writeOff)}>Write off units</button>
              {one && <button className="plain" disabled={pending || !reason.trim() || Number(picked[one.id]) === one.quantity}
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
