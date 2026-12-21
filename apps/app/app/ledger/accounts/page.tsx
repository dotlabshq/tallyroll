// Hesap planı: the organization's chart of accounts. Opening the books (the standard THP chart
// from ledger-service plus tallyroll's starting sub-accounts) is a person's step: the chart decides
// what may be posted, so it is a button here and not an agent tool. The accountant also opens
// sub-accounts of their own and renames accounts here (`?add=<code>`, `?edit=<code>`, plain forms);
// ledger-service cannot delete an account or change its code (lib/chart-edit.ts).

import Link from 'next/link'
import { Attention, Card, PageHead, Pill, Table } from '@baseworks/ui'
import { requireCtx } from '@/lib/server'
import { booksAreOpen } from '@/lib/books'
import { BooksClosed } from '@/components/books-closed'
import { ACCOUNT_CURRENCIES, nextChildCode } from '@/lib/chart-edit'
import { addAccount, openBooks, removeAccount, renameAccount } from './actions'

export const dynamic = 'force-dynamic'

type Search = { all?: string; q?: string; add?: string; edit?: string; err?: string; done?: string; at?: string }

const fold = (t: string) => t.toLocaleLowerCase('tr-TR')

export default async function AccountsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams
  const ctx = await requireCtx('/app/ledger/accounts')
  if (!(await booksAreOpen(ctx))) return <BooksClosed title="Hesap planı" />
  const { ledger } = ctx
  const accounts = await ledger.accounts()
  const q = (sp.q ?? '').trim()
  const shown = accounts.filter(
    (a) => (sp.all || q || a.postable || a.code === sp.add || a.code === sp.edit) && (!q || a.code.startsWith(q) || fold(a.name).includes(fold(q))),
  )
  const link = (extra: Record<string, string>) => {
    const p = new URLSearchParams()
    if (sp.all) p.set('all', '1')
    if (q) p.set('q', q)
    for (const [k, v] of Object.entries(extra)) p.set(k, v)
    // In-app links (no basePath: Next adds it) that keep the scroll and land on the row.
    const code = extra['add'] ?? extra['edit'] ?? extra['at']
    return `/ledger/accounts?${p}${code ? `#acc-${code}` : ''}`
  }
  const err = sp.err && sp.err !== 'confirm' ? sp.err : null

  return (
    <div className="stack">
      <PageHead
        title="Hesap planı"
        actions={
          <form action={openBooks}>
            <button className="btn primary" type="submit">
              {accounts.length ? 'Standart planı yeniden uygula' : 'Defteri aç: THP standart planı'}
            </button>
          </form>
        }
      >
        Tekdüzen Hesap Planı (ledger-service&apos;in standart planı) ve tallyroll&apos;ın başlangıç alt hesapları: TL ve USD
        kasa/banka, askı hesapları. Yeniden uygulamak hiçbir hesabı silmez ya da yeniden adlandırmaz.{' '}
        {sp.all ? <Link href="/ledger/accounts">Yalnız kayıt yapılabilenler</Link> : <Link href="/ledger/accounts?all=1">Tüm hesaplar</Link>}
      </PageHead>

      {sp.done && <Attention>{sp.done}</Attention>}
      {err && <Attention tone="warn">{err}</Attention>}

      <form method="get" action="/app/ledger/accounts" style={{ display: 'flex', gap: 8, alignItems: 'end' }}>
        {sp.all && <input type="hidden" name="all" value="1" />}
        <label>
          <div className="cell-sub">Kod ya da ad</div>
          <input name="q" defaultValue={q} placeholder="örn. 102 ya da Hetzner" />
        </label>
        <button className="btn" type="submit">Ara</button>
        {q && <Link href={sp.all ? '/ledger/accounts?all=1' : '/ledger/accounts'}>Temizle</Link>}
      </form>

      <Card title={`${shown.length} / ${accounts.length} hesap`}>
        <Table columns={['Kod', 'Ad', 'Sınıf', 'Para birimi', '', '']} note="Hesap planı boş. Yukarıdaki düğmeyle defteri açın.">
          {shown.flatMap((a) => {
            const row = (
              <tr key={a.code} id={`acc-${a.code}`} className={sp.at === a.code ? 'gb-row-at' : undefined}>
                <td className={`mono${a.code.includes('.') ? ' indent' : ''}`}>{a.code}</td>
                <td>{a.name}</td>
                <td>{a.class}</td>
                <td>{a.currency ?? <span className="cell-sub">herhangi</span>}</td>
                <td>{a.postable ? <Pill tone="ok">kayıt yapılabilir</Pill> : <Pill tone="neutral">toplam</Pill>}</td>
                <td className="cell-sub" style={{ whiteSpace: 'nowrap' }}>
                  <Link href={link({ add: a.code })} scroll={false}>Alt hesap ekle</Link> · <Link href={link({ edit: a.code })} scroll={false}>Düzenle</Link>
                </td>
              </tr>
            )
            if (sp.add === a.code) {
              const suggested = nextChildCode(accounts, a.code)
              return [
                row,
                <tr key={`${a.code}-add`} className="entry-lines">
                  <td colSpan={6}>
                    <form action={addAccount} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
                      <input type="hidden" name="parent" value={a.code} />
                      {q && <input type="hidden" name="q" value={q} />}
                      <label>
                        <div className="cell-sub">Yeni hesabın kodu</div>
                        <input name="code" defaultValue={suggested} className="mono" required style={{ width: 170 }} />
                      </label>
                      <label style={{ flex: 1, minWidth: 220 }}>
                        <div className="cell-sub">Adı</div>
                        <input name="name" required maxLength={120} style={{ width: '100%' }} autoFocus />
                      </label>
                      <label>
                        <div className="cell-sub">Para birimi</div>
                        <select name="currency" defaultValue="">
                          <option value="">Herhangi (TL, USD, EUR)</option>
                          {ACCOUNT_CURRENCIES.map((c) => <option key={c} value={c}>Yalnız {c}</option>)}
                        </select>
                      </label>
                      {sp.err === 'confirm' && (
                        <label className="cell-sub" style={{ flexBasis: '100%' }}>
                          <input type="checkbox" name="confirm" value="1" required /> {a.code} hesabında kayıt var. Altına hesap açılınca{' '}
                          {a.code} artık kayıt almaz, yeni kayıtlar alt hesaplara yazılır; mevcut kayıtlar yerinde kalır. Anladım, aç.
                        </label>
                      )}
                      <button className="btn primary" type="submit">Aç</button>
                      <Link href={link({ at: a.code })} scroll={false}>Vazgeç</Link>
                    </form>
                    <p className="cell-sub" style={{ margin: '6px 0 0' }}>
                      Para birimi için çoğu zaman &quot;Herhangi&quot; doğru seçimdir: hesap her para biriminde kayıt alır. Bir para birimi
                      seçerseniz hesap yalnız onu kabul eder ve bu sonradan &quot;Herhangi&quot;ye geri alınamaz. Kodu sonradan
                      değiştirilemez; adı değiştirilebilir, kayıt almadıysa Düzenle&apos;den silinebilir.
                    </p>
                  </td>
                </tr>,
              ]
            }
            if (sp.edit === a.code) {
              return [
                row,
                <tr key={`${a.code}-edit`} className="entry-lines">
                  <td colSpan={6}>
                    <form action={renameAccount} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
                      <input type="hidden" name="code" value={a.code} />
                      {q && <input type="hidden" name="q" value={q} />}
                      <label style={{ flex: 1, minWidth: 220 }}>
                        <div className="cell-sub">{a.code}: adı</div>
                        <input name="name" required maxLength={120} defaultValue={a.name} style={{ width: '100%' }} autoFocus />
                      </label>
                      <label>
                        <div className="cell-sub">Para birimi</div>
                        <select name="currency" defaultValue={a.currency ?? ''}>
                          {!a.currency && <option value="">Herhangi (TL, USD, EUR)</option>}
                          {ACCOUNT_CURRENCIES.map((c) => <option key={c} value={c}>Yalnız {c}</option>)}
                        </select>
                      </label>
                      <button className="btn primary" type="submit">Kaydet</button>
                      <Link href={link({ at: a.code })} scroll={false}>Vazgeç</Link>
                    </form>
                    <p className="cell-sub" style={{ margin: '6px 0 0' }}>
                      {a.currency
                        ? `Bu hesap yalnız ${a.currency} kabul ediyor. Kayıt yapılmadıysa başka bir para birimine çevrilebilir, ama "Herhangi"ye geri alınamaz (ledger-service). Her para birimini alacak bir hesap gerekiyorsa aynı grubun altında "Herhangi" bir alt hesap açın.`
                        : 'Bir para birimi seçerseniz hesap yalnız onu kabul eder ve bu geri alınamaz.'}{' '}
                      Kodu değiştirilemez.
                    </p>
                    {!accounts.some((o) => o.code.startsWith(`${a.code}.`)) && (
                      <form action={removeAccount} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 10 }}>
                        <input type="hidden" name="code" value={a.code} />
                        {q && <input type="hidden" name="q" value={q} />}
                        <label className="cell-sub">
                          <input type="checkbox" name="confirm" value="1" required /> {a.code} {a.name} hesabını sil. Yalnız hiç kayıt almamış,
                          alt hesabı olmayan ve hiçbir cariye ya da ürüne bağlı olmayan hesap silinir.
                        </label>
                        <button className="btn danger" type="submit">Hesabı sil</button>
                      </form>
                    )}
                  </td>
                </tr>,
              ]
            }
            return [row]
          })}
        </Table>
      </Card>
    </div>
  )
}
