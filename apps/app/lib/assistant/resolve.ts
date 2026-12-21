// The Asistan's hands: an intent from parse.ts becomes what the services say, then a plan from
// @tallyroll/flows' own dry runs, said in plain Turkish; on "Kaydet" the same package records it.
// No model, no memory on the server: the conversation is a small object the browser holds and sends
// back (`ConvState`), checked on every call, and every id in it is read again from its service
// before it is used. At most one question at a time; what no rule can settle is asked, never
// guessed (docs/agent/SKILL.md is the behaviour this stands in for).
//
// The core takes the clients as an argument (`AssistantClients`: the flows clients plus the few
// list calls a conversation needs), so it runs against `@tallyroll/flows/testing`'s fakes in node;
// app/assistant/actions.ts is the thin server-action wrapper with the person's token.

import {
  booksOf, booksOpen, expenseDefaultsOf, hasBlocking, isRate, isSubscriptionProduct, packFor, under,
  prepareExpense, preparePayment, prepareSale, prepareSupplierPayment, recordExpense, recordPayment, recordSale, recordSupplierPayment,
  type CatalogPort, type ChartAccount, type CustomerLike, type CustomersPort, type InvoiceLike, type Problem, type ProductLike,
  type RecordExpenseInput, type RecordPaymentInput, type RecordSaleInput, type RecordSupplierPaymentInput, type SupplierPaymentClients,
} from '@tallyroll/flows'
import { EXAMPLES, fold, parse, productStem, todayIstanbul, type Intent, type Topic } from './parse.ts'
import { problemText } from '../flow-text.ts'
import { money, trDate } from '../format.ts'
import { foldName } from '../cari.ts'

// ── what the browser holds ──────────────────────────────────────────────────────────────────────

export interface Choice {
  value: string
  label: string
}

export type QuestionKind =
  | 'party' | 'customer' | 'new_customer' | 'product' | 'product_text' | 'invoice' | 'cash' | 'rate' | 'account' | 'vat' | 'vat_inc'
  | 'reverse' | 'currency' | 'price'

export interface Question {
  /** The kind is the id: a conversation turn asks each kind at most once at a time. */
  id: QuestionKind
  text: string
  options: Choice[]
  /** A text field instead of (or beside) the buttons, e.g. the rate. */
  free?: { placeholder: string; label: string }
}

export interface Link {
  label: string
  /** Inside the app (no basePath). */
  href: string
}

/**
 * One line of the conversation. Agent text is plain running text; a span in `backticks` is a small
 * monospace chip (amounts, document numbers, account names).
 */
export interface Message {
  id: string
  who: 'agent' | 'me' | 'div'
  paras: string[]
  question?: Question
  /** A ready plan: the panel shows "Kaydet" / "Vazgeç" under it. */
  confirm?: boolean
  links?: Link[]
  /** Example sentences as clickable chips. */
  examples?: string[]
  /** "10:42", stamped by the panel when the line arrives. */
  at?: string
}

/** What the person settled by answering, or the resolver settled on its own. Ids are re-read before use. */
export interface Picks {
  party?: string
  customer?: string
  product?: string
  productOther?: boolean
  productText?: string
  invoice?: string
  noInvoice?: boolean
  cash?: string
  rate?: string
  account?: string
  vatRate?: number
  vatIncluded?: boolean
  reverseCharge?: boolean
  currency?: string
  price?: number
}

export interface ConvState {
  v: 1
  /** One per turn (one thing that happened): the seed of every idempotency key of that turn. */
  turn: string
  intent: Intent | null
  picks: Picks
  /** The question waiting for an answer (display only: the server recomputes it before taking an answer). */
  pending: QuestionKind | null
  /** The plan is ready and waits for "Kaydet". */
  ready: boolean
}

export interface Reply {
  state: ConvState
  messages: Message[]
  /** Something was written: the caller revalidates the pages. */
  wrote: boolean
}

// ── the clients ─────────────────────────────────────────────────────────────────────────────────

type TbRow = { code: string; name: string; debit_total: number; credit_total: number; debit_balance: number; credit_balance: number; currency_balances?: Record<string, number> }
type Role = 'customer' | 'supplier'

/** The flows clients, plus the few reads (and the one write, a new cari) a conversation needs. */
export type AssistantClients = SupplierPaymentClients & {
  ledger: {
    trialBalance?(o?: { from?: string; to?: string }): Promise<{ rows: TbRow[] }>
    vat?(o?: { from?: string; to?: string }): Promise<{ output: number; input: number; payable: number }>
  }
  customers: CustomersPort & {
    list(o?: { q?: string; role?: Role; limit?: number }): Promise<CustomerLike[]>
    create(input: { name: string; roles?: Role[] }): Promise<CustomerLike>
  }
  catalog: CatalogPort & { list(o?: { limit?: number; offset?: number }): Promise<ProductLike[]> }
  billing?: { listSubscriptions(o?: { customer?: string; status?: string }): Promise<Array<{ plan_code: string; status: string }>> }
}

// ── small helpers ───────────────────────────────────────────────────────────────────────────────

const pack = packFor()
const uid = () => globalThis.crypto.randomUUID()
const chip = (s: string) => `\`${s.replace(/`/g, "'")}\``
const cur = (c: string) => (c === 'TRY' ? 'TL' : c)

/** Turkish case endings after an apostrophe, by vowel harmony: "ABC Yazılım'a", "ABC'nin", "Hetzner'den". */
export function ek(name: string, c: 'dat' | 'gen' | 'abl'): string {
  const word = (name.trim().split(/\s+/).pop() ?? '').replace(/[^A-Za-zÇĞİÖŞÜçğıöşü]/g, '')
  const V = 'aeıioöuü'
  const low = word.replace(/İ/g, 'i').replace(/I/g, 'ı').toLocaleLowerCase('tr-TR')
  let vowel: string | undefined
  let endsVowel: boolean
  let last = low.slice(-1)
  const abbrev = word.length >= 2 && word === word.toLocaleUpperCase('tr-TR')
  if (abbrev || ![...low].some((ch) => V.includes(ch))) {
    // Read letter by letter: "ABC" is "a-be-ce", so the last sound is the letter's name.
    const names: Record<string, string> = { f: 'ef', l: 'el', m: 'em', n: 'en', r: 'er', s: 'es', k: 'ka', q: 'kü', w: 've', x: 'iks' }
    const said = V.includes(last) ? last : (names[last] ?? `${last}e`)
    vowel = [...said].reverse().find((ch) => V.includes(ch))
    endsVowel = V.includes(said.slice(-1))
    last = said.slice(-1)
  } else {
    vowel = [...low].reverse().find((ch) => V.includes(ch))
    endsVowel = V.includes(last)
  }
  const back = !!vowel && 'aıou'.includes(vowel)
  const a = back ? 'a' : 'e'
  const i = vowel === 'a' || vowel === 'ı' ? 'ı' : vowel === 'o' || vowel === 'u' ? 'u' : vowel === 'ö' || vowel === 'ü' ? 'ü' : 'i'
  const hard = 'fstkçşhp'.includes(last)
  const sfx = c === 'dat' ? `${endsVowel ? 'y' : ''}${a}` : c === 'gen' ? `${endsVowel ? 'n' : ''}${i}n` : `${hard ? 't' : 'd'}${a}n`
  return `${name.trim()}'${sfx}`
}

const isNotFound = (e: unknown) => typeof e === 'object' && e !== null && (e as { status?: unknown }).status === 404
async function orNull<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p
  } catch (e) {
    if (isNotFound(e)) return null
    throw e
  }
}

async function openInvoices(c: AssistantClients): Promise<InvoiceLike[]> {
  const out: InvoiceLike[] = []
  for (let page = 0; page < 50; page++) {
    const rows = await c.invoice.list({ status: 'finalized', limit: 200, offset: page * 200 })
    out.push(...rows)
    if (rows.length < 200) break
  }
  return out
}

