# @tallyroll/flows

The one place in tallyroll that knows how a sale, a payment, an expense or a supplier payment
becomes records in the shared services plus a balanced journal entry (decision 16). "We sold ABC
the 20 USD package" becomes an invoice in invoice-service and a sale entry in ledger-service; "ABC
paid 500 TL" becomes a payment in pay-service, the payment recorded on the invoices it settles, and
a bank entry. The other half: "Hetzner's invoice came, 50 USD", "we paid 1.200 TL + KDV rent",
"bank fee 35 TL" become a purchase entry, and "we paid NameSilo 30 USD" a payment entry. There is
no payables service, so an expense and a supplier payment are entries only. The app's server
actions and tallyroll's MCP tools call these functions; nothing else in tallyroll holds an
accounting rule.

Books are optional (decision 18). The services underneath serve products that keep no books, so
everything tallyroll stores on their records sits under one metadata key, `books`, read and written
only here; and an organization whose chart of accounts is empty still records a sale (the invoice)
and a payment (pay-service and the invoice), with no entry and no account asked for. See
"`metadata.books`" and "When the books are not open" below.

Private workspace package, shipped as TypeScript source (`exports: ./src/index.ts`, and
`./testing`, see below).

```
pnpm --filter @tallyroll/flows typecheck
pnpm --filter @tallyroll/flows test        # node --test, type stripping, no framework
```

## Shape

- **Planners are pure.** Input plus the data they need (chart, customer, products, open invoices)
  in; a plan out: `{ invoice?, payment allocations?, entry, open, problems }`. `entry` is exactly
  ledger-service's `PostEntryInput`. Every amount is integer minor units; rates are decimal strings
  worked on with BigInt, half up (`money.ts`).
- **Runners are thin.** They take the service clients, load what the planner needs, and run the
  plan. They write nothing when a plan has a blocking problem, and they are safe to retry.
- **Every runner has a dry run.** `prepareSale`, `preparePayment`, `prepareExpense`,
  `prepareSupplierPayment` take the runner's own input, read everything the run needs (including
  what an earlier run with the same key already did) and write nothing; they return
  `{ plan, problems, … }`. The runner calls its prepare function, so a plan tool or a confirmation
  screen sees exactly what the run will do.
- **Nothing unresolved is guessed.** A missing mapping is a `Problem` with a stable `code`
  (the UI translates by code), an English `message`, `blocking`, and the `line` / `account` /
  `invoice_id` it is about. A non-blocking problem is a warning the screen should still show.
- **A new account is not a guess.** A customer with no receivable (or advances) account gets the
  next free sub-account under the pack's root, named after the customer; the plan lists it in
  `open` and says so with a warning; the runner opens it (`ledger.importChart`) and links it on the
  customer (`withCustomerAccounts`, under `metadata.books`, other metadata kept).

## `metadata.books`: tallyroll's data on a shared record

```
customer (customers-service)  metadata.books = { accounts: string[],
                                                 expense?: { account, vat_rate, vat_account, reverse_charge } }
product  (catalog-service)    metadata.books = { account, vat_rate, vat_account, price_includes_vat,
                                                 subscription?: true }
```

