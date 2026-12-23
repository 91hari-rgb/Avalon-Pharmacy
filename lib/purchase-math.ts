// Pure purchase calculations, shared by the entry screen and the server.
import { taxOnTop } from './gst'

export function pricePurchaseLine(l: { packs: number; packRate: number; discountBps: number; taxBps: number }, interState: boolean) {
  const taxable = Math.round((l.packs * l.packRate * (10_000 - l.discountBps)) / 10_000)
  return { taxable, tax: taxOnTop(taxable, l.taxBps, interState) }
}

/** Packs needed to cover the coming days and stay at the reorder level, counting stock already on order. */
export function packsToOrder(m: {
  available: number; onOrder: number; sold: number; soldOverDays: number; coverDays: number; reorderLevel: number; unitsPerPack: number
}) {
  const have = m.available + m.onOrder
  const target = Math.max(Math.ceil((m.sold * m.coverDays) / m.soldOverDays), m.reorderLevel)
  // At the reorder level exactly, one pack is still due.
  const units = Math.max(target - have, m.reorderLevel > 0 && have <= m.reorderLevel ? 1 : 0)
  return Math.ceil(units / m.unitsPerPack)
}

/** The first two digits of a GSTIN are the state. Kerala is 32. */
export const isInterState = (supplierGstin: string | null, shopGstin: string | null) =>
  !!supplierGstin && supplierGstin.slice(0, 2) !== (shopGstin ?? '32').slice(0, 2)
