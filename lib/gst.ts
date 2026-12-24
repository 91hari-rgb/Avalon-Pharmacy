/** Slabs in force since 22 September 2025, in basis points. A shop starts with these and can change them on the GST rates page. */
export const GST_RATES = [0, 500, 1800, 4000]
/** How a rate is divided on a sale within Kerala: "CGST 2.5% + SGST 2.5%". */
export const showSplit = (bps: number) => `CGST ${showRate(bps / 2)} + SGST ${showRate(bps / 2)}`
/** "12.5" or "12.5%" -> 1250. Returns null for anything that is not a rate up to 100%. */
export function parseRate(text: string) {
  const t = text.trim().replace(/\s*%$/, '')
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null
  const bps = Math.round(Number(t) * 100)
  return bps <= 10_000 ? bps : null
}
/** One half of a rate, as typed in a CGST or SGST box: "2.5" -> 500, the whole rate. Returns null if it is not a rate. */
export function parseHalfRate(text: string) {
  const t = text.trim().replace(/\s*%$/, '')
  if (!/^\d{1,2}(\.\d{1,3})?$/.test(t)) return null
  const thousandths = Math.round(Number(t) * 1000)
  // Half of the smallest step, 0.01%, is 0.005%.
  return thousandths % 5 === 0 && thousandths <= 50_000 ? thousandths / 5 : null
}
/** What to put in each box for a whole rate: 500 -> "2.5". */
export const showHalf = (bps: number) => String(bps / 200)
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
