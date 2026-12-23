import { UserError } from './errors'

/** Why stock leaves the shop other than by a sale. */
export const STOCK_REASONS = [
  'Expired', 'Near expiry', 'Damaged or broken', 'Recalled by the company or drug control', 'Quality problem',
  'Wrong item delivered', 'More delivered than ordered', 'Not selling', 'Spoiled by heat or fridge failure',
  'Lost or stolen', 'Miscounted', 'Other',
]

/** Why a customer brings something back. `resell` is false when it must never go back on sale. */
export const CUSTOMER_REASONS = [
  { reason: 'Not needed any more', resell: true },
  { reason: 'Doctor changed the medicine', resell: true },
  { reason: 'Wrong medicine given', resell: true },
  { reason: 'Too many given', resell: true },
  { reason: 'Expired', resell: false },
  { reason: 'Damaged or leaking', resell: false },
  { reason: 'Side effects or allergy', resell: false },
  { reason: 'Quality complaint', resell: false },
  { reason: 'Recalled by the company or drug control', resell: false },
  { reason: 'Other', resell: true },
]

/** "Other" says nothing by itself, so it needs a note. */
export const needsNote = (reason: string, note: string) => reason === 'Other' && !note.trim()
export const withNote = (reason: string, note: string) => (note.trim() ? `${reason}: ${note.trim()}` : reason)

/** Reads the reason back out of "Expired: strip torn" and refuses ones not on the list. */
export function customerReason(text: string) {
  const [name, ...note] = text.split(':')
  const found = CUSTOMER_REASONS.find((r) => r.reason === name.trim())
  if (!found || needsNote(found.reason, note.join(':'))) throw new UserError('Choose a reason for the return.')
  return found
}

/** Note numbers contain slashes, which an address cannot. */
export const debitNotePath = (no: string) => `/returns/${no.replaceAll('/', '-')}`
