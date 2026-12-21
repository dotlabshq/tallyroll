// Ürün ve hizmetler: what the organization sells. The records are catalog-service's: written here
// (Yeni ürün, the edit panel) or by the agent (catalog_create). Each product carries, under its
// `metadata.books`, the revenue account, the KDV rate and the 391 account a sale of it posts to
// (lib/product-books.ts). With the books not open (decision 18) only the KDV rate is asked for and
// shown: the list has no account column and the form no accounts.

import Link from 'next/link'
import { Attention, Card, PageHead, Pill, Table } from '@baseworks/ui'
import type { CatalogClient, Product } from '@baseworks/catalog'
import { requireCtx } from '@/lib/server'
import { booksAreOpen } from '@/lib/books'
import { money, trTime } from '@/lib/format'
import { paginate } from '@/lib/paging'
import { Pager } from '@/components/pager'
import { ProductPanel } from '@/components/product-panel'
import { booksOf, isRevenueAccount, isVatAccount } from '@/lib/product-books'
import { createProduct, deleteProduct, updateProduct } from './actions'

export const dynamic = 'force-dynamic'

/** Every product in the catalog, a service page (at most 500) at a time. */
async function allProducts(catalog: CatalogClient): Promise<Product[]> {
  const out: Product[] = []
  for (let offset = 0; ; offset += 500) {
    const page = await catalog.list({ limit: 500, offset })
    out.push(...page)
    if (page.length < 500) return out
  }
}

const fold = (s: string) => s.toLocaleLowerCase('tr-TR')

export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ q?: string; name?: string; saved?: string; panel?: string; edit?: string; p?: string }> }) {
  const sp = await searchParams
  const ctx = await requireCtx('/app/products')
  const { catalog, ledger } = ctx
  const books = await booksAreOpen(ctx)
  const [all, chart] = await Promise.all([allProducts(catalog), books ? ledger.accounts().catch(() => []) : Promise.resolve([])])
  const q = sp.q?.trim() ? fold(sp.q.trim()) : ''
  const found = q
    ? all.filter((p) => [p.name, p.sku, p.category, p.description].some((s) => s && fold(s).includes(q)))
    : all
  found.sort((a, b) => a.name.localeCompare(b.name, 'tr'))
  const pg = paginate(found, sp.p)
  const names = new Map(chart.map((a) => [a.code, a.name]))
  const revenueAccounts = chart.filter(isRevenueAccount).map((a) => ({ code: a.code, name: a.name }))
  const vatAccounts = chart.filter(isVatAccount).map((a) => ({ code: a.code, name: a.name }))

  // The list's own query, kept when the panel opens and closes.
  const keep = new URLSearchParams({ ...(sp.q ? { q: sp.q } : {}), ...(sp.p && sp.p !== '1' ? { p: sp.p } : {}) })
  const href = (extra: Record<string, string> = {}) => {
    const p = new URLSearchParams(keep)
    for (const [k, v] of Object.entries(extra)) p.set(k, v)
    const s = p.toString()
    return s ? `/products?${s}` : '/products'
  }

  const editing = sp.edit ? await catalog.get(sp.edit).catch(() => null) : null
  const mode = editing ? 'edit' : sp.panel === 'new' ? 'new' : null
  const SAVED: Record<string, string> = { created: 'eklendi', updated: 'kaydedildi', deleted: 'silindi' }

  return (
    <div className="stack">
      <PageHead title="Ürün ve hizmetler">
        {books ? 'Satılan ürün ve hizmetler, gelir ve KDV hesaplarıyla.' : 'Satılan ürün ve hizmetler, KDV oranlarıyla.'} Kayıtlar catalog-service&apos;tedir: buradan ya da
        ajanınızla (<span className="mono">catalog_create</span>) eklenir.
      </PageHead>
      {sp.saved && SAVED[sp.saved] && (
        <Attention>
          <strong>{sp.name || 'Ürün'}</strong> {SAVED[sp.saved]}.
        </Attention>
      )}
      {sp.edit && !editing && <Attention tone="warn">Ürün bulunamadı; silinmiş ya da başka organizasyonda olabilir.</Attention>}
      <form className="gb-filters" method="get" action="/app/products">
        <input name="q" defaultValue={sp.q ?? ''} placeholder="Ad, SKU, kategori" aria-label="Ara" />
        <button className="btn" type="submit">Ara</button>
        <Link className="btn gb-push" href={href({ panel: 'new' })} scroll={false}>Yeni ürün</Link>
      </form>
      <Card title={`${pg.total} kalem`}>
        <Table
          columns={['Ad', 'SKU', 'Kategori', 'Liste fiyatı', ...(books ? ['Gelir hesabı'] : []), 'KDV']}
          note="Katalog boş. “Yeni ürün” ile ekleyin ya da ajanınıza söyleyin: “Sunucu barındırma hizmetini kataloğa ekle.”"
        >
          {pg.rows.map((p) => {
            const b = booksOf(p)
            return (
              <tr key={p.id} className={editing?.id === p.id ? 'gb-row-on' : undefined}>
                <td>
                  <Link href={href({ edit: p.id })} scroll={false}>
                    <strong>{p.name}</strong>
                  </Link>
                  {p.description && <div className="cell-sub">{p.description}</div>}
                </td>
                <td className="mono">{p.sku ?? ''}</td>
                <td>{p.category ?? ''}</td>
                <td className="num">{money(p.price_cents, p.currency)}</td>
                {books && <td>
                  {b.account ? (
                    <>
                      <span className="mono">{b.account}</span>
                      <div className="cell-sub">{names.get(b.account) ?? (chart.length ? <em className="gb-entry-warn">planda yok</em> : null)}</div>
                    </>
                  ) : (
                    <Pill tone="warn">hesap yok</Pill>
                  )}
                </td>}
                <td className="num">
                  {b.vatRate !== null ? `%${b.vatRate}` : ''}
                  {books && b.vatAccount && <div className="cell-sub mono">{b.vatAccount}</div>}
                </td>
              </tr>
            )
          })}
        </Table>
        <Pager
          p={pg}
          href={(n) => {
            const qs = new URLSearchParams(keep)
            qs.delete('p')
            if (n > 1) qs.set('p', String(n))
            const s = qs.toString()
            return s ? `/products?${s}` : '/products'
          }}
          unit="kalem"
        />
      </Card>
      <ProductPanel
        mode={mode}
        closeHref={href()}
        create={createProduct}
        books={books}
        revenueAccounts={revenueAccounts}
        vatAccounts={vatAccounts}
        {...(editing
          ? {
              product: editing,
              update: updateProduct.bind(null, editing.id),
              remove: deleteProduct.bind(null, editing.id, editing.name),
              meta: `${editing.short_id} · eklendi ${trTime(editing.created_at)}${editing.updated_at !== editing.created_at ? `, değişti ${trTime(editing.updated_at)}` : ''}`,
            }
          : {})}
      />
    </div>
  )
}
