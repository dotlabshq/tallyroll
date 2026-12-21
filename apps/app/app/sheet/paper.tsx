// Yeşil şerit's paper (docs/mock/yesil-serit-4.html, decision 19): the folded month bands (L1),
// a month unfolded into one stripe per day (L2), and a day's events with their stations,
// documents and journal lines (L3). Server components, pure functions of the sheet and the view:
// every figure is the sheet's, every sentence comes from lib/sheet-text.ts.

import Link from 'next/link'
import type { Day, Money, Month, Question, Sheet, Trail } from '@tallyroll/flows'
import { entryHref } from '@/lib/flows'
import type { LoadedSheet } from '@/lib/sheet'
import {
  addDays,
  amount,
  bandSummary,
  cur,
  currencies,
  DAY_WORD,
  dayLabel,
  dayShort,
  holderWord,
  KIND_WORD,
  money,
  monthName,
  monthStateWord,
  monthSubtitle,
  nowLine,
  questionText,
  stationName,
  stepsWord,
  vatLine,
  waitingStation,
  WEEKDAYS,
  WEEKDAYS_SHORT,
  weekday,
} from '@/lib/sheet-text'
import { confirmEntry, matchMovement, postInvoiceFromSheet } from './actions'
import { FisMenu, SlipAnswers, type SlipAnswer } from './islands'
import { defaultDay, firstAmber, href, lastActiveBefore, type View } from './view'

/** Everything a layer renders from. */
export interface Paper {
  v: View
  /** The sheet as filtered by the view. */
  sheet: Sheet
  loaded: LoadedSheet
  /** Question id → its trail. */
  qTrail: Map<string, Trail>
  /** This page's own link, for the answers to come back to. */
  back: string
  currentMonth: string
}

// ── small pieces ────────────────────────────────────────────────────────────────────────────────

