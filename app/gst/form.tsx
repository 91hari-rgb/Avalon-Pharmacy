'use client'

import { useState, useTransition } from 'react'
import { Message } from '@/components/action-form'
import { showDay } from '@/lib/dates'
import { parseRate, showRate } from '@/lib/gst'
import { changeRateAction } from '../actions'

export function ChangeForm({ from, hsn, name, medicines, rates, today, charges }: {
  from: number; hsn: string; name: string; rates: number[]; today: string
  medicines: { id: number; name: string; manufacturer: string | null; hsn: string }[]
  /** False when the shop's bills carry no GST, so selling prices have none in them. */
  charges: boolean
}) {
  const [off, setOff] = useState<ReadonlySet<number>>(new Set())
  const [to, setTo] = useState('')
  const [startsOn, setStartsOn] = useState(today)
  const [prices, setPrices] = useState(charges ? '' : 'keep')
  const [note, setNote] = useState('')
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [pending, start] = useTransition()
  const toBps = parseRate(to)
  const count = medicines.length - off.size
  const example = toBps === null ? null : Math.round((100 * (10_000 + toBps)) / (10_000 + from) * 100) / 100

  // Stays after the page reloads, when nothing may be left at the old rate.
  if (message?.ok) {
    return (
      <section className="card">
        <Message value={message} />
        <button className="plain" onClick={() => { setMessage(undefined); setTo(''); setOff(new Set()) }}>Make another change</button>
      </section>
    )
  }
  if (!medicines.length) return <p className="card">No medicine at {showRate(from)} matches.</p>
  return (
    <section className="card">
      <h2>2. Set the new rate</h2>
      <form onSubmit={(e) => {
        e.preventDefault()
        if (toBps === null) return setMessage({ ok: false, text: 'Enter the new rate as a number, such as 5 or 12.5.' })
        const when = startsOn === today ? 'now' : `from ${showDay(startsOn)}`
        if (!confirm(`Change GST from ${showRate(from)} to ${showRate(toBps)} for ${count} medicine${count === 1 ? '' : 's'}, ${when}?`)) return
        start(async () => {
          const r = await changeRateAction({ fromBps: from, toBps, hsn, name, except: [...off], adjustPrices: prices === 'change', startsOn, note })
          setMessage(r.ok ? { ok: true, text: r.data } : { ok: false, text: r.message })
        })
      }}>
        <div className="row">
          <label>New GST rate (%)<input className="short" list="gst-rates" inputMode="decimal" required value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <datalist id="gst-rates">{rates.filter((r) => r !== from).map((r) => <option key={r} value={r / 100} />)}</datalist>
          <label>Starts on<input type="date" required min={today} value={startsOn} onChange={(e) => setStartsOn(e.target.value)} /></label>
          {charges && (
            <label>Selling prices of stock in hand
              <select required value={prices} onChange={(e) => setPrices(e.target.value)}>
                <option value="">Choose</option><option value="keep">Keep the same</option><option value="change">Change with the tax, never above MRP</option>
              </select>
            </label>
          )}
          <label>Notification or note (optional)<input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></label>
          <button disabled={pending || count === 0}>{pending ? 'Saving…' : `Change ${count} medicine${count === 1 ? '' : 's'}`}</button>
        </div>
      </form>
      {charges && prices === 'keep' && <p className="muted">Customers pay the same. Only the GST share inside the price changes.</p>}
      {prices === 'change' && example !== null && <p className="muted">A pack at ₹100 becomes {example > 100 ? `₹${example.toFixed(2)}, or its MRP if that is lower` : `₹${example.toFixed(2)}`}. The printed MRP in the records does not change.</p>}
      <Message value={message} />
      <p>Untick any that do not change. <button type="button" className="plain" onClick={() => setOff(off.size ? new Set() : new Set(medicines.map((m) => m.id)))}>{off.size ? 'Tick all' : 'Untick all'}</button></p>
      <table>
        <thead><tr><th><span className="muted">Pick</span></th><th>Medicine</th><th>Manufacturer</th><th>HSN</th></tr></thead>
        <tbody>{medicines.map((m) => (
          <tr key={m.id}>
            <td><input type="checkbox" aria-label={`Change ${m.name}`} checked={!off.has(m.id)} onChange={() => setOff((o) => { const n = new Set(o); if (!n.delete(m.id)) n.add(m.id); return n })} /></td>
            <td>{m.name}</td><td>{m.manufacturer}</td><td>{m.hsn}</td>
          </tr>
        ))}</tbody>
      </table>
    </section>
  )
}
