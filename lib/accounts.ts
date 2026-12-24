import { asc, desc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from './db'
import { customers, payments, sales, shop, suppliers } from './db/schema'
import { pgCode, UserError } from './errors'
import { amount, day, optionalGstin, optionalText, type Context } from './stock'

export const shopInput = z.object({
  name: z.string().trim().min(1, 'Enter the shop name').max(100),
  address: z.string().trim().min(1, 'Enter the address').max(300),
  phone: optionalText,
  gstScheme: z.enum(['regular', 'composition', 'unregistered']),
  gstin: optionalGstin,
  drugLicence: optionalText,
  billPaper: z.enum(['dot-12x6', 'dot-10x6', 'page']).default('dot-12x6'),
  // Three letters at most keeps "ABC/26-27/000001" inside GST's 16 characters.
  invoicePrefix: z.string().trim().toUpperCase().regex(/^[A-Z]{1,3}$/, 'Bill prefix must be 1 to 3 letters')
    .refine((p) => p !== 'CN' && p !== 'DN', 'CN and DN are used for credit and debit notes'),
}).refine((s) => s.gstScheme === 'unregistered' || s.gstin, { message: 'Enter the shop’s GSTIN', path: ['gstin'] })

export async function saveShop(db: Db, raw: z.input<typeof shopInput>) {
  const input = shopInput.parse(raw)
  await db.insert(shop).values({ id: 1, ...input }).onConflictDoUpdate({ target: shop.id, set: input })
}

export const supplierInput = z.object({
  name: z.string().trim().min(1, 'Enter the supplier’s name').max(200),
  phone: optionalText,
  gstin: optionalGstin,
  openingBalance: amount,
})

export async function addSupplier(db: Db, raw: z.input<typeof supplierInput>) {
  try {
    return (await db.insert(suppliers).values(supplierInput.parse(raw)).returning())[0]
  } catch (e) {
    if (pgCode(e) === '23505') throw new UserError('There is already a supplier with that name.')
    throw e
  }
}

export const paymentInput = z.object({
  party: z.enum(['customer', 'supplier']),
  partyId: z.number().int(),
  amount: amount.refine((n) => n > 0, 'Enter the amount'),
  method: z.enum(['cash', 'upi', 'card']),
  paidOn: day,
  note: optionalText,
})

export async function recordPayment(db: Db, ctx: Context, raw: z.input<typeof paymentInput>) {
  const { party, partyId, ...rest } = paymentInput.parse(raw)
  if (rest.paidOn > ctx.today) throw new UserError('The payment date is in the future.')
  await db.insert(payments).values({
    ...rest, customerId: party === 'customer' ? partyId : null, supplierId: party === 'supplier' ? partyId : null, createdBy: ctx.userId,
  })
}

/** What each customer owes us. */
export async function customerDues(db: Db) {
  const due = sql`${customers.openingBalance}
    + coalesce((select sum(s.total) from sales s where s.customer_id = customers.id and s.payment_method = 'credit'), 0)
    - coalesce((select sum(r.total) from sale_returns r join sales s on s.id = r.sale_id where s.customer_id = customers.id and r.refund_method = 'credit'), 0)
    - coalesce((select sum(p.amount) from payments p where p.customer_id = customers.id), 0)`.mapWith(Number)
  return db.select({ party: customers, due }).from(customers).orderBy(asc(customers.name))
}

/** What we owe each supplier. */
export async function supplierDues(db: Db) {
  const due = sql`${suppliers.openingBalance}
    + coalesce((select sum(p.total) from purchases p where p.supplier_id = suppliers.id), 0)
    - coalesce((select sum(r.total) from purchase_returns r where r.supplier_id = suppliers.id), 0)
    - coalesce((select sum(p.amount) from payments p where p.supplier_id = suppliers.id), 0)`.mapWith(Number)
  return db.select({ party: suppliers, due }).from(suppliers).orderBy(asc(suppliers.name))
}

export async function customerByPhone(db: Db, phone: string) {
  return (await db.select().from(customers).where(eq(customers.phone, phone)))[0] ?? null
}

/** The person last billed with this ABHA. */
export async function patientByAbha(db: Db, abha: string) {
  const [row] = await db.select({ name: sales.customerName, address: sales.customerAddress, phone: customers.phone }).from(sales)
    .leftJoin(customers, eq(sales.customerId, customers.id)).where(eq(sales.customerAbha, abha)).orderBy(desc(sales.id)).limit(1)
  return row ?? null
}