const CHECK = (
  <svg viewBox="0 0 12 12" aria-hidden="true">
    <path d="M2.2 6.4l2.5 2.4 5-5.4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)
const GLYPH: Record<Day['state'], React.ReactNode> = { green: CHECK, amber: '!', blank: '·', future: '' }

/** A Money map as right-aligned lines, one per currency; "—" when empty. */
export function Lines({ m, signed, pre, all, only, fc = 'TRY' }: { m: Money | undefined; signed?: boolean; pre?: string; all?: boolean; only?: string; fc?: string }) {
  const cs = currencies(m, fc).filter((c) => (!only || c === only) && (all || (m?.[c] ?? 0) !== 0))
  if (!cs.length) return <span className="ys-ln nil">—</span>
  return (
    <>
      {cs.map((c) => (
        <span key={c} className="ys-ln">
          {pre}
          {amount(m![c]!, signed ? { signed: true } : {})}
          <i>{cur(c)}</i>
        </span>
      ))}
    </>
  )
}

const isCurrent = (p: Paper, mm: string) => mm === p.currentMonth

/** A month's mark and state word, as on the band. */
function MonthMark({ p, m }: { p: Paper; m: Month }) {
  if (m.state === 'sealed')
    return (
      <>
        <span className="ys-mstamp" aria-hidden="true">Mühür</span>
        <span className="w">mühürlü</span>
      </>
    )
  if (isCurrent(p, m.month))
    return (
      <>
        <span className="ys-mstamp now" aria-hidden="true">bu ay</span>
        <span className="w">{m.amber ? `${m.amber} gün sizi bekliyor` : 'bugüne kadar temiz'}</span>
      </>
    )
  if (m.state === 'open')
    return (
      <>
        <span className="ys-mstamp open" aria-hidden="true">! açık</span>
        <span className="w">{m.amber} gün sizi bekliyor</span>
      </>
    )
  if (m.state === 'awaiting_seal')
    return (
      <>
        <span className="ys-mstamp wait" aria-hidden="true">Mühür</span>
        <span className="w">mühür bekliyor</span>
      </>
    )
  return (
    <>
      <span className="ys-mstamp fut" aria-hidden="true">kalem</span>
      <span className="w ys-pen">gelecek</span>
    </>
  )
}

/** The 28–31 day ticks of a month. */
function Ticks({ m, today, className = 'ys-ticks' }: { m: Month; today: string; className?: string }) {
  return (
    <span className={className} aria-hidden="true">
      {m.days.map((d) => (
        <i key={d.date} className={`${d.state}${d.date === today ? ' today' : ''}`} />
      ))}
    </span>
  )
}

// ── L1 · the folded month ───────────────────────────────────────────────────────────────────────

export function Band({ p, m, summary }: { p: Paper; m: Month; summary: boolean }) {
  const fc = p.sheet.functional_currency
  const approx = m.state === 'future' ? '≈ ' : ''
  const state = isCurrent(p, m.month) ? 'bu ay' : monthStateWord(m.state)
  const line = bandSummary(p.sheet, m)
  return (
    <li className={`ys-sheet ys-band-sheet ${Number(m.month.slice(5)) % 2 ? 'valley' : 'ridge'}${m.state === 'future' ? ' is-future' : ''}`} id={`band-${m.month}`}>
      <Link className={`ys-band${summary ? ' with-sum' : ''}`} href={href(p.v, { l: 2, m: m.month })} aria-label={`${monthName(m.month)} ${p.sheet.year}, ${state}. ${line} Ayı aç.`}>
        <span className="b-name">{monthName(m.month)}</span>
        <span className="b-state">
          <MonthMark p={p} m={m} />
        </span>
        <Ticks m={m} today={p.sheet.today} className="b-code" />
        <span className="b-net ys-num">
          <span className="ys-ln">
            {approx}
            {amount(m.figures.inflow)}
            <i>giren</i>
          </span>
          <span className="ys-ln">
            {approx}
            {amount(m.figures.outflow)}
            <i>çıkan</i>
          </span>
        </span>
        <span className="b-bal ys-num">{p.sheet.books ? <Lines m={m.figures.bank} pre={approx} all fc={fc} {...(p.v.cur ? { only: p.v.cur } : {})} /> : <span className="ys-ln nil">—</span>}</span>
        <span className="b-kdv">{p.sheet.books ? vatLine(p.sheet, m) : 'Defter kapalı: KDV yok'}</span>
        {summary && <span className="b-sum">{line}</span>}
      </Link>
    </li>
  )
}

export function PaperHead() {
  return (
    <li className="ys-paper-h" aria-hidden="true">
      <span>Ay</span>
      <span>Durum</span>
      <span>Günler · her çizgi bir gün</span>
      <span className="r">Giren · çıkan ({'TL'})</span>
      <span className="r">Ay sonu bankada</span>
    </li>
  )
}

/** L1: the twelve months, all folded. */
export function Months({ p }: { p: Paper }) {
  return (
    <ol className="ys-paper" aria-label={`${p.sheet.year} yılı, on iki ay, hepsi katlı`}>
      <PaperHead />
      {p.sheet.months.map((m, i) => (
        <MonthItem key={m.month} first={i === 0}>
          <Band p={p} m={m} summary />
        </MonthItem>
      ))}
    </ol>
  )
}

function MonthItem({ first, children }: { first: boolean; children: React.ReactNode }) {
  return (
    <>
      {!first && <li className="ys-perf" aria-hidden="true" />}
      {children}
    </>
  )
}

// ── L2 · the unfolded month ─────────────────────────────────────────────────────────────────────

/** L2: the month in view unfolded, the others folded above and below it. */
export function MonthPaper({ p }: { p: Paper }) {
  return (
    <ol className="ys-paper" aria-label={`${p.sheet.year} yılı, on iki ay, ${monthName(p.v.m)} açık`}>
      <PaperHead />
      {p.sheet.months.map((m, i) => (
        <MonthItem key={m.month} first={i === 0}>
          {m.month === p.v.m ? <MonthSheet p={p} m={m} /> : <Band p={p} m={m} summary={false} />}
        </MonthItem>
      ))}
    </ol>
  )
}

/** Up to this many chips on a stripe; the rest is "+n daha" (L3). */
const CHIPS = 4
/** Up to this many question slips under a stripe; the rest are on L3. */
const SLIPS = 3

type Run = { kind: 'day'; day: Day } | { kind: 'run'; days: Day[]; future: boolean }

/** Blank (or empty future) days in runs of three or more collapse into one line. */
function runsOf(days: Day[], today: string): Run[] {
  const out: Run[] = []
  const quiet = (d: Day) => !d.trail_ids.length && (d.state === 'blank' || (d.state === 'future' && !d.expected)) && d.date !== today
  for (let i = 0; i < days.length; ) {
    if (!quiet(days[i]!)) {
      out.push({ kind: 'day', day: days[i]! })
      i++
      continue
    }
    let j = i
    while (j + 1 < days.length && quiet(days[j + 1]!) && (days[j + 1]!.state === 'future') === (days[i]!.state === 'future')) j++
    if (j - i >= 2) out.push({ kind: 'run', days: days.slice(i, j + 1), future: days[i]!.state === 'future' })
    else for (let k = i; k <= j; k++) out.push({ kind: 'day', day: days[k]! })
    i = j + 1
  }
  return out
}

function MonthSheet({ p, m }: { p: Paper; m: Month }) {
  const fc = p.sheet.functional_currency
  const sealed = m.state === 'sealed'
  const prevMonth = p.sheet.months[p.sheet.months.indexOf(m) - 1]
  const carried = prevMonth ? prevMonth.days.at(-1)?.balance : p.sheet.opening?.bank
  const lastActive = isCurrent(p, m.month) && !m.figures.items ? lastActiveBefore(p.sheet, m.month) : undefined
  const qs = p.sheet.questions.filter((q) => q.date.slice(0, 7) === m.month)
  const amberFirst = firstAmber({ ...p.sheet, months: [m] })
  const firstQ = amberFirst ? p.sheet.questions.find((q) => q.date === amberFirst) : undefined
  return (
    <li className="ys-sheet ys-month-sheet" id={`sheet-${m.month}`}>
      <div className={`ys-sheet-h${sealed ? ' sealed' : ''}`}>
        <div className="month">
          <h2 id={`h-${m.month}`}>
            {monthName(m.month)} {p.sheet.year}
          </h2>
          <small>{monthSubtitle(p.sheet, m)}</small>
          {p.sheet.books && <small className="ys-pen">{vatLine(p.sheet, m)}</small>}
          {lastActive && (
            <small>
              Bu ay henüz hareket yok. <Link href={href(p.v, { l: 2, m: lastActive })}>Son hareketli ay: {monthName(lastActive)} ›</Link>
            </small>
          )}
          {qs.length > 0 && firstQ && (
            <small>
              <Link href={`${href(p.v, { l: 3, d: amberFirst!, e: p.qTrail.get(firstQ.id)?.id })}`}>Bu aydaki {qs.length} işareti tek tek gözden geçir ›</Link>
            </small>
          )}
        </div>
        {sealed && (
          <div className="ys-stamp" aria-label={`Mühürlü: ${monthName(m.month)} ${p.sheet.year}, dönem kapandı`}>
            <div className="big">Mühür</div>
            {monthName(m.month)} {p.sheet.year}
            <br />
            dönem kapandı
          </div>
        )}
      </div>
      <div className="ys-cols" aria-hidden="true">
        <span className="h-s" />
        <span className="h-d">Gün</span>
        <span className="h-what">Ne oldu · her çip bir iz, noktalar adımları</span>
        <span className="r h-net">Gün farkı</span>
        <span className="r h-bal">Bankada</span>
      </div>
      <div className="ys-stripe open-row" data-state="blank">
        <div className="ys-row">
          <span className="c-state" />
          <span className="c-date">
            <small>devreden</small>
          </span>
          <span className="c-what">
            <span className="ys-dnote">{prevMonth ? 'Önceki aydan devreden' : `${p.sheet.year - 1} sonundan devreden`}</span>
          </span>
          <span className="c-net" />
          <span className="c-bal ys-num">{p.sheet.books ? <Lines m={carried} all fc={fc} {...(p.v.cur ? { only: p.v.cur } : {})} /> : <span className="ys-ln nil">—</span>}</span>
        </div>
      </div>
      <ol className="ys-stripes">
        {runsOf(m.days, p.sheet.today).map((r) =>
          r.kind === 'day' ? (
            <Stripe key={r.day.date} p={p} d={r.day} />
          ) : (
            <li key={r.days[0]!.date} className="ys-run">
              <details>
                <summary>
                  <span className="ys-run-t">
                    {r.days.length} gün {r.future ? 'henüz gelmedi' : 'hareket yok'}
                  </span>
                  <span className="ys-run-d">
                    {Number(r.days[0]!.date.slice(8))}–{dayLabel(r.days.at(-1)!.date)}
                  </span>
                  {p.sheet.books && !r.future && (
                    <span className="ys-run-b ys-num">
                      <Lines m={r.days.at(-1)!.balance} all fc={fc} {...(p.v.cur ? { only: p.v.cur } : {})} />
                    </span>
                  )}
                </summary>
                <ol className="ys-stripes">
                  {r.days.map((d) => (
                    <Stripe key={d.date} p={p} d={d} />
                  ))}
                </ol>
              </details>
            </li>
          ),
        )}
      </ol>
      <div className="ys-sheet-f">
        <span>
          {sealed
            ? 'Bu sayfa mühürlü: dönem kapandı.'
            : m.state === 'future'
              ? 'Kurşun kalem: vadesi gelecek faturalar. Gerçekleşince mürekkebe döner.'
              : 'Ay bittiğinde bütün şeritler yeşilse mali müşavir dönemi kapatır; bu, ayın mührüdür.'}
          {p.sheet.books && (
            <>
              {' '}
              Ay sonu bankada {m.state === 'future' ? '≈ ' : ''}
              {currencies(m.figures.bank, fc).length ? currencies(m.figures.bank, fc).map((c) => money(m.figures.bank[c]!, c)).join(' ve ') : money(0, fc)}.
            </>
          )}
        </span>
        {!sealed && (
          <span className="ys-stamp empty" aria-hidden="true">
            <span className="big">Mühür</span>
            <br />
            {monthName(m.month)} {p.sheet.year}
          </span>
        )}
      </div>
    </li>
  )
}

/** Chip order on a stripe: a question first, then whoever else it waits on, then the rest, newest trail last. */
const chipRank = (t: Trail) => (t.holder === 'you' ? 0 : t.holder === 'customer' ? 1 : t.holder === 'accountant' ? 3 : 2)

function Stripe({ p, d }: { p: Paper; d: Day }) {
  const fc = p.sheet.functional_currency
  const trails = d.trail_ids
    .map((id) => p.sheet.trails[id])
    .filter((t): t is Trail => !!t)
    .sort((a, b) => chipRank(a) - chipRank(b))
  const qs = p.sheet.questions.filter((q) => d.question_ids.includes(q.id))
  const today = d.date === p.sheet.today
  const fut = d.state === 'future'
  const marked = p.v.done === d.date
  const wd = weekday(d.date)
  const sealed = p.sheet.months.find((m) => m.month === d.date.slice(0, 7))?.state === 'sealed'
  return (
    <li
      className={`ys-stripe${today ? ' today' : ''}${marked ? ' arrived' : ''}`}
      id={`d-${d.date}`}
      data-state={d.state}
      {...(marked || (today && !p.v.done && p.v.l === 2 && isCurrent(p, d.date.slice(0, 7))) ? { 'data-scroll': '' } : {})}
    >
      <div className="ys-row">
        <span className="c-state">
          <span className="ys-g" aria-hidden="true">
            {GLYPH[d.state]}
          </span>
          <span className="ys-sr">{DAY_WORD[d.state]} </span>
        </span>
        <Link className="c-date" href={href(p.v, { l: 3, d: d.date, e: undefined })} title="Bu günün fişleri (L3)">
          <b>{Number(d.date.slice(8))}</b>
          <small>{WEEKDAYS_SHORT[wd]}</small>
          {today && <em className="ys-tag">bugün</em>}
          <span className="ys-sr"> {monthName(d.date.slice(0, 7))}, fişlerine in</span>
        </Link>
        <span className="c-what">
          {trails.length > 0 ? (
            <span className="ys-chips">
              {trails.slice(0, CHIPS).map((t) => (
                <Chip key={t.id} p={p} t={t} day={d.date} />
              ))}
              {trails.length > CHIPS && (
                <Link className="ys-more" href={href(p.v, { l: 3, d: d.date, e: undefined })}>
                  +{trails.length - CHIPS} daha
                </Link>
              )}
            </span>
          ) : fut && d.expected ? (
            <span className="ys-dnote">Vadesi gelen: {Object.keys(d.expected).length ? currencies(d.expected, fc).map((c) => money(d.expected![c]!, c)).join(' ve ') : ''}</span>
          ) : null}
          {!sealed && <FisMenu label={`${dayLabel(d.date)} için yeni kayıt`} items={fisItems(d.date)} />}
        </span>
        <span className="c-net ys-num">{p.sheet.books && !fut ? <Lines m={d.net} signed fc={fc} {...(p.v.cur ? { only: p.v.cur } : {})} /> : null}</span>
        <span className="c-bal ys-num">
          {fut && d.expected ? (
            <Lines m={d.expected} pre="≈ +" fc={fc} />
          ) : p.sheet.books ? (
            <Lines m={d.balance} all pre={fut ? '≈ ' : ''} fc={fc} {...(p.v.cur ? { only: p.v.cur } : {})} />
          ) : (
            <span className="ys-ln nil">—</span>
          )}
        </span>
      </div>
      {qs.length > 0 && (
        <div className="ys-slips">
          {qs.slice(0, SLIPS).map((q) => (
            <Slip key={q.id} p={p} q={q} />
          ))}
          {qs.length > SLIPS && (
            <Link className="ys-more" href={href(p.v, { l: 3, d: d.date, e: undefined })}>
              +{qs.length - SLIPS} soru daha · fişlerde
            </Link>
          )}
        </div>
      )}
    </li>
  )
}

/** "+ Fiş": the existing panels. They take no date yet; the person picks it there. */
function fisItems(_date: string) {
  return [
    { label: 'Satış', href: '/invoices?panel=new' },
    { label: 'Tahsilat', href: '/payments?panel=new' },
    { label: 'Gider', href: '/expenses?panel=new' },
    { label: 'Elle fiş', href: '/ledger/entries?panel=new' },
  ]
}

/** A trail on a stripe: its station dots, its name, its amount and, when it waits, on whom. */
function Chip({ p, t, day }: { p: Paper; t: Trail; day: string }) {
  const w = waitingStation(t)
  // The accountant's wait (a month not sealed yet) is the tray's news, not each chip's.
  const cls = t.holder === 'you' ? 'wait' : t.holder === 'customer' ? 'other' : day > p.sheet.today ? 'plan' : ''
  const who = t.cari_name || t.title || KIND_WORD[t.kind]
  const label = t.holder === 'you' ? (t.question ? questionText(t.question, { invoiceNo: t.invoice_id ? p.loaded.invoiceNo.get(t.invoice_id) : null }) : 'karar bekliyor') : t.holder === 'customer' ? holderWord(t) : ''
  return (
    <Link className={`ys-chip ${cls}`} href={`${href(p.v, { l: 3, d: day, e: t.id })}`} title="Fiş düzeyinde aç (L3)">
      <span className="ys-dots" aria-hidden="true">
        {t.stations.map((s) => (
          <i key={s.code} className={s.done ? 'done' : s === w ? (t.holder === 'you' ? 'wsiz' : t.holder ? 'wother' : '') : ''} />
        ))}
      </span>
      <span className="cn">{who}</span>
      <span className="ca ys-num">{money(t.amount, t.currency, { signed: true })}</span>
      {label && <span className="cw">{t.holder === 'you' ? `! ${label.replace(/\.$/, '')} · sizde` : label}</span>}
      <span className="ys-sr">
        {stepsWord(t)}
        {w ? `; bekleyen: ${stationName(w.code, t.kind)}` : ''}. Fiş düzeyinde açar.
      </span>
    </Link>
  )
}

// ── question slips ──────────────────────────────────────────────────────────────────────────────

/** The answers a question takes: links, server actions, or answers that write nothing. */
export function answersOf(p: Paper, q: Question): SlipAnswer[] {
  const back = p.back
  switch (q.kind) {
    case 'flagged_entry':
      return [
        { label: 'Kayıt doğru', action: confirmEntry.bind(null, q.subject_id, q.date, back) },
        { label: 'Düzelt', href: `/ledger/entries?panel=fix&fix=${encodeURIComponent(q.subject_id)}` },
        { label: 'Mali müşavire bırak', note: 'Kayıt işaretli kalıyor; mali müşavir bakacak. Burada hiçbir şey yazılmadı.' },
      ]
    case 'unposted_invoice':
      return p.loaded.unpostedBlocked.has(q.subject_id)
        ? [{ label: 'Deftere işle', href: `/invoices?post=${encodeURIComponent(q.subject_id)}` }]
        : [
            { label: 'Deftere işle', action: postInvoiceFromSheet.bind(null, q.subject_id, q.date, back) },
            { label: 'Faturalar’da aç', href: `/invoices?post=${encodeURIComponent(q.subject_id)}` },
          ]
    case 'unmatched_movement': {
      const cands = (q.candidates ?? []).slice(0, 2).map((id): SlipAnswer => {
        const t = Object.values(p.sheet.trails).find((x) => x.invoice_id === id)
        const no = p.loaded.invoiceNo.get(id)
        const open = t?.open !== undefined ? ` · ${money(t.open, t.currency)}` : ''
        return { label: `Fatura ${no ?? id.slice(0, 6)}${open}`, action: matchMovement.bind(null, q.subject_id, id, q.date, back) }
      })
      // Money out: a supplier was paid, or an expense was paid on the spot. Money in with no invoice
      // above: a customer paid (Tahsilatlar's panel, where an invoice can be cut on the spot). Each
      // panel starts from the line (date, amount, bank account, text, the cari its text names) and
      // matches it on saving.
      const mv = encodeURIComponent(q.subject_id)
      const out: SlipAnswer[] =
        (q.amount ?? 0) < 0
          ? [
              { label: 'Tedarikçiye ödeme', href: `/expenses?panel=pay&movement=${mv}` },
              { label: 'Gider', href: `/expenses?panel=new&movement=${mv}` },
            ]
          : [{ label: 'Tahsilat', href: `/payments?panel=new&movement=${mv}` }]
      return [
        ...cands,
        ...out,
        { label: 'Başka bir şey', href: '/ledger/entries?panel=new' },
        { label: 'Bilmiyorum', note: 'Bu satır bekliyor; mali müşavir bakacak. Burada hiçbir şey yazılmadı.' },
      ]
    }
  }
}

export function Slip({ p, q }: { p: Paper; q: Question }) {
  const t = p.qTrail.get(q.id)
  const no = t?.invoice_id ? p.loaded.invoiceNo.get(t.invoice_id) : null
  return (
    <article className="ys-slip" aria-label="Soru">
      <div className="ys-slip-top">
        <span>Soru · {dayLabel(q.date)}</span>
        <span>{q.amount ? money(q.amount, q.currency ?? 'TRY', { signed: true }) : t ? money(t.amount, t.currency, { signed: true }) : ''}</span>
      </div>
      {t && <p className="ys-slip-who">{t.cari_name || t.title}</p>}
      <p className="q">{questionText(q, { invoiceNo: no })}</p>
      <SlipAnswers answers={answersOf(p, q)} />
    </article>
  )
}

// ── L3 · a day's events ─────────────────────────────────────────────────────────────────────────

export function DayPaper({ p }: { p: Paper }) {
  const date = p.v.d ?? defaultDay(p.sheet, p.v.m)
  const m = p.sheet.months.find((x) => x.month === date.slice(0, 7))
  const d = m?.days.find((x) => x.date === date)
  if (!m || !d) return <p className="ys-l3empty">Bu gün bu yılın kâğıdında yok.</p>
  const fc = p.sheet.functional_currency
  const trails = d.trail_ids.map((id) => p.sheet.trails[id]).filter((t): t is Trail => !!t).sort((a, b) => chipRank(a) - chipRank(b))
  const idx = m.days.indexOf(d)
  const prev = idx > 0 ? m.days[idx - 1] : p.sheet.months[p.sheet.months.indexOf(m) - 1]?.days.at(-1)
  const start = prev ? prev.balance : p.sheet.opening?.bank
  const yStart = `${p.sheet.year}-01-01`
  const yEnd = `${p.sheet.year}-12-31`
  const before = addDays(date, -1)
  const after = addDays(date, 1)
  const nextAmber = firstAmber(p.sheet, date)
  const sealed = m.state === 'sealed'
  const wd = weekday(date)
  return (
    <article className="ys-sheet ys-l3s" id="l3-sheet">
      <div className="ys-l3h" data-state={d.state}>
        <div>
          <h2 id="l3-h">
            <span className="ys-g" aria-hidden="true">
              {GLYPH[d.state]}
            </span>
            {dayLabel(date)} {p.sheet.year} · {WEEKDAYS[wd]}
          </h2>
          <small>
            {DAY_WORD[d.state]} {trails.length} iz · {d.entries} fiş
            {p.sheet.books && (
              <>
                {' '}
                · gün başı bankada {start ? currencies(start, fc).map((c) => money(start[c]!, c)).join(' ve ') || money(0, fc) : money(0, fc)}, gün sonu{' '}
                {currencies(d.balance, fc).map((c) => money(d.balance[c]!, c)).join(' ve ') || money(0, fc)}
              </>
            )}
            .
          </small>
        </div>
        <div className="acts">
          {before >= yStart && (
            <Link className="ys-fold" href={href(p.v, { l: 3, d: before, e: undefined })} aria-label={`Önceki gün, ${dayLabel(before)}`}>
              ‹ {dayShort(before)}
            </Link>
          )}
          {after <= yEnd && (
            <Link className="ys-fold" href={href(p.v, { l: 3, d: after, e: undefined })} aria-label={`Sonraki gün, ${dayLabel(after)}`}>
              {dayShort(after)} ›
            </Link>
          )}
          {nextAmber && (
            <Link className="ys-fold" href={href(p.v, { l: 3, d: nextAmber, e: undefined })}>
              Sonraki işaretli gün: {dayShort(nextAmber)} ›
            </Link>
          )}
          {!sealed && <FisMenu label={`${dayLabel(date)} için yeni kayıt`} items={fisItems(date)} />}
        </div>
      </div>
      <nav className="ys-l3ticks" aria-label={`${monthName(m.month)} günleri`}>
        {m.days.map((x) => (
          <Link key={x.date} href={href(p.v, { l: 3, d: x.date, e: undefined })} className={`${x.state}${x.date === date ? ' sel' : ''}`} title={dayLabel(x.date)} aria-label={`${dayLabel(x.date)}: ${DAY_WORD[x.state]}`} {...(x.date === date ? { 'aria-current': 'date' as const } : {})} />
        ))}
      </nav>
      {p.sheet.books && (
        <p className="ys-l3sum">
          Gün farkı (kasa ve banka) {currencies(d.net, fc).length ? currencies(d.net, fc).map((c) => money(d.net[c]!, c, { signed: true })).join(' · ') : '—'} · {monthName(m.month)}: {monthStateWord(m.state, isCurrent(p, m.month))}
        </p>
      )}
      {trails.length === 0 ? (
        <p className="ys-l3empty">{p.v.cari || p.v.cur || p.v.dir ? 'Bu günde süzgece uyan hareket yok.' : 'Bu gün hareket yok.'}</p>
      ) : (
        <ol className={`ys-evs${p.v.e ? ' has-cur' : ''}`}>
          {trails.map((t) => (
            <li key={t.id} className={`ys-ev${t.id === p.v.e ? ' cur' : ''}`} id={`ev-${t.id}`} {...(t.id === p.v.e ? { 'data-scroll': '' } : {})}>
              <TrailDetail p={p} t={t} day={date} sealed={sealed} />
            </li>
          ))}
        </ol>
      )}
    </article>
  )
}

function TrailDetail({ p, t, day, sealed }: { p: Paper; t: Trail; day: string; sealed: boolean }) {
  const w = waitingStation(t)
  const no = t.invoice_id ? p.loaded.invoiceNo.get(t.invoice_id) : undefined
  const others = t.days.filter((x) => x !== day)
  const qs = (t.question_ids ?? (t.question ? [t.question.id] : [])).map((id) => p.sheet.questions.find((q) => q.id === id)).filter((q): q is Question => !!q)
  return (
    <div className="ys-trail">
      <div className="tr-h">
        <h3>{t.cari_name || t.title}</h3>
        <span className="ys-num">{money(t.amount, t.currency, { signed: true })}</span>
        <span className="k">{KIND_WORD[t.kind]}</span>
        {t.cari_name && t.title && t.title !== t.cari_name && <span className="tt">{t.title}</span>}
        {t.cari_id && (
          <button type="button" className="ys-linkbtn x" data-open-cari={t.cari_id}>
            Cari kartı
          </button>
        )}
      </div>
      <ol className="ys-stations">
        {t.stations.map((s) => {
          const cls = s.done ? 'done' : s === w ? (t.holder === 'you' ? 'wsiz' : t.holder ? 'wother' : 'plan') : 'plan'
          return (
            <li key={s.code} className={cls}>
              <span className="o" aria-hidden="true" />
              <b>{stationName(s.code, t.kind)}</b>
              <small>{s.done ? (s.date ? dayShort(s.date) : 'tamam') : s === w && t.holder ? holderWord(t) : 'sırada'}</small>
              {s.ref && <small className="fis">{s.ref}</small>}
              <span className="ys-sr">{s.done ? 'tamam' : s === w ? 'bekliyor' : 'sırada'}</span>
            </li>
          )
        })}
      </ol>
      <dl className="ys-facts">
        {(t.invoice_id || t.entry_ids.length > 0 || t.movement_ids.length > 0 || t.payment_ids.length > 0) && (
          <>
            <dt>Belgeler</dt>
            <dd>
              {t.invoice_id && (
                <span className="doc">
                  <Link href={`/invoices?post=${encodeURIComponent(t.invoice_id)}`}>Fatura {no ?? ''}</Link>
                  {t.due ? ` · vade ${dayLabel(t.due)}` : ''}
                  {t.open ? ` · ödenmemiş ${money(t.open, t.currency)}` : ''}
                </span>
              )}
              {t.payment_ids.length > 0 && <span className="doc">{t.payment_ids.length} tahsilat kaydı</span>}
              {t.movement_ids.map((id) => {
                const mv = p.loaded.movements.get(id)
                return (
                  <span key={id} className="doc">
                    Banka satırı{mv ? ` · ${dayShort(mv.date)} · “${mv.description}” · ${money(mv.amount, mv.currency, { signed: true })}` : ''}
                  </span>
                )
              })}
              {t.entry_ids.map((id) => {
                const e = p.loaded.entries.get(id)
                return (
                  <span key={id} className="doc">
                    <Link href={entryHref(id)}>Fiş {e?.source_ref || shortId(id)}</Link>
                    {e ? ` · ${dayShort(e.date)}` : ''}
                    {e?.flagged ? ' · işaretli' : ''}
                  </span>
                )
              })}
            </dd>
          </>
        )}
        <dt>Şu an</dt>
        <dd>{nowLine(t, sealed)}</dd>
        {others.length > 0 && (
          <>
            <dt>Diğer günleri</dt>
            <dd>
              {others.map((x) => (
                <Link key={x} className="ys-daylink" href={href(p.v, { l: 3, d: x, e: t.id })}>
                  {dayLabel(x)}
                </Link>
              ))}
            </dd>
          </>
        )}
      </dl>
      {qs.length > 0 && (
        <div className="ys-slips">
          {qs.map((q) => (
            <Slip key={q.id} p={p} q={q} />
          ))}
        </div>
      )}
      {p.sheet.books && <Journal p={p} t={t} />}
    </div>
  )
}

const shortId = (id: string) => (id.length > 14 ? `${id.slice(0, 12)}…` : id)

/** The trail's journal lines: the accountant's depth. Account codes and debit / credit appear here only. */
function Journal({ p, t }: { p: Paper; t: Trail }) {
  const entries = t.entry_ids.map((id) => p.loaded.entries.get(id)).filter((e): e is NonNullable<typeof e> => !!e)
  return (
    <table className="ys-journal">
      <caption>Yevmiye · bu izin fişleri{entries.some((e) => e.lines.some((l) => l.currency)) ? ' · dövizli satırlarda tutar ve kur ayrıca' : ''}</caption>
      <thead>
        <tr>
          <th scope="col">Fiş</th>
          <th scope="col">Tarih</th>
          <th scope="col">Hesap</th>
          <th scope="col" className="r">
            Borç
          </th>
          <th scope="col" className="r">
            Alacak
          </th>
          <th scope="col" className="r">
            Döviz
          </th>
        </tr>
      </thead>
      <tbody>
        {entries.length === 0 && (
          <tr className="first">
            <td colSpan={6} className="wait">
              {t.holder === 'you' && t.question?.kind === 'unposted_invoice' ? 'Fiş kesilmedi · fatura deftere işlenmeyi bekliyor' : 'Bu izin defterde fişi yok'}
            </td>
          </tr>
        )}
        {entries.map((e) =>
          e.lines.map((l, j) => (
            <tr key={`${e.id}-${j}`} className={j === 0 ? 'first' : undefined}>
              <td>{j === 0 ? <Link href={entryHref(e.id)}>{e.source_ref || shortId(e.id)}</Link> : ''}</td>
              <td>{j === 0 ? dayShort(e.date) : ''}</td>
              <td>
                <span className="acc">{l.account}</span> {p.loaded.accountName.get(l.account) ?? ''}
                {l.memo ? <span className="memo"> · {l.memo}</span> : null}
              </td>
              <td className="r ys-num">{l.debit ? amount(l.debit) : ''}</td>
              <td className="r ys-num">{l.credit ? amount(l.credit) : ''}</td>
              <td className="r ys-num">{l.currency && l.amount !== undefined ? `${money(l.amount, l.currency)}${l.rate ? ` @ ${l.rate.replace('.', ',')}` : ''}` : ''}</td>
            </tr>
          )),
        )}
      </tbody>
    </table>
  )
}
