# Quillet v1 Deployment (Dockerfile + Helm) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One image and one chart: a multi-stage `Dockerfile` producing a single non-root `node:26-alpine` image that serves the API, the delivery API and the dashboard from one process, and `charts/quillet` — a Helm chart with external Mongo/Redis by default, a pre-upgrade index-migration job, the two probes wired correctly, and a minimal `values.yaml` that works — both verified locally (image smoke against the compose services; `helm lint` + rendered-manifest assertions).

**Architecture:** The image builds in three stages (deps → build → runtime): `npm ci` for the whole workspace once, Vite builds the dashboard and Nest builds the API (plus the compiled `migrate` script), and the runtime stage carries only production dependencies of `apps/api`, the two build outputs, and runs as `node`. Everything is configured by environment variables at run time (`DASHBOARD_DIST` points at the copied dashboard build). The chart renders a `Deployment` (liveness `/healthz`, readiness `/readyz`, `preStop` sleep, `terminationGracePeriodSeconds` > `SHUTDOWN_GRACE_MS`), `Service`, optional `Ingress` (cert-manager annotation), optional `HPA`, a `ConfigMap` for non-secret config, an optional `Secret` or an `existingSecret` reference, and a `pre-upgrade`/`pre-install` `Job` running `node apps/api/dist/.scripts/scripts/migrate.js` with `activeDeadlineSeconds`. Optional Bitnami `mongodb`/`redis` subcharts exist for an evaluation install; when enabled the chart derives the URIs. No CI (Quillet 12: "SKIP WOODPECKER CI").

**Tech Stack:** Docker 28 (BuildKit), `node:26-alpine`, npm workspaces, Helm 4.1, Bitnami OCI charts (`oci://registry-1.docker.io/bitnamicharts/{mongodb,redis}`), bash + `grep` for manifest assertions (no `yq`/`kubectl` dependency), `docker compose` for the local smoke.

**Spec:** `docs/superpowers/specs/2026-09-09-quillet-cms-design.md` §12.1–§12.3 (binding; §12.4 CI is explicitly skipped per Quillet 12), §14 criterion 12. Notes on Notion Quillet 12 (TRUST_PROXY=1, migrate job + `activeDeadlineSeconds`, probes + `preStop`, argon2 prebuilt, body limit vs ingress, `syncIndexes` drops undeclared indexes). README "Deployment notes" (lines ~246–307) is the app-side contract the chart must honour.

## Global Constraints

- **Repo:** `~/projects/Quillet/quillet-cms`, branch `feat/v1-deploy` from `main`. No remote — never push. **Never `helm install`/`kubectl apply` against a real cluster in this plan**: `kubectl config current-context` on this machine is a production DigitalOcean cluster; verification is `helm lint`, `helm template` and the local image smoke only. A real install is offered to the user at the end, never done unasked.
- **Node 26**: `source ~/.nvm/nvm.sh && nvm use 26`; compose: `docker compose up -d` (Mongo replica set on 27017 advertised as `localhost:27017`, Redis on host **6381**).
- **Image contract:** base `node:26-alpine`, runs as the `node` user, one process (`node apps/api/dist/main.js`), port 3000, no build-time config baked in; `DASHBOARD_DIST=/app/apps/dashboard/dist`, `NODE_ENV=production`. Every runtime variable is one of `CONFIG_VARIABLES` in `apps/api/src/config/config.schema.ts` (`PORT`, `MONGO_URI`, `REDIS_URL`, `SESSION_SECRET`, `BASE_URL`, `LOG_LEVEL`, `TRUST_PROXY`, `AUTH_RATE_LIMIT`, `AUTH_RATE_LIMIT_WINDOW_MS`, `DELIVERY_RATE_LIMIT`, `DELIVERY_RATE_LIMIT_WINDOW_MS`, `JSON_BODY_LIMIT`, `SHUTDOWN_GRACE_MS`, `DASHBOARD_DIST`).
- **Chart contract:** liveness → `/healthz`, readiness → `/readyz` only; `preStop` sleep (default 5 s); `terminationGracePeriodSeconds` default 30 (> `SHUTDOWN_GRACE_MS` 10 s + preStop); `TRUST_PROXY` default `1` in the chart (the app default is 0); migrate job gets the same env/secret as the app, `activeDeadlineSeconds` default 120, `backoffLimit` 0, hook `pre-install,pre-upgrade`, `hook-delete-policy: before-hook-creation,hook-succeeded`; secrets never in the ConfigMap; `existingSecret` must carry keys `MONGO_URI`, `REDIS_URL`, `SESSION_SECRET`.
- **Ingress body size:** the chart's ingress sets `nginx.ingress.kubernetes.io/proxy-body-size` to the same value as `config.jsonBodyLimit` (default `10m`), so `sync/bulk` is not cut at the edge.
- **Prettier** covers `*.md`/`*.json`/`*.yaml`? — the repo's prettier globs are `**/*.{ts,tsx,md,json}`; YAML/Dockerfile are not prettier-checked. Keep chart YAML 2-space indented and `helm lint --strict` clean.
- **Commit messages:** conventional prefix, imperative subject, why-body. **No AI/Claude attribution, no `Co-Authored-By`, no session trailers — ever.**
- **Latest versions, verified:** Bitnami chart versions are looked up at execution (`helm show chart oci://registry-1.docker.io/bitnamicharts/mongodb` and `…/redis`) — never recalled.

