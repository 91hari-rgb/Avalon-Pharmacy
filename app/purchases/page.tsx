import { currency, today } from '@/lib/config'
import { getDb } from '@/lib/db'
import { listMedicines } from '@/lib/stock'
import { PurchaseForm } from './form'

export default async function Purchases() {
  const now = today()
  const medicines = (await listMedicines(getDb(), now)).map(({ medicine: m }) => (
    { id: m.id, label: `${m.name} ${m.strength ?? ''} (pack of ${m.unitsPerPack})` }
  ))
  return (
    <>
      <h1>Receive stock</h1>
      {medicines.length === 0
        ? <p className="card">Add a medicine first, then come back to receive stock for it.</p>
        : <PurchaseForm medicines={medicines} today={now} currency={currency()} />}
    </>
  )
}
