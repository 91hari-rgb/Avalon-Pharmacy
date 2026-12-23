import { billPages, PAPERS, type BillText, type DotPaper } from '@/lib/bill-text'

/** Shown only when printing. Black Courier with no lines or shading, which prints cleanly and presses through carbon. */
export function DotBill({ bill, paper }: { bill: BillText; paper: DotPaper }) {
  const p = PAPERS[paper]
  const side = (p.width - (p.columns * p.points * 0.6) / 72) / 2
  return (
    <div className="dot-bill">
      <style>{`@page { size: ${p.width}in ${p.height}in; margin: 0; }`}</style>
      {billPages(bill, p.columns).map((lines, i) => (
        <pre key={i} style={{ height: `${p.height - 0.05}in`, padding: `24pt 0 0 ${side}in`, fontSize: `${p.points}pt` }}>{lines.join('\n')}</pre>
      ))}
    </div>
  )
}
