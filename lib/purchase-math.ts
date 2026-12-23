// Pure purchase calculations, shared by the entry screen and the server.
import { taxOnTop } from './gst'

export function pricePurchaseLine(l: { packs: number; packRate: number; discountBps: number; taxBps: number }, interState: boolean) {
  const taxable = Math.round((l.packs * l.packRate * (10_000 - l.discountBps)) / 10_000)
  return { taxable, tax: taxOnTop(taxable, l.taxBps, interState) }
}

/** The first two digits of a GSTIN are the state. Kerala is 32. */
export const isInterState = (supplierGstin: string | null, shopGstin: string | null) =>
  !!supplierGstin && supplierGstin.slice(0, 2) !== (shopGstin ?? '32').slice(0, 2)
