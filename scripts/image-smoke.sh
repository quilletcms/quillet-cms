#!/usr/bin/env bash
# Builds the image and proves it boots and serves every surface — the APIs, the
# dashboard and, switched on here, the MCP endpoint — against the compose
# services. Local only: not part of `npm test`.
set -euo pipefail
cd "$(dirname "$0")/.."

# Every assertion below bumps this, and the last line refuses to report success
# unless all of them ran. `set -e` catches an assertion that *fails*; nothing
# caught the script reaching its final `echo` having skipped them — which is
# exactly what happened when a bare `en` locale broke project creation and every
# step after it silently stopped running for weeks. A count is the one guard
# that cannot be satisfied by not asserting.
CHECKS=0
EXPECTED_CHECKS=17
ok() { CHECKS=$((CHECKS + 1)); }

TAG=${TAG:-quillet:local}
NAME=quillet-image-smoke
PORT=${PORT:-3100}
# Containers reach the host's compose services through host.docker.internal.
# The replica set advertises itself as localhost:27017, which is not reachable
# from inside the container, so the smoke connects directly to the one member.
MONGO_URI=${MONGO_URI:-"mongodb://host.docker.internal:27017/quillet-image-smoke?directConnection=true"}
REDIS_URL=${REDIS_URL:-"redis://host.docker.internal:6381/3"}

# Unset, docker builds for this host. `PLATFORM=linux/amd64` gates the image a
# cluster will actually pull — the same script, so the amd64 build is held to
# the same evidence rather than to a build log. It runs emulated, and slowly.
# `SMOKE_NETWORK` puts the container on a user-defined network, which is how CI
# reaches Mongo and Redis containers by name; unset, nothing changes here.
docker build ${PLATFORM:+--platform "$PLATFORM"} -t "$TAG" .
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" -p "$PORT:3000" ${SMOKE_NETWORK:+--network "$SMOKE_NETWORK"} \
  -e MONGO_URI="$MONGO_URI" -e REDIS_URL="$REDIS_URL" \
  -e SESSION_SECRET=image-smoke-not-a-secret-at-least-32-characters \
  -e WEBHOOK_SECRET_KEY="$(head -c 32 /dev/zero | base64)" \
  -e BASE_URL="http://localhost:$PORT" -e LOG_LEVEL=warn -e AUTH_RATE_LIMIT=1000 \
  -e ASSET_DISK_ROOT=/tmp/quillet-assets -e SERVE_MCP=on \
  "$TAG" >/dev/null
# Always remove the container; show what it logged only when something failed,
# so a green run says one line and a red one says why.
WEBHOOK_BODY=$(mktemp)
cleanup() {
  local status=$?
  [ "$status" -eq 0 ] || docker logs "$NAME" 2>&1 | tail -20
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  rm -f "$WEBHOOK_BODY"
}
trap cleanup EXIT

for _ in $(seq 1 60); do
  if curl -sf "http://localhost:$PORT/readyz" >/dev/null; then break; fi
  sleep 1
