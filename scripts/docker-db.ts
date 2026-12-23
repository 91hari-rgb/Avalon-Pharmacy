import { spawnSync } from 'node:child_process'
import { closeSync, mkdirSync, openSync, renameSync, rmSync } from 'node:fs'

/** Runs a Postgres command inside the database container. */
export function inDatabase(command: string[], io: { in?: number; out?: number } = {}) {
  const r = spawnSync('docker', ['compose', 'exec', '-T', 'db', ...command], { stdio: [io.in ?? 'ignore', io.out ?? 'inherit', 'inherit'] })
  return r.status === 0
}

/** Writes backups/<date-time>.dump and returns its path, or null if it failed. */
export function backup() {
  mkdirSync('backups', { recursive: true })
  const file = `backups/${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}Z.dump`
  const out = openSync(`${file}.partial`, 'wx')
  const ok = inDatabase(['pg_dump', '-U', 'postgres', '-Fc', 'avalon'], { out })
  closeSync(out)
  if (!ok) {
    rmSync(`${file}.partial`)
    return null
  }
  renameSync(`${file}.partial`, file) // Only a finished backup gets the real name
  return file
}
