'use client'

// Cariler's right-hand panel (@baseworks/ui SlideOver): a new cari, or one cari to read and
// edit, over the list. The panel is the URL (?panel=new, ?edit=<id>), so it survives a reload
// and a link opens it; closing it goes back to the list with the same filters.

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { SlideOver } from '@baseworks/ui'
import type { Customer } from '@baseworks/customers'
import type { FormState } from '@/app/customers/actions'
import { ArchiveButton, ContactForm, type CariAccount } from './contact-form'

export interface InvoiceLine {
  id: string
  number: number | null
  status: string
  due: string
  total: string
  balance: string
}

const STATUS: Record<string, string> = { draft: 'Taslak', finalized: 'Kesildi', paid: 'Ödendi', void: 'İptal' }

export function ContactPanel({
  mode,
  closeHref,
  customer,
  invoices,
  create,
  update,
  archive,
  meta,
  accounts = [],
  balance,
  books = true,
}: {
  mode: 'new' | 'edit' | null
  closeHref: string
  customer?: Customer
  invoices?: InvoiceLine[]
  create: (s: FormState, f: FormData) => Promise<FormState>
  update?: (s: FormState, f: FormData) => Promise<FormState>
  archive?: () => Promise<void>
  meta?: string
  /** The chart's cari sub-accounts, for the account field. */
  accounts?: CariAccount[]
  /** The cari's balance over its accounts, already formatted, when it has accounts. */
  balance?: string
  /** Whether the organization's books are open (decision 18): without them no accounts, balance or Ekstre. */
  books?: boolean
}) {
  const router = useRouter()
  const close = () => router.push(closeHref, { scroll: false })
  const editing = mode === 'edit' && customer && update

  return (
    <SlideOver
      open={mode !== null}
      onClose={close}
      title={editing ? customer.name : 'Yeni cari'}
      footer={editing && archive ? <ArchiveButton action={archive} name={customer.name} /> : undefined}
    >
      {editing ? (
        <div className="gb-panel-stack" key={customer.id}>
          <p className="cell-sub">{meta}</p>
          {books && balance !== undefined && (
            <p className="gb-panel-balance">
              <span>
                Bakiye <b>{balance}</b>
              </span>
              <Link className="btn ghost sm" href={`/customers/statement?id=${customer.id}`}>
                Ekstre
              </Link>
            </p>
          )}
          {invoices && invoices.length > 0 && (
            <div className="gb-panel-invoices">
              <b>Faturalar</b>
              <ul>
                {invoices.slice(0, 5).map((i) => (
                  <li key={i.id}>
                    <span className="mono">{i.number ?? '—'}</span>
                    <span>{STATUS[i.status] ?? i.status}</span>
                    <span className="cell-sub">{i.due}</span>
                    <span className="num">{i.balance !== i.total ? `${i.balance} / ${i.total}` : i.total}</span>
                  </li>
                ))}
              </ul>
              <Link href="/invoices">Tüm faturalar</Link>
            </div>
          )}
          <ContactForm action={update} initial={customer} submit="Kaydet" onCancel={close} accounts={accounts} books={books} />
        </div>
      ) : mode === 'new' ? (
        <ContactForm key="new" action={create} submit="Cariyi ekle" onCancel={close} accounts={accounts} books={books} />
      ) : null}
    </SlideOver>
  )
}
