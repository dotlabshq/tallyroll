# Decisions

Numbered, newest last. A decision is reopened only with a new entry that says so.

1. **greenbar writes no shared code** (2026-11-19). Books are ledger-service;
   invoices, payments, customers, catalog are their baseworks services; sign-in and organizations
   are auth, org, iam. A missing capability is a change in the owning service.
2. **MCP first** (2026-11-19). The customer's AI agent keeps the books through MCP;
   the app is for seeing and for the person's own steps.
3. **Storage is structured; plain text is a format** (2026-11-19). The database does
   not hold journal text: amounts are integer minor units in ledger-service's event log so
   calculations are exact. Text is export/import.
4. **First release is Turkey, with TRY and USD** (2026-11-19). Multi-currency is in
   the first release; it is built in ledger-service.
5. **Country integrations come later** (2026-11-19). Turkey's e-invoicing through
   Uyumsoft and similar are integrations after the first release.
6. **All six ledger improvements are in** (2026-11-19): balance assertions, reports
   that are never silently partial, the opening balance in kebir, periods (open, close, stable
   yevmiye numbers), balance sheet and income statement, multi-currency. Built in ledger-service
   (`docs/SHARED-SERVICE-REQUESTS.md`).
7. **greenbar runs its own realm** (2026-11-19, as quillpath decision 18 to 26): auth, org, iam,
   foldbase and ledger configured for greenbar, audience `greenbar`.
8. **Opening the books is a person's step** (2026-11-19). ledger-service offers no agent tool for
   the chart on purpose; the app's button opens ledger-service's standard THP chart
   (`POST /accounts/standard`) and adds greenbar's starting sub-accounts (`apps/app/lib/setup.ts`:
   TRY and USD cash and bank, denominated; the two suspense accounts). Whether an agent may set up
   the chart itself is an open product question.
