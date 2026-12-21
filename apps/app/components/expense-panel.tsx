'use client'

// Giderler's right-hand panel (@baseworks/ui SlideOver): "Yeni gider" (?panel=new) or "Ödeme yap"
// (?panel=pay) over the list. The panel is the URL, optionally with &cari=<id> to open it for one
// supplier (the "Öde" link on Borçlar), so it survives a reload; closing it goes back to the list
// on the same page.

import { useRouter } from 'next/navigation'
import { SlideOver } from '@baseworks/ui'
import type { ExpenseFormState } from '@/app/expenses/actions'
import type { ExpenseBooks } from '@/app/expenses/draft'
import type { MovementPrefill } from '@/lib/movement-prefill'
import { ExpenseForm } from './expense-form'
import { ExpensePayoutForm } from './expense-payout-form'

type Action = (s: ExpenseFormState, f: FormData) => Promise<ExpenseFormState>

export function ExpensePanel({
  mode,
  closeHref,
  books,
  cari,
  prefill = null,
  recordExpense,
  recordPayment,
}: {
  mode: 'new' | 'pay' | null
  closeHref: string
  books: ExpenseBooks | null
  cari: string
  /** A bank line to explain: the form starts from it and saving matches it to the entry. */
  prefill?: MovementPrefill | null
  recordExpense: Action
  recordPayment: Action
}) {
  const router = useRouter()
  const close = () => router.push(closeHref, { scroll: false })
  return (
    <SlideOver open={mode !== null} onClose={close} title={mode === 'pay' ? 'Ödeme yap' : 'Yeni gider'}>
      {mode && books ? (
        mode === 'pay' ? (
          <ExpensePayoutForm key={`pay:${cari}:${prefill?.id ?? ''}`} books={books} initialSupplier={cari} prefill={prefill} action={recordPayment} onCancel={close} />
        ) : (
          <ExpenseForm key={`new:${cari}:${prefill?.id ?? ''}`} books={books} initialSupplier={cari} prefill={prefill} action={recordExpense} onCancel={close} />
        )
      ) : null}
    </SlideOver>
  )
}
