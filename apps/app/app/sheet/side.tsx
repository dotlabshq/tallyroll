// Around the paper (docs/mock/yesil-serit-4.html): the title row (breadcrumb, the year header,
// "Bugüne git"), the filter row, today's three figures, the trays (Sizde, Ajanda, Mali
// müşavirde) and "Kim ne durumda". Server components; the cari select is the one island.

import Link from 'next/link'
import type { CariStanding, Sheet, Trail } from '@tallyroll/flows'
import {
  attentionOrder,
  CARI_SIDE,
  cariOnSide,
  cariSentence,
  cur,
  dayLabel,
  filterWords,
  monthName,
  nowFigures,
  questionTitle,
  yearHeader,
} from '@/lib/sheet-text'
import { CariSelect } from './islands'
import type { Paper } from './paper'
import { firstAmber, href } from './view'

const LNAME = ['Yıl', 'Aylar', 'Ay', 'Fişler'] as const

// ── title row ───────────────────────────────────────────────────────────────────────────────────

export function TitleRow({ p, eventLabel }: { p: Paper; eventLabel?: string }) {
  const { v } = p
  const parts: { label: string; to?: string }[] = [{ label: String(v.y), to: href(v, { l: 0 }) }]
  if (v.l === 1) parts.push({ label: 'Aylar' })
  if (v.l >= 2) parts.push({ label: monthName(v.m), to: href(v, { l: 2 }) })
  if (v.l === 3 && v.d) parts.push({ label: dayLabel(v.d), to: href(v, { l: 3, e: undefined }) })
  if (v.l === 3 && eventLabel) parts.push({ label: eventLabel })
  const last = parts.length - 1
  return (
    <div className="ys-titlerow">
      <nav className="ys-crumbs" aria-label="Konum">
        <ol>
          {parts.map((x, i) => (
            <li key={i}>{i === last || !x.to ? <span aria-current="page">{x.label}</span> : <Link href={x.to}>{x.label}</Link>}</li>
          ))}
        </ol>
      </nav>
      <span className="ys-lay-name">
        <b>L{v.l}</b> · {LNAME[v.l]}
      </span>
    </div>
  )
}

/** The year header: the streak, the line, and "Bugüne git". */
export function YearRow({ p }: { p: Paper }) {
  const today = p.sheet.today
  const thisYear = p.v.y === Number(today.slice(0, 4))
  const hint =
    p.v.l === 1
      ? 'On iki ay katlı; her bandın altında bir satır özet. Bir aya tıklayın, kâğıt açılsın.'
      : p.v.l === 3
        ? 'Bir günün fişleri: her izin adımları, belgeleri ve yevmiye satırları. − ya da Esc ile aya dönün.'
        : 'Boş günler de temiz sayılır. Bir güne tıklayın, fişlerine inin.'
  return (
    <div className="ys-year">
      <div className="ys-streak">
        <span className="ys-streak-n">{p.sheet.streak}</span>
        <span className="ys-streak-l">
          <b>gün yeşil seri</b>arka arkaya her şeyi
          <br />
          açıklanmış gün
        </span>
      </div>
      <div className="ys-yr">
        <p>{yearHeader(p.sheet)}</p>
        <p className="ys-hint">{hint}</p>
      </div>
      {thisYear ? (
        <Link className="ys-fold" href={href(p.v, { l: 2, m: today.slice(0, 7), done: undefined })}>
          Bugüne git
        </Link>
      ) : (
        <Link className="ys-fold" href={href({ ...p.v, y: Number(today.slice(0, 4)) }, { l: 2, y: Number(today.slice(0, 4)), m: today.slice(0, 7) })}>
          {today.slice(0, 4)}’e dön
        </Link>
      )}
    </div>
  )
}

// ── filter row ──────────────────────────────────────────────────────────────────────────────────

