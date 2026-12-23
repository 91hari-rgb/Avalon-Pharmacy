import { sql } from 'drizzle-orm'
import {
  bigint, boolean, check, date, index, integer, pgEnum, pgTable, text, timestamp, unique, uuid,
} from 'drizzle-orm/pg-core'

// Conventions:
// - Money is a whole number of minor units (paise, fils, cents), never a float.
// - Stock is counted in the smallest unit sold (tablet, ml, bottle). Prices are per
//   pack, because price-per-tablet is often not a whole number of minor units.
const id = () => integer('id').primaryKey().generatedAlwaysAsIdentity()
const money = (name: string) => bigint(name, { mode: 'number' })
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()

export const paymentMethod = pgEnum('payment_method', ['cash', 'card', 'digital'])
export const movementType = pgEnum('movement_type', ['purchase', 'sale', 'adjustment'])

export const medicines = pgTable('medicines', {
  id: id(),
  name: text('name').notNull(),
  genericName: text('generic_name'),
  strength: text('strength'),
  form: text('form'),
  barcode: text('barcode').unique(),
  /** Default for new batches. Each batch keeps its own copy. */
  unitsPerPack: integer('units_per_pack').notNull().default(1),
  reorderLevel: integer('reorder_level').notNull().default(0),
  /** Tax in basis points (500 = 5%). Selling prices include it. */
  taxBps: integer('tax_bps').notNull().default(0),
  prescriptionRequired: boolean('prescription_required').notNull().default(false),
  createdAt: createdAt(),
}, (t) => [
  check('medicines_units_per_pack_positive', sql`${t.unitsPerPack} > 0`),
  check('medicines_reorder_level_valid', sql`${t.reorderLevel} >= 0`),
  check('medicines_tax_valid', sql`${t.taxBps} between 0 and 10000`),
])

export const suppliers = pgTable('suppliers', {
  id: id(),
  name: text('name').notNull().unique(),
  createdAt: createdAt(),
})

export const purchases = pgTable('purchases', {
  id: id(),
  supplierId: integer('supplier_id').notNull().references(() => suppliers.id),
  supplierInvoiceNo: text('supplier_invoice_no').notNull(),
  purchasedOn: date('purchased_on').notNull(),
  total: money('total').notNull(),
  createdAt: createdAt(),
}, (t) => [
  // Stops the same supplier invoice being entered twice.
  unique('purchases_supplier_invoice').on(t.supplierId, t.supplierInvoiceNo),
])

/** One row per delivered line, so cost and supplier stay traceable for each sale. */
export const batches = pgTable('batches', {
  id: id(),
  medicineId: integer('medicine_id').notNull().references(() => medicines.id),
  purchaseId: integer('purchase_id').notNull().references(() => purchases.id),
  batchNo: text('batch_no').notNull(),
  /** Last day the batch may be sold. */
  expiryDate: date('expiry_date').notNull(),
  unitsPerPack: integer('units_per_pack').notNull(),
  packCost: money('pack_cost').notNull(),
  packPrice: money('pack_price').notNull(),
  receivedQuantity: integer('received_quantity').notNull(),
  quantity: integer('quantity').notNull(),
}, (t) => [
  index('batches_medicine_expiry').on(t.medicineId, t.expiryDate),
  index('batches_batch_no').on(t.batchNo),
  check('batches_quantity_not_negative', sql`${t.quantity} >= 0`),
  check('batches_received_positive', sql`${t.receivedQuantity} > 0`),
  check('batches_units_per_pack_positive', sql`${t.unitsPerPack} > 0`),
  check('batches_prices_valid', sql`${t.packCost} >= 0 and ${t.packPrice} >= 0`),
])

export const sales = pgTable('sales', {
  id: id(),
  /** Made by the till, so a double click or retry cannot bill twice. */
  requestId: uuid('request_id').notNull().unique(),
  invoiceNo: integer('invoice_no').notNull().unique(),
  soldOn: date('sold_on').notNull(),
  customerName: text('customer_name'),
  prescriptionRef: text('prescription_ref'),
  paymentMethod: paymentMethod('payment_method').notNull(),
  subtotal: money('subtotal').notNull(),
  discount: money('discount').notNull(),
  /** Already included in total. */
  tax: money('tax').notNull(),
  total: money('total').notNull(),
  createdAt: createdAt(),
}, (t) => [
  index('sales_sold_on').on(t.soldOn),
  check('sales_total_consistent', sql`${t.total} = ${t.subtotal} - ${t.discount} and ${t.total} >= 0`),
])

export const saleItems = pgTable('sale_items', {
  id: id(),
  saleId: integer('sale_id').notNull().references(() => sales.id),
  batchId: integer('batch_id').notNull().references(() => batches.id),
  quantity: integer('quantity').notNull(),
  gross: money('gross').notNull(),
  discount: money('discount').notNull(),
  tax: money('tax').notNull(),
  cost: money('cost').notNull(),
}, (t) => [
  index('sale_items_sale').on(t.saleId),
  index('sale_items_batch').on(t.batchId),
  check('sale_items_quantity_positive', sql`${t.quantity} > 0`),
])

/** Append-only history. For any batch, these add up to batches.quantity. */
export const stockMovements = pgTable('stock_movements', {
  id: id(),
  batchId: integer('batch_id').notNull().references(() => batches.id),
  type: movementType('type').notNull(),
  quantity: integer('quantity').notNull(),
  saleId: integer('sale_id').references(() => sales.id),
  reason: text('reason'),
  createdAt: createdAt(),
}, (t) => [
  index('stock_movements_batch').on(t.batchId),
  check('stock_movements_not_zero', sql`${t.quantity} <> 0`),
])

/** Invoice numbers come from here because a database sequence leaves gaps after a failed sale. */
export const counters = pgTable('counters', {
  name: text('name').primaryKey(),
  value: integer('value').notNull(),
})
