import Link from 'next/link'
import { notFound } from 'next/navigation'
import { DotBill } from '@/components/dot-bill'
import { allowed } from '@/lib/auth'
import { isDotPaper } from '@/lib/bill-text'
import { showDay, showExpiry } from '@/lib/dates'
import { getDb } from '@/lib/db'
import { showRate } from '@/lib/gst'
import { showMoney } from '@/lib/money'
import { pageShop, pageUser } from '@/lib/session'
import { getSale } from '@/lib/stock'
import { PrintButton, ReturnForm } from './tools'

export default async function Bill({ params }: { params: Promise<{ id: string }> }) {
  const user = await pageUser()
  const shop = await pageShop()
  const { id } = await params
  const found = /^\d{1,9}$/.test(id) ? await getSale(getDb(), Number(id)) : null
  if (!found) notFound()
  const { sale, items, by, returns } = found

  const taxed = items.some((i) => i.item.taxBps > 0)
  const exempt = items.some((i) => i.item.taxBps === 0)
  const title = shop.gstScheme === 'unregistered' ? 'Cash memo' : !taxed ? 'Bill of supply' : exempt ? 'Invoice-cum-bill of supply' : 'Tax invoice'
  const rates = [...new Set(items.map((i) => i.item.taxBps))].filter((r) => r > 0).sort((a, b) => a - b).map((r) => {
    const at = items.filter((i) => i.item.taxBps === r).map((i) => i.item)
    const tax = at.reduce((a, i) => a + i.tax, 0)
    return { rate: r, taxable: at.reduce((a, i) => a + i.net, 0) - tax, tax }
  })
  const dot = isDotPaper(shop.billPaper) ? shop.billPaper : null
  const paidBy = sale.paymentMethod === 'credit' ? 'Credit bill' : `Paid by ${sale.paymentMethod === 'upi' ? 'UPI' : sale.paymentMethod}`
  const declaration = shop.gstScheme === 'composition' ? 'Composition taxable person, not eligible to collect tax on supplies.' : undefined
  const people = [
    sale.customerName && `Name: ${[sale.customerName, sale.customerAddress, sale.customerGstin && `GSTIN ${sale.customerGstin}`].filter(Boolean).join(', ')}`,
    sale.doctorName && `Prescribed by: ${[sale.doctorName, sale.doctorAddress].filter(Boolean).join(', ')}`,
  ].filter((p) => !!p) as string[]
  return (
    <>
      {dot && <DotBill paper={dot} bill={{
        shop: {
          name: shop.name, address: [shop.address, shop.phone && `Ph. ${shop.phone}`].filter(Boolean).join(', '),
          ids: [shop.gstin && `GSTIN ${shop.gstin}`, shop.drugLicence && `D.L. No. ${shop.drugLicence}`].filter(Boolean).join('  '),
        },
        title, invoiceNo: sale.invoiceNo, date: showDay(sale.soldOn), paidBy, note: declaration, people,
        items: items.map(({ item, batch, medicine }) => ({
          name: item.schedule === 'none' ? medicine.name : `${medicine.name} (${item.schedule})`, manufacturer: medicine.manufacturer ?? '', hsn: item.hsn,
          batch: batch.batchNo, expiry: showExpiry(batch.expiryDate), mrp: batch.packMrp, units: item.quantity, gst: taxed ? showRate(item.taxBps) : '', amount: item.gross,
        })),
        totals: [
          ['Total', sale.subtotal], ...(sale.discount ? [['Discount', -sale.discount] as [string, number]] : []),
          ...(sale.roundOff ? [['Round off', sale.roundOff] as [string, number]] : []), ['TO PAY Rs.', sale.total],
        ],
        gst: rates.map((r) => ({ rate: showRate(r.rate), taxable: r.taxable, tax: r.tax })), billedBy: by,
      }} />}
      <div className="row no-print" style={{ marginBottom: 14 }}>
        <PrintButton /><Link className="button plain" href="/pos">New bill</Link>
      </div>
      <section className={`card bill ${dot ? 'no-print' : ''}`}>
        <div className="bill-head">
          <div>
            <h1 style={{ margin: 0 }}>{shop.name}</h1>
            {shop.address}{shop.phone && <>, Ph. {shop.phone}</>}
            {shop.gstin && <><br />GSTIN {shop.gstin}</>}
            {shop.drugLicence && <><br />D.L. No. {shop.drugLicence}</>}
          </div>
          <div>
            <strong>{title}</strong><br />
            {sale.invoiceNo}<br />{showDay(sale.soldOn)}<br />
            {paidBy}
          </div>
        </div>
        {declaration && <p>{declaration}</p>}
        {people.map((p) => <p key={p}>{p}</p>)}
        <table>
          <thead><tr><th>Medicine</th><th>Mfr.</th><th>HSN</th><th>Batch</th><th>Expiry</th><th className="num">MRP/pack</th><th className="num">Units</th>{taxed && <th className="num">GST</th>}<th className="num">Amount</th></tr></thead>
          <tbody>{items.map(({ item, batch, medicine }) => (
            <tr key={item.id}>
              <td>{medicine.name}{item.schedule !== 'none' && ` (${item.schedule})`}</td><td>{medicine.manufacturer}</td><td>{item.hsn}</td><td>{batch.batchNo}</td><td>{showExpiry(batch.expiryDate)}</td>
              <td className="num">{showMoney(batch.packMrp)}</td><td className="num">{item.quantity}</td>{taxed && <td className="num">{showRate(item.taxBps)}</td>}<td className="num">{showMoney(item.gross)}</td>
            </tr>
          ))}</tbody>
        </table>
        <dl>
          <dt>Total</dt><dd>{showMoney(sale.subtotal)}</dd>
          {sale.discount > 0 && <><dt>Discount</dt><dd>−{showMoney(sale.discount)}</dd></>}
          {sale.roundOff !== 0 && <><dt>Round off</dt><dd>{showMoney(sale.roundOff)}</dd></>}
          <dt><strong>To pay</strong></dt><dd className="total">{showMoney(sale.total)}</dd>
        </dl>
        {rates.length > 0 && (
          <>
            <p className="muted">Prices include GST:</p>
            <table>
              <thead><tr><th>GST rate</th><th className="num">Taxable value</th><th className="num">CGST</th><th className="num">SGST</th></tr></thead>
              <tbody>{rates.map((r) => (
                <tr key={r.rate}><td>{showRate(r.rate)} (CGST {showRate(r.rate / 2)} + SGST {showRate(r.rate / 2)})</td><td className="num">{showMoney(r.taxable)}</td><td className="num">{showMoney(r.tax / 2)}</td><td className="num">{showMoney(r.tax / 2)}</td></tr>
              ))}</tbody>
            </table>
          </>
        )}
        <div className="bill-head" style={{ marginTop: 28 }}><span>Billed by {by}</span><span>Registered pharmacist / authorised signatory</span></div>
      </section>
      {returns.length > 0 && (
        <section className="card no-print">
          <h2>Returns on this bill</h2>
          {returns.map((r) => <p key={r.id}>{r.creditNoteNo}, {showDay(r.returnedOn)}: {showMoney(r.total)} {r.refundMethod === 'credit' ? 'taken off what the customer owes' : `refunded by ${r.refundMethod === 'upi' ? 'UPI' : r.refundMethod}`}.{r.reason && ` Reason: ${r.reason}.`}</p>)}
        </section>
      )}
      {allowed(user, 'pharmacist') && items.some((i) => i.returned < i.item.quantity) && (
        <ReturnForm saleId={sale.id} credit={sale.paymentMethod === 'credit'}
          lines={items.filter((i) => i.returned < i.item.quantity).map((i) => ({ id: i.item.id, label: `${i.medicine.name}, batch ${i.batch.batchNo}`, left: i.item.quantity - i.returned }))} />
      )}
    </>
  )
}