---

## File Structure

```
.dockerignore                       what the build context excludes (node_modules, dist, .git, .superpowers, screenshots…)
Dockerfile                          deps → build → runtime
scripts/image-smoke.sh              build the image, run it against the compose services, exercise it, stop it
charts/quillet/Chart.yaml           apiVersion v2, appVersion, optional bitnami deps with conditions
charts/quillet/values.yaml          documented defaults (the minimal values file from spec §12.2 must work)
charts/quillet/values.schema.json   shape + required keys (image.repository, config.baseUrl, secrets one of two ways)
charts/quillet/templates/_helpers.tpl, deployment.yaml, service.yaml, ingress.yaml, hpa.yaml, configmap.yaml, secret.yaml, job-migrate.yaml, serviceaccount.yaml, NOTES.txt
charts/quillet/README.md            how to install; the values table; the operational notes (probes, migrate, TRUST_PROXY, body limit)
scripts/chart-check.sh              helm lint --strict + helm template scenarios + grep assertions
README.md                           Deployment section points at the image and the chart
```

---

### Task 1: The image

**Files:**
- Create: `.dockerignore`, `Dockerfile`, `scripts/image-smoke.sh`
- Modify: `README.md` (a "Docker image" subsection under Deployment notes)

**Interfaces:**
- Produces: image tag `quillet:local` (from `docker build -t quillet:local .`), entrypoint `node apps/api/dist/main.js`, migrate command `node apps/api/dist/.scripts/scripts/migrate.js`, working dir `/app`, user `node`, `EXPOSE 3000`, `HEALTHCHECK` on `/healthz`.

- [ ] **Step 1: `.dockerignore`**

```
.git
.github
.superpowers
.turbo
**/node_modules
**/dist
**/coverage
**/.tanstack
apps/dashboard/screenshots
apps/dashboard/test-results
apps/dashboard/playwright-report
apps/dashboard/blob-report
docs
charts
*.log
.env
.env.*
!.env.example
```

- [ ] **Step 2: The Dockerfile**

