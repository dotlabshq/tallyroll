// The palette's own items and its filter (components/palette.tsx). Pure: no React, no browser, so
// it runs in node as it is. Screens come from the shell's modules (passed in, so this file does not
// pull the client shell into a test); commands are the mock's (docs/mock/yesil-serit-4.html), with
// the app's real addresses. The network's results (caris, invoices, entries) are added by the
// palette after a debounce; screens and commands are here, instantly.

/** What an item is, shown at the right in small monospace. */
export type ItemKind = 'ekran' | 'komut' | 'cari' | 'fatura' | 'fiş'

export interface PaletteItem {
  key: string
  kind: ItemKind
  label: string
  /** The quieter second part of the line. */
  sub?: string
  /** Extra words it answers to (folded). */
  keys?: string
  /** Where it goes. A cari has none: choosing it opens the cari card. */
  href?: string
  cari?: string
}

/** The shape of the shell's modules this needs (a subset of @baseworks/ui's Module). */
export interface ModuleLike {
  key: string
  href: string
  title: string
  desc?: string
  items: Array<{ label: string; href?: string }>
}

/** Turkish letters folded to ASCII, lower case, apostrophes dropped, spaces collapsed (the mock's norm()). */
export function fold(s: string): string {
  return s
    .replace(/İ/g, 'i')
    .replace(/I/g, 'ı')
    .toLocaleLowerCase('tr-TR')
    .replace(/[’'`]/g, '')
    .replace(/[çğıöşü]/g, (ch) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' })[ch] ?? ch)
    .replace(/\s+/g, ' ')
    .trim()
}

export const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']
/** The accusative ending of each month's name: "Eylül'ü aç". */
const ACCUSATIVE = ["'ı", "'ı", "'ı", "'ı", "'ı", "'ı", "'u", "'u", "'ü", "'i", "'ı", "'ı"]

/** Every module and sub-item as a screen; a sub-item reads "Defter › Bilanço". */
export function screenItems(modules: ModuleLike[]): PaletteItem[] {
  const out: PaletteItem[] = []
  for (const m of modules) {
    out.push({ key: `s:${m.href}`, kind: 'ekran', label: m.title, ...(m.desc ? { sub: m.desc } : {}), href: m.href })
    for (const it of m.items) {
      if (!it.href || it.href === m.href) continue
      out.push({ key: `s:${it.href}`, kind: 'ekran', label: `${m.title} › ${it.label}`, href: it.href, keys: it.label })
    }
  }
  return out
}

/**
 * The commands. Those that need books (an entry, an expense, paying a supplier) are left out
 * when the books are not open (decision 18). `year` names the months ("Eylül'ü aç" → 2026-09).
 */
export function commandItems(books: boolean, year: number, isMac = true): PaletteItem[] {
  const c = (key: string, label: string, href: string, sub: string, keys = '', needsBooks = false): PaletteItem | null =>
    needsBooks && !books ? null : { key: `c:${key}`, kind: 'komut', label, href, sub, keys }
  const list: Array<PaletteItem | null> = [
    c('sale', 'Yeni satış', '/invoices?panel=new', 'fatura kes', 'satis fatura kes sattik'),
    c('pay', 'Tahsilat geldi', '/payments?panel=new', 'müşteriden para geldi', 'tahsilat para geldi odeme alindi'),
    c('exp', 'Gider gir', '/expenses?panel=new', 'tedarikçiden fatura geldi', 'gider masraf fatura geldi', true),
    c('sup', 'Tedarikçiye ödeme', '/expenses?panel=pay', 'tedarikçiye para gönderdiniz', 'odedim tedarikci odeme', true),
    c('cari', 'Yeni cari', '/customers?panel=new', 'müşteri ya da tedarikçi aç', 'cari musteri tedarikci ekle'),
    c('fis', 'Yeni fiş', '/ledger/entries?panel=new', 'elle yevmiye fişi', 'fis yevmiye elle giris', true),
    c('today', 'Bugüne git', '/', 'kâğıtta bugün', 'bugun today ozet'),
    c('l0', 'Yıl', '/?l=0', 'katman · on iki ay bir bakışta', 'l0 duzey katman yil'),
    c('l1', 'Aylar', '/?l=1', 'katman · ay ay özet', 'l1 duzey katman ay'),
    c('l2', 'Bu ay', '/?l=2', 'katman · bu ayın kâğıdı', 'l2 duzey katman bu ay'),
  ]
  MONTHS.forEach((m, i) => {
    const mm = String(i + 1).padStart(2, '0')
    list.push(c(`m${mm}`, `${m}${ACCUSATIVE[i]} aç`, `/?l=2&m=${year}-${mm}`, `${year}`, `ay ${m} ${m.slice(0, 3)}`))
  })
  list.push(c('asst', 'Asistanı aç / kapat', '#assistant', isMac ? '⌘.' : 'Ctrl .', 'asistan ajan sohbet panel'))
  return list.filter((x): x is PaletteItem => x !== null)
}

const KIND_RANK: Record<ItemKind, number> = { komut: 0, ekran: 0.05, cari: 0.1, fatura: 0.5, fiş: 0.5 }

/**
 * The mock's filter: every word of the query must appear in the label, the sub-line or the keys
 * (Turkish letters folded); a label that starts with the query ranks first, then one that holds
 * it, then one with a word starting with the first token. Commands before screens before caris
 * before documents at equal rank. An empty query shows the commands and then the screens.
 */
export function filterItems(items: PaletteItem[], query: string, max = 40): PaletteItem[] {
  const q = fold(query)
  if (!q) {
    return [...items.filter((x) => x.kind === 'komut').slice(0, 10), ...items.filter((x) => x.kind === 'ekran' && !x.label.includes('›'))].slice(0, max)
  }
  const tok = q.split(' ')
  return items
    .map((x) => {
      const L = fold(x.label)
      const hay = `${L} ${fold(x.sub ?? '')} ${fold(x.keys ?? '')}`
      if (!tok.every((t) => hay.includes(t))) return null
      let sc = L.startsWith(q) ? 0 : L.includes(q) ? 1 : L.split(/[\s›]+/).some((w) => w.startsWith(tok[0]!)) ? 2 : 3
      sc += KIND_RANK[x.kind]
      return { x, sc }
    })
    .filter((o): o is { x: PaletteItem; sc: number } => o !== null)
    .sort((a, b) => a.sc - b.sc)
    .slice(0, max)
    .map((o) => o.x)
}
