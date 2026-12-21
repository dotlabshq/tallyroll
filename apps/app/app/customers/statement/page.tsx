// Cari ekstresi: one cari's debit and credit over time. The cari's accounts (under
// `metadata.books`, set on the cari's panel, read through @tallyroll/flows' `accountsOf`) say which
// entries are its: every entry with a line on one of them. Each row is one entry, its lines on
// those accounts summed, with the running balance (B: the cari owes us, A: we owe the cari).
// `?from=&to=` narrows what is shown; the balance before `from` is carried in. Fifty rows a page, the latest page first.

import Link from 'next/link'
import { Attention, Card, CardBody, KeyValue, PageHead, Pill, Table } from '@baseworks/ui'
import { requireCtx } from '@/lib/server'
import { booksAreOpen } from '@/lib/books'
import { BooksClosed } from '@/components/books-closed'
import { kurus, trDate, SOURCE_LABEL } from '@/lib/format'
import { accountsOf, under } from '@/lib/cari'
import { allEntries, paginate, type Entry } from '@/lib/paging'
import { Pager } from '@/components/pager'

export const dynamic = 'force-dynamic'

const side = (n: number) => (n === 0 ? '0,00' : `${kurus(Math.abs(n))} ${n > 0 ? 'B' : 'A'}`)

