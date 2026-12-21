// Fişler: every journal entry with its lines, newest first. `?id=` shows one; `?flagged=1` the
// ones left undecided. New entries are typed in the right-hand panel (`?panel=new`); a posted
// entry is corrected in the same panel (`?panel=fix&fix=<id>`: reversed, then posted again) or
// only reversed. Fifty entries a page (`?p=`). An entry on a cari's account names the cari.

import Link from 'next/link'
import { Attention, Card, PageHead, Pill, Table } from '@baseworks/ui'
import { requireCtx } from '@/lib/server'
import { booksAreOpen } from '@/lib/books'
import { BooksClosed } from '@/components/books-closed'
import { foreign, kurus, rate, trDate, SOURCE_LABEL } from '@/lib/format'
import { EntryPanel, ReverseButton, type EntryInitial } from '@/components/entry-panel'
import { Pager } from '@/components/pager'
import { allEntries, paginate, type Entry } from '@/lib/paging'
import { allCaris, cariIndex } from '@/lib/cari'
import { postEntry, reverseEntry } from './actions'

/** 123456 → "1234,56", what the panel's amount fields take back. */
const field = (minor: number) => (minor ? (minor / 100).toFixed(2).replace('.', ',') : '')

function initialOf(e: Entry, names: Map<string, string>): EntryInitial {
  return {
    replaces: e.id,
    label: `${trDate(e.date)} ${e.description || e.payee || ''}${e.source_ref ? ` (${e.source_ref})` : ''}`.trim(),
    source: e.source,
    date: e.date,
    description: e.description ?? '',
    payee: e.payee ?? '',
    ref: e.source_ref ?? '',
    flagged: !!e.flagged,
    todo: e.todo ?? '',
    rows: e.lines.map((l) => {
      const fx = l.currency && l.currency !== 'TRY' && l.amount !== undefined
      const side = fx ? l.amount! : (l.debit || l.credit)
      return {
        account: `${l.account} ${names.get(l.account) ?? ''}`.trim(),
        debit: l.debit ? field(side) : '',
        credit: l.credit ? field(side) : '',
        rate: fx && l.rate ? l.rate.replace('.', ',') : '',
        memo: l.memo ?? '',
      }
    }),
  }
}

export const dynamic = 'force-dynamic'

