// Made-up sample data for trying the app. Refuses to run on a database already in use.
import { addDays, today } from '../lib/config'
import { connect } from '../lib/db'
import { medicines } from '../lib/db/schema'
import { addMedicine, receivePurchase } from '../lib/stock'

const { db, pool } = connect(process.env.DATABASE_URL!)
if ((await db.select().from(medicines).limit(1)).length) {
  console.log('Database already has medicines, so nothing was added.')
} else {
  const base = { form: 'Tablet', barcode: null, taxBps: 500, prescriptionRequired: false }
  const para = await addMedicine(db, { ...base, name: 'Sample Paracetamol', genericName: 'Paracetamol', strength: '500 mg', unitsPerPack: 10, reorderLevel: 50 })
  const amox = await addMedicine(db, { ...base, name: 'Sample Amoxicillin', genericName: 'Amoxicillin', strength: '250 mg', form: 'Capsule', unitsPerPack: 15, reorderLevel: 60, prescriptionRequired: true })
  const syrup = await addMedicine(db, { ...base, name: 'Sample Cough Syrup', genericName: null, strength: '100 ml', form: 'Bottle', unitsPerPack: 1, reorderLevel: 5 })
  const now = today()
  await receivePurchase(db, {
    supplierName: 'Sample Supplier', supplierInvoiceNo: 'SAMPLE-1', purchasedOn: now,
    lines: [
      { medicineId: para.id, batchNo: 'P-NEW', expiryDate: addDays(now, 500), packs: 20, packCost: 1500, packPrice: 2275 },
      { medicineId: para.id, batchNo: 'P-OLD', expiryDate: addDays(now, 40), packs: 2, packCost: 1400, packPrice: 2150 },
      { medicineId: amox.id, batchNo: 'A-1', expiryDate: addDays(now, 300), packs: 10, packCost: 6000, packPrice: 9000 },
      { medicineId: syrup.id, batchNo: 'S-1', expiryDate: addDays(now, 200), packs: 4, packCost: 5000, packPrice: 8500 },
    ],
  }, now)
  console.log('Sample data added.')
}
await pool.end()
