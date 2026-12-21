// Raporlar: yevmiye (default), bilanço (`?r=bs`), gelir tablosu (`?r=is`), KDV (`?r=vat`) and kebir
// for one account (`?r=ledger&account=`, `&currency=USD` for a currency account in dollars).

import Link from 'next/link'
import { Card, CardBody, KeyValue, PageHead, Pill, Table } from '@baseworks/ui'
import type { BalanceSheetClass } from '@baseworks/ledger'
import { requireCtx } from '@/lib/server'
import { booksAreOpen } from '@/lib/books'
import { BooksClosed } from '@/components/books-closed'
import { currencyBalances, foreign, kurus, rate, trDate } from '@/lib/format'
import { paginate } from '@/lib/paging'
import { Pager } from '@/components/pager'

export const dynamic = 'force-dynamic'

type SP = { r?: string; account?: string; currency?: string; from?: string; to?: string; date?: string; p?: string }

const TABS: Array<[string, string]> = [
  ['/ledger/reports', 'Yevmiye'],
  ['/ledger/reports?r=bs', 'Bilanço'],
  ['/ledger/reports?r=is', 'Gelir tablosu'],
  ['/ledger/reports?r=vat', 'KDV'],
]

function Tabs() {
  return (
    <div style={{ display: 'flex', gap: 12 }}>
      {TABS.map(([href, label]) => (
        <Link key={href} href={href}>
          {label}
        </Link>
      ))}
    </div>
  )
}

