'use client'

import { useState, useTransition } from 'react'
import { Message } from '@/components/action-form'
import { importAction } from '../actions'

const EXAMPLE = `name,manufacturer,hsn,gst,schedule,barcode,units_per_pack,batch,expiry,units,cost,mrp,price,rack,store_room
Example 500 tablet,Example Pharma,3004,5,H,8901234567894,10,AB123,06/28,45,18.50,25.00,25.00,A1,30`

export function ImportForm() {
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [pending, start] = useTransition()
  return (
    <form className="stack" onSubmit={(e) => {
      e.preventDefault()
      const file = new FormData(e.currentTarget).get('file') as File
      start(async () => {
        const r = await importAction(await file.text())
        setMessage(r.ok ? { ok: true, text: r.data } : { ok: false, text: r.message })
      })
    }}>
      <p style={{ margin: 0 }}>Export the stock list, arrange it in Excel with one row per batch and these headings, then save as CSV UTF-8. Units is the number of loose tablets, not strips. Barcode, rack and store_room can be empty. Store_room is how many of the units are in the store room. Cost, MRP and price are per pack; cost is without GST if the shop claims GST back.</p>
      <textarea readOnly rows={3} value={EXAMPLE} aria-label="Example file" />
      <label>CSV file<input type="file" name="file" accept=".csv,text/csv" required /></label>
      <button disabled={pending}>{pending ? 'Importing…' : 'Import stock'}</button>
      <Message value={message} />
    </form>
  )
}
