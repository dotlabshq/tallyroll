// The Asistan's ear: one Turkish sentence about money becomes an intent, by rules, with no model
// and no service call. It is a row of small matchers, each taking its piece out of the sentence
// (a date, an invoice number, an amount, "+ KDV", a bank's name) so the next one sees less; then
// the verb decides the kind and what is left names the party and the product. Whatever it cannot
// read stays null: the resolver turns a missing piece into its one question, never into a guess.
// Pure: safe to import anywhere, tested by parse.test.ts (`node --test`).

export type IntentKind = 'money_in' | 'sale' | 'expense' | 'money_out' | 'question' | 'unknown'

/** The canned questions the panel answers from the services. */
export type Topic = 'bank' | 'debtors' | 'payables' | 'month_in' | 'top_expense' | 'vat' | 'open_invoices'

export interface Intent {
  kind: IntentKind
  /** The sentence as typed (trimmed). */
  text: string
  /** The party's name with its case suffix taken off ("ABC Yazılım'dan" → "ABC Yazılım"). */
  party: string | null
  /** The same words as written, suffix kept, for a second search when the first finds nothing. */
  partyRaw: string | null
  /** Minor units (kuruş, cent). */
  amount: number | null
  /** ISO code: TRY, USD, EUR. Null when a number came with no currency. */
  currency: string | null
  /** An invoice number said in the sentence ("12 numaralı", "R0012345"). */
  invoiceNo: string | null
  /** `YYYY-MM-DD`, Europe/Istanbul; today when none was said. */
  date: string
  dateSaid: boolean
  /** "KDV dahil" → included, "+ KDV" / "KDV hariç" → excluded. */
  vat: 'included' | 'excluded' | null
  /** "%10 KDV" → 10. */
  vatRate: number | null
  /** The product or, for an expense, what was bought ("kira", "banka masrafı"). */
  product: string | null
  /** A bank or the till named in the sentence ("Ziraat", "Garanti", "kasa"). */
  bank: string | null
  topic: Topic | null
  /** For `unknown`: why, in a few Turkish words. */
  reason: string | null
}

// ── text helpers ────────────────────────────────────────────────────────────────────────────────

const APOS = /[’'`´‘]/g

/** Turkish-aware lower case folded to ASCII: "Yazılım'DAN" → "yazilim'dan". Same length as the input. */
export function fold(s: string): string {
  return s
    .replace(/İ/g, 'i')
    .replace(/I/g, 'ı')
    .toLocaleLowerCase('tr-TR')
    .replace(/[çğıöşü]/g, (ch) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' })[ch] ?? ch)
}

/** Today in Istanbul. */
export function todayIstanbul(now = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now))
}

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

function validDate(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null
  const iso = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  const t = new Date(`${iso}T00:00:00Z`)
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === iso ? iso : null
}

/**
 * A written amount as minor units, or null. "1.234,56", "1234.56", "1,234.56", "12.000", "58,31",
 * "100". More than two decimals is not an amount.
 */
