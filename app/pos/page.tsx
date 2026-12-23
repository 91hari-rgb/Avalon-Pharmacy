import { today } from '@/lib/dates'
import { pageShop, pageUser } from '@/lib/session'
import { Till } from './till'

export default async function NewBill() {
  await pageUser()
  await pageShop()
  return <><h1>New bill</h1><Till today={today()} /></>
}