```dockerfile
# syntax=docker/dockerfile:1.7

# ── deps ─────────────────────────────────────────────────────────────────────
# One `npm ci` for the whole workspace. argon2 ships a prebuilt binary for
# linux-musl; the toolchain below is the fallback if npm decides to compile it.
FROM node:26-alpine AS deps
WORKDIR /app
RUN apk add --no-cache python3 make g++
COPY package.json package-lock.json turbo.json ./
COPY apps/api/package.json apps/api/
COPY apps/dashboard/package.json apps/dashboard/
COPY packages/eslint-config/package.json packages/eslint-config/
COPY packages/typescript-config/package.json packages/typescript-config/
RUN --mount=type=cache,target=/root/.npm npm ci

# ── build ────────────────────────────────────────────────────────────────────
# Dashboard first (the API's turbo build depends on it), then the API and the
# compiled migrate script. Nothing here reads runtime configuration.
FROM deps AS build
COPY . .
ENV NODE_ENV=production
RUN npm run build -w apps/dashboard \
 && npm run build -w apps/api \
 && npx --workspace apps/api tsc -p tsconfig.scripts.json

# ── prod-deps ────────────────────────────────────────────────────────────────
# Only what `apps/api` needs at run time. `--omit=dev` over the workspace tree
# keeps the hoisted layout npm resolved at lock time, so a nested package the
# API imports is where the lockfile says it is.
FROM deps AS prod-deps
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev

# ── runtime ──────────────────────────────────────────────────────────────────
FROM node:26-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    DASHBOARD_DIST=/app/apps/dashboard/dist
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=prod-deps --chown=node:node /app/apps/api/node_modules ./apps/api/node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node apps/api/package.json ./apps/api/
COPY --from=build --chown=node:node /app/apps/api/dist ./apps/api/dist
COPY --from=build --chown=node:node /app/apps/dashboard/dist ./apps/dashboard/dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/healthz >/dev/null || exit 1
CMD ["node", "apps/api/dist/main.js"]
```
Notes for the implementer: (a) `apps/api/node_modules` may not exist after hoisting — guard the second `COPY` by creating the directory in `prod-deps` (`RUN mkdir -p apps/api/node_modules`) so the COPY never fails; (b) `tsconfig.scripts.json` emits to `apps/api/dist/.scripts/scripts/migrate.js` — confirm the path after the build (`docker run --rm --entrypoint ls quillet:local apps/api/dist/.scripts/scripts`); (c) if argon2 compiles from source in `deps` and the runtime image lacks `libstdc++`, add `RUN apk add --no-cache libstdc++` to `runtime` — verify with the smoke (register + login exercise argon2); (d) `nest build` may need `@nestjs/cli` from devDependencies — it is in `deps` (full `npm ci`), fine.

- [ ] **Step 3: The smoke script**

`scripts/image-smoke.sh`:
```bash
#!/usr/bin/env bash
# Builds the image and proves it boots and serves all three surfaces against
# the compose services. Local only: not part of `npm test`.
set -euo pipefail
cd "$(dirname "$0")/.."

TAG=${TAG:-quillet:local}
NAME=quillet-image-smoke
PORT=${PORT:-3100}
# Containers reach the host's compose services through host.docker.internal.
# The replica set advertises itself as localhost:27017, which is not reachable
# from inside the container, so the smoke connects directly to the one member.
MONGO_URI=${MONGO_URI:-"mongodb://host.docker.internal:27017/quillet-image-smoke?directConnection=true"}
REDIS_URL=${REDIS_URL:-"redis://host.docker.internal:6381/3"}

docker build -t "$TAG" .
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" -p "$PORT:3000" \
  -e MONGO_URI="$MONGO_URI" -e REDIS_URL="$REDIS_URL" \
  -e SESSION_SECRET=image-smoke-not-a-secret-at-least-32-characters \
  -e BASE_URL="http://localhost:$PORT" -e LOG_LEVEL=warn -e AUTH_RATE_LIMIT=1000 \
  "$TAG" >/dev/null
trap 'docker logs "$NAME" | tail -20; docker rm -f "$NAME" >/dev/null' EXIT

for _ in $(seq 1 60); do
  if curl -sf "http://localhost:$PORT/readyz" >/dev/null; then break; fi
  sleep 1
done
curl -sf "http://localhost:$PORT/readyz" | grep -q '"status":"ok"' || { echo "readyz never ok"; exit 1; }
curl -sf "http://localhost:$PORT/healthz" | grep -q '"status":"ok"'
# The dashboard is served from the same process.
curl -sf "http://localhost:$PORT/" | grep -qi '<!doctype html' || { echo "dashboard not served"; exit 1; }
curl -sf "http://localhost:$PORT/p/acme/docs" | grep -qi '<!doctype html' || { echo "SPA fallback missing"; exit 1; }
# The migrate script is in the image and runs against the same database.
docker exec "$NAME" node apps/api/dist/.scripts/scripts/migrate.js | grep -q '"event":"migrate.complete"'
# argon2 works in this libc: register, log in, write, publish, read through delivery.
EMAIL="smoke+$(date +%s)@example.com"; PASS='correct horse battery staple'
curl -sf -X POST "http://localhost:$PORT/api/v1/auth/register" -H 'content-type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\",\"name\":\"Smoke\"}" >/dev/null
COOKIE=$(curl -si -X POST "http://localhost:$PORT/api/v1/auth/login" -H 'content-type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}" | grep -i '^set-cookie:' | sed 's/^[Ss]et-[Cc]ookie: //; s/;.*//')
SLUG="smoke-$(date +%s)"
curl -sf -X POST "http://localhost:$PORT/api/v1/projects" -H 'content-type: application/json' -H "cookie: $COOKIE" \
  -d "{\"slug\":\"$SLUG\",\"name\":\"Smoke\",\"defaultLocale\":\"en\",\"locales\":[\"en\"]}" >/dev/null
curl -sf -X PUT "http://localhost:$PORT/api/v1/projects/$SLUG/envs/main/documents/landing/hero?locale=en" \
  -H 'content-type: application/json' -H "cookie: $COOKIE" -d '{"type":"json","content":{"title":"Hello"}}' >/dev/null
curl -sf -X POST "http://localhost:$PORT/api/v1/projects/$SLUG/envs/main/publish" -H 'content-type: application/json' \
  -H "cookie: $COOKIE" -d '{"documents":[{"key":"landing/hero","locale":"en"}]}' >/dev/null
KEY=$(curl -sf -X POST "http://localhost:$PORT/api/v1/projects/$SLUG/keys" -H 'content-type: application/json' -H "cookie: $COOKIE" \
  -d '{"name":"smoke","kind":"delivery","scopes":["content:read"],"env":"main"}')
KEY_ID=$(printf '%s' "$KEY" | sed -n 's/.*"keyId":"\([^"]*\)".*/\1/p'); SECRET=$(printf '%s' "$KEY" | sed -n 's/.*"secret":"\([^"]*\)".*/\1/p')
curl -sf -u "$KEY_ID:$SECRET" "http://localhost:$PORT/d/v1/$SLUG/main/content/landing/hero" | grep -q '"title":"Hello"'
# It runs as node, not root.
[ "$(docker exec "$NAME" id -u)" = "1000" ]
echo "image smoke: ok ($TAG)"
```
`chmod +x scripts/image-smoke.sh`.

