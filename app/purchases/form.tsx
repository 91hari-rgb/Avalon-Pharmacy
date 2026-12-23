'use client'

import { useState, useTransition } from 'react'
import { formatMoney, parseMoney } from '@/lib/format'
import { receivePurchaseAction } from '../actions'

const blank = () => ({ key: Math.random(), medicineId: '', batchNo: '', expiryDate: '', packs: '1', packCost: '', packPrice: '' })
type Line = ReturnType<typeof blank>

export function PurchaseForm({ medicines, today, currency }: { medicines: { id: number; label: string }[]; today: string; currency: string }) {
  const [head, setHead] = useState({ supplierName: '', supplierInvoiceNo: '', purchasedOn: today })
  const [lines, setLines] = useState([blank()])
  const [message, setMessage] = useState({ ok: true, text: '' })
  const [pending, start] = useTransition()

  const set = (key: number, change: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...change } : l)))
  const total = lines.reduce((sum, l) => sum + (parseMoney(l.packCost) ?? 0) * (Number(l.packs) || 0), 0)

  function submit(e: React.FormEvent) {
    e.preventDefault()
    const parsed = lines.map(({ key: _, ...l }) => ({
      ...l, medicineId: Number(l.medicineId), packs: Number(l.packs), packCost: parseMoney(l.packCost), packPrice: parseMoney(l.packPrice),
    }))
    if (parsed.some((l) => l.packCost === null || l.packPrice === null)) {
      return setMessage({ ok: false, text: 'Enter prices as plain amounts, for example 22.75.' })
    }
    start(async () => {
      const r = await receivePurchaseAction({ ...head, lines: parsed.map((l) => ({ ...l, packCost: l.packCost!, packPrice: l.packPrice! })) })
      if (r.ok) {
        setLines([blank()])
        setHead((h) => ({ ...h, supplierInvoiceNo: '' }))
      }
      setMessage(r.ok ? { ok: true, text: `Invoice ${head.supplierInvoiceNo} saved and stock added.` } : { ok: false, text: r.message })
    })
  }

  return (
    <form className="card" onSubmit={submit}>
      <div className="row">
        <label>Supplier<input required value={head.supplierName} onChange={(e) => setHead({ ...head, supplierName: e.target.value })} /></label>
        <label>Supplier invoice no.<input required value={head.supplierInvoiceNo} onChange={(e) => setHead({ ...head, supplierInvoiceNo: e.target.value })} /></label>
        <label>Date<input type="date" required value={head.purchasedOn} onChange={(e) => setHead({ ...head, purchasedOn: e.target.value })} /></label>
      </div>
      {lines.map((l) => (
        <fieldset key={l.key} className="row" style={{ border: 0, borderTop: '1px solid var(--line)', margin: '16px 0 0', padding: '16px 0 0' }}>
          <label>Medicine
            <select required value={l.medicineId} onChange={(e) => set(l.key, { medicineId: e.target.value })}>
              <option value="">Choose</option>
              {medicines.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </label>
          <label>Batch no.<input className="short" required value={l.batchNo} onChange={(e) => set(l.key, { batchNo: e.target.value })} /></label>
          <label>Last day of use<input type="date" required min={today} value={l.expiryDate} onChange={(e) => set(l.key, { expiryDate: e.target.value })} /></label>
          <label>Packs<input type="number" min="1" required value={l.packs} onChange={(e) => set(l.key, { packs: e.target.value })} /></label>
          <label>Cost per pack<input className="short" inputMode="decimal" required value={l.packCost} onChange={(e) => set(l.key, { packCost: e.target.value })} /></label>
          <label>Selling price per pack<input className="short" inputMode="decimal" required value={l.packPrice} onChange={(e) => set(l.key, { packPrice: e.target.value })} /></label>
          {lines.length > 1 && <button type="button" className="plain" onClick={() => setLines(lines.filter((x) => x.key !== l.key))}>Remove</button>}
        </fieldset>
      ))}
      <p><button type="button" className="plain" onClick={() => setLines([...lines, blank()])}>Add another line</button></p>
      <p>Invoice total: <strong>{formatMoney(total, currency)}</strong></p>
      <button disabled={pending}>Save and add stock</button>
      <p role="status" className={message.ok ? 'muted' : 'bad'}>{message.text}</p>
    </form>
  )
}
