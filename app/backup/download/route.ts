import { allowed } from '@/lib/auth'
import { backupName, makeBackup } from '@/lib/backup'
import { getDb } from '@/lib/db'
import { backupRuns } from '@/lib/db/schema'
import { atOnce, exportAll, exportTable, isExport } from '@/lib/export'
import { csvRows } from '@/lib/reports'
import { currentUser } from '@/lib/session'
import { toXlsx } from '@/lib/workbook'

/** ?as=backup, ?as=excel, or ?as=<one table> for a CSV. */
export async function GET(request: Request) {
  const user = await currentUser()
  if (!user || !allowed(user, 'owner')) return new Response('Not allowed', { status: 403 })
  const as = new URL(request.url).searchParams.get('as') ?? ''
  const db = getDb()
  const now = new Date()
  let name: string
  let data: Uint8Array | string
  if (as === 'backup') [name, data] = [backupName(now), await makeBackup(db, now)]
  else if (as === 'excel') [name, data] = [backupName(now, 'xlsx'), await toXlsx((await atOnce(db, exportAll)).map((e) => e.table))]
  else if (isExport(as)) [name, data] = [backupName(now, 'csv').replace('pharmacy', as), csvRows(await exportTable(db, as))]
  else return new Response('No such export', { status: 404 })
  const body = typeof data === 'string' ? new TextEncoder().encode(data) : data
  // Patient details have left the software, so keep a record of who took them.
  await db.insert(backupRuns).values({ trigger: 'download', fileName: name, size: body.length, results: [], createdBy: user.id })
  return new Response(body as BodyInit, {
    headers: {
      'content-type': as === 'backup' ? 'application/zip' : as === 'excel' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store',
    },
  })
}
