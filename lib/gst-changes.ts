// Changing GST rates when the government does. Saved bills, purchases and returns keep the
// rate they were made with, so only medicines and, if asked, selling prices are touched.
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lte, notInArray, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from './db'
import { batches, gstChanges, medicines, shop, users } from './db/schema'
import { UserError } from './errors'
import { showRate } from './gst'
import { contains, day, getShop, optionalText, type Context } from './stock'

const rate = z.number().int('A GST rate can have two decimals at most').min(0, 'Enter a GST rate').max(10_000, 'A GST rate cannot be above 100%')

export const rateChangeInput = z.object({
  fromBps: rate,
  toBps: rate,
  /** Narrow it to some medicines. Empty means every medicine at the old rate. */
  hsn: z.string().trim().regex(/^\d{0,8}$/, 'HSN is digits only').transform((v) => v || null),
  name: optionalText,
  /** Medicines unticked by the user. */
  except: z.array(z.number().int()).max(50_000),
  adjustPrices: z.boolean(),
  startsOn: day,
  note: optionalText,
})
type Which = Pick<z.output<typeof rateChangeInput>, 'fromBps' | 'hsn' | 'name'> & { except?: number[] }

const matching = (w: Which) => and(
  eq(medicines.taxBps, w.fromBps),
  w.hsn ? ilike(medicines.hsn, `${w.hsn}%`) : undefined,
  w.name ? or(ilike(medicines.name, contains(w.name)), ilike(medicines.genericName, contains(w.name)), ilike(medicines.manufacturer, contains(w.name))) : undefined,
  w.except?.length ? notInArray(medicines.id, w.except) : undefined,
)

export async function medicinesAtRate(db: Db, which: Which) {
  return db.select({ id: medicines.id, name: medicines.name, manufacturer: medicines.manufacturer, hsn: medicines.hsn }).from(medicines).where(matching(which)).orderBy(asc(medicines.name))
}

/** Applies every change whose day has come. Runs before each page and action, so nobody has to remember. */
export async function applyDueRates(db: Db, today: string) {
  const due = await db.select({ id: gstChanges.id }).from(gstChanges)
    .where(and(isNull(gstChanges.appliedAt), lte(gstChanges.startsOn, today))).orderBy(asc(gstChanges.startsOn), asc(gstChanges.id))
  for (const { id } of due) {
    await db.transaction(async (tx) => {
      // Two people can open the app at once. The second waits here, then finds it done.
      const [c] = await tx.select().from(gstChanges).where(and(eq(gstChanges.id, id), isNull(gstChanges.appliedAt))).for('update')
      if (!c) return
      const changed = (await tx.update(medicines).set({ taxBps: c.toBps }).where(matching(c)).returning({ id: medicines.id })).map((m) => m.id)
      const prices: [number, number, number][] = []
      if (c.adjustPrices && changed.length) {
        const stock = await tx.select({ id: batches.id, price: batches.packPrice }).from(batches)
          .where(and(inArray(batches.medicineId, changed), gte(batches.expiryDate, today))).orderBy(asc(batches.id)).for('update')
        const now = stock.length ? await tx.update(batches).set({
          // The price before tax stays the same. Never above the printed MRP.
          packPrice: sql`least(${batches.packMrp}, round(${batches.packPrice}::numeric * ${10_000 + c.toBps}::int / ${10_000 + c.fromBps}::int))`,
        }).where(inArray(batches.id, stock.map((b) => b.id))).returning({ id: batches.id, price: batches.packPrice }) : []
        const after = new Map(now.map((b) => [b.id, b.price]))
        for (const b of stock) if (after.get(b.id) !== b.price) prices.push([b.id, b.price, after.get(b.id)!])
      }
      await tx.update(gstChanges).set({ appliedAt: new Date(), done: { medicines: changed, prices } }).where(eq(gstChanges.id, id))
    })
  }
}

export async function changeRate(db: Db, ctx: Context, raw: z.input<typeof rateChangeInput>) {
  const input = rateChangeInput.parse(raw)
  if (input.fromBps === input.toBps) throw new UserError('The new rate is the same as the old one.')
  if (input.startsOn < ctx.today) throw new UserError('The start date has passed. Bills already made cannot change, so choose today or later.')
  const us = await getShop(db)
  if (input.adjustPrices && us?.gstScheme !== 'regular') throw new UserError('Your bills do not charge GST, so there is no tax in the selling prices to change.')
  const count = (await medicinesAtRate(db, input)).length
  if (!count) throw new UserError('No medicine is picked.')
  await addRate(db, input.toBps)
  const [row] = await db.insert(gstChanges).values({ ...input, createdBy: ctx.userId }).returning()
  await applyDueRates(db, ctx.today)
  return { id: row.id, count, applied: input.startsOn === ctx.today }
}

export async function cancelRateChange(db: Db, id: number) {
  const [row] = await db.delete(gstChanges).where(and(eq(gstChanges.id, id), isNull(gstChanges.appliedAt))).returning()
  if (!row) throw new UserError('That change has already started. Undo it instead.')
}

/** Puts back what the change did, except where someone has changed it again since. */
export async function undoRateChange(db: Db, id: number) {
  await db.transaction(async (tx) => {
    const [c] = await tx.select().from(gstChanges).where(eq(gstChanges.id, id)).for('update')
    if (!c?.done || c.undoneAt) throw new UserError('That change cannot be undone.')
    if (c.done.medicines.length) await tx.update(medicines).set({ taxBps: c.fromBps }).where(and(inArray(medicines.id, c.done.medicines), eq(medicines.taxBps, c.toBps)))
    for (const [batchId, before, after] of c.done.prices.sort((a, b) => a[0] - b[0])) {
      await tx.update(batches).set({ packPrice: before }).where(and(eq(batches.id, batchId), eq(batches.packPrice, after)))
    }
    await tx.update(gstChanges).set({ undoneAt: new Date() }).where(eq(gstChanges.id, id))
  })
}

export async function listRateChanges(db: Db) {
  return db.select({ change: gstChanges, by: users.name }).from(gstChanges).innerJoin(users, eq(gstChanges.createdBy, users.id)).orderBy(desc(gstChanges.id)).limit(100)
}

export async function addRate(db: Db, raw: number) {
  const bps = rate.parse(raw)
  await db.update(shop).set({ gstRates: sql`(select array_agg(distinct r order by r) from unnest(${shop.gstRates} || ${bps}::int) r)` })
}

export async function removeRate(db: Db, bps: number) {
  const [used] = await db.select({ name: medicines.name }).from(medicines).where(eq(medicines.taxBps, bps)).limit(1)
  if (used) throw new UserError(`${used.name} is still at ${showRate(bps)}. Move its medicines to another rate first.`)
  const [planned] = await db.select().from(gstChanges).where(and(eq(gstChanges.toBps, bps), isNull(gstChanges.appliedAt))).limit(1)
  if (planned) throw new UserError(`A planned change uses ${showRate(bps)}. Cancel it first.`)
  await db.update(shop).set({ gstRates: sql`array_remove(${shop.gstRates}, ${bps}::int)` })
}
