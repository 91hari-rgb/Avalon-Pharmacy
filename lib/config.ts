export const pharmacyName = () => process.env.PHARMACY_NAME || 'Pharmacy'
export const currency = () => process.env.CURRENCY || 'USD'

/** Today's date at the pharmacy, as YYYY-MM-DD, whatever time zone the server runs in. */
export function today(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: process.env.PHARMACY_TIMEZONE || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now)
  const get = (type: string) => parts.find((p) => p.type === type)!.value
  return `${get('year')}-${get('month')}-${get('day')}`
}
export function addDays(day: string, days: number) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}
