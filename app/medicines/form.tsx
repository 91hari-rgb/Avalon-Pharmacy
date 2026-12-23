'use client'

import { useRef, useState, useTransition } from 'react'
import { addMedicineAction } from '../actions'

export function MedicineForm() {
  const form = useRef<HTMLFormElement>(null)
  const [message, setMessage] = useState({ ok: true, text: '' })
  const [pending, start] = useTransition()
  return (
    <form ref={form} className="card" onSubmit={(e) => {
      e.preventDefault()
      const f = new FormData(e.currentTarget)
      const str = (k: string) => String(f.get(k) ?? '')
      start(async () => {
        const r = await addMedicineAction({
          name: str('name'), genericName: str('genericName'), strength: str('strength'), form: str('form'), barcode: str('barcode'),
          unitsPerPack: Number(str('unitsPerPack')), reorderLevel: Number(str('reorderLevel')),
          taxBps: Math.round(Number(str('tax')) * 100), prescriptionRequired: f.has('prescriptionRequired'),
        })
        if (r.ok) form.current?.reset()
        setMessage(r.ok ? { ok: true, text: `${str('name')} added.` } : { ok: false, text: r.message })
      })
    }}>
      <h2>Add a medicine</h2>
      <div className="row">
        <label>Name<input name="name" required /></label>
        <label>Generic name<input name="genericName" /></label>
        <label>Strength<input name="strength" className="short" placeholder="500 mg" /></label>
        <label>Form<input name="form" className="short" placeholder="Tablet" /></label>
        <label>Barcode<input name="barcode" /></label>
        <label>Units per pack<input name="unitsPerPack" type="number" min="1" defaultValue="1" required /></label>
        <label>Reorder level (units)<input name="reorderLevel" type="number" min="0" defaultValue="0" required /></label>
        <label>Tax % (in price)<input name="tax" type="number" min="0" max="100" step="0.01" defaultValue="0" required /></label>
        <label className="check"><input name="prescriptionRequired" type="checkbox" />Prescription only</label>
        <button disabled={pending}>Add medicine</button>
      </div>
      <p role="status" className={message.ok ? 'muted' : 'bad'}>{message.text}</p>
    </form>
  )
}
