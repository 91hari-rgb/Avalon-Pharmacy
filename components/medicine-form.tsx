import { saveMedicineAction } from '@/app/actions'
import type { medicines } from '@/lib/db/schema'
import { showRate, showSplit } from '@/lib/gst'
import { ActionForm } from './action-form'

export function MedicineForm({ medicine: m, rates }: { rates: number[]; medicine?: typeof medicines.$inferSelect }) {
  return (
    <ActionForm action={saveMedicineAction} button={m ? 'Save changes' : 'Add medicine'} keep={!!m}>
      {m && <input type="hidden" name="id" value={m.id} />}
      <label>Name with strength<input name="name" defaultValue={m?.name} placeholder="Dolo 650 tablet" required /></label>
      <label>Generic name<input name="genericName" defaultValue={m?.genericName ?? ''} /></label>
      <label>Manufacturer<input name="manufacturer" defaultValue={m?.manufacturer ?? ''} /></label>
      <label>HSN<input name="hsn" className="short" defaultValue={m?.hsn ?? '3004'} required /></label>
      <label>GST<select name="taxBps" defaultValue={m?.taxBps ?? 500}>{rates.map((r) => <option key={r} value={r}>{showRate(r)}{r > 0 && ` (${showSplit(r)})`}</option>)}</select></label>
      <label>Schedule<select name="schedule" defaultValue={m?.schedule ?? 'none'}><option value="none">None</option><option>H</option><option>H1</option><option>X</option></select></label>
      <label>Units per pack<input name="unitsPerPack" type="number" min="1" defaultValue={m?.unitsPerPack ?? 10} required /></label>
      <label>Reorder level (units)<input name="reorderLevel" type="number" min="0" defaultValue={m?.reorderLevel ?? 0} required /></label>
      <label>Shelf minimum (units)<input name="shelfLevel" type="number" min="0" defaultValue={m?.shelfLevel ?? 0} required /></label>
      <label>Usual rack or row<input name="rack" className="short" defaultValue={m?.rack ?? ''} /></label>
      <label>Barcode<input name="barcode" defaultValue={m?.barcode ?? ''} /></label>
    </ActionForm>
  )
}
