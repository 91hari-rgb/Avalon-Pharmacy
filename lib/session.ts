import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { cache } from 'react'
import { allowed, userForToken, type Role } from './auth'
import { getDb } from './db'
import { users } from './db/schema'
import { today } from './dates'
import { applyDueRates } from './gst-changes'
import { getShop } from './stock'

export const COOKIE = 'avalon_session'

export const currentUser = cache(async () => {
  const token = (await cookies()).get(COOKIE)?.value
  return token ? userForToken(getDb(), token) : null
})

/** Every page starts with this. Sends people to sign in, or to a page their role can use. */
export async function pageUser(role: Role = 'cashier') {
  const user = await currentUser()
  if (!user) redirect((await getDb().select({ id: users.id }).from(users).limit(1)).length ? '/login' : '/setup')
  if (!allowed(user, role)) redirect('/pos')
  await applyDueRates(getDb(), today())
  return user
}

/** For pages that need shop details. */
export async function pageShop() {
  const shop = await getShop(getDb())
  if (!shop) redirect('/setup')
  return shop
}
