// A bank line nobody explained, as a panel's starting values: Yeşil şerit's question slip opens
// Giderler's "Ödeme yap" or "Yeni gider" with `&movement=<id>`, and the panel starts from the
// line's date, amount, bank account and text. Saving matches the line to the new entry, so the
// question closes. The cari is only a guess from the bank's text; the person sees and changes it.
// Pure; no `@/` imports, so the node test runner loads it.

export interface MovementLike {
  id: string
  date: string
  /** Minor units, signed: money out is negative. */
  amount: number
  currency: string
  bank_account: string
  description: string
}

export interface MovementPrefill {
  id: string
  date: string
  /** Minor units, always positive. */
  amount: number
  currency: string
  cash_account: string
  description: string
  /** The cari the bank's text names, when exactly one does. */
  cari?: string
}

// Words that say what kind of company it is, not which one.
const LEGAL = new Set([
  'a.ş', 'aş', 'as', 'ltd', 'şti', 'sti', 'limited', 'şirketi', 'sirketi', 'anonim', 'ticaret', 'tic', 'san', 'sanayi', 've', 'inc', 'llc', 'gmbh', 'co', 'corp',
])

const words = (s: string) =>
  s
    .toLocaleLowerCase('tr')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)

/** The words that name a cari: its name without legal-form words and without words under 3 letters. */
function nameWords(name: string): string[] {
  return words(name).filter((w) => w.length >= 3 && !LEGAL.has(w))
}

/**
 * The cari whose name the bank's text carries: every one of the name's first two naming words
 * appears as a word in the text. Only a single hit counts; two caris matching is no guess.
 */
export function guessCari(text: string, caris: Array<{ id: string; name: string }>): string | undefined {
  const inText = new Set(words(text))
  const hits = caris.filter((c) => {
    const w = nameWords(c.name).slice(0, 2)
    return w.length > 0 && w.every((x) => inText.has(x))
  })
  return hits.length === 1 ? hits[0]!.id : undefined
}

export function movementPrefill(m: MovementLike, caris: Array<{ id: string; name: string }>): MovementPrefill {
  const cari = guessCari(m.description, caris)
  return {
    id: m.id,
    date: m.date,
    amount: Math.abs(m.amount),
    currency: m.currency,
    cash_account: m.bank_account,
    description: m.description.slice(0, 120),
    ...(cari ? { cari } : {}),
  }
}