export function toMinor(raw: string): number | null {
  const s = raw.replace(/[.,]$/, '')
  if (!/^\d[\d.,]*$/.test(s)) return null
  let intPart: string
  let dec = ''
  const lastDot = s.lastIndexOf('.')
  const lastComma = s.lastIndexOf(',')
  if (lastDot >= 0 && lastComma >= 0) {
    const sep = lastDot > lastComma ? '.' : ','
    const other = sep === '.' ? ',' : '.'
    const at = s.lastIndexOf(sep)
    intPart = s.slice(0, at)
    dec = s.slice(at + 1)
    if (intPart.includes(sep) || !/^\d{1,3}([.,]\d{3})*$/.test(intPart)) return null
    intPart = intPart.split(other).join('')
  } else if (lastComma >= 0) {
    const parts = s.split(',')
    if (parts.length === 2 && parts[1]!.length <= 2) {
      intPart = parts[0]!
      dec = parts[1]!
    } else if (parts.slice(1).every((p) => p.length === 3) && parts[0]!.length <= 3) intPart = parts.join('')
    else return null
  } else if (lastDot >= 0) {
    const parts = s.split('.')
    if (parts.slice(1).every((p) => p.length === 3) && parts[0]!.length <= 3) intPart = parts.join('')
    else if (parts.length === 2 && parts[1]!.length <= 2) {
      intPart = parts[0]!
      dec = parts[1]!
    } else return null
  } else intPart = s
  if (!/^\d+$/.test(intPart) || !/^\d{0,2}$/.test(dec)) return null
  const n = Number(intPart) * 100 + Number(dec.padEnd(2, '0') || '0')
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

// ── the sentence, piece by piece ────────────────────────────────────────────────────────────────

/** The sentence as matchers see it: the original text and its folded twin (same length), with spans cut out. */
interface Work {
  orig: string
  low: string
  /** Set when an amount carried "-lık" ("20 USD'lik paketi"): the words after it name the product. */
  likAt: number | null
}

/** Replace a span by a marker so the words on either side never join into one name. */
function cut(w: Work, start: number, end: number): void {
  const pad = (n: number) => ' | '.padEnd(n, ' ').slice(0, n)
  const fill = end - start >= 3 ? pad(end - start) : ' '.repeat(end - start)
  w.orig = w.orig.slice(0, start) + fill + w.orig.slice(end)
  w.low = w.low.slice(0, start) + fill + w.low.slice(end)
}

/** Run `re` (global, on the folded text) and cut every match the callback accepts. */
function take(w: Work, re: RegExp, on: (m: RegExpExecArray) => boolean | void): void {
  const hits: Array<[number, number]> = []
  for (let m = re.exec(w.low); m; m = re.exec(w.low)) {
    if (on(m) !== false) hits.push([m.index, m.index + m[0].length])
    if (!re.global) break
  }
  for (const [s, e] of hits.reverse()) cut(w, s, e)
}

const MONTHS = ['ocak', 'subat', 'mart', 'nisan', 'mayis', 'haziran', 'temmuz', 'agustos', 'eylul', 'ekim', 'kasim', 'aralik']

function matchDate(w: Work, today: string): string | null {
  let found: string | null = null
  const ty = Number(today.slice(0, 4))
  const past = (iso: string | null, yearSaid: boolean) => (iso && !yearSaid && iso > today ? iso.replace(/^\d{4}/, String(ty - 1)) : iso)
  take(w, /\b(\d{1,2})[./](\d{1,2})[./](\d{4})\b/g, (m) => {
    found ??= validDate(Number(m[3]), Number(m[2]), Number(m[1]))
  })
  take(w, new RegExp(`\\b(\\d{1,2})\\s+(${MONTHS.join('|')})(?:'?[a-z]*)?(?:\\s+(\\d{4}))?\\b`, 'g'), (m) => {
    found ??= past(validDate(m[3] ? Number(m[3]) : ty, MONTHS.indexOf(m[2]!) + 1, Number(m[1])), !!m[3])
  })
  take(w, /\b(\d{1,2})\/(\d{1,2})\b/g, (m) => {
    found ??= past(validDate(ty, Number(m[2]), Number(m[1])), false)
  })
  take(w, /\b(evvelki gun|evvelsi gun|onceki gun|dun|bugun)(?:ku|ki)?\b/g, (m) => {
    found ??= m[1] === 'bugun' ? today : m[1] === 'dun' ? addDays(today, -1) : addDays(today, -2)
  })
  return found
}

function matchInvoiceNo(w: Work): string | null {
  let no: string | null = null
  // "12 numaralı", "12 nolu", "12 no'lu"
  take(w, /\b([a-z]{0,4}\d{1,12})\s*(?:numarali|nolu|no'lu|no lu)\b/g, (m) => {
    no ??= w.orig.slice(m.index, m.index + m[1]!.length).toUpperCase()
  })
  // "numarası R0012345", "fatura no: 12", "no 12"
  take(w, /\b(?:numarasi|fatura no|no)\s*:?\s*([a-z]{0,4}\d{1,12}[a-z0-9-]*)\b/g, (m) => {
    const at = m.index + m[0].length - m[1]!.length
    no ??= w.orig.slice(at, at + m[1]!.length).toUpperCase()
  })
  // a document code on its own: R0012345, INV-2026-14
  take(w, /\b([a-z]{1,4}-?\d{4,}[a-z0-9-]*)\b/g, (m) => {
    if (no) return false
    no = w.orig.slice(m.index, m.index + m[1]!.length).toUpperCase()
  })
  return no
}

const CUR_WORDS: Array<[RegExp, string]> = [
  [/^(usd|dolar|\$|us dolari)$/, 'USD'],
  [/^(tl|try|lira|₺|turk lirasi)$/, 'TRY'],
  [/^(eur|euro|avro|€)$/, 'EUR'],
]
const curOf = (word: string): string | null => CUR_WORDS.find(([re]) => re.test(word))?.[1] ?? null

function matchAmount(w: Work): { amount: number | null; currency: string | null } {
  let amount: number | null = null
  let currency: string | null = null
  const set = (num: string, bin: string | undefined, cur: string | null, endAt: number, lik: boolean) => {
    if (amount !== null) return false
    const n = toMinor(num)
    if (n === null) return false
    amount = bin ? n * 1000 : n
    currency = cur
    if (lik) w.likAt = endAt
    return true
  }
  // "$100", "₺500", "€20"
  take(w, /([$₺€])\s*(\d[\d.,]*)/g, (m) => set(m[2]!, undefined, curOf(m[1]!), m.index + m[0].length, false))
  // "100 USD", "500 lira", "20 USD'lik", "12 bin TL", "100 dolarlık", "58,31 USD"
  take(w, /(?<![\w.,])(\d[\d.,]*)(?:\s*(bin))?\s*(usd|dolar|tl|try|lira|eur|euro|avro|\$|₺|€)('?[a-z]{0,5})(?![a-z])/g, (m) =>
    set(m[1]!, m[2], curOf(m[3]!), m.index + m[0].length, /^'?l[iu]k/.test(m[4] ?? '')),
  )
  // a bare number: an amount with no currency (the resolver asks which)
  take(w, /(?<![\w.,'])(\d[\d.,]*)(?:\s*(bin))?(?![\w.,])/g, (m) => set(m[1]!, m[2], null, m.index + m[0].length, false))
  return { amount, currency }
}

function matchVat(w: Work): { vat: Intent['vat']; vatRate: number | null } {
  let vat: Intent['vat'] = null
  let vatRate: number | null = null
  take(w, /%\s*(\d{1,2})\s*kdv(?:'?[a-z]*)?|kdv\s*%\s*(\d{1,2})/g, (m) => {
    vatRate ??= Number(m[1] ?? m[2])
  })
  take(w, /(?:\+|arti)\s*kdv(?:'?[a-z]*)?|kdv\s*haric|kdv'?siz/g, () => {
    vat ??= 'excluded'
  })
  take(w, /kdv\s*dahil|kdv'?li\b|dahil\s*kdv/g, () => {
    vat ??= 'included'
  })
  // a lone "KDV" left over is no instruction
  take(w, /\bkdv\b/g, () => {})
  return { vat, vatRate }
}

/** Banks and tills a person names; the key is folded, the value how the account name usually says it. */
const BANKS: Array<[string, string]> = [
  ['ziraat', 'Ziraat'], ['garanti', 'Garanti'], ['akbank', 'Akbank'], ['is bankasi', 'İş'], ['isbank', 'İş'],
  ['yapi ?kredi', 'Yapı Kredi'], ['qnb', 'QNB'], ['finansbank', 'QNB'], ['enpara', 'Enpara'], ['halk ?bank', 'Halk'],
  ['vakif ?bank', 'Vakıf'], ['deniz ?bank', 'Deniz'], ['kuveyt', 'Kuveyt'], ['wise', 'Wise'], ['papara', 'Papara'],
  ['payoneer', 'Payoneer'], ['kasa', 'Kasa'], ['nakit', 'Kasa'], ['elden', 'Kasa'],
]

function matchBank(w: Work): string | null {
  let bank: string | null = null
  for (const [name, label] of BANKS) {
    // "Ziraat'e", "Ziraate", "Ziraat hesabına", "Garanti USD hesabına" (the currency word was taken with the amount, or stays)
    const re = new RegExp(`\\b${name}(?:'[a-z]{1,6}|[ae]|ya|ye|dan|den|da|de)?(?:\\s+(?:usd|tl|eur)\\b)?(?:\\s+(?:hesab[a-z]*|bankas[a-z]*))?(?![a-z])`, 'g')
    take(w, re, () => {
      bank ??= label
    })
  }
  return bank
}

// ── the kind ────────────────────────────────────────────────────────────────────────────────────

const has = (low: string, re: RegExp) => re.test(low)

const FUTURE = /\b(?!alacak)\w+(ecek|acak|ecegiz|acagiz|ecegim|acagim|eyecek|ayacak|meliyiz|maliyiz)(im|iz|sin|siniz|ler)?\b/
const NEGATED = /\b(gelmedi|odemedi\w*|odenmedi|satmadi\w*|kesmedi\w*|odemedik|odemedim|gelmemis|yok mu)\b/
const ASKING = /\?\s*$|\b(mi|mu|mı|mü)\s*\??\s*$/

const SALE = /\b(sattik|sattim|satti|satis yaptik|satis yaptim|fatura kestim|fatura kestik|fatura kes(?:ildi)?|faturaladik|faturaladim|faturalandi|kestik|kestim)\b/
const OUT = /\b(odedim|odedik|odeme yaptim|odeme yaptik|gonderdim|gonderdik|havale ettim|havale ettik|eft yaptim|eft yaptik|yatirdim|yatirdik|faturasini odedik|faturasini odedim)\b/
const IN = /\b(geldi|gelen|odedi|odediler|odendi|tahsil ettik|tahsil ettim|tahsil edildi|tahsilat|yatti|yatirdi|gonderdi|havale etti|eft yapti|hesaba gecti|hesabimiza gecti|aldik parayi)\b/
const EXPENSE_DOC = /\bfatura(si|lari)?\s+(geldi|ulasti|dustu)\b|\b(harcadik|harcadim|satin aldik|satin aldim)\b/
const BOUGHT = /\b(aldik|aldim)\b/

/** What was bought, said as a plain word: it is the expense's description (and its account hint). */
const EXPENSE_WORDS: Array<[RegExp, string]> = [
  [/\bbanka (masraf|ucret|komisyon)\w*/, 'banka masrafı'],
  [/\bkira\w*/, 'kira'], [/\belektrik\w*/, 'elektrik'], [/\bdogalgaz\w*/, 'doğalgaz'], [/\binternet\w*/, 'internet'],
  [/\btelefon\w*/, 'telefon'], [/\bmuhasebe\w*/, 'muhasebe'], [/\bkirtasiye\w*/, 'kırtasiye'], [/\b(akaryakit|yakit|benzin)\w*/, 'akaryakıt'],
  [/\bsunucu\w*|\bhosting\w*/, 'sunucu'], [/\b(domain|alan adi)\w*/, 'alan adı'], [/\breklam\w*/, 'reklam'], [/\baidat\w*/, 'aidat'],
  [/\bsigorta\w*/, 'sigorta'], [/\bkargo\w*/, 'kargo'], [/\byemek\w*/, 'yemek'], [/\b(masraf|gider|harcama)\w*/, 'gider'],
]

function matchTopic(low: string): Topic | null {
  if (has(low, /kime borclu|borclarim|borclarimiz|kime ne kadar borc|tedarikci(lere)? borc|ne kadar borcum/)) return 'payables'
  if (has(low, /kim borclu|borclu olan|kimler borclu|alacaklar|kimden alacag|en cok borclu/)) return 'debtors'
  if (has(low, /bu ay ne kadar (geldi|tahsil|girdi)|bu ay gelen|bu ayki tahsilat|bu ay tahsil/)) return 'month_in'
  if (has(low, /en buyuk gider|en cok harca|en buyuk masraf|en buyuk harcama|giderler(im|imiz)? ne/)) return 'top_expense'
  if (has(low, /acik fatura|odenmemis fatura|bekleyen fatura|tahsil edilmemis/)) return 'open_invoices'
  if (has(low, /\bkdv\b/)) return 'vat'
  if (has(low, /banka(da|daki|larda)|kasada|nakit|bakiye/)) return 'bank'
  return null
}

// ── the party and the product ───────────────────────────────────────────────────────────────────

const SUFFIXES = {
  abl: ['dan', 'den', 'tan', 'ten'],
  dat: ['ya', 'ye', 'a', 'e'],
  gen: ['nin', 'nun', 'in', 'un'],
}

/** Words that are never part of a name (folded). */
const STOP = new Set([
  'geldi', 'gelen', 'odedi', 'odediler', 'odedik', 'odedim', 'odendi', 'odeme', 'yaptik', 'yaptim', 'yapti', 'sattik', 'sattim', 'satti', 'satis',
  'fatura', 'faturasi', 'faturasini', 'faturayi', 'faturalari', 'kestim', 'kestik', 'kes', 'kesildi', 'faturaladik', 'faturaladim', 'icin',
  'tahsil', 'tahsilat', 'ettik', 'ettim', 'edildi', 'aldik', 'aldim', 'harcadik', 'harcadim', 'satin', 'gonderdi', 'gonderdik', 'gonderdim',
  'havale', 'eft', 'etti', 'yatti', 'yatirdi', 'yatirdik', 'yatirdim', 'hesaba', 'hesabina', 'hesabimiza', 'gecti', 'para', 'parayi', 'parasi',
  've', 'bir', 'bu', 'su', 'o', 'da', 'de', 'ile', 'olarak', 'tane', 'adet', 'ulasti', 'dustu', 'paketi', 'paket', 'plan', 'plani', 'abonelik',
  'aboneligi', 'lisans', 'lisansi', 'hizmet', 'hizmeti', 'ucreti', 'bedeli', 'tutari', 'kalan', 'tamami', 'hepsi', 'sirketi', 'firmasi',
  'musteri', 'musterisi', 'tedarikci', 'banka', 'bankaya', 'bankadan', 'hesap', 'hesabi', 'ay', 'ayin', 'aylik', 'yillik', 'kdv', 'dahil', 'haric',
])

/** Generic product words: they carry the product name before them ("Hobby planı", "Pro aboneliği"). */
const PRODUCT_NOUN = /^(paket|plan|abonelik|aboneligi|lisans|uyelik|uyeligi|hizmet)\w*$/

interface Tok {
  orig: string
  low: string
  /** A cut span stands between this token and the previous one. */
  gap: boolean
}

function tokens(w: Work): Tok[] {
  const out: Tok[] = []
  let gap = false
  const re = /[^\s|,;:!?()"]+|\|/g
  for (let m = re.exec(w.orig); m; m = re.exec(w.orig)) {
    if (m[0] === '|') {
      gap = true
      continue
    }
    const low = w.low.slice(m.index, m.index + m[0].length).replace(/[.]+$/, '')
    const orig = m[0].replace(/[.]+$/, '')
    if (!orig) continue
    out.push({ orig, low, gap })
    gap = false
  }
  return out
}

const isUpper = (s: string) => /^[A-ZÇĞİÖŞÜ0-9]/.test(s)
const isStop = (t: Tok) => STOP.has(t.low.replace(/'.*$/, '')) || /^\d/.test(t.low)

/** "Yazılımdan" → "Yazılım" when it ends in one of `sfx` and enough is left. */
function stripSuffix(word: string, sfx: string[]): string {
  const low = fold(word)
  for (const s of sfx) if (low.endsWith(s) && low.length - s.length >= 3) return word.slice(0, word.length - s.length)
  return word
}

function matchParty(w: Work, kind: IntentKind, expenseWord: ((t: string) => boolean) | null): { party: string | null; partyRaw: string | null } {
  const toks = tokens(w)
  const nameish = (t: Tok, sentenceStart: boolean) =>
    !isStop(t) && !(expenseWord && expenseWord(t.low)) && !PRODUCT_NOUN.test(t.low) && (isUpper(t.orig) || sentenceStart || lowerSentence)
  const lowerSentence = !toks.some((t) => /[A-ZÇĞİÖŞÜ]/.test(t.orig))

  // 1. A word with an apostrophe suffix: the name is it and the name-like words right before it.
  const ai = toks.findIndex((t) => /'/.test(t.orig) && !isStop(t) && !/^\d/.test(t.orig) && !(expenseWord && expenseWord(t.low)))
  if (ai >= 0) {
    const stem = toks[ai]!.orig.split("'")[0]!
    const words = [stem]
    for (let i = ai - 1; i >= 0 && !toks[i + 1]!.gap; i--) {
      const t = toks[i]!
      if (!nameish(t, false) || (!isUpper(t.orig) && !lowerSentence)) break
      words.unshift(t.orig)
    }
    const name = words.join(' ').trim()
    if (name) return { party: name, partyRaw: toks.slice(ai - words.length + 1, ai + 1).map((t) => t.orig).join(' ') }
  }

  // 2. The first run of name-like words; its last word may carry a case suffix with no apostrophe.
  let start = -1
  for (let i = 0; i < toks.length; i++) {
    if (nameish(toks[i]!, i === 0)) {
      start = i
      break
    }
  }
  if (start < 0) return { party: null, partyRaw: null }
  let end = start
  while (end + 1 < toks.length && !toks[end + 1]!.gap && nameish(toks[end + 1]!, false)) end++
  // A run that is the product before "için" or a product noun is not the party.
  const next = toks[end + 1]
  if (next && !next.gap && (next.low === 'icin' || PRODUCT_NOUN.test(next.low))) return { party: null, partyRaw: null }
  const run = toks.slice(start, end + 1).map((t) => t.orig)
  const raw = run.join(' ')
  const sfx = kind === 'money_in' ? [...SUFFIXES.abl, ...SUFFIXES.gen] : kind === 'sale' || kind === 'money_out' ? SUFFIXES.dat : kind === 'expense' ? SUFFIXES.gen : []
  run[run.length - 1] = stripSuffix(run[run.length - 1]!, sfx)
  return { party: run.join(' '), partyRaw: raw }
}

/** Drop a Turkish possessive or accusative from a product word: "paketi" → "paket", "aboneliği" → "abonelik". */
export function productStem(word: string): string {
  return word
    .replace(/liği$/i, 'lik').replace(/lığı$/i, 'lık').replace(/luğu$/i, 'luk').replace(/lüğü$/i, 'lük')
    .replace(/([^aeıioöuü])(ı|i|u|ü)$/i, '$1')
    .replace(/([aeıioöuü])(sı|si|su|sü|yı|yi|yu|yü)$/i, '$1')
}

function matchProduct(w: Work, party: string | null): string | null {
  const toks = tokens(w)
  const partyWords = new Set((party ?? '').split(/\s+/).map((x) => fold(x)))
  const notParty = (t: Tok) => !partyWords.has(fold(t.orig.split("'")[0]!))
  // "Pro aboneliği için", "Hobby planı için"
  const ic = toks.findIndex((t) => t.low === 'icin')
  if (ic > 0) {
    const words: string[] = []
    for (let i = ic - 1; i >= 0 && words.length < 3; i--) {
      const t = toks[i]!
      if (/'/.test(t.orig) || !notParty(t) || (STOP.has(t.low) && !PRODUCT_NOUN.test(t.low)) || /^\d/.test(t.low)) break
      words.unshift(t.orig)
      if (t.gap) break
    }
    if (words.length) return words.join(' ')
  }
  // "20 USD'lik paketi": the words right after the "-lık" amount
  if (w.likAt !== null) {
    const after = tokens({ ...w, orig: w.orig.slice(w.likAt), low: w.low.slice(w.likAt) })
    const words: string[] = []
    for (const t of after) {
      if (words.length && t.gap) break
      if (STOP.has(t.low) && !PRODUCT_NOUN.test(t.low)) break
      words.push(t.orig)
      if (PRODUCT_NOUN.test(t.low) || words.length === 3) break
    }
    if (words.length) return words.join(' ')
  }
  // "Hobby planı", "Pro aboneliği": the word before a product noun, and the noun
  const pi = toks.findIndex((t) => PRODUCT_NOUN.test(t.low))
  if (pi >= 0) {
    const prev = toks[pi - 1]
    if (prev && !toks[pi]!.gap && notParty(prev) && !isStop(prev) && !/'/.test(prev.orig)) return `${prev.orig} ${toks[pi]!.orig}`
    return toks[pi]!.orig
  }
  return null
}

// ── parse ───────────────────────────────────────────────────────────────────────────────────────

export function parse(input: string, opts: { today?: string } = {}): Intent {
  const today = opts.today ?? todayIstanbul()
  const text = input.replace(/\s+/g, ' ').trim()
  const base: Intent = {
    kind: 'unknown', text, party: null, partyRaw: null, amount: null, currency: null, invoiceNo: null, date: today, dateSaid: false,
    vat: null, vatRate: null, product: null, bank: null, topic: null, reason: null,
  }
  if (!text) return { ...base, reason: 'boş' }
  const norm = text.replace(APOS, "'")
  const w: Work = { orig: norm, low: fold(norm), likAt: null }
  const whole = w.low

  if (has(whole, NEGATED)) return { ...base, reason: 'olmamış bir şey' }
  if (has(whole, FUTURE)) return { ...base, reason: 'henüz olmamış bir şey' }

  const date = matchDate(w, today)
  const invoiceNo = matchInvoiceNo(w)
  const { vat, vatRate } = matchVat(w)
  const { amount, currency } = matchAmount(w)
  const bank = matchBank(w)

  // A question has no amount in it ("en büyük gider", "bankada ne var").
  if (amount === null && !invoiceNo) {
    const topic = matchTopic(whole)
    if (topic) return { ...base, kind: 'question', topic }
  }
  if (has(whole, ASKING)) return { ...base, reason: 'soru' }

  const boughtThing = EXPENSE_WORDS.some(([re]) => re.test(whole))
  let kind: IntentKind = 'unknown'
  if (has(whole, SALE)) kind = 'sale'
  else if (has(whole, OUT)) kind = 'money_out'
  else if (has(whole, /\bodendi\b/)) kind = 'money_in'
  else if (has(whole, EXPENSE_DOC) || (has(whole, BOUGHT) && boughtThing)) kind = 'expense'
  else if (has(whole, IN) || has(whole, BOUGHT)) kind = 'money_in'
  else if (boughtThing) kind = 'expense'

  const rest = { ...base, date: date ?? today, dateSaid: !!date, invoiceNo, vat, vatRate, amount, currency, bank }
  if (kind === 'unknown') return { ...rest, reason: amount !== null ? 'ne olduğu belli değil' : 'tanımadığım bir cümle' }

  // What was bought, for an expense.
  let product: string | null = null
  let expenseWord: ((t: string) => boolean) | null = null
  if (kind === 'expense') {
    const hit = EXPENSE_WORDS.find(([re]) => re.test(w.low))
    if (hit) {
      product = hit[1]
      if (product === 'banka masrafı') take(w, new RegExp(hit[0].source, 'g'), () => {})
    }
    expenseWord = (t) => EXPENSE_WORDS.some(([re]) => re.test(t))
  }

  const { party, partyRaw } = matchParty(w, kind, expenseWord)
  if (kind !== 'expense') product = matchProduct(w, party)

  // Each kind needs its minimum; without it the sentence is not understood.
  if (kind === 'money_in' && amount === null && !invoiceNo) return { ...rest, kind: 'unknown', reason: 'tutar yok' }
  if ((kind === 'expense' || kind === 'money_out') && amount === null) return { ...rest, kind: 'unknown', reason: 'tutar yok' }
  if (kind === 'sale' && !party && amount === null && !product) return { ...rest, kind: 'unknown', reason: 'kime, ne satıldığı yok' }
  return { ...rest, kind, party, partyRaw, product }
}

/** Three sentences the panel offers as examples, for the greeting and for "anlayamadım". */
export const EXAMPLES = {
  books: ["ABC Yazılım'dan 100 USD geldi", 'Hetzner faturası geldi 50 USD', 'bankada ne var'],
  noBooks: ["ABC Yazılım'dan 100 USD geldi", "Lodos'a 380 TL fatura kestim", 'kim borçlu'],
} as const