- [ ] **Step 4: Build and smoke**

Run: `docker compose up -d && ./scripts/image-smoke.sh`
Expected: `image smoke: ok (quillet:local)`. Record the image size (`docker image ls quillet:local`) in the report; if it exceeds ~350 MB, look at what `prod-deps` kept (`docker run --rm --entrypoint du quillet:local -sh node_modules`) and say so — do not chase it beyond a sentence.

- [ ] **Step 5: README + commit**

Add to README under "Deployment notes" a short "Docker image" subsection: build command, the two commands the image runs (`main.js`, `migrate.js`), the env it expects, `./scripts/image-smoke.sh`.

```bash
git add .dockerignore Dockerfile scripts/image-smoke.sh README.md
git commit -m "build: one image for the api, the delivery api and the dashboard

A three-stage Dockerfile on node:26-alpine: one npm ci for the workspace,
Vite and Nest builds plus the compiled migrate script, and a runtime stage
carrying only production dependencies, run as node. Configured entirely
by environment at run time. scripts/image-smoke.sh proves it boots and
serves all three surfaces against the compose services."
```

---

### Task 2: The Helm chart

**Files:**
- Create: everything under `charts/quillet/` listed in File Structure, `scripts/chart-check.sh`
- Modify: `README.md` (Deployment → "Helm chart" subsection), spec §12.2 (values table stays true; add the `migrate`/`trustProxy` defaults)

**Interfaces:**
- Consumes: the image contract from Task 1 (`node apps/api/dist/.scripts/scripts/migrate.js`, port 3000, `/healthz`, `/readyz`).
- Produces: `helm install quillet ./charts/quillet -f values.yaml` with the spec's minimal values renders a working release; `scripts/chart-check.sh` exits 0.

- [ ] **Step 1: `Chart.yaml` and dependencies**

```yaml
apiVersion: v2
name: quillet
description: Quillet CMS — API, delivery API and dashboard in one process
type: application
version: 0.1.0
appVersion: '0.1.0'
kubeVersion: '>=1.27.0-0'
dependencies:
  - name: mongodb
    version: <looked up: helm show chart oci://registry-1.docker.io/bitnamicharts/mongodb | grep ^version>
    repository: oci://registry-1.docker.io/bitnamicharts
    condition: mongodb.enabled
  - name: redis
    version: <looked up likewise>
    repository: oci://registry-1.docker.io/bitnamicharts
    condition: redis.enabled
```
Run `helm dependency build charts/quillet` once (network); commit `Chart.lock`; add `charts/quillet/charts/` to `.gitignore` (the tarballs are re-fetched by `helm dependency build`, never committed).

