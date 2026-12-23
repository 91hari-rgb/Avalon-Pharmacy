/** Slabs in force since 22 September 2025, in basis points. */
export const GST_RATES = [0, 500, 1800, 4000] as const
export type GstRate = (typeof GST_RATES)[number]
export const isGstRate = (n: number): n is GstRate => (GST_RATES as readonly number[]).includes(n)
export const showRate = (bps: number) => `${bps / 100}%`

/** Tax inside a price that already includes it (MRP pricing). CGST and SGST are always equal. */
export function taxInside(amount: number, bps: number) {
  return 2 * Math.round((amount * bps) / (2 * (10_000 + bps)))
}

/** Tax added on top of a supplier's price. Within Kerala it is CGST + SGST, otherwise IGST. */
export function taxOnTop(taxable: number, bps: number, interState: boolean) {
  return interState ? Math.round((taxable * bps) / 10_000) : 2 * Math.round((taxable * bps) / 20_000)
}

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** Checks the layout and the final check character, which catches most typing mistakes. */
export function isGstin(text: string) {
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(text)) return false
  let sum = 0
  for (let i = 0; i < 14; i++) {
    const n = DIGITS.indexOf(text[i]) * (i % 2 ? 2 : 1)
    sum += Math.floor(n / 36) + (n % 36)
  }
  return DIGITS[(36 - (sum % 36)) % 36] === text[14]
}

export type GstScheme = 'regular' | 'composition' | 'unregistered'
