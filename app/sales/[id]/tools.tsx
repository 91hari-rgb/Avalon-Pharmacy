'use client'

import { useState, useTransition } from 'react'
import { Message } from '@/components/action-form'
import { CUSTOMER_REASONS, needsNote, withNote } from '@/lib/reasons'
import { returnSaleAction } from '../../actions'

export const PrintButton = () => <button onClick={() => window.print()}>Print</button>

export function ReturnForm({ saleId, credit, lines }: { saleId: number; credit: boolean; lines: { id: number; label: string; left: number }[] }) {
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const [resell, setResell] = useState(false)
  const mayResell = CUSTOMER_REASONS.find((r) => r.reason === reason)?.resell ?? false
  const [pending, start] = useTransition()
  return (
    <details className="card no-print">
      <summary>Customer is returning something</summary>
      <form style={{ marginTop: 12 }} onSubmit={(e) => {
        e.preventDefault()
        const form = e.currentTarget
        const f = new FormData(form)
        const items = lines.map((l) => ({ saleItemId: l.id, quantity: Number(f.get(`q${l.id}`)) })).filter((i) => i.quantity > 0)
        start(async () => {
          const r = await returnSaleAction({ saleId, items, resellable: mayResell && resell, reason: withNote(reason, note), refundMethod: credit ? 'credit' : f.get('method') as 'cash' })
          if (r.ok) { form.reset(); setReason(''); setNote(''); setResell(false) }
          setMessage(r.ok ? { ok: true, text: r.data } : { ok: false, text: r.message })
        })
      }}>
        <div className="stack">
          {lines.map((l) => <label key={l.id}>{l.label}, units returned (up to {l.left})<input type="number" name={`q${l.id}`} min="0" max={l.left} defaultValue="0" /></label>)}
          <label>Reason
            <select required value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">Choose</option>{CUSTOMER_REASONS.map((r) => <option key={r.reason}>{r.reason}</option>)}
            </select>
          </label>
          <label>Note{reason === 'Other' ? '' : ' (optional)'}<input value={note} maxLength={140} required={needsNote(reason, note)} onChange={(e) => setNote(e.target.value)} /></label>
          {reason && !mayResell ? <p className="warn">This will be written off. Medicine returned for this reason cannot be sold again.</p> : (
            <label className="check"><input type="checkbox" checked={resell} onChange={(e) => setResell(e.target.checked)} />Sealed and fit to sell again. Leave empty to write it off.</label>
          )}
          {credit ? <p>The amount comes off what the customer owes.</p> : (
            <label>Refund by<select name="method"><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option></select></label>
          )}
          <button disabled={pending}>Make credit note</button>
        </div>
      </form>
      <Message value={message} />
    </details>
  )
}
