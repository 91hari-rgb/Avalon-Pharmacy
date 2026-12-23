import { eq } from 'drizzle-orm'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { MedicineForm } from '@/components/medicine-form'
import { getDb } from '@/lib/db'
import { medicines } from '@/lib/db/schema'
import { pageShop, pageUser } from '@/lib/session'

export default async function EditMedicine({ params }: { params: Promise<{ id: string }> }) {
  await pageUser('pharmacist')
  const { gstRates } = await pageShop()
  const { id } = await params
  const [medicine] = /^\d{1,9}$/.test(id) ? await getDb().select().from(medicines).where(eq(medicines.id, Number(id))) : []
  if (!medicine) notFound()
  return (
    <>
      <p><Link href="/medicines">All medicines</Link></p>
      <h1>{medicine.name}</h1>
      <section className="card"><MedicineForm medicine={medicine} rates={gstRates} /><p className="muted">A new pack size applies to future purchases. Stock already received keeps its own pack size. A new GST rate applies to bills from now on.</p></section>
      <p><Link href={`/stock?q=${encodeURIComponent(medicine.name)}`}>See its batches</Link></p>
    </>
  )
}
