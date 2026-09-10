# Quillet

Quillet is a headless CMS: content is authored per locale, versioned on every
save, and published explicitly, so what a site serves changes only when someone
says so. It has two HTTP surfaces — a management API under `/api/v1` for
authoring, keys and publishing, and a cached public read API under `/d/v1` that
serves published content with locale fallback and `ETag`-based conditional
requests.

This repository is the API and its OpenAPI contract. The dashboard, the browser
SDK and the CLI are separate.

## Prerequisites

- **Node 26.** The version is pinned in `.nvmrc`, so `nvm use` picks it up.
- **Docker**, for Mongo and Redis.

## Getting started

```bash
nvm use                      # Node 26
docker compose up -d         # Mongo (a single-node replica set) and Redis
npm install
cp .env.example .env         # then put a real SESSION_SECRET in it
```

`SESSION_SECRET` has to be at least 32 characters; `openssl rand -base64 48`
produces something suitable. It signs the session cookie, so rotating it
invalidates every session at once. Nothing loads `.env` for you — the API reads the
process environment — so export it before starting:

```bash
set -a && . ./.env && set +a
npm run dev
```

The API is then on `http://localhost:3000`:

| Path                  | What it is                                             |
| --------------------- | ------------------------------------------------------ |
| `/`                   | The dashboard, when `apps/dashboard` has been built    |
| `/api/v1/*`           | Management API: auth, projects, keys, content, publish |
| `/d/v1/:project/:env` | Delivery API: published content, cached                |
| `/healthz`            | Liveness. 200 while the process runs, drain included   |
| `/readyz`             | Readiness. 503 while draining, or a dependency is down |
| `/api/docs`           | Swagger UI, in development only                        |

Other scripts, all from the repository root:

```bash
npm test          # every suite (needs `docker compose up -d`)
npm run lint      # eslint per package, then a repo-wide prettier check
npm run build     # compile every workspace
npm run migrate   # build every index, idempotently (see Deployment notes)
npm run openapi   # regenerate openapi.json from the running route decorators
npm run format    # apply prettier

npm run e2e -w apps/dashboard   # the browser suite (see Browser verification)
```

`npm test` boots an in-memory Mongo replica set per Jest worker but uses the
**real Redis** from `docker-compose.yml`, so the containers have to be up.

### A note on Redis and port 6381

`docker-compose.yml` publishes Redis on **6381**, not 6379: the machines this
was built on already had unrelated containers on 6379 and 6380. `REDIS_URL` in
`.env.example` matches. Tests take the same default and can be pointed
elsewhere with `TEST_REDIS_URL`.

## The first project, end to end

Everything below is a real transcript against a fresh `npm run dev`. Each
request is one `curl`; the only state carried between them is the session
cookie in `cookies.txt` and the key secrets the API prints once.

**1. Register, and sign in.** Registration creates the user; login sets the
session cookie the management API authenticates with.

```bash
curl -s -X POST http://localhost:3000/api/v1/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"email":"ada@example.com","password":"correct horse battery staple","name":"Ada Lovelace"}'
# {"id":"6aa1ffdd3469a49719765199","email":"ada@example.com","name":"Ada Lovelace"}

curl -s -X POST http://localhost:3000/api/v1/auth/login -c cookies.txt \
  -H 'Content-Type: application/json' \
  -d '{"email":"ada@example.com","password":"correct horse battery staple"}'
# {"id":"6aa1ffdd3469a49719765199","email":"ada@example.com","name":"Ada Lovelace"}
```

**2. Create a project.** It comes with a `main` environment and the caller as
its owner.

```bash
curl -s -X POST http://localhost:3000/api/v1/projects -b cookies.txt \
  -H 'Content-Type: application/json' \
  -d '{"slug":"handbook","name":"Handbook","defaultLocale":"en","locales":["en","de"]}'
# {"id":"...","slug":"handbook","name":"Handbook","defaultLocale":"en","locales":["en","de"],"settings":{},"createdAt":"..."}

curl -s http://localhost:3000/api/v1/projects/handbook/environments -b cookies.txt
# [{"id":"...","key":"main","name":"Main","isDefault":true,"createdAt":"..."}]
```

