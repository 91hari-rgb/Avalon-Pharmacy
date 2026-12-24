'use client'

import { useState, useTransition } from 'react'
import { Message } from '@/components/action-form'
import { GstBoxes } from '@/components/gst-boxes'
import { parseExpiry } from '@/lib/dates'
import { parseMoney, showMoney } from '@/lib/money'
import { isInterState, pricePurchaseLine } from '@/lib/purchase-math'
import { receivePurchaseAction } from '../actions'

interface Medicine { id: number; name: string; unitsPerPack: number; taxBps: number; rack: string | null; barcode: string | null }
let nextKey = 0
const blank = () => ({ key: nextKey++, medicine: '', batchNo: '', expiry: '', packs: '', freePacks: '', rate: '', discount: '', taxBps: '500', mrp: '', price: '', rack: '', storePacks: '' })
type Line = ReturnType<typeof blank>

/** Reads one row of the form, or says what is wrong with it. */
function read(l: Line, medicines: Medicine[]) {
  const medicine = medicines.find((m) => m.name.toLowerCase() === l.medicine.trim().toLowerCase())
  if (!medicine) return `Choose a medicine from the list${l.medicine ? ` in place of “${l.medicine}”` : ''}.`
  const expiryDate = parseExpiry(l.expiry)
  if (!expiryDate) return `${medicine.name}: enter the expiry like 06/27.`
  const [packRate, packMrp] = [parseMoney(l.rate), parseMoney(l.mrp)]
  const packPrice = l.price ? parseMoney(l.price) : packMrp
  if (packRate === null || packMrp === null || packPrice === null) return `${medicine.name}: enter prices like 22.75.`
  return {
    medicineId: medicine.id, batchNo: l.batchNo, expiryDate, packs: Number(l.packs || 0), freePacks: Number(l.freePacks || 0), packRate,
    discountBps: Math.round(Number(l.discount || 0) * 100), taxBps: Number(l.taxBps), packMrp, packPrice, rack: l.rack, storePacks: Number(l.storePacks || 0),
  }
}

export interface FromOrder { id: number; orderNo: string; supplierId: number; lines: { medicine: string; packs: number; taxBps: number }[] }

