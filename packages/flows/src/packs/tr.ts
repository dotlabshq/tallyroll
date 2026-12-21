// Turkey: the posting rules on the THP (Tekdüzen Hesap Planı). Every Turkish account number in
// this package is in this file and nowhere else.
//
//   sale      120 Alıcılar (receivable, gross)  /  600–602 … (net per revenue account)
//                                                 391 Hesaplanan KDV (VAT per rate)
//   payment   100 Kasa or 102 Bankalar           /  120 Alıcılar (what settles invoices)
//                                                 340 Alınan sipariş avansları (the rest)
//   FX        646 Kambiyo kârları (gain), 656 Kambiyo zararları (loss)
//   KDV       0, 1, 10, 20 percent; per invoice line, half up
//
//   expense   15x / 25x–26x / 180 / 280 / 7xx / 63x, 65x–66x, 68x (net per account)
//             191 İndirilecek KDV (VAT per rate)    /  320 Satıcılar (payable, gross)
//                                                      or 100 / 102 when paid on the spot
//   KDV-2     191 (VAT)  /  360 Ödenecek vergi ve fonlar (sorumlu sıfatıyla KDV); 320 takes the net
//   paying    320 Satıcılar (what is owed)           /  100 Kasa or 102 Bankalar
//             159 Verilen sipariş avansları (the rest)

import type { ExpenseKind, RulePack } from '../pack.ts'
import type { ChartAccount } from '../types.ts'

const under = (code: string, root: string) => code === root || code.startsWith(`${root}.`)
const ledgerAccount = (code: string) => code.split('.')[0] ?? ''

/** Class 6 income ledger accounts (THP): 600–603 sales, 640–649 other ordinary income, 670–679 extraordinary income. */
const INCOME = new Set(['600', '601', '602', '603', '640', '641', '642', '643', '644', '645', '646', '647', '648', '649', '670', '671', '679'])

/**
 * Ledger accounts a purchase may debit (THP). Stock 150–157 (158 is a contra account, 159 the
 * advances paid); tangible and intangible fixed assets 250–268 without the contra accounts 257
 * and 268 and the advances 259; prepaid 180 and 280; the class 7 cost centres, 710 … 780 on the
 * 7/A chart (not their variance, "yansıtma" or linking accounts, which a purchase never debits)
 * and 790–797 on the 7/B chart (not 798 yansıtma, 799 production cost); and the class 6 expense
 * accounts a company that keeps no class 7 debits directly: 630–632 operating expenses, 653–659
 * other ordinary expenses, 660–661 financing expenses, 680–689 extraordinary expenses.
 */
function isExpenseLedger(n: number): boolean {
  if (n >= 150 && n <= 157) return true
  if (n >= 250 && n <= 268) return n !== 257 && n !== 259 && n !== 268
  if (n === 180 || n === 280) return true
  if (n >= 710 && n <= 780) return n % 10 === 0
  if (n >= 790 && n <= 797) return true
  return (n >= 630 && n <= 632) || (n >= 653 && n <= 659) || n === 660 || n === 661 || (n >= 680 && n <= 689)
}

const VAT_RATES = [0, 1, 10, 20] as const
const VAT_ROOT = '391'
const INPUT_VAT_ROOT = '191'
const REVERSE_CHARGE_ROOT = '360'

/** An account kept for VAT paid as the responsible party ("sorumlu sıfatıyla", the KDV-2 return). */
const RESPONSIBLE = /sorumlu|kdv\s*-?\s*2(?![\d.,])/i

/** "% 20" or "%20" in a name, not "% 200", nor "% 1" inside "% 10". */
const ratePattern = (rate: number) => new RegExp(`%\\s*${rate}(?![\\d.,])`)

const firstByCode = (chart: ChartAccount[], test: (a: ChartAccount) => boolean) =>
  chart.filter((a) => a.postable !== false && test(a)).sort((a, b) => a.code.localeCompare(b.code))[0]?.code ?? null

/** "KDV %20". The rate is written without a space so the line reads as it does on a Turkish invoice. */
const VAT_LINE = /^KDV %(\d{1,2})$/