`accounts` are the chart codes linked to a cari (its receivable, advances, payable, advances paid);
`expense` is what a supplier's last single-account expense took; a product's books are its revenue
account, VAT rate, VAT account and whether its price includes VAT, and `subscription: true` marks the
product that stands for a billing plan (its `sku` is the plan's code). Nothing at the top level of
`metadata` is read: there is no fallback to the old flat keys (`ledger_accounts`, `expense_account`,
`ledger_account`, `kind: 'subscription'`, …).

| Reader | Writer (takes the record's current `metadata`, returns the whole metadata to send) |
|---|---|
| `accountsOf(customer)` → `string[]`, `customerAccount(customer, root)` → code or null | `withCustomerAccounts(metadata, accounts)` |
| `expenseDefaultsOf(customer)` → `{ account, vatRate, vatAccount, reverseCharge }` (null when missing) | `withExpenseDefaults(metadata, defaults \| null)` |
| `booksOf(product)` → `{ account, vatRate, vatAccount, priceIncludesVat? }`, `isSubscriptionProduct(product)` → boolean | `withProductBooks(metadata, { account?, vatRate?, vatAccount?, priceIncludesVat?, subscription? })` |

A writer keeps every other metadata key, and every key of `books` it does not own (the accounts
writer keeps `expense`, and so on). What it owns is set from its argument: an absent, null or empty
value (`''`, `[]`) removes the field, `subscription` is written only when true, and an expense
default with every field null removes `expense`. When nothing is left `books` is still sent, as
`{}`: customers-service and catalog-service merge `metadata` shallowly on update (their stores do
`{ ...stored, ...patch.metadata }`; the routes accept any JSON value per key), so a nested object is
replaced whole and a top-level key cannot be deleted. Send the writer's result as `metadata` on
`customers.update` / `catalog.update`.

## When the books are not open

"Books are open" means the organization's chart of accounts holds at least one account
(`ledger.accounts()`); there is no other switch. `booksOpen(clients)` says so: a ledger that cannot
be reached (no answer) or answers 404 or 403 for the chart counts as not open; any other error is
thrown. Every runner and prepare function reads the chart once per call and decides on it:

| Function | Books not open |
|---|---|
| `recordSale` / `prepareSale` | The invoice is created and finalized as with books: its lines, and the KDV lines only for lines that carry a VAT rate (a product's `books.vat_rate`, a free line's `vat_rate`); a line with no rate is sold at its price with no VAT and no problem. No entry is planned or posted, no account opened or linked, no rate needed for a foreign sale, no account problem raised. `entry: null`, one non-blocking `books_off`; `prepareSale` says `books: false`. |
| `recordPayment` / `preparePayment` | Charged in pay-service and recorded on the invoices it settles (oldest first, or the ones named; retried by the key and the invoice payments' references, as with books). No entry, and `cash_account` is not needed. An amount that settles no invoice is a blocking `payment_unallocated` (there is no advances account), found before anything is charged. `entry: null`, one non-blocking `books_off`; `preparePayment` says `books: false` and never sets `done`. |
| `postInvoice` | A blocking `books_off`; nothing else is read. |
| `unpostedInvoices` | `[]`. Once the books are open, the invoices raised meanwhile are listed here and posted with `postInvoice` like any other. |
| `recordExpense` / `prepareExpense`, `recordSupplierPayment` / `prepareSupplierPayment` | A blocking `books_off`, `plan: null`, nothing read or written: they are nothing but an entry. |

The planners stay pure: each takes `books?: boolean` (default true). `planSale` and `planPayment`
with `books: false` plan the invoice or the allocations alone (their `entry` has no lines, never post
it; `functional_currency` and `chart` are ignored); `planInvoiceEntry`, `planExpense` and
`planSupplierPayment` return a blocking `books_off`.

**Retrying a sale with the books not open.** No entry carries the key, so a retry recognizes its
invoice by the same customer, currency, lines and issue date alone: a draft (a run that died before
finalizing) or a finalized invoice that matches is taken, with `invoice_reused`. The risk left: a
second sale identical in all of these, on the same day, under another key, is taken for the first and
raises no invoice (it says `invoice_reused`, so a screen can show it). invoice-service keeps no
idempotency key or metadata on an invoice; the fix is there.

## The country pack

```ts
interface RulePack {
  id: string; country: string; timeZone: string
  receivablesRoot: string; advancesRoot: string; cashRoots: readonly string[]
  fxGainRoot: string; fxLossRoot: string
  payablesRoot: string; supplierAdvancesRoot: string; reverseChargeRoot: string
  receivableRoots: readonly string[]; payableRoots: readonly string[]   // the sheet's receivable and payable
  outputVatRoot: string; inputVatRoot: string                         // the sheet's VAT
  expenseKinds: readonly ExpenseKind[]; expenseKind(code, name?): ExpenseKind
  vatRates: readonly number[]; isVatRate(n): boolean; vatRounding: 'line_half_up'
  isRevenueAccount(code): boolean; isVatAccount(code): boolean
  suggestVatAccount(chart, rate): string | null
  isExpenseAccount(code): boolean; isInputVatAccount(code): boolean
  suggestInputVatAccount(chart, rate, { reverseCharge? }): string | null
  suggestReverseChargeAccount(chart): string | null
  vatLine(rate, vat): PlannedInvoiceLine                 // the invoice VAT-line convention
  readVatLine({ description, product_id }): number | null
  text: { sale(customer); payment(customer); advance(customer, amount)
          expense(party); supplierPayment(supplier); advancePaid(supplier, amount) }
}
packFor(country?: string): RulePack   // `tr` by default; throws for a country with no pack
```

`tr` (`src/packs/tr.ts`) is the only pack: 120 receivables, 340 advances received, 391 output VAT,
100 / 102 cash and bank, 646 / 656 FX gain and loss, KDV 0 / 1 / 10 / 20 per line half up, dates in
Europe/Istanbul. The purchase side: 320 payables, 159 advances paid, 191 input VAT, 360 for
reverse-charge VAT. A purchase may debit (`isExpenseAccount`) stock 150–157, fixed assets 250–268
(not the contra accounts 257 / 268 nor the advances 259), prepaid 180 / 280, the class 7 cost
centres 710 … 780 (7/A) and 790–797 (7/B), and the class 6 expense accounts a company without
class 7 debits directly: 630–632, 653–659, 660–661, 680–689. `suggestInputVatAccount` finds a 191
account by its rate in the name; under reverse charge it prefers one named "sorumlu" (or "KDV-2"),
which it never suggests otherwise. `suggestReverseChargeAccount` finds a 360 account named that
way. No Turkish account number appears outside that file (a test checks).

## The sheet

The app's home, "Yeşil şerit", shows the books as green-bar paper in four layers, all from one pure
read model in `src/sheet/` (`types.ts` is the contract with the screens; decision 19, the approved
mock is `docs/mock/yesil-serit-4.html`):

| Layer | What | From |
|---|---|---|
| L0 the year | a grid: rows inflow, outflow (one child row per expense kind that occurs), bank, receivable, payable, VAT; columns the months (current first, earlier newest first, future last) and quarters | `buildGrid(pack, sheet, filter?)` |
| L1 months | twelve bands: state, day ticks, figures | `sheet.months` |
| L2 a month | its days, one stripe each, with the trails that touched it | `monthOf`, `dayOf`, `trailsOfDay`, `questionsOfDay` |
| L3 a day | each trail with its stations, documents and lines | `sheet.trails` |

```ts
buildSheet(pack, input: SheetInput): Sheet          // every entry ever (balances carry in), the year's view out
filterSheet(pack, sheet, { cari_id?, currency?, direction? }): Sheet   // the same sheet narrowed, figures recomputed
buildGrid(pack, sheet, filter?): Grid
agree(sheet, grid?): string[]                       // violated invariants; [] when consistent
monthOf(sheet, 'YYYY-MM') · dayOf(sheet, 'YYYY-MM-DD') · trailsOfDay · questionsOfDay · cariOf(sheet, id)
```

No I/O, no clock (`today` is an input), no text of its own: a trail's title is the records' own words
(an invoice line, an entry's description, a bank line), everything else is a code or a number.

**A trail** is one money event. Every finalized or paid invoice, every payment (failed ones moved no
money and are left out), every entry and every bank movement belongs to exactly one:

| Kind | Made of | Stations |
|---|---|---|
| `sale` | an invoice; its entry (`sale:<id>`, else an `invoice_out` entry whose source_ref is the invoice number); its payments (pay-service's `invoice_id`, invoice-service's payment records `pay:<payment id>` when given as `invoice_payments`, the payment entry's `#<number>` memos, last the runners' oldest-first allocation replayed); the payment entries `pay:<id>`; the bank lines of those entries | recorded, invoiced, paid, in_bank, in_books, sealed |
| `sale` (imported) | an `invoice_out` entry no invoice claims | recorded, invoiced, in_books, sealed (`paid` unknown, left out) |
| `expense` | an `invoice_in` entry, and the supplier payment tied to it: a `bank` entry whose only other side is one debit on a payable, tied when exactly one untied expense credited that account with that amount and currency on or before its date | recorded, paid, in_bank, in_books, sealed |
| `bank` | a bank line nobody explained; a `bank` entry no sale or expense claims (an untied supplier payment, a fee); a payment that settled no invoice | (paid,) in_bank, in_books, sealed |
| `entry` | everything else: manual, opening, imported | in_books, sealed |

`in_bank` appears only when the organization has bank movements at all. A reversed entry and its
reversal are one trail in `sheet.reversals`: off the days and the counts, in the balances and flows
(they net to zero). Who a trail waits on: `you` when it has a question (`flagged_entry`,
`unposted_invoice`, `unmatched_movement` with candidate invoices: same currency and unpaid amount
first, then the customer's name in the bank line); `customer` for an invoiced sale not fully paid;
`accountant` when all but `sealed` is done and its month has ended; otherwise null (finished, or
waiting on nobody in particular: an unpaid expense, a payment not yet on a statement). `agent` is not
used: nothing in the records says an agent was asked.

**Days and months.** A day is `future` after today, `amber` when a trail on it has a question, `green`
when it has trails, `blank` otherwise; its `net` and `balance` are the cash and bank lines (the pack's
`cashRoots`) per currency of the account's denomination (an undenominated account counts in the line's
currency). A month is `sealed` when closed periods cover every one of its days (one period over
several months, or several adjoining periods); a month covered in part is not sealed, though trails
whose entries all fall in the closed part have `sealed` done. Otherwise `future` when it starts after
today, `open` with an amber day, `awaiting_seal` when it has ended or is the current month. Month
figures: inflow and outflow are each entry's net functional effect on cash and bank, for entries with
an outside counterpart (a transfer between own accounts, or an entry whose other side is only an
exchange gain or loss, is `internal`, not a flow); outflow is split by the kinds of the entry's other
side (input VAT goes with the purchase; a tied supplier payment takes its expense's kinds). Receivable
is the debit balance of `receivableRoots`, payable the credit balance of `payableRoots`, at month end;
advances received or paid are in neither (a cari's standing shows them). VAT is output minus input
VAT booked in the month; an entry touching both roots (the period's offset) is left out. Balance
figures are taken at the month's last day (future-dated entries included).

**Filters.** By cari: its trails, standing and figures; the bank is its own cash effect since the year
began. By currency: trails in it, and every Money and functional figure from lines in it (a transfer
from lira into dollars moves the dollar figures although its trail counts in lira). By direction: trails
with a positive (in) or negative (out) amount, and the receivable (in) or payable (out). `filterSheet`
works from the sheet alone (trails carry their `cash` and `vat` facts, the sheet its `balances` and
`opening`), so it runs on a sheet that crossed a JSON boundary.

**Books off.** No entries or movements are read; trails come from invoices and payments; days have
empty Money; months are never sealed; inflow comes from payments (a foreign payment has no
functional value then), the receivable from open invoices; everything else is zero.

**Invariants** (`agree` checks them; the tests check them over generated books too): each day's
balance is the day before plus its net; the month's bank is its last day's balance, so the last day
of a month is the next month's opening; outflow is the sum of its kinds; `inflow − outflow + internal`
is the change of functional cash and bank; green and amber counts and `items` match the days; every
day lists only trails that list it; a trail with a question waits on you; the "you" tray is the
number of questions; grid cells are the month figures, quarter flow cells the sum of their months and
balance cells their last begun month. Tests also check, from the input alone, that inflow − outflow is
the change of functional cash less transfers and exchange-only entries; that the caris' flows (plus the
trails with no cari) sum to the whole; and that every record is in exactly one trail. `buildSheet`
is linear in the records (indexes by id, account and key; 5,000 entries well under a second).

**The pack's new members.** `receivableRoots` (tr: 120, 121, 127), `payableRoots` (320, 321, 329),
`outputVatRoot` (391), `inputVatRoot` (191), `expenseKinds` and `expenseKind(code, name?)`: the stable
codes `infrastructure`, `people`, `tax`, `suppliers`, `other`, by ledger account first (tax 190, 191,
193, 360, 361 (people when named "işveren"), 368–371, 391; people 135, 195, 196, 335; suppliers 159,
320, 321, 329, refined by the supplier's remembered expense account; other 300–309, 131, 331, 500)
and by keywords in the account's name otherwise (tax, then people, then infrastructure). The table is
in `src/packs/tr.ts` for an accountant to read and correct.

## Public functions

| Function | Input |
|---|---|
| `planSale(pack, SaleInput)` → `SalePlan` | `customer`, `lines` (`{ product, quantity, unit_price?, description? }` or `{ description, account?, vat_rate?, vat_account?, quantity, unit_price }`; with the books open `account` and `vat_rate` are required), `price_includes_vat`, `currency`, `rate?`, `date`, `functional_currency`, `chart`, `books?` |
| `planPayment(pack, PaymentInput)` → `PaymentPlan` | `customer`, `amount`, `currency`, `rate?`, `date`, `cash_account?` (required with the books open), `open_invoices`, `invoice_ids?`, `chart`, `functional_currency`, `booked?` (invoice id → `{ rate, functional }`), `books?` |
| `planInvoiceEntry(pack, InvoiceEntryInput)` → `InvoiceEntryPlan` | `invoice`, `customer`, `products` (matched by `id`, and by `sku` for billing-service's lines), `chart`, `functional_currency`, `overrides?` (`lines` by index, `price_includes_vat`, `rate`, `date`), `books?` |
| `readBillingLine({ description, product_id })` → `{ sku, kind } \| null` | billing-service's line wording, see below |
| `nextSubAccount(chart, root)` → code | |
| `planExpense(pack, ExpenseInput)` → `ExpensePlan` | `supplier?`, `lines` (`{ description, account, vat_rate, vat_account?, quantity?, unit_price \| amount }`), `price_includes_vat`, `currency`, `rate?`, `date`, `document_no?`, `paid_from?`, `reverse_charge?`, `reverse_charge_account?`, `idempotency_key?`, `chart`, `functional_currency`, `books?` |
| `planSupplierPayment(pack, SupplierPaymentInput)` → `SupplierPaymentPlan` | `supplier`, `amount`, `currency`, `rate?`, `date`, `cash_account`, `owed` (what the payable holds), `idempotency_key?`, `reference?`, `chart`, `functional_currency`, `books?` |
| `expenseEntryId({ supplier_id?, document_no?, idempotency_key? })` → id or null, `supplierPaymentEntryId(key)` | |
| `booksOpen(clients)` → boolean | the chart holds an account; see "When the books are not open" |
| `accountsOf`, `customerAccount`, `withCustomerAccounts`, `expenseDefaultsOf`, `withExpenseDefaults`, `booksOf`, `isSubscriptionProduct`, `withProductBooks` | see "`metadata.books`" |
| `recordSale(clients, RecordSaleInput)` → `{ invoice, entry, problems, plan }` | customer and product **refs**, the sale fields above, `due_date?`, `idempotency_key?`, `country?` |
| `recordPayment(clients, RecordPaymentInput)` → `{ payment, invoices, entry, problems, plan }` | customer ref, `amount`, `currency`, `rate?`, `date`, `cash_account?` (required with the books open), `invoice_ids?`, `idempotency_key` (required), `reference?`, `method?`, `country?` |
| `recordExpense(clients, RecordExpenseInput)` → `{ entry, supplier, problems, plan }` | supplier **ref** (optional with `paid_from`), the expense fields above, `country?` |
| `recordSupplierPayment(clients, RecordSupplierPaymentInput)` → `{ entry, supplier, problems, plan }` | supplier ref, `amount`, `currency`, `rate?`, `date`, `cash_account`, `reference?`, `idempotency_key` (required), `country?` |
| `prepareSale` / `preparePayment` / `prepareExpense` / `prepareSupplierPayment` (clients, the runner's input) | `{ plan, problems }` plus what the runner continues with (`customer` / `supplier`, `found`, `prior` and `recorded`, `existing`, `done`, and `books` for a sale and a payment); the key is optional for `preparePayment` and `prepareSupplierPayment` |
| `postInvoice(clients, invoiceRef, overrides?, { country? })` → `{ invoice, entry, problems, plan }` | reads the products by id (`catalog.get`) and by SKU (`catalog.getBySku`, a 404 is "no product") |
| `unpostedInvoices(clients, { country? })` → `[{ invoice, problems }]` | |

`clients` is `{ ledger, customers, catalog, invoice, pay }`: the services' own clients
(`LedgerClient`, `CustomersClient`, `CatalogClient`, `InvoiceClient`, `PayClient`). The runners
type them by the slices they use (`LedgerPort`, …); a supplier payment also reads a balance
(`LedgerBalancePort`, `SupplierPaymentClients`). `src/ports.check.ts` fails the typecheck if a
client release stops fitting.

Entry ids: a sale is `sale:<invoice id>` (source `invoice_out`, source_ref the invoice number), a
payment `pay:<payment id>` (source `bank`, source_ref the caller's reference), an expense
`purchase:<supplier id>:<document no>` or, without both, `purchase:<idempotency_key>` (source
`invoice_in`, source_ref the supplier's invoice number), a supplier payment `payout:<key>` (source
`bank`, source_ref the caller's reference or the key). The same id is the same entry, so a retry
never posts twice. An expense with neither a supplier invoice number nor a key has no id: every
call is a new expense.

## Expenses and supplier payments

- **On credit**: each expense account debited for its net (grouped per account), each input-VAT
  account for its VAT, the supplier's payable credited for the gross; a supplier with no payable
  gets the next sub-account under 320, opened and linked like a receivable. **Paid on the spot**
  (`paid_from`): that cash or bank account is credited instead (same rules as a payment's cash
  account), and no supplier is needed.
- **The same supplier invoice twice** (same supplier, same `document_no`) returns the existing
  entry with a non-blocking `already_recorded`; nothing is posted.
- **Supplier defaults are data**: after a run whose lines all took one account, rate and VAT
  account, the supplier record gets `metadata.books.expense` (`account`, `vat_rate`, `vat_account`,
  left out at rate 0, `reverse_charge`) through `withExpenseDefaults`, its other metadata kept and
  written only when they changed. `expenseDefaultsOf` reads them to prefill the next expense.
- **Reverse charge** (`reverse_charge: true`, KDV-2 "sorumlu sıfatıyla", for services bought from
  abroad: Hetzner, NameSilo, foreign SaaS): the supplier (or `paid_from`) is credited the net only;
  the VAT, computed per line on the functional value of the net, is debited to input VAT and
  credited to the reverse-charge account (`reverse_charge_account`, else the pack's suggestion;
  none is a blocking problem). These two VAT lines are functional-currency lines even on a dollar
  invoice: the tax is owed in lira. Reverse-charge amounts never include VAT (blocking otherwise).
- **Foreign currency**: as on the sale side, every other line carries currency, amount and rate;
  the debits are converted one by one and the credit is their sum (`fitFunctional`).
- **Paying a supplier**: the runner reads what the payable holds at the payment's date
  (`ledger.balance(account, date, { currency })`, the payable's credit balance in the payment's
  currency); the payment debits the payable up to that, anything more goes to the supplier's
  advances account under 159 (opened and linked when missing) and the entry is flagged with a
  to-do. pay-service (money received) is not called.

### Not handled

- **Withholding tax (stopaj)** on a purchase (rent paid to a person, a freelancer's invoice) is not
  modelled: such an expense needs its 360 withholding line by hand.
- **Exchange differences on supplier payments**: there are no open items, so no booked rate to
  compare with; a foreign supplier payment is posted at its own rate with a non-blocking
  `fx_not_computed`, and the payable may keep a residue in the functional currency, to be cleared
  by hand with a manual entry.
- **Open-item matching**: a supplier payment settles "what the payable holds", not given invoices;
  a payment dated before the invoice it pays sees nothing owed and becomes an advance. In the
  functional currency the payable's balance is its whole functional value (dollar invoices
  included); in a foreign currency only the lines in that currency count.

## Testing export

`@tallyroll/flows/testing` (`src/testing.ts`) re-exports the in-memory services the package's tests
run against (`fakes`, `NotFound`, `Fakes`, `Write`; an organization with no books starts with
`chart: []`, or `ledger: 'absent' | 'forbidden'` for a ledger that answers 404 / 403, and
`openBooks(chart)` loads a chart later), `assertPostable` (checks an entry the way
ledger-service does), the small helpers `sideOf` and `codes`, and the test books (`chart`, a few
customers, suppliers and products), for other packages' tests. The package itself never imports it.

## The invoice VAT-line convention

invoice-service 1.0.0 has no tax lines. Until it does, a sale's invoice carries its net lines and
then one line per VAT rate, `KDV %20`, quantity 1, no product, whose amount is that rate's VAT, so
the invoice total is the gross. The journal entry carries the real split. The convention is
`vatLine` / `readVatLine` in the pack; delete both when invoice-service carries tax.

An inclusive net that does not divide by its quantity (or a fractional quantity that
invoice-service's floating-point `Math.round(quantity × unit)` would round the other way) is
written as one line of quantity 1 at the net, the quantity in the description, so the invoice total
is always the plan's gross.

## The billing-service line convention

billing-service raises a subscription's invoice at period close with no `product_id` on its lines
and no tax line: `"<plan code> base fee"` (quantity 1, the plan's base amount) and, per usage
charge, `"<metric code> (<quantity> <aggregation>)"`. A plan has no product link and no metadata,
so tallyroll ties them by code: **the catalog product whose `sku` is the code is the line's
product** (the plan screens write one per plan, `books.subscription = true` through
`withProductBooks`; `isSubscriptionProduct` reads it). A plan's price is KDV-inclusive
(billing-service invoices it as it stands), so its product carries `books.price_includes_vat = true`.

`readBillingLine` (`src/billing-lines.ts`) is the whole convention: one function, used by
`planInvoiceEntry` and by the runners' loader to know which SKUs to fetch (`catalog.getBySku`,
cached per run). It is billing-service's wording, not a country rule, so it is not in the pack.
`planInvoiceEntry` books such a line with its product's books; when the invoice has no VAT line
for that rate, the product's `price_includes_vat` says whether the amount is gross (split with
`vatSplit`), and `overrides.price_includes_vat`, when given, wins (false leaves the line blocking
with `vat_line_missing`). With a VAT line for the rate the invoice's figure is booked as for any
other line (`vat_differs` when it is not the rate). A code no product has stays `line_unmapped`.
Lines with a `product_id` and the pack's "KDV %N" lines follow their own rules, unchanged.
**Delete `billing-lines.ts` and its use when billing-service puts a `product_id` on its lines**;
the `books.price_includes_vat` product key stays (it is data, read by `booksOf`).

## Money

- VAT per line, half up; inclusive `net = round(gross × 100 / (100 + rate))`, `vat = gross − net`,
  so the split always sums back (100,00 inclusive at 20 % is 83,33 + 16,67).
- Foreign currency (ledger-service ADR 0002): every line of a foreign sale carries `currency`,
  `amount`, `rate`; credits are converted one by one and the receivable is their sum, so the
  functional side balances to the kuruş; the rounding remainder sits on the receivable, within the
  ledger's one-unit tolerance (re-fitted by largest remainder when there are many lines).
- A foreign payment settling a foreign invoice credits the receivable at the invoice's booked rate
  (read from its sale entry) and books the difference to FX gain or loss. Without a booked value it
  credits at the payment's rate and says so (`booked_rate_unknown`).

## What moves to ledger-service later

The planners and the packs: posting rules become the service's own, fed by invoice-service and
pay-service events (and, for purchases, by a payables or incoming e-invoice source when one exists), the pack chosen by a `country` setting beside `functional_currency`. The
runners' retry logic goes away with them (the services would post on their own events). The
VAT-line convention goes when invoice-service has tax lines and an FX rate. `metadata.books` goes
to a mapping table in ledger-service keyed by service and record (asked of baseworks with the
posting rules), so the other services carry nothing. tallyroll keeps the screens and the tool wiring.
