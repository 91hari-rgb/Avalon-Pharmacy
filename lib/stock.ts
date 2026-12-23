import { and, asc, eq, gt, gte, ilike, inArray, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from './db'
import { batches, counters, medicines, purchases, saleItems, sales, stockMovements, suppliers } from './db/schema'
import { allocate, priceSale, UserError } from './sale-math'

const text = z.string().trim()
const optionalText = text.max(200).nullish().transform((v) => v || null)
const day = z.iso.date()
const count = z.number().int().positive().max(1_000_000)
const amount = z.number().int().min(0).max(1_000_000_000)

const pgCode = (e: unknown) => (e as { cause?: { code?: string } })?.cause?.code

export const medicineInput = z.object({
  name: text.min(1, 'Enter a name').max(200),
  genericName: optionalText,
  strength: optionalText,
  form: optionalText,
  barcode: optionalText,
  unitsPerPack: count,
  reorderLevel: z.number().int().min(0).max(1_000_000),
  taxBps: z.number().int().min(0).max(10_000),
  prescriptionRequired: z.boolean(),
})

export async function addMedicine(db: Db, raw: z.input<typeof medicineInput>) {
  const input = medicineInput.parse(raw)
  try {
    const [row] = await db.insert(medicines).values(input).returning()
    return row
  } catch (e) {
    if (pgCode(e) === '23505') throw new UserError('Another medicine already uses that barcode.')
    throw e
  }
}

export const purchaseInput = z.object({
  supplierName: text.min(1, 'Enter the supplier').max(200),
  supplierInvoiceNo: text.min(1, 'Enter the supplier invoice number').max(100),
  purchasedOn: day,
  lines: z.array(z.object({
    medicineId: z.number().int(),
    batchNo: text.min(1, 'Enter a batch number').max(100),
    expiryDate: day,
    packs: count,
    packCost: amount,
    packPrice: amount,
  })).min(1, 'Add at least one line').max(500),
})

export async function receivePurchase(db: Db, raw: z.input<typeof purchaseInput>, today: string) {
  const input = purchaseInput.parse(raw)
  const expired = input.lines.find((l) => l.expiryDate < today)
  if (expired) throw new UserError(`Batch ${expired.batchNo} has already expired.`)

  try {
    return await db.transaction(async (tx) => {
      const [supplier] = await tx.insert(suppliers).values({ name: input.supplierName })
        .onConflictDoUpdate({ target: suppliers.name, set: { name: input.supplierName } }).returning()
      const known = await tx.select().from(medicines)
        .where(inArray(medicines.id, input.lines.map((l) => l.medicineId)))
      const byId = new Map(known.map((m) => [m.id, m]))

      const [purchase] = await tx.insert(purchases).values({
        supplierId: supplier.id,
        supplierInvoiceNo: input.supplierInvoiceNo,
        purchasedOn: input.purchasedOn,
        total: input.lines.reduce((sum, l) => sum + l.packs * l.packCost, 0),
      }).returning()

      const created = await tx.insert(batches).values(input.lines.map(({ packs, ...line }) => {
        const medicine = byId.get(line.medicineId)
        if (!medicine) throw new UserError('Choose a medicine on every line.')
        const quantity = packs * medicine.unitsPerPack
        if (quantity > 1_000_000_000) throw new UserError(`Quantity for batch ${line.batchNo} is too large.`)
        return { ...line, purchaseId: purchase.id, unitsPerPack: medicine.unitsPerPack, receivedQuantity: quantity, quantity }
      })).returning()
      await tx.insert(stockMovements).values(
        created.map((b) => ({ batchId: b.id, type: 'purchase' as const, quantity: b.quantity })),
      )
      return purchase
    })
  } catch (e) {
    if (pgCode(e) === '23505') throw new UserError('That supplier invoice has already been entered.')
    throw e
  }
}

export const saleInput = z.object({
  requestId: z.uuid(),
  customerName: optionalText,
  prescriptionRef: optionalText,
  paymentMethod: z.enum(['cash', 'card', 'digital']),
  discount: amount,
  /** The total the cashier saw. The sale is refused if it is no longer right. */
  expectedTotal: amount,
  items: z.array(z.object({ medicineId: z.number().int(), quantity: count })).min(1, 'The bill is empty').max(200),
})

export async function recordSale(db: Db, raw: z.input<typeof saleInput>, today: string) {
  const input = saleInput.parse(raw)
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
      const same = existing.total === input.expectedTotal && sold.length === wanted.size
        && sold.every((s) => wanted.get(s.id) === s.quantity)
      if (!same) throw new UserError(`This bill was already saved as invoice ${existing.invoiceNo}, before your last change. Start a new sale for anything extra.`)
      return existing
    }

    const byId = new Map(
      (await tx.select().from(medicines).where(inArray(medicines.id, ids))).map((m) => [m.id, m]),
    )
    // Lock the batches so two tills cannot sell the same units. Locking in id order
    // means two sales can never each hold a batch the other is waiting for.
    const stock = await tx.select().from(batches)
      .where(and(inArray(batches.medicineId, ids), gt(batches.quantity, 0), gte(batches.expiryDate, today)))
      .orderBy(asc(batches.id)).for('update')

    const picked = ids.flatMap((id) => {
      const medicine = byId.get(id)
      if (!medicine) throw new UserError('A medicine on this bill no longer exists.')
      if (medicine.prescriptionRequired && !input.prescriptionRef) {
        throw new UserError(`${medicine.name} needs a prescription reference.`)
      }
      try {
        return allocate(stock.filter((b) => b.medicineId === id), wanted.get(id)!, today)
          .map((a) => ({ ...a, taxBps: medicine.taxBps }))
      } catch (e) {
        throw e instanceof UserError ? new UserError(`${medicine.name}: ${e.message}`) : e
      }
    })
    const bill = priceSale(picked, input.discount)
    if (bill.total !== input.expectedTotal) {
      throw new UserError('Stock or prices changed while this bill was open. Check the new total and try again.')
    }

    // Taken last, because it makes other sales queue until this one commits.
    const [counter] = await tx.insert(counters).values({ name: 'invoice', value: 1 })
      .onConflictDoUpdate({ target: counters.name, set: { value: sql`${counters.value} + 1` } }).returning()
    const [sale] = await tx.insert(sales).values({
      requestId: input.requestId,
      invoiceNo: counter.value,
      soldOn: today,
      customerName: input.customerName,
      prescriptionRef: input.prescriptionRef,
      paymentMethod: input.paymentMethod,
      subtotal: bill.subtotal,
      discount: bill.discount,
      tax: bill.tax,
      total: bill.total,
    }).returning()
    await tx.insert(saleItems).values(bill.lines.map(({ batch, ...line }) => ({ ...line, saleId: sale.id, batchId: batch.id })))
    for (const { batch, quantity } of bill.lines) {
      await tx.update(batches).set({ quantity: sql`${batches.quantity} - ${quantity}` }).where(eq(batches.id, batch.id))
    }
    await tx.insert(stockMovements).values(bill.lines.map(({ batch, quantity }) => (
      { batchId: batch.id, type: 'sale' as const, quantity: -quantity, saleId: sale.id }
    )))
    return sale
  })
}

