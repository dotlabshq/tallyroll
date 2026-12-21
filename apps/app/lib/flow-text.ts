// What @tallyroll/flows says, in Turkish. The package reports a problem as a stable code with an
// English message; the screens show these instead and fall back to the English one for a code
// that has no line here yet. Safe to import from client components.

import type { Problem, ProblemCode } from '@tallyroll/flows'

const TEXT: Partial<Record<ProblemCode, string>> = {
  bad_date: 'Tarih okunamadı.',
  bad_currency: 'Para birimi desteklenmiyor.',
  bad_amount: 'Tutar sıfırdan büyük olmalı.',
  bad_quantity: 'Miktar sıfırdan büyük olmalı.',
  no_lines: 'En az bir satır gerekli.',
  line_no_description: 'Satırın açıklaması yok.',
  zero_total: 'Toplam sıfır.',
  rate_required: 'Dövizli işlem için kur girin.',
  bad_rate: 'Kur okunamadı (örnek: 48,8201).',
  rate_ignored: 'İşlem TL olduğu için kur kullanılmadı.',
  account_unknown: 'Hesap, hesap planında yok.',
  account_not_postable: 'Bu hesaba kayıt yapılamaz; alt hesabını seçin.',
  account_wrong_kind: 'Hesap bu iş için uygun türde değil.',
  account_currency_mismatch:
    'Hesap yalnız başka bir para biriminde kayıt alıyor. Defter → Hesap planı\'nda aynı grubun altında para birimi "Herhangi" ya da işlemin para birimi olan bir alt hesap açıp onu seçin.',
  receivable_will_open: 'Carinin alıcılar (120) hesabı yok; kaydederken açılıp cariye bağlanacak.',
  advances_will_open: 'Carinin alınan avans (340) hesabı yok; kaydederken açılıp cariye bağlanacak.',
  customer_no_receivable: 'Carinin alıcılar hesabı yok ve açılamadı.',
  fx_account_missing: 'Kur farkı için kambiyo kârı/zararı (646/656) altında kayıt yapılabilir hesap yok.',
  product_not_found: 'Ürün bulunamadı.',
  product_no_account: 'Ürünün gelir hesabı bağlanmamış (Ürün ve hizmetler).',
  product_no_vat_rate: 'Ürünün KDV oranı seçilmemiş (Ürün ve hizmetler).',
  product_no_vat_account: 'Ürünün KDV hesabı bağlanmamış (Ürün ve hizmetler).',
  product_no_price: 'Ürünün bu para biriminde liste fiyatı yok; birim fiyat girin.',
  line_no_account: 'Satırın hesabı seçilmemiş.',
  bad_vat_rate: 'KDV oranı 0, 1, 10 ya da 20 olmalı.',
  line_no_vat_account: 'Satırın KDV hesabı yok.',
  line_unmapped: 'Bu satırın hangi gelir hesabına ve KDV oranına gideceği bilinmiyor.',
  vat_line_missing: 'Faturada bu KDV oranının satırı yok.',
  vat_line_orphan: 'Faturadaki KDV satırının karşılığı olan bir satır yok.',
  vat_account_ambiguous: 'Aynı KDV oranı için birden çok KDV hesabı çıkıyor.',
  vat_differs: 'Faturadaki KDV, satırlardan hesaplanandan farklı.',
  totals_differ: 'Fatura toplamı, satırlardan hesaplanandan farklı.',
  invoice_not_postable: 'Bu fatura deftere işlenecek durumda değil (taslak ya da iptal).',
  invoice_not_found: 'Fatura bulunamadı.',
  invoice_not_open: 'Faturanın açık bakiyesi yok.',
  invoice_other_customer: 'Fatura başka bir cariye ait.',
  invoice_currency_mismatch: 'Faturanın para birimi tahsilatınkinden farklı.',
  cash_account_not_cash: 'Paranın girdiği ya da çıktığı hesap kasa (100) ya da banka (102) altında olmalı; tedarikçiyi bir ortak ödediyse ortağın 331 altındaki hesabı da olur.',
  advance_remainder: 'Tutarın bir kısmı hiçbir faturayı kapatmıyor; alınan avansa yazılacak ve fiş işaretlenecek.',
  booked_rate_unknown: 'Faturanın deftere işlendiği kur bulunamadı; kur farkı hesaplanmadı.',
  settle_rate_required: 'Fatura başka bir para biriminde ve deftere işlendiği kur bilinmiyor; kapatma kurunu yazın.',
  supplier_not_owed_in_currency: 'Tedarikçinin bu para biriminde bir borcu görünmüyor; para birimini kontrol edin.',
  fx_difference: 'Kur farkı oluştu ve kur farkı hesabına yazıldı; kur farkı faturası kesmeniz gerekebilir.',
  invoice_reused: 'Aynı satış için önceden açılmış fatura kullanıldı; ikinci fatura kesilmedi.',
  customer_not_found: 'Cari bulunamadı.',
  supplier_required: 'Tedarikçi seçin (ya da gideri peşin ödendi olarak girin).',
  supplier_not_found: 'Tedarikçi bulunamadı.',
  supplier_no_payable: 'Tedarikçiye bağlı bir satıcılar (320) hesabı yok; borcu okunamadı.',
  reverse_charge_inclusive: 'Sorumlu sıfatıyla KDV (KDV-2) seçiliyken fiyat KDV dahil olamaz.',
  reverse_charge_account_missing: 'Sorumlu sıfatıyla ödenecek KDV için 360 altında kayıt yapılabilir hesap bulunamadı.',
  not_a_supplier: 'Bu cari tedarikçi olarak işaretli değil.',
  payable_will_open: 'Tedarikçinin satıcılar (320) hesabı yok; kaydederken açılıp cariye bağlanacak.',
  supplier_advances_will_open: 'Tedarikçinin verilen avans (159) hesabı yok; kaydederken açılıp cariye bağlanacak.',
  already_recorded: 'Bu tedarikçinin bu belge numaralı faturası zaten girilmiş; ikinci kez yazılmadı.',
  advance_paid: 'Ödeme borçtan fazla; fazlası verilen avansa (159) yazılacak ve fiş işaretlenecek.',
  fx_not_computed: 'Dövizli tedarikçi ödemesinde kur farkı hesaplanmadı; ödeme kuruyla yazılacak.',
  payment_failed: 'Ödeme başarısız olarak kaydedildi; fiş yazılmadı.',
  idempotency_conflict: 'Bu işlem anahtarıyla daha önce başka tutarda bir ödeme kaydedilmiş. Paneli kapatıp yeniden açın.',
  idempotency_key_required: 'İşlem anahtarı eksik; paneli kapatıp yeniden açın.',
  books_off: 'Bu organizasyon defter tutmuyor; fiş yazılmadı.',
  payment_unallocated:
    'Tutarın bir kısmı hiçbir faturayı kapatmıyor; defter kapalıyken avans yazılamaz. Tutarı açık faturalara göre girin ya da önce satışı kaydedin.',
}

/** One problem as a line a person reads: "2. satır: Ürünün gelir hesabı bağlanmamış … (600.01)". */
export function problemText(p: Problem): string {
  const t = TEXT[p.code] ?? p.message
  const where = p.line !== undefined ? `${p.line + 1}. satır: ` : ''
  return `${where}${t}${p.account ? ` (${p.account})` : ''}`
}

export const blocking = (ps: Problem[]) => ps.filter((p) => p.blocking)
export const warnings = (ps: Problem[]) => ps.filter((p) => !p.blocking)