**3. Mint two keys.** A CLI key writes and publishes across environments; a
delivery key only reads published content, and only from the environment it
names. The `secret` is in the response and nowhere else — it is stored hashed.

```bash
curl -s -X POST http://localhost:3000/api/v1/projects/handbook/keys -b cookies.txt \
  -H 'Content-Type: application/json' \
  -d '{"name":"Laptop CLI","kind":"cli","scopes":["content:read","content:write","content:publish"]}'
# {"keyId":"qk_dxnoxZsypHTVeNp-", ... ,"secret":"qs_DdrqymOmFr3hCNo_..."}

curl -s -X POST http://localhost:3000/api/v1/projects/handbook/keys -b cookies.txt \
  -H 'Content-Type: application/json' \
  -d '{"name":"Website","kind":"delivery","scopes":["content:read"],"env":"main"}'
# {"keyId":"qk_etwgYxH37-__sZ3B", ... ,"env":"main","secret":"qs_2tb5Je0MJerwhg0..."}
```

Keys authenticate with HTTP Basic — `keyId` as the user, `secret` as the
password:

```bash
CLI='qk_dxnoxZsypHTVeNp-:qs_DdrqymOmFr3hCNo_...'
DELIVERY='qk_etwgYxH37-__sZ3B:qs_2tb5Je0MJerwhg0...'
```

**4. Save a document.** A save appends a version and moves the draft head. It
does not publish.

```bash
curl -s -X PUT \
  "http://localhost:3000/api/v1/projects/handbook/envs/main/documents/guides/intro?locale=en" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"type":"md","content":"# Introduction\n\nWelcome to the handbook.","title":"Introduction","tags":["guide"]}'
# {"key":"guides/intro","locale":"en","type":"md","version":1,"publishedVersion":null, ... }
```

Which is why delivery still has nothing to serve:

```bash
curl -s -o /dev/null -w '%{http_code}\n' \
  "http://localhost:3000/d/v1/handbook/main/content/guides/intro" -u "$DELIVERY"
# 404
```

**5. Publish, and read it back.** Publishing marks the version live and
invalidates the delivery cache for that environment.

```bash
curl -s -X POST "http://localhost:3000/api/v1/projects/handbook/envs/main/publish" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"documents":[{"key":"guides/intro","locale":"en"}]}'
# {"results":[{"key":"guides/intro","locale":"en","version":1,"publishedAt":"...","status":"published"}]}

curl -s -i "http://localhost:3000/d/v1/handbook/main/content/guides/intro" -u "$DELIVERY"
# ETag: W/"aace0321bbfceab8..."
# Vary: Authorization
# Cache-Control: public, max-age=60, s-maxage=300, stale-while-revalidate=60
#
# {"key":"guides/intro","locale":"en","type":"md","content":"# Introduction\n\nWelcome to the handbook.",
#  "_meta":{"resolvedLocale":"en","fallbackLocale":null,"fallbacks":[],"version":1,"publishedAt":"...","contentHash":"aace0321..."}}
```

`_meta` reports how the answer was resolved. Asking for a locale with nothing of
its own comes back with the body that filled the gap, and says so:

```bash
curl -s ".../d/v1/handbook/main/content/guides/intro?locale=de" -u "$DELIVERY"
# {"key":"guides/intro","locale":"de", ... ,"content":"# Introduction\n\nWelcome to the handbook.",
#  "_meta":{"resolvedLocale":"en","fallbackLocale":"en","fallbacks":["*"], ... }}
```

## Browser verification

The dashboard's screens are checked in a real browser, at two widths, against a
real API: `apps/dashboard/e2e` drives Chromium through Playwright, photographs
every screen in each of its four states, and audits each one with axe.

**Prerequisites.** `docker compose up -d`, and Chromium once per machine:

```bash
npx playwright install chromium     # ~100 MB, into Playwright's own cache
```

Then, from the repository root:

```bash
npm run e2e -w apps/dashboard
```

Nothing else has to be running. Playwright starts the API and Vite itself and
stops them again; the API is given `apps/dashboard/e2e/api.env`, which points it
at a database of its own — `quillet-e2e`, dropped at the start of every run — and
at Redis database 2, so a run cannot disturb anything a dev server is using. The
file is committed and holds no secrets: every value in it addresses a container
from `docker-compose.yml`.

