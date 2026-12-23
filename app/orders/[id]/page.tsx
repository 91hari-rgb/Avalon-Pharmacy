import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import { showDay } from '@/lib/dates'
import { getDb } from '@/lib/db'
import { getOrder } from '@/lib/orders'
import { pageShop, pageUser } from '@/lib/session'
import { cancelOrderAction } from '../../actions'
import { PrintButton } from '@/components/print-button'

export default async function Order({ params }: { params: Promise<{ id: string }> }) {
  await pageUser('pharmacist')
  const shop = await pageShop()
  const found = await getOrder(getDb(), Number((await params).id))
  if (!found) notFound()
  const { order, supplier, items, by, invoiceNo } = found
  const received = order.status === 'received'
  return (
    <>
      <p className="no-print"><Link href="/orders">All orders</Link></p>
      <div className="row no-print" style={{ marginBottom: 14 }}>
        {order.status === 'open' && <Link className="button" href={`/purchases?order=${order.id}`}>Goods arrived: enter the bill</Link>}
        <PrintButton />
        {order.status === 'open' && <ActionForm action={cancelOrderAction} button="Cancel order" confirm="Cancel this order?" plain><input type="hidden" name="id" value={order.id} /></ActionForm>}
      </div>
      <section className="card bill">
        <div className="bill-head">
          <div>
            <h1 style={{ margin: 0 }}>{shop.name}</h1>
            {shop.address}{shop.phone && <>, Ph. {shop.phone}</>}
            {shop.gstin && <><br />GSTIN {shop.gstin}</>}
            {shop.drugLicence && <><br />D.L. No. {shop.drugLicence}</>}
          </div>
          <div><strong>Purchase order</strong><br />{order.orderNo}<br />{showDay(order.orderedOn)}{order.status === 'cancelled' && <><br /><strong className="bad">Cancelled</strong></>}</div>
        </div>
        <p>To: {supplier.name}{supplier.phone && `, Ph. ${supplier.phone}`}{supplier.gstin && `, GSTIN ${supplier.gstin}`}</p>
        {received && <p>Received on invoice {invoiceNo}.</p>}
        <table>
          <thead><tr><th>Medicine</th><th>Manufacturer</th><th className="num">Units per pack</th><th className="num">Packs ordered</th>{received && <th className="num">Packs received, with free</th>}</tr></thead>
          <tbody>{items.map(({ medicine: m, packs, arrived }) => (
            <tr key={m.id}><td>{m.name}</td><td>{m.manufacturer}</td><td className="num">{m.unitsPerPack}</td><td className="num">{packs}</td>{received && <td className={`num ${arrived < packs ? 'warn' : ''}`}>{arrived}{arrived < packs && ` (${packs - arrived} short)`}</td>}</tr>
          ))}</tbody>
        </table>
        <p>Ordered by {by}</p>
      </section>
    </>
  )
}