export const adjustmentInput = z.object({
  batchId: z.number().int(),
  change: z.number().int().refine((n) => n !== 0, 'Change cannot be zero'),
  reason: text.min(1, 'Enter a reason').max(200),
})

/** Write-offs and count corrections. */
export async function adjustStock(db: Db, raw: z.input<typeof adjustmentInput>) {
  const { batchId, change, reason } = adjustmentInput.parse(raw)
  return db.transaction(async (tx) => {
    const [batch] = await tx.update(batches).set({ quantity: sql`${batches.quantity} + ${change}` })
      .where(and(eq(batches.id, batchId), gte(sql`${batches.quantity} + ${change}`, 0))).returning()
    if (!batch) throw new UserError('That would take the batch below zero. Refresh and check the quantity.')
    await tx.insert(stockMovements).values({ batchId, type: 'adjustment', quantity: change, reason })
    return batch
  })
}

/** Medicines matching a name or exact barcode, with the batches that can be sold today. */
export async function searchSellable(db: Db, query: string, today: string) {
  const q = query.trim().slice(0, 100)
  if (!q) return []
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`
  const found = await db.select().from(medicines)
    .where(or(ilike(medicines.name, like), ilike(medicines.genericName, like), eq(medicines.barcode, q)))
    .orderBy(asc(medicines.name)).limit(20)
  if (found.length === 0) return []
  const stock = await db.select().from(batches).where(and(
    inArray(batches.medicineId, found.map((m) => m.id)), gt(batches.quantity, 0), gte(batches.expiryDate, today),
  ))
  return found.map((m) => ({ ...m, batches: stock.filter((b) => b.medicineId === m.id) }))
}
export type SellableMedicine = Awaited<ReturnType<typeof searchSellable>>[number]

export async function listMedicines(db: Db, today: string) {
  // Expired units are not available stock, so they do not count here or towards reordering.
  const inDate = sql<number>`coalesce(sum(${batches.quantity}) filter (where ${batches.expiryDate} >= ${today}), 0)::int`
  return db.select({ medicine: medicines, available: inDate }).from(medicines)
    .leftJoin(batches, eq(batches.medicineId, medicines.id))
    .groupBy(medicines.id).orderBy(asc(medicines.name))
}

export async function dashboard(db: Db, today: string, expiringBy: string) {
  const [[takings], [profit], stock, expiring] = await Promise.all([
    db.select({ bills: sql<number>`count(*)::int`, total: sql`coalesce(sum(${sales.total}), 0)`.mapWith(Number) })
      .from(sales).where(eq(sales.soldOn, today)),
    db.select({ value: sql`coalesce(sum(${saleItems.gross} - ${saleItems.discount} - ${saleItems.tax} - ${saleItems.cost}), 0)`.mapWith(Number) })
      .from(saleItems).innerJoin(sales, eq(saleItems.saleId, sales.id)).where(eq(sales.soldOn, today)),
    listMedicines(db, today),
    db.select({ batch: batches, medicine: medicines }).from(batches)
      .innerJoin(medicines, eq(batches.medicineId, medicines.id))
      .where(and(gt(batches.quantity, 0), sql`${batches.expiryDate} <= ${expiringBy}`))
      .orderBy(asc(batches.expiryDate)),
  ])
  return {
    bills: takings.bills,
    total: takings.total,
    profit: profit.value,
    low: stock.filter((s) => s.available <= s.medicine.reorderLevel),
    expiring,
  }
}

export async function getSale(db: Db, id: number) {
  const [sale] = await db.select().from(sales).where(eq(sales.id, id))
  if (!sale) return null
  const items = await db.select({ item: saleItems, batch: batches, medicine: medicines }).from(saleItems)
    .innerJoin(batches, eq(saleItems.batchId, batches.id))
    .innerJoin(medicines, eq(batches.medicineId, medicines.id))
    .where(eq(saleItems.saleId, id)).orderBy(asc(saleItems.id))
  return { sale, items }
}