export default async function StatementPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string; from?: string; to?: string; p?: string }>
}) {
  const sp = await searchParams
  const ctx = await requireCtx('/app/customers/statement')
  if (!(await booksAreOpen(ctx)))
    return (
      <BooksClosed title="Cari ekstresi">
        Cari ekstresi defterdeki fişlerden okunur; defter açılmadan gösterecek bir şeyi yok.
      </BooksClosed>
    )
  const { customers, ledger } = ctx
  const c = sp.id ? await customers.get(sp.id).catch(() => null) : null
  if (!c) {
    return (
      <div className="stack">
        <PageHead title="Cari ekstresi" />
        <Attention tone="warn">
          Cari bulunamadı. <Link href="/customers">Carilere dön</Link>
        </Attention>
      </div>
    )
  }
  const linked = accountsOf(c)
  const editHref = `/customers?edit=${c.id}`
  if (!linked.length) {
    return (
      <div className="stack">
        <PageHead title={`${c.name}: ekstre`} />
        <Attention tone="warn">
          Bu cariye hesap planından hesap bağlanmamış, o yüzden hangi fişlerin ona ait olduğu bilinmiyor.{' '}
          <Link href={editHref}>Carinin panelinde “Cari hesapları”na</Link> 120, 320, 340… altındaki hesabını yazın.
        </Attention>
      </div>
    )
  }

  const [chart, lists] = await Promise.all([
    ledger.accounts(),
    Promise.all(linked.map((code) => allEntries(ledger, { account: code }))),
  ])
  const names = new Map(chart.map((a) => [a.code, a.name]))
  const mine = (code: string) => linked.some((l) => under(code, l))

  // One entry once, in book order, even when it touches two of the cari's accounts.
  const byId = new Map<string, Entry>()
  for (const e of lists.flat()) byId.set(e.id, e)
  const entries = [...byId.values()].sort((a, b) =>
    a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.created_at !== b.created_at ? a.created_at - b.created_at : a.id < b.id ? -1 : 1,
  )

  // Per account, and the running balance over all of them.
  const perAccount = new Map<string, { debit: number; credit: number }>()
  let balance = 0
  const rows = entries.map((e) => {
    let debit = 0
    let credit = 0
    const own = new Set<string>()
    const other = new Set<string>()
    for (const l of e.lines) {
      if (mine(l.account)) {
        debit += l.debit ?? 0
        credit += l.credit ?? 0
        own.add(l.account)
        const t = perAccount.get(l.account) ?? { debit: 0, credit: 0 }
        t.debit += l.debit ?? 0
        t.credit += l.credit ?? 0
        perAccount.set(l.account, t)
      } else other.add(l.account)
    }
    balance += debit - credit
    return { e, debit, credit, balance, own: [...own], other: [...other] }
  })

  const shown = rows.filter((r) => (!sp.from || r.e.date >= sp.from) && (!sp.to || r.e.date <= sp.to))
  const before = sp.from ? rows.filter((r) => r.e.date < sp.from!).at(-1)?.balance ?? 0 : 0
  const pg = paginate(shown, sp.p ?? '999999')
  const carried = pg.first > 1 ? shown[pg.first - 2]!.balance : before
  const closing = shown.at(-1)?.balance ?? before
  const debitSum = shown.reduce((s, r) => s + r.debit, 0)
  const creditSum = shown.reduce((s, r) => s + r.credit, 0)

  const q = (extra: Record<string, string | undefined>) => {
    const p = new URLSearchParams({ id: c.id })
    for (const [k, v] of Object.entries({ from: sp.from, to: sp.to, ...extra })) if (v) p.set(k, v)
    return `/customers/statement?${p}`
  }

  return (
    <div className="stack">
      <PageHead
        title={`${c.name}: ekstre`}
        actions={
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <Link href={editHref}>Cari kartı</Link>
            <Link href="/customers">Cariler</Link>
          </div>
        }
      >
        Bu carinin hesaplarına düşen fişler ve bakiye. B: cari bize borçlu, A: biz cariye borçluyuz.
      </PageHead>

      <Card>
        <CardBody style={{ padding: '4px 18px' }}>
          <KeyValue label={sp.from || sp.to ? 'Dönem sonu bakiye' : 'Bakiye'}>
            <strong>{side(closing)} TL</strong>
          </KeyValue>
          {(sp.from || sp.to) && <KeyValue label="Devreden">{side(before)} TL</KeyValue>}
          <KeyValue label="Borç toplamı">{kurus(debitSum)} TL</KeyValue>
          <KeyValue label="Alacak toplamı">{kurus(creditSum)} TL</KeyValue>
          <KeyValue label="Fiş">{shown.length}</KeyValue>
        </CardBody>
      </Card>

      <Card title="Hesaplar">
        <Table columns={['Kod', 'Ad', 'Borç', 'Alacak', 'Bakiye']} note="Bu hesaplarda hareket yok.">
          {linked.map((l) => {
            const codes = [...perAccount.keys()].filter((k) => under(k, l))
            const d = codes.reduce((s, k) => s + perAccount.get(k)!.debit, 0)
            const cr = codes.reduce((s, k) => s + perAccount.get(k)!.credit, 0)
            return (
              <tr key={l}>
                <td className="mono">
                  <Link href={`/ledger/reports?r=ledger&account=${l}`}>{l}</Link>
                </td>
                <td>{names.get(l) ?? <em className="gb-entry-warn">planda yok</em>}</td>
                <td className="num">{kurus(d, true)}</td>
                <td className="num">{kurus(cr, true)}</td>
                <td className="num">{side(d - cr)}</td>
              </tr>
            )
          })}
        </Table>
      </Card>

      <form method="get" action="/app/customers/statement" style={{ display: 'flex', gap: 8, alignItems: 'end' }}>
        <input type="hidden" name="id" value={c.id} />
        <label>
          <div className="cell-sub">Başlangıç</div>
          <input type="date" name="from" defaultValue={sp.from ?? ''} />
        </label>
        <label>
          <div className="cell-sub">Bitiş</div>
          <input type="date" name="to" defaultValue={sp.to ?? ''} />
        </label>
        <button className="btn" type="submit">Süz</button>
        {(sp.from || sp.to) && <Link href={`/customers/statement?id=${c.id}`}>Tümü</Link>}
      </form>

      <Card title="Hareketler">
        <Table columns={['Tarih', 'Belge', 'Açıklama', 'Karşı hesap', 'Borç', 'Alacak', 'Bakiye']} note="Hareket yok.">
          {carried !== 0 && (
            <tr className="entry-lines">
              <td />
              <td />
              <td>
                <em>{pg.first > 1 ? 'Önceki sayfadan devreden' : 'Devreden bakiye'}</em>
              </td>
              <td />
              <td />
              <td />
              <td className="num">{side(carried)}</td>
            </tr>
          )}
          {pg.rows.map((r) => (
            <tr key={r.e.id} className={r.e.reversed_by ? 'reversed' : undefined}>
              <td>{trDate(r.e.date)}</td>
              <td className="mono cell-sub">
                <Link href={`/ledger/entries?id=${encodeURIComponent(r.e.id)}`}>{r.e.source_ref || SOURCE_LABEL[r.e.source] || 'fiş'}</Link>
              </td>
              <td>
                {r.e.description || r.e.payee || '(açıklamasız)'}
                {r.e.flagged ? (
                  <>
                    {' '}
                    <Pill tone="warn">işaretli</Pill>
                  </>
                ) : null}
                {r.e.reversed_by ? (
                  <>
                    {' '}
                    <Pill tone="off">ters kayıtlı</Pill>
                  </>
                ) : null}
                {linked.length > 1 || r.own.some((o) => !linked.includes(o)) ? <div className="cell-sub mono">{r.own.join(', ')}</div> : null}
              </td>
              <td className="cell-sub">
                {r.other.slice(0, 2).map((o) => (
                  <div key={o}>
                    <span className="mono">{o}</span> {names.get(o) ?? ''}
                  </div>
                ))}
                {r.other.length > 2 ? <div>+{r.other.length - 2}</div> : null}
              </td>
              <td className="num">{kurus(r.debit, true)}</td>
              <td className="num">{kurus(r.credit, true)}</td>
              <td className="num">{side(r.balance)}</td>
            </tr>
          ))}
        </Table>
        <Pager p={pg} href={(n) => q({ p: String(n) })} unit="fiş" />
      </Card>
    </div>
  )
}