function Side({ title, total, classes }: { title: string; total: number; classes: BalanceSheetClass[] }) {
  return (
    <Card title={`${title}: ${kurus(total)} TL`}>
      <Table columns={['Kod', 'Ad', 'Tutar']}>
        {classes.flatMap((k) => [
          <tr key={k.code} className="entry-head">
            <td className="mono">{k.code}</td>
            <td>
              <strong>{k.name}</strong>
            </td>
            <td className="num">
              <strong>{kurus(k.amount)}</strong>
            </td>
          </tr>,
          ...k.groups.flatMap((g) => [
            <tr key={`${k.code}:${g.code}`}>
              <td className="mono">{g.code}</td>
              <td>{g.name}</td>
              <td className="num">{kurus(g.amount)}</td>
            </tr>,
            ...g.accounts.map((a) => (
              <tr key={`${k.code}:${g.code}:${a.code}`} className="entry-lines">
                <td className="mono indent">
                  <Link href={`/ledger/reports?r=ledger&account=${a.code}`}>{a.code}</Link>
                </td>
                <td>
                  {a.name}
                  {a.currency_balances ? <div className="cell-sub">{currencyBalances(a.currency_balances)}</div> : null}
                </td>
                <td className="num">{kurus(a.amount)}</td>
              </tr>
            )),
          ]),
        ])}
      </Table>
    </Card>
  )
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams
  const ctx = await requireCtx('/app/ledger/reports')
  if (!(await booksAreOpen(ctx))) return <BooksClosed title="Raporlar" />
  const { ledger } = ctx
  const range = { ...(sp.from ? { from: sp.from } : {}), ...(sp.to ? { to: sp.to } : {}) }

  if (sp.r === 'ledger' && sp.account) {
    const [acc, book] = await Promise.all([
      ledger.account(sp.account).catch(() => null),
      ledger.accountLedger(sp.account, { ...range, ...(sp.currency ? { currency: sp.currency } : {}) }),
    ])
    const inForeign = Boolean(sp.currency && sp.currency !== 'TRY')
    const unit = inForeign ? sp.currency! : 'TL'
    const fmt = (n: number, blank = false) => (blank && n === 0 ? '' : inForeign ? foreign(n, sp.currency!).replace(` ${sp.currency}`, '') : kurus(n, blank))
    // Book order, a hundred movements a page; the first page carries the brought-forward line.
    const kp = paginate(book.rows, sp.p, 100)
    const kHref = (n: number) => {
      const q = new URLSearchParams(Object.entries({ r: 'ledger', account: sp.account, currency: sp.currency, from: sp.from, to: sp.to }).filter((e): e is [string, string] => !!e[1]))
      if (n > 1) q.set('p', String(n))
      return `/ledger/reports?${q}`
    }
    const carried = kp.page > 1 ? book.rows[kp.first - 2]!.balance : book.opening
    return (
      <div className="stack">
        <PageHead title={`Kebir: ${sp.account} ${acc?.name ?? ''}`} actions={<Tabs />}>
          Hesabın hareketleri ve her hareketten sonraki bakiye (borç artı), {unit}.{' '}
          {acc?.currency && acc.currency !== 'TRY' ? (
            inForeign ? (
              <Link href={`/ledger/reports?r=ledger&account=${sp.account}`}>TL olarak göster</Link>
            ) : (
              <Link href={`/ledger/reports?r=ledger&account=${sp.account}&currency=${acc.currency}`}>{acc.currency} olarak göster</Link>
            )
          ) : null}
        </PageHead>
        <Card title={`Kapanış bakiyesi ${fmt(book.closing)} ${unit}`}>
          <Table columns={['Tarih', 'Belge', 'Açıklama', 'Borç', 'Alacak', 'Bakiye']} note="Hareket yok.">
            {carried ? (
              <tr className="entry-lines">
                <td />
                <td />
                <td>
                  <em>{kp.page > 1 ? 'Önceki sayfadan devreden' : 'Devreden bakiye'}</em>
                </td>
                <td />
                <td />
                <td className="num">{fmt(carried)}</td>
              </tr>
            ) : null}
            {kp.rows.map((r, i) => (
              <tr key={i}>
                <td>{trDate(r.date)}</td>
                <td className="mono cell-sub">{r.ref.length > 24 ? `${r.ref.slice(0, 12)}…` : r.ref}</td>
                <td>
                  {r.description}
                  {!inForeign && r.currency && r.currency !== 'TRY' && r.amount !== undefined ? (
                    <div className="cell-sub">
                      {foreign(r.amount, r.currency)}
                      {r.rate ? ` × ${rate(r.rate)}` : ''}
                    </div>
                  ) : null}
                </td>
                <td className="num">{fmt(r.debit, true)}</td>
                <td className="num">{fmt(r.credit, true)}</td>
                <td className="num">{fmt(r.balance)}</td>
              </tr>
            ))}
          </Table>
          <Pager p={kp} href={kHref} unit="hareket" />
        </Card>
      </div>
    )
  }

  if (sp.r === 'bs') {
    const bs = await ledger.balanceSheet(sp.date ? { date: sp.date } : {})
    return (
      <div className="stack">
        <PageHead title={`Bilanço${bs.date ? `: ${trDate(bs.date)}` : ''}`} actions={<Tabs />}>
          Aktif ve pasif, TL. Dönem sonucu (henüz 590/591&apos;e kapatılmamış 6 ve 7. sınıflar):{' '}
          <strong>{kurus(bs.current_result)} TL</strong>. {bs.balanced ? <Pill tone="ok">dengede</Pill> : <Pill tone="crit">dengesiz</Pill>}
        </PageHead>
        <Side title="Aktif" total={bs.assets.total} classes={bs.assets.classes} />
        <Side title="Pasif" total={bs.liabilities.total} classes={bs.liabilities.classes} />
      </div>
    )
  }

  if (sp.r === 'is') {
    const is = await ledger.incomeStatement(range)
    return (
      <div className="stack">
        <PageHead title="Gelir tablosu" actions={<Tabs />}>
          Tekdüzen gelir tablosu, TL.
        </PageHead>
        <Card>
          <Table columns={['', 'Kalem', 'Tutar']}>
            {is.lines.map((l) => (
              <tr key={l.key}>
                <td className="mono">{l.key}</td>
                <td>
                  {l.label}
                  {l.accounts.length ? (
                    <div className="cell-sub">{l.accounts.map((a) => `${a.code} ${a.name}`).join(' · ')}</div>
                  ) : null}
                </td>
                <td className="num">{kurus(l.amount, true)}</td>
              </tr>
            ))}
            <tr className="totals">
              <td colSpan={2}>Dönem net kârı veya zararı</td>
              <td className="num">{kurus(is.subtotals.net_profit)}</td>
            </tr>
          </Table>
        </Card>
        <Card>
          <CardBody style={{ padding: '4px 18px' }}>
            <KeyValue label="Net satışlar">{kurus(is.subtotals.net_sales)} TL</KeyValue>
            <KeyValue label="Brüt satış kârı">{kurus(is.subtotals.gross_profit)} TL</KeyValue>
            <KeyValue label="Faaliyet kârı">{kurus(is.subtotals.operating_profit)} TL</KeyValue>
            <KeyValue label="Olağan kâr">{kurus(is.subtotals.ordinary_profit)} TL</KeyValue>
            <KeyValue label="Vergi öncesi kâr">{kurus(is.subtotals.profit_before_tax)} TL</KeyValue>
          </CardBody>
        </Card>
      </div>
    )
  }

  if (sp.r === 'vat') {
    const vat = await ledger.vat(range)
    return (
      <div className="stack">
        <PageHead title="KDV özeti" actions={<Tabs />}>
          391 hesaplanan, 191 indirilecek KDV.
        </PageHead>
        <Card>
          <CardBody style={{ padding: '4px 18px' }}>
            <KeyValue label="Hesaplanan KDV (391)">{kurus(vat.output)} TL</KeyValue>
            <KeyValue label="İndirilecek KDV (191)">{kurus(vat.input)} TL</KeyValue>
            <KeyValue label="Ödenecek KDV">{kurus(vat.payable)} TL</KeyValue>
            <KeyValue label="KDV ayrılmamış fiş">{vat.unsplit_entries}</KeyValue>
          </CardBody>
        </Card>
      </div>
    )
  }

  // Fifty fişler a page: the rows are lines, so they are grouped by the entry's number first.
  const all = await ledger.journal(range)
  const groups: (typeof all)[] = []
  for (const r of all) {
    const g = groups.at(-1)
    if (g && g[0]!.no === r.no) g.push(r)
    else groups.push([r])
  }
  const pg = paginate(groups, sp.p)
  const rows = pg.rows.flat()
  const first = (i: number) => i === 0 || rows[i - 1]!.no !== rows[i]!.no
  const pageHref = (n: number) => {
    const q = new URLSearchParams(Object.entries({ from: sp.from, to: sp.to }).filter((e): e is [string, string] => !!e[1]))
    if (n > 1) q.set('p', String(n))
    const s = q.toString()
    return s ? `/ledger/reports?${s}` : '/ledger/reports'
  }
  return (
    <div className="stack">
      <PageHead title="Yevmiye defteri" actions={<Tabs />}>
        Yıl içinde numaralı fişler; numara dönem kapanınca kesinleşir (<em>geçici</em> olanlar değişebilir).
      </PageHead>
      <Card>
        <Table columns={['No', 'Tarih', 'Hesap', 'Ad', 'Açıklama', 'Borç', 'Alacak']} note="Kayıt yok.">
          {rows.map((r, i) => (
            <tr key={i} className={first(i) ? 'entry-head' : 'entry-lines'}>
              <td>
                {first(i) ? (
                  <>
                    {r.no}
                    {r.provisional ? <div className="cell-sub">geçici</div> : null}
                  </>
                ) : (
                  ''
                )}
              </td>
              <td>{first(i) ? trDate(r.date) : ''}</td>
              <td className={`mono${r.credit ? ' indent' : ''}`}>{r.account}</td>
              <td>{r.name}</td>
              <td>
                {r.description}
                {r.currency && r.currency !== 'TRY' && r.amount !== undefined ? (
                  <div className="cell-sub">
                    {foreign(r.amount, r.currency)}
                    {r.rate ? ` × ${rate(r.rate)}` : ''}
                  </div>
                ) : null}
              </td>
              <td className="num">{kurus(r.debit, true)}</td>
              <td className="num">{kurus(r.credit, true)}</td>
            </tr>
          ))}
        </Table>
        <Pager p={pg} href={pageHref} unit="fiş" />
      </Card>
    </div>
  )
}
