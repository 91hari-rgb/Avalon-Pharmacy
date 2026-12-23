import { addDays, today } from '@/lib/dates'
import { getDb } from '@/lib/db'
import { suppliers } from '@/lib/db/schema'
import { pageShop, pageUser } from '@/lib/session'
import { rackOf } from '@/lib/place'
import { listBatches, listRacks } from '@/lib/stock'
import Link from 'next/link'
import { BatchTable } from './table'

export default async function Stock({ searchParams }: { searchParams: Promise<{ q?: string; show?: string }> }) {
  await pageUser('pharmacist')
  await pageShop()
  const params = await searchParams
  const q = String(params.q ?? '')
  const expiring = params.show === 'expiring'
  const now = today()
  const db = getDb()
  const store = params.show === 'store'
  const [rows, ss, racks] = await Promise.all([
    listBatches(db, { query: q, expiringBy: expiring ? addDays(now, 90) : undefined, storeRoom: store }),
    db.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).orderBy(suppliers.name),
    listRacks(db),
  ])
  return (
    <>
      <h1>Stock by batch</h1>
      <p><Link className="button" href="/purchases">Enter stock coming in</Link></p>
      <form className="card row">
        <label>Medicine, batch, supplier or rack<input name="q" defaultValue={q} /></label>
        <label>Show<select name="show" defaultValue={expiring ? 'expiring' : store ? 'store' : ''}><option value="">All stock</option><option value="expiring">Expired or expiring in 90 days</option><option value="store">In the store room</option></select></label>
        <button>Show</button>
      </form>
      <BatchTable key={`${q}|${params.show}`} racks={racks} today={now} suppliers={ss} rows={rows.map(({ batch: b, medicine: m, supplier: s }) => ({
        id: b.id, medicine: m.name, rack: rackOf(b, m.rack), storeRoom: b.storeRoom, batchNo: b.batchNo, expiryDate: b.expiryDate, quantity: b.quantity,
        packPrice: b.packPrice, unitsPerPack: b.unitsPerPack, supplierId: s?.id ?? null, supplier: s?.name ?? 'Opening stock',
      }))} />
      {rows.length === 500 && <p className="muted">Showing the 500 soonest to expire. Search to find others.</p>}
    </>
  )
}
