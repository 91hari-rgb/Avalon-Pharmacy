import { isDay, today } from './dates'

/** Reads ?from and ?to, falling back to this month so far. */
export function readPeriod(get: (name: string) => string | null | undefined) {
  const now = today()
  const [from, to] = [get('from') ?? '', get('to') ?? '']
  return { from: isDay(from) ? from : `${now.slice(0, 8)}01`, to: isDay(to) ? to : now, today: now }
}