The one thing to know: `reuseExistingServer` is on, so a dev server **you**
already have on :3000 or :5173 is used as it is, with whatever environment it
was started with. Stop those first if you want the isolated database.

The suite is three files:

| File             | What it proves                                                                                                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `flow.spec.ts`   | One person registers, creates a project, writes and publishes a document, translates one field of it, mints a delivery key — and a `GET /d/v1/…?locale=de` with that key reports `fallbacks: ["cta"]`. |
| `states.spec.ts` | Every screen of §9.1 in its loading, empty, error and populated state. At 1024 px each populated screen must also fit without a horizontal scrollbar.                                                  |
| `a11y.spec.ts`   | Zero `wcag2a`/`wcag2aa` violations on every screen, plus the keyboard path through the document tree to Save.                                                                                          |

Screenshots land in `apps/dashboard/screenshots/`, named
`<screen>-<state>-<width>.png`. They are gitignored on purpose: they are what a
run produced for somebody to look at, not a baseline anything is compared
against. `test-results/` holds a trace for anything that failed —
`npx playwright show-trace apps/dashboard/test-results/<…>/trace.zip`.

## Configuration

Every variable is read and validated once at boot by
`apps/api/src/config/config.schema.ts`; a bad or missing one crashes the process
with all of the offending names listed, rather than failing on the first
request. [`.env.example`](.env.example) is the authoritative list — a test keeps
the two in step.

| Variable                        | Default | What it does                                                                             |
| ------------------------------- | ------- | ---------------------------------------------------------------------------------------- |
| `PORT`                          | `3000`  | Port the API listens on.                                                                 |
| `MONGO_URI`                     | —       | Mongo connection string. Must be a replica set: `sync/bulk` is a transaction.            |
| `REDIS_URL`                     | —       | Sessions, rate limit counters, delivery cache.                                           |
| `SESSION_SECRET`                | —       | Signs the session cookie; rotating it invalidates every session. At least 32 characters. |
| `BASE_URL`                      | —       | Where this deployment is reachable.                                                      |
| `LOG_LEVEL`                     | `info`  | `debug`, `info`, `warn` or `error`. One JSON object per line on stdout.                  |
| `TRUST_PROXY`                   | `0`     | How many proxies sit in front. A hop count, never `true`.                                |
| `AUTH_RATE_LIMIT`               | `10`    | Sign-in and registration attempts per address per window.                                |
| `AUTH_RATE_LIMIT_WINDOW_MS`     | `60000` | Length of that window.                                                                   |
| `DELIVERY_RATE_LIMIT`           | `600`   | Delivery reads per key per window.                                                       |
| `DELIVERY_RATE_LIMIT_WINDOW_MS` | `60000` | Length of that window.                                                                   |
| `JSON_BODY_LIMIT`               | `10mb`  | Largest request body read. Over it is a 413.                                             |
| `SHUTDOWN_GRACE_MS`             | `10000` | How long a shutdown waits for in-flight requests.                                        |

Turbo runs tasks in strict environment mode, so anything the API reads also has
to appear in `globalPassThroughEnv` in `turbo.json` to survive `npm run dev` at
the root. A test enforces that too.

## Deployment notes

**Run `npm run migrate` before new pods take traffic.** `autoIndex` is off in
production, so the indexes are built by that job rather than by whichever pod
happened to serve the first write — an index that arrives late is an index that
was _not there_ for the writes before it, and a unique constraint accepting the
duplicate it existed to refuse leaves a row no later build can remove. The job
is `syncIndexes()` over every model: it creates what is missing, drops what the
schemas have stopped declaring, and does nothing when the two already agree, so
running it on every deploy is safe. On Kubernetes it is a Helm `pre-upgrade`
hook; its output is one JSON line per collection and a non-zero exit if
anything failed, which is what should stop the rollout.

**Put `TRUST_PROXY=1` behind an ingress.** Rate limiting is per client address,
and the address is read from `X-Forwarded-For` by counting back exactly this
many hops. Left at `0` behind a proxy, every request appears to come from the
proxy and they all share one budget. Set to more than the number of proxies
actually in front, a caller can prepend an address of its own choosing and get a
fresh budget per request. It is a hop count and never `true` for that reason.

