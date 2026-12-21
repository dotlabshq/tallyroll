# Plan: books outside Turkey

Status: decisions approved 2026-12-21 as proposed (decision 23). Step 1 requested of
ledger-service; nothing built yet.

## Where it stands

tallyroll keeps books only under the Turkish uniform chart of accounts (THP):

- **ledger-service** knows one chart. `POST /accounts/standard` takes only `thp`; a code must be
  THP-shaped (`^\d{1,3}(\.\d+)*$`); an account's side (asset, liability, equity, income,
  expense) is derived from its THP code (`@baseworks/ledger/thp`, class 6 split by ledger
  account); the balance sheet, income statement (THP lines A–K) and KDV report (191/391) are
  THP's.
- **packages/flows** already has the seam: every posting rule is behind `RulePack`
  (`src/pack.ts`), with one pack, `tr`. `packFor` throws on any other country.
- **apps/app** still names THP codes outside the pack in a few places: `lib/setup.ts` (the
  starting sub-accounts 100.01…336.99), `lib/cari.ts` (120/320), `lib/product-books.ts` (391),
  `lib/assistant/resolve.ts` (100), the accounts and from-chart pages. Its UI is Turkish, its
  dates are `tr-TR` in Europe/Istanbul.
- **apps/api**: the MCP instructions name THP accounts (136.99, 336.99, 100.02, 102.02), kuruş
  and TRY.

What is already global: several currencies with rates and FX gains and losses, books-off
organizations (customers, products, invoices and payments with no chart), and the MCP tools
themselves.

## Decisions (approved 2026-12-21)

1. **Which chart outside Turkey.** One generic chart (assets, liabilities, equity,
   income, expenses; four-digit codes, 1000–9999) for every country without its own pack.
   Statutory charts of other countries (SKR03, PCG, …) come later, each as its own pack.
2. **Sales tax.** VAT/GST/sales tax as rates the organization sets (default none),
   on two tax accounts (collected, paid); a generic tax summary, no country filings.
3. **Functional currency.** Chosen when the books are opened (USD, EUR, GBP, TRY …),
   fixed after the first entry.
4. **Language.** An English UI is needed for anyone outside Turkey. English and
   Turkish, chosen per person; the books' own text (entry descriptions) follows the pack.
5. **First market.** English-speaking, USD or EUR, small companies and freelancers,
   generic chart.

## Work

### 1. ledger-service (baseworks): a second chart

A change request to the service owner (open since 2026-11-27: a choice of standard chart, and an
account's type not taken from its code); tallyroll writes no ledger code.

- Organization settings: `chart` (`thp` | `generic`), `country`, `functional_currency`. Existing
  organizations are `thp`, `TR`, `TRY`, unchanged.
- An account carries its type (`Assets` … `Expenses`) and an optional role (`tax_collected`,
  `tax_paid`, `receivable`, `payable`, `cash`, `suspense`). Under `thp` both are still derived
  from the code; under `generic` they are stored.
- Code rules per chart; `POST /accounts/standard { chart: 'generic' }` loads the generic chart.
- Reports by type for `generic`: balance sheet by section, income statement as revenue − cost of
  sales − expenses, tax summary from the tax roles. THP reports unchanged.

### 2. tallyroll flows and api

- A `generic` pack: roots from account roles instead of codes, tax rates from the organization,
  English text. `packFor` chooses by the ledger's `chart` and `country`, not by a default.
- Move every THP code still outside the pack (the app files above) behind the pack.
- MCP: instructions without account codes; `tallyroll_status` returns the chart, the functional
  currency and its minor unit, the suspense accounts and the tax rates, so the agent learns them
  per organization.
- Tests: the flows suite runs every planner under both packs; `tr` results must not change.

### 3. app

- An i18n layer, English and Turkish (today's strings move into it).
- Opening the books: choose the chart (THP or generic), the functional currency and the tax
  rates; starting sub-accounts come from the pack.
- Dates, numbers and the time zone from the person's locale and the organization's settings.

### 4. Release

- A trial organization on a local realm with the generic chart, end to end over MCP.
- Site: say which countries and charts are supported; pricing unchanged.

## Order and risk

1 blocks 2 and 3; 2 and 3 can run side by side once 1's API is agreed. The risk is in 1:
deriving types from codes today is a property of THP; storing them for `generic` must leave
every THP organization's reports exactly as they are (checked against the existing books).
