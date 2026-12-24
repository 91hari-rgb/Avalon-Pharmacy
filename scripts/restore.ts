// Replaces everything in the database with a backup, keeping the current data beside it.
import { existsSync, openSync, readFileSync } from 'node:fs'
import { backup, inDatabase } from './docker-db'
import { restoreZip } from './restore-zip'

const [file, sure] = process.argv.slice(2)
if (!file || !existsSync(file) || sure !== 'replace-everything') {
  if (file && !existsSync(file)) console.log(`There is no file at ${file}`)
  console.log('Stop the app, then run: npm run restore -- "path to the backup .zip" replace-everything')
  process.exitCode = 1
} else if (file.toLowerCase().endsWith('.zip')) {
  try {
    const before = await restoreZip(readFileSync(file), process.env.DATABASE_URL!)
    console.log(`Restored ${file}.${before ? ` The data from before is kept in the database named ${before}.` : ''}`)
  } catch (e) {
    console.log(`RESTORE FAILED. The current data was not changed. ${(e as Error).message}`)
    process.exitCode = 1
  }
} else {
  const before = backup()
  // One transaction: if the restore fails, the current data stays as it was.
  const ok = before && inDatabase(['pg_restore', '-U', 'postgres', '-d', 'avalon', '--clean', '--if-exists', '--single-transaction'], { in: openSync(file, 'r') })
  console.log(ok ? `Restored ${file}. The data from before is in ${before}` : 'RESTORE FAILED. The current data was not changed.')
  process.exitCode = ok ? 0 : 1
}