export default async function EntriesPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string; flagged?: string; from?: string; to?: string; panel?: string; saved?: string; fix?: string; p?: string }>
}) {
  const sp = await searchParams
  const ctx = await requireCtx(`/app/ledger/entries`)
  if (!(await booksAreOpen(ctx))) return <BooksClosed title="Fişler" />
  const { ledger, customers } = ctx
  const [accounts, all, caris] = await Promise.all([
    ledger.accounts(),
    allEntries(ledger, {
      ...(sp.flagged ? { flagged: true } : {}),
      ...(sp.from ? { from: sp.from } : {}),
      ...(sp.to ? { to: sp.to } : {}),
    }),
    allCaris(customers),
  ])
  const cariOf = cariIndex(caris)
  const names = new Map(accounts.map((a) => [a.code, a.name]))
  // A reversal entry is not reversed again from here; its original already says so.
  const reversals = new Set(all.flatMap((e) => (e.reversed_by ? [e.reversed_by] : [])))
  const postable = accounts.filter((a) => a.postable).map((a) => ({ code: a.code, name: a.name, currency: a.currency }))
  // The list's own query, kept when the panel opens and closes.
  const keep = new URLSearchParams(
    Object.entries({ flagged: sp.flagged, from: sp.from, to: sp.to }).filter((e): e is [string, string] => !!e[1]),
  )
  const href = (extra: Record<string, string | undefined> = {}) => {
    const p = new URLSearchParams(keep)
    for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v)
    const q = p.toString()
    return q ? `/ledger/entries?${q}` : '/ledger/entries'
  }
  const pg = paginate((sp.id ? all.filter((e) => e.id === sp.id) : all).slice().reverse(), sp.p)
  const page = pg.page > 1 ? String(pg.page) : undefined
  const entries = pg.rows
  const fixing = sp.panel === 'fix' && sp.fix ? all.find((e) => e.id === sp.fix) ?? (await ledger.entry(sp.fix).catch(() => null)) : null

  return (
    <div className="stack">
      <PageHead
        title="Fişler"
        actions={
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <Link href="/ledger/entries">Tümü</Link>
            <Link href="/ledger/entries?flagged=1">İşaretliler</Link>
            <Link className="btn" href={href({ p: page, panel: 'new' })} scroll={false}>
              Yeni fiş
            </Link>
          </div>
        }
      >
        Yevmiye kayıtları: ajanınız MCP ile, siz buradan girersiniz. Kaydedilen fiş silinmez; “Düzelt” onu ters kaydedip
        düzeltilmiş halini girer.
      </PageHead>

      {sp.saved === 'posted' && <Attention>Fiş kaydedildi. <Link href="/ledger/entries">Tüm fişler</Link></Attention>}
      {sp.saved === 'fixed' && (
        <Attention>
          Düzeltilmiş fiş kaydedildi; asıl fiş kendi tarihiyle ters kaydedildi. <Link href="/ledger/entries">Tüm fişler</Link>
        </Attention>
      )}
      {sp.saved === 'reversed' && <Attention>Ters kayıt girildi; asıl fiş yerinde duruyor. <Link href="/ledger/entries">Tüm fişler</Link></Attention>}
      {accounts.length === 0 && (
        <Attention tone="warn">
          Hesap planı yok. Önce <Link href="/ledger/accounts">hesap planını yükleyin</Link>.
        </Attention>
      )}

      <form method="get" action="/app/ledger/entries" style={{ display: 'flex', gap: 8, alignItems: 'end' }}>
        <label>
          <div className="cell-sub">Başlangıç</div>
          <input type="date" name="from" defaultValue={sp.from ?? ''} />
        </label>
        <label>
          <div className="cell-sub">Bitiş</div>
          <input type="date" name="to" defaultValue={sp.to ?? ''} />
        </label>
        <button className="btn" type="submit">Süz</button>
      </form>

      <Card title={`${pg.total} fiş`}>
        <Table columns={['Tarih', 'Hesap', 'Açıklama', 'Borç', 'Alacak']} note="Kayıt yok.">
          {entries.flatMap((e) => [
            <tr key={e.id} className={`entry-head${e.reversed_by ? ' reversed' : ''}`}>
              <td>{trDate(e.date)}</td>
              <td colSpan={2}>
                <strong>{e.description || e.payee || '(açıklamasız)'}</strong>{' '}
                <span className="cell-sub">
                  {SOURCE_LABEL[e.source] ?? e.source}
                  {e.source_ref ? ` · ${e.source_ref}` : ''}
                  {e.payee && e.description ? ` · ${e.payee}` : ''}
                </span>{' '}
                {e.flagged ? <Pill tone="warn">işaretli{e.todo ? `: ${e.todo}` : ''}</Pill> : null}
                {e.reversed_by ? <Pill tone="off">ters kayıtlı</Pill> : null}
                {[...new Map(e.lines.flatMap((l) => { const c = cariOf(l.account); return c ? [[c.id, c] as const] : [] })).values()].map((c) => (
                  <Link key={c.id} className="gb-cari-tag" href={`/customers/statement?id=${c.id}`}>
                    {c.name}
                  </Link>
                ))}
                {!e.reversed_by && !reversals.has(e.id) ? (
                  <span className="gb-entry-actions">
                    <Link className="btn ghost sm" href={href({ p: page, panel: 'fix', fix: e.id })} scroll={false}>
                      Düzelt
                    </Link>
                    <ReverseButton action={reverseEntry.bind(null, e.id)} />
                  </span>
                ) : null}
              </td>
              <td className="num">{kurus(e.total)}</td>
              <td className="num">{kurus(e.total)}</td>
            </tr>,
            ...e.lines.map((l, i) => (
              <tr key={`${e.id}:${i}`} className="entry-lines">
                <td />
                <td className={`mono${l.credit ? ' indent' : ''}`}>{l.account}</td>
                <td>
                  {names.get(l.account) ?? ''}
                  {l.currency && l.currency !== 'TRY' && l.amount !== undefined ? (
                    <div className="cell-sub">
                      {foreign(l.amount, l.currency)}
                      {l.rate ? ` × ${rate(l.rate)}` : ''}
                    </div>
                  ) : null}
                  {l.memo && !l.memo.startsWith('key:') ? <div className="cell-sub">{l.memo}</div> : null}
                </td>
                <td className="num">{kurus(l.debit ?? 0, true)}</td>
                <td className="num">{kurus(l.credit ?? 0, true)}</td>
              </tr>
            )),
          ])}
        </Table>
        <Pager p={pg} href={(n) => href({ p: n > 1 ? String(n) : undefined })} unit="fiş" />
      </Card>
      <EntryPanel
        open={sp.panel === 'new' || !!fixing}
        closeHref={href({ p: page })}
        accounts={postable}
        action={postEntry}
        initial={fixing ? initialOf(fixing, names) : null}
      />
    </div>
  )
}
