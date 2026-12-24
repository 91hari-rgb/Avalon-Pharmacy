'use client'

import { useEffect, useRef, useState } from 'react'
import { showExpiry } from '@/lib/dates'
import { UserError } from '@/lib/errors'
import { showRate, showSplit } from '@/lib/gst'
import { showMoney } from '@/lib/money'
import { whereIs } from '@/lib/place'
import { readScanQuantity } from '@/lib/scan'
import { allocate, priceSale } from '@/lib/sale-math'
import type { SellableMedicine } from '@/lib/stock'

/** Details of the medicine just scanned or picked. Nothing goes on the bill until the user adds it. */
export function MedicineCard({ medicine: m, onBill, today, onAdd, onCancel }: {
  medicine: SellableMedicine; onBill: number; today: string; onAdd: (quantity: number) => void; onCancel: () => void
}) {
  const [text, setText] = useState('1')
  const [message, setMessage] = useState('')
  /** The quantity before a further scan typed its number over it. */
  const settled = useRef('1')
  const input = useRef<HTMLInputElement>(null)
  const shownAt = useRef(0)

  // Same order as they will be sold in.
  const batches = [...m.batches].sort((a, b) => a.expiryDate.localeCompare(b.expiryDate) || a.id - b.id)
  const stock = batches.reduce((a, b) => a + b.quantity, 0)
  const left = stock - onBill

  useEffect(() => {
    shownAt.current = Date.now()
    input.current?.select()
  }, [])

  let amount: number | null = null
  let problem = ''
  try {
    const both = (n: number) => priceSale(allocate(m.batches, n, today).map((a) => ({ ...a, taxBps: 0 })), 0).subtotal
    amount = both(onBill + Number(text)) - (onBill ? both(onBill) : 0)
  } catch (e) {
    if (!(e instanceof UserError)) throw e
    problem = onBill ? `Only ${left} more can be added.` : e.message
  }

  function enter() {
    // The scanner's own Enter can arrive just after the card opens. It must not add the medicine.
    if (text === '1' && Date.now() - shownAt.current < 300) return
    const read = readScanQuantity(text, m.barcode ?? '', settled.current)
    if (read.kind === 'quantity') {
      if (amount !== null && Number(text) > 0) onAdd(Number(text))
      return
    }
    settled.current = read.quantity
    setText(read.quantity)
    setMessage(read.kind === 'again' ? '' : `Add or cancel ${m.name} before the next medicine.`)
    requestAnimationFrame(() => input.current?.select())
  }

  return (
    <section className="card scan" aria-label="Chosen medicine" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onCancel() } }}>
      <div className="bill-head">
        <div>
          <h2>{m.name}{m.schedule !== 'none' && <span className="warn"> Schedule {m.schedule}, prescription needed</span>}</h2>
          <p className="muted">{[m.genericName, m.manufacturer, m.rack && `Rack ${m.rack}`, `${m.unitsPerPack} per pack`, m.taxBps ? `GST ${showRate(m.taxBps)} (${showSplit(m.taxBps)})` : 'GST 0%'].filter(Boolean).join(', ')}</p>
        </div>
        <dl>
          <div><dt>{stock ? 'In stock' : 'Availability'}</dt><dd className={stock ? undefined : 'bad'}>{stock ? `${stock} units left` : 'Out of stock'}</dd></div>
          {batches[0] && <div><dt>Price per pack</dt><dd>{showMoney(batches[0].packPrice)}</dd></div>}
          {batches[0] && batches[0].unitsPerPack > 1 && <div><dt>Price per unit</dt><dd>{showMoney(Math.round(batches[0].packPrice / batches[0].unitsPerPack))}</dd></div>}
        </dl>
      </div>
      {batches.length > 0 && (
        <table>
          <thead><tr><th>Batch</th><th>Expiry</th><th>Where</th><th className="num">Units left</th><th className="num">MRP/pack</th><th className="num">Price/pack</th></tr></thead>
          <tbody>{batches.map((b) => (
            <tr key={b.id}><td>{b.batchNo}</td><td>{showExpiry(b.expiryDate)}</td><td>{whereIs(b, m.rack)}</td><td className="num">{b.quantity}</td><td className="num">{showMoney(b.packMrp)}</td><td className="num">{showMoney(b.packPrice)}</td></tr>
          ))}</tbody>
        </table>
      )}
      {onBill > 0 && <p>{onBill} units are already on this bill.</p>}
      <div className="row" style={{ marginTop: 12 }}>
        {left > 0 && (
          <>
            <label>Units to add
              <input ref={input} className="short" inputMode="numeric" autoComplete="off" value={text} onChange={(e) => { setText(e.target.value); setMessage('') }}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.ctrlKey) { e.preventDefault(); if (!e.repeat) enter() } }} />
            </label>
            <button disabled={amount === null} onClick={() => onAdd(Number(text))}>Add to bill (Enter)</button>
          </>
        )}
        <button className="plain" onClick={onCancel}>{left > 0 ? 'Cancel' : 'Close'} (Esc)</button>
        {left > 0 && amount !== null && <strong className="num" style={{ paddingBottom: 8 }}>{showMoney(amount)}</strong>}
      </div>
      {(message || problem) && <p className="bad" role="alert">{message || problem}</p>}
    </section>
  )
}
