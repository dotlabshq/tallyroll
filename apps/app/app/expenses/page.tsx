// Giderler: what the company bought and what it paid its suppliers. There is no payables service
// and no supplier-invoice record yet (decision 17): an expense is a journal entry, and the entry is
// the record. "Hetzner's invoice came, 50 USD", "rent 12.000 TL + KDV", "bank fee 35 TL" are
// recorded in one step on "Yeni gider" (or by the agent with tallyroll_record_expense), and "we paid
// NameSilo 30 USD" on "Ödeme yap" (tallyroll_record_supplier_payment). @tallyroll/flows posts both:
// expense and input VAT against the supplier's 320 account (or against cash when paid on the spot),
// reverse-charge KDV for services bought from abroad, a payment 320 / 102 with any excess to 159.
// The entry id (`purchase:<supplier>:<document no>`) keeps one supplier invoice from being entered
// twice. Withholding tax (stopaj) is not handled: such an expense is entered on Fişler by hand.
//
// The list is the ledger's own entries: purchases (source `invoice_in`, old imported ones too) and
// supplier payments (`payout:` ids among the bank entries), newest first. "Borçlar" is one trial
// balance read against each cari's linked payable accounts.

import { movementPrefill } from '@/lib/movement-prefill'
import Link from 'next/link'
import { Attention, Card, PageHead, Pill, Table } from '@baseworks/ui'
import { accountsOf, customerAccount, expenseDefaultsOf, packFor, under, withCustomerAccounts, withExpenseDefaults, type ChartAccount, type ProblemCode } from '@tallyroll/flows'
import type { Customer } from '@baseworks/customers'
import { requireCtx } from '@/lib/server'
import { booksAreOpen } from '@/lib/books'
import { BooksClosed } from '@/components/books-closed'
import { entryHref } from '@/lib/flows'
import { problemText } from '@/lib/flow-text'
import { allCaris } from '@/lib/cari'
import { allEntries, paginate, PAGE, type Entry } from '@/lib/paging'
import { foreign, money, trDate } from '@/lib/format'
import { Pager } from '@/components/pager'
import { ExpensePanel } from '@/components/expense-panel'
import { heldBy, type ExpenseBooks, type TbRow } from './draft'
import { recordExpenseAction, recordSupplierPaymentAction } from './actions'
import './expenses.css'

export const dynamic = 'force-dynamic'

const PAYOUT = 'payout:'
const PURCHASE = 'purchase:'

type Search = { panel?: string; cari?: string; movement?: string; saved?: string; entry?: string; w?: string; p?: string; m?: string }

