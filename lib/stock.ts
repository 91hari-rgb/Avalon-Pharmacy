import { and, asc, desc, eq, gt, gte, ilike, inArray, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { addDays, financialYear, isDay } from './dates'
import type { Db } from './db'
import {
  batches, counters, customers, heldBills, medicines, purchaseOrders, purchaseReturnItems, purchaseReturns, purchases,
  saleItems, saleReturnItems, saleReturns, sales, shop, stockMovements, storeMoves, suppliers, users,
} from './db/schema'
import { parseAbha } from './abha'
import { pgCode, UserError } from './errors'
import { GST_RATES, isGstin, showRate } from './gst'
import { roundToRupee } from './money'
import { isInterState, pricePurchaseLine } from './purchase-math'
import { customerReason } from './reasons'
import { allocate, priceSale, share } from './sale-math'

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
export type Shop = typeof shop.$inferSelect
/** Who is doing it and on which day. Passed in, so tests can use any date. */
export interface Context { userId: number; today: string }

const text = z.string().trim()
export const optionalText = text.max(300).nullish().transform((v) => v || null)
export const optionalGstin = text.toUpperCase().nullish().transform((v) => v || null)
  .refine((v) => v === null || isGstin(v), 'That GSTIN is not valid. Check it against the bill')
const optionalAbha = text.nullish().transform((v, c) => {
  if (!v) return null
  const abha = parseAbha(v)
  if (!abha) c.addIssue('ABHA must be 14 digits, or an address ending in @abdm')
  return abha
})
export const day = z.string().refine(isDay, 'Enter a valid date')
const rack = text.max(40).toUpperCase().nullish().transform((v) => v || null)
const count = z.number().int('Use whole numbers').positive('Must be above zero').max(1_000_000)
export const amount = z.number().int().min(0).max(10_000_000_00)
/** Checked against the shop's list when saving. */
const rate = z.number('Choose a GST rate').int().min(0).max(10_000)
const hsn = text.regex(/^\d{4}(\d{2}){0,2}$/, 'HSN must be 4, 6 or 8 digits')
const phone = text.regex(/^\d{10}$/, 'Phone must be 10 digits')

export async function getShop(db: Db | Tx): Promise<Shop | null> {
  return (await db.select().from(shop))[0] ?? null
}
async function needShop(db: Db | Tx) {
  const s = await getShop(db)
  if (!s) throw new UserError('Fill in the shop details first.')
  return s
}

/** Refuses a rate that is not on the shop's list, which staff keep on the GST rates page. */
async function checkRates(db: Db | Tx, rates: number[]) {
  const known = (await getShop(db))?.gstRates ?? GST_RATES
  const odd = rates.find((r) => !known.includes(r))
  if (odd !== undefined) throw new UserError(`${showRate(odd)} is not one of your GST rates. Add it on the GST rates page first.`)
}

/** Next number in a series that restarts each financial year, e.g. "AP/26-27/000001". */
export async function nextNumber(tx: Tx, series: string, today: string) {
  const key = `${series}/${financialYear(today)}`
  const [row] = await tx.insert(counters).values({ name: key, value: 1 })
    .onConflictDoUpdate({ target: counters.name, set: { value: sql`${counters.value} + 1` } }).returning()
  return `${key}/${String(row.value).padStart(6, '0')}` // GST allows at most 16 characters
}

/** Changes a batch and writes the history row. Every stock change goes through here. */
async function move(
  tx: Tx, ctx: Context, batchId: number, type: typeof stockMovements.$inferInsert['type'], quantity: number, reason?: string,
) {
  const [before] = await tx.select({ storeRoom: batches.storeRoom }).from(batches).where(eq(batches.id, batchId)).for('update')
  const [batch] = await tx.update(batches).set({
    quantity: sql`${batches.quantity} + ${quantity}`,
    // Stock leaves the shelf first, and the store room only once the shelf is empty.
    storeRoom: sql`least(${batches.storeRoom}, ${batches.quantity} + ${quantity})`,
  })
    .where(and(eq(batches.id, batchId), gte(sql`${batches.quantity} + ${quantity}`, 0))).returning()
  if (!batch) throw new UserError('There is not that much left in the batch. Refresh and check the quantity.')
  await tx.insert(stockMovements).values({ batchId, type, quantity, reason, movedOn: ctx.today, createdBy: ctx.userId })
  await logStore(tx, ctx, batch, batch.storeRoom - before.storeRoom, type === 'sale' ? 'sold' : 'removed')
  return batch
}

async function logStore(tx: Tx, ctx: Context, batch: { id: number; storeRoom: number }, change: number, why: typeof storeMoves.$inferInsert['why']) {
  if (change) await tx.insert(storeMoves).values({ batchId: batch.id, change, left: batch.storeRoom, why, movedOn: ctx.today, createdBy: ctx.userId })
}

// ---------- Medicines ----------

export const medicineInput = z.object({
  name: text.min(1, 'Enter a name').max(200),
  genericName: optionalText,
  manufacturer: optionalText,
  barcode: optionalText,
  rack,
  hsn,
  taxBps: rate,
  schedule: z.enum(['none', 'H', 'H1', 'X']),
  unitsPerPack: count,
  reorderLevel: z.number().int().min(0).max(1_000_000),
  shelfLevel: z.number().int().min(0).max(1_000_000).default(0),
})

export async function saveMedicine(db: Db, raw: z.input<typeof medicineInput>, id?: number) {
  const input = medicineInput.parse(raw)
  await checkRates(db, [input.taxBps])
  try {
    const [row] = id === undefined
      ? await db.insert(medicines).values(input).returning()
      : await db.update(medicines).set(input).where(eq(medicines.id, id)).returning()
    if (!row) throw new UserError('That medicine no longer exists.')
    return row
  } catch (e) {
    if (pgCode(e) === '23505') throw new UserError('Another medicine already has that name or barcode.')
    throw e
  }
}

// ---------- Purchases ----------

export const purchaseInput = z.object({
  supplierId: z.number().int(),
  /** The order this invoice answers, if there was one. */
  orderId: z.number().int().nullish(),
  supplierInvoiceNo: text.min(1, 'Enter the supplier invoice number').max(50),
  invoiceDate: day,
  /** As printed on the supplier's bill. Compared with our own sum to catch typing mistakes. */
  printedTotal: amount,
  lines: z.array(z.object({
    medicineId: z.number().int(),
    batchNo: text.min(1, 'Enter a batch number').max(50),
    expiryDate: day,
    packs: z.number().int().min(0).max(100_000),
    freePacks: z.number().int().min(0).max(100_000),
    packRate: amount,
    discountBps: z.number().int().min(0).max(10_000),
    taxBps: rate,
    packMrp: amount,
    packPrice: amount,
    /** Where it goes. Empty means the medicine's usual rack. */
    rack,
    /** Packs, out of those received, that go to the store room. */
    storePacks: z.number().int().min(0).max(200_000).default(0),
  })).min(1, 'Add at least one line').max(500),
})

/** How far our sum may differ from the printed total before we ask for a check, in paise. */
const MAX_ROUND_OFF = 500

export async function receivePurchase(db: Db, ctx: Context, raw: z.input<typeof purchaseInput>) {
  const input = purchaseInput.parse(raw)
  if (input.invoiceDate > ctx.today) throw new UserError('The invoice date is in the future.')
  for (const l of input.lines) {
    if (l.packs + l.freePacks === 0) throw new UserError(`Enter the packs for batch ${l.batchNo}.`)
    if (l.storePacks > l.packs + l.freePacks) throw new UserError(`Batch ${l.batchNo}: more packs in the store room than were received.`)
    if (l.expiryDate < ctx.today) throw new UserError(`Batch ${l.batchNo} has already expired.`)
    if (l.packPrice > l.packMrp) throw new UserError(`Batch ${l.batchNo}: selling price is above the MRP.`)
  }

  try {
    return await db.transaction(async (tx) => {
      const us = await needShop(tx)
      await checkRates(tx, input.lines.map((l) => l.taxBps))
      const [supplier] = await tx.select().from(suppliers).where(eq(suppliers.id, input.supplierId))
      if (!supplier) throw new UserError('Choose a supplier.')
      if (!supplier.gstin && input.lines.some((l) => l.taxBps > 0)) {
        throw new UserError('This supplier has no GSTIN, so they cannot charge GST. Add their GSTIN, or set GST to 0%.')
      }
      const byId = new Map((await tx.select().from(medicines)
        .where(inArray(medicines.id, input.lines.map((l) => l.medicineId)))).map((m) => [m.id, m]))

      const interState = isInterState(supplier.gstin, us.gstin)
      const priced = input.lines.map((l) => ({ ...l, ...pricePurchaseLine(l, interState) }))
      const taxable = priced.reduce((a, l) => a + l.taxable, 0)
      const tax = priced.reduce((a, l) => a + l.tax, 0)
      const roundOff = input.printedTotal - taxable - tax
      if (Math.abs(roundOff) > MAX_ROUND_OFF) {
        throw new UserError(`The lines add up to ₹${((taxable + tax) / 100).toFixed(2)}, but the printed total is ₹${(input.printedTotal / 100).toFixed(2)}. Check the lines.`)
      }

      const [purchase] = await tx.insert(purchases).values({
        supplierId: supplier.id, supplierInvoiceNo: input.supplierInvoiceNo.toUpperCase(), invoiceDate: input.invoiceDate,
        interState, taxable, tax, roundOff, total: input.printedTotal, createdBy: ctx.userId,
      }).returning()
      if (input.orderId) {
        const [order] = await tx.update(purchaseOrders).set({ status: 'received', purchaseId: purchase.id })
          .where(and(eq(purchaseOrders.id, input.orderId), eq(purchaseOrders.status, 'open'), eq(purchaseOrders.supplierId, supplier.id))).returning()
        if (!order) throw new UserError('That order is already received or cancelled, or is for a different supplier.')
      }
      // The first rack a medicine is given becomes its usual one.
      for (const l of priced) {
        const medicine = byId.get(l.medicineId)
        if (medicine && l.rack && !medicine.rack) {
          await tx.update(medicines).set({ rack: l.rack }).where(eq(medicines.id, medicine.id))
          medicine.rack = l.rack
        }
      }
      const created = await tx.insert(batches).values(priced.map((l) => {
        const medicine = byId.get(l.medicineId)
        if (!medicine) throw new UserError('Choose a medicine on every line.')
        const quantity = (l.packs + l.freePacks) * medicine.unitsPerPack
        if (quantity > 100_000_000) throw new UserError(`The quantity for batch ${l.batchNo} is too large.`)
        return {
          medicineId: medicine.id, purchaseId: purchase.id, batchNo: l.batchNo.toUpperCase(), expiryDate: l.expiryDate,
          unitsPerPack: medicine.unitsPerPack, packMrp: l.packMrp, packPrice: l.packPrice, hsn: medicine.hsn, taxBps: l.taxBps,
          taxable: l.taxable, tax: l.tax, cost: us.gstScheme === 'regular' ? l.taxable : l.taxable + l.tax,
          receivedQuantity: quantity, quantity, rack: l.rack === medicine.rack ? null : l.rack, storeRoom: l.storePacks * medicine.unitsPerPack,
        }
      })).returning()
      await tx.insert(stockMovements).values(created.map((b) => (
        { batchId: b.id, type: 'purchase' as const, quantity: b.quantity, movedOn: ctx.today, createdBy: ctx.userId }
      )))
      for (const b of created) await logStore(tx, ctx, b, b.storeRoom, 'received')
      return purchase
    })
  } catch (e) {
    if (pgCode(e) === '23505') throw new UserError('That supplier invoice has already been entered.')
    throw e
  }
}

export const purchaseReturnInput = z.object({
  supplierId: z.number().int(),
  reason: text.min(1, 'Choose a reason').max(200),
  items: z.array(z.object({ batchId: z.number().int(), quantity: count })).min(1, 'Choose at least one batch').max(500),
})

/** Sends stock back, usually near-expiry or expired, and takes it off what we owe. */
export async function returnToSupplier(db: Db, ctx: Context, raw: z.input<typeof purchaseReturnInput>) {
  const input = purchaseReturnInput.parse(raw)
  const items = [...input.items].sort((a, b) => a.batchId - b.batchId)
  return db.transaction(async (tx) => {
    const rows = await tx.select({ batch: batches, supplierId: purchases.supplierId }).from(batches)
      .leftJoin(purchases, eq(batches.purchaseId, purchases.id)).where(inArray(batches.id, items.map((i) => i.batchId)))
    const lines = items.map((i) => {
      const row = rows.find((r) => r.batch.id === i.batchId)
      if (!row) throw new UserError('One of the batches no longer exists.')
      if (row.supplierId !== null && row.supplierId !== input.supplierId) {
        throw new UserError(`Batch ${row.batch.batchNo} was bought from a different supplier.`)
      }
      return {
        ...i,
        taxable: share(row.batch.taxable, i.quantity, row.batch.receivedQuantity),
        tax: share(row.batch.tax, i.quantity, row.batch.receivedQuantity),
      }
    })
    for (const l of lines) await move(tx, ctx, l.batchId, 'purchase_return', -l.quantity, input.reason)
    const taxable = lines.reduce((a, l) => a + l.taxable, 0)
    const tax = lines.reduce((a, l) => a + l.tax, 0)
    const [note] = await tx.insert(purchaseReturns).values({
      debitNoteNo: await nextNumber(tx, 'DN', ctx.today), supplierId: input.supplierId, returnedOn: ctx.today, reason: input.reason,
      taxable, tax, total: taxable + tax, createdBy: ctx.userId,
    }).returning()
    await tx.insert(purchaseReturnItems).values(lines.map((l) => ({ ...l, returnId: note.id })))
    return note
  })
}

/** A debit note by the number in its address, such as DN-26-27-000001. */
export async function getDebitNote(db: Db, no: string) {
  const [row] = await db.select({ note: purchaseReturns, supplier: suppliers, by: users.name }).from(purchaseReturns)
    .innerJoin(suppliers, eq(purchaseReturns.supplierId, suppliers.id)).innerJoin(users, eq(purchaseReturns.createdBy, users.id))
    .where(sql`replace(${purchaseReturns.debitNoteNo}, '/', '-') = ${no}`)
  if (!row) return null
  const items = await db.select({ item: purchaseReturnItems, batch: batches, medicine: medicines, purchase: purchases }).from(purchaseReturnItems)
    .innerJoin(batches, eq(purchaseReturnItems.batchId, batches.id)).innerJoin(medicines, eq(batches.medicineId, medicines.id))
    .leftJoin(purchases, eq(batches.purchaseId, purchases.id)).where(eq(purchaseReturnItems.returnId, row.note.id)).orderBy(asc(purchaseReturnItems.id))
  return { ...row, items }
}

export const adjustmentInput = z.object({
  batchId: z.number().int(),
  change: z.number().int().refine((n) => n !== 0, 'Change cannot be zero'),
  kind: z.enum(['write_off', 'adjustment']),
  reason: text.min(1, 'Enter a reason').max(200),
}).refine((a) => a.kind === 'adjustment' || a.change < 0, 'A write-off must reduce stock')

export async function adjustStock(db: Db, ctx: Context, raw: z.input<typeof adjustmentInput>) {
  const a = adjustmentInput.parse(raw)
  return db.transaction((tx) => move(tx, ctx, a.batchId, a.kind, a.change, a.reason))
}

export const placeInput = z.object({ batchId: z.number().int(), rack, storeRoom: z.number().int('Use whole numbers').min(0) })

/** Records where a batch is kept. The amount in stock does not change. */
export async function placeBatch(db: Db, ctx: Context, raw: z.input<typeof placeInput>) {
  const p = placeInput.parse(raw)
  const [usual] = await db.select({ rack: medicines.rack }).from(batches).innerJoin(medicines, eq(batches.medicineId, medicines.id)).where(eq(batches.id, p.batchId))
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(batches).where(eq(batches.id, p.batchId)).for('update')
    if (!before || before.quantity < p.storeRoom) throw new UserError('There are not that many units left in the batch.')
    const [batch] = await tx.update(batches).set({ rack: p.rack === usual?.rack ? null : p.rack, storeRoom: p.storeRoom }).where(eq(batches.id, p.batchId)).returning()
    const change = batch.storeRoom - before.storeRoom
    await logStore(tx, ctx, batch, change, change < 0 ? 'refill' : 'put_back')
    return batch
  })
}

