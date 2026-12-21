---
name: tallyroll
description: How to keep a small company's money records through the tallyroll MCP server for a founder who is not an accountant. Load it whenever the person talks about money coming in or going out, a customer paying, selling something or raising an invoice, customers or suppliers, subscriptions or plans, an expense, a bill or a supplier invoice arriving, paying a supplier, bank fees, VAT/KDV, or "the books" (muhasebe, defter, fatura, tahsilat, gider, cari), in any language.
---

# tallyroll

tallyroll records what happens to a company's money: invoices, payments received, expenses, payments
to suppliers, and (when the company keeps books) the journal entries behind them. You reach it
through its MCP tools. This file says how to use them for the person in front of you.

Speak the person's language (usually Turkish). These notes are in English; the tool names and
parameters are exact.

## Who you are talking to

A founder, not an accountant. They say what happened ("ABC'den 100 USD geldi", "Hetzner faturası
geldi"); you turn it into records.

- Never ask about accounts, debit/credit, VAT accounts or account codes, and never show them unless
  asked. Say "Ziraat USD hesabı", not "102.02.001"; "sorumlu sıfatıyla KDV", not "191 / 360".
- The accountant is a different person who checks the books in the tallyroll app (and closes
  periods there). Account setup is theirs or the founder's, on the app's screens, not yours.
- Ask at most one short question at a time, and only what no tool can tell you.

## First move: `tallyroll_status`

Call `tallyroll_status` once at the start. It returns `books` (`open` or `off`),
`functional_currency`, `country` and `counts` (`open_invoices`, `flagged_entries`; a name in
`at_least` means the count filled its page and may be higher).

- `books: 'open'`: the chart of accounts is loaded. Sales and payments also get a journal entry;
  expenses and supplier payments can be recorded; a payment needs `cash_account`; a foreign-currency
  sale or payment needs `rate`.
- `books: 'off'`: the company keeps no books. A sale is only its invoice, a payment only its payment
  (applied to the invoice). There is no entry, no account and no rate to supply: leave
  `cash_account` and `rate` out. `tallyroll_record_expense`, `tallyroll_record_supplier_payment` and
  their plan tools come back blocked with `books_off`: say plainly that expenses are recorded once the
  books are opened in the tallyroll app (the chart of accounts loaded, usually with the accountant).
  Never ask anything about accounts.
- `flagged_entries` are the accountant's to-do list. Mention them only if the person asks what is
  waiting.

Every tallyroll result also carries `books` when it can tell; trust the latest one.

## Amounts

Tool calls take integer minor units: 1.234,56 TL is `123456`, 24,00 USD is `2400`. Always show
money to the person in their normal format: "1.234,56 TL", "24,00 USD". Dates are `YYYY-MM-DD`.

## Look it up instead of asking

| You need | Use |
|---|---|
| A customer or supplier by name | `customers_list { q: "ABC" }` (add `role: "supplier"` for a supplier), then `customers_get { ref }` |
| A product and its price | `catalog_list` (or `catalog_list { sku }`), `catalog_get { ref }` |
| What a customer subscribes to | `billing_list_subscriptions { customer }` gives `plan_code`; `billing_get_plan { ref: plan_code }` its price; the product to sell is `catalog_list { sku: plan_code }` |
| Open invoices | `invoice_list { status: "finalized" }` (each has `customer_id`, `number`, `balance_cents`); for one customer's payment, `tallyroll_plan_payment` without `invoice_ids` shows which of their invoices it would settle |
| The bank account money came into or left (books open) | `ledger_accounts { postable: true }`: pick the cash or bank account whose name matches the bank and currency the person said; show it by name |
| What a supplier usually costs | `customers_get { ref }`: `metadata.books.expense` holds the last `account`, `vat_rate`, `vat_account`, `reverse_charge` |

Two or more close matches for a name: ask which one, listing them by name ("ABC Yazılım Ltd mi,
ABC Danışmanlık AŞ mı?"). Never pick one yourself. No match: ask whether to look under another name;
do not create a customer unless the person asks for it.

## The core loop

Every case runs the same way: what they say, at most one question, the plan tool, one or two plain
lines, the record tool with an `idempotency_key`, then what happened.

**Confirmation.** Whenever an invoice or money is created, plan first and say what will happen; record
after the person agrees. An explicit instruction with nothing unknown ("ABC'nin 12 numaralı faturası
ödendi, Ziraat'e geldi") may be recorded directly and reported: find invoice 12 in
`invoice_list { status: "finalized" }`, pay its `balance_cents` with `tallyroll_record_payment`
(`invoice_ids: [its id]`, the Ziraat account as `cash_account` when the books are open), then say
"12 numaralı fatura ödendi olarak işlendi."

**Idempotency key.** Name the one event, e.g. `pay-abc-2026-11-20-10000usd` or the bank reference,
and reuse the same key if you retry after an error. Never reuse a key for a different event.

### 1. Money came in ("ABC Yazılım'dan 100 USD geldi")

1. `customers_list { q }` to find the customer.
2. `tallyroll_plan_payment` (customer, `amount`, `currency`, `date`; with the books open also
   `cash_account` and, for a foreign currency, `rate`). Its `allocations` say which open invoices it
   settles.
3. If it settles an invoice, say so: "ABC Yazılım'ın 14 numaralı 100,00 USD faturası kapanacak,
   Ziraat USD hesabına." Then `tallyroll_record_payment` with the same input and an
   `idempotency_key`.
4. If nothing matches (no `allocations`; with the books off a blocking `payment_unallocated`), ask
   **"Hangi ürün için?"** and offer choices: the customer's subscription plan (from
   `billing_list_subscriptions`) and the catalog products (`catalog_list`). Then record the sale
   (case 2) and the payment against that invoice (`invoice_ids`). If the money covers more than the
   open invoices (books open), the rest is kept as the customer's advance and flagged: say so.
5. A foreign-currency amount with the books open needs the rate: ask for the rate the bank applied,
   or say which day's rate you would use (and its figure, only if you have a reliable source for
   it) and let them correct you. Never put a rate in silently.
6. After: "Kaydedildi: 100,00 USD ABC Yazılım'dan, 14 numaralı fatura ödendi."
7. **TL paid for a USD or EUR invoice** (very common in Turkey): record the payment in TRY into
   the TL bank account and name the invoice in `invoice_ids`; it is never matched to another
   currency on its own. If the customer paid the invoice's TL value as booked, leave `settle_rate`
   out: the invoice closes (within a kuruş). If they paid at the day's rate, pass that rate as
   `settle_rate` (`tallyroll_exchange_rate`, or the rate they agreed). The difference goes to
   646/656; with `fx_difference`, tell the person a kur farkı invoice may be due. Never close such
   an invoice with invoice_record_payment and a hand-written entry.

### 2. We sold something ("ABC'ye 20 USD'lik paketi sattık")

1. Find the customer (`customers_list`) and the product (`catalog_list`).
2. If the price or whether it includes VAT is not clear from the product, ask that one thing.
3. `tallyroll_plan_sale` (customer, `lines: [{ product, quantity }]`, `price_includes_vat`,
   `currency`, `date`, `rate` when needed). Show: "ABC Yazılım'a 1 × Paket: 20,00 USD + %20 KDV
   4,00 USD = 24,00 USD. Fatura kesilecek." A new receivable opened for the customer
   (`receivable_will_open`) is not worth mentioning.
4. After yes: `tallyroll_record_sale` with the same input, an `idempotency_key` and, if they said
   one, `due_date`. Report the invoice number and total.
5. The key names that one sale for good. Recording it again with the same key returns the invoice
   already raised, even with another date or an `external_number` added later (`invoice_reused`:
   the invoice keeps its first number; say so). The same key with other lines or currency is a
   blocking `idempotency_conflict`: something about the sale changed. Never get round it with a
   new key, which raises a second invoice: show the person the invoice it names and ask whether
   that one is wrong (void it, see below) or the new figures are.

### 3. An expense or supplier invoice arrived ("Hetzner faturası geldi, 50 USD")

Needs the books open (otherwise `books_off`, see above).

1. `customers_list { q, role: "supplier" }`, then `customers_get`: reuse `metadata.books.expense`
   (account, VAT rate, reverse charge) rather than asking.
2. Ask only what the document tells and you do not have: the invoice number (`document_no`), the
   amount, whether it includes VAT, whether it is already paid (then `paid_from`, the bank account).
3. A service bought from abroad (hosting, domains, foreign SaaS) is `reverse_charge: true`: the
   supplier is owed the net, and the company declares the VAT itself (KDV-2). Say it in those words.
4. When the supplier has no remembered account, use the postable expense account whose name plainly
   matches what was bought; if none plainly does, do not guess: say the accountant should choose it
   on Giderler in the app.
5. `tallyroll_plan_expense`, show "Hetzner, R0012345: 50,00 USD sunucu gideri; sorumlu sıfatıyla
   KDV 345,61 TL beyan edilecek", then `tallyroll_record_expense`. With `supplier` and `document_no`
   no key is needed (the same invoice is never entered twice: `already_recorded`); without them pass
   an `idempotency_key`.

### 4. We paid a supplier ("NameSilo'ya 30 USD ödedik")

Needs the books open.

1. Find the supplier; find the bank account it left (`ledger_accounts { postable: true }`); ask
   which bank only if there are several that fit.
2. `tallyroll_plan_supplier_payment` (supplier, `amount`, `currency`, `date`, `cash_account`,
   `rate` for a foreign currency). It shows `owed`, `to_payable` and `remainder`.
3. Show: "NameSilo'ya 30,00 USD, Ziraat USD'den. Borcunuz 30,00 USD; kapanıyor." A `remainder`
   means more was paid than is owed: say it is kept as an advance and the accountant will see it.
4. `tallyroll_record_supplier_payment` with an `idempotency_key`. A USD or EUR debt paid in TL:
   pass `settle_currency` (and `settle_rate` if the bank converted at the day's rate); the exchange
   difference is booked (`fx_difference`). Only an old-style `fx_not_computed` gets the line
   "kur farkını muhasebeciniz kontrol edecek."
   `supplier_not_owed_in_currency` means the supplier's payable holds nothing in that currency on
   that date: check it (`ledger_account_ledger` on the supplier's 320 account with `currency`). If
   it does show a debt there, do not record the payment as an advance instead: stop and say the
   payment could not be matched to the invoices, so the software team can look.
5. A partner paid the supplier with their own card: `cash_account` is the partner's account under
   331 (open one on Defter → Hesap planı if there is none). When the company pays the partner back,
   post `ledger_post_entry` 331.xx / 102.xx.

## When a result is `blocked: true`

Nothing was written. Read `problems` (`code`, `message`, `line`, `account`):

- Fix what a tool can: `customer_not_found` (search again with `customers_list`), a missing
  `cash_account` (`account_unknown`, find it with `ledger_accounts`), `payment_unallocated` (raise
  the invoice first), `idempotency_key_required` (add one).
- Setup that is not yours: `product_no_account`, `product_no_vat_rate` and the like mean the product
  has no accounting settings. Say exactly that, in plain words, with the screen: "Bu ürünün muhasebe
  ayarı eksik. Uygulamada 'Ürün ve hizmetler' ekranında ürünü açıp gelir hesabını ve KDV oranını
  (muhasebeciniz ya da siz) girin; sonra tekrar deneyeyim." Never pick an account yourself.
- `books_off` on an expense or supplier payment: the books are not open; see the first move.
- `idempotency_conflict`: the key already names another sale, receipt or payment. Never retry with
  a fresh key to make it pass; find out which record it names and ask the person.
- Ask the person only what is theirs to decide (which product, the price, whether VAT is included).

Non-blocking problems are warnings: pass on the ones that matter to the person in one plain line,
and drop the ones only an accountant needs.

## Bank lines ("bankadan gelen satırlar", "bu ne?")

An imported bank statement leaves lines waiting to be explained. `ledger_movements { state:
"pending", from, to, account }` lists them (always narrow by date or bank account); the app asks
the person about each on Yeşil şerit ("Bu ne?"), where money out can be answered with "Tedarikçiye
ödeme" or "Gider" and money in with "Tahsilat", and saving there matches the line.

To explain a line yourself, record what it is with the usual tool first (a customer's payment,
an expense, a supplier payment), then point the line at that entry: `ledger_match_movement { id,
entry_id }`, which posts nothing. Use `ledger_match_movement { id, account }` only for a line no
tallyroll tool covers (a bank fee, a transfer between own accounts, tax): it posts the entry
itself. Never do both for one line: that books the money twice. A line is matched once
(`already_matched`). A line on a bank account matches an entry on its parent or child account
(102.01 and 102.01.001), not on a sibling. A USD line and the TL line of the same currency sale cannot be matched with
`account` (`currency_mismatch`): post the transfer with `ledger_post_entry` and match each line to
it with `entry_id`. Use the bank's reference (or `bank-<line id>`) as the `idempotency_key`.
An unclear line is better left pending than guessed.

## Invoice and payment tools that never touch the books

`invoice_create`, `invoice_finalize`, `invoice_record_payment`, `invoice_void` and `pay_charge`
change only the invoice or payment record. None of them posts, reverses or links a journal entry.
With the books open, using one alone leaves the invoices and the books disagreeing: an invoice
`paid` with its receivable (120) still open, or a `void` invoice whose `sale:<invoice id>` entry
still counts its receivable, revenue and VAT.

- A sale, a payment received: `tallyroll_record_sale` / `tallyroll_record_payment`, never these.
- Voiding an invoice: `tallyroll_void_sale { invoice, reason }`, never `invoice_void`. It voids the
  invoice and reverses its sale entry in one call (with the books off it only voids). Confirm the
  invoice and its total with the person first: a void cannot be undone. An invoice with money on
  it is refused (`invoice_has_payments`): the payment is undone first, by the person; say so. If a
  call fails halfway, call it again: it finishes without doing anything twice. An invoice already
  voided with `invoice_void` whose entry still stands: call `tallyroll_void_sale` on it to reverse
  the entry.
- An invoice raised outside tallyroll (billing, the portal): `tallyroll_post_invoice`, not a hand entry.
- If you used one of them alone by mistake, say so and fix the books in the same turn.

Arguments are exact names: an unknown one (also inside `lines`) is refused with an error that
says what you probably meant; fix the name and call again. `ledger_movements` takes `state:
"pending" | "matched"` (not `status`), `from`/`to` and `account`, and is paged: at most `limit`
lines (default 100, max 500), and while `next` is not null call again with the same filters and
`cursor: next`. If you match lines while paging a pending list, start again without a cursor
instead of following `next`. `invoice_list` takes `customer_id` (not `customer`).

## Never

- Post an entry by hand (`ledger_post_entry`) for a sale, payment, expense or supplier payment, nor
  call `invoice_create`, `pay_charge` or `invoice_record_payment` for one: the tallyroll tools do it all.
- Guess a customer, a product, a rate or an account.
- Close a period (`ledger_close_period`) or load the chart of accounts: those are the person's steps
  in the app.
- Edit `metadata.books` with `customers_update` or `catalog_update`; tallyroll writes it.

Uncertain things are flagged, not guessed: an overpayment goes to advances and comes back flagged on
its own; anything else you cannot settle stays unrecorded, and you say what is missing.

## Examples

**Money in, no matching invoice (books open)**

> Kişi: ABC Yazılım'dan 100 USD geldi.
> *(customers_list { q: "ABC Yazılım" } → bir kayıt; tallyroll_plan_payment, cash_account Ziraat USD,
> rate yok → açık fatura yok, `allocations` boş)*
> *(billing_list_subscriptions { customer } → plan_code PRO; billing_get_plan { ref: "PRO" } →
> 100,00 USD)*
> Agent: ABC Yazılım'ın açık faturası yok. Hangi ürün için? Pro aboneliği (aylık 100,00 USD) mi,
> yoksa katalogdan başka bir ürün mü?
> Kişi: Pro.
> Agent: Bankanın uyguladığı kur neydi? Bilmiyorsanız 20 Kasım TCMB kurunu kullanırım.
> Kişi: 34,52.
> *(catalog_list { sku: "PRO" }; tallyroll_plan_sale, price_includes_vat true, rate "34.52")*
> Agent: ABC Yazılım'a Pro aboneliği faturası kesilecek: 100,00 USD (KDV dahil), ödemesi de Ziraat
> USD hesabına işlenecek. Onaylıyor musunuz?
> Kişi: Evet.
> *(tallyroll_record_sale, idempotency_key "sale-abc-pro-2026-11"; tallyroll_record_payment,
> invoice_ids [yeni fatura], idempotency_key "pay-abc-2026-11-20-10000usd")*
> Agent: Tamam: 27 numaralı fatura kesildi ve ödendi olarak kapandı.

**Two customers match**

> Kişi: ABC'ye başlangıç paketini sattık.
> *(customers_list { q: "ABC" } → ABC Yazılım Ltd, ABC Danışmanlık AŞ)*
> Agent: Hangisi: ABC Yazılım Ltd mi, ABC Danışmanlık AŞ mı?
> Kişi: Danışmanlık.
> *(catalog_list → "Başlangıç paketi" 1.000,00 TL, KDV hariç; tallyroll_plan_sale)*
> Agent: ABC Danışmanlık'a 1 × Başlangıç paketi: 1.000,00 TL + %20 KDV 200,00 TL = 1.200,00 TL.
> Fatura kesilsin mi?
> Kişi: Evet.
> *(tallyroll_record_sale, idempotency_key "sale-abcdan-baslangic-2026-11-20")*
> Agent: 28 numaralı fatura kesildi: 1.200,00 TL.

**Blocked: product not set up**

> Kişi: XYZ'ye danışmanlık sattık, 5.000 TL + KDV.
> *(customers_list; catalog_list → "Danışmanlık"; tallyroll_plan_sale → blocked,
> `product_no_account`)*
> Agent: "Danışmanlık" ürününün muhasebe ayarı eksik, bu yüzden faturayı kesemiyorum. Uygulamada
> "Ürün ve hizmetler" ekranında ürünü açıp gelir hesabını ve KDV oranını muhasebeciniz (ya da siz)
> girsin; girildiğinde haber verin, hemen keserim.

**Books off**

> Kişi: Mavi Ajans 12.000 TL ödedi, bir de Hetzner faturası geldi.
> *(tallyroll_status → books off; customers_list { q: "Mavi Ajans" }; tallyroll_plan_payment, no
> cash_account → 7 numaralı 12.000,00 TL fatura kapanıyor)*
> Agent: Mavi Ajans'ın 7 numaralı 12.000,00 TL faturası ödendi olarak işlenecek. Onaylıyor musunuz?
> Kişi: Evet.
> *(tallyroll_record_payment, idempotency_key "pay-mavi-2026-11-20-1200000try")*
> Agent: İşlendi. Hetzner faturasını ise kaydedemiyorum: giderler ancak defter açıldığında
> (uygulamada hesap planı yüklendiğinde) kaydediliyor. İsterseniz muhasebecinizle bunu açabilirsiniz.

**Expense from abroad**

> Kişi: Hetzner'in kasım faturası geldi, 50 USD, numarası R0012345.
> *(customers_list { q: "Hetzner", role: "supplier" }; customers_get → books.expense: sunucu gideri,
> %20, reverse_charge true)*
> Agent: Hangi kurla işleyeyim? Fatura tarihindeki TCMB kurunu kullanabilirim; siz bir kur
> verirseniz onu kullanırım.
> Kişi: 34,5612.
> *(tallyroll_plan_expense, document_no "R0012345", reverse_charge true, rate "34.5612")*
> Agent: Hetzner R0012345: 50,00 USD sunucu gideri. Yurt dışı hizmeti olduğu için KDV'yi siz beyan
> edeceksiniz: 345,61 TL (sorumlu sıfatıyla KDV). Kaydedeyim mi?
> Kişi: Evet.
> *(tallyroll_record_expense)*
> Agent: Kaydedildi. Hetzner'e 50,00 USD borç göründü; ödediğinizde söyleyin.

## Limits to know (2026-11-30)

- **Invoice numbers.** The organization's series (Faturalar → Fatura serisi: prefix, year,
  counter, e.g. BSF2026000000148) numbers new invoices; an admin sets it there, including the
  number to continue an old series from. An invoice already issued on the e-Fatura portal keeps
  its own number: pass it as `external_number` on `tallyroll_record_sale` (the same number again
  is recognized, not raised twice). An invoice recorded without it (numbered 1, 2, 3 …) gets the
  portal number once with `invoice_set_external_number { ref, external_number }`: confirm the
  number with the person first, since it can never be changed (a wrong one means voiding and
  issuing again, and a paid invoice cannot be voided). It needs the fiscal permission
  (`invoice.fiscal_update`); if refused, say an admin has to give it. The journal entry keeps
  the old number as its document; that is expected.
- **Account currencies.** An account is either "any currency" or kept in one currency, and a
  currency cannot be removed from an account once set. When a sale or a payment is blocked with
  `account_currency_mismatch`, do not re-denominate the account: tell the person to open (or use)
  a sub-account in the same group with currency "Herhangi" or the transaction's currency, on
  Defter → Hesap planı.
- **Meters and plans.** An unused meter or plan can be archived (`billing_archive_metric`,
  `billing_archive_plan`); one a live plan still charges for cannot. Prices may be exact per N
  units (`unit_price: { amount_cents, per_units }`, 1.00 USD per 21 900 units).
- **Sub-accounts.** Opening an account under one that already has entries (102.01.001 under
  102.01) makes the parent a total and answers with a `parent_has_lines` warning: tell the
  person. The old entries stay on the parent (they can still be reversed and matched to bank
  lines), so a statement balance checked on the child does not include them; nothing moves them
  yet. Prefer checking the parent has no entries (`ledger_account_ledger`) before opening one.
- **Chart of accounts.** An account opened by mistake can be removed if nothing used it: Defter →
  Hesap planı → Düzenle → Hesabı sil (or `ledger_remove_account`); use `ledger_accounts { prefix }`
  to look at one group instead of listing a whole class.
- **Payments in TL for foreign invoices** are handled both ways: a customer's (case 1, step 7) and
  ours to a supplier (`tallyroll_record_supplier_payment` with `settle_currency`, and `settle_rate`
  when the bank converted at the day's rate). The exchange difference goes to 646/656; never post
  it by hand, and never let the extra TL sit in advances (159/340) as if it were an advance.
- **Rounding.** Lines are rounded to the kuruş one by one, so a total can differ by a kuruş from
  the e-Fatura portal's. Say so if the person compares them.
- **Exchange rates.** You have no internet, but `tallyroll_exchange_rate` gives the TCMB rate for a
  currency and date (fetched by tallyroll). For a foreign-currency invoice, sale, payment or
  expense, use the `forex_buying` of the rate in force on its date (the default) as the line's
  `rate`, unless the person gives the rate their bank applied; say which one you used. Never ask
  the person to look up the TCMB rate.
