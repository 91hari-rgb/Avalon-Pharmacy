'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState, useTransition } from 'react'
import { formatMoney, parseMoney } from '@/lib/format'
import { allocate, priceSale, UserError } from '@/lib/sale-math'
import type { SellableMedicine } from '@/lib/stock'
import { recordSaleAction, searchAction } from '../actions'

interface Line { medicine: SellableMedicine; quantity: string }

function preview(lines: Line[], discountText: string, today: string) {
  try {
    const discount = parseMoney(discountText || '0')
    if (discount === null) throw new UserError('Enter the discount as a plain amount.')
    const items = lines.flatMap(({ medicine, quantity }) => {
      try {
        return allocate(medicine.batches, Number(quantity), today).map((a) => ({ ...a, taxBps: medicine.taxBps }))
      } catch (e) {
        throw e instanceof UserError ? new UserError(`${medicine.name}: ${e.message}`) : e
      }
    })
    return { bill: priceSale(items, discount), error: '' }
  } catch (e) {
    if (e instanceof UserError) return { bill: null, error: e.message }
    throw e
  }
}

export function Till({ today, currency }: { today: string; currency: string }) {
  const router = useRouter()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SellableMedicine[] | null>(null)
  const [lines, setLines] = useState<Line[]>([])
  const [discount, setDiscount] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [prescriptionRef, setPrescriptionRef] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'card' | 'digital'>('cash')
  const [error, setError] = useState('')
  const [pending, start] = useTransition()
  // Same id for every retry of this bill, so it can only be charged once.
  const requestId = useRef('')

  useEffect(() => {
    if (!query.trim()) return setResults(null)
    let current = true
    const timer = setTimeout(() => {
      searchAction(query).then(
        (r) => { if (current) setResults(r) },
        () => { if (current) setError('Search failed. Check the connection and try again.') },
      )
    }, 200)
    return () => { current = false; clearTimeout(timer) }
  }, [query])

  function add(medicine: SellableMedicine) {
    setLines((ls) => ls.some((l) => l.medicine.id === medicine.id)
      ? ls.map((l) => (l.medicine.id === medicine.id ? { medicine, quantity: String(Number(l.quantity) + 1) } : l))
      : [...ls, { medicine, quantity: '1' }])
    setQuery('')
    setError('')
  }

  const { bill, error: problem } = preview(lines, discount, today)
  const needsPrescription = lines.some((l) => l.medicine.prescriptionRequired)
  const money = (n: number) => formatMoney(n, currency)

  function charge() {
    if (!bill) return
    requestId.current ||= crypto.randomUUID()
    start(async () => {
      try {
        const r = await recordSaleAction({
          requestId: requestId.current, customerName, prescriptionRef, paymentMethod, discount: bill.discount, expectedTotal: bill.total,
          items: lines.map((l) => ({ medicineId: l.medicine.id, quantity: Number(l.quantity) })),
        })
        if (r.ok) return router.push(`/sales/${r.data}`)
        setError(r.message)
        // Reload stock and prices so the bill shows what is available now.
        const fresh = await Promise.all(lines.map(async (l) => (
          (await searchAction(l.medicine.name)).find((m) => m.id === l.medicine.id) ?? l.medicine
        )))
        setLines((ls) => ls.map((l) => ({ ...l, medicine: fresh.find((m) => m.id === l.medicine.id) ?? l.medicine })))
      } catch {
        setError('Could not reach the server. It is safe to press the button again: this bill is only charged once.')
      }
    })
  }

  return (
    <>
      <section className="card">
        <label>Medicine name or barcode
          <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={async (e) => {
            // Barcode scanners type the code and press Enter.
            if (e.key !== 'Enter' || !query.trim()) return
            const found = await searchAction(query)
            const hit = found.find((m) => m.barcode === query.trim()) ?? (found.length === 1 ? found[0] : null)
            if (hit) add(hit)
          }} />
        </label>
        {results?.length === 0 && <p className="muted">No medicine matches “{query}”.</p>}
        {!!results?.length && (
          <table>
            <tbody>
              {results.map((m) => {
                const units = m.batches.reduce((a, b) => a + b.quantity, 0)
                return (
                  <tr key={m.id}>
                    <td>{m.name} {m.strength} <span className="muted">{m.genericName}</span></td>
                    <td className="num">{units} in date</td>
                    <td className="num"><button className="plain" disabled={units === 0} onClick={() => add(m)} aria-label={`Add ${m.name}`}>Add</button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </section>

      {lines.length === 0 ? <p className="muted">Search for a medicine to start the bill.</p> : (
        <section className="card">
          <table>
            <thead><tr><th>Medicine</th><th>Units</th><th>Take from batch</th><th className="num">Amount</th><th /></tr></thead>
            <tbody>
              {lines.map((l) => {
                const picked = bill?.lines.filter((b) => b.batch && l.medicine.batches.some((x) => x.id === b.batch.id)) ?? []
                return (
                  <tr key={l.medicine.id}>
                    <td>{l.medicine.name} {l.medicine.strength}</td>
                    <td><input type="number" min="1" aria-label={`Units of ${l.medicine.name}`} value={l.quantity}
                      onChange={(e) => setLines(lines.map((x) => (x === l ? { ...l, quantity: e.target.value } : x)))} /></td>
                    <td>{picked.map((p) => (
                      <div key={p.batch.id}>{l.medicine.batches.find((b) => b.id === p.batch.id)!.batchNo}: {p.quantity} <span className="muted">(exp. {p.batch.expiryDate})</span></div>
                    ))}</td>
                    <td className="num">{bill && money(picked.reduce((a, p) => a + p.gross, 0))}</td>
                    <td className="num"><button className="plain" onClick={() => setLines(lines.filter((x) => x !== l))}>Remove</button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <div className="row" style={{ marginTop: 18 }}>
            <label>Discount<input className="short" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} /></label>
            <label>Customer (optional)<input value={customerName} onChange={(e) => setCustomerName(e.target.value)} /></label>
            {needsPrescription && <label>Prescription reference<input required value={prescriptionRef} onChange={(e) => setPrescriptionRef(e.target.value)} /></label>}
            <label>Payment
              <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}>
                <option value="cash">Cash</option><option value="card">Card</option><option value="digital">Digital</option>
              </select>
            </label>
          </div>
          {bill && <p><span className="total">{money(bill.total)}</span> <span className="muted">including {money(bill.tax)} tax</span></p>}
          {(problem || error) && <p className="bad" role="alert">{problem || error}</p>}
          <button disabled={pending || !bill || (needsPrescription && !prescriptionRef.trim())} onClick={charge}>
            {pending ? 'Saving…' : 'Complete sale'}
          </button>
        </section>
      )}
    </>
  )
}
