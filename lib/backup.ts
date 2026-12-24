// Makes backup files. Each ZIP holds CSV files to read, and a complete copy that `npm run restore` can load.
import { createHash } from 'node:crypto'
import { mkdir, open, readFile, realpath, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { sql } from 'drizzle-orm'
import { strToU8 } from 'fflate'
import { isDue, getPlan, listRuns, type Run } from './backup-plan'
import type { Db } from './db'
import { backupRuns } from './db/schema'
import { UserError } from './errors'
import { atOnce, exportAll } from './export'
import { csvRows } from './reports'
import { zipFiles } from './workbook'

/** Every table but sessions, with each one after those it refers to. */
export const TABLES = [
  'users', 'shop', 'counters', 'medicines', 'suppliers', 'customers', 'purchases', 'purchase_orders', 'purchase_order_items', 'batches', 'sales', 'gst_changes', 'held_bills',
  'sale_items', 'sale_returns', 'sale_return_items', 'purchase_returns', 'purchase_return_items', 'payments', 'store_moves', 'stock_movements', 'backup_plan', 'backup_runs',
]
export interface About { app: 'avalon-pharmacy'; format: 1; madeAt: string; version: string; tables: { name: string; rows: number; sha256: string }[] }
export const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

/** pharmacy_24_12_2026_20_00.zip, in India's time. */
export const backupName = (now: Date, end = 'zip') => {
  const [y, mo, d, h, mi] = new Date(now.getTime() + 330 * 60_000).toISOString().split(/[-T:]/)
  return `pharmacy_${d}_${mo}_${y}_${h}_${mi}.${end}`
}

export async function makeBackup(db: Db, now = new Date()) {
  const files: Record<string, Uint8Array> = {}
  await atOnce(db, async (tx) => {
    const { rows: [{ version }] } = await tx.execute<{ version: string }>(sql`select max(created_at)::text as version from drizzle.__drizzle_migrations`)
    const about: About = { app: 'avalon-pharmacy', format: 1, madeAt: now.toISOString(), version, tables: [] }
    for (const name of TABLES) {
      // Kept as Postgres wrote it, one row to a line, so nothing is rounded or changed on the way.
      const { rows } = await tx.execute<{ j: string }>(sql`select row_to_json(t)::text as j from ${sql.identifier(name)} t`)
      const data = strToU8(rows.map((r) => r.j).join('\n'))
      files[`full-copy/${name}.jsonl`] = data
      about.tables.push({ name, rows: rows.length, sha256: sha256(data) })
    }
    files['full-copy/about.json'] = strToU8(JSON.stringify(about, null, 2))
    for (const { key, table } of await exportAll(tx)) files[`csv/${key}.csv`] = strToU8(csvRows(table))
  })
  files['READ ME.txt'] = strToU8([
    `Avalon Pharmacy backup, ${backupName(now).replace(/\D+/g, ' ').trim()} (day month year hour minute).`, '',
    'csv: your records. Open them in Excel.', 'full-copy: everything, for putting back into the software. Do not change these files.', '',
    'To restore, stop the app and run this in its folder:', '  npm run restore -- "path to this zip file" replace-everything', '',
    'This file has patient details and staff logins (passwords are scrambled). Keep it safe.', '',
  ].join('\r\n'))
  return zipFiles(files)
}

const why = (e: unknown) => {
  const code = (e as NodeJS.ErrnoException)?.code ?? ''
  return ({
    ENOENT: 'The drive or folder was not found. Is it plugged in?', ENOTDIR: 'That is a file, not a folder.', EEXIST: 'That is a file, not a folder.', EACCES: 'Windows does not allow saving there.', EPERM: 'Windows does not allow saving there.',
    EROFS: 'That drive cannot be written to.', ENOSPC: 'That drive is full.', SLOW: 'The drive took too long to answer.', CHECK: 'The saved file did not match. The drive may be failing.',
  } as Record<string, string>)[code] ?? `Could not save there${code && ` (${code})`}.`
}

/** Step by step, because Node's own way of making several folders at once can hang when the drive is missing. */
async function makeFolder(folder: string) {
  try { await stat(folder) } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    if (path.dirname(folder) === folder) throw e // The drive itself is missing
    await makeFolder(path.dirname(folder))
    await mkdir(folder).catch((x) => { if (x.code !== 'EEXIST') throw x })
  }
}

