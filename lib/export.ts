// The shop's records as plain tables, for Excel or for moving to other software.
import { sql, type SQL } from 'drizzle-orm'
import type { Db } from './db'
import { table, type Kind, type Table } from './reports'

const at = (column: string) => sql.raw(`to_char(${column} at time zone 'Asia/Kolkata', 'DD/MM/YYYY HH24:MI')`)

const EXPORTS: Record<string, { title: string; columns: [string, Kind][]; query: SQL }> = {
  medicines: {
    title: 'Medicines', columns: [['Medicine', 'text'], ['Generic name', 'text'], ['Manufacturer', 'text'], ['Barcode', 'text'], ['HSN', 'text'], ['GST', 'rate'], ['Schedule', 'text'], ['Units per pack', 'number'], ['Rack', 'text'], ['Reorder level', 'number'], ['Shelf minimum', 'number']],
    query: sql`select name, generic_name, manufacturer, barcode, hsn, tax_bps, schedule::text, units_per_pack, rack, reorder_level, shelf_level from medicines order by name`,
  },
  stock: {
    title: 'Stock in hand', columns: [['Medicine', 'text'], ['Batch', 'text'], ['Expiry', 'expiry'], ['Units left', 'number'], ['Of these in store room', 'number'], ['Rack', 'text'], ['Units per pack', 'number'], ['MRP per pack', 'money'], ['Price per pack', 'money'], ['Cost of units left', 'money'], ['Supplier', 'text']],
    query: sql`select m.name, b.batch_no, b.expiry_date::text, b.quantity, b.store_room, coalesce(b.rack, m.rack) as rack, b.units_per_pack, b.pack_mrp, b.pack_price, round(b.cost::numeric * b.quantity / b.received_quantity) as cost, s.name as supplier
      from batches b join medicines m on m.id = b.medicine_id left join purchases p on p.id = b.purchase_id left join suppliers s on s.id = p.supplier_id where b.quantity > 0 order by m.name, b.expiry_date, b.id`,
  },
  customers: {
    title: 'Customers', columns: [['Name', 'text'], ['Phone', 'text'], ['Address', 'text'], ['GSTIN', 'text'], ['ABHA', 'text'], ['Opening balance', 'money']],
    query: sql`select name, phone, address, gstin, abha, opening_balance from customers order by name, id`,
  },
  suppliers: {
    title: 'Suppliers', columns: [['Name', 'text'], ['Phone', 'text'], ['GSTIN', 'text'], ['Opening balance', 'money']],
    query: sql`select name, phone, gstin, opening_balance from suppliers order by name`,
  },
  bills: {
    title: 'Bills', columns: [['Bill no.', 'text'], ['Date', 'day'], ['Customer', 'text'], ['Phone', 'text'], ['Address', 'text'], ['ABHA', 'text'], ['GSTIN', 'text'], ['Doctor', 'text'], ['Doctor address', 'text'], ['Paid by', 'text'], ['Subtotal', 'money'], ['Discount', 'money'], ['GST included', 'money'], ['Round off', 'money'], ['Total', 'money'], ['Billed by', 'text']],
    query: sql`select s.invoice_no, s.sold_on::text, s.customer_name, c.phone, s.customer_address, s.customer_abha, s.customer_gstin, s.doctor_name, s.doctor_address, s.payment_method::text, s.subtotal, s.discount, s.tax, s.round_off, s.total, u.name as by
      from sales s left join customers c on c.id = s.customer_id join users u on u.id = s.created_by order by s.id`,
  },
  'bill-items': {
    title: 'Bill items', columns: [['Bill no.', 'text'], ['Date', 'day'], ['Medicine', 'text'], ['Batch', 'text'], ['Expiry', 'expiry'], ['HSN', 'text'], ['Schedule', 'text'], ['Units', 'number'], ['GST', 'rate'], ['Before discount', 'money'], ['Amount', 'money'], ['GST included', 'money'], ['Cost', 'money']],
    query: sql`select s.invoice_no, s.sold_on::text, m.name, b.batch_no, b.expiry_date::text, i.hsn, i.schedule::text, i.quantity, i.tax_bps, i.gross, i.net, i.tax, i.cost
      from sale_items i join sales s on s.id = i.sale_id join batches b on b.id = i.batch_id join medicines m on m.id = b.medicine_id order by i.id`,
  },
  'customer-returns': {
    title: 'Customer returns', columns: [['Credit note', 'text'], ['Date', 'day'], ['Bill no.', 'text'], ['Medicine', 'text'], ['Batch', 'text'], ['Units', 'number'], ['Amount', 'money'], ['GST included', 'money'], ['Refund by', 'text'], ['Reason', 'text'], ['By', 'text']],
    query: sql`select n.credit_note_no, n.returned_on::text, s.invoice_no, m.name, b.batch_no, r.quantity, r.net, r.tax, n.refund_method::text, n.reason, u.name as by
      from sale_return_items r join sale_returns n on n.id = r.return_id join sales s on s.id = n.sale_id join sale_items i on i.id = r.sale_item_id join batches b on b.id = i.batch_id join medicines m on m.id = b.medicine_id join users u on u.id = n.created_by order by r.id`,
  },
  purchases: {
    title: 'Purchases', columns: [['Supplier', 'text'], ['Invoice no.', 'text'], ['Invoice date', 'day'], ['From another state', 'text'], ['Taxable', 'money'], ['GST', 'money'], ['Round off', 'money'], ['Total', 'money'], ['Entered by', 'text']],
    query: sql`select s.name, p.supplier_invoice_no, p.invoice_date::text, case when p.inter_state then 'Yes' else 'No' end as other, p.taxable, p.tax, p.round_off, p.total, u.name as by
      from purchases p join suppliers s on s.id = p.supplier_id join users u on u.id = p.created_by order by p.id`,
  },
  'purchase-items': {
    title: 'Purchase items', columns: [['Supplier', 'text'], ['Invoice no.', 'text'], ['Medicine', 'text'], ['Batch', 'text'], ['Expiry', 'expiry'], ['Units received', 'number'], ['Units per pack', 'number'], ['MRP per pack', 'money'], ['Price per pack', 'money'], ['GST', 'rate'], ['Taxable', 'money'], ['GST amount', 'money']],
    query: sql`select s.name, p.supplier_invoice_no, m.name as medicine, b.batch_no, b.expiry_date::text, b.received_quantity, b.units_per_pack, b.pack_mrp, b.pack_price, b.tax_bps, b.taxable, b.tax
      from batches b left join purchases p on p.id = b.purchase_id left join suppliers s on s.id = p.supplier_id join medicines m on m.id = b.medicine_id order by b.id`,
  },
  'supplier-returns': {
    title: 'Supplier returns', columns: [['Debit note', 'text'], ['Date', 'day'], ['Supplier', 'text'], ['Medicine', 'text'], ['Batch', 'text'], ['Units', 'number'], ['Taxable', 'money'], ['GST', 'money'], ['Reason', 'text'], ['By', 'text']],
    query: sql`select n.debit_note_no, n.returned_on::text, s.name, m.name as medicine, b.batch_no, r.quantity, r.taxable, r.tax, n.reason, u.name as by
      from purchase_return_items r join purchase_returns n on n.id = r.return_id join suppliers s on s.id = n.supplier_id join batches b on b.id = r.batch_id join medicines m on m.id = b.medicine_id join users u on u.id = n.created_by order by r.id`,
  },
  orders: {
    title: 'Orders', columns: [['Order no.', 'text'], ['Date', 'day'], ['Supplier', 'text'], ['Status', 'text'], ['Medicine', 'text'], ['Packs', 'number']],
    query: sql`select o.order_no, o.ordered_on::text, s.name, o.status::text, m.name as medicine, i.packs from purchase_order_items i join purchase_orders o on o.id = i.order_id join suppliers s on s.id = o.supplier_id join medicines m on m.id = i.medicine_id order by i.id`,
  },
  payments: {
    title: 'Payments', columns: [['Date', 'day'], ['Received from customer', 'text'], ['Paid to supplier', 'text'], ['Amount', 'money'], ['Method', 'text'], ['Note', 'text'], ['By', 'text']],
    query: sql`select p.paid_on::text, c.name as customer, s.name as supplier, p.amount, p.method::text, p.note, u.name as by from payments p left join customers c on c.id = p.customer_id left join suppliers s on s.id = p.supplier_id join users u on u.id = p.created_by order by p.id`,
  },
  'stock-history': {
    title: 'Stock history', columns: [['Entered', 'text'], ['Medicine', 'text'], ['Batch', 'text'], ['What happened', 'text'], ['Units', 'number'], ['Reason', 'text'], ['By', 'text']],
    query: sql`select ${at('v.created_at')} as entered, m.name, b.batch_no, replace(v.type::text, '_', ' ') as type, v.quantity, v.reason, u.name as by from stock_movements v join batches b on b.id = v.batch_id join medicines m on m.id = b.medicine_id join users u on u.id = v.created_by order by v.id`,
  },
  'store-room-history': {
    title: 'Store room history', columns: [['Entered', 'text'], ['Medicine', 'text'], ['Batch', 'text'], ['What happened', 'text'], ['Store room change', 'number'], ['Left in store room', 'number'], ['By', 'text']],
    query: sql`select ${at('v.created_at')} as entered, m.name, b.batch_no, replace(v.why, '_', ' ') as why, v.change, v."left", u.name as by from store_moves v join batches b on b.id = v.batch_id join medicines m on m.id = b.medicine_id left join users u on u.id = v.created_by order by v.id`,
  },
  'gst-changes': {
    title: 'GST rate changes', columns: [['Starts', 'day'], ['From', 'rate'], ['To', 'rate'], ['HSN', 'text'], ['Name', 'text'], ['Note', 'text'], ['By', 'text']],
    query: sql`select g.starts_on::text, g.from_bps, g.to_bps, g.hsn, g.name, g.note, u.name as by from gst_changes g join users u on u.id = g.created_by order by g.id`,
  },
  staff: {
    title: 'Staff logins', columns: [['Name', 'text'], ['Username', 'text'], ['Role', 'text'], ['Can sign in', 'text']],
    query: sql`select name, username, role::text, case when active then 'Yes' else 'No' end as active from users order by id`,
  },
}

export const EXPORT_LIST = Object.entries(EXPORTS).map(([key, e]) => ({ key, title: e.title }))
export const isExport = (key: string) => Object.hasOwn(EXPORTS, key)

export function exportTable(db: Pick<Db, 'execute'>, key: string): Promise<Table> {
  const e = EXPORTS[key]
  return table(db, e.title, e.columns, e.query)
}

/** One moment in time for every table, even while bills are being saved. */
export const atOnce = <T>(db: Db, work: (tx: Pick<Db, 'execute'>) => Promise<T>) => db.transaction(work, { isolationLevel: 'repeatable read', accessMode: 'read only' })

export async function exportAll(db: Pick<Db, 'execute'>) {
  const all: { key: string; table: Table }[] = []
  for (const { key } of EXPORT_LIST) all.push({ key, table: await exportTable(db, key) })
  return all
}
