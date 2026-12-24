import { sql, type SQL } from 'drizzle-orm'
import type { Role } from './auth'
import { customerDues, supplierDues } from './accounts'
import { addDays, showDay, showExpiry } from './dates'
import type { Db } from './db'
import { showRate } from './gst'
import { whereIs } from './place'
import { MOVE_NAMES } from './shelf'
import { plainMoney, showMoney } from './money'
import { listBatches, listMedicines, type Shop } from './stock'

export type Kind = 'text' | 'number' | 'money' | 'day' | 'expiry' | 'rate'
type Cell = string | number | null
export interface Table { title: string; columns: [label: string, kind: Kind][]; rows: Cell[][]; total?: Cell[] }
export interface Period { from: string; to: string; today: string }

export function showCell(value: Cell, kind: Kind, forFile = false): string {
  if (value === null || value === '') return ''
  switch (kind) {
    case 'money': return forFile ? plainMoney(Number(value)) : showMoney(Number(value))
    case 'number': return forFile ? String(value) : Number(value).toLocaleString('en-IN')
    case 'day': return showDay(String(value))
    case 'expiry': return showExpiry(String(value))
    case 'rate': return showRate(Number(value))
    default: return String(value)
  }
}

/** The rows to display, with the total last. Its first cell is the word Total, whatever that column holds. */
export function displayRows(t: Table, forFile = false) {
  const show = (r: Cell[], isTotal: boolean) => r.map((v, i) => (isTotal && i === 0 ? String(v) : showCell(v, t.columns[i][1], forFile)))
  return { rows: t.rows.map((r) => show(r, false)), total: t.total && show(t.total, true) }
}

const quote = (s: string) => `"${s.replace(/"/g, '""')}"`
// A leading = + - @ in a name would run as a formula in Excel.
const safe = (s: string, kind: Kind) => quote(kind === 'text' && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s)

/** One table with its headings on the first line, as other software expects. */
export function csvRows(t: Table) {
  return `\uFEFF${[t.columns.map(([label]) => quote(label)), ...t.rows.map((r) => r.map((v, i) => safe(showCell(v, t.columns[i][1], true), t.columns[i][1])))].map((r) => r.join(',')).join('\r\n')}\r\n`
}

export function toCsv(tables: Table[]) {
  const lines = tables.flatMap((t) => {
    const { rows, total } = displayRows(t, true)
    return [
      quote(t.title),
      t.columns.map(([label]) => quote(label)).join(','),
      ...(total ? [...rows, total] : rows).map((r) => r.map((v, i) => safe(v, t.columns[i][1])).join(',')),
      '',
    ]
  })
  return `\uFEFF${lines.join('\r\n')}` // The mark tells Excel the file is UTF-8
}

/** Adds up the money and number columns under a table. */
function withTotal(t: Table): Table {
  if (!t.rows.length) return t
  return {
    ...t,
    total: t.columns.map(([, kind], i) => {
      if (i === 0) return 'Total'
      return kind === 'money' || kind === 'number' ? t.rows.reduce((a, r) => a + Number(r[i] ?? 0), 0) : null
    }),
  }
}

/** Runs a query and picks columns in order. Whole-number sums arrive as text, so convert them. */
export async function table(db: Pick<Db, 'execute'>, title: string, columns: [string, Kind][], query: SQL): Promise<Table> {
  const { rows } = await db.execute<Record<string, Cell>>(query)
  return {
    title, columns,
    rows: rows.map((r) => Object.values(r).map((v, i) => (
      v !== null && ['money', 'number', 'rate'].includes(columns[i][1]) ? Number(v) : v
    ))),
  }
}

interface Report {
  title: string
  about: string
  role: Role
  /** False when the report is about right now, so a period makes no difference. */
  dated: boolean
  run: (db: Db, p: Period, shop: Shop) => Promise<Table[]>
}

