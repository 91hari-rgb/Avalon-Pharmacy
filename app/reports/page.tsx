import Link from 'next/link'
import { allowed } from '@/lib/auth'
import { getReport, REPORTS, type ReportName } from '@/lib/reports'
import { pageUser } from '@/lib/session'

export default async function Reports() {
  const user = await pageUser('pharmacist')
  const names = (Object.keys(REPORTS) as ReportName[]).filter((n) => allowed(user, getReport(n).role))
  return (
    <>
      <h1>Reports</h1>
      <div className="report-list">{names.map((n) => (
        <div className="card" key={n}><Link href={`/reports/${n}`}><strong>{getReport(n).title}</strong></Link><div className="muted">{getReport(n).about}</div></div>
      ))}</div>
    </>
  )
}
