// Para şeridi's drawing: one lane per currency. Left of the today line, the balance the books
// show day by day (solid); right of it, the balance expected if what is due comes in (dashed),
// with a dot per expected receipt. Plain SVG from the server; dots carry their own tooltip and
// link.

import Link from 'next/link'
import { DAYS, type Lane } from '@/lib/strip'
import { money, trDate } from '@/lib/format'

const W = 720
const H = 120
const PAD = { l: 8, r: 8, t: 14, b: 22 }

export function MoneyStrip({ lane }: { lane: Lane }) {
  const all = [...lane.past, ...lane.projected, 0]
  let lo = Math.min(...all)
  let hi = Math.max(...all)
  if (hi === lo) hi = lo + 100
  const span = hi - lo
  lo -= span * 0.08
  hi += span * 0.12
  const n = lane.days.length - 1
  const x = (i: number) => PAD.l + (i / n) * (W - PAD.l - PAD.r)
  const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * (H - PAD.t - PAD.b)
  const base = H - PAD.b

  // Step lines: a balance holds until the next day's movement.
  const step = (vals: number[], from: number) =>
    vals
      .map((v, k) => {
        const i = from + k
        return k === 0 ? `M${x(i)},${y(v)}` : `H${x(i)}V${y(v)}`
      })
      .join('')
  const pastPath = step(lane.past, 0)
  const area = `${pastPath}V${base}H${x(0)}Z`
  const futurePath = step(lane.projected, DAYS)

  const now = lane.past[DAYS]!
  const then = lane.past[0]!
  const ahead = lane.projected[lane.projected.length - 1]!
  const maxEv = Math.max(1, ...lane.events.map((e) => e.amount))

  return (
    <div className="gb-lane">
      <div className="gb-lane-head">
        <span className="gb-lane-cur">{lane.currency === 'TRY' ? 'TL' : lane.currency}</span>
        <span className="gb-lane-now">{money(now, lane.currency)}</span>
        <span className="gb-lane-meta">
          30 gün önce {money(then, lane.currency)}
          <Delta v={now - then} c={lane.currency} />
        </span>
        <span className="gb-lane-meta gb-lane-ahead">
          30 gün sonra beklenen <b>{money(ahead, lane.currency)}</b>
          <Delta v={ahead - now} c={lane.currency} />
        </span>
      </div>
      <svg className="gb-strip" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img"
        aria-label={`${lane.currency} bakiyesi: bugün ${money(now, lane.currency)}, 30 gün sonra beklenen ${money(ahead, lane.currency)}`}>
        <rect className="gb-strip-future-bg" x={x(DAYS)} y={PAD.t - 6} width={x(n) - x(DAYS)} height={base - PAD.t + 6} />
        {lo < 0 && <line className="gb-strip-zero" x1={x(0)} x2={x(n)} y1={y(0)} y2={y(0)} />}
        <path className="gb-strip-area" d={area} />
        <path className="gb-strip-past" d={pastPath} />
        <path className="gb-strip-future" d={futurePath} />
        <line className="gb-strip-today" x1={x(DAYS)} x2={x(DAYS)} y1={PAD.t - 8} y2={base} />
        <circle className="gb-strip-now" cx={x(DAYS)} cy={y(now)} r={3.5} />
        {lane.events.map((ev, k) => {
          const after = lane.projected[ev.day - DAYS]!
          return (
            <Link key={k} href={ev.href}>
              <circle className={`gb-strip-ev ${ev.kind}`} cx={x(ev.day)} cy={y(after)} r={3 + Math.sqrt(ev.amount / maxEv) * 4}>
                <title>{`${trDate(lane.days[ev.day]!)} · ${ev.label} · +${money(ev.amount, lane.currency)}`}</title>
              </circle>
            </Link>
          )
        })}
        <text className="gb-strip-axis" x={x(0)} y={H - 6} textAnchor="start">{trDate(lane.days[0]!)}</text>
        <text className="gb-strip-axis strong" x={x(DAYS)} y={H - 6} textAnchor="middle">Bugün</text>
        <text className="gb-strip-axis" x={x(n)} y={H - 6} textAnchor="end">{trDate(lane.days[n]!)}</text>
      </svg>
      {!lane.moved && lane.events.length === 0 && (
        <p className="cell-sub">
          Kasa ve banka hareketi yok. Ajanınız 100 ve 102 hesaplarına kayıt girdikçe ve faturalar kesildikçe şerit dolar.
        </p>
      )}
    </div>
  )
}

function Delta({ v, c }: { v: number; c: string }) {
  if (v === 0) return null
  return <span className={v > 0 ? 'gb-up' : 'gb-down'}>{v > 0 ? ' ▲ ' : ' ▼ '}{money(Math.abs(v), c)}</span>
}
