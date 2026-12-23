import Link from 'next/link'
import { notFound } from 'next/navigation'
import { currency, pharmacyName } from '@/lib/config'
import { getDb } from '@/lib/db'
import { formatMoney } from '@/lib/format'
import { getSale } from '@/lib/stock'

export default async function Receipt({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const found = /^\d{1,9}$/.test(id) ? await getSale(getDb(), Number(id)) : null
  if (!found) notFound()
  const { sale, items } = found
  const money = (n: number) => formatMoney(n, currency())
  return (
    <section className="card">
      <h1>{pharmacyName()}</h1>
      <p>
        Invoice {sale.invoiceNo}, {sale.soldOn}. Paid by {sale.paymentMethod}.
        {sale.customerName && <><br />Customer: {sale.customerName}</>}
        {sale.prescriptionRef && <><br />Prescription: {sale.prescriptionRef}</>}
      </p>
      <table>
        <thead><tr><th>Medicine</th><th>Batch</th><th>Expires</th><th className="num">Units</th><th className="num">Amount</th></tr></thead>
        <tbody>
          {items.map(({ item, batch, medicine }) => (
            <tr key={item.id}>
              <td>{medicine.name} {medicine.strength}</td><td>{batch.batchNo}</td><td>{batch.expiryDate}</td>
              <td className="num">{item.quantity}</td><td className="num">{money(item.gross)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {sale.discount > 0 && <p>Discount: {money(sale.discount)}</p>}
      <p><span className="total">{money(sale.total)}</span> <span className="muted">including {money(sale.tax)} tax</span></p>
      <p className="no-print"><Link href="/pos">Start another sale</Link></p>
    </section>
  )
}
