'use client'

import { useState, useTransition } from 'react'
import { Message } from '@/components/action-form'
import { returnSaleAction } from '../../actions'

export const PrintButton = () => <button onClick={() => window.print()}>Print</button>

export function ReturnForm({ saleId, credit, lines }: { saleId: number; credit: boolean; lines: { id: number; label: string; left: number }[] }) {
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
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
          const r = await returnSaleAction({ saleId, items, resellable: f.has('resellable'), refundMethod: credit ? 'credit' : f.get('method') as 'cash' })
          if (r.ok) form.reset()
          setMessage(r.ok ? { ok: true, text: r.data } : { ok: false, text: r.message })
        })
      }}>
        <div className="stack">
          {lines.map((l) => <label key={l.id}>{l.label}, units returned (up to {l.left})<input type="number" name={`q${l.id}`} min="0" max={l.left} defaultValue="0" /></label>)}
          <label className="check"><input type="checkbox" name="resellable" />Sealed and fit to sell again. Leave empty to write it off.</label>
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