/** Racks already in use, offered as suggestions. */
export async function listRacks(db: Db) {
  const { rows } = await db.execute<{ rack: string }>(sql`select rack from medicines where rack is not null union select rack from batches where rack is not null order by 1`)
  return rows.map((r) => r.rack)
}

// ---------- Opening stock ----------

export const openingRow = medicineInput.omit({ genericName: true, reorderLevel: true }).extend({
  batchNo: text.min(1, 'batch is missing').max(50),
  expiryDate: day,
  units: count,
  storeRoom: z.number().int().min(0).default(0),
  packCost: amount,
  packMrp: amount,
  packPrice: amount,
})

/** Brings medicines and stock over from the old software. All rows are saved, or none. */
export async function importOpeningStock(db: Db, ctx: Context, raw: z.input<typeof openingRow>[]) {
  const rows = z.array(openingRow).min(1).max(20_000).parse(raw)
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('opening-stock', 0))`)
    await checkRates(tx, rows.map((r) => r.taxBps))
    const all = await tx.select().from(medicines)
    const known = new Map(all.map((m) => [m.name.toLowerCase(), m]))
    const barcodes = new Map(all.flatMap((m) => (m.barcode ? [[m.barcode, m.name.toLowerCase()] as const] : [])))
    const seen = new Set((await tx.select({ m: batches.medicineId, b: batches.batchNo, e: batches.expiryDate }).from(batches))
      .map((b) => `${b.m}|${b.b}|${b.e}`))
    let added = 0
    for (const [i, r] of rows.entries()) {
      if (r.packPrice > r.packMrp) throw new UserError(`Row ${i + 2}: selling price is above the MRP.`)
      if (r.storeRoom > r.units) throw new UserError(`Row ${i + 2}: store_room is more than units.`)
      let medicine = known.get(r.name.toLowerCase())
      if (r.barcode) {
        const owner = barcodes.get(r.barcode)
        if (owner !== undefined && owner !== r.name.toLowerCase()) throw new UserError(`Row ${i + 2}: barcode ${r.barcode} already belongs to another medicine. Nothing was imported.`)
        barcodes.set(r.barcode, r.name.toLowerCase())
        if (medicine && !medicine.barcode) {
          await tx.update(medicines).set({ barcode: r.barcode }).where(eq(medicines.id, medicine.id))
          medicine.barcode = r.barcode
        }
      }
      if (!medicine) {
        [medicine] = await tx.insert(medicines).values({
          name: r.name, manufacturer: r.manufacturer, hsn: r.hsn, taxBps: r.taxBps, schedule: r.schedule, barcode: r.barcode, rack: r.rack,
          unitsPerPack: r.unitsPerPack, reorderLevel: 0,
        }).returning()
        known.set(r.name.toLowerCase(), medicine)
        added++
      }
      const batchNo = r.batchNo.toUpperCase()
      const key = `${medicine.id}|${batchNo}|${r.expiryDate}`
      if (seen.has(key)) throw new UserError(`Row ${i + 2}: ${r.name}, batch ${batchNo} is already in stock. Nothing was imported.`)
      seen.add(key)
      const cost = share(r.packCost, r.units, r.unitsPerPack)
      const [batch] = await tx.insert(batches).values({
        medicineId: medicine.id, batchNo, expiryDate: r.expiryDate, unitsPerPack: r.unitsPerPack, packMrp: r.packMrp,
        packPrice: r.packPrice, hsn: r.hsn, taxBps: r.taxBps, taxable: cost, tax: 0, cost, receivedQuantity: r.units, quantity: r.units,
        rack: r.rack === medicine.rack ? null : r.rack, storeRoom: r.storeRoom,
      }).returning()
      await tx.insert(stockMovements).values({ batchId: batch.id, type: 'opening', quantity: r.units, movedOn: ctx.today, createdBy: ctx.userId })
      await logStore(tx, ctx, batch, batch.storeRoom, 'received')
    }
    return { batches: rows.length, medicines: added }
  })
}

// ---------- Sales ----------

export const saleInput = z.object({
  requestId: z.uuid(),
  customerPhone: phone.or(z.literal('')).nullish().transform((v) => v || null),
  customerName: optionalText,
  customerAddress: optionalText,
  customerGstin: optionalGstin,
  customerAbha: optionalAbha,
  doctorName: optionalText,
  doctorAddress: optionalText,
  paymentMethod: z.enum(['cash', 'upi', 'card', 'credit']),
  discount: amount,
  /** The total the cashier saw. The sale is refused if it is no longer right. */
  expectedTotal: amount,
  items: z.array(z.object({ medicineId: z.number().int(), quantity: count })).min(1, 'The bill is empty').max(200),
})

export async function recordSale(db: Db, ctx: Context, raw: z.input<typeof saleInput>) {
  const input = saleInput.parse(raw)
  if (input.paymentMethod === 'credit' && !(input.customerPhone && input.customerName)) {
    throw new UserError('A credit bill needs the customer’s name and phone number.')
  }
  if (input.customerAbha && !input.customerName) throw new UserError('Enter the patient’s name with their ABHA.')
  const wanted = new Map<number, number>()
  for (const i of input.items) wanted.set(i.medicineId, (wanted.get(i.medicineId) ?? 0) + i.quantity)
  const ids = [...wanted.keys()]

  // Everything below commits together or not at all.
  return db.transaction(async (tx) => {
    // A repeat of the same request waits here, then gets the original sale back.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${input.requestId}, 0))`)
    const [existing] = await tx.select().from(sales).where(eq(sales.requestId, input.requestId))
    if (existing) {
      const sold = await tx.select({ id: batches.medicineId, quantity: sql<number>`sum(${saleItems.quantity})::int` })
        .from(saleItems).innerJoin(batches, eq(saleItems.batchId, batches.id))
        .where(eq(saleItems.saleId, existing.id)).groupBy(batches.medicineId)
      const same = existing.total === input.expectedTotal && existing.paymentMethod === input.paymentMethod
        && sold.length === wanted.size && sold.every((s) => wanted.get(s.id) === s.quantity)
      if (!same) throw new UserError(`This bill was already saved as ${existing.invoiceNo}, before your last change. Start a new bill for anything extra.`)
      return existing
    }

    const us = await needShop(tx)
    const byId = new Map((await tx.select().from(medicines).where(inArray(medicines.id, ids))).map((m) => [m.id, m]))
    for (const id of ids) {
      const m = byId.get(id)
      if (!m) throw new UserError('A medicine on this bill no longer exists.')
      if (m.schedule !== 'none' && !(input.customerName && input.doctorName)) {
        throw new UserError(`${m.name} is Schedule ${m.schedule}. Enter the patient’s and doctor’s names.`)
      }
      if ((m.schedule === 'H1' || m.schedule === 'X') && !(input.customerAddress && input.doctorAddress)) {
        throw new UserError(`${m.name} is Schedule ${m.schedule}. The register needs the patient’s and doctor’s addresses.`)
      }
    }
    // Lock the batches so two tills cannot sell the same units. Locking in id order
    // means two sales can never each hold a batch the other is waiting for.
    const stock = await tx.select().from(batches)
      .where(and(inArray(batches.medicineId, ids), gt(batches.quantity, 0), gte(batches.expiryDate, ctx.today)))
      .orderBy(asc(batches.id)).for('update')
    const picked = ids.flatMap((id) => {
      const m = byId.get(id)!
      try {
        return allocate(stock.filter((b) => b.medicineId === id), wanted.get(id)!, ctx.today)
          .map((a) => ({ ...a, taxBps: us.gstScheme === 'regular' ? m.taxBps : 0 }))
      } catch (e) {
        throw e instanceof UserError ? new UserError(`${m.name}: ${e.message}`) : e
      }
    })
    const bill = priceSale(picked, input.discount)
    if (bill.total !== input.expectedTotal) {
      throw new UserError('Stock or prices changed while this bill was open. Check the new total and try again.')
    }

    let customerId: number | null = null
    if (input.customerPhone && input.customerName) {
      const [c] = await tx.insert(customers).values({
        name: input.customerName, phone: input.customerPhone, address: input.customerAddress, gstin: input.customerGstin, abha: input.customerAbha,
      }).onConflictDoUpdate({
        target: customers.phone,
        set: {
          name: input.customerName,
          address: sql`coalesce(${input.customerAddress}, ${customers.address})`,
          gstin: sql`coalesce(${input.customerGstin}, ${customers.gstin})`,
          // Another person on the same phone must not get this one's ABHA.
          abha: sql`coalesce(${input.customerAbha}, case when lower(${customers.name}) = lower(${input.customerName}) then ${customers.abha} end)`,
        },
      }).returning()
      customerId = c.id
    }
    await tx.delete(heldBills).where(eq(heldBills.id, input.requestId))
    for (const l of bill.lines) await move(tx, ctx, l.batch.id, 'sale', -l.quantity)
    // Numbered last, because it makes other sales queue until this one commits.
    const [sale] = await tx.insert(sales).values({
      requestId: input.requestId, invoiceNo: await nextNumber(tx, us.invoicePrefix, ctx.today), soldOn: ctx.today, customerId,
      customerName: input.customerName, customerAddress: input.customerAddress, customerGstin: input.customerGstin, customerAbha: input.customerAbha,
      doctorName: input.doctorName, doctorAddress: input.doctorAddress, paymentMethod: input.paymentMethod,
      subtotal: bill.subtotal, discount: bill.discount, tax: bill.tax, roundOff: bill.roundOff, total: bill.total, createdBy: ctx.userId,
    }).returning()
    await tx.insert(saleItems).values(bill.lines.map(({ batch, ...l }) => {
      const m = byId.get(batch.medicineId)!
      return { ...l, saleId: sale.id, batchId: batch.id, hsn: m.hsn, schedule: m.schedule }
    }))
    return sale
  })
}

