import { ActionForm } from '@/components/action-form'
import { GstBoxes } from '@/components/gst-boxes'
import { showDay, today } from '@/lib/dates'
import { getDb } from '@/lib/db'
import { showRate, showSplit } from '@/lib/gst'
import { listRateChanges, medicinesAtRate } from '@/lib/gst-changes'
import { pageShop, pageUser } from '@/lib/session'
import { addRateAction, cancelRateChangeAction, removeRateAction, undoRateChangeAction } from '../actions'
import { ChangeForm } from './form'

export default async function GstRates({ searchParams }: { searchParams: Promise<{ from?: string; hsn?: string; name?: string }> }) {
  await pageUser('pharmacist')
  const shop = await pageShop()
  const params = await searchParams
  const db = getDb()
  const now = today()
  const from = params.from && /^\d{1,5}$/.test(params.from) ? Number(params.from) : null
  const hsn = String(params.hsn ?? '').replace(/\D/g, '').slice(0, 8)
  const name = String(params.name ?? '').trim().slice(0, 100)
  const [found, changes] = await Promise.all([from === null ? null : medicinesAtRate(db, { fromBps: from, hsn: hsn || null, name: name || null }), listRateChanges(db)])
  return (
    <>
      <h1>GST rates</h1>
      <p>Use this when the government changes GST. Bills, purchases and returns already saved keep their old rate. Check the new rate and its start date with your accountant first.</p>
      <section className="card">
        <h2>1. Find the medicines</h2>
        <form className="row">
          <label>GST now<select name="from" defaultValue={from ?? ''} required><option value="">Choose</option>{shop.gstRates.map((r) => <option key={r} value={r}>{showRate(r)}{r > 0 && ` (${showSplit(r)})`}</option>)}</select></label>
          <label>HSN starts with (optional)<input name="hsn" className="short" inputMode="numeric" defaultValue={hsn} /></label>
          <label>Name or maker (optional)<input name="name" defaultValue={name} /></label>
          <button>Find</button>
        </form>
        <p className="muted">For one medicine, you can also open it on the Medicines page.</p>
      </section>
      {found && from !== null && (
        <ChangeForm key={`${from}|${hsn}|${name}`} from={from} hsn={hsn} name={name} medicines={found} rates={shop.gstRates} today={now} charges={shop.gstScheme === 'regular'} />
      )}
      <section className="card">
        <h2>Changes</h2>
        {changes.length === 0 ? <p className="muted">No changes yet.</p> : (
          <table>
            <thead><tr><th>Starts</th><th>Change</th><th>Medicines</th><th>Selling prices</th><th>Note</th><th>By</th><th>Status</th><th /></tr></thead>
            <tbody>{changes.map(({ change: c, by }) => (
              <tr key={c.id}>
                <td>{showDay(c.startsOn)}</td><td>{showRate(c.fromBps)} to {showRate(c.toBps)}</td>
                <td>{[c.done && `${c.done.medicines.length}`, c.hsn && `HSN ${c.hsn}`, c.name && `“${c.name}”`, !c.hsn && !c.name && (c.except.length ? 'picked' : 'all at that rate'), !c.done && c.except.length > 0 && `except ${c.except.length}`].filter(Boolean).join(', ')}</td>
                <td>{!c.adjustPrices ? 'Kept' : c.done ? `${c.done.prices.length} batches changed` : 'Will change'}</td><td>{c.note}</td><td>{by}</td>
                <td>{c.undoneAt ? 'Undone' : c.appliedAt ? 'Done' : 'Planned'}</td>
                <td>{!c.undoneAt && (
                  <ActionForm action={c.appliedAt ? undoRateChangeAction : cancelRateChangeAction} button={c.appliedAt ? 'Undo' : 'Cancel'} plain keep
                    confirm={c.appliedAt ? 'Put the old rate and prices back? Bills already made will not change.' : 'Cancel this planned change?'}>
                    <input type="hidden" name="id" value={c.id} />
                  </ActionForm>
                )}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>
      <section className="card">
        <h2>Rates to choose from</h2>
        <p className="muted">These appear when adding medicines and entering purchases. A new rate used in a change above is added by itself. Each rate is half CGST and half SGST within Kerala. A supplier in another state charges it all as IGST.</p>
        <div className="row">{shop.gstRates.map((r) => (
          <ActionForm key={r} action={removeRateAction} button={`Remove ${showRate(r)}`} plain keep><input type="hidden" name="bps" value={r} /></ActionForm>
        ))}</div>
        <ActionForm action={addRateAction} button="Add rate"><GstBoxes name="taxBps" value={null} rates={[]} any /></ActionForm>
      </section>
    </>
  )
}
