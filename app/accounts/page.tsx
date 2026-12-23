import { ActionForm } from '@/components/action-form'
import { SupplierForm } from '@/components/supplier-form'
import { customerDues, supplierDues } from '@/lib/accounts'
import { today } from '@/lib/dates'
import { getDb } from '@/lib/db'
import { showMoney } from '@/lib/money'
import { pageUser } from '@/lib/session'
import { recordPaymentAction } from '../actions'

export default async function Accounts() {
  await pageUser('pharmacist')
  const [customers, suppliers] = await Promise.all([customerDues(getDb()), supplierDues(getDb())])
  const list = (rows: { party: { id: number; name: string; phone: string | null }; due: number }[], empty: string) => {
    const open = rows.filter((r) => r.due !== 0).sort((a, b) => b.due - a.due)
    return open.length === 0 ? <p className="muted">{empty}</p> : (
      <table>
        <thead><tr><th>Name</th><th>Phone</th><th className="num">Balance</th></tr></thead>
        <tbody>{open.map((r) => <tr key={r.party.id}><td>{r.party.name}</td><td>{r.party.phone}</td><td className="num">{showMoney(Math.abs(r.due))}{r.due < 0 && ' in advance'}</td></tr>)}</tbody>
        <tfoot><tr><td>Total</td><td /><td className="num">{showMoney(open.reduce((a, r) => a + r.due, 0))}</td></tr></tfoot>
      </table>
    )
  }
  return (
    <>
      <h1>Accounts</h1>
      <section className="card">
        <h2>Record a payment</h2>
        <ActionForm action={recordPaymentAction} button="Save payment">
          <label>For
            <select name="party" required defaultValue="">
              <option value="">Choose</option>
              <optgroup label="Received from customer">{customers.filter((c) => c.due > 0).map((c) => <option key={c.party.id} value={`customer:${c.party.id}`}>{c.party.name}, {c.party.phone}, owes {showMoney(c.due)}</option>)}</optgroup>
              <optgroup label="Paid to supplier">{suppliers.map((s) => <option key={s.party.id} value={`supplier:${s.party.id}`}>{s.party.name}, balance {showMoney(s.due)}</option>)}</optgroup>
            </select>
          </label>
          <label>Amount (₹)<input name="amount" inputMode="decimal" className="short" required /></label>
          <label>By<select name="method"><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card or bank</option></select></label>
          <label>Date<input name="paidOn" type="date" defaultValue={today()} max={today()} required /></label>
          <label>Note<input name="note" /></label>
        </ActionForm>
      </section>
      <section className="card"><h2>Customers who owe the shop</h2>{list(customers, 'No customer owes anything.')}</section>
      <section className="card"><h2>Suppliers to pay</h2>{list(suppliers, 'Nothing is owed to suppliers.')}</section>
      <section className="card"><h2>Add a supplier</h2><SupplierForm /></section>
    </>
  )
}
