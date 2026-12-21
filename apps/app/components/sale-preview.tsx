// What a sale or an invoice will post, before it is posted: the package's plan as the person reads
// it. Shared by the Yeni satış panel and the post panel on Faturalar. Nothing is computed here:
// the lines, the accounts to open and the problems are @tallyroll/flows' own plan.

import Link from 'next/link'
import type { AccountToOpen, ChartAccount, PostEntryInput } from '@tallyroll/flows'
import { foreign, kurus, rate } from '@/lib/format'

export interface ShownProblem {
  text: string
  blocking: boolean
  /** Where the person fixes it (a product's books), when there is such a place. */
  href?: string
}

export function ProblemList({ items }: { items: ShownProblem[] }) {
  if (!items.length) return null
  return (
    <ul className="gb-sale-problems">
      {items.map((p, i) => (
        <li key={i} className={p.blocking ? 'crit' : 'warn'}>
          {p.text}
          {p.href && (
            <>
              {' '}
              <Link href={p.href}>Düzelt</Link>
            </>
          )}
        </li>
      ))}
    </ul>
  )
}

/** The entry's lines: account, name, debit, credit in the functional currency; a foreign line shows its amount and rate. */
export function EntryPreview({
  entry,
  open,
  chart,
  functional,
  partial = false,
}: {
  entry: PostEntryInput
  open: AccountToOpen[]
  chart: ChartAccount[]
  functional: string
  /** The plan has a blocking problem: its entry is incomplete and is shown as such. */
  partial?: boolean
}) {
  if (!entry.lines.length) return <p className="cell-sub">Fiş satırları, eksikler tamamlanınca burada görünür.</p>
  const names = new Map(chart.map((a) => [a.code, a.name]))
  const opening = new Map(open.map((a) => [a.code, a.name]))
  const debit = entry.lines.reduce((s, l) => s + l.debit, 0)
  const credit = entry.lines.reduce((s, l) => s + l.credit, 0)
  const cur = functional === 'TRY' ? 'TL' : functional
  return (
    <div className={partial ? 'gb-sale-entry partial' : 'gb-sale-entry'}>
      {partial && <p className="gb-entry-warn">Eksikler giderilene kadar fiş eksik ve dengesiz görünebilir; böyle kaydedilmez.</p>}
      <div className="gb-sale-entry-row head">
        <span>Hesap</span>
        <span className="num">Borç ({cur})</span>
        <span className="num">Alacak ({cur})</span>
      </div>
      {entry.lines.map((l, i) => (
        <div key={i} className="gb-sale-entry-row">
          <span>
            <span className="mono">{l.account}</span>{' '}
            {opening.has(l.account) ? (
              <>
                {opening.get(l.account)} <em className="gb-entry-warn">açılacak</em>
              </>
            ) : (
              <span className="cell-sub">{names.get(l.account) ?? ''}</span>
            )}
            {l.currency && l.currency !== functional && l.amount !== undefined && (
              <div className="cell-sub">
                {foreign(l.amount, l.currency)}
                {l.rate ? ` × ${rate(l.rate)}` : ''}
              </div>
            )}
          </span>
          <span className="num">{kurus(l.debit, true)}</span>
          <span className="num">{kurus(l.credit, true)}</span>
        </div>
      ))}
      <div className="gb-sale-entry-row totals">
        <span>Toplam</span>
        <span className="num">{kurus(debit)}</span>
        <span className="num">{kurus(credit)}</span>
      </div>
    </div>
  )
}
