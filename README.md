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

## Schemas and references

A **schema** says what a JSON document's body must look like. A **reference** lets
one document point at another, which the delivery API then inlines — so a page
holds a component rather than a copy of it. Both are ordinary documents: a schema
lives at `_schemas/<name>`, is versioned and published like everything else, and
is pushed by the CLI with no new machinery.

This section continues the transcript above, in the same project and with the
same two keys. One more variable, because every management request below is
addressed to the same environment:

```bash
E=http://localhost:3000/api/v1/projects/handbook/envs/main
```

**1. Write two schemas.** Draft 2020-12, saved as `json` documents. `page` gives
its `hero` property an `x-quillet.ref`: the property holds a reference, and the
target must be a `hero`.

```bash
curl -s -X PUT "$E/documents/_schemas/hero?locale=en" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"type":"json","title":"Hero","content":{"type":"object","required":["headline"],
       "additionalProperties":false,"properties":{
         "headline":{"type":"string","minLength":3},
         "blurb":{"type":"string","x-quillet":{"widget":"textarea"}}}}}'
# {"key":"_schemas/hero","locale":"en","type":"json","title":"Hero", ... ,"version":1,"publishedVersion":null, ... }

curl -s -X PUT "$E/documents/_schemas/page?locale=en" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"type":"json","title":"Page","content":{"type":"object","required":["title"],
       "additionalProperties":false,"properties":{
         "title":{"type":"string"},
         "hero":{"type":"object","x-quillet":{"ref":"hero"}}}}}'
# {"key":"_schemas/page", ... ,"version":1,"publishedVersion":null, ... }
```

`_schemas/` is reserved the way `_index` is: it is on the management API and in
the dashboard tree, and delivery neither serves it nor lists it.

**2. Bind a folder.** A document can name its own schema, but a folder can name
one for everything under it. `defaultSchema` in `landing/_index` binds every
`json` document in `landing/` that does not say otherwise.

```bash
curl -s -X PUT "$E/documents/landing/_index?locale=en" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"type":"json","content":{"title":"Landing","defaultSchema":"page"}}'
# {"key":"landing/_index", ... ,"schema":null,"effectiveSchema":null,"schemaSource":null, ... }
```

The `_index` itself stays unbound — it is the settings carrying the default, not
a body the default describes.

**3. Save something that does not fit.** The save is refused, with one message
per failing field, keyed by the path in the request that caused it. Every failure
is reported at once, not just the first.

```bash
curl -s -i -X PUT "$E/documents/landing/spring?locale=en" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"type":"json","content":{"hero":null}}'
# HTTP/1.1 422 Unprocessable Entity
#
# {"error":"validation_failed","message":"Could not save the document.",
#  "fields":{"content.title":"Missing `title`.","content.hero":"Must be an object."}}
```

Nothing was written: there is no version 1 of `landing/spring` yet.

**4. Create the component, then the page that references it.** The component
names its schema directly. The page inherits `page` from the folder, and its
`hero` is a reference — checked at save time against what the schema demands.

```bash
curl -s -X PUT "$E/documents/components/heroes/spring-sale?locale=en" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"type":"json","schema":"hero","title":"Spring sale","content":{
       "headline":"Spring sale","blurb":"Everything in the shop, 20% off until April."}}'
# {"key":"components/heroes/spring-sale", ... ,"schema":"hero","effectiveSchema":"hero","schemaSource":"document", ... }

curl -s -X PUT "$E/documents/landing/spring?locale=en" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"type":"json","title":"Spring","content":{
       "title":"Spring at Quillet","hero":{"$ref":"components/heroes/spring-sale"}}}'
# {"key":"landing/spring", ... ,"schema":null,"effectiveSchema":"page","schemaSource":"folder","version":1, ... ,
#  "content":{"title":"Spring at Quillet","hero":{"$ref":"components/heroes/spring-sale"}}}
```

`effectiveSchema` is the schema in force and `schemaSource` says who decided it —
the document itself, or the folder.

**5. Publish the four of them.** A publish is one decision, so a batch that
publishes a schema and the documents measured against it is accepted.