export function FilterRow({ p, full }: { p: Paper; full: Sheet }) {
  const { v } = p
  const on = !!(v.cari || v.cur || v.dir)
  const caris = full.caris.filter((c) => c.trail_ids.length > 0).sort((a, b) => a.name.localeCompare(b.name, 'tr'))
  const curs = [...new Set([full.functional_currency, ...Object.values(full.trails).map((t) => t.currency)])].sort((a, b) =>
    a === full.functional_currency ? -1 : b === full.functional_currency ? 1 : a.localeCompare(b),
  )
  const cariName = v.cari ? full.caris.find((c) => c.id === v.cari)?.name : undefined
  const seg = (label: string, opts: { label: string; to: string; on: boolean }[]) => (
    <span className="ys-fgrp">
      {label}
      <span className="ys-seg" role="group" aria-label={label}>
        {opts.map((o) => (
          <Link key={o.label} href={o.to} {...(o.on ? { 'aria-current': 'true' as const } : {})}>
            {o.label}
          </Link>
        ))}
      </span>
    </span>
  )
  return (
    <div className={`ys-subbar${on ? ' on' : ''}`} role="group" aria-label="Süzgeç">
      <span className="fl-l">Süzgeç</span>
      {caris.length > 0 && (
        <label>
          Cari
          <CariSelect
            label="Cari"
            value={v.cari ?? ''}
            options={[{ id: '', name: 'hepsi', href: href(v, { cari: undefined }) }, ...caris.map((c) => ({ id: c.id, name: c.name, href: href(v, { cari: c.id }) }))]}
          />
        </label>
      )}
      {curs.length > 1 &&
        seg('Para birimi', [
          ...curs.map((c) => ({ label: cur(c), to: href(v, { cur: c }), on: v.cur === c })),
          { label: 'hepsi', to: href(v, { cur: undefined }), on: !v.cur },
        ])}
      {seg('Tür', [
        { label: 'gelen', to: href(v, { dir: 'in' }), on: v.dir === 'in' },
        { label: 'giden', to: href(v, { dir: 'out' }), on: v.dir === 'out' },
        { label: 'hepsi', to: href(v, { dir: undefined }), on: !v.dir },
      ])}
      {on && (
        <span className="fl-on">
          <span>
            Süzgeç açık: <b>{filterWords({ ...(v.cari ? { cari_id: v.cari } : {}), ...(v.cur ? { currency: v.cur } : {}), ...(v.dir ? { direction: v.dir } : {}) }, cariName)}</b>
          </span>
          <Link className="ys-btn" href={href(v, { clear: true })}>
            temizle
          </Link>
        </span>
      )}
    </div>
  )
}

// ── today's figures ─────────────────────────────────────────────────────────────────────────────

export function Figures({ p }: { p: Paper }) {
  const cm = p.sheet.months.find((m) => m.month === p.currentMonth)
  const [bank, recv, pay] = nowFigures(p.sheet, { ...(cm?.figures.payable_caris !== undefined ? { payableCaris: cm.figures.payable_caris } : {}), ...(p.v.cur ? { currency: p.v.cur } : {}) })
  const note = (f: typeof recv) =>
    f!.late ? (
      <>
        {f!.note.slice(0, f!.note.indexOf(f!.late))}
        <em>{f!.late}</em>
      </>
    ) : (
      f!.note
    )
  return (
    <section className="ys-figs" aria-label={`Bugünkü durum${p.v.cari || p.v.dir ? ', süzgeçli' : ''}`}>
      {p.sheet.books && (
        <p className="ys-fig">
          <span className="fl">{bank!.label}</span> <b>{bank!.value}</b>
          <small>{bank!.note}{p.v.cari || p.v.dir ? ' · banka cariye bölünmez' : ''}</small>
        </p>
      )}
      <Link className="ys-fig" href={href(p.v, { cs: 'recv' })}>
        <span className="fl">{recv!.label}</span> <b>{recv!.value}</b>
        <small>{note(recv)}</small>
      </Link>
      <Link className="ys-fig" href={href(p.v, { cs: 'pay' })}>
        <span className="fl">{pay!.label}</span> <b>{pay!.value}</b>
        <small>{pay!.note}</small>
      </Link>
    </section>
  )
}