export const saleReturnInput = z.object({
  saleId: z.number().int(),
  refundMethod: z.enum(['cash', 'upi', 'card', 'credit']),
  /** False when the goods cannot be sold again: they are booked in, then written off. */
  resellable: z.boolean(),
  reason: text.min(1, 'Choose a reason').max(200),
  items: z.array(z.object({ saleItemId: z.number().int(), quantity: count })).min(1, 'Enter what came back').max(200),
})

export async function returnSale(db: Db, ctx: Context, raw: z.input<typeof saleReturnInput>) {
  const input = saleReturnInput.parse(raw)
  if (!customerReason(input.reason).resell && input.resellable) throw new UserError('Medicine returned for that reason cannot be sold again.')
  return db.transaction(async (tx) => {
    const [sale] = await tx.select().from(sales).where(eq(sales.id, input.saleId)).for('update')
    if (!sale) throw new UserError('That bill does not exist.')
    if ((sale.paymentMethod === 'credit') !== (input.refundMethod === 'credit')) {
      throw new UserError(sale.paymentMethod === 'credit'
        ? 'This was a credit bill, so the return comes off what the customer owes.'
        : 'This bill was paid, so refund by cash, UPI or card.')
    }
    const sold = await tx.select().from(saleItems).where(eq(saleItems.saleId, sale.id))
    const before = await tx.select({ item: saleReturnItems }).from(saleReturnItems)
      .innerJoin(saleReturns, eq(saleReturnItems.returnId, saleReturns.id)).where(eq(saleReturns.saleId, sale.id))
    const wanted = new Map<number, number>()
    for (const i of input.items) wanted.set(i.saleItemId, (wanted.get(i.saleItemId) ?? 0) + i.quantity)

    const already = (id: number) => before.filter((b) => b.item.saleItemId === id).reduce((a, b) => a + b.item.quantity, 0)
    const lines = [...wanted].map(([id, quantity]) => {
      const item = sold.find((s) => s.id === id)
      if (!item) throw new UserError('That line is not on this bill.')
      const done = already(id)
      if (done + quantity > item.quantity) throw new UserError(`Only ${item.quantity - done} units of that line can still be returned.`)
      // Worked out from running totals, so several part returns add up exactly to the line.
      const slice = (total: number) => share(total, done + quantity, item.quantity) - share(total, done, item.quantity)
      return { saleItemId: id, batchId: item.batchId, quantity, net: slice(item.net), tax: slice(item.tax), cost: slice(item.cost) }
    }).sort((a, b) => a.batchId - b.batchId)

    const refunded = (await tx.select().from(saleReturns).where(eq(saleReturns.saleId, sale.id))).reduce((a, r) => a + r.total, 0)
    const allBack = sold.every((s) => already(s.id) + (wanted.get(s.id) ?? 0) === s.quantity)
    // Once everything is back, refund exactly what is left of the bill, rupee rounding included.
    const total = allBack ? sale.total - refunded : Math.min(roundToRupee(lines.reduce((a, l) => a + l.net, 0)), sale.total - refunded)

    for (const l of lines) {
      await move(tx, ctx, l.batchId, 'sale_return', l.quantity, input.reason)
      if (!input.resellable) await move(tx, ctx, l.batchId, 'write_off', -l.quantity, `${input.reason} (returned on ${sale.invoiceNo})`)
    }
    const [note] = await tx.insert(saleReturns).values({
      creditNoteNo: await nextNumber(tx, 'CN', ctx.today), saleId: sale.id, returnedOn: ctx.today, reason: input.reason, refundMethod: input.refundMethod,
      tax: lines.reduce((a, l) => a + l.tax, 0), total, createdBy: ctx.userId,
    }).returning()
    await tx.insert(saleReturnItems).values(lines.map(({ batchId: _, ...l }) => ({ ...l, returnId: note.id })))
    return note
  })
}

