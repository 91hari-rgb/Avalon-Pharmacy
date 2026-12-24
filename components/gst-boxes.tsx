'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { parseHalfRate, parseRate, showHalf, showRate } from '@/lib/gst'

/**
 * CGST and SGST boxes that together give one GST rate, or a single IGST box.
 * SGST copies CGST, and the other way round, until both have been typed. After that they must match.
 */
export function GstBoxes({ value, onChange, name, rates, igst, any }: {
  /** The total rate to start with. Null leaves the boxes empty. */
  value: number | null
  onChange?: (total: number | null) => void
  /** Sends the total with a form under this name. */
  name?: string
  /** The shop's list, for suggestions. */
  rates: number[]
  igst?: boolean
  /** Allow rates that are not on the list. */
  any?: boolean
}) {
  const start = () => ({ cgst: value === null ? '' : showHalf(value), sgst: value === null ? '' : showHalf(value), igst: value === null ? '' : String(value / 100), typed: '' })
  const [text, setText] = useState(start)
  const list = useId()
  const last = useRef<HTMLInputElement>(null)

  const read = (t: typeof text) => {
    if (igst) return parseRate(t.igst)
    const [c, s] = [parseHalfRate(t.cgst), parseHalfRate(t.sgst)]
    return c === s ? c : null
  }
  const total = read(text)
  const empty = igst ? !text.igst : !text.cgst && !text.sgst
  const problem = empty ? ''
    : !igst && parseHalfRate(text.cgst) !== null && parseHalfRate(text.sgst) !== null && total === null ? 'CGST and SGST must be the same. Check the bill.'
      : total === null ? 'Enter a percentage such as 2.5.'
        : !any && !rates.includes(total) ? `GST ${showRate(total)} is not on your list. Add it on the GST rates page.` : ''

  // Stops the form being saved while the boxes are wrong.
  useEffect(() => { last.current?.setCustomValidity(problem) }, [problem])
  // A form that clears itself after saving must clear these too.
  const reset = useRef(start)
  reset.current = start
  useEffect(() => {
    const form = last.current?.form
    const clear = () => setText(reset.current())
    form?.addEventListener('reset', clear)
    return () => form?.removeEventListener('reset', clear)
  }, [])

  function type(box: 'cgst' | 'sgst' | 'igst', v: string) {
    const other = box === 'cgst' ? 'sgst' : 'cgst'
    const next = { ...text, [box]: v }
    if (box !== 'igst') {
      if (!text.typed || text.typed === box) Object.assign(next, { [other]: v, typed: box })
      else next.typed = 'both'
      // Once they agree again, or both are emptied, either one can lead.
      if (next.typed === 'both' && next.cgst === next.sgst) next.typed = ''
    }
    setText(next)
    onChange?.(read(next))
  }
  const box = (key: 'cgst' | 'sgst' | 'igst', isLast: boolean) => (
    <label>{key.toUpperCase()} %
      <input ref={isLast ? last : undefined} className="short" inputMode="decimal" autoComplete="off" list={list} required value={text[key]} onChange={(e) => type(key, e.target.value)} />
    </label>
  )
  return (
    <div className="gst">
      <div className="row">{igst ? box('igst', true) : <>{box('cgst', false)}{box('sgst', true)}</>}{total !== null && !igst && <span className="muted">Total GST {showRate(total)}</span>}</div>
      <datalist id={list}>{rates.map((r) => <option key={r} value={igst ? r / 100 : showHalf(r)} />)}</datalist>
      {name && <input type="hidden" name={name} value={total ?? ''} />}
      <span className="bad" role="status">{problem}</span>
    </div>
  )
}
