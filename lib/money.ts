// Money is a whole number of paise.

/** "12.5" -> 1250. Returns null for anything that is not a plain amount. */
export function parseMoney(text: string): number | null {
  const m = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(text.trim())
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null
}

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })
export const showMoney = (paise: number) => rupees.format(paise / 100)
/** Plain number for spreadsheets, e.g. "1234.50". */
export const plainMoney = (paise: number) => (paise / 100).toFixed(2)
export const roundToRupee = (paise: number) => Math.round(paise / 100) * 100