// ---------- Lookups ----------

export const contains = (q: string) => `%${q.replace(/[\\%_]/g, '\\$&')}%`

/** Medicines matching a name or exact barcode, with the batches that can be sold today. */
export async function searchSellable(db: Db, query: string, today: string) {
  const q = query.trim().slice(0, 100)
  if (!q) return []
  const found = await db.select().from(medicines)
    .where(or(ilike(medicines.name, contains(q)), ilike(medicines.genericName, contains(q)), eq(medicines.barcode, q)))
    // Names that start with the text come first.
    .orderBy(desc(ilike(medicines.name, contains(q).slice(1))), asc(medicines.name)).limit(15)
  return withBatches(db, found, today)
}

/** The same details for medicines already on a bill. */
export async function sellableByIds(db: Db, ids: number[], today: string) {
  return ids.length ? withBatches(db, await db.select().from(medicines).where(inArray(medicines.id, ids)), today) : []
}

async function withBatches(db: Db, found: (typeof medicines.$inferSelect)[], today: string) {
  if (found.length === 0) return []
  const taxed = (await needShop(db)).gstScheme === 'regular'
  const stock = await db.select().from(batches).where(and(
    inArray(batches.medicineId, found.map((m) => m.id)), gt(batches.quantity, 0), gte(batches.expiryDate, today),
  ))
  return found.map((m) => ({ ...m, taxBps: taxed ? m.taxBps : 0, batches: stock.filter((b) => b.medicineId === m.id) }))
}
export type SellableMedicine = Awaited<ReturnType<typeof searchSellable>>[number]

