'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState, useTransition } from 'react'
import { showExpiry } from '@/lib/dates'
import { UserError } from '@/lib/errors'
import { showRate } from '@/lib/gst'
import { parseMoney, showMoney } from '@/lib/money'
import { allocate, priceSale } from '@/lib/sale-math'
import type { SellableMedicine } from '@/lib/stock'
import { ScanCard } from './scan-card'
import { customerAction, discardHeldAction, holdAction, openHeldAction, recordSaleAction, refreshAction, searchAction } from '../actions'

interface Line { medicine: SellableMedicine; quantity: string }
/** The batch that would be sold first. */
const nextBatch = (m: SellableMedicine) => m.batches.reduce((a, b) => (b.expiryDate < a.expiryDate ? b : a))
const inDate = (m: SellableMedicine) => m.batches.reduce((a, b) => a + b.quantity, 0)

function preview(lines: Line[], discountText: string, today: string) {
  try {
    const discount = parseMoney(discountText || '0')
    if (discount === null) throw new UserError('Enter the discount as an amount in rupees.')
    const items = lines.flatMap(({ medicine, quantity }) => {
      try {
        return allocate(medicine.batches, Number(quantity), today).map((a) => ({ ...a, taxBps: medicine.taxBps }))
      } catch (e) {
        throw e instanceof UserError ? new UserError(`${medicine.name}: ${e.message}`) : e
      }
    })
    return { bill: priceSale(items, discount), problem: '' }
  } catch (e) {
    if (e instanceof UserError) return { bill: null, problem: e.message }
    throw e
  }
}

function inPacks(quantity: number, perPack: number) {
  if (perPack === 1 || !Number.isInteger(quantity) || quantity < perPack) return ''
  const [packs, loose] = [Math.floor(quantity / perPack), quantity % perPack]
  return `${packs} pack${packs > 1 ? 's' : ''}${loose ? ` + ${loose}` : ''}`
}

const NO_PEOPLE = { customerPhone: '', customerName: '', customerAddress: '', customerGstin: '', doctorName: '', doctorAddress: '' }

export interface HeldSummary { id: string; label: string; detail: string }

