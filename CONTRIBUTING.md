# Contributing to tallyroll

Thank you for helping. Bug reports, fixes, docs and small focused features are all welcome.

## Before you start

- **Security issues:** never in a public issue. Follow [SECURITY.md](SECURITY.md).
- **Bigger changes:** open an issue first and say what you want to change and why. Check
  [docs/DECISIONS.md](docs/DECISIONS.md): a decision recorded there is not reopened silently.
- **Out of scope here:**
  - billing and plan limits (the hosted service adds those through extensions,
    `apps/api/src/extensions.ts`; self-hosted stays unlimited);
  - accounting logic: the books, the chart of accounts, reports, currencies and periods are
    ledger-service's (`@baseworks/ledger`); sign-in, organizations and people are the baseworks
    realm's. A change there goes to that service, never a copy here.

## Set up

Node 24, pnpm 10, Docker and [`just`](https://just.systems): see [README.md](README.md) and
[docs/LOCAL.md](docs/LOCAL.md). [AGENTS.md](AGENTS.md) holds the house rules, for people and
coding agents alike.

## Making a change

1. Branch from `main`. Keep one change per pull request.
2. Add or update tests next to the code you change.
3. Before you push, both must pass:
   ```
   pnpm typecheck
   pnpm test
   ```
4. Update the docs that describe what you changed; a new decision goes in `docs/DECISIONS.md`.
5. Open the pull request with what changed, why, and how you checked it.

Commits and docs are written in plain English. UI strings are Turkish for now.

## License

By contributing you agree that your contribution is licensed under the
[Apache License 2.0](LICENSE), the license of this repository.