```bash
curl -s -X POST "$E/publish" -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"documents":[{"key":"_schemas/hero","locale":"en"},{"key":"_schemas/page","locale":"en"},
       {"key":"components/heroes/spring-sale","locale":"en"},{"key":"landing/spring","locale":"en"}]}'
# {"results":[{"key":"_schemas/hero","locale":"en","version":1,"publishedAt":"...","status":"published"},
#             {"key":"_schemas/page", ... },
#             {"key":"components/heroes/spring-sale","locale":"en","version":1, ... },
#             {"key":"landing/spring","locale":"en","version":1, ... }]}
```

**6. Read the page.** Delivery replaces each `{"$ref": ...}` with the published
body of the document it names, resolved into the same locale under the same
fallback rules, and `_meta.refs` reports what was reached.

```bash
curl -s -i "http://localhost:3000/d/v1/handbook/main/content/landing/spring" -u "$DELIVERY"
# ETag: W/"62903f5ebebb587df2236b89832948693f323894b0bbb80eb0d4988b2c02ea11"
#
# {"key":"landing/spring","locale":"en","type":"json",
#  "content":{"title":"Spring at Quillet",
#             "hero":{"headline":"Spring sale","blurb":"Everything in the shop, 20% off until April."}},
#  "_meta":{"resolvedLocale":"en","fallbackLocale":null,"fallbacks":[],"version":1,"publishedAt":"...",
#           "contentHash":"62903f5ebebb587df2236b89832948693f323894b0bbb80eb0d4988b2c02ea11",
#           "refs":[{"path":"hero","key":"components/heroes/spring-sale","resolvedLocale":"en","version":1}]}}
```

`?refs=` chooses how deep to follow, 0 to 5, 3 by default; `refs=0` leaves every
reference exactly as written.

**7. Republish the component.** The page is not touched — no save, no publish —
but the body it serves is, and so is its `ETag`. The hash is taken over the
inlined body, which is what makes that work.

```bash
curl -s -X PUT "$E/documents/components/heroes/spring-sale?locale=en" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"type":"json","schema":"hero","title":"Spring sale","content":{
       "headline":"Spring sale, extended","blurb":"Everything in the shop, 20% off until May."}}' > /dev/null
curl -s -X POST "$E/publish" -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"documents":[{"key":"components/heroes/spring-sale","locale":"en"}]}'
# {"results":[{"key":"components/heroes/spring-sale","locale":"en","version":2, ... ,"status":"published"}]}

curl -s -i "http://localhost:3000/d/v1/handbook/main/content/landing/spring" -u "$DELIVERY"
# ETag: W/"5a8fe4ab38688c63a9c85edc7f2938e4674e40319a25cc817af7072d7d232a74"
#
# {"key":"landing/spring", ... ,
#  "content":{"title":"Spring at Quillet",
#             "hero":{"headline":"Spring sale, extended","blurb":"Everything in the shop, 20% off until May."}},
#  "_meta":{ ... ,"version":1,"contentHash":"5a8fe4ab...",
#           "refs":[{"path":"hero","key":"components/heroes/spring-sale","resolvedLocale":"en","version":2}]}}
```

`_meta.version` is still 1 — that is the page's own version, and the page did not
change. `_meta.refs[].version` is the component's, and it moved.

**8. Try to delete the component.** Ask first who is using it, then delete it
anyway and watch the API refuse.

```bash
curl -s "$E/references/components/heroes/spring-sale" -u "$CLI"
# {"usedBy":[{"key":"landing/spring","locale":"en","path":"hero"}]}

curl -s -i -X DELETE "$E/documents/components/heroes/spring-sale?locale=en" -u "$CLI"
# HTTP/1.1 409 Conflict
#
# {"error":"in_use","message":"This document is referenced by other documents; remove those references first.",
#  "usedBy":[{"key":"landing/spring","locale":"en"}]}
```

The same refusal applies to a `sync/bulk` deletion, and it fails the whole push
rather than part of it. A rename is a write plus a delete, so it is guarded by
the same rule.

**9. Take the types.** One `.d.ts` for the whole environment, generated from the
published schemas — `?draft=1` generates from the drafts instead. The `ETag` is
taken from the versions it read, so a build that already has the file pays a 304.

