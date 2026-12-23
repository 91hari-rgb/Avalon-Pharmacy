// Made-up sample data for trying the app. Refuses to run on a database already in use.
// Login: owner / sample-password
import { addSupplier, saveShop } from '../lib/accounts'
import { addUser } from '../lib/auth'
import { addDays, today } from '../lib/dates'
import { connect } from '../lib/db'
import { users } from '../lib/db/schema'
import { receivePurchase, saveMedicine } from '../lib/stock'

const { db, pool } = connect(process.env.DATABASE_URL!)
if ((await db.select().from(users).limit(1)).length) {
  console.log('This database is already in use, so nothing was added.')
} else {
  const now = today()
  const owner = await addUser(db, { username: 'owner', name: 'Sample Owner', role: 'owner', password: 'sample-password' })
  await saveShop(db, { name: 'Sample Medicals', address: 'Kozhikode, Kerala', gstScheme: 'regular', gstin: '32AAPFU0939F1Z4', drugLicence: 'SAMPLE', invoicePrefix: 'AP' })
  const supplier = await addSupplier(db, { name: 'Sample Distributor', gstin: '32AAPFU0939F1Z4', openingBalance: 0 })
  const base = { hsn: '3004', taxBps: 500 as const, manufacturer: 'Sample Pharma', rack: 'A1' }
  const para = await saveMedicine(db, { ...base, name: 'Sample Paracetamol 500 tablet', genericName: 'Paracetamol', schedule: 'none', unitsPerPack: 10, reorderLevel: 50 })
  const amox = await saveMedicine(db, { ...base, name: 'Sample Amoxicillin 250 capsule', genericName: 'Amoxicillin', schedule: 'H', unitsPerPack: 15, reorderLevel: 60 })
  const cef = await saveMedicine(db, { ...base, name: 'Sample Cefixime 200 tablet', genericName: 'Cefixime', schedule: 'H1', unitsPerPack: 10, reorderLevel: 30 })
  const syrup = await saveMedicine(db, { ...base, name: 'Sample Cough Syrup 100 ml', schedule: 'none', unitsPerPack: 1, reorderLevel: 5 })
  const line = { freePacks: 0, discountBps: 0, taxBps: 500 as const }
  await receivePurchase(db, { userId: owner.id, today: now }, {
    supplierId: supplier.id, supplierInvoiceNo: 'SAMPLE-1', invoiceDate: now, printedTotal: 1491_00,
    lines: [
      { ...line, medicineId: para.id, batchNo: 'P-NEW', expiryDate: addDays(now, 500), packs: 20, freePacks: 2, packRate: 1500, packMrp: 2275, packPrice: 2275 },
      { ...line, medicineId: para.id, batchNo: 'P-OLD', expiryDate: addDays(now, 40), packs: 2, packRate: 1500, packMrp: 2150, packPrice: 2150 },
      { ...line, medicineId: amox.id, batchNo: 'A-1', expiryDate: addDays(now, 300), packs: 10, packRate: 6000, packMrp: 9000, packPrice: 9000 },
      { ...line, medicineId: cef.id, batchNo: 'C-1', expiryDate: addDays(now, 400), packs: 4, packRate: 7250, packMrp: 11000, packPrice: 11000 },
      { ...line, medicineId: syrup.id, batchNo: 'S-1', expiryDate: addDays(now, 200), packs: 4, packRate: 5000, packMrp: 8500, packPrice: 8500 },
    ],
  })
  console.log('Sample data added. Sign in as "owner" with the password "sample-password".')
}
await pool.end()
