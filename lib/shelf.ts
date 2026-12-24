// Moving stock from the store room to the shelf. The total does not change, only where it is.
import { and, asc, desc, eq, gt, gte, ilike, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from './db'
import { batches, medicines, storeMoves, users } from './db/schema'
import { UserError } from './errors'
import { contains, type Context } from './stock'

export const refillInput = z.object({ batchId: z.number().int(), quantity: z.number().int('Use whole numbers').positive('Enter how many units you moved') })

export async function refillShelf(db: Db, ctx: Context, raw: z.input<typeof refillInput>) {
  const { batchId, quantity } = refillInput.parse(raw)
  return db.transaction(async (tx) => {
    const [batch] = await tx.update(batches).set({ storeRoom: sql`${batches.storeRoom} - ${quantity}` })
      .where(and(eq(batches.id, batchId), gte(batches.storeRoom, quantity))).returning()
    if (!batch) throw new UserError('There is not that much in the store room.')
    await tx.insert(storeMoves).values({ batchId, change: -quantity, left: batch.storeRoom, why: 'refill', movedOn: ctx.today, createdBy: ctx.userId })
    return batch
  })
}

const named = (q: string) => or(ilike(medicines.name, contains(q)), ilike(medicines.genericName, contains(q)), eq(medicines.barcode, q))

/** Every in-date batch with stock in the store room. `low` marks the one to bring out first for a shelf that is running out. */
export async function listStoreRoom(db: Db, today: string, query = '') {
  const q = query.trim()
  const rows = await db.select({
    batch: batches, medicine: medicines,
    shelf: sql<number>`(select coalesce(sum(x.quantity - x.store_room), 0)::int from ${batches} x where x.medicine_id = ${medicines.id} and x.expiry_date >= ${today})`,
  }).from(batches).innerJoin(medicines, eq(batches.medicineId, medicines.id))
    .where(and(gt(batches.storeRoom, 0), gte(batches.expiryDate, today), q ? named(q) : undefined))
    .orderBy(asc(medicines.name), asc(batches.expiryDate), asc(batches.id))
  return rows.map((r, i) => {
    const pack = r.batch.unitsPerPack
    const short = r.medicine.shelfLevel - r.shelf + 1
    return {
      ...r,
      low: short > 0 && rows[i - 1]?.medicine.id !== r.medicine.id,
      /** Whole packs, enough to get above the shelf minimum if this batch has that many. */
      suggested: Math.min(r.batch.storeRoom, Math.max(1, Math.ceil(short / pack)) * pack),
    }
  })
}

export const MOVE_NAMES = {
  opening: 'Already there when tracking began', received: 'Put in the store room on arrival', refill: 'Moved to the shelf',
  put_back: 'Moved back to the store room', sold: 'Sold from the store room', removed: 'Returned, written off or corrected',
} as const

export async function listStoreMoves(db: Db, query = '') {
  const q = query.trim()
  return db.select({ move: storeMoves, batchNo: batches.batchNo, medicine: medicines.name, by: users.name }).from(storeMoves)
    .innerJoin(batches, eq(storeMoves.batchId, batches.id)).innerJoin(medicines, eq(batches.medicineId, medicines.id))
    .leftJoin(users, eq(storeMoves.createdBy, users.id))
    .where(q ? named(q) : undefined).orderBy(desc(storeMoves.id)).limit(50)
}