const balanceOf = (i: InvoiceLike) => i.total_cents - i.amount_paid_cents
const invLabel = (i: InvoiceLike) =>
  `No ${i.number ?? '?'} · ${money(balanceOf(i), i.currency)}${i.issued_at ? ` · ${trDate(new Date(i.issued_at < 1e12 ? i.issued_at * 1000 : i.issued_at).toISOString().slice(0, 10))}` : ''}`

/** A rate typed by a person: "34,52" → "34.52"; null when it is not one. */
export function readRate(s: string): string | null {
  const t = s.trim().replace(/\s/g, '').replace(',', '.')
  return isRate(t) ? t : null
}

/** A price typed by a person, minor units. */
function readPrice(s: string): number | null {
  const m = parse(`x ${s} geldi`, { today: '2000-01-01' })
  return m.amount
}

// ── the resolving step ──────────────────────────────────────────────────────────────────────────

type Step =
  | { t: 'ask'; q: Question; pre: string[]; picks: Picks }
  | { t: 'say'; paras: string[]; links?: Link[] }
  | { t: 'ready'; paras: string[]; picks: Picks }
  | { t: 'blocked'; paras: string[]; links: Link[] }

class Stop {
  readonly step: Step
  constructor(step: Step) {
    this.step = step
  }
}

interface Run {
  c: AssistantClients
  intent: Intent
  picks: Picks
  open: boolean
  functional: string | null
  chart: ChartAccount[]
  turn: string
  today: string
}

function ask(r: Run, q: Question, ...pre: string[]): never {
  throw new Stop({ t: 'ask', q, pre, picks: r.picks })
}
function say(paras: string[], links?: Link[]): never {
  throw new Stop({ t: 'say', paras, ...(links ? { links } : {}) })
}

const keyOf = (r: Run, what: 'sale' | 'pay' | 'exp' | 'out') => `as-${r.turn}:${what}`

/** Every query word is the start of some word of the name: "abc yaz" fits "ABC Yazılım Ltd". */
function fits(name: string, q: string): boolean {
  const n = foldName(name).split(' ').filter(Boolean)
  const w = foldName(q).split(' ').filter(Boolean)
  return w.length > 0 && w.every((x) => n.some((y) => y.startsWith(x)))
}

/** The cari, read again when picked, else searched; one good match is taken, more are a question. */
async function findParty(r: Run, role: Role): Promise<CustomerLike> {
  const { c } = r
  if (r.picks.customer) {
    const got = await orNull(c.customers.get(r.picks.customer))
    if (got) return got
    delete r.picks.customer
  }
  const q = (r.picks.party ?? r.intent.party ?? '').trim()
  if (!q) {
    ask(r, {
      id: 'party',
      text: role === 'supplier' ? 'Kime? Tedarikçinin adını yazın.' : 'Kimden? Carinin adını yazın.',
      options: [],
      free: { placeholder: role === 'supplier' ? 'Örn: Hetzner' : 'Örn: ABC Yazılım', label: 'Cari adı' },
    })
  }
  const search = async (text: string, withRole: boolean) =>
    (await c.customers.list({ q: text, limit: 20, ...(withRole && role === 'supplier' ? { role } : {}) })).filter((x) => x.name)
  let found = await search(q, true)
  if (!found.length && role === 'supplier') found = await search(q, false)
  const raw = r.picks.party ? null : r.intent.partyRaw
  if (!found.length && raw && raw !== q) found = await search(raw, role === 'supplier')
  const good = found.filter((x) => fits(x.name, q) || (raw ? fits(x.name, raw) : false))
  // The whole name as written (legal suffix included): "ABC" is not "ABC Ltd" when "ABC Danışmanlık" is there too.
  const plain = (t: string) => fold(t).replace(/[^a-z0-9]+/g, ' ').trim()
  const exact = found.filter((x) => plain(x.name) === plain(q))
  if (exact.length === 1) return exact[0]!
  if (good.length === 1) return good[0]!
  const pool = good.length ? good : found
  if (pool.length) {
    ask(r, { id: 'customer', text: 'Hangisi?', options: pool.slice(0, 5).map((x) => ({ value: x.id, label: x.name })) },
      `${chip(q)} adına uyan ${pool.length} cari var.`)
  }
  ask(r, {
    id: 'new_customer',
    text: `${chip(q)} adında bir ${role === 'supplier' ? 'tedarikçi' : 'cari'} bulamadım.`,
    options: [{ value: 'new', label: `Yeni cari aç: ${q}` }],
  })
}

async function currencyOf(r: Run, fallback?: string | null): Promise<string> {
  const c = r.picks.currency ?? r.intent.currency ?? fallback
  if (c) return c
  ask(r, {
    id: 'currency',
    text: `${chip(money(r.intent.amount ?? 0, 'TRY').replace(/ TL$/, ''))} hangi para biriminde?`,
    options: [{ value: 'TRY', label: 'TL' }, { value: 'USD', label: 'USD' }, { value: 'EUR', label: 'EUR' }],
  })
}

/** The cash or bank account in this currency (books open). One fits → it; several → a question. */
function cashAccount(r: Run, currency: string, out: boolean): ChartAccount {
  const all = r.chart.filter((a) => a.postable !== false && pack.cashRoots.some((root) => under(a.code, root)))
  if (r.picks.cash) {
    const got = all.find((a) => a.code === r.picks.cash)
    if (got) return got
    delete r.picks.cash
  }
  const words: Record<string, RegExp> = { USD: /\b(usd|dolar)\b/, EUR: /\b(eur|euro|avro)\b/, TRY: /\b(tl|try|lira)\b/ }
  const foreignWord = /\b(usd|dolar|eur|euro|avro|gbp)\b/
  const fitsCur = (a: ChartAccount) =>
    a.currency
      ? a.currency === currency
      : currency === r.functional
        ? !foreignWord.test(fold(a.name))
        : (words[currency] ?? new RegExp(`\\b${currency.toLowerCase()}\\b`)).test(fold(a.name))
  let pool = all.filter(fitsCur)
  if (r.intent.bank) {
    const hint = fold(r.intent.bank)
    const named = hint === 'kasa' ? pool.filter((a) => under(a.code, '100') || fold(a.name).includes('kasa')) : pool.filter((a) => fold(a.name).includes(hint))
    if (named.length) pool = named
  }
  if (pool.length === 1) return pool[0]!
  if (!pool.length) {
    say([`${cur(currency)} için kayıt yapılabilir bir kasa ya da banka hesabı yok. Hesap planında açılınca tekrar yazın.`], [{ label: 'Hesap planı', href: '/ledger/accounts' }])
  }
  ask(r, {
    id: 'cash',
    text: out ? 'Para hangi hesaptan çıktı?' : 'Para hangi hesaba geldi?',
    options: pool.slice(0, 6).map((a) => ({ value: a.code, label: a.name })),
  })
}

/** The rate for a foreign amount with the books open; never invented. */
function rateFor(r: Run, currency: string): string | undefined {
  if (!r.open || currency === r.functional) return undefined
  if (r.picks.rate && isRate(r.picks.rate)) return r.picks.rate
  ask(r, {
    id: 'rate',
    text: `Kur kaç? 1 ${cur(currency)} kaç ${cur(r.functional ?? 'TRY')}'den işleyeyim? Bankanın uyguladığı kuru yazın.`,
    options: [],
    free: { placeholder: 'Örn: 34,52', label: 'Kur' },
  })
}

async function catalog(r: Run): Promise<ProductLike[]> {
  const out: ProductLike[] = []
  for (let page = 0; page < 10; page++) {
    const rows = await r.c.catalog.list({ limit: 100, offset: page * 100 })
    out.push(...rows)
    if (rows.length < 100) break
  }
  return out
}