9. ~~Until ledger-service has currencies, USD is booked in TRY~~ (2026-11-19, superseded the same
   day by ledger-service 1.1's multi-currency lines: `currency`, `amount`, `rate`).
10. **Closing a period is the person's step** (2026-11-19): the app's Dönemler page (admin, owner;
    ledger's `ledger.period` action). The agent's instructions say so; its tools exist and org's
    permissions decide.
11. **Until ledger-service 1.1.0 is released, greenbar runs it from local builds** (2026-11-19,
    temporary): the image `ghcr.io/dotlabshq/ledger-service:1.1.0-local` built on this machine
    (not pushed) and `@baseworks/ledger` linked from `baseworks-ts/projects/ledger-service/clients/ts`.
    After the release: the published tag in the realm and `@baseworks/ledger` 1.1.0 from npm.
12. **The shared product services are in greenbar's realm and app** (2026-11-19):
    customers-service (Cariler), invoice-service (Faturalar), pay-service (Tahsilatlar),
    catalog-service (Ürün ve hizmetler) and billing-service (Abonelikler), their published images
    and npm clients. The app draws their lists; the MCP server composes their tool sets beside the
    ledger's (60 tools). An invoice or a payment is its service's record, not an entry: the agent
    posts the matching ledger entry. The account menu and the organization switcher are on the
    rail, as in quillpath.
13. **The home page is Para şeridi** (2026-11-19, chosen over a reconciliation desk):
    per currency, the cash and bank balance (100, 102) over the past 30 days from the books and
    the balance expected over the next 30 from finalized invoices by due date (overdue ones on
    today) and active subscriptions renewing at their plan's amount. Inflows only until a payables
    service exists. Under it, "Size kalanlar" (what only the person can decide: an unbalanced
    trial balance, failing balance checks, flagged entries, overdue invoices, past-due
    subscriptions, ended periods not closed) and the entries written in the last 7 days; the mizan
    at the bottom. `lib/strip.ts`, `components/money-strip.tsx`.
14. **Screens over a shared service stay in greenbar for now; the API stays in the service**
    (2026-11-19, to be revisited): a deliberate departure from baseworks ADR 0003
    ("ui is the service's own pages, and a product writes none"). Cariler reads and writes
    customers-service through its API with the person's token (server actions in
    `app/customers/actions.ts`): new, edit, archive, restore, in the right-hand panel over the list
    (`/app/customers?panel=new`, `?edit=<id>`; app routes are named after the service, as `/app/customers`), as in the other products. The service checks the permissions
    and keeps the record; greenbar adds no rule beyond reading the form (name, at least one role,
    VKN/TCKN length, an e-mail's shape). MCP first still holds: the agent writes the same records
    through the customers_* tools. Cost: the screen is greenbar's to keep in step with the service.
    Asked of baseworks (2026-11-19): shared React screens in `@baseworks/customers/ui` and ADR 0003
    amended to allow them; greenbar's screen is the first draft and is replaced by the import when
    it is published (docs/SHARED-SERVICE-REQUESTS.md).
15. **One Defter module, under `/app/ledger`, and entries typed in the panel**
    (2026-11-19): everything ledger-service keeps is one rail module with sub-items (Fişler,
    İşaretli fişler, Hesap planı, Yevmiye, Bilanço, Gelir tablosu, KDV, Dönemler) at
    `/app/ledger/{entries,accounts,reports,periods}`; the home page is Özet (`/app`). A person
    posts an entry in the right-hand panel on Fişler (`?panel=new`): account, debit or credit, a
    note; a USD account's line in USD with its rate, the TL side worked out and shown; the button
    waits for the totals to agree; one id per draft so a double click posts once. ledger-service
    checks again (balance, accounts, currency, closed periods). A posted entry is corrected by
    "Ters kayıt" (a mirror entry; the original stays).
16. **greenbar owns the posting rules for now, in one package, shaped to move**
    (2026-11-20; amends 1 and 12). A one-person company must be able to say "we sold ABC the 20 USD
    package" or "ABC paid 500 TL", on the screen or to its agent, and have the invoice, the payment
    and the journal entry all exist. The rules that turn a sale or a payment into an entry
    (Turkey: 120 / 600 / 391, 102 / 120, advances to 340) live in `packages/flows`
    (`@greenbar/flows`): pure planners with tests, and thin runners over the services' clients. The
    app's server actions and greenbar's own MCP tools (`greenbar_record_sale`,
    `greenbar_record_payment`, `greenbar_post_invoice`) call the same functions; nothing else in
    greenbar holds an accounting rule. Which account a cari or a product posts to is data on the
    services' own records (`metadata.ledger_accounts` on a customer; `ledger_account`, `vat_rate`,
    `vat_account` on a product), not code.
    The rules are a **country pack** behind one interface (`tr` today): tomorrow another country's
    rules are another pack, chosen per organization. The choice belongs in ledger-service's
    settings (asked of baseworks: a `country` / rule-pack setting beside `functional_currency`);
    until it exists every organization is `tr` (decision 4). When the shape has settled, the
    package moves to ledger-service in a generic form (posting rules as the service's own, fed by
    the invoice and payment services' events) and greenbar keeps only the screens and the tool
    wiring. Until invoice-service has tax lines, KDV is a separate line on the invoice so its total
    is the gross; the entry carries the real split.
17. **Expenses are entries only, through the same package, until a payables service exists**
    (2026-11-20). "Hetzner's invoice came, 50 USD", "we paid the rent", "we paid
    NameSilo" are recorded in one step on Giderler (`/app/expenses`) or with
    `greenbar_record_expense` / `greenbar_record_supplier_payment`: `@greenbar/flows` posts the
    entry (Turkey: expense and 191 against the supplier's 320 account, or against cash when paid on
    the spot; reverse-charge KDV for services bought from abroad; a payment to a supplier 320 / 102,
    any excess to 159). There is no supplier-invoice record: the realm's invoice-service is sales
    only, so the entry is the record and its id (`purchase:<supplier>:<document no>`) is what keeps
    the same supplier invoice from being entered twice. What a supplier usually posts to
    (`metadata.expense_account`, the VAT rate) is remembered on its cari record. Not handled yet:
    withholding tax (stopaj), the FX difference when a foreign supplier is paid at another rate,
    matching a payment to particular supplier invoices. Asked of baseworks: a payables service.
18. **Books are an optional layer; the shared records stay simple** (2026-11-20). The
    realm's services (customers, catalog, billing, invoice, pay) serve products that keep no books
    at all, so nothing in them is accounting. Everything greenbar stores on a shared record sits
    under one key, `metadata.books` (a cari's accounts and what a supplier usually posts to; a
    product's revenue account, VAT rate, VAT account, whether its price includes VAT, and that it
    stands for a billing plan), read and written only through `@greenbar/flows`. "Books are open"
    means the organization's chart of accounts is loaded: there is no second switch. With books
    not open, greenbar still records a sale (the invoice) and a payment (pay-service and the
    invoice), posts no entry and asks for no account; Defter and Giderler are not in the menu and
    the forms show no accounting section. Opening the books later, the invoices raised meanwhile
    appear as "defterde yok" and are posted from Faturalar. The lasting home of these mappings is
    ledger-service (a mapping table keyed by service and record, asked of baseworks with the
    posting rules), so that the other services carry nothing; `metadata.books` is the interim.
    Who uses greenbar: a founder who is not an accountant says what happened ("ABC paid 100 USD")
    on the screen or to an agent, which asks at most what it cannot know ("for which product?");
    the accountant comes in beside them to check and to close periods.
19. **The home is Yeşil şerit: the books as green-bar paper, in layers** (2026-11-20;
    supersedes 13, Para şeridi). Approved as the design mock `docs/mock/yesil-serit-4.html`. One
    question per layer of the same paper: L0 the year (a grid of subjects by months, for an owner),
    L1 the twelve months, L2 a month's days (one stripe each: green when everything that day is
    explained, amber when something waits for the person), L3 a day's events with their stations,
    documents and journal lines (the accountant's depth). A money event is a trail (sale → invoice
    → collected → seen in the bank → in the books → sealed); a question slip is the one thing only
    the person can answer; a sealed month is a closed period. The shell is a top bar (organization
    and user at the top, search with ⌘K, the Asistan panel at the right, işlem cards in their own
    panel above it), not a rail. Every figure on every layer comes from one read model,
    `buildSheet` in `@greenbar/flows` (`src/sheet`), which is pure and tested; the app renders it
    and holds no arithmetic. The in-app Asistan is rule-based for now (no model): it parses what
    the person types, plans through the package's dry runs, asks at most one question, and records
    on confirmation; a real agent plugs into the same panel later, and the customer's own agent
    keeps using the MCP tools and `docs/agent/SKILL.md`.
20. **The Asistan becomes a real agent: `agent-service` and `agent-runtime`**
    (2026-11-20). The person's own Claude or Codex account runs sessions in a container that keeps
    working when the browser is closed; the Asistan panel is its screen. Two parts, both shared
    (baseworks), so other products use them: `agent-service` is the control plane in the usual
    service shape (which organization has the agent on, its runtime, the session index, tickets,
    and the socket relay from the browser to the runtime); `agent-runtime` is the image that does
    the work, one container per organization for now, with one persistent volume holding the CLIs'
    sign-in and sessions and a workspace. The agent works on files and has a terminal, so the
    runtime is isolated: its own network (out only to the gateway and the model providers), no
    public address, non-root, resource limits. The organization turns the agent on itself, from
    setup in the Asistan panel; nobody attaches it for them. `agent-service` holds no Docker
    socket: runtimes are deployed as components of the deployment, register themselves and are
    assigned to an organization when it turns the agent on. The account inside a runtime is that
    of the person who turned it on (one per organization for now). A session opens with greenbar's
    MCP server and `docs/agent/SKILL.md` loaded; its MCP token is short-lived, minted per turn for
    that person and organization, never stored on the volume. Until an account is connected the
    rule-based Asistan of decision 19 keeps working. Not built from flect-agents as it stands
    (board, hub, Crux and Matrix are not needed); its engine, ticket and sign-in code and Sinnect
    `develop`'s Codex code are the starting material. The contract is `docs/AGENT-SERVICE.md`.
21. **The agent as built: baseworks ADR 0008, wired into greenbar for a trial**
    (2026-11-21; amends 20). What differs from 20: the engine is Sinnect's, unchanged at a pinned
    commit, with a bridge beside it (hub and board stay in the engine and are off in greenbar's
    profile; Matrix is out; Crux is how greenbar gives the agent its role and skill). Each person
    connects once, with their consent at auth-service, and agent-service keeps that grant: the
    token never enters the container, a session reaches greenbar's MCP server through
    agent-service's proxy, and a tool that records waits there for the person's approval. The
    runtime dials out to agent-service and has no inbound port; its only other way out is an
    egress proxy that allows the model providers' hosts. The terminal is for the person who turned
    the agent on and for admins. The panel is `@baseworks/agent-ui`, in greenbar's dock with
    greenbar's paper colours. In greenbar: the realm compose has the service, one runtime, the
    egress proxy under the `agent` profile (`just
    realm-agent`); `selfhost/secrets.sh` makes the keys; the gateway routes `/v1/agent`,
    `/agent/ws` and `/oauth/callback`; the api registers the profile at boot, with the read tools
    taken from the MCP server's own list; the role and the skill are in Crux layout under
    `infra/agent/crux` (`docs/agent/SKILL.md` is a link to the skill); the app reaches
    agent-service only from its server, so the person's token stays there. Where an agent-service
    answers, the panel is the agent alone (2026-11-21: the rule-based tab is not needed);
    the rule-based Asistan remains only for a deployment without one. The runtime greenbar runs is
    baseworks' image plus a layer of its own (`infra/agent/runtime/Dockerfile`: python3 with
    openpyxl, xlrd, lxml, pdfminer; pdftotext, jq, sqlite3, unzip), and the bookkeeper role tells
    the agent what is there and that the shell has no internet.
