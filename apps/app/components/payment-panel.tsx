'use client'

// Tahsilatlar's right-hand panel (@baseworks/ui SlideOver): "Yeni tahsilat" over the list. The
// panel is the URL (?panel=new, optionally &cari=<id> or &invoice=<id> to open it prefilled), so
// it survives a reload and a link from a cari or an invoice opens it; closing it goes back to the
// list on the same page.

import { useRouter } from 'next/navigation'
import { SlideOver } from '@baseworks/ui'
import type { PaymentFormState } from '@/app/payments/actions'
import { PaymentForm, type PaymentBooks, type PaymentInitial } from './payment-form'

export function PaymentPanel({
  open,
  closeHref,
  action,
  books,
  initial,
}: {
  open: boolean
  closeHref: string
  action: (s: PaymentFormState, f: FormData) => Promise<PaymentFormState>
  books: PaymentBooks | null
  initial: PaymentInitial
}) {
  const router = useRouter()
  const close = () => router.push(closeHref, { scroll: false })
  return (
    <SlideOver open={open} onClose={close} title="Yeni tahsilat">
      {open && books ? (
        <PaymentForm key={`${initial.customer ?? ''}:${initial.invoice ?? ''}:${initial.movement?.id ?? ''}`} books={books} initial={initial} action={action} onCancel={close} />
      ) : null}
    </SlideOver>
  )
}