const GENERIC = new Set(['paket', 'plan', 'abonelik', 'lisans', 'uyelik', 'hizmet', 'urun'])

/** Products whose name (or SKU) carries every significant word of the fragment. */
function productsFitting(products: ProductLike[], fragment: string): ProductLike[] {
  const all = fold(fragment).split(/\s+/).map((w) => fold(productStem(w))).filter((w) => w.length >= 2)
  const words = all.filter((w) => !GENERIC.has(w)).length ? all.filter((w) => !GENERIC.has(w)) : all
  if (!words.length) return []
  return products.filter((p) => {
    const name = fold(p.name).split(/[^a-z0-9]+/).filter(Boolean)
    const sku = fold(p.sku ?? '')
    return words.every((w) => name.some((n) => n.startsWith(w)) || sku === w)
  })
}

/** The product for a sale: picked, said, or the one question "Hangi ürün için?". */
async function findProduct(r: Run, customer: CustomerLike, lead: string[] = []): Promise<ProductLike> {
  const { c } = r
  if (r.picks.product) {
    const got = await orNull(c.catalog.get(r.picks.product))
    if (got) return got
    delete r.picks.product
  }
  const products = await catalog(r)
  if (!products.length) say(['Katalogda hiç ürün yok. Önce "Ürün ve hizmetler" ekranında satılanı ekleyin, sonra tekrar yazın.'], [{ label: 'Ürün ve hizmetler', href: '/products' }])
  const said = r.picks.productText ?? r.intent.product
  let note: string[] = [...lead]
  if (said) {
    const hit = productsFitting(products, said)
    if (hit.length === 1) return hit[0]!
    if (hit.length > 1) ask(r, { id: 'product', text: 'Hangi ürün?', options: hit.slice(0, 5).map((p) => ({ value: p.id, label: p.name })) }, `${chip(said)} birden çok ürüne uyuyor.`)
    note = [...lead, `Katalogda ${chip(said)} diye bir ürün bulamadım.`]
  }
  if (r.picks.productOther && !r.picks.productText) {
    ask(r, { id: 'product_text', text: 'Ürünün adını yazın.', options: [], free: { placeholder: 'Örn: Pro', label: 'Ürün adı' } })
  }
  // The cari's subscription plan first, then the catalog.
  const first: ProductLike[] = []
  if (c.billing) {
    const subs = await c.billing.listSubscriptions({ customer: customer.id }).catch(() => [])
    for (const s of subs) {
      if (s.status === 'canceled' || s.status === 'ended') continue
      const p = products.find((x) => x.sku === s.plan_code && isSubscriptionProduct(x)) ?? products.find((x) => x.sku === s.plan_code)
      if (p && !first.includes(p)) first.push(p)
    }
  }
  const list = [...first, ...products.filter((p) => !first.includes(p))].slice(0, 5)
  ask(r, {
    id: 'product',
    text: 'Hangi ürün için?',
    options: [...list.map((p) => ({ value: p.id, label: first.includes(p) ? `${p.name} (aboneliği)` : p.name })), { value: '__other', label: 'Başka' }],
  }, ...note)
}

// ── plain words for a plan ──────────────────────────────────────────────────────────────────────

/** Where a blocking problem is fixed, by its code. */
function screenFor(p: Problem): Link | null {
  if (p.code.startsWith('product_')) return { label: 'Ürün ve hizmetler', href: '/products' }
  if (/account|cash|vat_account|fx_|reverse_charge_account/.test(p.code)) return { label: 'Hesap planı', href: '/ledger/accounts' }
  if (p.code === 'customer_not_found' || p.code === 'supplier_not_found' || p.code === 'customer_no_receivable' || p.code === 'supplier_no_payable') return { label: 'Cariler', href: '/customers' }
  if (p.code === 'invoice_not_open' || p.code === 'invoice_not_found' || p.code === 'payment_unallocated') return { label: 'Faturalar', href: '/invoices' }
  return null
}

function blocked(problems: Problem[], lead: string): Step {
  const bl = problems.filter((x) => x.blocking)
  const links: Link[] = []
  for (const p of bl) {
    const l = screenFor(p)
    if (l && !links.some((x) => x.href === l.href)) links.push(l)
  }
  return { t: 'blocked', paras: [lead, ...bl.map(problemText), 'Hiçbir şey yazılmadı. Düzeltilince aynı cümleyi tekrar yazın.'], links }
}

/** The warnings a founder needs to hear, in one line each. */
function warnLines(problems: Problem[]): string[] {
  const out: string[] = []
  for (const p of problems) {
    if (p.blocking) continue
    if (p.code === 'advance_remainder') out.push('Tutarın bir kısmı hiçbir faturayı kapatmıyor; avans olarak yazılır ve muhasebeciniz görür.')
    else if (p.code === 'advance_paid') out.push('Ödeme borçtan fazla; fazlası avans olarak yazılır ve muhasebeciniz görür.')
    else if (p.code === 'fx_not_computed') out.push('Kur farkını muhasebeciniz kontrol edecek.')
    else if (p.code === 'invoice_reused') out.push('Aynı satış için daha önce açılmış fatura kullanılacak; ikinci fatura kesilmez.')
    else if (p.code === 'vat_differs' || p.code === 'totals_differ') out.push(problemText(p))
  }
  return out
}

const rateLine = (rate: string | undefined) => (rate ? ` Kur: ${chip(rate.replace('.', ','))}.` : '')
const dateLine = (r: Run) => (r.intent.date !== r.today ? ` Tarih: ${chip(trDate(r.intent.date))}.` : '')

// ── one step per kind ───────────────────────────────────────────────────────────────────────────

interface Inputs {
  sale?: RecordSaleInput
  payment?: RecordPaymentInput
  expense?: RecordExpenseInput
  supplierPayment?: RecordSupplierPaymentInput
}