// ── what money paid out was for (the year sheet's outflow rows) ─────────────────────────────────
//
// An accountant reads and corrects this table. A cash-out entry's other side (the account debited
// when 100 / 102 is credited) is classified by its ledger account (the first segment of the code)
// first; only for the roots below marked "by name", and for every root not listed, the account's
// name decides, by the keywords further down (tax first, then people, then infrastructure), and
// "other" when none matches.
//
//   tax             190 Devreden KDV, 191 İndirilecek KDV (VAT paid at customs), 193 Peşin ödenen
//                   vergiler, 360 Ödenecek vergi ve fonlar (KDV, stopaj, damga), 361 Ödenecek sosyal
//                   güvenlik kesintileri (payments to SGK; an account named "işveren", the employer's
//                   share, is people), 368 / 369 vadesi geçmiş / diğer yükümlülükler, 370 / 371
//                   dönem kârı vergi karşılıkları, 391 Hesaplanan KDV
//   people          135 Personelden alacaklar, 195 İş avansları, 196 Personel avansları, 335
//                   Personele borçlar (net wages)
//   suppliers       159 Verilen sipariş avansları, 320 Satıcılar, 321 Borç senetleri, 329 Diğer
//                   ticari borçlar (the sheet looks further when it can: the expense the payment
//                   settles, or the supplier's remembered expense account)
//   other           300–309 bank loans and credit-card debt, 131 / 331 partners, 500 capital
//   by name         everything else, the class 6 and 7 expense accounts and stock and fixed assets
//                   included (740 / 770 "ÜCRET GİDERİ" is people, "SUNUCU" infrastructure, "DAMGA
//                   VERGİSİ" tax)

const KIND_BY_ROOT: Record<string, ExpenseKind> = {
  '190': 'tax', '191': 'tax', '193': 'tax', '360': 'tax', '361': 'tax', '368': 'tax', '369': 'tax', '370': 'tax', '371': 'tax', '391': 'tax',
  '135': 'people', '195': 'people', '196': 'people', '335': 'people',
  '159': 'suppliers', '320': 'suppliers', '321': 'suppliers', '329': 'suppliers',
  '300': 'other', '301': 'other', '303': 'other', '304': 'other', '305': 'other', '306': 'other', '308': 'other', '309': 'other',
  '131': 'other', '331': 'other', '500': 'other',
}

/** Keywords on the account's name, matched lower-cased with Turkish letters folded (ı→i, ş→s, ğ→g, ü→u, ö→o, ç→c). */
const KIND_BY_NAME: Array<[ExpenseKind, RegExp]> = [
  ['tax', /vergi|damga|\bharc(lari)?\b|\bkdv\b|stopaj|\bbsmv\b|\botv\b/],
  ['people', /ucret|maas|personel|\bsgk\b|sigorta prim|issizlik|kidem|ihbar|eleman|bordro|yemek karti/],
  ['infrastructure', /sunucu|server|hosting|barindirma|yazilim|software|lisans|domain|alan adi|bilgi islem|bilisim|internet|telefon|iletisim|\bgsm\b|cloud|bulut|e-?posta|\bmail\b|abonelik|veri merkezi/],
]

/** "İŞSİZLİK SİGORTASI" → "issizlik sigortasi"; "HOSTING" stays "hosting" (no dotless ı). */
const fold = (name: string) =>
  name.toLocaleLowerCase('tr-TR').replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '')

const EMPLOYER_SHARE = /isveren/

function expenseKind(code: string, name?: string): ExpenseKind {
  const root = ledgerAccount(code)
  const folded = name ? fold(name) : ''
  const byRoot = KIND_BY_ROOT[root]
  if (byRoot) return root === '361' && EMPLOYER_SHARE.test(folded) ? 'people' : byRoot
  for (const [kind, re] of KIND_BY_NAME) if (re.test(folded)) return kind
  return 'other'
}

