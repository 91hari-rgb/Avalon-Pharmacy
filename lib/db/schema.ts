import { sql } from 'drizzle-orm'
import { GST_RATES } from '../gst'
import type { HeldContents } from '../held'
import {
  bigint, boolean, check, date, index, integer, jsonb, pgEnum, pgTable, text, timestamp, unique, uuid, type AnyPgColumn,
} from 'drizzle-orm/pg-core'

// Conventions:
// - Money is a whole number of paise, never a float.
// - Stock is counted in the smallest unit sold (tablet, bottle). Prices are per pack,
//   because price-per-tablet is often not a whole number of paise.
// - Rows that record money or stock are never edited or deleted. Mistakes are fixed by
//   returns and adjustments, so the history stays complete.
const id = () => integer('id').primaryKey().generatedAlwaysAsIdentity()
const money = (name: string) => bigint(name, { mode: 'number' })
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
const createdBy = () => integer('created_by').notNull().references((): AnyPgColumn => users.id)

export const role = pgEnum('role', ['owner', 'pharmacist', 'cashier'])
export const gstScheme = pgEnum('gst_scheme', ['regular', 'composition', 'unregistered'])
export const schedule = pgEnum('schedule', ['none', 'H', 'H1', 'X'])
export const paymentMethod = pgEnum('payment_method', ['cash', 'upi', 'card', 'credit'])
export const movementType = pgEnum('movement_type', ['opening', 'purchase', 'sale', 'sale_return', 'purchase_return', 'adjustment', 'write_off'])

export const users = pgTable('users', {
  id: id(),
  username: text('username').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: role('role').notNull(),
  active: boolean('active').notNull().default(true),
  failedLogins: integer('failed_logins').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  createdAt: createdAt(),
})