async function moneyIn(r: Run): Promise<{ step: Step; inputs?: Inputs }> {
  const { c, intent } = r
  const customer = await findParty(r, 'customer')
  r.picks.customer = customer.id
  const mine = (await openInvoices(c)).filter((i) => i.customer_id === customer.id && balanceOf(i) > 0)

  let invoice: InvoiceLike | null = null
  if (r.picks.invoice) {
    invoice = await orNull(c.invoice.get(r.picks.invoice))
    if (!invoice || invoice.customer_id !== customer.id) {
      invoice = null
      delete r.picks.invoice
    }
  }
  if (!invoice && !r.picks.noInvoice && intent.invoiceNo) {
    invoice = mine.find((i) => String(i.number) === intent.invoiceNo) ?? null
    if (!invoice) say([`${ek(customer.name, 'gen')} ${chip(intent.invoiceNo)} numaralı açık bir faturası yok.`], [{ label: 'Faturalar', href: '/invoices' }])
  }
  const currency = invoice ? (r.picks.currency ?? intent.currency ?? invoice.currency) : await currencyOf(r)
  const amount = intent.amount ?? (invoice ? balanceOf(invoice) : null)
  if (amount === null) say(['Ne kadar geldiğini yazmadınız; tutarla birlikte tekrar yazın.'])
  if (!invoice && !r.picks.noInvoice) {
    const exact = mine.filter((i) => balanceOf(i) === amount && i.currency === currency)
    if (exact.length === 1) invoice = exact[0]!
    else if (exact.length > 1) {
      ask(r, {
        id: 'invoice',
        text: 'Hangi fatura?',
        options: [...exact.slice(0, 5).map((i) => ({ value: i.id, label: invLabel(i) })), { value: 'none', label: 'Hiçbiri, yeni satış' }],
      }, `${ek(customer.name, 'gen')} bu tutarda ${exact.length} açık faturası var.`)
    }
  }
  if (invoice) r.picks.invoice = invoice.id
  else r.picks.noInvoice = true

  // What first (the invoice or the product), then where the money went and at what rate.
  const where = () => {
    const cash = r.open ? cashAccount(r, currency, false) : null
    if (cash) r.picks.cash = cash.code
    const rate = rateFor(r, currency)
    return { cash, rate, intoCash: cash ? `; para ${chip(cash.name)} hesabına girer` : '' }
  }

  if (invoice) {
    const { cash, rate, intoCash } = where()
    const input: RecordPaymentInput = {
      customer: customer.id, amount, currency, date: intent.date, invoice_ids: [invoice.id], idempotency_key: keyOf(r, 'pay'),
      ...(cash ? { cash_account: cash.code } : {}), ...(rate ? { rate } : {}),
    }
    const prep = await preparePayment(c, input)
    if (prep.done) return { step: { t: 'say', paras: ['Bu tahsilat zaten kaydedilmiş; ikinci kez yazılmaz.'] } }
    if (!prep.plan || hasBlocking(prep.problems)) return { step: blocked(prep.problems, `${ek(customer.name, 'abl')} gelen ${chip(money(amount, currency))} kaydedilemiyor:`) }
    const settles = prep.plan.allocations.find((a) => a.invoice_id === invoice.id)
    const what = settles?.settles
      ? `${ek(customer.name, 'gen')} ${chip(String(invoice.number ?? '?'))} numaralı ${chip(money(balanceOf(invoice), invoice.currency))} faturası kapanır`
      : `${ek(customer.name, 'gen')} ${chip(String(invoice.number ?? '?'))} numaralı faturasına ${chip(money(settles?.amount ?? amount, currency))} işlenir; kalan ${chip(money(balanceOf(invoice) - (settles?.amount ?? amount), invoice.currency))}`
    return {
      step: { t: 'ready', picks: r.picks, paras: [`${what}${intoCash}.${rateLine(rate)}${dateLine(r)}`, ...warnLines(prep.problems)] },
      inputs: { payment: input },
    }
  }

  // No invoice to settle: it is a new sale, paid on the spot.
  const lead = mine.length ? `${ek(customer.name, 'gen')} bu tutarda açık faturası yok.` : `${ek(customer.name, 'gen')} açık faturası yok.`
  const product = await findProduct(r, customer, [lead])
  r.picks.product = product.id
  const { cash, rate, intoCash } = where()
  const sale: RecordSaleInput = {
    customer: customer.id, lines: [{ product: product.id, quantity: 1, unit_price: amount }], price_includes_vat: true, currency, date: intent.date,
    idempotency_key: keyOf(r, 'sale'), ...(rate ? { rate } : {}),
  }
  const prep = await prepareSale(c, sale)
  if (!prep.plan || hasBlocking(prep.problems)) return { step: blocked(prep.problems, `${ek(customer.name, 'dat')} ${chip(product.name)} faturası kesilemiyor:`) }
  const t = prep.plan.totals
  const vat = t.vat ? ` (${chip(money(t.net, currency))} + ${chip(money(t.vat, currency))} KDV)` : ''
  const payment: RecordPaymentInput = {
    customer: customer.id, amount, currency, date: intent.date, invoice_ids: [], idempotency_key: keyOf(r, 'pay'),
    ...(cash ? { cash_account: cash.code } : {}), ...(rate ? { rate } : {}),
  }
  return {
    step: {
      t: 'ready', picks: r.picks,
      paras: [`${ek(customer.name, 'dat')} ${chip(product.name)} için ${chip(money(t.gross, currency))} tutarında fatura kesilir${vat} ve tahsilat bu faturaya işlenir${intoCash}.${rateLine(rate)}${dateLine(r)}`, ...warnLines(prep.problems)],
    },
    inputs: { sale, payment },
  }
}

async function sale(r: Run): Promise<{ step: Step; inputs?: Inputs }> {
  const { intent } = r
  const customer = await findParty(r, 'customer')
  r.picks.customer = customer.id
  const product = await findProduct(r, customer)
  r.picks.product = product.id
  const currency = await currencyOf(r, product.currency)
  const listed = product.currency === currency && product.price_cents ? product.price_cents : null
  const price = r.picks.price ?? intent.amount ?? listed
  if (price === null) {
    ask(r, { id: 'price', text: `${chip(product.name)} kaç ${cur(currency)}?`, options: [], free: { placeholder: 'Örn: 1.000', label: 'Fiyat' } })
  }
  const books = booksOf(product)
  const vatMatters = r.open || books.vatRate !== null
  let included = intent.vat ? intent.vat === 'included' : r.picks.vatIncluded
  if (included === undefined && intent.amount === null && books.priceIncludesVat !== undefined) included = books.priceIncludesVat
  if (included === undefined && books.vatRate) {
    ask(r, {
      id: 'vat_inc',
      text: `${chip(money(price, currency))} KDV dahil mi?`,
      options: [{ value: 'inc', label: 'KDV dahil' }, { value: 'exc', label: 'KDV hariç, üstüne eklenir' }],
    })
  }
  const rate = rateFor(r, currency)
  const input: RecordSaleInput = {
    customer: customer.id, lines: [{ product: product.id, quantity: 1, unit_price: price }], price_includes_vat: included ?? false, currency, date: intent.date,
    idempotency_key: keyOf(r, 'sale'), ...(rate ? { rate } : {}),
  }
  const prep = await prepareSale(r.c, input)
  if (!prep.plan || hasBlocking(prep.problems)) return { step: blocked(prep.problems, `${ek(customer.name, 'dat')} ${chip(product.name)} faturası kesilemiyor:`) }
  const t = prep.plan.totals
  const body = t.vat
    ? `${chip(money(t.net, currency))} + %${books.vatRate ?? '?'} KDV ${chip(money(t.vat, currency))} = ${chip(money(t.gross, currency))}`
    : `${chip(money(t.gross, currency))}${vatMatters ? ' (KDV yok)' : ''}`
  return {
    step: { t: 'ready', picks: r.picks, paras: [`${ek(customer.name, 'dat')} 1 × ${chip(product.name)}: ${body}. Fatura kesilir.${rateLine(rate)}${dateLine(r)}`, ...warnLines(prep.problems)] },
    inputs: { sale: input },
  }
}

const BOOKS_NEEDED = 'Giderler ve tedarikçi ödemeleri yalnız defter açıkken kaydediliyor; bu organizasyonda defter açık değil. Defteri (hesap planını) uygulamada, muhasebecinizle birlikte açabilirsiniz; hiçbir şey yazılmadı.'

/** The organization's expense accounts by how much they were used (trial balance debits), plain names only. */
async function usedExpenseAccounts(r: Run): Promise<ChartAccount[]> {
  const leaves = r.chart.filter((a) => a.postable !== false && pack.isExpenseAccount(a.code))
  const tb = r.c.ledger.trialBalance ? await r.c.ledger.trialBalance().catch(() => null) : null
  const used = new Map<string, number>()
  for (const row of tb?.rows ?? []) used.set(row.code, row.debit_total)
  return leaves.sort((a, b) => (used.get(b.code) ?? 0) - (used.get(a.code) ?? 0))
}

