import { redirect } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import { ShopForm } from '@/components/shop-form'
import { getDb } from '@/lib/db'
import { users } from '@/lib/db/schema'
import { currentUser } from '@/lib/session'
import { getShop } from '@/lib/stock'
import { setupOwnerAction } from '../actions'

export default async function Setup() {
  const db = getDb()
  const user = await currentUser()
  if (!user) {
    if ((await db.select({ id: users.id }).from(users).limit(1)).length) redirect('/login')
    return (
      <div className="card">
        <h1>Set up your pharmacy</h1>
        <p>First, make the owner’s login. You can add staff later.</p>
        <ActionForm action={setupOwnerAction} button="Create owner login" className="stack" keep>
          <label>Your name<input name="name" autoComplete="name" required /></label>
          <label>Username<input name="username" autoComplete="username" required /></label>
          <label>Password, at least 8 characters<input name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
        </ActionForm>
      </div>
    )
  }
  if (user.role !== 'owner') redirect('/pos')
  if (await getShop(db)) redirect('/settings')
  return <div className="card"><h1>Shop details</h1><p>These are printed on every bill.</p><ShopForm shop={null} /></div>
}
