'use server'

// Fatura serisi: invoice-service 1.2.0's numbering per organization (`invoice.configure`, admin).
// The year in the number follows Turkey's clock, so the series is always set with Europe/Istanbul.

import { redirect } from 'next/navigation'
import { requireCtx } from '@/lib/server'

const back = (q: Record<string, string>) => redirect(`/invoices/numbering?${new URLSearchParams(q)}`)

export async function saveNumbering(f: FormData): Promise<void> {
  const { invoice } = await requireCtx('/app/invoices/numbering')
  const prefix = String(f.get('prefix') ?? '').trim().toLocaleUpperCase('en-US')
  const digits = Number(f.get('digits') ?? 9)
  const nextRaw = String(f.get('next') ?? '').trim()
  const next = nextRaw ? Number(nextRaw) : undefined
  if (!/^[A-Z0-9]{3}$/.test(prefix)) back({ err: 'Seri öneki 3 harf ya da rakam olmalı (örn. BSF).' })
  if (!Number.isInteger(digits) || digits < 1 || digits > 12) back({ err: 'Hane sayısı 1 ile 12 arasında olmalı; e-Fatura için 9.' })
  if (next !== undefined && (!Number.isInteger(next) || next < 1)) back({ err: 'Sıradaki numara 1 ya da daha büyük bir tam sayı olmalı.' })
  let err: string | null = null
  try {
    await invoice.setNumbering({ prefix, digits, yearly: f.get('yearly') === '1', time_zone: 'Europe/Istanbul', ...(next !== undefined ? { next } : {}) })
  } catch (e) {
    const x = e as { status?: number; code?: string; message?: string }
    err = x.status === 403
      ? 'Fatura serisini yalnız yönetici (admin, owner) değiştirebilir.'
      : x.code === 'next_behind' || /forward|behind/i.test(x.message ?? '')
        ? 'Sıradaki numara geri alınamaz; yalnız ileri gider.'
        : `Servis kabul etmedi${x.message ? `: ${x.message.slice(0, 160)}` : ''}.`
  }
  if (err) back({ err })
  back({ done: 'Fatura serisi kaydedildi.' })
}
