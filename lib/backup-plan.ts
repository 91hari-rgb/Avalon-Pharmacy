// When automatic backups are due, and where they go. The files are written in backup.ts.
import { desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from './db'
import { backupPlan, backupRuns, users } from './db/schema'

export type Plan = typeof backupPlan.$inferSelect
export type Run = typeof backupRuns.$inferSelect

// Windows puts quotes round a path copied with "Copy as path".
const folder = z.string().trim().max(400).transform((v) => v.replace(/^"(.*)"$/, '$1').trim())
export const planInput = z.object({
  enabled: z.boolean(),
  frequency: z.enum(['daily', 'weekly', 'monthly']),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter the time as 20:00'),
  weekday: z.number().int().min(0).max(6),
  monthDay: z.number().int('Use a whole number').min(1, 'Day of month must be 1 to 31').max(31, 'Day of month must be 1 to 31'),
  folders: z.array(folder).max(5).transform((all) => all.filter(Boolean))
    .refine((all) => all.length >= 2, 'Enter at least two folders')
    .refine((all) => new Set(all.map((f) => f.replace(/[\\/]+$/, '').toLowerCase())).size === all.length, 'The folders must be different'),
})

export const getPlan = async (db: Db): Promise<Plan | null> => (await db.select().from(backupPlan))[0] ?? null
export async function savePlan(db: Db, raw: z.input<typeof planInput>) {
  const input = { ...planInput.parse(raw), savedAt: new Date() }
  await db.insert(backupPlan).values({ id: 1, ...input }).onConflictDoUpdate({ target: backupPlan.id, set: input })
}
export const listRuns = (db: Db, limit = 30) => db.select({ run: backupRuns, by: users.name }).from(backupRuns)
  .leftJoin(users, eq(backupRuns.createdBy, users.id)).orderBy(desc(backupRuns.id)).limit(limit)

const INDIA = 330 * 60_000
const DAY = 86_400_000
export const indiaTime = (at: Date) => new Date(at.getTime() + INDIA).toISOString().slice(0, 16).replace(/^(\d+)-(\d+)-(\d+)T/, '$3/$2/$1 ')

type When = Pick<Plan, 'frequency' | 'time' | 'weekday' | 'monthDay'>
/** The latest moment at or before `now` when a backup should have run. */
export function lastDue(p: When, now: Date) {
  const local = now.getTime() + INDIA
  const [h, m] = p.time.split(':').map(Number)
  for (let day = Math.floor(local / DAY) * DAY; ; day -= DAY) {
    const at = day + (h * 60 + m) * 60_000
    if (at > local) continue
    const d = new Date(day)
    // In a short month, "31" means the last day.
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
    if (p.frequency === 'daily' || (p.frequency === 'weekly' ? d.getUTCDay() === p.weekday : d.getUTCDate() === Math.min(p.monthDay, last))) return new Date(at - INDIA)
  }
}

export const succeeded = (r: Pick<Run, 'results' | 'error'>) => !r.error && r.results.every((f) => !f.error)

const RETRY = 30 * 60_000
/** True when an automatic backup should start now. One missed while the computer was off runs when the app next starts. */
export function isDue(plan: Plan | null, runs: Run[], now: Date) {
  if (!plan?.enabled) return false
  const due = lastDue(plan, now)
  if (due <= plan.savedAt) return false
  const tries = runs.filter((r) => r.trigger === 'auto' && r.createdAt >= due)
  if (tries.some(succeeded) || tries.length >= 5) return false
  return tries.every((r) => now.getTime() - r.createdAt.getTime() >= RETRY)
}

/** What to tell the owner on the Today page, or an empty string when all is well. */
export function backupWarning(plan: Plan | null, runs: Run[], now: Date) {
  const kept = runs.filter((r) => r.fileName.endsWith('.zip') || r.error)
  if (kept[0] && !succeeded(kept[0])) return 'The last backup did not finish.'
  const good = kept.find(succeeded)
  if (!good) return 'No backup has been made yet.'
  const days = Math.floor((now.getTime() - good.createdAt.getTime()) / DAY)
  const allowed = !plan?.enabled || plan.frequency === 'daily' ? 2 : plan.frequency === 'weekly' ? 8 : 32
  return days >= allowed ? `The last backup was ${days} days ago.` : ''
}
