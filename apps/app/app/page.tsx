// The home: Yeşil şerit (decision 19, the approved mock docs/mock/yesil-serit-4.html). The books as
// green-bar paper in four layers of one page: L0 the year (a grid), L1 the twelve months folded,
// L2 a month unfolded into days, L3 a day's events with their journal lines. Where you are is the
// URL (app/sheet/view.ts), so every view is a link and Back works.
//
// Everything shown comes from one read model, `buildSheet` in @tallyroll/flows, read once per
// request (lib/sheet.ts) and narrowed by the filter row with `filterSheet`. This page holds no
// arithmetic: it lays the sheet out (app/sheet/*) and words it (lib/sheet-text.ts).

import { buildGrid, filterSheet } from '@tallyroll/flows'
import { Card, CardBody } from '@baseworks/ui'
import { AssistantQueue, type QueueItem } from '@/components/assistant-queue'
import { OpenBooksButton } from '@/components/books-closed'
import { requireCtx } from '@/lib/server'
import { loadSheet, pack, todayIn } from '@/lib/sheet'
import { dayLabel, monthName, questionText, questionTitle } from '@/lib/sheet-text'
import { Home } from './sheet/home'
import { answersOf, type Paper } from './sheet/paper'
import { eventLabel } from './sheet/side'
import { LayerControl } from './sheet/islands'
import { defaultDay, filterOf, filtered, href, parseView } from './sheet/view'
import './sheet.css'

export const dynamic = 'force-dynamic'

type Search = Record<string, string | string[] | undefined>

const LNAME = ['Yıl', 'Aylar', 'Ay', 'Fişler'] as const

export default async function HomePage({ searchParams }: { searchParams: Promise<Search> }) {
  const ctx = await requireCtx()
  const sp = await searchParams
  const v = parseView(sp, todayIn())
  const loaded = await loadSheet(ctx, v.y)
  const full = loaded.sheet

  // An event without a day is shown on its own first day.
  if (v.l === 3 && !v.d) {
    const t = v.e ? full.trails[v.e] : undefined
    v.d = t && t.date.startsWith(`${v.y}-`) ? (t.days.find((d) => d.startsWith(`${v.y}-`)) ?? t.date) : defaultDay(full, v.m)
    v.m = v.d.slice(0, 7)
  }

  const sheet = filtered(v) ? filterSheet(pack, full, filterOf(v)) : full
  const grid = v.l === 0 ? buildGrid(pack, sheet) : null

  const qTrail = new Map<string, (typeof sheet.trails)[string]>()
  for (const t of Object.values(sheet.trails)) for (const id of t.question_ids ?? (t.question ? [t.question.id] : [])) qTrail.set(id, t)

  const p: Paper = { v, sheet, loaded, qTrail, back: href(v), currentMonth: full.today.slice(0, 7) }
  const empty = Object.keys(full.trails).length === 0 && full.caris.length === 0 && !filtered(v)
  const ev = v.e ? sheet.trails[v.e] : undefined

  // The Asistan panel's "Sizi bekleyen N soru": the day's questions on L3, the month's on L2,
  // otherwise this month's, falling back to the oldest ones waiting.
  const scope = v.l === 3 && v.d ? (q: { date: string }) => q.date === v.d : v.l === 2 ? (q: { date: string }) => q.date.startsWith(v.m) : (q: { date: string }) => q.date.startsWith(p.currentMonth)
  const picked = sheet.questions.filter(scope)
  const queue: QueueItem[] = (picked.length ? picked : v.l < 2 ? sheet.questions : []).slice(0, 5).map((q) => {
    const t = qTrail.get(q.id)
    return {
      id: q.id,
      title: questionTitle(q, t?.cari_name || t?.title),
      text: questionText(q, { invoiceNo: t?.invoice_id ? loaded.invoiceNo.get(t.invoice_id) : null }),
      answers: answersOf(p, q).map((a) => ('href' in a ? { label: a.label, href: a.href } : 'action' in a ? { label: a.label, action: a.action } : { label: 'Kâğıtta göster', href: href(v, { l: 3, d: q.date, e: t?.id }) })),
    }
  })

  // The layer control: up and down are links.
  const up = v.l === 3 ? href(v, { l: 2 }) : v.l === 2 ? href(v, { l: 1 }) : v.l === 1 ? href(v, { l: 0 }) : undefined
  const down = v.l === 0 ? href(v, { l: 1 }) : v.l === 1 ? href(v, { l: 2 }) : v.l === 2 ? href(v, { l: 3, d: defaultDay(sheet, v.m), e: undefined }) : undefined
  const upLabel = v.l === 3 ? `L2, ${monthName(v.m)}` : v.l ? `L${v.l - 1}, ${LNAME[v.l - 1]}` : ''
  const downLabel = v.l === 2 ? `L3, ${dayLabel(defaultDay(sheet, v.m))}` : v.l < 3 ? `L${v.l + 1}, ${LNAME[v.l + 1]}` : ''

  return (
    <>
      <LayerControl layer={v.l} name={LNAME[v.l]} {...(up ? { up } : {})} {...(down ? { down } : {})} upLabel={upLabel} downLabel={downLabel} scrollKey={href(v, { done: v.done })} />
      <AssistantQueue items={queue} />
      <Home
        p={p}
        full={full}
        grid={grid}
        empty={empty}
        {...(ev ? { eventLabel: eventLabel(ev, ev.invoice_id ? loaded.invoiceNo.get(ev.invoice_id) : null) } : {})}
        closedCard={
          loaded.books ? undefined : (
            <div className="ys-closed">
              <Card title="Defter kapalı" actions={<OpenBooksButton primary={false} />}>
                <CardBody style={{ display: 'grid', gap: 12 }}>
                  <p className="gb-calm">Fatura ve tahsilat kayıtları tutuluyor ve kâğıtta iz olarak görünüyor; muhasebe fişleri yazılmıyor, banka bakiyesi bilinmiyor.</p>
                </CardBody>
              </Card>
            </div>
          )
        }
      />
    </>
  )
}