- [ ] **Step 2: `values.yaml`** (every key documented in a comment; these are the defaults)

```yaml
replicaCount: 2
image:
  repository: ''            # required, e.g. registry.digitalocean.com/acme/quillet
  tag: ''                   # defaults to .Chart.AppVersion
  pullPolicy: IfNotPresent
imagePullSecrets: []
nameOverride: ''
fullnameOverride: ''
serviceAccount: { create: true, name: '' }
podAnnotations: {}
podSecurityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, fsGroup: 1000 }
securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: [ALL] } }
service: { type: ClusterIP, port: 80 }
ingress:
  enabled: false
  className: nginx
  host: ''
  annotations: {}           # cert-manager.io/cluster-issuer is added when tls.issuer is set
  tls: { enabled: true, issuer: '', secretName: '' }
resources:
  requests: { cpu: 100m, memory: 256Mi }
  limits: { memory: 512Mi }
autoscaling: { enabled: false, minReplicas: 2, maxReplicas: 6, targetCPUUtilizationPercentage: 70 }
config:                     # non-secret; every key maps to one env var
  baseUrl: ''               # required
  logLevel: info
  trustProxy: 1             # behind the ingress; the app's own default is 0
  authRateLimit: 10
  authRateLimitWindowMs: 60000
  deliveryRateLimit: 600
  deliveryRateLimitWindowMs: 60000
  jsonBodyLimit: 10mb
  shutdownGraceMs: 10000
existingSecret: ''          # with keys MONGO_URI, REDIS_URL, SESSION_SECRET; wins over `secret`
secret:                     # rendered into a Secret when existingSecret is empty
  mongoUri: ''
  redisUrl: ''
  sessionSecret: ''
migrate:
  enabled: true
  activeDeadlineSeconds: 120
  backoffLimit: 0
lifecycle: { preStopSeconds: 5 }
terminationGracePeriodSeconds: 30
probes:
  liveness: { path: /healthz, initialDelaySeconds: 5, periodSeconds: 10 }
  readiness: { path: /readyz, initialDelaySeconds: 5, periodSeconds: 5, failureThreshold: 3 }
extraEnv: []                # [{ name, value }] or [{ name, valueFrom }]
mongodb:                    # optional evaluation subchart
  enabled: false
  architecture: replicaset
  replicaCount: 1
  auth: { enabled: true, rootPassword: '', database: quillet, username: quillet, password: '' }
redis:
  enabled: false
  architecture: standalone
  auth: { enabled: true, password: '' }
```

- [ ] **Step 3: Templates**

`_helpers.tpl`: `quillet.name`, `quillet.fullname`, `quillet.labels`, `quillet.selectorLabels`, `quillet.secretName` (existingSecret or `<fullname>`), `quillet.image` (`repository:tag|AppVersion`), `quillet.mongoUri` / `quillet.redisUrl` (when the subchart is enabled: `mongodb://quillet:<pw>@<release>-mongodb-headless:27017/quillet?replicaSet=rs0&authSource=quillet`, `redis://:<pw>@<release>-redis-master:6379` — else empty, meaning "from the secret"), `quillet.env` (the shared env block: `envFrom` the ConfigMap, the three secret keys via `secretKeyRef`, `PORT`, `DASHBOARD_DIST`, `extraEnv`).

`configmap.yaml`: `BASE_URL`, `LOG_LEVEL`, `TRUST_PROXY`, `AUTH_RATE_LIMIT`, `AUTH_RATE_LIMIT_WINDOW_MS`, `DELIVERY_RATE_LIMIT`, `DELIVERY_RATE_LIMIT_WINDOW_MS`, `JSON_BODY_LIMIT`, `SHUTDOWN_GRACE_MS`, `NODE_ENV=production` — all as strings (`quote`).

`secret.yaml`: rendered only when `existingSecret` is empty; `stringData` with the three keys; `required` for each missing value unless the matching subchart is enabled (then derived). Fail fast with `fail "set existingSecret or secret.sessionSecret"` for the session secret in every case.

`deployment.yaml`: labels/selectors from helpers; `checksum/config` and `checksum/secret` pod annotations so a config change rolls the pods; container `quillet` with the image, `ports: [{ containerPort: 3000, name: http }]`, `env` from the helper, probes from values (`httpGet` on `http`), `lifecycle.preStop.exec.command: ["sleep", "{{ .Values.lifecycle.preStopSeconds }}"]`, `terminationGracePeriodSeconds`, `resources`, both security contexts, `volumes`/`volumeMounts` for a writable `/tmp` (`emptyDir`) because the root filesystem is read-only; `replicas` omitted when autoscaling is enabled.

