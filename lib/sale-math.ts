// Pure sale calculations. The till uses them to preview a bill and the server uses the
// same code to charge it, so the two cannot disagree.

/** An error whose message is safe and useful to show at the counter. */
export class UserError extends Error {}

export interface SellableBatch {
  id: number
  expiryDate: string // YYYY-MM-DD
  quantity: number
  unitsPerPack: number
  packCost: number
  packPrice: number
}

export interface PricedLine<B extends SellableBatch = SellableBatch> {
  batch: B
  quantity: number
  gross: number
  discount: number
  tax: number
  cost: number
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

export function priceSale<B extends SellableBatch>(
  items: { batch: B; quantity: number; taxBps: number }[],
  discount: number,
) {
  const part = (perPack: number, quantity: number, unitsPerPack: number) =>
    Math.round((perPack * quantity) / unitsPerPack)

  const gross = items.map((i) => part(i.batch.packPrice, i.quantity, i.batch.unitsPerPack))
  const subtotal = gross.reduce((a, b) => a + b, 0)
  if (!Number.isInteger(discount) || discount < 0) throw new UserError('Discount cannot be negative.')
  if (discount > subtotal) throw new UserError('Discount is more than the bill.')

  // Spread the discount by running total, so the shares always add up to it exactly.
  let running = 0
  let given = 0
  const lines: PricedLine<B>[] = items.map((item, i) => {
    running += gross[i]
    const upTo = subtotal === 0 ? 0 : Math.round((discount * running) / subtotal)
    const share = upTo - given
    given = upTo
    return {
      batch: item.batch,
      quantity: item.quantity,
      gross: gross[i],
      discount: share,
      tax: Math.round(((gross[i] - share) * item.taxBps) / (10_000 + item.taxBps)),
      cost: part(item.batch.packCost, item.quantity, item.batch.unitsPerPack),
    }
  })
  return { lines, subtotal, discount, tax: lines.reduce((a, l) => a + l.tax, 0), total: subtotal - discount }
}