async function expense(r: Run): Promise<{ step: Step; inputs?: Inputs }> {
  const { intent } = r
  if (!r.open) say([BOOKS_NEEDED])
  const supplier = intent.party || r.picks.party || r.picks.customer ? await findParty(r, 'supplier') : null
  if (supplier) r.picks.customer = supplier.id
  const currency = await currencyOf(r)
  const amount = intent.amount!
  const d = supplier ? expenseDefaultsOf(supplier) : null

  // Which expense account: picked, remembered for the supplier, or named plainly by what was bought.
  const leaves = r.chart.filter((a) => a.postable !== false && pack.isExpenseAccount(a.code))
  let account = r.picks.account ? leaves.find((a) => a.code === r.picks.account) : undefined
  if (!account && d?.account) account = leaves.find((a) => a.code === d.account)
  if (!account && intent.product) {
    const stem = fold(intent.product).split(' ').map((w) => w.slice(0, Math.max(4, w.length - 2)))
    const hit = leaves.filter((a) => stem.every((w) => fold(a.name).includes(w)))
    if (hit.length === 1) account = hit[0]
  }
  if (!account) {
    const used = (await usedExpenseAccounts(r)).slice(0, 5)
    if (!used.length) say(['Hesap planında gider hesabı yok. Muhasebeciniz Giderler ekranında seçsin.'], [{ label: 'Giderler', href: '/expenses' }])
    ask(r, { id: 'account', text: 'Ne gideri?', options: used.map((a) => ({ value: a.code, label: a.name })) })
  }
  r.picks.account = account.code

  // VAT: said, picked, remembered, or asked once.
  const bankFee = intent.product === 'banka masrafı'
  let vatRate = intent.vatRate ?? r.picks.vatRate ?? (d?.account === account.code ? d.vatRate : null) ?? (intent.vat ? 20 : bankFee ? 0 : null)
  let included = intent.vat ? intent.vat === 'included' : r.picks.vatIncluded
  if (vatRate === null) {
    ask(r, {
      id: 'vat',
      text: `${chip(money(amount, currency))} içinde KDV var mı?`,
      options: [{ value: 'inc20', label: '%20 KDV dahil' }, { value: 'exc20', label: '%20 KDV hariç' }, { value: 'none', label: 'KDV yok' }],
    })
  }
  if (!pack.isVatRate(vatRate)) vatRate = 20
  let reverse = r.picks.reverseCharge ?? d?.reverseCharge ?? null
  if (reverse === null && currency !== r.functional && vatRate > 0) {
    ask(r, {
      id: 'reverse',
      text: 'Yurt dışından alınan bir hizmet mi (sunucu, alan adı, yabancı yazılım)?',
      options: [{ value: 'yes', label: 'Evet, yurt dışı hizmeti' }, { value: 'no', label: 'Hayır' }],
    })
  }
  reverse = !!reverse && vatRate > 0
  if (reverse) included = false
  const vatAccount = vatRate > 0 ? pack.suggestInputVatAccount(r.chart, vatRate, { reverseCharge: reverse }) : null

  const paid = supplier ? null : cashAccount(r, currency, true)
  if (paid) r.picks.cash = paid.code
  const rate = rateFor(r, currency)
  const description = intent.product ?? account.name
  const doc = intent.invoiceNo ?? undefined
  const input: RecordExpenseInput = {
    lines: [{ description, account: account.code, vat_rate: vatRate, ...(vatAccount ? { vat_account: vatAccount } : {}), amount }],
    price_includes_vat: included ?? false, currency, date: intent.date, reverse_charge: reverse,
    ...(supplier ? { supplier: supplier.id } : {}), ...(paid ? { paid_from: paid.code } : {}), ...(rate ? { rate } : {}),
    ...(doc ? { document_no: doc } : {}), ...(!(supplier && doc) ? { idempotency_key: keyOf(r, 'exp') } : {}),
  }
  const prep = await prepareExpense(r.c, input)
  if (prep.existing && prep.problems.some((p) => p.code === 'already_recorded')) {
    return { step: { t: 'say', paras: [`${ek(supplier!.name, 'gen')} ${chip(doc!)} numaralı faturası zaten kayıtlı; ikinci kez yazılmaz.`] } }
  }
  if (!prep.plan || hasBlocking(prep.problems)) return { step: blocked(prep.problems, `${chip(money(amount, currency))} gider kaydedilemiyor:`) }
  const t = prep.plan.totals
  const who = supplier ? `${supplier.name}${doc ? `, ${chip(doc)}` : ''}` : 'Gider'
  const vat = t.vat ? ` (${chip(money(t.net, currency))} + ${chip(money(t.vat, currency))} KDV)` : ''
  const rc = reverse ? ` Yurt dışı hizmeti olduğu için KDV'yi siz beyan edersiniz: ${chip(money(t.reverse_charge_vat, r.functional ?? 'TRY'))} (sorumlu sıfatıyla KDV).` : ''
  const where = paid ? ` ${chip(paid.name)} hesabından ödendi olarak yazılır.` : ` ${ek(supplier!.name, 'dat')} borç olarak yazılır.`
  return {
    step: {
      t: 'ready', picks: r.picks,
      paras: [`${who}: ${chip(money(t.gross, currency))}, ${fold(description) === fold(account.name) ? '' : `${description}, `}${chip(account.name)}${vat}.${rc}${where}${rateLine(rate)}${dateLine(r)}`, ...warnLines(prep.problems)],
    },
    inputs: { expense: input },
  }
}

async function moneyOut(r: Run): Promise<{ step: Step; inputs?: Inputs }> {
  const { intent } = r
  if (!r.open) say([BOOKS_NEEDED])
  const supplier = await findParty(r, 'supplier')
  r.picks.customer = supplier.id
  const currency = await currencyOf(r)
  const amount = intent.amount!
  const cash = cashAccount(r, currency, true)
  r.picks.cash = cash.code
  const rate = rateFor(r, currency)
  const input: RecordSupplierPaymentInput = {
    supplier: supplier.id, amount, currency, date: intent.date, cash_account: cash.code, idempotency_key: keyOf(r, 'out'), ...(rate ? { rate } : {}),
  }
  const prep = await prepareSupplierPayment(r.c, input)
  if (prep.done) return { step: { t: 'say', paras: ['Bu ödeme zaten kaydedilmiş; ikinci kez yazılmaz.'] } }
  if (!prep.plan || hasBlocking(prep.problems)) return { step: blocked(prep.problems, `${ek(supplier.name, 'dat')} ${chip(money(amount, currency))} ödeme kaydedilemiyor:`) }
  const p = prep.plan
  const owed = p.owed > 0
    ? ` Borcunuz ${chip(money(p.owed, currency))}; ${p.remainder ? 'fazlası avans olarak yazılır, muhasebeciniz görür.' : p.to_payable >= p.owed ? 'kapanıyor.' : `kalan ${chip(money(p.owed - p.to_payable, currency))}.`}`
    : ' Görünen bir borcunuz yok; avans olarak yazılır, muhasebeciniz görür.'
  const warn = warnLines(prep.problems).filter((x) => !x.startsWith('Ödeme borçtan fazla'))
  return {
    step: { t: 'ready', picks: r.picks, paras: [`${ek(supplier.name, 'dat')} ${chip(money(amount, currency))}, ${chip(cash.name)} hesabından.${owed}${rateLine(rate)}${dateLine(r)}`, ...warn] },
    inputs: { supplierPayment: input },
  }
}

async function runStep(c: AssistantClients, intent: Intent, picks: Picks, turn: string, today: string): Promise<{ step: Step; inputs?: Inputs }> {
  const open = await booksOpen(c)
  const chart = open ? await c.ledger.accounts() : []
  const functional = open ? (await c.ledger.settings()).functional_currency : null
  const r: Run = { c, intent, picks: { ...picks }, open, functional, chart, turn, today }
  try {
    if (intent.kind === 'money_in') return await moneyIn(r)
    if (intent.kind === 'sale') return await sale(r)
    if (intent.kind === 'expense') return await expense(r)
    if (intent.kind === 'money_out') return await moneyOut(r)
    return { step: { t: 'say', paras: ['Bunu anlayamadım.'] } }
  } catch (e) {
    if (e instanceof Stop) return { step: e.step }
    throw e
  }
}

// ── canned questions ────────────────────────────────────────────────────────────────────────────

