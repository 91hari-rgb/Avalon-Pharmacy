// Pure sale calculations. The till uses them to preview a bill and the server uses the
// same code to charge it, so the two cannot disagree.
import { UserError } from './errors'
import { parseRate, taxInside } from './gst'
import { parseMoney, roundToRupee } from './money'

export interface SellableBatch {
  id: number
  expiryDate: string // YYYY-MM-DD
  quantity: number
  unitsPerPack: number
  packPrice: number
  cost: number
  receivedQuantity: number
}

/** First expiry, first out: take from the soonest-expiring batch that is still in date. */
export function allocate<B extends SellableBatch>(batches: B[], wanted: number, today: string) {
  if (!Number.isInteger(wanted) || wanted <= 0) throw new UserError('Quantity must be a whole number above zero.')
  const usable = batches
    .filter((b) => b.quantity > 0 && b.expiryDate >= today)
    .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate) || a.id - b.id)

  const taken: { batch: B; quantity: number }[] = []
  let left = wanted
  for (const batch of usable) {
    if (left === 0) break
    const quantity = Math.min(batch.quantity, left)
    taken.push({ batch, quantity })
    left -= quantity
  }
  if (left > 0) throw new UserError(`Only ${wanted - left} in stock and in date, but ${wanted} requested.`)
  return taken
}

export const share = (total: number, part: number, whole: number) => Math.round((total * part) / whole)

/** What some units come to at MRP, before any discount. */
export const atMrp = (batch: { packMrp: number; unitsPerPack: number }, quantity: number) => share(batch.packMrp, quantity, batch.unitsPerPack)

/** "20" is rupees and "5%" is a share of the bill. Returns null for anything else. */
export function parseDiscount(text: string, subtotal: number) {
  if (!text.trim()) return 0
  if (!text.trim().endsWith('%')) return parseMoney(text)
  const bps = parseRate(text)
  return bps === null ? null : share(subtotal, bps, 10_000)
}

export function priceSale<B extends SellableBatch>(items: { batch: B; quantity: number; taxBps: number }[], discount: number) {
  const gross = items.map((i) => share(i.batch.packPrice, i.quantity, i.batch.unitsPerPack))
  const subtotal = gross.reduce((a, b) => a + b, 0)
  if (!Number.isInteger(discount) || discount < 0) throw new UserError('Discount cannot be negative.')
  if (discount > subtotal) throw new UserError('Discount is more than the bill.')

  // Spread the discount by running total, so the shares always add up to it exactly.
  let running = 0
  let given = 0
  const lines = items.map((item, i) => {
    running += gross[i]
    const upTo = subtotal === 0 ? 0 : share(discount, running, subtotal)
    const net = gross[i] - (upTo - given)
    given = upTo
    return {
      batch: item.batch,
      quantity: item.quantity,
      taxBps: item.taxBps,
      gross: gross[i],
      net,
      tax: taxInside(net, item.taxBps),
      cost: share(item.batch.cost, item.quantity, item.batch.receivedQuantity),
    }
  })
  const total = roundToRupee(subtotal - discount)
  return {
    lines, subtotal, discount, total,
    roundOff: total - (subtotal - discount),
    tax: lines.reduce((a, l) => a + l.tax, 0),
  }
}
