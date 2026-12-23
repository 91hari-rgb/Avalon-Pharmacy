import { asc } from 'drizzle-orm'
import { ReportTable } from '@/components/report-table'
import { SupplierForm } from '@/components/supplier-form'
import { addDays, today } from '@/lib/dates'
import { getDb } from '@/lib/db'
import { medicines, suppliers } from '@/lib/db/schema'
import { getOrder } from '@/lib/orders'
import { getReport } from '@/lib/reports'
import { pageShop, pageUser } from '@/lib/session'
import { PurchaseForm } from './form'

export default async function Purchases({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  await pageUser('pharmacist')
  const shop = await pageShop()
  const db = getDb()
  const now = today()
  const orderId = Number((await searchParams).order) || 0
  const [ms, ss, tables, order] = await Promise.all([
    db.select({ id: medicines.id, name: medicines.name, unitsPerPack: medicines.unitsPerPack, taxBps: medicines.taxBps }).from(medicines).orderBy(asc(medicines.name)),
    db.select({ id: suppliers.id, name: suppliers.name, gstin: suppliers.gstin }).from(suppliers).orderBy(asc(suppliers.name)),
    getReport('purchases').run(db, { from: addDays(now, -30), to: now, today: now }, shop),
    orderId ? getOrder(db, orderId) : null,
  ])
  return (
    <>
      <h1>Purchases</h1>
      <details className="card" open={ss.length === 0}><summary>Add a supplier</summary><div style={{ marginTop: 12 }}><SupplierForm /></div></details>
      {ms.length === 0 || ss.length === 0
        ? <p className="card">To enter a purchase, first add {[!ss.length && 'a supplier above', !ms.length && 'the medicines on the Medicines page'].filter(Boolean).join(' and ')}.</p>
        : <PurchaseForm key={orderId} medicines={ms} suppliers={ss} shopGstin={shop.gstin} today={now} order={order?.order.status === 'open' ? {
          id: order.order.id, orderNo: order.order.orderNo, supplierId: order.order.supplierId,
          lines: order.items.map((i) => ({ medicine: i.medicine.name, packs: i.packs, taxBps: i.medicine.taxBps })),
        } : undefined} />}
      <h2>Last 30 days</h2>
      {tables.map((t) => <ReportTable key={t.title} table={t} />)}
    </>
  )
}