/** A drive that has stopped answering must not hold up the other folder, or tomorrow's backup. */
function put(folder: string, name: string, data: Uint8Array) {
  let timer: NodeJS.Timeout
  const late = new Promise<never>((_, fail) => { timer = setTimeout(() => fail(Object.assign(new Error(), { code: 'SLOW' })), 5 * 60_000) })
  return Promise.race([write(folder, name, data), late]).finally(() => clearTimeout(timer))
}

/** Writes under a temporary name, reads it back, and only then gives it the real name. */
async function write(folder: string, name: string, data: Uint8Array) {
  if (!path.isAbsolute(folder)) throw Object.assign(new Error(), { code: 'ENOENT' })
  await makeFolder(path.resolve(folder))
  const part = path.join(folder, `${name}.partial`)
  try {
    const f = await open(part, 'w')
    try { await f.writeFile(data); await f.sync() } finally { await f.close() }
    if (sha256(await readFile(part)) !== sha256(data)) throw Object.assign(new Error(), { code: 'CHECK' })
    await rename(part, path.join(folder, name))
  } catch (e) {
    await rm(part, { force: true }).catch(() => {})
    throw e
  }
}

/** Checks that each folder can be saved to, and that no two are the same place under different names. */
export async function checkFolders(folders: string[]) {
  const real = new Set<string>()
  for (const f of folders) {
    if (!path.isAbsolute(f)) throw new UserError(`“${f}” must be a full path, such as D:\\PharmacyBackups.`)
    try {
      await put(f, 'avalon-test.txt', strToU8('test'))
      await rm(path.join(f, 'avalon-test.txt'), { force: true })
      real.add((await realpath(f)).toLowerCase())
    } catch (e) {
      throw new UserError(`“${f}” cannot be used. ${why(e)}`)
    }
  }
  if (real.size < folders.length) throw new UserError('Two of those are the same folder. Choose different ones.')
}

export async function runBackup(db: Db, trigger: 'auto' | 'manual', userId: number | null, now = new Date()): Promise<Run> {
  const folders = (await getPlan(db))?.folders ?? []
  if (!folders.length) throw new UserError('Save two backup folders first.')
  const fileName = backupName(now)
  let size = 0
  let error: string | null = null
  let results: Run['results'] = []
  try {
    const data = await makeBackup(db, now)
    size = data.length
    results = await Promise.all(folders.map((folder) => put(folder, fileName, data).then(() => ({ folder, error: null }), (e) => ({ folder, error: why(e) }))))
  } catch (e) {
    console.error('Backup failed', e)
    error = 'The backup file could not be made.'
  }
  const [run] = await db.insert(backupRuns).values({ trigger, fileName, size, results, error, createdBy: userId, createdAt: now }).returning()
  return run
}

/** Called every 30 seconds while the app is open. */
export async function autoBackup(db: Db, now = new Date()) {
  const plan = await getPlan(db)
  if (!plan?.enabled || !isDue(plan, (await listRuns(db, 200)).map((r) => r.run), now)) return null
  return runBackup(db, 'auto', null, now)
}

const held = globalThis as unknown as { avalonBackups?: NodeJS.Timeout }
export function startAutoBackup(db: () => Db) {
  let busy = false
  clearInterval(held.avalonBackups)
  held.avalonBackups = setInterval(async () => {
    if (busy) return
    busy = true
    try { await autoBackup(db()) } catch (e) { console.error('Automatic backup could not start', e) } finally { busy = false }
  }, 30_000)
}
