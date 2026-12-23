import { addDays, today } from '@/lib/dates'
import { getDb } from '@/lib/db'
import { suppliers } from '@/lib/db/schema'
import { pageShop, pageUser } from '@/lib/session'
import { listBatches } from '@/lib/stock'
import { BatchTable } from './table'

export default async function Stock({ searchParams }: { searchParams: Promise<{ q?: string; show?: string }> }) {
  await pageUser('pharmacist')
  await pageShop()
  const params = await searchParams
  const q = String(params.q ?? '')
  const expiring = params.show === 'expiring'
  const now = today()
  const db = getDb()
  const [rows, ss] = await Promise.all([
    listBatches(db, { query: q, expiringBy: expiring ? addDays(now, 90) : undefined }),
    db.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).orderBy(suppliers.name),
  ])
  return (
    <>
      <h1>Stock by batch</h1>
      <form className="card row">
        <label>Medicine, batch or supplier<input name="q" defaultValue={q} /></label>
        <label>Show<select name="show" defaultValue={expiring ? 'expiring' : ''}><option value="">All stock</option><option value="expiring">Expired or expiring in 90 days</option></select></label>
        <button>Show</button>
      </form>
      <BatchTable key={`${q}|${expiring}`} today={now} suppliers={ss} rows={rows.map(({ batch: b, medicine: m, supplier: s }) => ({
        id: b.id, medicine: m.name, rack: m.rack, batchNo: b.batchNo, expiryDate: b.expiryDate, quantity: b.quantity,
        packPrice: b.packPrice, unitsPerPack: b.unitsPerPack, supplierId: s?.id ?? null, supplier: s?.name ?? 'Opening stock',
      }))} />
      {rows.length === 500 && <p className="muted">Showing the 500 soonest to expire. Search to find others.</p>}
    </>
  )
}