export const tr: RulePack = {
  id: 'tr',
  country: 'TR',
  timeZone: 'Europe/Istanbul',

  receivablesRoot: '120',
  advancesRoot: '340',
  cashRoots: ['100', '102'],
  partnerPayablesRoot: '331',
  fxGainRoot: '646',
  fxLossRoot: '656',
  payablesRoot: '320',
  supplierAdvancesRoot: '159',
  reverseChargeRoot: REVERSE_CHARGE_ROOT,

  receivableRoots: ['120', '121', '127'],
  payableRoots: ['320', '321', '329'],
  outputVatRoot: VAT_ROOT,
  inputVatRoot: INPUT_VAT_ROOT,
  expenseKinds: ['infrastructure', 'people', 'tax', 'suppliers', 'other'],
  expenseKind,

  vatRates: VAT_RATES,
  isVatRate: (n: unknown): n is number => typeof n === 'number' && (VAT_RATES as readonly number[]).includes(n),
  vatRounding: 'line_half_up',

  isRevenueAccount: (code) => INCOME.has(ledgerAccount(code)),
  isVatAccount: (code) => under(code, VAT_ROOT) && code !== VAT_ROOT,

  /**
   * The first postable account under 391 (by code) whose name carries the percentage, "% 20" or
   * "%20" (not "% 200", nor "% 1" inside "% 10"). The same rule as the app's product form.
   */
  suggestVatAccount(chart: ChartAccount[], rate: number) {
    if (!rate) return null
    const re = ratePattern(rate)
    return firstByCode(chart, (a) => under(a.code, VAT_ROOT) && re.test(a.name))
  },

  isExpenseAccount: (code) => /^\d{3}$/.test(ledgerAccount(code)) && isExpenseLedger(Number(ledgerAccount(code))),
  isInputVatAccount: (code) => under(code, INPUT_VAT_ROOT) && code !== INPUT_VAT_ROOT,

  /**
   * The first postable account under 191 whose name carries the percentage. A name that says
   * "sorumlu" (or "KDV-2") is the account for VAT paid as the responsible party: with
   * `reverseCharge` such an account is taken first (with the rate in its name, then one whose name
   * carries no rate at all), then an ordinary one; without it, such an account is never suggested.
   */
  suggestInputVatAccount(chart: ChartAccount[], rate: number, o: { reverseCharge?: boolean } = {}) {
    if (!rate) return null
    const re = ratePattern(rate)
    const under191 = (a: ChartAccount) => under(a.code, INPUT_VAT_ROOT) && a.code !== INPUT_VAT_ROOT
    const ordinary = firstByCode(chart, (a) => under191(a) && re.test(a.name) && !RESPONSIBLE.test(a.name))
    if (!o.reverseCharge) return ordinary
    return firstByCode(chart, (a) => under191(a) && RESPONSIBLE.test(a.name) && re.test(a.name))
      ?? firstByCode(chart, (a) => under191(a) && RESPONSIBLE.test(a.name) && !/%\s*\d/.test(a.name))
      ?? ordinary
  },

  /** The first postable account under 360 whose name says "sorumlu" (or "KDV-2"). */
  suggestReverseChargeAccount: (chart: ChartAccount[]) =>
    firstByCode(chart, (a) => under(a.code, REVERSE_CHARGE_ROOT) && a.code !== REVERSE_CHARGE_ROOT && RESPONSIBLE.test(a.name)),

  vatLine: (rate, vat) => ({ description: `KDV %${rate}`, quantity: 1, unit_price_cents: vat }),
  readVatLine(line) {
    if (line.product_id) return null
    const m = VAT_LINE.exec(line.description.trim())
    if (!m) return null
    const rate = Number(m[1])
    return (VAT_RATES as readonly number[]).includes(rate) && rate > 0 ? rate : null
  },

  text: {
    sale: (customer) => `Satış: ${customer}`,
    payment: (customer) => `Tahsilat: ${customer}`,
    advance: (customer, amount) => `${customer}: ${amount} hiçbir faturayı kapatmadı, alınan avansa yazıldı. Hangi faturaya ait olduğunu kontrol edin.`,
    expense: (party) => `Gider: ${party}`,
    supplierPayment: (supplier) => `Ödeme: ${supplier}`,
    advancePaid: (supplier, amount) => `${supplier}: ${amount} borçtan fazla ödendi, verilen avansa yazıldı. Hangi faturaya ait olduğunu kontrol edin.`,
  },
}
