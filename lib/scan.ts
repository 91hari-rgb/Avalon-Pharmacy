/**
 * A scanner types into whichever box has the cursor. This tells a quantity from a scan that
 * landed in the quantity box, so a barcode is never billed as thousands of tablets.
 */
export function readScanQuantity(text: string, barcode: string, before: string): { kind: 'quantity' } | { kind: 'again' | 'other'; quantity: string } {
  const typed = text.trim()
  if (/^\d{1,5}$/.test(typed) && typed !== barcode) return { kind: 'quantity' }
  if (barcode && typed.endsWith(barcode)) {
    const ahead = typed.slice(0, -barcode.length) // What was in the box before the scan
    const had = /^\d{1,5}$/.test(ahead) ? ahead : before
    return { kind: 'again', quantity: String(Number(had) + 1) }
  }
  return { kind: 'other', quantity: before }
}
