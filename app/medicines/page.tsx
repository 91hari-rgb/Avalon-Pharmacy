import { today } from '@/lib/config'
import { getDb } from '@/lib/db'
import { listMedicines } from '@/lib/stock'
import { MedicineForm } from './form'

export default async function Medicines() {
  const rows = await listMedicines(getDb(), today())
  return (
    <>
      <h1>Medicines</h1>
      <MedicineForm />
      <section className="card">
        {rows.length === 0 ? <p className="muted">No medicines yet. Add the first one above.</p> : (
          <table>
            <thead><tr><th>Name</th><th>Generic</th><th>Form</th><th className="num">Units per pack</th><th className="num">Tax</th><th className="num">Units in date</th></tr></thead>
            <tbody>
              {rows.map(({ medicine: m, available }) => (
                <tr key={m.id}>
                  <td>{m.name} {m.strength}{m.prescriptionRequired && <span className="warn"> (prescription)</span>}</td>
                  <td>{m.genericName}</td><td>{m.form}</td>
                  <td className="num">{m.unitsPerPack}</td><td className="num">{m.taxBps / 100}%</td><td className="num">{available}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  )
}
