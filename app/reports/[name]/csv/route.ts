import { allowed } from '@/lib/auth'
import { getDb } from '@/lib/db'
import { readPeriod } from '@/lib/period'
import { getReport, isReport, toCsv } from '@/lib/reports'
import { currentUser } from '@/lib/session'
import { getShop } from '@/lib/stock'

export async function GET(request: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params
  if (!isReport(name)) return new Response('No such report', { status: 404 })
  const [user, shop] = await Promise.all([currentUser(), getShop(getDb())])
  if (!user || !shop || !allowed(user, getReport(name).role)) return new Response('Not allowed', { status: 403 })
  const query = new URL(request.url).searchParams
  const period = readPeriod((k) => query.get(k))
  const csv = toCsv(await getReport(name).run(getDb(), period, shop))
  return new Response(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${name}-${period.from}-to-${period.to}.csv"`,
      'cache-control': 'no-store',
    },
  })
}