export async function listMedicines(db: Db, today: string, query = '') {
  // Expired units are not available stock, so they do not count here or towards reordering.
  const available = sql<number>`coalesce(sum(${batches.quantity}) filter (where ${batches.expiryDate} >= ${today}), 0)::int`
  const q = query.trim()
  return db.select({ medicine: medicines, available }).from(medicines)
    .leftJoin(batches, eq(batches.medicineId, medicines.id))
    .where(q ? or(ilike(medicines.name, contains(q)), ilike(medicines.genericName, contains(q)), eq(medicines.barcode, q)) : undefined)
    .groupBy(medicines.id).orderBy(asc(medicines.name))
}

/** Batches with stock, soonest expiry first. */
export async function listBatches(db: Db, filter: { query?: string; expiringBy?: string; storeRoom?: boolean }) {
  const q = filter.query?.trim()
  return db.select({ batch: batches, medicine: medicines, supplier: suppliers }).from(batches)
    .innerJoin(medicines, eq(batches.medicineId, medicines.id))
    .leftJoin(purchases, eq(batches.purchaseId, purchases.id))
    .leftJoin(suppliers, eq(purchases.supplierId, suppliers.id))
    .where(and(
      gt(batches.quantity, 0),
      filter.storeRoom ? gt(batches.storeRoom, 0) : undefined,
      filter.expiringBy ? sql`${batches.expiryDate} <= ${filter.expiringBy}` : undefined,
      q ? or(ilike(medicines.name, contains(q)), ilike(batches.batchNo, contains(q)), ilike(suppliers.name, contains(q)), sql`coalesce(${batches.rack}, ${medicines.rack}) ilike ${contains(q)}`) : undefined,
    )).orderBy(asc(batches.expiryDate), asc(medicines.name)).limit(500)
}

