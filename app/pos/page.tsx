import { currency, today } from '@/lib/config'
import { Till } from './till'

export default function NewSale() {
  return <><h1>New sale</h1><Till today={today()} currency={currency()} /></>
}