export function Till({ today, held }: { today: string; held: HeldSummary[] }) {
  const router = useRouter()
  const search = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SellableMedicine[] | null>(null)
  const [selected, setSelected] = useState(0)
  const [lines, setLines] = useState<Line[]>([])
  /** A scanned medicine waiting for Add or Cancel. */
  const [scanned, setScanned] = useState<SellableMedicine | null>(null)
  const [discount, setDiscount] = useState('')
  const [people, setPeople] = useState(NO_PEOPLE)
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'upi' | 'card' | 'credit'>('cash')
  const [error, setError] = useState('')
  const [pending, start] = useTransition()
  /** The held bill now on screen. It stays saved until it is charged, so closing the browser does not lose it. */
  const [opened, setOpened] = useState('')
  // Same id for every retry of this bill, so it can only be charged once.
  const requestId = useRef('')
  const justAdded = useRef<number | null>(null)

  useEffect(() => {
    if (!query.trim()) return setResults(null)
    let current = true
    const timer = setTimeout(() => {
      searchAction(query).then(
        (r) => {
          if (!current) return
          // Some scanners do not press Enter, so a full barcode is enough.
          const hit = r.find((m) => m.barcode === query.trim())
          if (hit) return show(hit)
          setResults(r)
          setSelected(0)
        },
        () => { if (current) setError('Search failed. Check the connection and try again.') },
      )
    }, 150)
    return () => { current = false; clearTimeout(timer) }
  }, [query])

  function show(medicine: SellableMedicine) {
    setScanned(medicine)
    setQuery('')
    setResults(null)
    setError('')
  }
  function closeScan(quantity?: number) {
    const medicine = scanned
    if (medicine && quantity) {
      setLines((ls) => ls.some((l) => l.medicine.id === medicine.id)
        ? ls.map((l) => (l.medicine.id === medicine.id ? { medicine, quantity: String(Number(l.quantity) + quantity) } : l))
        : [...ls, { medicine, quantity: String(quantity) }])
    }
    setScanned(null)
    // Ready for the next scan.
    requestAnimationFrame(() => search.current?.focus())
  }

  function add(medicine: SellableMedicine) {
    if (!inDate(medicine)) return setError(`${medicine.name} is out of stock.`)
    setLines((ls) => ls.some((l) => l.medicine.id === medicine.id)
      ? ls.map((l) => (l.medicine.id === medicine.id ? { medicine, quantity: String(Number(l.quantity) + 1) } : l))
      : [...ls, { medicine, quantity: '1' }])
    justAdded.current = medicine.id
    setScanned(null)
    setQuery('')
    setResults(null)
    setError('')
  }

  async function onSearchKey(e: React.KeyboardEvent) {
    if (e.ctrlKey) return
    if (e.key === 'Escape') return setScanned(null)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      return setSelected((s) => Math.max(0, Math.min((results?.length ?? 1) - 1, s + step)))
    }
    if (e.key !== 'Enter' || !query.trim()) return
    // A barcode scanner types the code and presses Enter before the list has loaded, so look it up afresh.
    const typed = query.trim()
    const highlighted = results?.[selected]
    try {
      const found = await searchAction(typed)
      const byBarcode = found.find((m) => m.barcode === typed)
      if (byBarcode) return show(byBarcode)
      const hit = found.find((m) => m.id === highlighted?.id) ?? (found.length === 1 ? found[0] : null)
      if (hit) add(hit)
      else if (!found.length) setError(`Nothing matches “${typed}”. If you scanned it, add the barcode to the medicine on the Medicines page.`)
    } catch {
      setError('Search failed. Check the connection and try again.')
    }
  }

  const onBill = Number(lines.find((l) => l.medicine.id === scanned?.id)?.quantity ?? 0) || 0
  /** True while Add or Cancel is awaited. With nothing left to add, the card is only information. */
  const asking = !!scanned && inDate(scanned) > onBill

  const { bill, problem } = preview(lines, discount, today)
  const strictest = lines.some((l) => ['H1', 'X'].includes(l.medicine.schedule)) ? 2 : lines.some((l) => l.medicine.schedule === 'H') ? 1 : 0
  const missing = [
    (strictest > 0 || paymentMethod === 'credit') && !people.customerName.trim() && (strictest ? 'patient’s name' : 'customer’s name'),
    paymentMethod === 'credit' && !people.customerPhone.trim() && 'phone number',
    strictest > 1 && !people.customerAddress.trim() && 'patient’s address',
    strictest > 0 && !people.doctorName.trim() && 'doctor’s name',
    strictest > 1 && !people.doctorAddress.trim() && 'doctor’s address',
  ].filter(Boolean)
  const ready = !asking && !!bill && lines.length > 0 && !missing.length && !pending

  const charge = useCallback(() => {
    if (!ready || !bill) return
    requestId.current ||= crypto.randomUUID()
    start(async () => {
      try {
        const r = await recordSaleAction({
          requestId: requestId.current, ...people, paymentMethod, discount: bill.discount, expectedTotal: bill.total,
          items: lines.map((l) => ({ medicineId: l.medicine.id, quantity: Number(l.quantity) })),
        })
        if (r.ok) return router.push(`/sales/${r.data}`)
        setError(r.message)
        // Reload stock and prices so the bill shows what is available now.
        const fresh = await refreshAction(lines.map((l) => l.medicine.id))
        setLines((ls) => ls.map((l) => ({ ...l, medicine: fresh.find((m) => m.id === l.medicine.id) ?? l.medicine })))
      } catch {
        setError('Could not reach the server. It is safe to try again: this bill is only charged once.')
      }
    })
  }, [ready, bill, lines, people, paymentMethod, router])

  /** Puts the current bill aside. Returns false if that failed, so nothing typed is lost. */
  const hold = useCallback(async () => {
    if (!lines.length) return true
    requestId.current ||= crypto.randomUUID()
    const r = await holdAction({
      id: requestId.current, discount, people, paymentMethod, lines: lines.map((l) => ({ medicineId: l.medicine.id, quantity: l.quantity })),
    })
    if (!r.ok) {
      setError(r.message)
      return false
    }
    requestId.current = ''
    setOpened('')
    setLines([])
    setDiscount('')
    setPeople(NO_PEOPLE)
    setPaymentMethod('cash')
    setError('')
    search.current?.focus()
    return true
  }, [lines, discount, people, paymentMethod])

  const attempt = useCallback((work: () => Promise<unknown>) => {
    if (asking) return setError(`Add or cancel ${scanned.name} first.`)
    if (!pending) start(async () => { try { await work() } catch { setError('Could not reach the server. Try again.') } })
  }, [pending, asking, scanned])

  const openHeld = (id: string) => attempt(async () => {
    if (!(await hold())) return
    const r = await openHeldAction(id)
    if (!r.ok) return setError(r.message)
    const { contents: c, medicines } = r.data
    requestId.current = id
    setOpened(id)
    setLines(c.lines.flatMap((l) => {
      const medicine = medicines.find((m) => m.id === l.medicineId)
      return medicine ? [{ medicine, quantity: l.quantity }] : []
    }))
    setDiscount(c.discount)
    setPeople(c.people)
    setPaymentMethod(c.paymentMethod)
  })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === 'Enter') { e.preventDefault(); charge() }
      if (e.key === 'F9') { e.preventDefault(); if (!e.repeat) attempt(hold) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [charge, attempt, hold])

  const person = (name: keyof typeof NO_PEOPLE, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label>{label}<input value={people[name]} onChange={(e) => setPeople({ ...people, [name]: e.target.value })} {...extra} /></label>
  )

  const waiting = held.filter((h) => h.id !== opened)
  return (
    <>
      {waiting.length > 0 && (
        <section className="card" aria-label="Held bills">
          <h2>Held bills</h2>
          <ul className="held">{waiting.map((h) => (
            <li key={h.id}>
              <button className="plain" disabled={pending} onClick={() => openHeld(h.id)}><strong>{h.label}</strong> {h.detail}</button>
              <button className="plain" disabled={pending} aria-label={`Discard held bill for ${h.label}`}
                onClick={() => confirm(`Discard the held bill for ${h.label}?`) && attempt(async () => { const r = await discardHeldAction(h.id); if (!r.ok) setError(r.message) })}>Discard</button>
            </li>
          ))}</ul>
        </section>
      )}
      <section className="card">
        <label>Medicine name or barcode
          <input ref={search} autoFocus disabled={asking} role="combobox" aria-expanded={!!results?.length} aria-controls="results" aria-activedescendant={results?.length ? `result-${selected}` : undefined}
            value={query} onChange={(e) => { setQuery(e.target.value); setError('') }} onKeyDown={onSearchKey} />
        </label>
        {results?.length === 0 && <p className="muted">Nothing matches “{query}”.</p>}
        {!!results?.length && (
          <ul className="results" id="results" role="listbox" aria-label="Matching medicines">
            {results.map((m, i) => (
              <li key={m.id} id={`result-${i}`} role="option" aria-selected={i === selected} aria-disabled={!inDate(m)} onMouseEnter={() => setSelected(i)} onClick={() => add(m)}>
                <span>{m.name} <span className="muted">{[m.genericName, m.manufacturer].filter(Boolean).join(', ')}</span></span>
                <span className="muted">{m.rack && `Rack ${m.rack}`}</span>
                <span>{inDate(m) ? `${inDate(m)} in stock, ${showMoney(nextBatch(m).packPrice)} a pack` : 'Out of stock'}</span>
              </li>
            ))}
          </ul>
        )}
        {error && <p className="bad" role="alert">{error}</p>}
      </section>

      {scanned && (
        <ScanCard key={scanned.id} medicine={scanned} today={today} onAdd={closeScan} onCancel={() => closeScan()}
          onBill={onBill} />
      )}

      {lines.length === 0 ? (
        <p className="muted">Scan a barcode to see its stock and price, then add or cancel it. Or type a name, pick with the arrow keys and press Enter. Enter the number of tablets, then Enter again for the next medicine. Ctrl + Enter saves the bill. F9 holds it so you can serve someone else.</p>
      ) : (
        <>
          <section className="card">
            <table>
              <thead><tr><th>Medicine</th><th>Units</th><th>Take from batch</th><th className="num">GST</th><th className="num">Amount</th><th /></tr></thead>
              <tbody>
                {lines.map((l) => {
                  const m = l.medicine
                  const picked = bill?.lines.filter((b) => b.batch.id && m.batches.some((x) => x.id === b.batch.id)) ?? []
                  return (
                    <tr key={m.id}>
                      <td>{m.name}{m.schedule !== 'none' && <span className="warn"> Schedule {m.schedule}</span>}</td>
                      <td>
                        <input type="number" min="1" aria-label={`Units of ${m.name}`} value={l.quantity}
                          ref={(el) => { if (el && justAdded.current === m.id) { justAdded.current = null; el.focus(); el.select() } }}
                          onChange={(e) => setLines(lines.map((x) => (x === l ? { ...l, quantity: e.target.value } : x)))}
                          onKeyDown={(e) => { if (e.key === 'Enter' && !e.ctrlKey) search.current?.focus() }} />{' '}
                        <span className="muted">{inPacks(Number(l.quantity), m.unitsPerPack)}</span>
                      </td>
                      <td>{picked.map((p) => (
                        <div key={p.batch.id}>{m.batches.find((b) => b.id === p.batch.id)!.batchNo}: {p.quantity} <span className="muted">(exp. {showExpiry(p.batch.expiryDate)})</span></div>
                      ))}</td>
                      <td className="num">{showRate(m.taxBps)}</td>
                      <td className="num">{bill && showMoney(picked.reduce((a, p) => a + p.gross, 0))}</td>
                      <td className="num"><button className="plain" onClick={() => setLines(lines.filter((x) => x !== l))} aria-label={`Remove ${m.name}`}>Remove</button></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>
          <section className="card">
            <div className="row">
              {person('customerPhone', 'Customer phone', {
                inputMode: 'numeric', maxLength: 10,
                onBlur: async () => {
                  if (!/^\d{10}$/.test(people.customerPhone)) return
                  const c = await customerAction(people.customerPhone).catch(() => null)
                  if (c) setPeople((p) => ({ ...p, customerName: p.customerName || c.name, customerAddress: p.customerAddress || (c.address ?? ''), customerGstin: p.customerGstin || (c.gstin ?? '') }))
                },
              })}
              {person('customerName', strictest ? 'Patient name (required)' : 'Customer name')}
              {person('customerAddress', strictest > 1 ? 'Patient address (required)' : 'Address')}
              {person('doctorName', strictest ? 'Doctor name (required)' : 'Doctor name')}
              {strictest > 1 && person('doctorAddress', 'Doctor address (required)')}
              {person('customerGstin', 'Buyer GSTIN, business only', { maxLength: 15 })}
            </div>
          </section>
          <section className="card checkout">
            <div className="row">
              <label>Discount (₹)<input className="short" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} /></label>
              <label>Paid by
                <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}>
                  <option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="credit">Credit (pay later)</option>
                </select>
              </label>
            </div>
            <div>
              {bill && <><div className="total">{showMoney(bill.total)}</div><div className="muted">GST included {showMoney(bill.tax)}, round off {showMoney(bill.roundOff)}</div></>}
              {problem && <p className="bad" role="alert">{problem}</p>}
              {bill && missing.length > 0 && <p className="warn">Still needed: {missing.join(', ')}.</p>}
            </div>
            <div className="row">
              <button className="plain" disabled={pending} onClick={() => attempt(hold)}>Hold bill (F9)</button>
              <button disabled={!ready} onClick={charge}>{pending ? 'Saving…' : 'Save bill (Ctrl + Enter)'}</button>
            </div>
          </section>
        </>
      )}
    </>
  )
}
