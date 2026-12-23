import Link from 'next/link'
import { notFound } from 'next/navigation'
import { DotBill, printedShop } from '@/components/dot-bill'
import { PrintButton } from '@/components/print-button'
import { debitNotePages, isDotPaper } from '@/lib/bill-text'
import { showDay, showExpiry } from '@/lib/dates'
import { getDb } from '@/lib/db'
import { showRate } from '@/lib/gst'
import { plainMoney, showMoney } from '@/lib/money'
import { pageShop, pageUser } from '@/lib/session'
import { getDebitNote } from '@/lib/stock'

export default async function DebitNote({ params }: { params: Promise<{ no: string }> }) {
  await pageUser('pharmacist')
  const shop = await pageShop()
  const found = await getDebitNote(getDb(), (await params).no)
  if (!found) notFound()
  const { note, supplier, items, by } = found

  const theirBill = (i: (typeof items)[number]) => (i.purchase ? `${i.purchase.supplierInvoiceNo} of ${showDay(i.purchase.invoiceDate)}` : '')
  // The GST goes back the way it came: IGST if the supplier charged IGST.
  const kinds = [...new Set(items.filter((i) => i.item.tax > 0).map((i) => `${i.batch.taxBps}|${i.purchase?.interState ?? false}`))].sort()
  const gst = kinds.map((kind) => {
    const at = items.filter((i) => i.item.tax > 0 && `${i.batch.taxBps}|${i.purchase?.interState ?? false}` === kind)
    const taxable = at.reduce((a, i) => a + i.item.taxable, 0)
    const tax = at.reduce((a, i) => a + i.item.tax, 0)
    const half = Math.floor(tax / 2)
    return `GST ${showRate(at[0].batch.taxBps)}: taxable ${plainMoney(taxable)}, ${at[0].purchase?.interState ? `IGST ${plainMoney(tax)}` : `CGST ${plainMoney(half)}, SGST ${plainMoney(tax - half)}`}`
  })
  const to = [supplier.name, supplier.phone && `Ph. ${supplier.phone}`, supplier.gstin && `GSTIN ${supplier.gstin}`].filter(Boolean).join(', ')
  const dot = isDotPaper(shop.billPaper) ? shop.billPaper : null
  const top = printedShop(shop)
  return (
    <>
      {dot && <DotBill paper={dot} pages={(columns) => debitNotePages({
        shop: top, no: note.debitNoteNo, date: showDay(note.returnedOn), supplier: to, reason: note.reason ?? '', gst, taxable: note.taxable, tax: note.tax, total: note.total,
        items: items.map((i) => ({
          name: i.medicine.name, theirBill: theirBill(i), hsn: i.batch.hsn, batch: i.batch.batchNo, expiry: showExpiry(i.batch.expiryDate), units: i.item.quantity,
          gst: i.item.tax ? showRate(i.batch.taxBps) : '', taxable: i.item.taxable, amount: i.item.taxable + i.item.tax,
        })),
      }, columns)} />}
      <div className="row no-print" style={{ marginBottom: 14 }}>
        <PrintButton /><Link className="button plain" href="/returns">All returns</Link>
      </div>
      <section className={`card bill ${dot ? 'no-print' : ''}`}>
        <div className="bill-head">
          <div><h1 style={{ margin: 0 }}>{top.name}</h1>{top.address}<br />{top.ids}</div>
          <div><strong>Debit note</strong><br />{note.debitNoteNo}<br />{showDay(note.returnedOn)}</div>
        </div>
        <p>To: {to}</p>
        {note.reason && <p>Goods returned. Reason: {note.reason}</p>}
        <table>
          <thead><tr><th>Medicine</th><th>Your bill</th><th>HSN</th><th>Batch</th><th>Expiry</th><th className="num">Units</th><th className="num">Taxable</th><th className="num">GST</th><th className="num">Amount</th></tr></thead>
          <tbody>{items.map((i) => (
            <tr key={i.item.id}>
              <td>{i.medicine.name}</td><td>{theirBill(i)}</td><td>{i.batch.hsn}</td><td>{i.batch.batchNo}</td><td>{showExpiry(i.batch.expiryDate)}</td><td className="num">{i.item.quantity}</td>
              <td className="num">{showMoney(i.item.taxable)}</td><td className="num">{i.item.tax ? showRate(i.batch.taxBps) : ''}</td><td className="num">{showMoney(i.item.taxable + i.item.tax)}</td>
            </tr>
          ))}</tbody>
        </table>
        <dl>
          <dt>Taxable</dt><dd>{showMoney(note.taxable)}</dd>
          <dt>GST</dt><dd>{showMoney(note.tax)}</dd>
          <dt><strong>Total</strong></dt><dd className="total">{showMoney(note.total)}</dd>
        </dl>
        {gst.map((g) => <p key={g} className="muted">{g}</p>)}
        <div className="bill-head" style={{ marginTop: 28 }}><span>Goods received by (name, sign, date)</span><span>For {top.name}, authorised signatory</span></div>
      </section>
      <p className="muted no-print">Made by {by}. The amount is already off what you owe {supplier.name}.</p>
    </>
  )
}