```bash
curl -s -i "$E/types" -u "$CLI"
# Cache-Control: no-store
# ETag: W/"00ca6dd7c2f5f764..."
# Content-Type: text/plain; charset=utf-8
#
# /** Generated by Quillet from project `handbook`, environment `main`. Do not edit. */
#
# export type Ref<T> = { $ref: string } | T
#
# export interface Hero {
#   headline: string
#   blurb?: string
# }
# export interface Page {
#   title: string
#   hero?: Ref<Hero>
# }
#
# export interface Schemas {
#   hero: Hero
#   page: Page
# }
```

A reference property is a `Ref<T>`: `{ $ref: string }` before delivery inlines
it, and the target afterwards. `Schemas` names every schema in the environment,
so a consumer can index it by name.

Finally, `list` reports the binding too, so a consumer can tell what shape an
item's body has without reading it:

```bash
curl -s "http://localhost:3000/d/v1/handbook/main/list?prefix=landing/" -u "$DELIVERY"
# {"prefix":"landing/","locale":"en","folders":[],
#  "items":[{"key":"landing/spring","locale":"en","type":"json","title":"Spring","order":0,"tags":[],
#            "schema":"page","version":1,"publishedAt":"...","contentHash":"c5a8bbe5..."}]}
```

### In the dashboard

The **Schemas** page (`/p/<project>/schemas`) is the `_schemas/` folder as a
table: the schema's name, the version of its draft, the version that is
published — or "Not published" — and how many documents it is in force for,
which counts the ones bound to it directly and through a folder alike.
Each row's "Validate all" checks every one of that schema's documents and
reports each in a sheet with a link to go and fix it; in the page header,
"Download types" hands over the `.d.ts` of step 9, published or draft, and "New
schema" writes one from a minimal object schema, checked against the
specification as you type. A schema's name opens it in the
ordinary document editor, because that is all it is.

A document is **bound** to a schema from the Details panel beside the editor:
the _Schema_ select lists every schema in the environment, and its first option
is the inherit one — "Inherited from folder: hero" for a document already
getting one that way, "Inherit from folder" for a document giving up its own,
and "None" where neither applies. The API reports which schema is in force but
not which ancestor supplied it, so the folder is never named. An `_index`
document has no select at all: `defaultSchema` is a key in its own JSON body,
and the editor says so in one line above the text. Nor does a `_schemas/`
document, which is the rule rather than something a rule describes.

The **JSON view** checks the draft against the schema as it is typed: each
problem is a marker on the text and a `path — message` row in the list under the
editor, and pressing a row puts the cursor on the field it is about. Those are
advisory — Save stays enabled, because the server is the one that decides — and
a refusal that comes back replaces what the browser thought, path by path. A
Form/JSON toggle sits above the editor of any json document with a schema, and
both views are views of one draft; the choice is remembered per document. The
Form tab is available where the schema is _simple_ enough to draw controls for
and unavailable where it is not, saying why in one sentence — "Arrays of objects
are not editable as a form yet." — and while the text is not JSON at all it says
"Fix the JSON first." instead.

A **reference** property is a picker: a searchable list of the documents bound to
the schema the slot demands — or of every json document, where the schema asks
for `*` — shown by title over key, with a Clear beside it. The other direction
is the **Used by** panel, which lists every document pointing at the one being
edited and the slot each points from. While that list is not empty
the tree's rename and delete are taken away with the reason on the button — a
rename is a copy and a delete, and the API refuses both with a 409 rather than
leave a page pointing at nothing.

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

The suite is eight files:

