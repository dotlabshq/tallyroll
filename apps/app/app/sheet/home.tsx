// Yeşil şerit, laid out (docs/mock/yesil-serit-4.html): the filter row, the title row, today's
// figures, and the paper of the layer in view beside the trays and "Kim ne durumda" (below the
// grid at L0, below the paper on narrow screens). A pure function of the sheet and the view, so it
// can be rendered anywhere; the page (app/page.tsx) reads the data and adds the top-bar control and
// the Asistan queue.

import Link from 'next/link'
import type { Grid, Sheet } from '@tallyroll/flows'
import { dayLabel, monthName } from '@/lib/sheet-text'
import { DayPaper, MonthPaper, Months, type Paper } from './paper'
import { Caris, FilterRow, Figures, TitleRow, Trays, YearRow } from './side'
import { YearPaper } from './year'

export interface HomeProps {
  p: Paper
  full: Sheet
  grid: Grid | null
  eventLabel?: string
  /** The organization has nothing yet: the first-run sheet. */
  empty: boolean
  /** "Defter kapalı" with its button, from the page (a server action form). */
  closedCard?: React.ReactNode
}

export function Home({ p, full, grid, eventLabel, empty, closedCard }: HomeProps) {
  const { v } = p
  const notices = p.loaded.notices
  return (
    <div className={`ys lay-${v.l}`}>
      {notices.length > 0 && (
        <p className="ys-notice" role="status">
          Okunamayanlar: {notices.join(', ')}. Kâğıt geri kalanlarla çizildi; sayfayı yenileyince yeniden denenir.
        </p>
      )}
      {closedCard}
      {!empty && <FilterRow p={p} full={full} />}
      <TitleRow p={p} {...(eventLabel ? { eventLabel } : {})} />
      {empty ? (
        <FirstRun p={p} />
      ) : (
        <>
          {v.l !== 0 && <Figures p={p} />}
          <div className="ys-layout">
            <aside className="ys-side" aria-label="Kimde ne var, kim ne durumda">
              <Trays p={p} />
              <Caris p={p} {...(v.l === 0 ? { top: 3 } : {})} />
            </aside>
            <div className="ys-main">
              {v.l !== 0 && <YearRow p={p} />}
              {v.l === 0 && grid && <YearPaper p={p} grid={grid} />}
              {v.l === 1 && <Months p={p} />}
              {v.l === 2 && <MonthPaper p={p} />}
              {v.l === 3 && <DayPaper p={p} />}
            </div>
          </div>
        </>
      )}
    </div>
  )
}

/** An organization with nothing yet: this month, blank, and three things to do. */
function FirstRun({ p }: { p: Paper }) {
  const mm = p.currentMonth
  const m = p.sheet.months.find((x) => x.month === mm)
  const todo = [
    { title: 'İlk carinizi ekleyin', text: 'Müşteri ya da tedarikçi: adı yeter, gerisi sonra.', href: '/customers?panel=new', label: 'Cari ekle' },
    { title: 'İlk satışınızı yazın', text: 'Faturası kesilir; tahsil edildiğinde kâğıtta yeşile döner.', href: '/invoices?panel=new', label: 'Satış yaz' },
    ...(p.sheet.books ? [] : [{ title: 'Defteri açın', text: 'Hesap planı yüklenir; satışlar ve ödemeler fişe dönüşür.', href: '/ledger/accounts', label: 'Defteri aç' }]),
  ]
  return (
    <div className="ys-main ys-first">
      <ol className="ys-paper" aria-label={`${monthName(mm)} ${p.sheet.year}, boş`}>
        <li className="ys-sheet ys-month-sheet">
          <div className="ys-sheet-h">
            <div className="month">
              <h2>
                {monthName(mm)} {p.sheet.year}
              </h2>
              <small>Kâğıt boş. Bir şey olduğunda gününe yazılır; her şey açıklandığında gün yeşile döner.</small>
            </div>
          </div>
          <div className="ys-slips ys-first-slips">
            {todo.map((t) => (
              <article key={t.title} className="ys-slip">
                <div className="ys-slip-top">
                  <span>Başlarken</span>
                </div>
                <p className="q">{t.title}</p>
                <p className="ys-slip-who">{t.text}</p>
                <div className="ys-opts">
                  <Link className="ys-opt primary" href={t.href}>
                    {t.label}
                  </Link>
                </div>
              </article>
            ))}
          </div>
          <ol className="ys-stripes">
            {(m?.days ?? []).map((d) => (
              <li key={d.date} className={`ys-stripe${d.date === p.sheet.today ? ' today' : ''}`} data-state={d.state}>
                <div className="ys-row">
                  <span className="c-state">
                    <span className="ys-g" aria-hidden="true">
                      {d.state === 'future' ? '' : '·'}
                    </span>
                  </span>
                  <span className="c-date">
                    <b>{Number(d.date.slice(8))}</b>
                    <span className="ys-sr">{dayLabel(d.date)}</span>
                    {d.date === p.sheet.today && <em className="ys-tag">bugün</em>}
                  </span>
                  <span className="c-what" />
                  <span className="c-net" />
                  <span className="c-bal" />
                </div>
              </li>
            ))}
          </ol>
        </li>
      </ol>
    </div>
  )
}