/** Sold minus returned, one row per movement, in one shape for every tax report. */
const soldLessReturned = (p: Period) => sql`(
  select i.hsn, i.tax_bps, i.quantity, i.net, i.tax, i.cost, i.batch_id, s.customer_gstin
    from sale_items i join sales s on s.id = i.sale_id where s.sold_on between ${p.from} and ${p.to}
  union all
  select i.hsn, i.tax_bps, -r.quantity, -r.net, -r.tax, -r.cost, i.batch_id, s.customer_gstin
    from sale_return_items r join sale_returns n on n.id = r.return_id
    join sale_items i on i.id = r.sale_item_id join sales s on s.id = i.sale_id
    where n.returned_on between ${p.from} and ${p.to}
)`

/** Purchases minus goods sent back. Opening stock has no purchase and no tax here. */
const boughtLessReturned = (p: Period) => sql`(
  select b.tax_bps, b.taxable, b.tax, u.inter_state
    from batches b join purchases u on u.id = b.purchase_id where u.invoice_date between ${p.from} and ${p.to}
  union all
  select b.tax_bps, -r.taxable, -r.tax, coalesce(u.inter_state, false)
    from purchase_return_items r join purchase_returns n on n.id = r.return_id
    join batches b on b.id = r.batch_id left join purchases u on u.id = b.purchase_id
    where n.returned_on between ${p.from} and ${p.to}
)`

const TAX_COLUMNS: [string, Kind][] = [['Taxable value', 'money'], ['CGST', 'money'], ['SGST', 'money']]

