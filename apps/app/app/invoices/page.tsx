// Faturalar: the organization's invoices, from invoice-service, and whether each is in the books.
// An invoice is its own record (draft → finalized with a number → paid, or void). A sale recorded
// here (Yeni satış) or by the agent (tallyroll_record_sale) is the invoice and its entry
// (120 / 600 / 391) in one step, through @tallyroll/flows (decision 16). An invoice raised any
// other way has no entry until someone posts it: the list says so per row ("defterde yok"), and
// "Deftere işlenmemiş faturalar" lists them with what each needs, with the button that posts it.
// With the organization's books not open (decision 18) a sale is its invoice alone and nothing is
// posted: no Fiş column, no unposted card; once the books are opened those invoices show up there.

import Link from 'next/link'
import { Attention, Card, PageHead, Pill, Stats, Stat, Table, type PillTone } from '@baseworks/ui'
import type { Invoice, InvoiceClient } from '@baseworks/invoice'
import type { Product, CatalogClient } from '@baseworks/catalog'
import { invoiceNo, hasBlocking, readBillingLine, saleEntryId, unpostedInvoices, type ChartAccount, type CustomerLike, type InvoiceLike, type ProblemCode, type ProductLike, type UnpostedInvoice } from '@tallyroll/flows'
import { requireCtx } from '@/lib/server'
import { booksAreOpen } from '@/lib/books'
import { money, trTime } from '@/lib/format'
import { allCaris } from '@/lib/cari'
import { entryHref, flowClients } from '@/lib/flows'
import { blocking, problemText, warnings } from '@/lib/flow-text'
import { paginate, PAGE } from '@/lib/paging'
import { Pager } from '@/components/pager'
import { SalePanel, type SaleCustomer } from '@/components/sale-panel'
import { PostButton, PostPanel } from '@/components/sale-post'
import { postInvoiceAction, recordSaleAction } from './actions'
import './invoices.css'

export const dynamic = 'force-dynamic'

const STATUS: Record<string, { label: string; tone: PillTone }> = {
  draft: { label: 'Taslak', tone: 'neutral' },
  finalized: { label: 'Kesildi', tone: 'warn' },
  paid: { label: 'Ödendi', tone: 'ok' },
  void: { label: 'İptal', tone: 'crit' },
}

/** invoice-service answers at most this many invoices a call. */
const SERVICE_PAGE = 200
/** How many unposted invoices the card shows before "Tümünü göster". */
const UNPOSTED_SHOWN = 10

/** Every invoice (of a status), a service page at a time, newest first as the service gives them. */
async function allInvoices(invoice: InvoiceClient, status?: string): Promise<Invoice[]> {
  const out: Invoice[] = []
  for (let offset = 0; ; offset += SERVICE_PAGE) {
    const page = await invoice.list({ limit: SERVICE_PAGE, offset, ...(status ? { status } : {}) })
    out.push(...page)
    if (page.length < SERVICE_PAGE) return out
  }
}

async function allProducts(catalog: CatalogClient): Promise<Product[]> {
  const out: Product[] = []
  for (let offset = 0; ; offset += 500) {
    const page = await catalog.list({ limit: 500, offset })
    out.push(...page)
    if (page.length < 500) return out
  }
}

/** The slice of a record the planners read, so the browser gets no more than it needs. */
const customerLike = (c: { id: string; name: string; metadata: Record<string, unknown> | null }): CustomerLike => ({ id: c.id, name: c.name, metadata: c.metadata ?? {} })
const productLike = (p: Product): ProductLike => ({ id: p.id, name: p.name, sku: p.sku ?? null, price_cents: p.price_cents, currency: p.currency, metadata: p.metadata ?? {} })
const invoiceLike = (i: InvoiceLike): InvoiceLike => ({
  id: i.id, number: i.number, number_text: i.number_text, status: i.status, customer_id: i.customer_id, customer_name: i.customer_name ?? null, currency: i.currency,
  lines: i.lines.map((l) => ({ description: l.description, quantity: l.quantity, unit_price_cents: l.unit_price_cents, amount_cents: l.amount_cents, product_id: l.product_id ?? null })),
  total_cents: i.total_cents, amount_paid_cents: i.amount_paid_cents, issued_at: i.issued_at,
})