const monthStart = (d: string) => `${d.slice(0, 7)}-01`
const MONTH_TR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']
const sums = (m: Map<string, number>) => [...m].filter(([, v]) => v).map(([k, v]) => chip(money(v, k))).join(' ve ') || chip('0,00 TL')
const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v)
const NEEDS_BOOKS = 'Gerisi için defterin açık olması gerekiyor.'

export async function answerTopic(c: AssistantClients, topic: Topic, today: string): Promise<{ paras: string[]; links?: Link[] }> {
  const open = await booksOpen(c)
  const month = MONTH_TR[Number(today.slice(5, 7)) - 1]!
  const tb = async (o?: { from?: string; to?: string }) => (open && c.ledger.trialBalance ? (await c.ledger.trialBalance(o).catch(() => null))?.rows ?? [] : [])
  const leaf = async () => new Set((await c.ledger.accounts({ postable: true }).catch(() => [])).map((a) => a.code))

  if (topic === 'debtors' || topic === 'open_invoices') {
    const inv = (await openInvoices(c)).filter((i) => balanceOf(i) > 0)
    if (!inv.length) return { paras: ['Açık fatura yok; size borçlu görünen kimse yok.'] }
    const total = new Map<string, number>()
    for (const i of inv) add(total, i.currency, balanceOf(i))
    if (topic === 'open_invoices') {
      const oldest = [...inv].sort((a, b) => (a.issued_at ?? 0) - (b.issued_at ?? 0))[0]!
      return {
        paras: [`${inv.length} açık fatura var, toplam ${sums(total)}.`, `En eskisi ${chip(String(oldest.number ?? '?'))} numaralı, ${oldest.customer_name ?? 'bir cari'}: ${chip(money(balanceOf(oldest), oldest.currency))}.`],
        links: [{ label: 'Faturalar', href: '/invoices?status=finalized' }],
      }
    }
    const by = new Map<string, { name: string; cur: Map<string, number>; n: number }>()
    for (const i of inv) {
      const b = by.get(i.customer_id) ?? { name: i.customer_name ?? i.customer_id, cur: new Map(), n: 0 }
      add(b.cur, i.currency, balanceOf(i))
      b.n++
      by.set(i.customer_id, b)
    }
    // Ranked within the most common currency (no rate is invented to compare TL with USD).
    const main = [...total].sort((a, b) => b[1] - a[1])[0]![0]
    const top = [...by.values()].sort((a, b) => (b.cur.get(main) ?? 0) - (a.cur.get(main) ?? 0))[0]!
    return {
      paras: [`${by.size} cari size toplam ${sums(total)} borçlu.`, `En çok ${top.name}: ${sums(top.cur)} (${top.n} açık fatura).`],
      links: [{ label: 'Faturalar', href: '/invoices?status=finalized' }],
    }
  }

  if (topic === 'bank') {
    if (!open) return { paras: ['Banka bakiyesi defterden okunur; bu organizasyonda defter açık değil.', 'Faturalardan söyleyebileceğim: "açık faturalar" ya da "kim borçlu" diye sorun.'] }
    const leaves = await leaf()
    const rows = (await tb()).filter((x) => leaves.has(x.code) && pack.cashRoots.some((root) => under(x.code, root)))
    if (!rows.length) return { paras: ['Defterde kasa ya da banka hareketi yok.'] }
    const total = new Map<string, number>()
    const parts: string[] = []
    for (const x of rows) {
      const fx = Object.entries(x.currency_balances ?? {}).filter(([, v]) => v)
      if (fx.length) for (const [k, v] of fx) add(total, k, v)
      else add(total, 'TRY', x.debit_balance - x.credit_balance)
      const shown = fx.length ? fx.map(([k, v]) => money(v, k)).join(', ') : money(x.debit_balance - x.credit_balance, 'TRY')
      if (fx.length || x.debit_balance - x.credit_balance) parts.push(`${x.name} ${chip(shown)}`)
    }
    return { paras: [`Kasada ve bankalarda ${sums(total)} var.`, `${parts.slice(0, 4).join(', ')}${parts.length > 4 ? ` ve ${parts.length - 4} hesap daha` : ''}.`], links: [{ label: 'Mizan', href: '/ledger/reports' }] }
  }

  if (topic === 'payables') {
    if (!open) return { paras: ['Tedarikçilere borçlar defterden okunur; bu organizasyonda defter açık değil.', NEEDS_BOOKS] }
    const leaves = await leaf()
    const rows = (await tb()).filter((x) => leaves.has(x.code) && under(x.code, pack.payablesRoot) && x.credit_balance > 0)
    if (!rows.length) return { paras: ['Defterde tedarikçilere görünen bir borcunuz yok.'] }
    const total = new Map<string, number>()
    for (const x of rows) add(total, 'TRY', x.credit_balance)
    const top = [...rows].sort((a, b) => b.credit_balance - a.credit_balance)[0]!
    const topFx = Object.entries(top.currency_balances ?? {}).filter(([, v]) => v).map(([k, v]) => money(-v, k))
    return { paras: [`${rows.length} tedarikçiye toplam ${sums(total)} borcunuz var.`, `En büyüğü ${top.name}: ${chip(topFx.length ? topFx.join(', ') : money(top.credit_balance, 'TRY'))}.`], links: [{ label: 'Giderler', href: '/expenses' }] }
  }

  if (topic === 'month_in') {
    if (open) {
      const leaves = await leaf()
      const rows = (await tb({ from: monthStart(today), to: today })).filter((x) => leaves.has(x.code) && pack.cashRoots.some((root) => under(x.code, root)))
      const inn = rows.reduce((s, x) => s + x.debit_total, 0)
      return { paras: [`${month} ayında kasaya ve bankalara ${chip(money(inn, 'TRY'))} girdi (hesaplar arası aktarımlar dahil).`, 'Ayrıntı mizanda.'], links: [{ label: 'Mizan', href: '/ledger/reports' }] }
    }
    const from = Date.parse(`${monthStart(today)}T00:00:00+03:00`)
    const got = new Map<string, number>()
    for (let page = 0; page < 20; page++) {
      const rows = (await c.invoice.transactions({ limit: 500, offset: page * 500 })) as Array<{ amount_cents: number; currency?: string; created_at?: number; kind?: string }>
      for (const t of rows) {
        const at = t.created_at ? (t.created_at < 1e12 ? t.created_at * 1000 : t.created_at) : 0
        if (at >= from && (t.kind ?? 'payment') === 'payment') add(got, t.currency ?? 'TRY', t.amount_cents)
      }
      if (rows.length < 500) break
    }
    return { paras: [`${month} ayında faturalara ${sums(got)} tahsilat işlendi.`, `Bankaya giren her şeyi görmek için defterin açık olması gerekiyor.`] }
  }

  if (topic === 'top_expense') {
    if (!open) return { paras: ['Giderler defterden okunur; bu organizasyonda defter açık değil.', NEEDS_BOOKS] }
    const leaves = await leaf()
    const rows = (await tb({ from: `${today.slice(0, 4)}-01-01`, to: today })).filter((x) => leaves.has(x.code) && pack.isExpenseAccount(x.code) && x.debit_balance > 0)
    if (!rows.length) return { paras: ['Bu yıl defterde gider yok.'] }
    const total = rows.reduce((s, x) => s + x.debit_balance, 0)
    const top = [...rows].sort((a, b) => b.debit_balance - a.debit_balance)[0]!
    return { paras: [`Bu yıl bugüne kadar ${chip(money(total, 'TRY'))} gider yazıldı.`, `En büyük kalem ${top.name}: ${chip(money(top.debit_balance, 'TRY'))}.`], links: [{ label: 'Giderler', href: '/expenses' }] }
  }

  // vat
  if (open && c.ledger.vat) {
    const v = await c.ledger.vat({ from: monthStart(today), to: today }).catch(() => null)
    if (v) return { paras: [`${month} ayında hesaplanan KDV ${chip(money(v.output, 'TRY'))}, indirilecek KDV ${chip(money(v.input, 'TRY'))}.`, v.payable > 0 ? `Şimdilik ödenecek KDV ${chip(money(v.payable, 'TRY'))}.` : 'Şimdilik ödenecek KDV yok; devreden KDV var.'] }
  }
  const from = Date.parse(`${monthStart(today)}T00:00:00+03:00`)
  const vat = new Map<string, number>()
  for (const st of ['finalized', 'paid']) {
    for (let page = 0; page < 20; page++) {
      const rows = await c.invoice.list({ status: st, limit: 200, offset: page * 200 })
      for (const i of rows) {
        const at = i.issued_at ? (i.issued_at < 1e12 ? i.issued_at * 1000 : i.issued_at) : 0
        if (at < from) continue
        for (const l of i.lines) if (pack.readVatLine(l) !== null) add(vat, i.currency, l.amount_cents)
      }
      if (rows.length < 200) break
    }
  }
  return { paras: [`${month} ayında kesilen faturalardaki KDV ${sums(vat)}.`, `İndirilecek KDV ve ödenecek tutar için ${open ? 'defterin KDV raporuna bakın' : 'defterin açık olması gerekiyor'}.`] }
}

