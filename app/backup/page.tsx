import { ActionForm } from '@/components/action-form'
import { getPlan, indiaTime, listRuns, succeeded } from '@/lib/backup-plan'
import { getDb } from '@/lib/db'
import { EXPORT_LIST } from '@/lib/export'
import { pageShop, pageUser } from '@/lib/session'
import { backupNowAction, saveBackupPlanAction } from '../actions'

const HOW = { auto: 'Automatic', manual: 'By hand', download: 'Downloaded' }
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const showSize = (n: number) => (n < 1_000_000 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1_000_000).toFixed(1)} MB`)

export default async function Backup() {
  await pageUser('owner')
  await pageShop()
  const db = getDb()
  const [plan, runs] = await Promise.all([getPlan(db), listRuns(db)])
  const folders = plan?.folders ?? []
  const drives = folders.map((f) => /^[a-z]:/i.exec(f)?.[0].toUpperCase())
  const oneDrive = folders.length > 1 && drives[0] && drives.every((d) => d === drives[0])
  return (
    <>
      <h1>Backup and export</h1>
      <p>These files have patient details in them. Keep them where only you can open them.</p>
      <section className="card">
        <h2>Export to Excel or CSV</h2>
        <p><a className="button" href="/backup/download?as=excel" download>Download everything for Excel</a></p>
        <p className="muted">One Excel file, with a sheet for each list. Or download one list as CSV:</p>
        <div className="row">{EXPORT_LIST.map((e) => <a key={e.key} className="button plain" href={`/backup/download?as=${e.key}`} download>{e.title}</a>)}</div>
      </section>
      <section className="card">
        <h2>Back up now</h2>
        <p className="muted">A backup is one ZIP file with every list as CSV, and a full copy the software can restore.</p>
        <div className="row">
          {folders.length > 0 && <ActionForm action={backupNowAction} button="Back up to my folders" keep />}
          <a className="button plain" href="/backup/download?as=backup" download>Download the backup</a>
        </div>
        {!folders.length && <p className="muted">To save straight into folders, choose them below.</p>}
      </section>
      <section className="card">
        <h2>Automatic backup <span className={plan?.enabled ? 'good' : 'warn'}>{plan?.enabled ? 'On' : 'Off'}</span></h2>
        <ActionForm action={saveBackupPlanAction} button="Save backup settings" keep className="stack">
          <label className="check"><input type="checkbox" name="enabled" defaultChecked={plan?.enabled ?? true} /> Back up automatically</label>
          <div className="row">
            <label>How often<select name="frequency" defaultValue={plan?.frequency ?? 'daily'}><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label>
            <label>Time<input name="time" type="time" required defaultValue={plan?.time ?? '20:00'} /></label>
            <label>Day, if weekly<select name="weekday" defaultValue={plan?.weekday ?? 6}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></label>
            <label>Day of month, if monthly<input name="monthDay" type="number" min="1" max="31" required defaultValue={plan?.monthDay ?? 1} /></label>
          </div>
          <label>Folder 1<input name="folder" required defaultValue={folders[0]} placeholder="D:\PharmacyBackups" /></label>
          <label>Folder 2<input name="folder" required defaultValue={folders[1]} placeholder="E:\PharmacyBackups" /></label>
          <label>Folder 3 (optional)<input name="folder" defaultValue={folders[2]} /></label>
          <p className="muted">Put them on different drives, such as this computer and a pen drive. Then one broken disk cannot take both. Every backup goes to every folder.</p>
        </ActionForm>
        {oneDrive && <p className="warn">All your folders are on drive {drives[0]} If it fails, every backup is lost with it. Move one to a pen drive or another disk.</p>}
        <p className="muted">Backups run while the app is open. If it was closed at the set time, the backup runs soon after you next start it.</p>
      </section>
      <section className="card">
        <h2>History</h2>
        {runs.length === 0 ? <p className="muted">Nothing yet.</p> : (
          <table>
            <thead><tr><th>Date and time</th><th>How</th><th>File</th><th className="num">Size</th><th>Saved in</th><th>By</th></tr></thead>
            <tbody>{runs.map(({ run: r, by }) => (
              <tr key={r.id}>
                <td>{indiaTime(r.createdAt)}</td><td>{HOW[r.trigger]}</td><td>{r.fileName}</td><td className="num">{r.size ? showSize(r.size) : ''}</td>
                <td className={succeeded(r) ? undefined : 'bad'}>{r.error ?? (r.trigger === 'download' ? 'The browser’s downloads' : r.results.map((f) => <div key={f.folder}>{f.folder}: {f.error ?? 'saved'}</div>))}</td><td>{by}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>
      <section className="card">
        <h2>Put a backup back</h2>
        <p>This replaces everything, so it is not done from here. Stop the app, then in its folder run <code>npm run restore -- &quot;path to the zip file&quot; replace-everything</code>. The data from before is kept beside it.</p>
      </section>
    </>
  )
}