type Search = { status?: string; p?: string; panel?: string; post?: string; saved?: string; no?: string; entry?: string; w?: string; unposted?: string }

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams
  const ctx = await requireCtx('/app/invoices')
  const { invoice, customers, catalog, ledger } = ctx
  const status = sp.status && sp.status in STATUS ? sp.status : undefined
  const books = await booksAreOpen(ctx)
  // One call says which finalized or paid invoices have no `sale:<id>` entry; every other one has.
  // With the books not open there is nothing to post and nothing is asked.
  const [list, unposted] = await Promise.all([
    allInvoices(invoice, status),
    books ? unpostedInvoices(flowClients(ctx)).catch((): UnpostedInvoice[] | null => null) : Promise.resolve([] as UnpostedInvoice[]),
  ])
  const missing = new Map((unposted ?? []).map((u) => [u.invoice.id, u]))
  const pg = paginate(list, sp.p)
  const open = list.filter((i) => i.status === 'finalized')
  const sum = (xs: typeof list, f: (i: (typeof list)[number]) => number) =>
    Object.entries(
      xs.reduce<Record<string, number>>((a, i) => ((a[i.currency] = (a[i.currency] ?? 0) + f(i)), a), {}),
    )
      .map(([c, v]) => money(v, c))
      .join(' · ') || '0,00 TL'

  // The list's own query, kept when a panel opens and closes.
  const keep = new URLSearchParams({ ...(status ? { status } : {}), ...(sp.p && sp.p !== '1' ? { p: sp.p } : {}) })
  const href = (extra: Record<string, string> = {}) => {
    const q = new URLSearchParams(keep)
    for (const [k, v] of Object.entries(extra)) q.set(k, v)
    const s = q.toString()
    return s ? `/invoices?${s}` : '/invoices'
  }

  // The panels: a new sale, or the books for an invoice that has no entry.
  const selling = sp.panel === 'new'
  const posting = books && sp.post ? (missing.get(sp.post)?.invoice ?? (await invoice.get(sp.post).catch(() => null))) : null
  const needBooks = books && (selling || !!sp.post)
  const [chartRows, settings] = needBooks
    ? await Promise.all([ledger.accounts().catch(() => []), ledger.settings().catch(() => null)])
    : [[], null]
  const chart: ChartAccount[] = chartRows.map((a) => ({ code: a.code, name: a.name, postable: a.postable, currency: a.currency }))
  const functional = settings?.functional_currency ?? 'TRY'

  let saleCustomers: SaleCustomer[] = []
  let products: ProductLike[] = []
  if (selling) {
    const [cs, ps] = await Promise.all([allCaris(customers), allProducts(catalog).catch(() => [])])
    saleCustomers = cs
      .map((c) => ({ ...customerLike(c), short_id: c.short_id }))
      .sort((a, b) => a.name.localeCompare(b.name, 'tr'))
    products = ps.map(productLike).sort((a, b) => a.name.localeCompare(b.name, 'tr'))
  }
  // A posted invoice has nothing to post: the panel then says so.
  const postable = posting && (posting.status === 'finalized' || posting.status === 'paid') && (!unposted || missing.has(posting.id)) ? posting : null
  let postCustomer: CustomerLike | null = null
  let postProducts: ProductLike[] = []
  if (postable) {
    const ids = [...new Set(postable.lines.flatMap((l) => (l.product_id ? [l.product_id] : [])))]
    // A subscription invoice's lines name their product by SKU (the plan's code), not by id.
    const skus = [...new Set(postable.lines.flatMap((l) => { const b = readBillingLine({ description: l.description, product_id: l.product_id ?? null }); return b ? [b.sku] : [] }))]
    const [c, ps, bySku] = await Promise.all([
      customers.get(postable.customer_id).catch(() => null),
      Promise.all(ids.map((id) => catalog.get(id).catch(() => null))),
      Promise.all(skus.map((s) => catalog.getBySku(s).catch(() => null))),
    ])
    postCustomer = c ? customerLike(c) : null
    postProducts = [...ps, ...bySku].flatMap((p) => (p ? [productLike(p)] : []))
  }

  // After a save: the invoice's row (on whichever page it is) and the entry.
  const savedRow = sp.saved && sp.no ? list.findIndex((i) => invoiceNo(i) === sp.no) : -1
  const savedHref = savedRow >= 0 ? (() => {
    const q = new URLSearchParams({ ...(status ? { status } : {}), saved: sp.saved!, no: sp.no!, ...(sp.entry ? { entry: sp.entry } : {}) })
    const page = Math.floor(savedRow / PAGE) + 1
    if (page > 1) q.set('p', String(page))
    return `/invoices?${q.toString()}#inv-${list[savedRow]!.id}`
  })() : null
  const savedWarnings = (sp.w ?? '').split(',').filter(Boolean).map((code) => problemText({ code: code as ProblemCode, message: code, blocking: false }))

  const shownUnposted = unposted ? (sp.unposted === 'all' ? unposted : unposted.slice(0, UNPOSTED_SHOWN)) : []

  return (
    <div className="stack">
      <PageHead title={status ? `Faturalar: ${STATUS[status]!.label}` : 'Faturalar'}>
        {books ? (
          <>
            Satış faturaları (invoice-service) ve defterdeki fişleri. “Yeni satış” ya da ajanınız (
            <span className="mono">tallyroll_record_sale</span>) faturayı keser ve yevmiye fişini (120 / 600 / 391) aynı adımda
            işler. Başka yoldan kesilen faturalar “defterde yok” görünür; buradan deftere işlenir.
          </>
        ) : (
          <>
            Satış faturaları (invoice-service). “Yeni satış” ya da ajanınız (<span className="mono">tallyroll_record_sale</span>)
            faturayı keser. Bu organizasyon defter tutmuyor; fiş yazılmaz.
          </>
        )}
      </PageHead>

      {(sp.saved === 'sale' || sp.saved === 'posted') && (
        <Attention>
          {sp.saved === 'sale' ? 'Satış kaydedildi: ' : 'Fatura deftere işlendi: '}
          {savedHref ? (
            <Link href={savedHref}>fatura {sp.no}</Link>
          ) : (
            <>fatura {sp.no}</>
          )}
          {sp.entry && (
            <>
              {' · '}
              <Link href={entryHref(sp.entry)}>yevmiye fişi</Link>
            </>
          )}
          .
          {savedWarnings.map((t) => (
            <div key={t} className="cell-sub">
              {t}
            </div>
          ))}
        </Attention>
      )}
      {books && sp.post && !postable && !posting && <Attention tone="warn">Fatura bulunamadı; silinmiş ya da başka organizasyonda olabilir.</Attention>}
      {unposted === null && (
        <Attention tone="warn">Faturaların defterdeki durumu okunamadı (ledger-service ya da invoice-service yanıt vermedi); “Fiş” sütunu boş.</Attention>
      )}

      <Stats>
        <Stat label="Fatura" value={String(list.length)} />
        <Stat label="Açık bakiye" value={sum(open, (i) => i.balance_cents)} />
        <Stat label="Tahsil edilen" value={sum(list, (i) => i.amount_paid_cents)} />
        {books && unposted !== null && <Stat label="Defterde yok" value={String(unposted.length)} />}
      </Stats>

      {books && unposted && unposted.length > 0 && (
        <Card title="Deftere işlenmemiş faturalar" hint="Kesilmiş ama yevmiye fişi olmayan faturalar. İşlenince 120 / 600 / 391 fişi girer.">
          <ul className="gb-unposted">
            {shownUnposted.map(({ invoice: inv, problems }) => {
              const stop = hasBlocking(problems)
              const postHref = href({ post: inv.id })
              return (
                <li key={inv.id} className={sp.post === inv.id ? 'on' : undefined}>
                  <div className="gb-unposted-head">
                    <span className="mono">{invoiceNo(inv) ?? inv.id}</span>
                    <span>{inv.customer_name ?? <span className="cell-sub">{inv.customer_id}</span>}</span>
                    <span className="cell-sub">{trTime(inv.issued_at)}</span>
                    <span className="num">{money(inv.total_cents, inv.currency)}</span>
                    <span className="gb-unposted-act">
                      {stop ? (
                        <Link className="btn sm" href={postHref} scroll={false}>
                          Deftere işle…
                        </Link>
                      ) : (
                        <PostButton action={postInvoiceAction.bind(null, inv.id)} postHref={postHref} />
                      )}
                    </span>
                  </div>
                  {problems.length > 0 && (
                    <ul className="gb-sale-problems">
                      {[...blocking(problems), ...warnings(problems)].map((p, k) => (
                        <li key={k} className={p.blocking ? 'crit' : 'warn'}>
                          {problemText(p)}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              )
            })}
          </ul>
          {unposted.length > shownUnposted.length && (
            <p className="gb-unposted-more cell-sub">
              {unposted.length - shownUnposted.length} fatura daha. <Link href={href({ unposted: 'all' })}>Tümünü göster</Link>
            </p>
          )}
        </Card>
      )}

      <div className="gb-filters cell-sub">
        <Link href="/invoices">Tümü</Link>
        {Object.entries(STATUS).map(([k, v]) => (
          <Link key={k} href={`/invoices?status=${k}`}>
            {v.label}
          </Link>
        ))}
        <Link className="btn gb-push" href={href({ panel: 'new' })} scroll={false}>
          Yeni satış
        </Link>
      </div>
      <Card title={`${list.length} fatura`}>
        <Table
          columns={['No', 'Cari', 'Durum', 'Düzenleme', 'Vade', 'Toplam', 'Ödenen', 'Bakiye', ...(books ? ['Fiş'] : [])]}
          note="Henüz fatura yok. “Yeni satış” ile kaydedin ya da ajanınıza söyleyin: “ABC'ye 20 USD'lik paketi sattık.”"
        >
          {pg.rows.map((i) => {
            const booked = i.status === 'finalized' || i.status === 'paid'
            const on = sp.post === i.id || (savedRow >= 0 && list[savedRow]!.id === i.id)
            return (
              <tr key={i.id} id={`inv-${i.id}`} className={on ? 'gb-row-on' : undefined}>
                <td className="mono">{invoiceNo(i) ?? <span className="cell-sub">{i.short_id}</span>}</td>
                <td>{i.customer_name ?? <span className="cell-sub">{i.customer_id}</span>}</td>
                <td>
                  <Pill tone={STATUS[i.status]?.tone ?? 'neutral'}>{STATUS[i.status]?.label ?? i.status}</Pill>
                </td>
                <td>{trTime(i.issued_at)}</td>
                <td>{trTime(i.due_at)}</td>
                <td className="num">{money(i.total_cents, i.currency)}</td>
                <td className="num">{money(i.amount_paid_cents, i.currency)}</td>
                <td className="num">{i.status === 'void' ? '' : money(i.balance_cents, i.currency)}</td>
                {books && <td>
                  {!booked || unposted === null ? null : missing.has(i.id) ? (
                    <Link href={href({ post: i.id })} scroll={false} title="Deftere işle">
                      <Pill tone="warn">defterde yok</Pill>
                    </Link>
                  ) : (
                    <Link href={entryHref(saleEntryId(i.id))}>Fiş</Link>
                  )}
                </td>}
              </tr>
            )
          })}
        </Table>
        <Pager
          p={pg}
          href={(n) => {
            const q = new URLSearchParams(keep)
            q.delete('p')
            if (n > 1) q.set('p', String(n))
            const s = q.toString()
            return s ? `/invoices?${s}` : '/invoices'
          }}
          unit="fatura"
        />
      </Card>

      <SalePanel
        open={selling}
        closeHref={href()}
        customers={saleCustomers}
        products={products}
        chart={chart}
        functional={functional}
        books={books}
        action={recordSaleAction}
      />
      <PostPanel
        open={books && !selling && !!sp.post && !!posting}
        closeHref={href()}
        invoice={postable ? invoiceLike(postable) : null}
        customer={postCustomer}
        products={postProducts}
        chart={chart}
        functional={functional}
        {...(postable ? { action: postInvoiceAction.bind(null, postable.id) } : {})}
      />
    </div>
  )
}