// ── the conversation ────────────────────────────────────────────────────────────────────────────

export const newState = (): ConvState => ({ v: 1, turn: uid(), intent: null, picks: {}, pending: null, ready: false })

const agent = (paras: string[], extra: Partial<Message> = {}): Message => ({ id: uid(), who: 'agent', paras, ...extra })

/** The first message of a conversation. */
export function greeting(books: boolean): Message {
  return agent(
    [books
      ? 'Merhaba. Ne olduğunu yazın: gelen para, kesilen fatura, gelen gider ya da yapılan ödeme. Plana çeviririm, siz onaylayınca kaydederim.'
      : 'Merhaba. Defter açık değil; gelen parayı ve kestiğiniz faturaları kaydedebilirim. Ne olduğunu yazın.'],
    { examples: [...(books ? EXAMPLES.books : EXAMPLES.noBooks)] },
  )
}

function notUnderstood(intent: Intent, books: boolean): Message {
  const why = intent.reason === 'tutar yok' ? ' Tutarı da yazın.' : intent.reason === 'henüz olmamış bir şey' ? ' Olmuş bir şeyi yazın; ileride olacakları kaydetmiyorum.' : ''
  return agent([`Bunu anlayamadım.${why} Şöyle yazabilirsiniz:`], { examples: [...(books ? EXAMPLES.books : EXAMPLES.noBooks)] })
}

function stepMessages(step: Step): { messages: Message[]; pending: QuestionKind | null; ready: boolean } {
  if (step.t === 'ask') return { messages: [agent(step.pre, { question: step.q })], pending: step.q.id, ready: false }
  if (step.t === 'ready') return { messages: [agent(step.paras, { confirm: true })], pending: null, ready: true }
  return { messages: [agent(step.paras, step.links?.length ? { links: step.links } : {})], pending: null, ready: false }
}

/** Check a state sent back by the browser; anything off is a fresh conversation. */
export function readState(x: unknown, today = todayIstanbul()): ConvState | null {
  if (!x || typeof x !== 'object') return null
  const s = x as Record<string, unknown>
  if (s['v'] !== 1 || typeof s['turn'] !== 'string' || !/^[0-9a-f-]{8,64}$/i.test(s['turn'])) return null
  const str = (v: unknown, max = 200) => (typeof v === 'string' && v.length <= max ? v : undefined)
  // The intent is parsed again from its sentence: nothing in it is taken on trust.
  let intent: Intent | null = null
  const i = s['intent']
  if (i !== null && i !== undefined) {
    const text = typeof i === 'object' ? str((i as Record<string, unknown>)['text'], 500) : undefined
    if (text === undefined) return null
    intent = parse(text, { today })
    if (intent.kind === 'unknown' || intent.kind === 'question') intent = null
  }
  const p = (s['picks'] ?? {}) as Record<string, unknown>
  const picks: Picks = {}
  for (const k of ['party', 'customer', 'product', 'productText', 'invoice', 'cash', 'rate', 'account', 'currency'] as const) {
    const v = str(p[k], 120)
    if (v !== undefined && v.trim()) picks[k] = v.trim()
  }
  for (const k of ['productOther', 'noInvoice', 'vatIncluded', 'reverseCharge'] as const) if (typeof p[k] === 'boolean') picks[k] = p[k] as boolean
  if (typeof p['vatRate'] === 'number' && pack.isVatRate(p['vatRate'])) picks.vatRate = p['vatRate']
  if (typeof p['price'] === 'number' && Number.isSafeInteger(p['price']) && p['price'] > 0) picks.price = p['price']
  if (picks.currency && !['TRY', 'USD', 'EUR'].includes(picks.currency)) delete picks.currency
  if (picks.rate && !isRate(picks.rate)) delete picks.rate
  const pending = typeof s['pending'] === 'string' && /^[a-z_]{2,20}$/.test(s['pending']) ? (s['pending'] as QuestionKind) : null
  return { v: 1, turn: s['turn'], intent, picks, pending, ready: s['ready'] === true }
}

export interface CoreOpts {
  today?: string
}

/** The person typed a sentence: a new turn. */
export async function coreAsk(c: AssistantClients, text: string, o: CoreOpts = {}): Promise<Reply> {
  const today = o.today ?? todayIstanbul()
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, 500)
  const intent = parse(clean, { today })
  const state = { ...newState(), intent }
  if (intent.kind === 'unknown') return { state: { ...state, intent: null }, messages: [notUnderstood(intent, await booksOpen(c))], wrote: false }
  if (intent.kind === 'question') {
    const a = await answerTopic(c, intent.topic!, today)
    return { state: { ...state, intent: null }, messages: [agent(a.paras, a.links ? { links: a.links } : {})], wrote: false }
  }
  const { step } = await runStep(c, intent, state.picks, state.turn, today)
  const m = stepMessages(step)
  return { state: { ...state, picks: 'picks' in step ? step.picks : state.picks, pending: m.pending, ready: m.ready }, messages: m.messages, wrote: false }
}