done
curl -sf "http://localhost:$PORT/readyz" | grep -q '"status":"ok"' || { echo "readyz never ok"; exit 1; }; ok
curl -sf "http://localhost:$PORT/healthz" | grep -q '"status":"ok"'; ok
# The dashboard is served from the same process.
curl -sf "http://localhost:$PORT/" | grep -qi '<!doctype html' || { echo "dashboard not served"; exit 1; }; ok
curl -sf "http://localhost:$PORT/p/acme/docs" | grep -qi '<!doctype html' || { echo "SPA fallback missing"; exit 1; }; ok
# The migrate script is in the image and runs against the same database.
docker exec "$NAME" node apps/api/dist/.scripts/scripts/migrate.js | grep -q '"event":"migrate.complete"'; ok
# …and so are the account commands an operator runs in the container, and
# nothing else from `.scripts` is: the developer tools — the OpenAPI generator
# and the Swagger app it boots — stay out of the image.
SHIPPED=$(docker exec "$NAME" ls apps/api/dist/.scripts/scripts | tr '\n' ' ')
[ "$SHIPPED" = "admin.js migrate.js " ] || { echo "dist/.scripts/scripts holds: $SHIPPED"; exit 1; }; ok
# argon2 works in this libc: register, log in, write, publish, read through delivery.
EMAIL="smoke+$(date +%s)@example.com"; PASS='correct horse battery staple'
curl -sf -X POST "http://localhost:$PORT/api/v1/auth/register" -H 'content-type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\",\"name\":\"Smoke\"}" >/dev/null
COOKIE=$(curl -si -X POST "http://localhost:$PORT/api/v1/auth/login" -H 'content-type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}" | grep -i '^set-cookie:' | sed 's/^[Ss]et-[Cc]ookie: //; s/;.*//')
# The account command an operator runs when registration is closed makes an
# account that signs in. The password is a throwaway made for this run and
# reaches the command only on its standard input, never its arguments:
# `printf` is a shell builtin, so it is on no process's command line either.
# The address carries the time, like the one above, because the database
# outlives a local run and a second `user create` of one address is refused.
ADMIN_EMAIL="smoke-admin+$(date +%s)@example.com"; ADMIN_PASS=$(openssl rand -hex 8)
printf '%s\n' "$ADMIN_PASS" | docker exec -i "$NAME" node apps/api/dist/.scripts/scripts/admin.js \
  user create --email "$ADMIN_EMAIL" --name Smoke --password-stdin | grep -qxF "Created the account $ADMIN_EMAIL." \
  || { echo "user create did not create the account"; exit 1; }; ok
curl -s -o /dev/null -w '%{http_code}' -X POST "http://localhost:$PORT/api/v1/auth/login" -H 'content-type: application/json' \
  -d "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"$ADMIN_PASS\"}" | grep -qx 200 \
  || { echo "the account user create made cannot sign in"; exit 1; }; ok
SLUG="smoke-$(date +%s)"
curl -sf -X POST "http://localhost:$PORT/api/v1/projects" -H 'content-type: application/json' -H "cookie: $COOKIE" \
  -d "{\"slug\":\"$SLUG\",\"name\":\"Smoke\",\"defaultLocale\":\"en-US\",\"locales\":[\"en-US\"]}" >/dev/null
curl -sf -X PUT "http://localhost:$PORT/api/v1/projects/$SLUG/envs/prod/documents/landing/hero?locale=en-US" \
  -H 'content-type: application/json' -H "cookie: $COOKIE" -d '{"type":"json","content":{"title":"Hello"}}' >/dev/null
curl -sf -X POST "http://localhost:$PORT/api/v1/projects/$SLUG/envs/prod/publish" -H 'content-type: application/json' \
  -H "cookie: $COOKIE" -d '{"documents":[{"key":"landing/hero","locale":"en-US"}]}' >/dev/null
KEY=$(curl -sf -X POST "http://localhost:$PORT/api/v1/projects/$SLUG/keys" -H 'content-type: application/json' -H "cookie: $COOKIE" \
  -d '{"name":"smoke","kind":"delivery","scopes":["content:read"],"env":"prod"}')
KEY_ID=$(printf '%s' "$KEY" | sed -n 's/.*"keyId":"\([^"]*\)".*/\1/p'); SECRET=$(printf '%s' "$KEY" | sed -n 's/.*"secret":"\([^"]*\)".*/\1/p')
curl -sf -u "$KEY_ID:$SECRET" "http://localhost:$PORT/d/v1/$SLUG/prod/content/landing/hero" | grep -q '"title":"Hello"'; ok
# The webhook routes are wired, and the egress guard refuses a private address
# in the image as it does in the suites — `-f` is deliberately absent, since the
# 422 body is the assertion.
curl -s -X POST "http://localhost:$PORT/api/v1/projects/$SLUG/webhooks" -H "cookie: $COOKIE" \
  -H 'content-type: application/json' \
  -d '{"name":"smoke","url":"https://10.0.0.1/hook","events":["content.published"]}' \
  -o "$WEBHOOK_BODY" -w '%{http_code}' | grep -q 422 && grep -q 'private address' "$WEBHOOK_BODY" || { echo "webhook egress guard missing"; exit 1; }; ok
# sharp's musl prebuilt loads: upload a PNG and ask for a variant of it. The
# variant is the whole point — a decode and a re-encode is what actually runs
# libvips, where an upload alone only sniffs and hashes bytes.
ASSET=$(curl -sf -X POST "http://localhost:$PORT/api/v1/projects/$SLUG/assets" -H "cookie: $COOKIE" \
  -F "file=@apps/api/test/fixtures/assets/wide.png")
ASSET_ID=$(printf '%s' "$ASSET" | sed -n 's/.*"id":"\([a-z2-7]\{26\}\)".*/\1/p')
[ -n "$ASSET_ID" ] || { echo "upload failed: $ASSET"; exit 1; }; ok
curl -sfI "http://localhost:$PORT/d/v1/$SLUG/assets/$ASSET_ID?w=320&f=webp" | grep -qi '^content-type: image/webp' || { echo "variant not webp"; exit 1; }; ok
curl -sfI "http://localhost:$PORT/d/v1/$SLUG/assets/$ASSET_ID" | grep -qi '^cache-control: public, max-age=31536000, immutable' || { echo "bytes not immutable"; exit 1; }; ok
# The MCP endpoint, which is off unless switched on and is on in this run. Both
# discovery documents answer, and `/mcp` without a token is the 401 whose
# challenge sends a client to the first of them — the step every client takes
# before it ever reaches the SDK, which is why a bare POST is enough here.
curl -sf "http://localhost:$PORT/.well-known/oauth-protected-resource/mcp" | grep -q '"resource"' || { echo "protected-resource metadata missing"; exit 1; }; ok
curl -sf "http://localhost:$PORT/.well-known/oauth-authorization-server" | grep -q '"authorization_endpoint"' || { echo "authorization-server metadata missing"; exit 1; }; ok
MCP_401=$(curl -si -X POST "http://localhost:$PORT/mcp")
printf '%s' "$MCP_401" | head -1 | grep -q ' 401' && printf '%s' "$MCP_401" | grep -i '^www-authenticate:' | grep -q 'resource_metadata' || { echo "/mcp did not challenge"; exit 1; }; ok
# It runs as node, not root.
[ "$(docker exec "$NAME" id -u)" = "1000" ]; ok
[ "$CHECKS" -eq "$EXPECTED_CHECKS" ] || {
  echo "image smoke asserted $CHECKS of $EXPECTED_CHECKS checks: it did not finish"
  exit 1
}
echo "image smoke: ok ($TAG, $CHECKS checks)"