const isSupplier = (c: Pick<Customer, 'roles'>) => (c.roles ?? []).includes('supplier')

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams
  const ctx = await requireCtx('/app/expenses')
  // An expense is nothing but an entry (decision 17): with the books not open there is nothing here.
  if (!(await booksAreOpen(ctx)))
    return (
      <BooksClosed title="Giderler">
        Giderler ve tedarikçi ödemeleri yalnızca deftere fiş olarak yazılır (henüz bir borçlar servisi yok); defter açılmadan
        kaydedilemez.
      </BooksClosed>
    )
  const { ledger, customers } = ctx
  const pack = packFor()
  const mode = sp.panel === 'new' || sp.panel === 'pay' ? sp.panel : null

  const [purchases, bank, caris, tb, settings, chartRows, pendingLines] = await Promise.all([
    allEntries(ledger, { source: 'invoice_in' }).catch(() => null),
    allEntries(ledger, { source: 'bank' }).catch(() => null),
    allCaris(customers),
    ledger.trialBalance().catch(() => null),
    ledger.settings().catch(() => null),
    mode ? ledger.accounts().catch(() => []) : Promise.resolve([]),
    // The bank line the panel was opened for (Yeşil şerit's question slip), still waiting to be explained.
    mode && sp.movement ? ledger.movements({ state: 'pending', limit: 10000 }).catch(() => []) : Promise.resolve([]),
  ])
  const line = sp.movement ? pendingLines.find((m) => m.id === sp.movement) : undefined
  const prefill = line ? movementPrefill(line, caris) : null
  const functional = settings?.functional_currency ?? 'TRY'
  const tbRows: TbRow[] = tb?.rows ?? []

  // ── the list ──
  const entries: Entry[] = [...(purchases ?? []), ...(bank ?? []).filter((e) => e.id.startsWith(PAYOUT))]
  entries.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.created_at - a.created_at))
  const savedIdx = sp.entry ? entries.findIndex((e) => e.id === sp.entry) : -1
  const page = sp.p ?? (savedIdx >= 0 ? String(Math.floor(savedIdx / PAGE) + 1) : undefined)
  const pg = paginate(entries, page)

  /** The supplier's (or the cash account's) side of an entry: the gross owed or paid, and its foreign amount. */
  const sideOf = (e: Entry) => {
    const l = e.lines.find((x) => x.credit > 0 && (under(x.account, pack.payablesRoot) || pack.cashRoots.some((r) => under(x.account, r))))
    return {
      functional: l?.credit ?? e.total,
      foreign: l?.currency && l.currency !== functional && l.amount ? foreign(l.amount, l.currency) : null,
    }
  }

  // ── Borçlar: caris with a non-zero payable ──
  const debts = caris
    .map((c) => {
      const payables = accountsOf(c).filter((a) => under(a, pack.payablesRoot))
      const held = heldBy(payables, tbRows, functional)
      return { c, held }
    })
    .filter(({ held }) => Object.values(held).some((v) => v !== 0))
    .sort((a, b) => (b.held[functional] ?? 0) - (a.held[functional] ?? 0))

  // ── the panels' books, only when one is open ──
  let books: ExpenseBooks | null = null
  if (mode) {
    const chart: ChartAccount[] = chartRows.map((a) => ({ code: a.code, name: a.name, postable: a.postable, currency: a.currency }))
    const owed: ExpenseBooks['owed'] = {}
    for (const c of caris) {
      // What `prepareSupplierPayment` reads: the cari's first linked payable account.
      const payable = customerAccount(c, pack.payablesRoot)
      if (!payable) continue
      const held = heldBy([payable], tbRows, functional)
      owed[c.id] = Object.fromEntries(Object.entries(held).map(([cur, v]) => [cur, Math.max(0, v)]))
    }
    books = {
      chart,
      functional,
      owed,
      suppliers: [...caris]
        .sort((a, b) => Number(isSupplier(b)) - Number(isSupplier(a)) || a.name.localeCompare(b.name, 'tr'))
        .map((c) => ({
          id: c.id,
          name: c.name,
          roles: c.roles,
          currency: c.currency ?? null,
          // Only what the planners read: the linked accounts and the remembered expense defaults.
          metadata: withExpenseDefaults(withCustomerAccounts(undefined, accountsOf(c)), expenseDefaultsOf(c)),
        })),
    }
  }

  const keep = pg.page > 1 ? `p=${pg.page}` : ''
  const listHref = keep ? `/expenses?${keep}` : '/expenses'
  const panelHref = (panel: 'new' | 'pay', cari?: string) => {
    const q = new URLSearchParams(keep)
    q.set('panel', panel)
    if (cari) q.set('cari', cari)
    return `/expenses?${q}`
  }
  const savedWarnings = (sp.w ?? '').split(',').filter(Boolean).map((code) => problemText({ code: code as ProblemCode, message: code, blocking: false }))

  return (
    <div className="stack">
      <PageHead
        title="Giderler"
        actions={
          <>
            <Link className="btn ghost" href={panelHref('pay')} scroll={false}>
              Ödeme yap
            </Link>
            <Link className="btn" href={panelHref('new')} scroll={false}>
              Yeni gider
            </Link>
          </>
        }
      >
        Gelen faturalar ve tedarikçilere yapılan ödemeler. Henüz ayrı bir alış faturası kaydı yok: gider bir yevmiye fişidir ve kaydın
        kendisi o fiştir. “Yeni gider” gideri ve indirilecek KDV&apos;yi tedarikçinin 320 hesabına (peşin ödendiyse kasa ya da bankaya)
        yazar; yurtdışından alınan hizmette sorumlu sıfatıyla KDV&apos;yi (KDV-2) de girer. “Ödeme yap” tedarikçiye ödemeyi 320 / 102
        olarak yazar. Ajanınız aynısını <span className="mono">tallyroll_record_expense</span> ve{' '}
        <span className="mono">tallyroll_record_supplier_payment</span> ile yapar. Stopaj (gelir vergisi kesintisi) hesaplanmaz:
        stopajlı bir gideri <Link href="/ledger/entries">Fişler</Link> ekranından elle girin.
      </PageHead>

      {sp.saved && (
        <Attention tone={sp.saved === 'dup' ? 'warn' : 'accent'}>
          {sp.saved === 'dup'
            ? 'Bu tedarikçinin bu belge numaralı faturası zaten girilmiş; ikinci kez yazılmadı. Mevcut kaydı aşağıda işaretli.'
            : sp.saved === 'payout'
              ? 'Ödeme kaydedildi.'
              : 'Gider kaydedildi.'}{' '}
          {sp.entry && <Link href={entryHref(sp.entry)}>Fişi göster</Link>}
          {sp.m === '1' && (
            <>
              <br />
              <span className="cell-sub">Banka satırı bu fişle eşlendi; şeritteki soru kapandı.</span>
            </>
          )}
          {sp.m === '0' && (
            <>
              <br />
              <span className="cell-sub">Banka satırı fişle eşlenemedi; şeritteki soru açık kaldı, Fişler ekranından eşleyin.</span>
            </>
          )}
          {savedWarnings.map((w, i) => (
            <span key={i}>
              <br />
              <span className="cell-sub">{w}</span>
            </span>
          ))}
        </Attention>
      )}
      {mode && sp.movement && !line && (
        <Attention tone="warn">Bu banka hareketi artık bekleyenler arasında değil; panel boş açıldı.</Attention>
      )}
      {(purchases === null || bank === null) && <Attention tone="warn">Defter okunamadı; liste eksik olabilir.</Attention>}

      {debts.length > 0 && (
        <Card title="Borçlar" hint="Satıcılar (320) hesabında bakiyesi olan cariler, bugünkü mizandan.">
          <ul className="gb-exp-debts">
            {debts.map(({ c, held }) => {
              const tl = held[functional] ?? 0
              const foreigns = Object.entries(held).filter(([k, v]) => k !== functional && v !== 0)
              return (
                <li key={c.id}>
                  <Link href={`/customers/statement?id=${c.id}`}>{c.name}</Link>
                  <span className="num">
                    {money(Math.abs(tl), functional)}
                    {foreigns.map(([k, v]) => (
                      <span key={k} className="cell-sub">
                        {' '}
                        · {money(Math.abs(v), k)}
                      </span>
                    ))}
                  </span>
                  <span className={tl < 0 ? 'gb-entry-warn' : 'cell-sub'}>{tl < 0 ? 'fazla ödenmiş' : 'borcumuz'}</span>
                  {tl > 0 || foreigns.some(([, v]) => v > 0) ? (
                    <Link className="btn ghost sm" href={panelHref('pay', c.id)} scroll={false}>
                      Öde
                    </Link>
                  ) : (
                    <span />
                  )}
                </li>
              )
            })}
          </ul>
        </Card>
      )}

      <Card title={`${pg.total} kayıt`}>
        <Table columns={['Tarih', 'Tedarikçi', 'Belge no', 'Açıklama', 'Tutar', 'Tür', 'Fiş']} note="Henüz gider yok. “Yeni gider” ile ekleyin.">
          {pg.rows.map((e) => {
            const payout = e.id.startsWith(PAYOUT)
            const side = sideOf(e)
            // A payout's source_ref defaults to its key: not a document number worth showing.
            const ref = payout && e.source_ref === e.id.slice(PAYOUT.length) ? '' : e.source_ref
            return (
              <tr key={e.id} id={`exp-${e.id}`} className={e.id === sp.entry ? 'gb-row-on' : undefined}>
                <td>{trDate(e.date)}</td>
                <td>{e.payee || <span className="cell-sub">—</span>}</td>
                <td className="mono">{ref}</td>
                <td>
                  {e.description}
                  {e.flagged && (
                    <>
                      {' '}
                      <Pill tone="warn">bakılacak</Pill>
                    </>
                  )}
                </td>
                <td className="num">
                  {money(side.functional, functional)}
                  {side.foreign && <div className="cell-sub">{side.foreign}</div>}
                </td>
                <td>
                  {payout ? <Pill tone="ok">Ödeme</Pill> : <Pill>Gider</Pill>}
                  {!payout && !e.id.startsWith(PURCHASE) && <div className="cell-sub">içe aktarılmış</div>}
                </td>
                <td>
                  <Link href={entryHref(e.id)}>Fiş</Link>
                </td>
              </tr>
            )
          })}
        </Table>
        <Pager p={pg} href={(n) => (n > 1 ? `/expenses?p=${n}` : '/expenses')} unit="kayıt" />
      </Card>

      <ExpensePanel
        mode={mode}
        closeHref={listHref}
        books={books}
        cari={prefill?.cari ?? sp.cari ?? ''}
        prefill={prefill}
        recordExpense={recordExpenseAction}
        recordPayment={recordSupplierPaymentAction}
      />
    </div>
  )
}
