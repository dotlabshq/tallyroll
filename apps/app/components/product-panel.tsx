'use client'

// Ürün ve hizmetler's right-hand panel (@baseworks/ui SlideOver): a new product, or one product
// to edit, over the list. The panel is the URL (?panel=new, ?edit=<id>), so it survives a reload
// and a link opens it; closing it goes back to the list with the same query.

import { useRouter } from 'next/navigation'
import { SlideOver } from '@baseworks/ui'
import type { Product } from '@baseworks/catalog'
import type { FormState } from '@/app/products/actions'
import type { ChartAccount } from '@/lib/product-books'
import { DeleteButton, ProductForm } from './product-form'

export function ProductPanel({
  mode,
  closeHref,
  product,
  create,
  update,
  remove,
  meta,
  revenueAccounts = [],
  vatAccounts = [],
  books = true,
}: {
  mode: 'new' | 'edit' | null
  closeHref: string
  product?: Product
  create: (s: FormState, f: FormData) => Promise<FormState>
  update?: (s: FormState, f: FormData) => Promise<FormState>
  remove?: () => Promise<void>
  meta?: string
  /** Whether the organization's books are open (decision 18): without them the form asks for no account. */
  books?: boolean
  /** Postable class 6 accounts, for Gelir hesabı. */
  revenueAccounts?: ChartAccount[]
  /** Postable accounts under 391, for KDV hesabı. */
  vatAccounts?: ChartAccount[]
}) {
  const router = useRouter()
  const close = () => router.push(closeHref, { scroll: false })
  const editing = mode === 'edit' && product && update
  const lists = { revenueAccounts, vatAccounts, books }

  return (
    <SlideOver
      open={mode !== null}
      onClose={close}
      title={editing ? product.name : 'Yeni ürün'}
      footer={editing && remove ? <DeleteButton action={remove} name={product.name} /> : undefined}
    >
      {editing ? (
        <div className="gb-panel-stack" key={product.id}>
          <p className="cell-sub">{meta}</p>
          <ProductForm action={update} initial={product} submit="Kaydet" onCancel={close} {...lists} />
        </div>
      ) : mode === 'new' ? (
        <ProductForm key="new" action={create} submit="Ürünü ekle" onCancel={close} {...lists} />
      ) : null}
    </SlideOver>
  )
}
