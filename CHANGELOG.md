# Changelog

## 0.1.9 (2026-12-22)

**If you self-host: run `selfhost/secrets.sh` (or `just realm-secrets`) once after updating.** The
realm now needs every secret to be set and does not start without them. The script keeps the values
you have and adds only what is missing.

- An MCP call takes at most 256 KB, and at most 1000 elements in any list. Send a long bank statement
  in parts, one per month or per statement, each with its own `statement_ref`.
- When the ledger refuses access (403), a sale, a payment or voiding a sale now stops with
  `ledger_refused` before anything is written. Before, the organization was taken to keep no books.
- `@baseworks/mcp` 0.4.0.