| File                       | What it proves                                                                                                                                                                                                                                       |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flow.spec.ts`             | One person registers, creates a project, writes and publishes a document, translates one field of it, mints a delivery key — and a `GET /d/v1/…?locale=de` with that key reports `fallbacks: ["cta"]`.                                               |
| `states.spec.ts`           | Every screen of §9.1 in its loading, empty, error and populated state. At 1024 px each populated screen must also fit without a horizontal scrollbar.                                                                                                |
| `a11y.spec.ts`             | Zero `wcag2a`/`wcag2aa` violations on every screen, plus the keyboard path through the document tree to Save.                                                                                                                                        |
| `schemas.spec.ts`          | The Schemas page's own gestures: a validation report in a sheet, the types file handed to the browser as a download, and a new schema written and opened.                                                                                            |
| `editor-schema.spec.ts`    | A document that breaks its schema is told so while it is typed and again when the API refuses the save, in one list that points at the field.                                                                                                        |
| `form-view.spec.ts`        | One draft behind both views, a 422 landing under the field it is about, and the one sentence a schema no form can be drawn from gets instead.                                                                                                        |
| `references.spec.ts`       | A reference picked in the form is inlined by delivery, listed under Used by, and refuses to be renamed or deleted while it is.                                                                                                                       |
| `component-states.spec.ts` | Every screen the schemas and references work added — the Schemas page, both editor views, the New schema dialog, the picker, Used by, the refusal — in each state it has, at both widths, fitting 1024 px and axe-clean in every state but the wait. |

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

### What changed for clients in the v1 follow-ups

Three of these need a client change. The rest are additive, or are refusals of
things that used to be accepted silently.

**Needs a change.**

- **`GET …/versions/{key}` answers an object, not an array.** `{ items, nextCursor }`,
  newest first, keyset on the version number, `limit` 1–100 (default 50). Bodies are
  omitted unless you send `?bodies=1` — a document edited daily for a year used to answer
  a year of bodies to draw a list of dates.
- **`fields` may carry the key `_form`.** A 422 about the body as a whole — an empty array,
  a scalar where an object belongs — has no field to sit under. It used to be dropped, so
  the refusal named nothing at all. Place it where you place a form-level message.
- **A translation is validated against its resolved body.** Saving or publishing a non-default
  locale measures this locale's fields merged over the default locale's, which is what
  delivery serves. An empty translation under a schema with a required field is now accepted;
  one that sets that field to the wrong type is still refused, worded
  `Inherited from <locale>: …` when the offending field came from the default locale.

**Additive, and safe to ignore until you want them.**

- `ProjectView.role` — the caller's own role, `null` for an API key. No more `GET /members`
  to find out what to offer.
- `PUT …/documents/{key}` accepts `If-Match: W/"<contentHash>"`. Present and stale: 409
  `conflict`, nothing written. Absent: exactly as before.
- `GET /d/v1/{project}/{env}/list` carries `folder` — the listed prefix's own published
  `_index` as `{ title, description, order }`, or `null`. `folders[]` still describes only
  what is _below_ the prefix.

**Refused, or answered differently, where it used to pass.**

- Bounds that refuse what was previously accepted silently: `settings` over 64 KB (422),
  an `x-request-id` outside `^[A-Za-z0-9._-]{1,128}$` (ignored, a UUID is minted), a
  `sync/diff` `hash`/`lockHash` that is not 64 lowercase hex characters (422), and a
  `sync/bulk` naming one `key`+`locale` twice in the same half of the call (422).
- `DELETE …/documents/{key}` settles the folder's `syncSource` before it looks for the
  document, so an actor the folder refuses hears 403 whether or not the key exists. A
  client that read the 404 as "already gone" now reads a 403 as "not yours to delete".
- `sync/bulk` reports `updated` for a write that brings a deleted key back, even when the
  bytes are unchanged and no version is appended — a lock file that recorded `unchanged`
  would say nothing about a document that had just started being served again.
- `publish` refuses with a 500 `internal` when a document's current version has gone
  missing, rather than publishing an empty page. That is corruption, and the key is logged.
- The dashboard's SPA fallback no longer answers for files: an unknown path whose final
  segment contains a dot answers `404 { "error": "not_found", "message": "No such file." }`
  rather than `index.html`. Paths under the dashboard's own routes (`/p/…`, `/projects/…`,
  `/login`, `/register`, `/`) are unaffected, dotted document keys included.

The rest of the diff in `openapi.json` is description: the 304 responses now name the
headers they carry, `publish` and `unpublish` say that a document named twice is one
target, and a no-op save says it discards the `message` sent with it. None of those is a
change in behaviour — they were true before and undocumented.

## Layout

```
apps/api            the API
packages/*          shared eslint and tsconfig
openapi.json        the generated contract
docker-compose.yml  Mongo (replica set) and Redis
```
