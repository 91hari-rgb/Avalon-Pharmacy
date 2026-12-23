'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { createOrderAction } from '../actions'

interface Medicine { id: number; name: string; unitsPerPack: number }
interface Row extends Medicine { packs: string; info?: { available: number; onOrder: number; sold: number; boughtBefore: boolean } }
type Suggestion = Medicine & NonNullable<Row['info']> & { packs: number }

export function OrderForm({ supplier, suggested, medicines }: { supplier: { id: number; name: string }; suggested: Suggestion[]; medicines: Medicine[] }) {
  const router = useRouter()
  const [rows, setRows] = useState<Row[]>(() => suggested.map((s) => ({ ...s, packs: String(s.packs), info: s })))
  const [extra, setExtra] = useState('')
  const [error, setError] = useState('')
  const [pending, start] = useTransition()

  function add() {
    const m = medicines.find((x) => x.name.toLowerCase() === extra.trim().toLowerCase())
    if (!m) return setError('Choose a medicine from the list.')
    if (rows.some((r) => r.id === m.id)) return setError(`${m.name} is already on this order.`)
    setRows([...rows, { ...m, packs: '1' }])
    setExtra('')
    setError('')
  }
  const save = () => start(async () => {
    try {
      const r = await createOrderAction({ supplierId: supplier.id, items: rows.filter((x) => Number(x.packs) !== 0).map((x) => ({ medicineId: x.id, packs: Number(x.packs) })) })
      if (r.ok) router.push(`/orders/${r.data}`)
      else setError(r.message)
    } catch {
      setError('Could not reach the server. Look in the list below before trying again, in case the order was saved.')
    }
  })

  return (
    <section className="card">
      <h2>New order to {supplier.name}</h2>
      {rows.length === 0 ? <p className="muted">Nothing needs ordering from this supplier. You can still add medicines below.</p> : (
        <table>
          <thead><tr><th>Medicine</th><th className="num">Units in date</th><th className="num">Already ordered</th><th className="num">Sold, last 30 days</th><th className="num">Units per pack</th><th>Packs to order</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}>
              <td>{r.name}{r.info && !r.info.boughtBefore && <span className="muted"> (no supplier on record)</span>}</td>
              <td className="num">{r.info?.available}</td><td className="num">{r.info?.onOrder}</td><td className="num">{r.info?.sold}</td><td className="num">{r.unitsPerPack}</td>
              <td><input type="number" min="0" aria-label={`Packs of ${r.name}`} value={r.packs} onChange={(e) => setRows(rows.map((x) => (x.id === r.id ? { ...r, packs: e.target.value } : x)))} /></td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <p className="muted">Set packs to 0 to leave a medicine out.</p>
      <div className="row">
        <datalist id="all-medicines">{medicines.map((m) => <option key={m.id} value={m.name} />)}</datalist>
        <label>Add another medicine<input list="all-medicines" value={extra} onChange={(e) => setExtra(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} /></label>
        <button className="plain" onClick={add}>Add</button>
        <button disabled={pending || rows.length === 0} onClick={save}>{pending ? 'Saving…' : 'Save order'}</button>
      </div>
      {error && <p className="bad" role="alert">{error}</p>}
    </section>
  )
}
