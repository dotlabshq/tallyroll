// Cariler: the organization's customers and suppliers, from customers-service (the realm's
// contact directory). The records are customers-service's: written here (Yeni cari, the cari's
// page), by the agent (customers_create, customers_update) or by any other product in the realm.
// With the books open each cari shows its balance over its linked accounts and links to its
// statement; with them not open (decision 18) the list and the panel are the directory alone.

import Link from 'next/link'
import { Attention, Card, PageHead, Pill, Table } from '@baseworks/ui'
import type { CustomerRole } from '@baseworks/customers'
import { requireCtx } from '@/lib/server'
import { booksAreOpen } from '@/lib/books'
import { kurus, money, trTime } from '@/lib/format'
import { accountsOf, allCaris, cariBalance, isCariAccount, type Balances } from '@/lib/cari'
import { paginate } from '@/lib/paging'
import { Pager } from '@/components/pager'
import { ContactPanel, type InvoiceLine } from '@/components/contact-panel'
import { archiveContact, createContact, restoreContact, updateContact } from './actions'

export const dynamic = 'force-dynamic'

const ROLE: Record<string, string> = {
  customer: 'Müşteri',
  supplier: 'Tedarikçi',
  employee: 'Çalışan',
  partner: 'İş ortağı',
}

export default async function ContactsPage({ searchParams }: { searchParams: Promise<{ role?: string; q?: string; archived?: string; name?: string; saved?: string; panel?: string; edit?: string; p?: string }> }) {
  const sp = await searchParams
  const ctx = await requireCtx('/app/customers')
  const { customers, invoice, ledger } = ctx
  const role = sp.role && sp.role in ROLE ? (sp.role as CustomerRole) : undefined
  const books = await booksAreOpen(ctx)
  const [found, chart, tb] = await Promise.all([
    allCaris(customers, { ...(role ? { role } : {}), ...(sp.q ? { q: sp.q } : {}) }),
    books ? ledger.accounts().catch(() => []) : Promise.resolve([]),
    books ? ledger.trialBalance().catch(() => null) : Promise.resolve(null),
  ])
  found.sort((a, b) => a.name.localeCompare(b.name, 'tr'))
  const pg = paginate(found, sp.p)
  const list = pg.rows
  const balances: Balances = new Map((tb?.rows ?? []).map((r) => [r.code, r.debit_balance - r.credit_balance]))
  const cariAccounts = chart.filter((a) => a.postable && isCariAccount(a.code)).map((a) => ({ code: a.code, name: a.name }))
  /** "1.234,56 B" / "1.234,56 A": debit or credit balance, as a cari statement says it. */
  const side = (n: number) => (n === 0 ? '0,00' : `${kurus(Math.abs(n))} ${n > 0 ? 'B' : 'A'}`)
  const title = role ? `${ROLE[role]}ler` : 'Cariler'

  // The list's own query, kept when the panel opens and closes.
  const keep = new URLSearchParams({ ...(role ? { role } : {}), ...(sp.q ? { q: sp.q } : {}), ...(sp.p && sp.p !== '1' ? { p: sp.p } : {}) })
  const href = (extra: Record<string, string> = {}) => {
    const p = new URLSearchParams(keep)
    for (const [k, v] of Object.entries(extra)) p.set(k, v)
    const s = p.toString()
    return s ? `/customers?${s}` : '/customers'
  }

  // The panel: a new cari, or the one being edited with its invoices.
  const editing = sp.edit ? await customers.get(sp.edit).catch(() => null) : null
  const mode = editing ? 'edit' : sp.panel === 'new' ? 'new' : null
  const invoices: InvoiceLine[] = editing
    ? (await invoice.list({ limit: 500 }).catch(() => []))
        .filter((i) => i.customer_id === editing.id)
        .map((i) => ({
          id: i.id,
          number: i.number,
          number_text: i.number_text,
          status: i.status,
          due: i.due_at ? `vade ${trTime(i.due_at)}` : '',
          total: money(i.total_cents, i.currency),
          balance: money(i.balance_cents, i.currency),
        }))
    : []
  const SAVED: Record<string, string> = { created: 'eklendi', updated: 'kaydedildi', restored: 'arşivden geri alındı' }

  return (
    <div className="stack">
      <PageHead title={title}>
        Müşteriler ve tedarikçiler. Kayıtlar realm&apos;in ortak cari rehberindedir (customers-service): buradan ya da
        ajanınızla (<span className="mono">customers_create</span>) eklenir.
      </PageHead>
      {sp.saved && SAVED[sp.saved] && (
        <Attention>
          <strong>{sp.name || 'Cari'}</strong> {SAVED[sp.saved]}.
        </Attention>
      )}
      {sp.edit && !editing && <Attention tone="warn">Cari bulunamadı; arşivlenmiş ya da başka organizasyonda olabilir.</Attention>}
      {sp.archived && (
        <Attention tone="warn">
          <form action={restoreContact.bind(null, sp.archived)} className="gb-inline-form">
            <span>
              <strong>{sp.name || 'Cari'}</strong> arşivlendi.
            </span>
            <button className="btn ghost sm" type="submit">Geri al</button>
          </form>
        </Attention>
      )}
      <form className="gb-filters" method="get" action="/app/customers">
        {role && <input type="hidden" name="role" value={role} />}
        <input name="q" defaultValue={sp.q ?? ''} placeholder="Ad, e-posta, vergi no" aria-label="Ara" />
        <button className="btn" type="submit">Ara</button>
        <Link className="btn gb-push" href={href({ panel: 'new' })} scroll={false}>Yeni cari</Link>
        <span className="cell-sub gb-filters-links">
          <Link href="/customers">Tümü</Link> · <Link href="/customers?role=customer">Müşteriler</Link> ·{' '}
          <Link href="/customers?role=supplier">Tedarikçiler</Link>
        </span>
      </form>
      <Card title={`${pg.total} cari`}>
        <Table
          columns={['Ad', 'Rol', 'Vergi no', 'E-posta', 'Telefon', ...(books ? ['Bakiye (TL)'] : []), 'Eklendi']}
          note="Henüz cari yok. “Yeni cari” ile ekleyin ya da ajanınıza söyleyin: “Acme Ltd.'yi müşteri olarak ekle.”"
        >
          {list.map((c) => (
            <tr key={c.id} className={editing?.id === c.id ? 'gb-row-on' : undefined}>
              <td>
                <Link href={href({ edit: c.id })} scroll={false}>
                  <strong>{c.name}</strong>
                </Link>
                <div className="cell-sub">{c.kind === 'person' ? 'Kişi' : 'Şirket'} · {c.short_id}</div>
              </td>
              <td>
                {c.roles.length
                  ? c.roles.map((r) => (
                      <Pill key={r} tone={r === 'supplier' ? 'warn' : 'neutral'}>
                        {ROLE[r] ?? r}
                      </Pill>
                    ))
                  : null}
              </td>
              <td className="mono">{c.tax_id ?? ''}</td>
              <td>{c.email ?? ''}</td>
              <td>{c.phone ?? ''}</td>
              {books && <td className="num">
                {accountsOf(c).length ? (
                  <Link href={`/customers/statement?id=${c.id}`} title="Ekstre">
                    {side(cariBalance(c, balances))}
                  </Link>
                ) : (
                  <span className="cell-sub">hesap yok</span>
                )}
              </td>}
              <td>{trTime(c.created_at)}</td>
            </tr>
          ))}
        </Table>
        <Pager
          p={pg}
          href={(n) => {
            const q = new URLSearchParams(keep)
            q.delete('p')
            if (n > 1) q.set('p', String(n))
            const s = q.toString()
            return s ? `/customers?${s}` : '/customers'
          }}
          unit="cari"
        />
      </Card>
      <ContactPanel
        accounts={cariAccounts}
        books={books}
        {...(books && editing && accountsOf(editing).length ? { balance: `${side(cariBalance(editing, balances))} TL` } : {})}
        mode={mode}
        closeHref={href()}
        create={createContact}
        {...(editing
          ? {
              customer: editing,
              invoices,
              update: updateContact.bind(null, editing.id),
              archive: archiveContact.bind(null, editing.id, editing.name),
              meta: `${editing.kind === 'person' ? 'Kişi' : 'Şirket'} · ${editing.short_id} · eklendi ${trTime(editing.created_at)}${editing.updated_at !== editing.created_at ? `, değişti ${trTime(editing.updated_at)}` : ''}`,
            }
          : {})}
      />
    </div>
  )
}
