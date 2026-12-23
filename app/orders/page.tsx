import Link from 'next/link'
import { showDay, today } from '@/lib/dates'
import { getDb } from '@/lib/db'
import { suppliers as suppliersTable } from '@/lib/db/schema'
import { allMedicineNames, listOrders, suggestOrder } from '@/lib/orders'
import { pageShop, pageUser } from '@/lib/session'
import { OrderForm } from './form'

const COVER = [7, 15, 30, 45, 60]

export default async function Orders({ searchParams }: { searchParams: Promise<{ supplier?: string; days?: string }> }) {
  await pageUser('pharmacist')
  await pageShop()
  const params = await searchParams
  const days = COVER.includes(Number(params.days)) ? Number(params.days) : 15
  const db = getDb()
  const [suppliers, orders] = await Promise.all([db.select().from(suppliersTable).orderBy(suppliersTable.name), listOrders(db)])
  const supplier = suppliers.find((s) => s.id === Number(params.supplier))
  const [suggested, medicines] = supplier ? await Promise.all([suggestOrder(db, supplier.id, days, today()), allMedicineNames(db)]) : [[], []]
  return (
    <>
      <h1>Orders to suppliers</h1>
      {suppliers.length === 0 ? <p className="card">First <Link href="/purchases">add a supplier</Link>.</p> : (
        <form className="card row">
          <label>Supplier<select name="supplier" required defaultValue={supplier?.id ?? ''}><option value="">Choose</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label>Enough stock for<select name="days" defaultValue={days}>{COVER.map((d) => <option key={d} value={d}>{d} days</option>)}</select></label>
          <button>Suggest an order</button>
        </form>
      )}
      {supplier && <OrderForm key={`${supplier.id}|${days}`} supplier={{ id: supplier.id, name: supplier.name }} suggested={suggested} medicines={medicines} />}
      <section className="card">
        <h2>Orders</h2>
        {orders.length === 0 ? <p className="muted">No orders yet.</p> : (
          <table>
            <thead><tr><th>Order no.</th><th>Date</th><th>Supplier</th><th className="num">Medicines</th><th>Status</th></tr></thead>
            <tbody>{orders.map(({ order: o, supplier: name, items }) => (
              <tr key={o.id}><td><Link href={`/orders/${o.id}`}>{o.orderNo}</Link></td><td>{showDay(o.orderedOn)}</td><td>{name}</td><td className="num">{items}</td><td className={o.status === 'open' ? 'warn' : undefined}>{o.status === 'open' ? 'Waiting' : o.status === 'received' ? 'Received' : 'Cancelled'}</td></tr>
            ))}</tbody>
          </table>
        )}
      </section>
    </>
  )
}
