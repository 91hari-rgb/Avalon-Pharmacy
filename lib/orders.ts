import { and, asc, desc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from './db'
import { batches, medicines, purchaseOrderItems, purchaseOrders, purchases, suppliers, users } from './db/schema'
import { pgCode, UserError } from './errors'
import { packsToOrder } from './purchase-math'
import { nextNumber, type Context } from './stock'

export const orderInput = z.object({
  supplierId: z.number().int(),
  items: z.array(z.object({ medicineId: z.number().int(), packs: z.number().int('Use whole packs').positive('Packs must be above zero').max(100_000) }))
    .min(1, 'Enter packs for at least one medicine').max(500),
})

export async function createOrder(db: Db, ctx: Context, raw: z.input<typeof orderInput>) {
  const input = orderInput.parse(raw)
  try {
    return await db.transaction(async (tx) => {
      const [order] = await tx.insert(purchaseOrders).values({
        // A long series name, so it can never share a counter with the shop's bill prefix.
        orderNo: await nextNumber(tx, 'ORDER', ctx.today), supplierId: input.supplierId, orderedOn: ctx.today, createdBy: ctx.userId,
      }).returning()
      await tx.insert(purchaseOrderItems).values(input.items.map((i) => ({ ...i, orderId: order.id })))
      return order
    })
  } catch (e) {
    if (pgCode(e) === '23505') throw new UserError('The same medicine is on this order twice.')
    if (pgCode(e) === '23503') throw new UserError('Choose a supplier and medicines from the lists.')
    throw e
  }
}

export async function cancelOrder(db: Db, id: number) {
  const [row] = await db.update(purchaseOrders).set({ status: 'cancelled' })
    .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.status, 'open'))).returning()
  if (!row) throw new UserError('Only an open order can be cancelled.')
}

export const listOrders = (db: Db) => db
  .select({ order: purchaseOrders, supplier: suppliers.name, items: sql<number>`(select count(*)::int from purchase_order_items i where i.order_id = ${purchaseOrders.id})` })
  .from(purchaseOrders).innerJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id))
  .orderBy(sql`${purchaseOrders.status} <> 'open'`, desc(purchaseOrders.id)).limit(100)

export async function getOrder(db: Db, id: number) {
  if (!Number.isInteger(id) || id < 1 || id > 2_147_483_647) return null
  const [row] = await db.select({ order: purchaseOrders, supplier: suppliers, by: users.name, invoiceNo: purchases.supplierInvoiceNo }).from(purchaseOrders)
    .innerJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id)).innerJoin(users, eq(purchaseOrders.createdBy, users.id))
    .leftJoin(purchases, eq(purchaseOrders.purchaseId, purchases.id)).where(eq(purchaseOrders.id, id))
  if (!row) return null
  const [items, arrived] = await Promise.all([
    db.select({ medicine: medicines, packs: purchaseOrderItems.packs }).from(purchaseOrderItems)
      .innerJoin(medicines, eq(purchaseOrderItems.medicineId, medicines.id)).where(eq(purchaseOrderItems.orderId, id)).orderBy(asc(purchaseOrderItems.id)),
    row.order.purchaseId === null ? [] : db.select({ medicineId: batches.medicineId, packs: sql`sum(${batches.receivedQuantity} / ${batches.unitsPerPack})`.mapWith(Number) })
      .from(batches).where(eq(batches.purchaseId, row.order.purchaseId)).groupBy(batches.medicineId),
  ])
  return { ...row, items: items.map((i) => ({ ...i, arrived: arrived.find((a) => a.medicineId === i.medicine.id)?.packs ?? 0 })) }
}

/**
 * What to order from a supplier: medicines last bought from them, plus any never bought from
 * anyone (such as opening stock). Sales are averaged over the last 30 days, or over the days
 * since the first bill (at least 7) if the shop started using this software more recently.
 */
export async function suggestOrder(db: Db, supplierId: number, coverDays: number, today: string) {
  const { rows } = await db.execute<Record<'id' | 'units_per_pack' | 'reorder_level' | 'available' | 'on_order' | 'sold' | 'days', number> & { name: string; bought_before: boolean }>(sql`
    with period as (select least(30, greatest(7, ${today}::date - min(sold_on) + 1)) as days from sales),
    stock as (select medicine_id, sum(quantity) as units from batches where expiry_date >= ${today} group by medicine_id),
    sold as (
      select b.medicine_id, sum(i.quantity - coalesce((select sum(r.quantity) from sale_return_items r where r.sale_item_id = i.id), 0)) as units
      from sale_items i join sales s on s.id = i.sale_id join batches b on b.id = i.batch_id
      where s.sold_on > ${today}::date - 30 and s.sold_on <= ${today} group by b.medicine_id),
    coming as (select i.medicine_id, sum(i.packs) as packs from purchase_order_items i join purchase_orders o on o.id = i.order_id where o.status = 'open' group by i.medicine_id),
    source as (select distinct on (b.medicine_id) b.medicine_id, p.supplier_id from batches b join purchases p on p.id = b.purchase_id order by b.medicine_id, p.id desc)
    select m.id, m.name, m.units_per_pack, m.reorder_level, coalesce(t.units, 0)::int as available, (coalesce(c.packs, 0) * m.units_per_pack)::int as on_order,
      coalesce(d.units, 0)::int as sold, coalesce(period.days, 30)::int as days, x.supplier_id is not null as bought_before
    from medicines m cross join period left join stock t on t.medicine_id = m.id left join sold d on d.medicine_id = m.id
      left join coming c on c.medicine_id = m.id left join source x on x.medicine_id = m.id
    where x.supplier_id = ${supplierId} or x.supplier_id is null order by m.name`)
  return rows.map((r) => ({
    id: r.id, name: r.name, unitsPerPack: r.units_per_pack, available: r.available, onOrder: r.on_order, sold: r.sold, boughtBefore: r.bought_before,
    packs: packsToOrder({
      available: r.available, onOrder: r.on_order, sold: r.sold, soldOverDays: r.days, coverDays, reorderLevel: r.reorder_level, unitsPerPack: r.units_per_pack,
    }),
  })).filter((r) => r.packs > 0)
}

export const allMedicineNames = (db: Db) => db.select({ id: medicines.id, name: medicines.name, unitsPerPack: medicines.unitsPerPack }).from(medicines).orderBy(asc(medicines.name))
