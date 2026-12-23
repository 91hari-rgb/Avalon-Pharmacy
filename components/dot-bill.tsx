import { PAPERS, type DotPaper } from '@/lib/bill-text'
import type { Shop } from '@/lib/stock'

/** The shop as printed at the top of its papers. */
export const printedShop = (s: Shop) => ({
  name: s.name, address: [s.address, s.phone && `Ph. ${s.phone}`].filter(Boolean).join(', '),
  ids: [s.gstin && `GSTIN ${s.gstin}`, s.drugLicence && `D.L. No. ${s.drugLicence}`].filter(Boolean).join('  '),
})

/** Shown only when printing. Black Courier with no lines or shading, which prints cleanly and presses through carbon. */
export function DotBill({ pages, paper }: { pages: (columns: number) => string[][]; paper: DotPaper }) {
  const p = PAPERS[paper]
  const side = (p.width - (p.columns * p.points * 0.6) / 72) / 2
  return (
    <div className="dot-bill">
      <style>{`@page { size: ${p.width}in ${p.height}in; margin: 0; }`}</style>
      {pages(p.columns).map((lines, i) => (
        <pre key={i} style={{ height: `${p.height - 0.05}in`, padding: `24pt 0 0 ${side}in`, fontSize: `${p.points}pt` }}>{lines.join('\n')}</pre>
      ))}
    </div>
  )
}