/** The person answered the pending question. The question is computed again here, and the answer must be one of its choices. */
export async function coreAnswer(c: AssistantClients, s: ConvState, questionId: string, choice: string, o: CoreOpts = {}): Promise<Reply> {
  const today = o.today ?? todayIstanbul()
  if (!s.intent) return { state: newState(), messages: [agent(['Bu konuşma bitti; ne olduğunu yeniden yazın.'])], wrote: false }
  const intent = s.intent
  const now = await runStep(c, intent, s.picks, s.turn, today)
  if (now.step.t !== 'ask' || now.step.q.id !== questionId) {
    const m = stepMessages(now.step)
    return { state: { ...s, picks: 'picks' in now.step ? now.step.picks : s.picks, pending: m.pending, ready: m.ready }, messages: [agent(['Bu soru artık geçerli değil.']), ...m.messages], wrote: false }
  }
  const q = now.step.q
  const picks: Picks = { ...now.step.picks }
  const text = choice.trim().slice(0, 120)
  const offered = q.options.some((x) => x.value === text)
  let wrote = false
  let retry: string | null = null
  switch (q.id) {
    case 'party':
      if (text) picks.party = text
      break
    case 'customer':
    case 'invoice':
    case 'cash':
    case 'account':
      if (!offered) retry = 'Lütfen düğmelerden birini seçin.'
      else if (q.id === 'customer') picks.customer = text
      else if (q.id === 'invoice' && text === 'none') picks.noInvoice = true
      else if (q.id === 'invoice') picks.invoice = text
      else if (q.id === 'cash') picks.cash = text
      else picks.account = text
      break
    case 'new_customer': {
      if (!offered) {
        retry = 'Lütfen düğmelerden birini seçin.'
        break
      }
      const role: Role = intent.kind === 'expense' || intent.kind === 'money_out' ? 'supplier' : 'customer'
      const name = (picks.party ?? intent.party ?? '').trim()
      // Never two caris for one click: an exact name already there is taken.
      const same = (await c.customers.list({ q: name, limit: 20 })).find((x) => foldName(x.name) === foldName(name))
      const made = same ?? (await c.customers.create({ name, roles: [role] }))
      wrote = !same
      picks.customer = made.id
      break
    }
    case 'product':
      if (!offered) retry = 'Lütfen düğmelerden birini seçin.'
      else if (text === '__other') {
        picks.productOther = true
        delete picks.productText
      }
      else picks.product = text
      break
    case 'product_text':
      if (text) picks.productText = text
      break
    case 'rate': {
      const rate = readRate(text)
      if (rate) picks.rate = rate
      else retry = 'Kuru okuyamadım. Örneğin 34,52 yazın.'
      break
    }
    case 'price': {
      const price = readPrice(text)
      if (price) picks.price = price
      else retry = 'Fiyatı okuyamadım. Örneğin 1.000 yazın.'
      break
    }
    case 'vat':
      if (text === 'inc20' || text === 'exc20') {
        picks.vatRate = 20
        picks.vatIncluded = text === 'inc20'
      } else if (text === 'none') {
        picks.vatRate = 0
        picks.vatIncluded = false
      } else retry = 'Lütfen düğmelerden birini seçin.'
      break
    case 'vat_inc':
      if (text === 'inc' || text === 'exc') picks.vatIncluded = text === 'inc'
      else retry = 'Lütfen düğmelerden birini seçin.'
      break
    case 'reverse':
      if (text === 'yes' || text === 'no') picks.reverseCharge = text === 'yes'
      else retry = 'Lütfen düğmelerden birini seçin.'
      break
    case 'currency':
      if (offered) picks.currency = text
      else retry = 'Lütfen düğmelerden birini seçin.'
      break
  }
  if (retry) return { state: { ...s, picks, pending: q.id, ready: false }, messages: [agent([retry], { question: q })], wrote }
  const next = await runStep(c, intent, picks, s.turn, today)
  const m = stepMessages(next.step)
  return { state: { ...s, intent, picks: 'picks' in next.step ? next.step.picks : picks, pending: m.pending, ready: m.ready }, messages: m.messages, wrote }
}

/** "Kaydet": record the ready plan through @tallyroll/flows, keyed by the turn, so a second click records nothing new. */
export async function coreConfirm(c: AssistantClients, s: ConvState, o: CoreOpts = {}): Promise<Reply> {
  const today = o.today ?? todayIstanbul()
  if (!s.intent || !s.ready) return { state: s, messages: [agent(['Kaydedilecek hazır bir plan yok.'])], wrote: false }
  const intent = s.intent
  const t0 = Date.now()
  const { step, inputs } = await runStep(c, intent, s.picks, s.turn, today)
  if (step.t !== 'ready' || !inputs) {
    const m = stepMessages(step)
    return { state: { ...s, pending: m.pending, ready: m.ready }, messages: [agent(['Plan değişti; kaydetmeden önce bir daha bakın.']), ...m.messages], wrote: false }
  }
  const fresh = newState()
  const done = (paras: string[], links: Link[]): Reply => ({
    state: fresh,
    messages: [agent(paras, { links }), { id: uid(), who: 'div', paras: [`✓ ${Math.max(1, Math.round((Date.now() - t0) / 1000))} sn'de tamamlandı`] }],
    wrote: true,
  })
  const failed = (problems: Problem[], lead: string): Reply => {
    const b = blocked(problems, lead) as Extract<Step, { t: 'blocked' }>
    return { state: { ...s, ready: false }, messages: [agent(b.paras, { links: b.links })], wrote: false }
  }
  const paper: Link = { label: 'kâğıtta göster', href: `/?l=2&m=${intent.date.slice(0, 7)}&d=${intent.date}` }
  const entryLink = (id: string | undefined | null): Link[] => (id ? [{ label: 'Fişi aç', href: `/ledger/entries?id=${encodeURIComponent(id)}` }] : [])

  if (inputs.sale) {
    const sr = await recordSale(c, inputs.sale)
    if (!sr.invoice || hasBlocking(sr.problems)) return failed(sr.problems, 'Fatura kesilemedi:')
    const invLink: Link = { label: 'Faturayı aç', href: `/invoices?saved=sale&no=${sr.invoice.number ?? ''}` }
    if (!inputs.payment) {
      return done([`Kaydedildi: ${chip(String(sr.invoice.number ?? '?'))} numaralı fatura kesildi, ${chip(money(sr.invoice.total_cents, sr.invoice.currency))}.`], [invLink, ...entryLink(sr.entry?.id), paper])
    }
    const pr = await recordPayment(c, { ...inputs.payment, invoice_ids: [sr.invoice.id] })
    if (!pr.payment || hasBlocking(pr.problems)) {
      return failed(pr.problems, `${chip(String(sr.invoice.number ?? '?'))} numaralı fatura kesildi ama tahsilat işlenmedi. Tekrar "Kaydet"e basarsanız ikinci fatura kesilmez, tahsilat tamamlanır:`)
    }
    return done(
      [`Kaydedildi: ${chip(String(sr.invoice.number ?? '?'))} numaralı fatura kesildi ve ödendi olarak kapandı, ${chip(money(sr.invoice.total_cents, sr.invoice.currency))}.`],
      [invLink, ...entryLink(sr.entry?.id), ...(pr.entry ? [{ label: 'Tahsilat fişi', href: `/ledger/entries?id=${encodeURIComponent(pr.entry.id)}` }] : []), paper],
    )
  }
  if (inputs.payment) {
    const pr = await recordPayment(c, inputs.payment)
    if (!pr.payment || hasBlocking(pr.problems)) return failed(pr.problems, 'Tahsilat kaydedilemedi:')
    const inv = pr.invoices[0]
    const closed = inv && inv.total_cents - inv.amount_paid_cents <= 0
    return done(
      [`Kaydedildi: ${chip(money(inputs.payment.amount, inputs.payment.currency))}${inv ? `, ${chip(String(inv.number ?? '?'))} numaralı fatura ${closed ? 'ödendi olarak kapandı' : 'kısmen ödendi'}` : ''}.`],
      [{ label: 'Faturalar', href: '/invoices' }, ...entryLink(pr.entry?.id), paper],
    )
  }
  if (inputs.expense) {
    const er = await recordExpense(c, inputs.expense)
    if (!er.entry || hasBlocking(er.problems)) return failed(er.problems, 'Gider kaydedilemedi:')
    return done([`Kaydedildi: ${chip(money(er.plan?.totals.gross ?? inputs.expense.lines[0]!.amount!, inputs.expense.currency))} gider${er.supplier ? `, ${er.supplier.name}` : ''}.`], [...entryLink(er.entry.id), { label: 'Giderler', href: '/expenses' }, paper])
  }
  if (inputs.supplierPayment) {
    const sp = await recordSupplierPayment(c, inputs.supplierPayment)
    if (!sp.entry || hasBlocking(sp.problems)) return failed(sp.problems, 'Ödeme kaydedilemedi:')
    return done([`Kaydedildi: ${sp.supplier ? `${ek(sp.supplier.name, 'dat')} ` : ''}${chip(money(inputs.supplierPayment.amount, inputs.supplierPayment.currency))} ödeme.`], [...entryLink(sp.entry.id), { label: 'Giderler', href: '/expenses' }, paper])
  }
  return { state: s, messages: [agent(['Kaydedilecek bir şey yok.'])], wrote: false }
}
