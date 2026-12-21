// L0 · Yıl: the year as the mock's analysis paper (docs/mock/yesil-serit-4.html), from `buildGrid`.
// Rows are subjects (money in, money out with its kinds, the bank, receivables, payables, VAT),
// columns the months in the grid's order (the current month first and marked "şimdi", past
// quarters folded into their subtotal column, future months in pencil). Every figure is a grid
// cell; the sentences are lib/sheet-text.ts over the month's own figures. Server component; the
// folding is in the URL (`q=`, `k=`).

import Link from 'next/link'
import type { Grid, GridCell, GridRowKey, Money, MonthState } from '@tallyroll/flows'
import {
  amount,
  cellSummary,
  cur,
  currencies,
  EXPENSE_KIND,
  monthName,
  monthStateWord,
  noSummary,
  quarterLabel,
  quarterSummary,
  questionsIn,
  ROW_HEAD,
  yearSummary,
  type RowKey,
} from '@/lib/sheet-text'
import type { Paper } from './paper'
import { href } from './view'

type Col = { t: 'm'; key: string; tag: 'şimdi' | 'geçmiş' | 'gelecek' } | { t: 'q'; key: string; current: boolean; open: boolean }

const quarterOf = (mm: string) => `${mm.slice(0, 4)}-Q${Math.ceil(Number(mm.slice(5, 7)) / 3)}`

/** The columns: this month, the rest of its quarter, its quarter; past quarters (unfolded on demand); future months. */
function columns(grid: Grid, current: string, open: number[]): Col[] {
  const cq = quarterOf(current)
  const out: Col[] = []
  const past = grid.months.filter((m) => m < current)
  if (grid.months.includes(current)) out.push({ t: 'm', key: current, tag: 'şimdi' })
  for (const m of past.filter((x) => quarterOf(x) === cq)) out.push({ t: 'm', key: m, tag: 'geçmiş' })
  if (grid.quarters.includes(cq)) out.push({ t: 'q', key: cq, current: true, open: true })
  for (const q of grid.quarters.filter((x) => x < cq).sort().reverse()) {
    const n = Number(q.slice(-1))
    const isOpen = open.includes(n)
    if (isOpen) for (const m of past.filter((x) => quarterOf(x) === q)) out.push({ t: 'm', key: m, tag: 'geçmiş' })
    out.push({ t: 'q', key: q, current: false, open: isOpen })
  }
  for (const m of grid.months.filter((x) => x > current)) out.push({ t: 'm', key: m, tag: 'gelecek' })
  return out
}

/** A cell's figure as one number for the comparison bar: the number itself, or the bank's functional (or filtered) currency. */
const scalar = (v: number | Money | undefined, c: string) => (v === undefined ? 0 : typeof v === 'number' ? v : (v[c] ?? 0))

