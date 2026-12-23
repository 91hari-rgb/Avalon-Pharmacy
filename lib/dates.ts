// Dates are plain YYYY-MM-DD text, always as seen on a calendar in India.

export function today(now = new Date()) {
  // India is UTC+5:30 all year, with no daylight saving.
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10)
}

export function addDays(day: string, days: number) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

export const isDay = (text: string) => {
  const t = Date.parse(`${text}T00:00:00Z`)
  return /^\d{4}-\d\d-\d\d$/.test(text) && !Number.isNaN(t) && new Date(t).toISOString().startsWith(text)
}

/** "06/27" or "6/2027" as printed on a strip -> "2027-06-30", the last day of that month. */
export function parseExpiry(text: string): string | null {
  const m = /^(\d{1,2})\s*[/-]\s*(\d{2}|\d{4})$/.exec(text.trim())
  if (!m) return null
  const month = Number(m[1])
  if (month < 1 || month > 12) return null
  const year = m[2].length === 2 ? 2000 + Number(m[2]) : Number(m[2])
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
}

export const showDay = (day: string) => day.split('-').reverse().join('/')
export const showExpiry = (day: string) => `${day.slice(5, 7)}/${day.slice(0, 4)}`

/** The Indian financial year starts on 1 April: 2027-03-31 -> "26-27". */
export function financialYear(day: string) {
  const start = Number(day.slice(0, 4)) - (day.slice(5, 7) < '04' ? 1 : 0)
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`
}
