// Loads a backup ZIP. It is built up in a new database and swapped in only once it is complete.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { strFromU8, unzipSync } from 'fflate'
import { Client } from 'pg'
import { sha256, type About } from '../lib/backup'
import { connect } from '../lib/db'

/** Returns the name the old database now has, or null if there was none. */
export async function restoreZip(zip: Uint8Array, url: string, migrations = 'drizzle') {
  let files: Record<string, Uint8Array>
  let about: About
  try {
    files = unzipSync(zip, { filter: (f) => f.name.startsWith('full-copy/') })
    about = JSON.parse(strFromU8(files['full-copy/about.json']))
  } catch { throw new Error('That is not a backup from this software, or the file is damaged.') }
  if (about.app !== 'avalon-pharmacy' || about.format !== 1) throw new Error('That is not a backup this version can read.')
  for (const t of about.tables) {
    const data = files[`full-copy/${t.name}.jsonl`]
    if (!/^[a-z_]+$/.test(t.name) || !data || sha256(data) !== t.sha256) throw new Error(`The backup file is damaged (${t.name}). Use another copy.`)
  }
  const journal = JSON.parse(readFileSync(path.join(migrations, 'meta/_journal.json'), 'utf8')) as { entries: { when: number }[] }
  const upTo = journal.entries.findIndex((e) => String(e.when) === about.version)
  if (upTo < 0) throw new Error('That backup is from a newer version of the software. Install the newest version first.')

  const target = new URL(url)
  const name = decodeURIComponent(target.pathname.slice(1))
  const fresh = `${name}_restoring`
  const before = `${name}_before_${new Date().toISOString().slice(0, 19).replace(/\D/g, '')}`
  const at = (db: string) => { const u = new URL(url); u.pathname = `/${db}`; return u.href }
  const admin = new Client({ connectionString: at('postgres') })
  await admin.connect()
  const old = mkdtempSync(path.join(tmpdir(), 'avalon-'))
  try {
    await admin.query(`drop database if exists "${fresh}"`)
    await admin.query(`create database "${fresh}"`)
    const { db, pool } = connect(at(fresh))
    try {
      // First the tables as they were when the backup was made, then its rows, then any later changes.
      cpSync(migrations, old, { recursive: true })
      writeFileSync(path.join(old, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: journal.entries.slice(0, upTo + 1) }))
      await migrate(db, { migrationsFolder: old })
      const c = await pool.connect()
      try {
        await c.query('begin')
        for (const t of about.tables) {
          const lines = t.rows ? strFromU8(files[`full-copy/${t.name}.jsonl`]).split('\n') : []
          for (let i = 0; i < lines.length; i += 2000) {
            await c.query(`insert into "${t.name}" overriding system value select * from json_populate_recordset(null::"${t.name}", $1::json)`, [`[${lines.slice(i, i + 2000).join(',')}]`])
          }
          const { rows: [{ n }] } = await c.query(`select count(*)::int as n from "${t.name}"`)
          if (n !== t.rows) throw new Error(`${t.name}: expected ${t.rows} rows but got ${n}.`)
        }
        // New rows must be numbered after the restored ones.
        const { rows } = await c.query(`select table_name as t from information_schema.columns where table_schema = 'public' and column_name = 'id' and is_identity = 'YES'`)
        for (const { t } of rows) await c.query(`select setval(pg_get_serial_sequence('"${t}"', 'id'), (select max(id) from "${t}")) where exists (select 1 from "${t}")`)
        await c.query('commit')
      } finally { c.release() }
      await migrate(db, { migrationsFolder: migrations })
    } finally { await pool.end() }

    const had = (await admin.query('select 1 from pg_database where datname = $1', [name])).rowCount
    try {
      if (had) await admin.query(`alter database "${name}" rename to "${before}"`)
    } catch (e) {
      throw (e as { code?: string }).code === '55006' ? new Error('The app is still running. Stop it, then try again.') : e
    }
    try { await admin.query(`alter database "${fresh}" rename to "${name}"`) } catch (e) {
      if (had) await admin.query(`alter database "${before}" rename to "${name}"`)
      throw e
    }
    return had ? before : null
  } finally {
    await admin.query(`drop database if exists "${fresh}"`).catch(() => {})
    await admin.end()
    rmSync(old, { recursive: true, force: true })
  }
}
