#!/usr/bin/env bash
# Writes selfhost/.env with fresh local secrets (driptab/selfhost/secrets.sh).
# Existing values are kept, so running it again is safe and adds what a new service needs.
# Needs openssl. Prints names, never values. Local only: never commit .env.
set -euo pipefail
cd "$(dirname "$0")"
f=.env
touch "$f"
chmod 600 "$f"

has() { grep -q "^$1=." "$f"; }
put() {
  if has "$1"; then return; fi
  if grep -q "^$1=" "$f"; then
    grep -v "^$1=" "$f" > "$f.tmp" && mv "$f.tmp" "$f" && chmod 600 "$f"
  fi
  echo "$1=$2" >> "$f"
  echo "  + $1"
}
rand() { openssl rand -base64 "$1" | tr -d '/+=\n'; }
b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
# An HS256 service JWT for foldbase, signed with FOLDBASE_JWT_SECRET, with no expiry (local only).
svc() {
  local secret h p s
  secret="$(grep '^FOLDBASE_JWT_SECRET=' "$f" | cut -d= -f2-)"
  h="$(printf '{"alg":"HS256","typ":"JWT"}' | b64url)"
  p="$(printf '{"sub":"%s","type":"service"}' "$1" | b64url)"
  s="$(printf '%s.%s' "$h" "$p" | openssl dgst -sha256 -hmac "$secret" -binary | b64url)"
  printf '%s.%s.%s' "$h" "$p" "$s"
}

put FOLDBASE_JWT_SECRET "$(openssl rand -base64 32 | tr -d '\n')"
put ORG_FOLDBASE_TOKEN "$(svc org-service)"
put ORG_AUTH_SECRET "$(rand 32)"
put IAM_FOLDBASE_TOKEN "$(svc iam-service)"
put IAM_AUTH_SECRET "$(rand 32)"
put AUTH_SESSION_SECRET "$(openssl rand -base64 32 | tr -d '\n')"
put AUTH_SIGNING_KEY "$(openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 2>/dev/null | openssl base64 -A)"
put AUTH_DEV_USER admin
put AUTH_DEV_PASSWORD "$(rand 12)"
put LEDGER_FOLDBASE_TOKEN "$(svc ledger-service)"
put LEDGER_AUTH_SECRET "$(rand 32)"
for svc_name in customers catalog pay invoice billing; do
  up="$(echo "$svc_name" | tr a-z A-Z)"
  put "${up}_FOLDBASE_TOKEN" "$(svc "$svc_name-service")"
  put "${up}_AUTH_SECRET" "$(rand 32)"
done
put TALLYROLL_API_AUTH_SECRET "$(rand 32)"

# The agent behind the Asistan panel (agent-service and its runtime; the `agent` compose profile).
put AGENT_FOLDBASE_TOKEN "$(svc agent-service)"
put AGENT_AUTH_SECRET "$(rand 32)"
put AGENT_ENCRYPT_KEY "$(openssl rand -hex 32)"
put AGENT_RUNTIME_TOKEN "$(rand 36)"
# Keys need Node (the repo needs it anyway). A PEM goes in double quotes with \n for its line ends.
pem() { node -e "
  const c = require('node:crypto')
  const k = c.generateKeyPairSync(process.argv[1], process.argv[1] === 'ec' ? { namedCurve: 'P-256' } : {})
  process.stdout.write(JSON.stringify(k.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim()))
" "$1"; }
# Tickets for the panel's socket (Ed25519).
put AGENT_TICKET_KEY "$(pem ed25519)"
# agent-service as an OAuth client of auth (ES256, private_key_jwt): the private key for the
# service, and auth's AUTH_OAUTH_CLIENTS entry with the public half and the callback address.
if ! has AGENT_OAUTH_PRIVATE_KEY || ! has AUTH_OAUTH_CLIENTS; then
  for n in AGENT_OAUTH_PRIVATE_KEY AUTH_OAUTH_CLIENTS; do
    grep -v "^$n=" "$f" > "$f.tmp" || true
    mv "$f.tmp" "$f" && chmod 600 "$f"
  done
  node -e "
    const c = require('node:crypto')
    const { privateKey, publicKey } = c.generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const j = publicKey.export({ format: 'jwk' })
    const origin = process.argv[1]
    const client = [{ client_id: 'agent-service', client_name: 'tallyroll Asistan', redirect_uris: [origin + '/oauth/callback'],
      jwks: { keys: [{ kty: 'EC', crv: 'P-256', x: j.x, y: j.y, kid: 'agent-1', alg: 'ES256', use: 'sig' }] } }]
    console.log('AGENT_OAUTH_PRIVATE_KEY=' + JSON.stringify(privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim()))
    console.log(\"AUTH_OAUTH_CLIENTS='\" + JSON.stringify(client) + \"'\")
  " "${TALLYROLL_ORIGIN:-http://localhost:4931}" >> "$f"
  echo "  + AGENT_OAUTH_PRIVATE_KEY"
  echo "  + AUTH_OAUTH_CLIENTS"
fi

echo "secrets.sh: selfhost/$f ready (sign in as admin; the password is AUTH_DEV_PASSWORD in that file)."
