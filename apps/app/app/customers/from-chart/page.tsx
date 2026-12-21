// Carileri hesap planından aç: books brought in from elsewhere (for example from Luca) already have
// one sub-account per customer and supplier, but customers-service has no record for them. This
// page lists those sub-accounts not yet tied to a cari, grouped by name (the same company under
// 120, 329 and 340 is one cari), and opens or extends the caris the person ticks.

import Link from 'next/link'
import { Attention, Card, PageHead, Table } from '@baseworks/ui'
import { requireCtx } from '@/lib/server'
import { booksAreOpen } from '@/lib/books'
import { BooksClosed } from '@/components/books-closed'
import { accountsOf, allCaris, CARI_GROUPS, isCariAccount, nameKey, under } from '@/lib/cari'
import { openFromChart } from './actions'

export const dynamic = 'force-dynamic'

const ROLE: Record<string, string> = { customer: 'Müşteri', supplier: 'Tedarikçi', employee: 'Çalışan', partner: 'İş ortağı' }

export interface Group {
  key: string
  name: string
  codes: { code: string; name: string }[]
  roles: string[]
  existing: { id: string; name: string } | null
}

export default async function FromChartPage({ searchParams }: { searchParams: Promise<{ done?: string; opened?: string; linked?: string }> }) {
  const sp = await searchParams
  const ctx = await requireCtx('/app/customers/from-chart')
  if (!(await booksAreOpen(ctx)))
    return (
      <BooksClosed title="Hesap planından aç">
        Bu ekran hesap planındaki cari alt hesaplarından cari açar; hesap planı yüklenmeden açacak bir şeyi yok.
      </BooksClosed>
    )
  const { customers, ledger } = ctx
  const [chart, caris] = await Promise.all([ledger.accounts(), allCaris(customers)])
  const taken = caris.flatMap((c) => accountsOf(c))
  // Sub-accounts only: a bare 121 or 336 with nothing under it is the group itself, not a cari.
  const free = chart.filter((a) => a.postable && a.code.includes('.') && isCariAccount(a.code) && !taken.some((t) => under(a.code, t)))

  const byKey = new Map(caris.map((c) => [nameKey(c.name), c]))
  const groups = new Map<string, Group>()
  for (const a of free) {
    const key = nameKey(a.name) || a.code
    const g = groups.get(key) ?? { key, name: a.name, codes: [], roles: [], existing: null }
    g.codes.push({ code: a.code, name: a.name })
    const role = CARI_GROUPS[a.code.split('.')[0]!]!.role
    if (!g.roles.includes(role)) g.roles.push(role)
    // The name from 120 / 320 when there is one: those are the trading accounts.
    if (/^(120|320)\./.test(a.code)) g.name = a.name
    const ex = byKey.get(key)
    g.existing = ex ? { id: ex.id, name: ex.name } : null
    groups.set(key, g)
  }
  const list = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'tr'))
  // Waiting-room and personnel accounts are left unticked: rarely a cari of their own.
  const tick = (g: Group) => !g.codes.every((c) => /\.999$/.test(c.code)) && !g.roles.every((r) => r === 'employee')

  return (
    <div className="stack">
      <PageHead title="Carileri hesap planından aç">
        Hesap planında cari alt hesabı olup henüz bir cariye bağlanmamış hesaplar, adlarına göre gruplu. İşaretlediklerinize
        cari açılır (ya da adı tutan cariye eklenir) ve hesapları bağlanır; ekstreleri hemen görünür.
      </PageHead>
      {sp.done && (
        <Attention>
          {sp.opened ?? 0} cari açıldı, {sp.linked ?? 0} cariye hesap eklendi. <Link href="/customers">Carilere git</Link>
        </Attention>
      )}
      {list.length === 0 ? (
        <Attention>Bağlanmamış cari hesabı yok: 120, 320, 329, 340… altındaki her hesap bir cariye bağlı.</Attention>
      ) : (
        <form action={openFromChart}>
          <Card title={`${list.length} grup, ${free.length} hesap`}>
            <Table columns={['', 'Cari adı', 'Hesaplar', 'Rol', 'Ne olacak']}>
              {list.map((g, i) => (
                <tr key={g.key}>
                  <td>
                    <input type="checkbox" name="pick" value={String(i)} defaultChecked={tick(g)} aria-label={`${g.name} seç`} />
                    <input type="hidden" name={`g${i}`} value={JSON.stringify({ codes: g.codes.map((c) => c.code), roles: g.roles, existing: g.existing?.id ?? null })} />
                  </td>
                  <td>
                    {g.existing ? (
                      <strong>{g.existing.name}</strong>
                    ) : (
                      <input name={`n${i}`} defaultValue={g.name} aria-label="Cari adı" style={{ width: '100%' }} />
                    )}
                  </td>
                  <td className="cell-sub">
                    {g.codes.map((c) => (
                      <div key={c.code}>
                        <span className="mono">{c.code}</span> {c.name !== g.name ? c.name : ''}
                      </div>
                    ))}
                  </td>
                  <td>{g.roles.map((r) => ROLE[r] ?? r).join(', ')}</td>
                  <td className="cell-sub">{g.existing ? 'Mevcut cariye eklenir' : 'Yeni cari'}</td>
                </tr>
              ))}
            </Table>
            <p className="gb-push" style={{ marginTop: 12 }}>
              <button className="btn" type="submit">
                İşaretlileri aç
              </button>
            </p>
          </Card>
          <p className="cell-sub">
            Gruplama adın ilk iki anlamlı kelimesine bakar; yanlış birleşen ya da ayrılan olursa sonra carinin panelindeki
            “Cari hesapları” alanından düzeltilir. {CARI_GROUPS['120']!.name}, {CARI_GROUPS['320']!.name}, avanslar ve diğer
            ticari alacak/borç hesapları listelenir.
          </p>
        </form>
      )}
    </div>
  )
}