22. **The product is tallyroll, at tallyroll.app** (2026-11-21). greenbar was the working
    name. Renamed everywhere it is the product: the app's and the realm's names, the MCP server
    (`tallyroll`) and its own tools (`tallyroll_*`, which were `greenbar_*`), the packages
    (`@tallyroll/flows`, `@tallyroll/app`, `@tallyroll/api`), the service identity `tallyroll-api`,
    the agent app `tallyroll` and its skill, the images (`tallyroll-app`, `tallyroll-api`,
    `tallyroll-agent-runtime`) and the Flect application with the domain `tallyroll.app`, which is
    the realm's issuer. Kept: the decisions above as written (they say greenbar), the design mocks,
    the "green-bar paper" names of the home design (`green-shell`, `GreenBarSlot`: the metaphor, not
    the product), the `gb_` cookie and class prefixes. An agent configured with the old tool names must be
    pointed at the new ones. The repository folder (`projects/tallyroll`) and the local realm's
    compose project (`tallyroll-realm`, its volumes copied from `greenbar-realm_*`) followed on
    2026-11-27.
23. **Books outside Turkey: a generic chart** (2026-12-21; amends 4). Plan:
    `docs/plans/global-books.md`. Every country without its own pack keeps books under one
    generic chart (assets, liabilities, equity, income, expenses; four-digit codes); statutory
    charts of other countries come later, each as its own pack. Sales tax (VAT, GST, sales tax)
    is rates the organization sets, on a collected and a paid account, with a generic summary and
    no country filings. The functional currency is chosen when the books are opened and fixed after
    the first entry. The app is English and Turkish, chosen per person. First market: English-
    speaking small companies and freelancers in USD or EUR. The chart itself is ledger-service's
    (a change requested there); tallyroll adds the `generic` pack, moves every THP code behind the
    packs and lets `tallyroll_status` tell the agent each organization's chart, currency and rates.
    Turkey stays exactly as it is.