export async function dashboard(db: Db, today: string) {
  const sum = (column: unknown) => sql`coalesce(sum(${column}), 0)`.mapWith(Number)
  const [[sold], [back], [margin], [marginBack], stock, expiring] = await Promise.all([
    db.select({ bills: sql<number>`count(*)::int`, total: sum(sales.total) }).from(sales).where(eq(sales.soldOn, today)),
    db.select({ total: sum(saleReturns.total) }).from(saleReturns).where(eq(saleReturns.returnedOn, today)),
    db.select({ value: sum(sql`${saleItems.net} - ${saleItems.tax} - ${saleItems.cost}`) }).from(saleItems)
      .innerJoin(sales, eq(saleItems.saleId, sales.id)).where(eq(sales.soldOn, today)),
    db.select({ value: sum(sql`${saleReturnItems.net} - ${saleReturnItems.tax} - ${saleReturnItems.cost}`) }).from(saleReturnItems)
      .innerJoin(saleReturns, eq(saleReturnItems.returnId, saleReturns.id)).where(eq(saleReturns.returnedOn, today)),
    listMedicines(db, today),
    listBatches(db, { expiringBy: addDays(today, 90) }),
  ])
  return {
    bills: sold.bills,
    total: sold.total - back.total,
    profit: margin.value - marginBack.value,
    low: stock.filter((s) => s.available <= s.medicine.reorderLevel),
    expiring,
  }
}

