# tallyroll locally: the realm in compose (selfhost), the api and the app as local processes.
#
#   just realm-secrets   # once: selfhost/.env (git-ignored)
#   just realm           # foldbase, auth, org, iam, ledger, customers, catalog, pay, invoice,
#                        # billing and the gateway on :4931
#   just api             # the MCP server on :4932, published at http://localhost:4931/v1/mcp
#   just app             # the app on :4933, published at http://localhost:4931/app
#
# The realm's secrets are loaded from selfhost/.env into every recipe.
set dotenv-load := true
set dotenv-filename := "selfhost/.env"

origin := "http://localhost:4931"
compose := "docker compose -f selfhost/docker-compose.yml"

default:
    @just --list

# write the local realm's secrets into selfhost/.env once (existing values are kept)
realm-secrets:
    selfhost/secrets.sh

# start the realm in the background (dev sign-in form: admin / AUTH_DEV_PASSWORD)
realm:
    {{compose}} up -d --wait
    @echo "gateway {{origin}}  (sign-in {{origin}}/auth/login, orgs {{origin}}/org/choose)"
    @echo "then: just api, just app; open {{origin}}/app"

# stop the realm (data stays in the foldbase-data volume)
# the realm with the agent services (docs/AGENT-SERVICE.md); their images are not published yet
realm-agent:
    {{compose}} --profile agent up -d --wait

realm-down:
    {{compose}} down

# DELETE the realm's data (orgs, people, books) and start again
realm-reset:
    {{compose}} down -v
    just realm

realm-logs service="":
    {{compose}} logs -f --tail 50 {{service}}

# the MCP server on :4932 (Claude Code: claude mcp add --transport http tallyroll {{origin}}/v1/mcp)
api:
    PORT=4932 \
    MCP_PUBLIC_URL={{origin}}/v1/mcp \
    AUTH_ISSUER={{origin}} \
    AUTH_URL=http://127.0.0.1:3903/api \
    LEDGER_SERVICE_URL=http://127.0.0.1:3914/api \
    CUSTOMERS_SERVICE_URL=http://127.0.0.1:3908/api \
    CATALOG_SERVICE_URL=http://127.0.0.1:3909/api \
    PAY_SERVICE_URL=http://127.0.0.1:3911/api \
    INVOICE_SERVICE_URL=http://127.0.0.1:3912/api \
    BILLING_SERVICE_URL=http://127.0.0.1:3913/api \
    TALLYROLL_API_CLIENT_SECRET=$TALLYROLL_API_AUTH_SECRET \
    AGENT_SERVICE_URL=http://127.0.0.1:3915/api \
    pnpm --filter @tallyroll/api dev

# the app on :4933, behind the gateway at {{origin}}/app
app:
    PORT=4933 \
    AUTH_SERVICE_URL=http://127.0.0.1:3903 \
    ORG_SERVICE_URL=http://127.0.0.1:3906 \
    LEDGER_SERVICE_URL=http://127.0.0.1:3914/api \
    CUSTOMERS_SERVICE_URL=http://127.0.0.1:3908/api \
    CATALOG_SERVICE_URL=http://127.0.0.1:3909/api \
    PAY_SERVICE_URL=http://127.0.0.1:3911/api \
    INVOICE_SERVICE_URL=http://127.0.0.1:3912/api \
    BILLING_SERVICE_URL=http://127.0.0.1:3913/api \
    PUBLIC_ORIGIN={{origin}} \
    AGENT_SERVICE_URL=http://127.0.0.1:3915/api \
    pnpm --filter @tallyroll/app dev

typecheck:
    pnpm typecheck

# the images, linux/amd64, tagged locally
images tag="0.1.0":
    docker build --platform linux/amd64 -f apps/api/Dockerfile -t ghcr.io/dotlabshq/tallyroll-api:{{tag}} .
    docker build --platform linux/amd64 -f apps/app/Dockerfile -t ghcr.io/dotlabshq/tallyroll-app:{{tag}} .
