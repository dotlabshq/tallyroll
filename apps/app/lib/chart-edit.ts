// Editing the chart of accounts by hand (Hesap planı): the accountant opens sub-accounts of their
// own and renames them. ledger-service has one way in, importing accounts: a new code opens an
// account, a known code with another name renames it, a currency denominates it until a line is
// posted to it. It has no way to delete an account or change its code. Pure helpers, tested.

export const CODE_RE = /^\d{3}(\.\d+)*$/
export const ACCOUNT_CURRENCIES = ['TRY', 'USD', 'EUR'] as const

interface Coded {
  code: string
}

/**
 * The codes one segment under `parent`, whether or not the chart holds them as accounts: an
 * imported chart may have `102.01.01.001` without `102.01`, and `102.01` is still taken.
 */
export function childrenOf(chart: Coded[], parent: string): string[] {
  const depth = parent.split('.').length + 1
  const kids = new Set<string>()
  for (const { code } of chart) if (code.startsWith(`${parent}.`)) kids.add(code.split('.').slice(0, depth).join('.'))
  return [...kids]
}

/**
 * The next free code directly under `parent`: one past the highest sibling, padded like it.
 * With no sibling: two digits under a three-digit group (`102` → `102.01`), three below that
 * (`120.01.01` → `120.01.01.001`), as Turkish charts usually do.
 */
export function nextChildCode(chart: Coded[], parent: string): string {
  const kids = childrenOf(chart, parent).map((c) => c.slice(parent.length + 1))
  if (!kids.length) return `${parent}.${parent.split('.').length >= 2 ? '001' : '01'}`
  const width = Math.max(...kids.map((k) => k.length))
  const used = new Set(kids.map((k) => Number(k)))
  // An all-nines code (136.99 Mahiyeti belirsiz…) is the group's catch-all at the end: the next
  // ordinary account goes after the others, not after it (136.02, not 136.100).
  const ordinary = kids.filter((k) => !/^9+$/.test(k)).map((k) => Number(k))
  const cap = 10 ** width
  let next = (ordinary.length ? Math.max(...ordinary) : 0) + 1
  if (used.has(next) || next >= cap) {
    next = 1
    while (used.has(next) && next < cap) next++
  }
  if (next >= cap) next = Math.max(...used) + 1
  return `${parent}.${String(next).padStart(width, '0')}`
}

export type CodeProblem = 'bad_code' | 'not_under_parent' | 'exists' | 'no_parent'

/** Why a new code cannot be opened under `parent`, or null. */
export function codeProblem(chart: Coded[], parent: string, code: string): CodeProblem | null {
  if (!CODE_RE.test(code)) return 'bad_code'
  if (!chart.some((a) => a.code === parent)) return 'no_parent'
  if (!code.startsWith(`${parent}.`)) return 'not_under_parent'
  if (chart.some((a) => a.code === code || a.code.startsWith(`${code}.`))) return 'exists'
  return null
}

export const CODE_PROBLEM_TEXT: Record<CodeProblem, string> = {
  bad_code: 'Kod rakamlardan ve noktalardan oluşmalı, üç haneli grupla başlamalı (örn. 102.01.003).',
  not_under_parent: 'Kod seçtiğiniz hesabın altında olmalı: onun koduyla ve bir noktayla başlamalı.',
  exists: 'Bu kod planda zaten var.',
  no_parent: 'Üst hesap planda bulunamadı.',
}