export async function findSales(db: Db, query: string) {
  const q = query.trim()
  return db.select().from(sales)
    .where(q ? or(ilike(sales.invoiceNo, contains(q)), ilike(sales.customerName, contains(q)), ilike(sales.doctorName, contains(q)), eq(sales.customerAbha, parseAbha(q) ?? q)) : undefined)
    .orderBy(desc(sales.id)).limit(100)
}

export async function getSale(db: Db, id: number) {
  const [row] = await db.select({ sale: sales, by: users.name }).from(sales).innerJoin(users, eq(sales.createdBy, users.id)).where(eq(sales.id, id))
  if (!row) return null
  const [items, returns, returned] = await Promise.all([
    db.select({ item: saleItems, batch: batches, medicine: medicines }).from(saleItems)
      .innerJoin(batches, eq(saleItems.batchId, batches.id)).innerJoin(medicines, eq(batches.medicineId, medicines.id))
      .where(eq(saleItems.saleId, id)).orderBy(asc(saleItems.id)),
    db.select().from(saleReturns).where(eq(saleReturns.saleId, id)).orderBy(asc(saleReturns.id)),
    db.select({ saleItemId: saleReturnItems.saleItemId, quantity: sql<number>`sum(${saleReturnItems.quantity})::int` }).from(saleReturnItems)
      .innerJoin(saleReturns, eq(saleReturnItems.returnId, saleReturns.id)).where(eq(saleReturns.saleId, id)).groupBy(saleReturnItems.saleItemId),
  ])
  return {
    ...row, returns,
    items: items.map((i) => ({ ...i, returned: returned.find((r) => r.saleItemId === i.item.id)?.quantity ?? 0 })),
  }
}
