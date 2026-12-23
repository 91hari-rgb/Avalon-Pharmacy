import Link from 'next/link'
import { MedicineForm } from '@/components/medicine-form'
import { today } from '@/lib/dates'
import { getDb } from '@/lib/db'
import { showRate } from '@/lib/gst'
import { pageShop, pageUser } from '@/lib/session'
import { listMedicines } from '@/lib/stock'

const SHOWN = 200

export default async function Medicines({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await pageUser('pharmacist')
  const { gstRates } = await pageShop()
  const q = String((await searchParams).q ?? '')
  const rows = await listMedicines(getDb(), today(), q)
  return (
    <>
      <h1>Medicines</h1>
      <section className="card"><h2>Add a medicine</h2><MedicineForm rates={gstRates} /></section>
      <form className="card row"><label>Name, generic name or barcode<input name="q" defaultValue={q} /></label><button>Search</button></form>
      <section className="card">
        {rows.length === 0 ? <p className="muted">{q ? 'No medicine matches.' : 'No medicines yet. Add one above, or import your stock in Settings.'}</p> : (
          <table>
            <thead><tr><th>Name</th><th>Generic name</th><th>Manufacturer</th><th>Schedule</th><th>HSN</th><th className="num">GST</th><th className="num">Units per pack</th><th>Rack</th><th className="num">Units in date</th></tr></thead>
            <tbody>{rows.slice(0, SHOWN).map(({ medicine: m, available }) => (
              <tr key={m.id}>
                <td><Link href={`/medicines/${m.id}`}>{m.name}</Link></td><td>{m.genericName}</td><td>{m.manufacturer}</td><td>{m.schedule !== 'none' && m.schedule}</td><td>{m.hsn}</td>
                <td className="num">{showRate(m.taxBps)}</td><td className="num">{m.unitsPerPack}</td><td>{m.rack}</td><td className="num">{available}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
        {rows.length > SHOWN && <p className="muted">Showing {SHOWN} of {rows.length}. Search to narrow the list.</p>}
      </section>
    </>
  )
}
