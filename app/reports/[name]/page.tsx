import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ReportTable } from '@/components/report-table'
import { showDay } from '@/lib/dates'
import { getDb } from '@/lib/db'
import { readPeriod } from '@/lib/period'
import { getReport, isReport } from '@/lib/reports'
import { pageShop, pageUser } from '@/lib/session'
import { PrintButton } from '@/components/print-button'

export default async function ReportPage({ params, searchParams }: { params: Promise<{ name: string }>; searchParams: Promise<Record<string, string>> }) {
  const { name } = await params
  if (!isReport(name)) notFound()
  const report = getReport(name)
  await pageUser(report.role)
  const shop = await pageShop()
  const query = await searchParams
  const period = readPeriod((k) => query[k])
  const tables = await report.run(getDb(), period, shop)
  return (
    <>
      <p className="no-print"><Link href="/reports">All reports</Link></p>
      <h1>{report.title}</h1>
      <p>{shop.name}. {report.dated ? `${showDay(period.from)} to ${showDay(period.to)}` : `As on ${showDay(period.today)}`}. <span className="muted">{report.about}</span></p>
      <div className="card row no-print">
        {report.dated && (
          <form className="row">
            <label>From<input type="date" name="from" defaultValue={period.from} /></label>
            <label>To<input type="date" name="to" defaultValue={period.to} /></label>
            <button>Show</button>
          </form>
        )}
        <a className="button plain" href={`/reports/${name}/csv?from=${period.from}&to=${period.to}`}>Download for Excel</a>
        <PrintButton />
      </div>
      {tables.map((t) => <ReportTable key={t.title} table={t} />)}
    </>
  )
}
