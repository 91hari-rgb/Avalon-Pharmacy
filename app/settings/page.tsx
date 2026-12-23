import { ActionForm } from '@/components/action-form'
import { ShopForm } from '@/components/shop-form'
import { listUsers } from '@/lib/auth'
import { getDb } from '@/lib/db'
import { pageShop, pageUser } from '@/lib/session'
import { addUserAction, setActiveAction, setPasswordAction } from '../actions'
import { ImportForm } from './import-form'

export default async function Settings() {
  const me = await pageUser('owner')
  const shop = await pageShop()
  const users = await listUsers(getDb())
  return (
    <>
      <h1>Settings</h1>
      <section className="card"><h2>Shop details</h2><ShopForm shop={shop} /></section>
      <section className="card">
        <h2>Staff logins</h2>
        <table>
          <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>New password</th><th /></tr></thead>
          <tbody>{users.map((u) => (
            <tr key={u.id}>
              <td>{u.name}{!u.active && <span className="muted"> (turned off)</span>}</td><td>{u.username}</td><td>{u.role}</td>
              <td><ActionForm action={setPasswordAction} button="Change" plain><input type="hidden" name="id" value={u.id} /><input name="password" type="password" autoComplete="new-password" minLength={8} required aria-label={`New password for ${u.name}`} /></ActionForm></td>
              <td>{u.id !== me.id && (
                <ActionForm action={setActiveAction} button={u.active ? 'Turn off login' : 'Turn on login'} plain>
                  <input type="hidden" name="id" value={u.id} /><input type="hidden" name="active" value={u.active ? 'no' : 'yes'} />
                </ActionForm>
              )}</td>
            </tr>
          ))}</tbody>
        </table>
        <h2 style={{ marginTop: 18 }}>Add a login</h2>
        <ActionForm action={addUserAction} button="Add login">
          <label>Name<input name="name" required /></label>
          <label>Username<input name="username" autoComplete="off" required /></label>
          <label>Password<input name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
          <label>Role<select name="role" defaultValue="cashier"><option value="cashier">Cashier: bills only</option><option value="pharmacist">Pharmacist: also stock, purchases, returns</option><option value="owner">Owner: everything</option></select></label>
        </ActionForm>
      </section>
      <section className="card"><h2>Bring stock over from your old software</h2><ImportForm /></section>
    </>
  )
}
