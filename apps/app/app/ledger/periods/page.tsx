// Dönemler: open a period, close it (locks every date through its end and fixes the yevmiye
// numbers), reopen the latest closed one with a reason. Closing is the person's step (an admin's,
// ledger.period); the agent may open and close too only if its grant and role allow, never by
// default here.

import { revalidatePath } from 'next/cache'
import { Attention, Card, CardBody, PageHead, Pill, Table } from '@baseworks/ui'
import { requireCtx } from '@/lib/server'
import { booksAreOpen } from '@/lib/books'
import { BooksClosed } from '@/components/books-closed'
import { trDate } from '@/lib/format'

export const dynamic = 'force-dynamic'

const STATUS: Record<string, { label: string; tone: 'ok' | 'warn' | 'off' }> = {
  open: { label: 'açık', tone: 'ok' },
  closing: { label: 'kapanıyor', tone: 'warn' },
  closed: { label: 'kapalı', tone: 'off' },
}

function monthBounds(ym: string): { from: string; to: string; name: string } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(ym)
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2])
  if (mo < 1 || mo > 12) return null
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate()
  return { from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, '0')}`, name: ym }
}

async function openMonth(form: FormData) {
  'use server'
  const b = monthBounds(String(form.get('month') ?? ''))
  if (!b) return
  const { ledger } = await requireCtx('/app/ledger/periods')
  await ledger.openPeriod(b)
  revalidatePath('/ledger/periods')
}

async function closePeriod(form: FormData) {
  'use server'
  const { ledger } = await requireCtx('/app/ledger/periods')
  await ledger.closePeriod(String(form.get('id')))
  revalidatePath('/', 'layout')
}

async function reopenPeriod(form: FormData) {
  'use server'
  const reason = String(form.get('reason') ?? '').trim()
  if (!reason) return
  const { ledger } = await requireCtx('/app/ledger/periods')
  await ledger.reopenPeriod(String(form.get('id')), reason)
  revalidatePath('/', 'layout')
}

export default async function PeriodsPage() {
  const ctx = await requireCtx('/app/ledger/periods')
  if (!(await booksAreOpen(ctx))) return <BooksClosed title="Dönemler" />
  const { ledger, org } = ctx
  const { periods, locked_through } = await ledger.periods()
  const lastClosed = [...periods].filter((p) => p.status === 'closed').sort((a, b) => b.to.localeCompare(a.to))[0]
  const canClose = org.role === 'owner' || org.role === 'admin'
  const thisMonth = new Date().toISOString().slice(0, 7)

  return (
    <div className="stack">
      <PageHead title="Dönemler">
        Kapanan dönemin tarihlerine kayıt atılamaz, ters kayıt yapılamaz; yevmiye numaraları kesinleşir.
        {locked_through ? (
          <>
            {' '}
            Kilitli: <strong>{trDate(locked_through)}</strong> dahil öncesi.
          </>
        ) : null}
      </PageHead>

      {!canClose && <Attention tone="warn">Dönem kapatmak ve yeniden açmak yöneticinin (admin, owner) işidir.</Attention>}

      <Card title="Yeni dönem">
        <CardBody style={{ display: 'grid', gap: 12 }}>
          <form action={openMonth} style={{ display: 'flex', gap: 8, alignItems: 'end' }}>
            <label>
              <div className="cell-sub">Ay</div>
              <input type="month" name="month" defaultValue={thisMonth} required />
            </label>
            <button className="btn" type="submit">
              Dönemi aç
            </button>
          </form>
        </CardBody>
      </Card>

      <Card title={`${periods.length} dönem`}>
        <Table columns={['Dönem', 'Tarihler', 'Durum', 'Fiş', 'Son no', '']} note="Henüz dönem yok.">
          {periods.map((p) => {
            const st = STATUS[p.status] ?? { label: p.status, tone: 'off' as const }
            return (
              <tr key={p.id}>
                <td>{p.name || p.id}</td>
                <td>
                  {trDate(p.from)} – {trDate(p.to)}
                </td>
                <td>
                  <Pill tone={st.tone}>{st.label}</Pill>
                  {p.reopened_reason ? <div className="cell-sub">yeniden açıldı: {p.reopened_reason}</div> : null}
                </td>
                <td className="num">{p.entries}</td>
                <td className="num">{p.last_no || ''}</td>
                <td>
                  {canClose && p.status === 'open' ? (
                    <form action={closePeriod}>
                      <input type="hidden" name="id" value={p.id} />
                      <button className="btn" type="submit">
                        Kapat
                      </button>
                    </form>
                  ) : null}
                  {canClose && lastClosed?.id === p.id ? (
                    <form action={reopenPeriod} style={{ display: 'flex', gap: 6 }}>
                      <input type="hidden" name="id" value={p.id} />
                      <input name="reason" placeholder="Neden" required />
                      <button className="btn" type="submit">
                        Yeniden aç
                      </button>
                    </form>
                  ) : null}
                </td>
              </tr>
            )
          })}
        </Table>
      </Card>
    </div>
  )
}