export const sessions = pgTable('sessions', {
  /** SHA-256 of the cookie, so a copy of the database cannot be used to sign in. */
  tokenHash: text('token_hash').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, (t) => [index('sessions_user').on(t.userId)])

/** Always exactly one row, id 1. */
export const shop = pgTable('shop', {
  id: integer('id').primaryKey().default(1),
  name: text('name').notNull(),
  address: text('address').notNull(),
  phone: text('phone'),
  gstScheme: gstScheme('gst_scheme').notNull(),
  gstin: text('gstin'),
  drugLicence: text('drug_licence'),
  invoicePrefix: text('invoice_prefix').notNull(),
  /** What bills are printed on. See PAPERS in lib/bill-text.ts; 'page' is an ordinary printer. */
  billPaper: text('bill_paper', { enum: ['dot-12x6', 'dot-10x6', 'page'] }).notNull().default('dot-12x6'),
  /** GST rates offered in forms, in basis points. */
  gstRates: integer('gst_rates').array().notNull().default(GST_RATES),
}, (t) => [
  check('shop_single_row', sql`${t.id} = 1`),
  check('shop_gstin_present', sql`${t.gstScheme} = 'unregistered' or ${t.gstin} is not null`),
])

export const medicines = pgTable('medicines', {
  id: id(),
  name: text('name').notNull(),
  genericName: text('generic_name'),
  manufacturer: text('manufacturer'),
  barcode: text('barcode').unique(),
  rack: text('rack'),
  hsn: text('hsn').notNull(),
  taxBps: integer('tax_bps').notNull(),
  schedule: schedule('schedule').notNull(),
  /** Default for new batches. Each batch keeps its own copy. */
  unitsPerPack: integer('units_per_pack').notNull(),
  reorderLevel: integer('reorder_level').notNull(),
  /** Refill from the store room when the shelf falls to this many units. */
  shelfLevel: integer('shelf_level').notNull().default(0),
  createdAt: createdAt(),
}, (t) => [
  unique('medicines_name').on(t.name),
  check('medicines_units_per_pack_positive', sql`${t.unitsPerPack} > 0`),
  check('medicines_reorder_level_valid', sql`${t.reorderLevel} >= 0`),
  check('medicines_tax_valid', sql`${t.taxBps} between 0 and 10000`),
])

export const suppliers = pgTable('suppliers', {
  id: id(),
  name: text('name').notNull().unique(),
  phone: text('phone'),
  gstin: text('gstin'),
  /** Owed to the supplier before this software was used. */
  openingBalance: money('opening_balance').notNull().default(0),
  createdAt: createdAt(),
})

export const customers = pgTable('customers', {
  id: id(),
  name: text('name').notNull(),
  phone: text('phone').notNull().unique(),
  address: text('address'),
  gstin: text('gstin'),
  /** ABHA number or address of the person named. A family can share the phone. */
  abha: text('abha'),
  /** Owed by the customer before this software was used. */
  openingBalance: money('opening_balance').notNull().default(0),
  createdAt: createdAt(),
})

export const purchases = pgTable('purchases', {
  id: id(),
  supplierId: integer('supplier_id').notNull().references(() => suppliers.id),
  supplierInvoiceNo: text('supplier_invoice_no').notNull(),
  /** Date printed on the supplier's invoice. */
  invoiceDate: date('invoice_date').notNull(),
  interState: boolean('inter_state').notNull(),
  taxable: money('taxable').notNull(),
  tax: money('tax').notNull(),
  roundOff: money('round_off').notNull(),
  total: money('total').notNull(),
  createdBy: createdBy(),
  createdAt: createdAt(),
}, (t) => [
  // Stops the same supplier invoice being entered twice.
  unique('purchases_supplier_invoice').on(t.supplierId, t.supplierInvoiceNo),
  index('purchases_invoice_date').on(t.invoiceDate),
  check('purchases_total_consistent', sql`${t.total} = ${t.taxable} + ${t.tax} + ${t.roundOff}`),
])

export const orderStatus = pgEnum('order_status', ['open', 'received', 'cancelled'])

/** What we asked a supplier for. Stock only changes when the supplier's invoice is entered. */
export const purchaseOrders = pgTable('purchase_orders', {
  id: id(),
  orderNo: text('order_no').notNull().unique(),
  supplierId: integer('supplier_id').notNull().references(() => suppliers.id),
  orderedOn: date('ordered_on').notNull(),
  status: orderStatus('status').notNull().default('open'),
  /** The invoice this order arrived on. */
  purchaseId: integer('purchase_id').unique().references(() => purchases.id),
  createdBy: createdBy(),
  createdAt: createdAt(),
}, (t) => [
  check('purchase_orders_received_has_purchase', sql`(${t.status} = 'received') = (${t.purchaseId} is not null)`),
])

export const purchaseOrderItems = pgTable('purchase_order_items', {
  id: id(),
  orderId: integer('order_id').notNull().references(() => purchaseOrders.id),
  medicineId: integer('medicine_id').notNull().references(() => medicines.id),
  packs: integer('packs').notNull(),
}, (t) => [
  unique('purchase_order_items_once').on(t.orderId, t.medicineId),
  check('purchase_order_items_packs', sql`${t.packs} > 0`),
])

/** One row per delivered line, so cost and supplier stay traceable for each sale. */
export const batches = pgTable('batches', {
  id: id(),
  medicineId: integer('medicine_id').notNull().references(() => medicines.id),
  /** Empty for stock brought over from the old software. */
  purchaseId: integer('purchase_id').references(() => purchases.id),
  batchNo: text('batch_no').notNull(),
  /** Last day the batch may be sold. */
  expiryDate: date('expiry_date').notNull(),
  unitsPerPack: integer('units_per_pack').notNull(),
  packMrp: money('pack_mrp').notNull(),
  packPrice: money('pack_price').notNull(),
  hsn: text('hsn').notNull(),
  taxBps: integer('tax_bps').notNull(),
  /** Purchase value and GST of the whole line. */
  taxable: money('taxable').notNull(),
  tax: money('tax').notNull(),
  /** What the line really cost: without GST if the shop claims it back, with GST if not. */
  cost: money('cost').notNull(),
  /** Includes free packs. */
  receivedQuantity: integer('received_quantity').notNull(),
  quantity: integer('quantity').notNull(),
  /** Set only when this batch is kept somewhere other than the medicine's usual rack. */
  rack: text('rack'),
  /** How many of `quantity` are in the store room. The rest are on the shelf. */
  storeRoom: integer('store_room').notNull().default(0),
}, (t) => [
  check('batches_store_room', sql`${t.storeRoom} between 0 and ${t.quantity}`),
  index('batches_medicine_expiry').on(t.medicineId, t.expiryDate),
  index('batches_purchase').on(t.purchaseId),
  check('batches_quantity_not_negative', sql`${t.quantity} >= 0`),
  check('batches_received_positive', sql`${t.receivedQuantity} > 0`),
  check('batches_units_per_pack_positive', sql`${t.unitsPerPack} > 0`),
  check('batches_price_within_mrp', sql`${t.packPrice} between 0 and ${t.packMrp}`),
])

export const sales = pgTable('sales', {
  id: id(),
  /** Made by the till, so a double click or retry cannot bill twice. */
  requestId: uuid('request_id').notNull().unique(),
  invoiceNo: text('invoice_no').notNull().unique(),
  soldOn: date('sold_on').notNull(),
  customerId: integer('customer_id').references(() => customers.id),
  // Copied onto the bill, so later changes to a customer do not rewrite old bills.
  customerName: text('customer_name'),
  customerAddress: text('customer_address'),
  customerGstin: text('customer_gstin'),
  customerAbha: text('customer_abha'),
  doctorName: text('doctor_name'),
  doctorAddress: text('doctor_address'),
  paymentMethod: paymentMethod('payment_method').notNull(),
  subtotal: money('subtotal').notNull(),
  discount: money('discount').notNull(),
  /** Already included in total. Half is CGST and half SGST. */
  tax: money('tax').notNull(),
  roundOff: money('round_off').notNull(),
  total: money('total').notNull(),
  createdBy: createdBy(),
  createdAt: createdAt(),
}, (t) => [
  index('sales_sold_on').on(t.soldOn),
  index('sales_customer').on(t.customerId),
  index('sales_abha').on(t.customerAbha),
  check('sales_total_consistent', sql`${t.total} = ${t.subtotal} - ${t.discount} + ${t.roundOff} and ${t.total} >= 0`),
  check('sales_credit_has_customer', sql`${t.paymentMethod} <> 'credit' or ${t.customerId} is not null`),
])

/** A change of GST rate, planned or done. */
export const gstChanges = pgTable('gst_changes', {
  id: id(),
  fromBps: integer('from_bps').notNull(),
  toBps: integer('to_bps').notNull(),
  /** Which medicines at the old rate. Worked out on the day, so ones added meanwhile are included. */
  hsn: text('hsn'),
  name: text('name'),
  except: integer('except').array().notNull(),
  adjustPrices: boolean('adjust_prices').notNull(),
  startsOn: date('starts_on').notNull(),
  note: text('note'),
  appliedAt: timestamp('applied_at', { withTimezone: true }),
  /** What it changed, so it can be undone. Prices are [batch, before, after]. */
  done: jsonb('done').$type<{ medicines: number[]; prices: [number, number, number][] }>(),
  undoneAt: timestamp('undone_at', { withTimezone: true }),
  createdBy: createdBy(),
  createdAt: createdAt(),
}, (t) => [check('gst_changes_rates_valid', sql`${t.toBps} between 0 and 10000 and ${t.fromBps} <> ${t.toBps}`)])

/** A bill put aside to serve someone else. Its id becomes the sale's request id, so it can only be charged once. */
export const heldBills = pgTable('held_bills', {
  id: uuid('id').primaryKey(),
  contents: jsonb('contents').$type<HeldContents>().notNull(),
  createdBy: createdBy(),
  createdAt: createdAt(),
})

export const saleItems = pgTable('sale_items', {
  id: id(),
  saleId: integer('sale_id').notNull().references(() => sales.id),
  batchId: integer('batch_id').notNull().references(() => batches.id),
  quantity: integer('quantity').notNull(),
  hsn: text('hsn').notNull(),
  taxBps: integer('tax_bps').notNull(),
  schedule: schedule('schedule').notNull(),
  gross: money('gross').notNull(),
  /** After discount, GST included. */
  net: money('net').notNull(),
  tax: money('tax').notNull(),
  cost: money('cost').notNull(),
}, (t) => [
  index('sale_items_sale').on(t.saleId),
  index('sale_items_batch').on(t.batchId),
  check('sale_items_quantity_positive', sql`${t.quantity} > 0`),
])

export const saleReturns = pgTable('sale_returns', {
  id: id(),
  creditNoteNo: text('credit_note_no').notNull().unique(),
  saleId: integer('sale_id').notNull().references(() => sales.id),
  /** Empty on returns made before reasons were recorded. */
  reason: text('reason'),
  returnedOn: date('returned_on').notNull(),
  /** 'credit' takes it off what the customer owes. */
  refundMethod: paymentMethod('refund_method').notNull(),
  tax: money('tax').notNull(),
  total: money('total').notNull(),
  createdBy: createdBy(),
  createdAt: createdAt(),
}, (t) => [index('sale_returns_sale').on(t.saleId), index('sale_returns_returned_on').on(t.returnedOn)])

export const saleReturnItems = pgTable('sale_return_items', {
  id: id(),
  returnId: integer('return_id').notNull().references(() => saleReturns.id),
  saleItemId: integer('sale_item_id').notNull().references(() => saleItems.id),
  quantity: integer('quantity').notNull(),
  net: money('net').notNull(),
  tax: money('tax').notNull(),
  cost: money('cost').notNull(),
}, (t) => [
  index('sale_return_items_return').on(t.returnId),
  index('sale_return_items_item').on(t.saleItemId),
  check('sale_return_items_quantity_positive', sql`${t.quantity} > 0`),
])

export const purchaseReturns = pgTable('purchase_returns', {
  id: id(),
  debitNoteNo: text('debit_note_no').notNull().unique(),
  supplierId: integer('supplier_id').notNull().references(() => suppliers.id),
  /** Empty on returns made before reasons were recorded. */
  reason: text('reason'),
  returnedOn: date('returned_on').notNull(),
  taxable: money('taxable').notNull(),
  tax: money('tax').notNull(),
  total: money('total').notNull(),
  createdBy: createdBy(),
  createdAt: createdAt(),
}, (t) => [index('purchase_returns_supplier').on(t.supplierId), index('purchase_returns_returned_on').on(t.returnedOn)])

export const purchaseReturnItems = pgTable('purchase_return_items', {
  id: id(),
  returnId: integer('return_id').notNull().references(() => purchaseReturns.id),
  batchId: integer('batch_id').notNull().references(() => batches.id),
  quantity: integer('quantity').notNull(),
  taxable: money('taxable').notNull(),
  tax: money('tax').notNull(),
}, (t) => [index('purchase_return_items_return').on(t.returnId)])

/** Money received against customer credit, or paid to suppliers. */
export const payments = pgTable('payments', {
  id: id(),
  customerId: integer('customer_id').references(() => customers.id),
  supplierId: integer('supplier_id').references(() => suppliers.id),
  amount: money('amount').notNull(),
  method: paymentMethod('method').notNull(),
  paidOn: date('paid_on').notNull(),
  note: text('note'),
  createdBy: createdBy(),
  createdAt: createdAt(),
}, (t) => [
  index('payments_paid_on').on(t.paidOn),
  check('payments_one_party', sql`num_nonnulls(${t.customerId}, ${t.supplierId}) = 1`),
  check('payments_amount_positive', sql`${t.amount} > 0`),
  check('payments_method_real', sql`${t.method} <> 'credit'`),
])

/** Every change to `batches.storeRoom`, so the changes for a batch always add up to it. */
export const storeMoves = pgTable('store_moves', {
  id: id(),
  batchId: integer('batch_id').notNull().references(() => batches.id),
  /** Units into the store room. Negative when they leave it. */
  change: integer('change').notNull(),
  left: integer('left').notNull(),
  why: text('why', { enum: ['opening', 'received', 'refill', 'put_back', 'sold', 'removed'] }).notNull(),
  movedOn: date('moved_on').notNull(),
  /** Empty only for stock already there when tracking began. */
  createdBy: integer('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index('store_moves_batch').on(t.batchId), check('store_moves_valid', sql`${t.change} <> 0 and ${t.left} >= 0`)])

/** Append-only history. For any batch, these add up to batches.quantity. */
export const stockMovements = pgTable('stock_movements', {
  id: id(),
  batchId: integer('batch_id').notNull().references(() => batches.id),
  type: movementType('type').notNull(),
  quantity: integer('quantity').notNull(),
  movedOn: date('moved_on').notNull(),
  reason: text('reason'),
  createdBy: createdBy(),
  createdAt: createdAt(),
}, (t) => [
  index('stock_movements_batch').on(t.batchId),
  check('stock_movements_not_zero', sql`${t.quantity} <> 0`),
])

/** Bill numbers come from here because a database sequence leaves gaps after a failed sale. */
export const counters = pgTable('counters', {
  name: text('name').primaryKey(),
  value: integer('value').notNull(),
})

/** When to back up by itself, and where to. At most one row, id 1. */
export const backupPlan = pgTable('backup_plan', {
  id: integer('id').primaryKey().default(1),
  enabled: boolean('enabled').notNull(),
  frequency: text('frequency', { enum: ['daily', 'weekly', 'monthly'] }).notNull(),
  /** 20:00, in India's time. */
  time: text('time').notNull(),
  /** 0 is Sunday. */
  weekday: integer('weekday').notNull(),
  monthDay: integer('month_day').notNull(),
  folders: text('folders').array().notNull(),
  savedAt: timestamp('saved_at', { withTimezone: true }).notNull(),
}, (t) => [check('backup_plan_one_row', sql`${t.id} = 1`), check('backup_plan_folders', sql`cardinality(${t.folders}) >= 2`)])

export const backupRuns = pgTable('backup_runs', {
  id: id(),
  trigger: text('trigger', { enum: ['auto', 'manual', 'download'] }).notNull(),
  fileName: text('file_name').notNull(),
  size: integer('size').notNull(),
  /** One for each folder, with what went wrong if it did. */
  results: jsonb('results').$type<{ folder: string; error: string | null }[]>().notNull(),
  /** Set when no file could be made at all. */
  error: text('error'),
  /** Empty when it ran by itself. */
  createdBy: integer('created_by').references(() => users.id),
  createdAt: createdAt(),
})