`service.yaml`: ClusterIP on `service.port` → `http`. `ingress.yaml`: when enabled — `ingressClassName`, host, path `/` `Prefix`, TLS with `secretName` (default `<fullname>-tls`), annotation `nginx.ingress.kubernetes.io/proxy-body-size: {{ .Values.config.jsonBodyLimit | replace "mb" "m" }}` plus `cert-manager.io/cluster-issuer` when `tls.issuer` is set, plus user annotations. `hpa.yaml`: `autoscaling/v2` when enabled. `serviceaccount.yaml`.

`job-migrate.yaml`: when `migrate.enabled` —
```yaml
apiVersion: batch/v1
kind: Job
metadata:
  name: {{ include "quillet.fullname" . }}-migrate
  annotations:
    helm.sh/hook: pre-install,pre-upgrade
    helm.sh/hook-weight: "0"
    helm.sh/hook-delete-policy: before-hook-creation,hook-succeeded
spec:
  activeDeadlineSeconds: {{ .Values.migrate.activeDeadlineSeconds }}
  backoffLimit: {{ .Values.migrate.backoffLimit }}
  template:
    spec:
      restartPolicy: Never
      # same serviceAccount, securityContext, imagePullSecrets and env as the app
      containers:
        - name: migrate
          image: {{ include "quillet.image" . }}
          command: ["node", "apps/api/dist/.scripts/scripts/migrate.js"]
          env: {{ include "quillet.env" . | nindent 12 }}
```
The ConfigMap and Secret the hook reads must exist before the hook runs: give them `helm.sh/hook: pre-install,pre-upgrade` with `hook-weight: "-5"` and `hook-delete-policy: before-hook-creation` **only if** they are hook resources — simpler and correct: render the ConfigMap/Secret as ordinary resources *and* have the Job embed the config directly (its own `env` list built from values, secrets via `secretKeyRef` to `existingSecret`, or — when the chart renders the Secret — a second hook-scoped Secret `<fullname>-migrate` with the same `stringData`, weight -5, delete policy `before-hook-creation,hook-succeeded`). Choose the second: a pre-upgrade hook cannot depend on resources the same release is about to create. Document the reasoning in a comment in `job-migrate.yaml`.

`NOTES.txt`: the URL (ingress host or `kubectl port-forward svc/<fullname> 8080:80`), a reminder that `MONGO_URI` must be a replica set, and that `TRUST_PROXY` is set to 1.

`values.schema.json`: `image.repository` (minLength 1), `config.baseUrl` (format uri), `config.trustProxy` integer ≥ 0, `ingress.host` required when `ingress.enabled`, `migrate.activeDeadlineSeconds` integer ≥ 1.

- [ ] **Step 4: The chart check**

