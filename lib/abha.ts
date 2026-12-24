/**
 * Tidies an ABHA number (14 digits, shown as 12-3456-7890-1234) or ABHA address (name@abdm).
 * Returns null if it is neither. This checks only the shape, not whether the ABHA exists.
 */
export function parseAbha(text: string) {
  const t = text.trim().toLowerCase()
  const digits = t.replace(/[\s-]/g, '')
  if (/^\d{14}$/.test(digits)) return digits.replace(/^(..)(....)(....)(....)$/, '$1-$2-$3-$4')
  return /^[a-z0-9][a-z0-9._]{2,49}@abdm$/.test(t) ? t : null
}
