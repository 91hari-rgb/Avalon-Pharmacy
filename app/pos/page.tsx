import { today } from '@/lib/dates'
import { getDb } from '@/lib/db'
import { listHeldBills } from '@/lib/held'
import { pageShop, pageUser } from '@/lib/session'
import { Till } from './till'

const showTime = (d: Date) => d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

export default async function NewBill() {
  await pageUser()
  await pageShop()
  const held = await listHeldBills(getDb())
  return (
    <>
      <h1>New bill</h1>
      <Till today={today()} held={held.map((h) => ({ id: h.id, label: h.label, detail: `${h.items} item${h.items === 1 ? '' : 's'}, ${showTime(h.at)}, ${h.by}` }))} />
    </>
  )
}
