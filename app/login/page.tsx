import { redirect } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import { getDb } from '@/lib/db'
import { users } from '@/lib/db/schema'
import { currentUser } from '@/lib/session'
import { signInAction } from '../actions'

export default async function Login() {
  if (await currentUser()) redirect('/')
  if (!(await getDb().select({ id: users.id }).from(users).limit(1)).length) redirect('/setup')
  return (
    <div className="card">
      <h1>Sign in</h1>
      <ActionForm action={signInAction} button="Sign in" className="stack" keep>
        <label>Username<input name="username" autoComplete="username" autoFocus required /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
      </ActionForm>
    </div>
  )
}