**Rate limits.** Authentication is limited per address — 10 attempts a minute by
default — and delivery per key, at 600 reads a minute, because a browser SDK's
readers all share one key. Both counters live in Redis; if Redis is unreachable
the request is refused with a 503 rather than admitted uncounted.

**Body limit.** `JSON_BODY_LIMIT` defaults to `10mb`, which is sized for
`sync/bulk`: one push carries up to 500 documents. A body over the limit comes
back as `413` with `{"error":"payload_too_large","message":"…"}`, which a client
should treat as "split the batch and retry" rather than as a failure.

**The two probes are not interchangeable.** `/readyz` is the one that decides
whether traffic arrives — on Kubernetes, failing it removes the pod from the
Service's endpoints — so it is the one a shutdown fails. `/healthz` is the one
whose failure means _restart this container_, so it answers 200 for as long as
the process is running, a drain included; wiring a liveness probe to a URL that
fails during shutdown has the kubelet kill the pod in the middle of the requests
it is politely finishing. Point `livenessProbe` at `/healthz` and
`readinessProbe` at `/readyz`, and at nothing else.

**Graceful shutdown.** On `SIGTERM` or `SIGINT` the process, in order: answers
`/readyz` with `503` and `{"status":"shutting_down"}` so the load balancer stops
choosing it, stops accepting new connections, waits up to `SHUTDOWN_GRACE_MS`
for the requests already in flight, and only then closes Mongo and Redis. Each
phase is one JSON log line. Keep `SHUTDOWN_GRACE_MS` below the orchestrator's
own termination grace period, or the `SIGKILL` lands mid-drain.

The listening socket closes as soon as the drain starts, so a probe opening a
_new_ connection after that gets a refusal rather than the 503. Both stop a load
balancer routing, but a refusal is not what an endpoint controller is watching
for, so a `preStop` sleep of a second or two is still the way to give it time to
notice the pod has gone unready before the socket goes away:

```yaml
lifecycle:
  preStop:
    exec: { command: ['sleep', '2'] }
livenessProbe:
  httpGet: { path: /healthz, port: 3000 }
readinessProbe:
  httpGet: { path: /readyz, port: 3000 }
terminationGracePeriodSeconds: 30 # > SHUTDOWN_GRACE_MS + preStop
```

**Behind a CDN.** Delivery responses carry `Cache-Control` with a longer
`s-maxage` than `max-age`, and `Vary: Authorization` — two projects' keys
address the same URL shape, so a shared cache that ignored the credential would
serve one project's content to another's readers. Publishing invalidates
Quillet's own Redis cache; an edge cache in front expires on its own.

**Serving the dashboard.** The API serves `DASHBOARD_DIST` at `/`, with every
unknown path answering `index.html` so the dashboard's own routes survive a
reload — one origin for the app and the API it calls, which is what lets the
session cookie work with no CORS at all. `/api`, `/d`, `/healthz` and `/readyz`
are excluded from that fallback, so a mistyped API path still comes back as this
API's JSON 404. Hashed assets under `/assets/` are served `immutable` for a
year and `index.html` as `no-cache`, so a deploy reaches a returning browser on
its next request. `DASHBOARD_DIST` defaults to `apps/dashboard/dist` (relative
paths are resolved against `apps/api`, not the working directory) and the Docker
image sets it explicitly. A missing directory is not an error: the API then
serves the API only, and says so in one log line at boot —
`dashboard.disabled: no dashboard build at …`.

**CORS.** Only `/d/v1` answers cross-origin requests, from any origin, `GET`,
`HEAD` and `OPTIONS`, with no credentials — that is what lets a browser SDK on a
customer's domain use a delivery key. The management API deliberately sends no
CORS headers at all: it authenticates with a cookie the browser attaches by
itself.

### The Docker image

`docker build -t quillet:local .` produces one image carrying all three
surfaces: the management API, the delivery API, and the dashboard the API
serves at `/`. It builds from source on `node:26-alpine` — one `npm ci` for the
workspace, then Vite's build and Nest's — and the runtime stage keeps only the
production dependencies, runs as the unprivileged `node` user, and listens on
port 3000. Its `HEALTHCHECK` polls `/healthz`.

Two commands come out of it, and the migration is the one that runs first:

```bash
# The index migration, which has to finish before new pods take traffic.
docker run --rm --env-file deploy.env quillet:local \
  node apps/api/dist/.scripts/scripts/migrate.js
# The process itself. `node apps/api/dist/main.js` is the image's default
# command, so it is spelled out here only to say what runs.
docker run --rm --env-file deploy.env -p 3000:3000 quillet:local \
  node apps/api/dist/main.js
```

A `.env` written for a checkout will not do as `deploy.env`: a container cannot
reach a Mongo or a Redis on the host's `localhost`. `scripts/image-smoke.sh` has
the spelling that works on this machine.

Only `NODE_ENV=production`, `PORT=3000` and
`DASHBOARD_DIST=/app/apps/dashboard/dist` are baked in; everything else under
Configuration above is read from the environment at run time, so one image runs
in every environment. `MONGO_URI`, `REDIS_URL`, `SESSION_SECRET` and `BASE_URL`
have no defaults and the process refuses to start without them.

`./scripts/image-smoke.sh` is the proof that it works: it builds the image, runs
it against the compose services, and exercises every surface — both probes, the
dashboard and its SPA fallback, the migration, and a register, publish and
delivery read round trip, which is also what proves argon2's musl build loads
under this libc. Local only, and deliberately not part of `npm test`: it wants
Docker and the compose services rather than a test harness.

**`docker build` targets the host's architecture.** A DigitalOcean node pool is
`linux/amd64`: build with `docker build --platform linux/amd64 -t quillet:local .`
and re-run `./scripts/image-smoke.sh` against that image (emulated, slow) before
pushing to a registry. The smoke passes `PLATFORM` through, so
`PLATFORM=linux/amd64 ./scripts/image-smoke.sh` builds and gates the image the
cluster will actually pull — which is the run that proves argon2's `linux-x64`
prebuild resolves, rather than the `arm64` one an Apple Silicon build loads.

### The Helm chart

`charts/quillet` deploys that image. Mongo and Redis are external by default —
a managed database and a managed cache, pointed at by URI — because that is how
it runs on DOKS; optional Bitnami subcharts stand a self-contained evaluation
install up instead. The whole minimal values file is four keys:

```yaml
image: { repository: registry.example.com/quillet, tag: '1.0.0' }
ingress: { enabled: true, host: cms.example.com }
config:
  baseUrl: https://cms.example.com
existingSecret: quillet-secrets # MONGO_URI, REDIS_URL, SESSION_SECRET
```

```bash
helm dependency build ./charts/quillet
helm install quillet ./charts/quillet -f values.yaml
```

The chart is the Deployment notes above written down: liveness on `/healthz` and
readiness on `/readyz`, a `preStop` sleep under a termination grace period wider
than `SHUTDOWN_GRACE_MS`, `TRUST_PROXY=1` because there is an ingress in front,
an ingress `proxy-body-size` derived from `JSON_BODY_LIMIT` so `sync/bulk` is
not cut at the edge, and the index migration as a `pre-install`/`pre-upgrade`
hook whose failure stops the rollout. Secrets are an `existingSecret` reference
by default and never reach the ConfigMap; a `config` change rolls the pods
through `checksum/config`, and so does a change to a Secret the chart itself
renders — but an `existingSecret` carries no checksum, so after rotating one run
`kubectl rollout restart deploy/<fullname>` or the pods keep the old value. `charts/quillet/README.md` has the values table
and the upgrade notes.

`./scripts/chart-check.sh` is the proof: it lints the chart and renders it in
the shapes that matter — minimal values, inline secrets with autoscaling, a
render that must fail for want of a secret, the evaluation install — and asserts
each of those contracts. It never contacts a cluster, so it is safe to run
anywhere, and it is local only for the same reason the image smoke is: it wants
`helm` and the network to fetch the subcharts.

## The OpenAPI contract

`openapi.json` at the root is generated from the route decorators and committed.
It is what the SDK and CLI generate their types from, so a test compares the
committed file against a freshly built document byte for byte: change a route
and `npm run openapi` is part of the change.

## Layout

```
apps/api            the API
packages/*          shared eslint and tsconfig
openapi.json        the generated contract
docker-compose.yml  Mongo (replica set) and Redis
```
