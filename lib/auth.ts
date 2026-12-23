import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { and, eq, gt, lt, ne, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from './db'
import { sessions, users } from './db/schema'
import { pgCode, UserError } from './errors'

const scrypt = promisify(scryptCallback) as (password: string, salt: Buffer, length: number) => Promise<Buffer>
const SESSION_HOURS = 12
const MAX_FAILURES = 5
const LOCK_MINUTES = 15

export type Role = 'owner' | 'pharmacist' | 'cashier'
export type User = Pick<typeof users.$inferSelect, 'id' | 'name' | 'username' | 'role'>

/** Each role can do everything the ones below it can. */
const RANK: Record<Role, number> = { owner: 3, pharmacist: 2, cashier: 1 }
export const allowed = (user: { role: Role }, needed: Role) => RANK[user.role] >= RANK[needed]

async function hashPassword(password: string) {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${(await scrypt(password, salt, 64)).toString('hex')}`
}
async function passwordMatches(password: string, stored: string) {
  const [salt, hash] = stored.split(':').map((s) => Buffer.from(s, 'hex'))
  return timingSafeEqual(await scrypt(password, salt, 64), hash)
}
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

const password = z.string().min(8, 'Password must be at least 8 characters').max(200)
export const userInput = z.object({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,30}$/, 'Username must be 3 to 30 letters or numbers'),
  name: z.string().trim().min(1, 'Enter a name').max(100),
  role: z.enum(['owner', 'pharmacist', 'cashier']),
  password,
})

export async function addUser(db: Db, raw: z.input<typeof userInput>, firstOnly = false) {
  const { password, ...rest } = userInput.parse(raw)
  const passwordHash = await hashPassword(password)
  try {
    return await db.transaction(async (tx) => {
      if (firstOnly) {
        // Two people opening the setup page together must not both become owner.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('first-user', 0))`)
        if ((await tx.select().from(users).limit(1)).length) throw new UserError('Setup is already done. Please sign in.')
      }
      return (await tx.insert(users).values({ ...rest, passwordHash }).returning())[0]
    })
  } catch (e) {
    if (pgCode(e) === '23505') throw new UserError('That username is taken.')
    throw e
  }
}

export async function signIn(db: Db, username: string, given: string) {
  const wrong = new UserError('Wrong username or password.')
  const [user] = await db.select().from(users).where(eq(users.username, String(username).trim().toLowerCase()))
  if (!user || !user.active || String(given).length > 200) {
    await hashPassword('same work as a real check, so timing does not reveal usernames')
    throw wrong
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw new UserError(`Too many wrong passwords. Try again in ${LOCK_MINUTES} minutes.`)
  }
  if (!(await passwordMatches(String(given), user.passwordHash))) {
    await db.update(users).set({
      failedLogins: sql`case when ${users.failedLogins} + 1 >= ${MAX_FAILURES} then 0 else ${users.failedLogins} + 1 end`,
      lockedUntil: sql`case when ${users.failedLogins} + 1 >= ${MAX_FAILURES} then now() + make_interval(mins => ${LOCK_MINUTES}) end`,
    }).where(eq(users.id, user.id))
    throw wrong
  }
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 3_600_000)
  await db.update(users).set({ failedLogins: 0, lockedUntil: null }).where(eq(users.id, user.id))
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()))
  await db.insert(sessions).values({ tokenHash: hashToken(token), userId: user.id, expiresAt })
  return { token, expiresAt }
}

export async function userForToken(db: Db, token: string): Promise<User | null> {
  const [row] = await db.select({ id: users.id, name: users.name, username: users.username, role: users.role })
    .from(sessions).innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, new Date()), eq(users.active, true)))
  return row ?? null
}

export const signOut = (db: Db, token: string) => db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)))

/** Turning someone off, or changing a password, also signs that person out everywhere. */
export async function setActive(db: Db, me: User, userId: number, active: boolean) {
  if (userId === me.id) throw new UserError('You cannot turn off your own login.')
  await db.transaction(async (tx) => {
    await tx.update(users).set({ active }).where(and(eq(users.id, userId), ne(users.id, me.id)))
    if (!active) await tx.delete(sessions).where(eq(sessions.userId, userId))
  })
}

export async function setPassword(db: Db, userId: number, raw: string) {
  const passwordHash = await hashPassword(password.parse(raw))
  await db.transaction(async (tx) => {
    await tx.update(users).set({ passwordHash, failedLogins: 0, lockedUntil: null }).where(eq(users.id, userId))
    await tx.delete(sessions).where(eq(sessions.userId, userId))
  })
}

export const listUsers = (db: Db) => db
  .select({ id: users.id, name: users.name, username: users.username, role: users.role, active: users.active })
  .from(users).orderBy(users.name)