export const REPORTS = {
  day: {
    title: 'Day book', role: 'pharmacist', dated: true,
    about: 'Money in and out by cash, UPI and card, for checking the cash drawer.',
    run: async (db, p) => [
      withTotal(await table(db, 'Money in and out', [
        ['Method', 'text'], ['Bills', 'money'], ['Received from credit customers', 'money'], ['Refunds', 'money'], ['Paid to suppliers', 'money'], ['Net', 'money'],
      ], sql`
        with flows as (
          select payment_method as method, total as bills, 0::bigint as received, 0::bigint as refunds, 0::bigint as paid from sales where sold_on between ${p.from} and ${p.to}
          union all select refund_method, 0, 0, total, 0 from sale_returns where returned_on between ${p.from} and ${p.to}
          union all select method, 0, case when customer_id is not null then amount else 0 end, 0, case when supplier_id is not null then amount else 0 end
            from payments where paid_on between ${p.from} and ${p.to})
        select upper(method::text) as method, sum(bills) as bills, sum(received) as received, sum(refunds) as refunds, sum(paid) as paid,
          sum(bills + received - refunds - paid) as net
        from flows where method <> 'credit' group by flows.method order by flows.method`)),
      withTotal(await table(db, 'Sales by day, less returns', [['Date', 'day'], ['Bills', 'number'], ['Cash, UPI and card', 'money'], ['On credit', 'money'], ['Returns', 'money'], ['Net sales', 'money']], sql`
        with d as (
          select sold_on as day, 1 as bills, case when payment_method <> 'credit' then total else 0 end as paid, case when payment_method = 'credit' then total else 0 end as credit, 0::bigint as back
            from sales where sold_on between ${p.from} and ${p.to}
          union all select returned_on, 0, 0, 0, total from sale_returns where returned_on between ${p.from} and ${p.to})
        select day::text as day, sum(bills) as bills, sum(paid) as paid, sum(credit) as credit, sum(back) as back, sum(paid + credit - back) as net from d group by d.day order by d.day`)),
    ],
  },
  sales: {
    title: 'Sales register', role: 'pharmacist', dated: true, about: 'Every bill and every return.',
    run: async (db, p) => [
      withTotal(await table(db, 'Bills', [['Bill no.', 'text'], ['Date', 'day'], ['Customer', 'text'], ['Paid by', 'text'], ['Discount', 'money'], ['GST included', 'money'], ['Total', 'money'], ['Billed by', 'text']], sql`
        select s.invoice_no, s.sold_on::text, s.customer_name, s.payment_method::text, s.discount, s.tax, s.total, u.name
        from sales s join users u on u.id = s.created_by where s.sold_on between ${p.from} and ${p.to} order by s.id`)),
      withTotal(await table(db, 'Returns', [['Credit note', 'text'], ['Date', 'day'], ['Against bill', 'text'], ['Refunded by', 'text'], ['GST included', 'money'], ['Total', 'money']], sql`
        select r.credit_note_no, r.returned_on::text, s.invoice_no, r.refund_method::text, r.tax, r.total
        from sale_returns r join sales s on s.id = r.sale_id where r.returned_on between ${p.from} and ${p.to} order by r.id`)),
    ],
  },
  profit: {
    title: 'Profit by medicine', role: 'owner', dated: true, about: 'Sales less returns, GST and what the stock cost. Shop running costs are not included.',
    run: async (db, p) => [withTotal(await table(db, 'Profit by medicine', [['Medicine', 'text'], ['Units sold', 'number'], ['Sales without GST', 'money'], ['Cost', 'money'], ['Profit', 'money']], sql`
      select m.name, sum(x.quantity) as units, sum(x.net - x.tax) as sales, sum(x.cost) as cost, sum(x.net - x.tax - x.cost) as profit
      from ${soldLessReturned(p)} x join batches b on b.id = x.batch_id join medicines m on m.id = b.medicine_id
      group by m.id, m.name order by profit desc`))],
  },
  purchases: {
    title: 'Purchase register', role: 'pharmacist', dated: true, about: 'Supplier invoices and goods sent back.',
    run: async (db, p) => [
      withTotal(await table(db, 'Purchases', [['Supplier', 'text'], ['GSTIN', 'text'], ['Invoice no.', 'text'], ['Date', 'day'], ['Taxable value', 'money'], ['CGST', 'money'], ['SGST', 'money'], ['IGST', 'money'], ['Round off', 'money'], ['Total', 'money']], sql`
        select s.name, s.gstin, p.supplier_invoice_no, p.invoice_date::text, p.taxable,
          case when p.inter_state then 0 else p.tax / 2 end as cgst, case when p.inter_state then 0 else p.tax / 2 end as sgst,
          case when p.inter_state then p.tax else 0 end as igst, p.round_off, p.total
        from purchases p join suppliers s on s.id = p.supplier_id where p.invoice_date between ${p.from} and ${p.to} order by p.invoice_date, p.id`)),
      withTotal(await table(db, 'Returns to suppliers', [['Debit note', 'text'], ['Supplier', 'text'], ['Date', 'day'], ['Taxable value', 'money'], ['GST', 'money'], ['Total', 'money']], sql`
        select r.debit_note_no, s.name, r.returned_on::text, r.taxable, r.tax, r.total
        from purchase_returns r join suppliers s on s.id = r.supplier_id where r.returned_on between ${p.from} and ${p.to} order by r.id`)),
    ],
  },
  gst: {
    title: 'GST summary (for GSTR-3B)', role: 'owner', dated: true,
    about: 'GST collected on sales against GST paid on purchases. Your accountant should check it against GSTR-2B before filing.',
    run: async (db, p, shop) => {
      if (shop.gstScheme !== 'regular') return [notRegular(shop)]
      const output = withTotal(await table(db, 'GST on sales, less returns', [['Rate', 'rate'], ...TAX_COLUMNS], sql`
        select tax_bps, sum(net - tax) as taxable, sum(tax) / 2 as cgst, sum(tax) / 2 as sgst from ${soldLessReturned(p)} x group by tax_bps order by tax_bps`))
      const input = withTotal(await table(db, 'GST on purchases, less returns', [['Rate', 'rate'], ...TAX_COLUMNS, ['IGST', 'money']], sql`
        select tax_bps, sum(taxable) as taxable, sum(case when inter_state then 0 else tax / 2.0 end)::bigint as cgst,
          sum(case when inter_state then 0 else tax / 2.0 end)::bigint as sgst, sum(case when inter_state then tax else 0 end) as igst
        from ${boughtLessReturned(p)} x group by tax_bps order by tax_bps`))
      const lost = withTotal(await table(db, 'GST credit to give back on expired and damaged stock', [['Medicine', 'text'], ['Batch', 'text'], ['Units', 'number'], ['GST', 'money']], sql`
        select m.name, b.batch_no, -sum(v.quantity) as units, sum(round(b.tax::numeric * -v.quantity / b.received_quantity)) as gst
        from stock_movements v join batches b on b.id = v.batch_id join medicines m on m.id = b.medicine_id
        where v.type = 'write_off' and v.moved_on between ${p.from} and ${p.to} group by m.name, b.id order by m.name`))
      const sum = (t: Table, ...cols: number[]) => cols.reduce((a, c) => a + Number(t.total?.[c] ?? 0), 0)
      const [out, credit, back] = [sum(output, 2, 3), sum(input, 2, 3, 4), sum(lost, 3)]
      const net = out - credit + back
      return [{
        title: 'Estimate for the period', columns: [['', 'text'], ['Amount', 'money']],
        rows: [['GST collected on sales', out], ['Less GST paid on purchases', -credit], ['Add credit to give back', back],
          [net >= 0 ? 'Estimated GST to pay' : 'Estimated credit to carry forward', Math.abs(net)]],
      }, output, input, lost]
    },
  },
  gstr1: {
    title: 'Sales details (for GSTR-1)', role: 'owner', dated: true, about: 'Sales by rate and HSN, bills to GST-registered buyers, and bill number ranges.',
    run: async (db, p, shop) => {
      if (shop.gstScheme !== 'regular') return [notRegular(shop)]
      const byRate = (title: string, where: SQL) => table(db, title, [['Rate', 'rate'], ...TAX_COLUMNS], sql`
        select tax_bps, sum(net - tax) as taxable, sum(tax) / 2 as cgst, sum(tax) / 2 as sgst from ${soldLessReturned(p)} x where ${where} group by tax_bps order by tax_bps`)
      const byHsn = (title: string, where: SQL) => table(db, title, [['HSN', 'text'], ['Rate', 'rate'], ['Units', 'number'], ...TAX_COLUMNS], sql`
        select hsn, tax_bps, sum(quantity) as units, sum(net - tax) as taxable, sum(tax) / 2 as cgst, sum(tax) / 2 as sgst
        from ${soldLessReturned(p)} x where ${where} group by hsn, tax_bps order by hsn, tax_bps`)
      const b2c = sql`customer_gstin is null`
      const b2b = sql`customer_gstin is not null`
      return Promise.all([
        byRate('Sales to consumers by rate, less returns', b2c).then(withTotal),
        table(db, 'Bills to GST-registered buyers', [['Buyer', 'text'], ['GSTIN', 'text'], ['Bill no.', 'text'], ['Date', 'day'], ['Rate', 'rate'], ['Bill total', 'money'], ...TAX_COLUMNS], sql`
          select s.customer_name, s.customer_gstin, s.invoice_no, s.sold_on::text, i.tax_bps, s.total, sum(i.net - i.tax) as taxable, sum(i.tax) / 2 as cgst, sum(i.tax) / 2 as sgst
          from sales s join sale_items i on i.sale_id = s.id where s.customer_gstin is not null and s.sold_on between ${p.from} and ${p.to}
          group by s.id, i.tax_bps order by s.id, i.tax_bps`),
        table(db, 'Credit notes to GST-registered buyers', [['Buyer', 'text'], ['GSTIN', 'text'], ['Credit note', 'text'], ['Date', 'day'], ['Against bill', 'text'], ['Rate', 'rate'], ...TAX_COLUMNS], sql`
          select s.customer_name, s.customer_gstin, n.credit_note_no, n.returned_on::text, s.invoice_no, i.tax_bps, sum(r.net - r.tax) as taxable, sum(r.tax) / 2 as cgst, sum(r.tax) / 2 as sgst
          from sale_returns n join sales s on s.id = n.sale_id join sale_return_items r on r.return_id = n.id join sale_items i on i.id = r.sale_item_id
          where s.customer_gstin is not null and n.returned_on between ${p.from} and ${p.to} group by n.id, s.id, i.tax_bps order by n.id, i.tax_bps`),
        byHsn('HSN summary, consumers', b2c).then(withTotal),
        byHsn('HSN summary, GST-registered buyers', b2b).then(withTotal),
        table(db, 'Documents issued', [['Type', 'text'], ['First', 'text'], ['Last', 'text'], ['Count', 'number']], sql`
          select 'Bills' as type, min(invoice_no) as first, max(invoice_no) as last, count(*) as n from sales where sold_on between ${p.from} and ${p.to} group by split_part(invoice_no, '/', 1), split_part(invoice_no, '/', 2)
          union all select 'Credit notes', min(credit_note_no), max(credit_note_no), count(*) from sale_returns where returned_on between ${p.from} and ${p.to} group by split_part(credit_note_no, '/', 2)
          union all select 'Debit notes', min(debit_note_no), max(debit_note_no), count(*) from purchase_returns where returned_on between ${p.from} and ${p.to} group by split_part(debit_note_no, '/', 2)`),
      ])
    },
  },
  schedule: {
    title: 'Schedule H1 and X register', role: 'pharmacist', dated: true, about: 'Who prescribed and received each Schedule H1 or X medicine.',
    run: async (db, p) => [await table(db, 'Schedule H1 and X supplies', [
      ['Date', 'day'], ['Bill no.', 'text'], ['Schedule', 'text'], ['Medicine', 'text'], ['Batch', 'text'], ['Expiry', 'expiry'], ['Units', 'number'], ['Units returned', 'number'],
      ['Patient', 'text'], ['Patient address', 'text'], ['Doctor', 'text'], ['Doctor address', 'text'],
    ], sql`
      select s.sold_on::text, s.invoice_no, i.schedule::text, m.name, b.batch_no, b.expiry_date::text, i.quantity,
        (select sum(r.quantity) from sale_return_items r where r.sale_item_id = i.id) as returned,
        s.customer_name, s.customer_address, s.doctor_name, s.doctor_address
      from sale_items i join sales s on s.id = i.sale_id join batches b on b.id = i.batch_id join medicines m on m.id = b.medicine_id
      where i.schedule in ('H1', 'X') and s.sold_on between ${p.from} and ${p.to} order by i.id`)],
  },
  stock: {
    title: 'Stock value', role: 'pharmacist', dated: false, about: 'What is on the shelves now, at cost and at MRP.',
    run: async (db) => [withTotal(await table(db, 'Stock on hand', [['Medicine', 'text'], ['Manufacturer', 'text'], ['Rack', 'text'], ['Units', 'number'], ['In store room', 'number'], ['Value at cost', 'money'], ['Value at MRP', 'money']], sql`
      select m.name, m.manufacturer, m.rack, sum(b.quantity) as units, sum(b.store_room) as store, sum(round(b.cost::numeric * b.quantity / b.received_quantity)) as cost,
        sum(round(b.pack_mrp::numeric * b.quantity / b.units_per_pack)) as mrp
      from batches b join medicines m on m.id = b.medicine_id where b.quantity > 0 group by m.id order by m.name`))],
  },
  expiry: {
    title: 'Expiry list', role: 'pharmacist', dated: false, about: 'Stock that has expired or expires within six months.',
    run: async (db, p) => [withTotal({
      title: 'Expired or expiring within six months',
      columns: [['Medicine', 'text'], ['Batch', 'text'], ['Expiry', 'expiry'], ['Supplier', 'text'], ['Where', 'text'], ['Units', 'number'], ['Value at cost', 'money']],
      rows: (await listBatches(db, { expiringBy: addDays(p.today, 183) })).map(({ batch: b, medicine, supplier }) => (
        [medicine.name, b.batchNo, b.expiryDate, supplier?.name ?? 'Opening stock', whereIs(b, medicine.rack), b.quantity, Math.round((b.cost * b.quantity) / b.receivedQuantity)]
      )),
    })],
  },
  slow: {
    title: 'Slow-moving stock', role: 'pharmacist', dated: false,
    about: 'In-date stock that is not selling, so you can return it before it expires. New stock is left out until it has been here 30 days.',
    run: async (db, p) => {
      const { rows } = await db.execute<Record<'name' | 'rack' | 'last' | 'expiry', string | null> & Record<'units' | 'value' | 'idle' | 'sold' | 'on_sale', string>>(sql`
        with arrived as (select batch_id, min(moved_on) as day from stock_movements where type in ('opening', 'purchase') group by batch_id),
        stock as (
          select b.medicine_id, sum(b.quantity) as units, sum(round(b.cost::numeric * b.quantity / b.received_quantity)) as value,
            min(b.expiry_date) as expiry, min(a.day) as since
          from batches b join arrived a on a.batch_id = b.id where b.quantity > 0 and b.expiry_date >= ${p.today} group by b.medicine_id),
        first as (select b.medicine_id, min(a.day) as day from batches b join arrived a on a.batch_id = b.id group by b.medicine_id),
        kept as (
          select b.medicine_id, s.sold_on, i.quantity - coalesce((select sum(r.quantity) from sale_return_items r where r.sale_item_id = i.id), 0) as units
          from sale_items i join sales s on s.id = i.sale_id join batches b on b.id = i.batch_id where s.sold_on <= ${p.today}),
        sold as (
          select medicine_id, max(sold_on) as last, coalesce(sum(units) filter (where sold_on > ${p.today}::date - 90), 0) as recent
          from kept where units > 0 group by medicine_id)
        select m.name, m.rack, d.last::text, t.expiry::text, t.units, t.value, ${p.today}::date - greatest(d.last, t.since) as idle,
          coalesce(d.recent, 0) as sold, least(90, ${p.today}::date - f.day) as on_sale
        from stock t join first f using (medicine_id) join medicines m on m.id = t.medicine_id left join sold d using (medicine_id)
        order by t.value desc, m.name`)
      const all = rows.map((r) => ({ ...r, units: Number(r.units), value: Number(r.value), idle: Number(r.idle), sold: Number(r.sold), onSale: Number(r.on_sale) }))
      const idle = (title: string, from: number, to = Infinity) => withTotal({
        title, columns: [['Medicine', 'text'], ['Rack', 'text'], ['Last sold', 'day'], ['Nearest expiry', 'expiry'], ['Units', 'number'], ['Value at cost', 'money']],
        rows: all.filter((r) => r.idle >= from && r.idle < to).map((r) => [r.name, r.rack, r.last, r.expiry, r.units, r.value]),
      })
      return [
        idle('Not sold for 90 days or more', 90), idle('Not sold for 60 to 89 days', 60, 90), idle('Not sold for 30 to 59 days', 30, 60),
        withTotal({
          title: 'Selling, but with more than 6 months of stock',
          columns: [['Medicine', 'text'], ['Rack', 'text'], ['Nearest expiry', 'expiry'], ['Units sold, last 90 days', 'number'], ['Units', 'number'], ['Value at cost', 'money']],
          rows: all.filter((r) => r.idle < 30 && r.onSale >= 30 && r.sold > 0 && (r.units * r.onSale) / r.sold > 183)
            .map((r) => [r.name, r.rack, r.expiry, r.sold, r.units, r.value]),
        }),
      ]
    },
  },
  reorder: {
    title: 'Reorder list', role: 'pharmacist', dated: false, about: 'Medicines at or below their reorder level.',
    run: async (db, p) => [{
      title: 'To reorder', columns: [['Medicine', 'text'], ['Manufacturer', 'text'], ['Units in date', 'number'], ['Reorder level', 'number']],
      rows: (await listMedicines(db, p.today)).filter((m) => m.available <= m.medicine.reorderLevel)
        .map(({ medicine: m, available }) => [m.name, m.manufacturer, available, m.reorderLevel]),
    }],
  },
  returns: {
    title: 'Returns and write-offs', role: 'pharmacist', dated: true, about: 'What came back, what went back and what was written off, with the reason.',
    run: async (db, p) => [
      withTotal(await table(db, 'From customers', [['Date', 'day'], ['Credit note', 'text'], ['Bill no.', 'text'], ['Medicine', 'text'], ['Batch', 'text'], ['Reason', 'text'], ['Units', 'number'], ['Value', 'money'], ['By', 'text']], sql`
        select n.returned_on::text, n.credit_note_no, s.invoice_no, m.name, b.batch_no, n.reason, r.quantity, r.net, u.name as by
        from sale_returns n join sales s on s.id = n.sale_id join sale_return_items r on r.return_id = n.id join sale_items i on i.id = r.sale_item_id
        join batches b on b.id = i.batch_id join medicines m on m.id = b.medicine_id join users u on u.id = n.created_by
        where n.returned_on between ${p.from} and ${p.to} order by r.id`)),
      withTotal(await table(db, 'To suppliers', [['Date', 'day'], ['Debit note', 'text'], ['Supplier', 'text'], ['Medicine', 'text'], ['Batch', 'text'], ['Reason', 'text'], ['Units', 'number'], ['Value', 'money'], ['By', 'text']], sql`
        select n.returned_on::text, n.debit_note_no, s.name, m.name as medicine, b.batch_no, n.reason, r.quantity, r.taxable + r.tax as value, u.name as by
        from purchase_returns n join suppliers s on s.id = n.supplier_id join purchase_return_items r on r.return_id = n.id
        join batches b on b.id = r.batch_id join medicines m on m.id = b.medicine_id join users u on u.id = n.created_by
        where n.returned_on between ${p.from} and ${p.to} order by r.id`)),
      withTotal(await table(db, 'Written off', [['Date', 'day'], ['Medicine', 'text'], ['Batch', 'text'], ['Reason', 'text'], ['Units', 'number'], ['By', 'text']], sql`
        select v.moved_on::text, m.name, b.batch_no, v.reason, -v.quantity as units, u.name as by
        from stock_movements v join batches b on b.id = v.batch_id join medicines m on m.id = b.medicine_id join users u on u.id = v.created_by
        where v.type = 'write_off' and v.moved_on between ${p.from} and ${p.to} order by v.id`)),
    ],
  },
  storeroom: {
    title: 'Store room to shelf', role: 'pharmacist', dated: true, about: 'What went into and out of the store room, when and by whom.',
    run: async (db, p) => {
      const t = await table(db, 'Store room movements', [['Date', 'day'], ['Medicine', 'text'], ['Batch', 'text'], ['Expiry', 'expiry'], ['What happened', 'text'], ['Store room change', 'number'], ['Left in store room', 'number'], ['By', 'text']], sql`
        select v.moved_on::text, m.name, b.batch_no, b.expiry_date::text, v.why, v.change, v."left", u.name as by
        from store_moves v join batches b on b.id = v.batch_id join medicines m on m.id = b.medicine_id left join users u on u.id = v.created_by
        where v.moved_on between ${p.from} and ${p.to} order by v.id`)
      return [{ ...t, rows: t.rows.map((r) => r.with(4, MOVE_NAMES[r[4] as keyof typeof MOVE_NAMES])) }]
    },
  },
  adjustments: {
    title: 'Write-offs and corrections', role: 'owner', dated: true, about: 'Stock changed by hand, with who did it and why.',
    run: async (db, p) => [await table(db, 'Stock changed by hand', [['Date', 'day'], ['Medicine', 'text'], ['Batch', 'text'], ['Change', 'number'], ['Value at cost', 'money'], ['Reason', 'text'], ['By', 'text']], sql`
      select v.moved_on::text, m.name, b.batch_no, v.quantity, round(b.cost::numeric * v.quantity / b.received_quantity) as value, v.reason, u.name as by
      from stock_movements v join batches b on b.id = v.batch_id join medicines m on m.id = b.medicine_id join users u on u.id = v.created_by
      where v.type in ('write_off', 'adjustment') and v.moved_on between ${p.from} and ${p.to} order by v.id`)],
  },
  dues: {
    title: 'Outstanding balances', role: 'pharmacist', dated: false, about: 'What customers owe the shop and what the shop owes suppliers.',
    run: async (db) => {
      const make = (title: string, rows: { party: { name: string; phone: string | null }; due: number }[]) => withTotal({
        title, columns: [['Name', 'text'], ['Phone', 'text'], ['Balance', 'money']], rows: rows.filter((r) => r.due !== 0).map((r) => [r.party.name, r.party.phone, r.due]),
      })
      return [make('Owed by customers', await customerDues(db)), make('Owed to suppliers', await supplierDues(db))]
    },
  },
} satisfies Record<string, Report>

export type ReportName = keyof typeof REPORTS
export const isReport = (name: string): name is ReportName => Object.hasOwn(REPORTS, name)
export const getReport = (name: ReportName): Report => REPORTS[name]

function notRegular(shop: Shop): Table {
  return { title: 'Not needed', columns: [['', 'text']], rows: [[`The shop is set to ${shop.gstScheme}, so it does not collect GST on bills. Use the sales and purchase registers.`]] }
}