export function PurchaseForm({ medicines, suppliers, shopGstin, today, racks, rates, order }: {
  medicines: Medicine[]; suppliers: { id: number; name: string; gstin: string | null }[]; shopGstin: string | null; today: string; racks: string[]; rates: number[]; order?: FromOrder
}) {
  const [head, setHead] = useState({ supplierId: order ? String(order.supplierId) : '', supplierInvoiceNo: '', invoiceDate: today, printedTotal: '' })
  const [lines, setLines] = useState<Line[]>(() => order?.lines.map((l) => ({ ...blank(), medicine: l.medicine, packs: String(l.packs), taxBps: String(l.taxBps), rack: medicines.find((m) => m.name === l.medicine)?.rack ?? '' })) ?? [blank()])
  const [from, setFrom] = useState(order)
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [pending, start] = useTransition()

  const supplier = suppliers.find((s) => s.id === Number(head.supplierId))
  const interState = isInterState(supplier?.gstin ?? null, shopGstin)
  const set = (key: number, change: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...change } : l)))
  const priced = lines.map((l) => pricePurchaseLine({
    packs: Number(l.packs) || 0, packRate: parseMoney(l.rate) ?? 0, discountBps: Math.round((Number(l.discount) || 0) * 100), taxBps: Number(l.taxBps),
  }, interState))
  const taxable = priced.reduce((a, p) => a + p.taxable, 0)
  const tax = priced.reduce((a, p) => a + p.tax, 0)

  function submit(e: React.FormEvent) {
    e.preventDefault()
    const fail = (text: string) => setMessage({ ok: false, text })
    const read_ = lines.map((l) => read(l, medicines))
    const wrong = read_.find((r) => typeof r === 'string')
    if (wrong) return fail(wrong as string)
    const printedTotal = parseMoney(head.printedTotal)
    if (printedTotal === null) return fail('Enter the total printed on the invoice.')
    start(async () => {
      const r = await receivePurchaseAction({ ...head, supplierId: Number(head.supplierId), orderId: from?.id, printedTotal, lines: read_ as Exclude<ReturnType<typeof read>, string>[] })
      if (r.ok) {
        setLines([blank()])
        setFrom(undefined)
        setHead((h) => ({ ...h, supplierInvoiceNo: '', printedTotal: '' }))
      }
      setMessage(r.ok ? { ok: true, text: r.data } : { ok: false, text: r.message })
    })
  }

  const input = (l: Line, name: keyof Line, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label>{label}<input className="short" value={l[name]} onChange={(e) => set(l.key, { [name]: e.target.value })} {...extra} /></label>
  )
  return (
    <form className="card" onSubmit={submit}>
      <h2>Enter a supplier invoice</h2>
      {from && <p>Filled in from order {from.orderNo}. Change the packs to what actually arrived, and remove anything that did not come. Saving closes the order.</p>}
      <datalist id="racks">{racks.map((r) => <option key={r} value={r} />)}</datalist>
      <datalist id="medicines">{medicines.map((m) => <option key={m.id} value={m.name} />)}</datalist>
      <div className="row">
        <label>Supplier
          <select required value={head.supplierId} onChange={(e) => setHead({ ...head, supplierId: e.target.value })}>
            <option value="">Choose</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label>Invoice number<input required value={head.supplierInvoiceNo} onChange={(e) => setHead({ ...head, supplierInvoiceNo: e.target.value })} /></label>
        <label>Invoice date<input type="date" required max={today} value={head.invoiceDate} onChange={(e) => setHead({ ...head, invoiceDate: e.target.value })} /></label>
        <label>Total printed on invoice (₹)<input required inputMode="decimal" value={head.printedTotal} onChange={(e) => setHead({ ...head, printedTotal: e.target.value })} /></label>
      </div>
      {lines.map((l, i) => (
        <fieldset key={l.key} className="line row">
          <label>Medicine, or scan it
            <input list="medicines" required value={l.medicine} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() /* A scanner's Enter must not send the form */ }} onChange={(e) => {
              const typed = e.target.value
              const m = medicines.find((x) => x.name === typed || (x.barcode && x.barcode === typed.trim()))
              set(l.key, { medicine: m?.name ?? typed, ...(m && { taxBps: String(m.taxBps), rack: m.rack ?? '' }) })
            }} />
          </label>
          {input(l, 'batchNo', 'Batch', { required: true })}
          {input(l, 'expiry', 'Expiry (MM/YY)', { required: true, placeholder: '06/27' })}
          {input(l, 'packs', 'Packs', { type: 'number', min: 0 })}
          {input(l, 'freePacks', 'Free packs', { type: 'number', min: 0 })}
          {input(l, 'rate', 'Rate/pack (₹)', { required: true, inputMode: 'decimal' })}
          {input(l, 'discount', 'Discount %', { type: 'number', min: 0, max: 100, step: 0.01 })}
          {/* Starts again from the medicine's own rate when one is picked, and changes to IGST for a supplier in another state. */}
          <GstBoxes key={`${medicines.find((m) => m.name === l.medicine)?.id}|${interState}`} value={Number(l.taxBps)} rates={rates} igst={interState} onChange={(v) => v !== null && set(l.key, { taxBps: String(v) })} />
          {input(l, 'mrp', 'MRP/pack (₹)', { required: true, inputMode: 'decimal' })}
          {input(l, 'price', 'Sell at (₹)', { inputMode: 'decimal', placeholder: 'MRP' })}
          {input(l, 'rack', 'Rack or row', { list: 'racks', placeholder: 'A1' })}
          {input(l, 'storePacks', 'Packs to store room', { type: 'number', min: 0, max: (Number(l.packs) || 0) + (Number(l.freePacks) || 0) })}
          <span className="num" style={{ paddingBottom: 8 }}>{showMoney(priced[i].taxable + priced[i].tax)}</span>
          {lines.length > 1 && <button type="button" className="plain" aria-label={`Remove line ${i + 1}`} onClick={() => setLines(lines.filter((x) => x.key !== l.key))}>Remove</button>}
        </fieldset>
      ))}
      <p><button type="button" className="plain" onClick={() => setLines([...lines, blank()])}>Add another line</button></p>
      <p>Taxable {showMoney(taxable)} + {interState ? `IGST ${showMoney(tax)}` : `CGST ${showMoney(Math.floor(tax / 2))} + SGST ${showMoney(tax - Math.floor(tax / 2))}`} = <strong>{showMoney(taxable + tax)}</strong>. This must match the printed total to within ₹5.</p>
      <button disabled={pending}>{pending ? 'Saving…' : 'Save and add stock'}</button>
      <Message value={message} />
    </form>
  )
}
