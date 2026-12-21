// Under a long list: where you are and the way to the other pages. Plain links, so a page can be
// bookmarked and the back button works. `href(n)` builds page n's address with the list's own query.

import Link from 'next/link'
import type { Paged } from '@/lib/paging'

export function Pager({ p, href, unit = 'kayıt' }: { p: Paged<unknown>; href: (page: number) => string; unit?: string }) {
  if (p.pages <= 1) return null
  // The first, the last, and two either side of this one; gaps become "…".
  const want = new Set([1, p.pages, p.page - 2, p.page - 1, p.page, p.page + 1, p.page + 2].filter((n) => n >= 1 && n <= p.pages))
  const nums = [...want].sort((a, b) => a - b)
  return (
    <nav className="gb-pager" aria-label="Sayfalar">
      <span className="cell-sub">
        {p.first}–{p.last} / {p.total} {unit}
      </span>
      <span className="gb-pager-links">
        {p.page > 1 ? (
          <Link href={href(p.page - 1)} rel="prev">
            ‹ Önceki
          </Link>
        ) : (
          <span className="off">‹ Önceki</span>
        )}
        {nums.map((n, i) => (
          <span key={n}>
            {i > 0 && n - nums[i - 1]! > 1 ? <span className="gap">…</span> : null}
            {n === p.page ? (
              <b aria-current="page">{n}</b>
            ) : (
              <Link href={href(n)}>
                {n}
              </Link>
            )}
          </span>
        ))}
        {p.page < p.pages ? (
          <Link href={href(p.page + 1)} rel="next">
            Sonraki ›
          </Link>
        ) : (
          <span className="off">Sonraki ›</span>
        )}
      </span>
    </nav>
  )
}
