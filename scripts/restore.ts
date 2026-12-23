// Replaces everything in the database with a backup. Takes a backup of the current data first.
import { existsSync, openSync } from 'node:fs'
import { backup, inDatabase } from './docker-db'

const [file, sure] = process.argv.slice(2)
if (!file || !existsSync(file) || sure !== 'replace-everything') {
  console.log('Stop the app, then run: npm run restore -- backups/<file>.dump replace-everything')
  process.exitCode = 1
} else {
  const before = backup()
  // One transaction: if the restore fails, the current data stays as it was.
  const ok = before && inDatabase(['pg_restore', '-U', 'postgres', '-d', 'avalon', '--clean', '--if-exists', '--single-transaction'], { in: openSync(file, 'r') })
  console.log(ok ? `Restored ${file}. The data from before is in ${before}` : 'RESTORE FAILED. The current data was not changed.')
  process.exitCode = ok ? 0 : 1
}
