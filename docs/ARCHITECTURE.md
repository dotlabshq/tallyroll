# tallyroll: architecture

Status: first local cut, 2026-11-19. Pattern taken from quillpath (realm per product, OAuth MCP
on `@baseworks/mcp`), driptab (the November 2026 realm compose) and clave.

## Shape

```
                 browser / MCP client (Claude Code, Desktop)
                              │
                 gateway  http://localhost:4931  (Flect's Traefik later)
   ┌──────────────┬───────────┼──────────────┬──────────────┬─────────────┐
   /auth /v1/auth /org /v1/org /account /v1/iam  /v1/ledger    /v1/mcp       /app
   auth-service   org-service iam-service       ledger-service tallyroll api  tallyroll app
                                                     │          (MCP server)  (Next, server
                                                  foldbase          │          components)
                                                                    └─ @baseworks/ledger client
                                                                       with the realm token
```

tallyroll runs its own realm: auth, org, iam and foldbase are configured for it
(`AUTH_AUDIENCE=tallyroll`, issuer = the gateway's origin), and ledger-service is a service of
that realm. Accounts are tallyroll's own, not clave's or quillpath's.

## The MCP server (`apps/api`)

- `@baseworks/mcp` does OAuth: the 401 challenge and RFC 9728 metadata, the audience check
  (`MCP_PUBLIC_URL`, exactly), and the RFC 8693 exchange at auth-service for a short realm token.
  auth lists the MCP resource (`AUTH_MCP_RESOURCES`) and lets `tallyroll-api` exchange
  (`AUTH_OAUTH_EXCHANGERS`). The consent page lets the person pick the organization and the
  access (read, or read and write) and names the agent the writes are recorded under.
- Tools: `composeTools(ledgerTools())` from `@baseworks/ledger/mcp`, each a thin wrapper over the
  ledger client built per request from the realm token and the chosen organization. tallyroll
  adds instructions (how to post, suspense, kuruş) and no logic.
- Later tool sets compose the same way: invoices, payments, customers from their services.

## The app (`apps/app`)

- Next 15, basePath `/app`, `@baseworks/ui` frame. Server components only read; the one write
  (loading the starter chart) is a server action.
- Session: auth's `oidc_session` cookie forwarded to auth's `/api/session` and `/api/token`; the
  access token is used on the server only, for org-service (`/api/orgs`) and ledger-service.
- The open organization is a cookie (`gb_org`), a preference only: ledger-service and org-service
  decide membership and permission on every call. No organization yet: org-service's own page
  creates one and returns to `/app/workspace`.

## Data

tallyroll has no database of its own yet. The books are ledger-service's (foldbase, tenant = org
id). A tallyroll database comes only with a tallyroll-owned concern (settings, integrations state),
with its own decision.

## Not yet

- Hosting: the images run anywhere the realm runs; `selfhost/` is one way.
- Plan limits and billing (`@baseworks/extensions` + driptab), in a private cloud repository if
  tallyroll goes open core like quillpath.
- Invoices, payments, customers in the realm; integrations (Uyumsoft).