`scripts/chart-check.sh`:
```bash
#!/usr/bin/env bash
# Lints the chart and renders it in the shapes that matter, asserting the
# operational contract the app documents in README "Deployment notes".
set -euo pipefail
cd "$(dirname "$0")/.."
CH=charts/quillet
helm dependency build "$CH" >/dev/null
helm lint --strict "$CH" --set image.repository=r/quillet --set config.baseUrl=https://cms.example.com --set existingSecret=s

render() { helm template quillet "$CH" --set image.repository=r/quillet --set config.baseUrl=https://cms.example.com "$@"; }
has() { grep -qE -- "$1" <<<"$2" || { echo "MISSING: $1"; exit 1; }; }
lacks() { grep -qE -- "$1" <<<"$2" && { echo "UNEXPECTED: $1"; exit 1; } || true; }

# Minimal values (spec 12.2) with an existing secret.
OUT=$(render --set existingSecret=quillet-secrets --set ingress.enabled=true --set ingress.host=cms.example.com --set ingress.tls.issuer=letsencrypt)
has 'kind: Deployment' "$OUT"; has 'path: /healthz' "$OUT"; has 'path: /readyz' "$OUT"
has 'terminationGracePeriodSeconds: 30' "$OUT"; has 'command: \["sleep", "5"\]|- sleep' "$OUT"
has 'TRUST_PROXY: "1"' "$OUT"; has 'runAsNonRoot: true' "$OUT"; has 'readOnlyRootFilesystem: true' "$OUT"
has 'name: quillet-secrets' "$OUT"; lacks 'kind: Secret' "$OUT"           # nothing rendered when existingSecret is used
has 'helm.sh/hook: pre-install,pre-upgrade' "$OUT"; has 'activeDeadlineSeconds: 120' "$OUT"
has 'migrate.js' "$OUT"; has 'proxy-body-size: 10m' "$OUT"; has 'cert-manager.io/cluster-issuer: letsencrypt' "$OUT"
has 'kind: Ingress' "$OUT"; lacks 'kind: HorizontalPodAutoscaler' "$OUT"
lacks 'SESSION_SECRET: ' "$OUT"                                            # never in a ConfigMap

# Inline secrets, HPA on, migrate off.
OUT=$(render --set secret.mongoUri=mongodb://m/db --set secret.redisUrl=redis://r --set secret.sessionSecret=0123456789abcdef0123456789abcdef --set autoscaling.enabled=true --set migrate.enabled=false)
has 'kind: Secret' "$OUT"; has 'kind: HorizontalPodAutoscaler' "$OUT"; lacks 'kind: Job' "$OUT"; lacks '^  replicas:' "$OUT"

# Missing secrets fail loudly.
if render >/dev/null 2>&1; then echo "rendered without any secret"; exit 1; fi

# Evaluation install derives the URIs from the subcharts.
OUT=$(render --set mongodb.enabled=true --set mongodb.auth.rootPassword=r --set mongodb.auth.password=p --set redis.enabled=true --set redis.auth.password=q --set secret.sessionSecret=0123456789abcdef0123456789abcdef)
has 'quillet-mongodb-headless' "$OUT"; has 'quillet-redis-master' "$OUT"; has 'replicaSet=rs0' "$OUT"
echo "chart check: ok"
```
`chmod +x scripts/chart-check.sh`.

- [ ] **Step 5: Run, document, commit**

Run: `./scripts/chart-check.sh` → `chart check: ok`. Then `charts/quillet/README.md` (install steps: create the secret, minimal values, `helm install`, upgrade notes, the values table generated by hand from `values.yaml`, the operational notes from Quillet 12) and the README "Helm chart" subsection. Spec §12.2: append "`trustProxy` defaults to 1 and the migrate hook to `activeDeadlineSeconds: 120`; `.Values.existingSecret` must hold `MONGO_URI`, `REDIS_URL`, `SESSION_SECRET`."

```bash
git add charts scripts/chart-check.sh .gitignore README.md docs/superpowers/specs
git commit -m "deploy: helm chart with external mongo and redis by default

Deployment with liveness on /healthz and readiness on /readyz, a preStop
sleep and a grace period above the app's own drain, a pre-upgrade job that
syncs indexes before new pods take traffic, ConfigMap for the non-secret
config and an existingSecret reference for the rest, optional ingress with
cert-manager and a body-size annotation matching JSON_BODY_LIMIT, optional
HPA, and optional Bitnami subcharts for an evaluation install."
```

---

## Self-review

**Spec coverage:** §12.1 one image, non-root, env-configured — Task 1 (smoke proves boot, all three surfaces, `migrate.js`, argon2, non-root). §12.2 every template in the table, external Mongo/Redis by default, optional subcharts, the minimal values file — Task 2 (the chart check renders exactly that values shape). §12.3 the app-side requirements exist already; the chart honours them (probes, grace, migrate, statelessness — `replicaCount: 2`). §12.4 CI — skipped by instruction (Quillet 12). §14.12 — `helm install` on a real cluster is offered to the user at the end, not performed.

**Placeholder scan:** the two Bitnami versions are "looked up at execution" by an explicit command (the constraint forbids recalling versions); everything else is literal.

**Type consistency:** the migrate command path in `job-migrate.yaml` equals the one the smoke runs; `config.jsonBodyLimit` feeds both `JSON_BODY_LIMIT` and the ingress annotation; the secret keys named in `existingSecret` are the three the app's config schema requires.

## Definition of done

- `./scripts/image-smoke.sh` and `./scripts/chart-check.sh` both pass on a clean checkout with `docker compose up -d`; `npm test` unaffected; README + chart README + spec §12.2 updated.
- Notion **Quillet 12** → Done. The user is offered a real `helm install` against a cluster of their choosing (never run unasked).
