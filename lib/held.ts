import { asc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from './db'
import { heldBills, medicines, sales, users } from './db/schema'
import { UserError } from './errors'
import type { Context } from './stock'

// Kept exactly as typed, half-finished or not. It is checked properly when the bill is charged.
const typed = z.string().max(300)
const heldContents = z.object({
  lines: z.array(z.object({ medicineId: z.number().int(), quantity: typed })).min(1, 'The bill is empty').max(200),
  discount: typed,
  paymentMethod: z.enum(['cash', 'upi', 'card', 'credit']),
  people: z.object({ customerPhone: typed, customerName: typed, customerAddress: typed, customerGstin: typed, customerAbha: typed.default(''), doctorName: typed, doctorAddress: typed }),
})
export type HeldContents = z.infer<typeof heldContents>
export const heldInput = heldContents.extend({ id: z.uuid() })

/** Holding does not reserve stock. */
export async function holdBill(db: Db, ctx: Context, raw: z.input<typeof heldInput>) {
  const { id, ...contents } = heldInput.parse(raw)
  await db.transaction(async (tx) => {
    // Same lock as recordSale: if this bill is being charged right now, wait and see.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${id}, 0))`)
    const [sale] = await tx.select().from(sales).where(eq(sales.requestId, id))
    if (sale) throw new UserError(`This bill was already saved as ${sale.invoiceNo}. Start a new bill for anything extra.`)
    await tx.insert(heldBills).values({ id, contents, createdBy: ctx.userId }).onConflictDoUpdate({ target: heldBills.id, set: { contents } })
  })
}

export async function openHeldBill(db: Db, id: string) {
  const [row] = z.uuid().safeParse(id).success ? await db.select().from(heldBills).where(eq(heldBills.id, id)) : []
  if (!row) throw new UserError('That bill is no longer held. It was charged or discarded.')
  return row.contents
}

export async function discardBill(db: Db, id: string) {
  await db.delete(heldBills).where(eq(heldBills.id, z.uuid().parse(id)))
}

export async function listHeldBills(db: Db) {
  const rows = await db.select({ id: heldBills.id, contents: heldBills.contents, at: heldBills.createdAt, by: users.name })
    .from(heldBills).innerJoin(users, eq(heldBills.createdBy, users.id)).orderBy(asc(heldBills.createdAt))
  const ids = [...new Set(rows.map((r) => r.contents.lines[0].medicineId))]
  const names = ids.length ? await db.select({ id: medicines.id, name: medicines.name }).from(medicines).where(inArray(medicines.id, ids)) : []
  return rows.map(({ contents: c, ...r }) => ({
    ...r, items: c.lines.length,
    label: c.people.customerName.trim() || c.people.customerPhone.trim() || names.find((n) => n.id === c.lines[0].medicineId)?.name || 'Bill',
  }))
}