// ── trays ───────────────────────────────────────────────────────────────────────────────────────

export function Trays({ p }: { p: Paper }) {
  const s = p.sheet
  const amber = firstAmber(s)
  const you = s.trays.you
  const waitingMonths = s.months.filter((m) => m.state === 'awaiting_seal' && m.month < p.currentMonth && m.figures.items > 0)
  return (
    <div className="ys-trays">
      <section className={`ys-tray${you ? '' : ' empty'}`} data-k="me">
        {amber ? (
          <Link className="ys-tray-h" href={`${href(p.v, { l: 2, m: amber.slice(0, 7), done: undefined })}`} aria-describedby="ys-me-lead">
            <span className="ys-tray-t">Sizde</span>
            <span className="ys-tray-n">{you}</span>
          </Link>
        ) : (
          <div className="ys-tray-h">
            <span className="ys-tray-t">Sizde</span>
            <span className="ys-tray-n">{you}</span>
          </div>
        )}
        <span className="lead" id="ys-me-lead">
          {you ? 'soru, ilkine git' : 'sayfa temiz'}
        </span>
        {you > 0 ? (
          <>
            <ul>
              {s.questions.slice(0, 5).map((q) => {
                const t = p.qTrail.get(q.id)
                return (
                  <li key={q.id}>
                    <Link href={href(p.v, { l: 3, d: q.date, e: t?.id })}>{questionTitle(q, t?.cari_name || t?.title)}</Link>
                  </li>
                )
              })}
              {you > 5 && <li className="more">ve {you - 5} soru daha</li>}
            </ul>
            <p className="sub">Yalnız sizin bilebileceğiniz şeyler.</p>
          </>
        ) : (
          <p className="sub">Size sorulacak bir şey yok.</p>
        )}
      </section>
      <section className="ys-tray" data-k="agent">
        <div className="ys-tray-h">
          <span className="ys-tray-t">Ajanda</span>
          <span className="ys-tray-n">{s.trays.agent}</span>
        </div>
        <span className="lead">üzerinde çalışıyor</span>
        <p className="sub">Ajanınıza sorulmuş bir iş kayıtlarda görünmüyor.</p>
      </section>
      <section className="ys-tray" data-k="acc">
        <div className="ys-tray-h">
          <span className="ys-tray-t">Mali müşavirde</span>
          <span className="ys-tray-n">{s.trays.accountant}</span>
        </div>
        <span className="lead">mühür bekliyor</span>
        {waitingMonths.length > 0 ? (
          <ul>
            {waitingMonths.map((m) => (
              <li key={m.month}>
                <Link href={href(p.v, { l: 2, m: m.month })}>
                  {monthName(m.month)} mührü bekliyor · {m.figures.items} iz, hepsi yeşil
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="sub">{s.trays.accountant ? `${s.trays.accountant} iz ayı bitince mühür bekliyor.` : 'Mühür bekleyen ay yok.'}</p>
        )}
      </section>
    </div>
  )
}

// ── Kim ne durumda ──────────────────────────────────────────────────────────────────────────────

const KIND = (c: CariStanding) => (c.owes_us_functional > 0 && c.we_owe_functional <= 0 ? 'müşteri' : c.we_owe_functional > 0 && c.owes_us_functional <= 0 ? 'tedarikçi' : '')

export function Caris({ p, top }: { p: Paper; top?: number }) {
  const s = p.sheet
  const withQ = new Set([...p.qTrail.values()].map((t: Trail) => t.cari_id).filter((x): x is string => !!x))
  const ordered = attentionOrder(s.caris, withQ)
  const shown = top ? ordered.filter((c) => withQ.has(c.id) || c.overdue_days > 0 || c.owes_us_functional > 0 || c.we_owe_functional > 0).slice(0, top) : ordered.filter((c) => cariOnSide(c, p.v.cs))
  const max = Math.max(1, ...s.caris.map((c) => Math.max(c.owes_us_functional, c.we_owe_functional)))
  const width = (x: number) => (x > 0 ? Math.sqrt(x / max) * 100 : 0)
  const fc = s.functional_currency
  return (
    <section className="ys-ledger" aria-labelledby="ys-ledger-h">
      <div className="ys-ledger-h">
        <h2 id="ys-ledger-h">Kim ne durumda</h2>
        <span>{s.caris.length} cari</span>
      </div>
      {top ? (
        <p className="c0-tot">Dikkat isteyen {top} cari:</p>
      ) : (
        <div className="ys-filt" role="group" aria-label="Süz">
          {CARI_SIDE.map(([k, label]) => (
            <Link key={k} href={href(p.v, { cs: k })} {...(p.v.cs === k ? { 'aria-current': 'true' as const } : {})}>
              {label}
            </Link>
          ))}
        </div>
      )}
      <ul className="ys-caris">
        {shown.length === 0 && (
          <li className="ys-cari">
            <p className="foot">{s.caris.length ? 'Bu süzgeçte kimse yok.' : 'Henüz cari yok.'}</p>
          </li>
        )}
        {shown.map((c) => {
          const q = withQ.has(c.id)
          const closed = c.owes_us_functional <= 0 && c.we_owe_functional <= 0 && !q
          const L = width(c.owes_us_functional)
          const R = width(c.we_owe_functional)
          return (
            <li key={c.id} className={`ys-cari${closed ? ' closed' : ''}${p.v.cari === c.id ? ' on' : ''}`}>
              <button type="button" className="cari-n" data-open-cari={c.id} title="Cari kartını aç">
                <span className="nm">
                  {q && (
                    <>
                      <span className="ys-qmark" aria-hidden="true">!</span>
                      <span className="ys-sr">Soru bekliyor. </span>
                    </>
                  )}
                  <span className="nmt">{c.name}</span>
                  {KIND(c) && <span className="kd">{KIND(c)}</span>}
                  <span className="ys-sr">: kartını aç</span>
                </span>
                <span className="ys-tb" aria-hidden="true">
                  <span className="l">
                    <i style={{ width: `${L.toFixed(1)}%` }} />
                  </span>
                  <span className="c" />
                  <span className="r">
                    <i style={{ width: `${R.toFixed(1)}%`, ...(R ? {} : { border: 0 }) }} />
                  </span>
                </span>
              </button>
              <Link className="cari-b" href={href(p.v, { cari: p.v.cari === c.id ? undefined : c.id })}>
                <span className="ys-sr">{c.name}, kâğıtta süz: </span>
                <span className="rm">
                  {closed ? '· kapalı' : c.owes_us_functional > 0 ? '↓ size borçlu' : '↑ sizin borcunuz'}
                </span>
                <span className="l1">{cariSentence(c, { question: q, functional: fc, thisYear: s.year })}</span>
              </Link>
            </li>
          )
        })}
      </ul>
      {top ? (
        <Link className="ys-linkbtn c0-more" href={href(p.v, { l: 1 })}>
          Bütün liste · L1 Aylar
        </Link>
      ) : (
        <p className="foot">Çubuk: sol yarı size borçlu olanı, sağ yarı sizin borcunuzu gösterir. Adı kartı açar, cümle kâğıdı o cariye süzer.</p>
      )}
    </section>
  )
}

/** For the breadcrumb: an event's short name. */
export function eventLabel(t: Trail | undefined, invoiceNo?: string | number | null): string | undefined {
  if (!t) return undefined
  if (t.invoice_id && invoiceNo != null) return `Fatura ${invoiceNo}`
  return t.cari_name || t.title || undefined
}