export function YearPaper({ p, grid }: { p: Paper; grid: Grid }) {
  const s = p.sheet
  const fc = s.functional_currency
  const barCur = p.v.cur ?? fc
  const current = s.months.some((m) => m.month === p.currentMonth) ? p.currentMonth : s.months.at(-1)!.month
  const cols = columns(grid, current, p.v.q)
  const pastQuarters = grid.quarters.filter((q) => q < quarterOf(current)).map((q) => Number(q.slice(-1)))
  const allOpen = pastQuarters.every((n) => p.v.q.includes(n))
  const rows = grid.rows.filter((r) => !r.parent || p.v.k)
  const byMonth = new Map(s.months.map((m) => [m.month, m]))
  const filterWords = p.v.cari || p.v.cur || p.v.dir ? 'süzgeçli' : ''

  return (
    <section className="ys-l0" aria-labelledby="ysum-h">
      <div className="ys-ysum">
        <h2 id="ysum-h">Yıl özeti · {s.year}</h2>
        <p className="t">{yearSummary(s, filterWords ? { filter: filterWords } : {})}</p>
        <p className="m">Rakamlar defterden; özet her açılışta bu rakamlardan yeniden yazılır.</p>
      </div>
      <div className="ys-l0-tools">
        <span>Satırlar konu, sütunlar ay: önce bu ay, sonra geçmiş, en sonda gelecek. Çubuk bu dönemi, çizgi bir öncekini gösterir.</span>
        {pastQuarters.length > 0 && (
          <Link className="ys-linkbtn" href={href(p.v, { q: allOpen ? [] : pastQuarters })}>
            {allOpen ? 'Çeyrekleri katla' : 'Bütün ayları aç'}
          </Link>
        )}
      </div>
      <div className="ys-l0-wrap" tabIndex={0} role="region" aria-label="Yıl tablosu, yana kaydırılabilir">
        <table className="ys-l0t">
          <caption className="ys-sr">
            {s.year} analiz kâğıdı: satırlar konu, sütunlar ay ve çeyrek
          </caption>
          <thead>
            <tr>
              <th scope="col" className="rh">
                <span className="ys-sr">Konu</span>
                <b className="yr">{s.year}</b>
              </th>
              {cols.map((c) => (
                <ColHead key={c.key} p={p} c={c} grid={grid} />
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const base = (r.parent ? null : (r.key as RowKey)) as RowKey | null
              const kind = r.parent ? r.key.slice('outflow:'.length) : null
              const head = base ? ROW_HEAD[base] : { name: EXPENSE_KIND[kind!]?.name ?? kind!, desc: EXPENSE_KIND[kind!]?.desc ?? '', unit: 'çıkış' }
              let desc = head.desc
              if (r.key === 'bank' && p.v.cari) desc = 'Bu carinin yıl başından beri kasaya ve bankaya etkisi.'
              else if (r.key === 'bank' && p.v.dir) desc = 'Banka yöne bölünmez; süzgeç yalnız para birimini daraltır.'
              return (
                <tr key={r.key} className={r.parent ? 'sub' : undefined} data-row={r.key}>
                  <th scope="row" className="rh">
                    <b>{head.name}</b>
                    <small>{desc}</small>
                    {r.key === 'outflow' && grid.rows.some((x) => x.parent) && (
                      <Link className="ys-linkbtn" href={href(p.v, { k: !p.v.k })} aria-expanded={p.v.k}>
                        {p.v.k ? 'türleri gizle' : 'türlere ayır'}
                      </Link>
                    )}
                  </th>
                  {cols.map((c) => {
                    const cell = r.cells[c.key]
                    if (!cell) return <td key={c.key} />
                    const prevKey = c.t === 'm' ? s.months[s.months.findIndex((m) => m.month === c.key) - 1]?.month : undefined
                    const sentence = !base
                      ? null
                      : c.t === 'm'
                        ? cellSummary(base, { sheet: s, month: byMonth.get(c.key)!, ...(prevKey ? { previous: byMonth.get(prevKey)! } : {}), current: c.key === p.currentMonth })
                        : quarterSummary(base, { label: quarterLabel(c.key).long, state: cell.state, value: cell.value, items: cell.items }, fc)
                    return (
                      <Cell key={c.key} p={p} c={c} cell={cell} row={r.key} unit={head.unit} sentence={sentence} sub={!base} barCur={barCur} />
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function ColHead({ p, c, grid }: { p: Paper; c: Col; grid: Grid }) {
  const s = p.sheet
  if (c.t === 'q') {
    const lab = quarterLabel(c.key)
    const state = grid.rows[0]?.cells[c.key]?.state ?? 'future'
    if (c.current)
      return (
        <th scope="col" className="q">
          <span className="ys-ch q">
            <span className="cn0">{lab.short}</span>
            <span className="ctag">şimdiye kadar</span>
            <span className="cst">
              {lab.months} · {monthStateWord(state, true)}
            </span>
          </span>
        </th>
      )
    const n = Number(c.key.slice(-1))
    const q = c.open ? p.v.q.filter((x) => x !== n) : [...p.v.q, n]
    return (
      <th scope="col" className="q">
        <Link className="ys-ch q" href={href(p.v, { q })} aria-expanded={c.open}>
          <span className="cn0">
            {lab.short}
            {c.open ? ' toplamı' : ''}
          </span>
          <span className="ctag">{lab.months}</span>
          <span className="cst">
            {monthStateWord(state)} · {c.open ? 'katla ‹' : 'aylara aç ›'}
          </span>
        </Link>
      </th>
    )
  }
  const m = s.months.find((x) => x.month === c.key)!
  const qn = questionsIn(s, c.key)
  return (
    <th scope="col" className={`${c.tag === 'şimdi' ? 'now0' : ''}${m.state === 'future' ? ' fut' : ''}`}>
      <Link className="ys-ch" href={href(p.v, { l: 2, m: c.key })}>
        <span className="cn0">{monthName(c.key)}</span>
        <span className={`ctag${c.tag === 'şimdi' ? ' now' : ''}`}>{c.tag}</span>
        <span className="cst">
          {monthStateWord(m.state, c.tag === 'şimdi')}
          {qn > 0 && <span className="qn0"> · ! {qn} soru</span>}
          <span className="ys-sr">. Ayı aç (L2)</span>
        </span>
      </Link>
    </th>
  )
}

const PILL_CLASS: Record<MonthState, string> = { sealed: 'sealed', awaiting_seal: 'waiting', open: 'open', future: 'future' }

function Cell({ p, c, cell, row, unit, sentence, sub, barCur }: {
  p: Paper
  c: Col
  cell: GridCell
  row: GridRowKey
  unit: string
  sentence: string | null
  sub: boolean
  barCur: string
}) {
  const fc = p.sheet.functional_currency
  const fut = cell.state === 'future'
  const pen = fut ? '≈ ' : ''
  const v = cell.value
  const isQ = c.t === 'q'
  const a = Math.abs(scalar(v, barCur))
  const b = Math.abs(scalar(cell.previous, barCur))
  const mx = Math.max(a, b, 1)
  const current = c.t === 'm' && c.key === p.currentMonth
  const pill = cell.above_previous ? (
    <span className="ys-p0 more">↑ geçen {isQ ? 'çeyrekten' : 'aydan'} fazla</span>
  ) : (
    <span className={`ys-p0 ${current ? 'open' : PILL_CLASS[cell.state]}`}>{monthStateWord(cell.state, current)}</span>
  )
  const target = isQ
    ? (c as { current: boolean }).current
      ? href(p.v, { l: 2, m: p.currentMonth })
      : href(p.v, { q: (c as { open: boolean }).open ? p.v.q : [...p.v.q, Number(c.key.slice(-1))] })
    : href(p.v, { l: 2, m: c.key })
  const fig =
    typeof v === 'number' ? (
      row === 'vat' && v < 0 ? (
        <span>
          {pen}devreden {amount(-v)}
          <span className="u">{cur(fc)}</span>
        </span>
      ) : (
        <span>
          {pen}
          {amount(v)}
          <span className="u">{cur(fc)}</span>
        </span>
      )
    ) : (
      (() => {
        const cs = currencies(v, fc).filter((x) => !p.v.cur || x === p.v.cur)
        const shown = cs.filter((x) => (v[x] ?? 0) !== 0)
        return (shown.length ? shown : [p.v.cur ?? fc]).map((x) => (
          <span key={x}>
            {pen}
            {amount(v[x] ?? 0)}
            <span className="u">{cur(x)}</span>
          </span>
        ))
      })()
    )
  const prevWords =
    cell.previous === undefined
      ? ''
      : typeof cell.previous === 'number'
        ? `Önceki ${isQ ? 'çeyrek' : 'ay'}: ${amount(cell.previous)} ${cur(fc)}. `
        : `Önceki ${isQ ? 'çeyrek' : 'ay'}: ${currencies(cell.previous, fc)
            .map((x) => `${amount((cell.previous as Money)[x]!)} ${cur(x)}`)
            .join(', ')}. `
  return (
    <td className={`${isQ ? 'q0' : ''}${fut ? ' fut' : ''}`}>
      <Link className="ys-cell" href={target}>
        <span className="cv">{fig}</span>
        {!sub &&
          (sentence ? (
            <span className="csum">{sentence}</span>
          ) : (
            <span className="csum none">{noSummary(cell.state, isQ, isQ && (c as { current: boolean }).current)}</span>
          ))}
        <span className="cbar" aria-hidden="true">
          <i style={{ width: `${((a / mx) * 100).toFixed(1)}%` }} />
          {cell.previous !== undefined && <b style={{ left: `${((b / mx) * 100).toFixed(1)}%` }} />}
        </span>
        <span className="ys-sr">{prevWords}</span>
        <span className="cft">
          <span>{cell.items ? `${cell.items} ${unit}` : 'hareket yok'}</span>
          {pill}
        </span>
      </Link>
    </td>
  )
}
