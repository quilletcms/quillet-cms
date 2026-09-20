# Quillet — Content Core & Delivery (v1) — Design

**Date:** 2026-09-09
**Status:** Approved for planning
**Source ticket:** [Build a content management (storage) system.](https://app.notion.com/p/3d3c86c9f7f18001b367cfe76e8df874)

---

## 1. Product

Quillet is a JSON-first, developer-first content management system — a Contentful
replacement. Content is authored in a dashboard or pushed from a repository with a CLI,
stored per project, per environment, per locale, and read through a cached delivery API
by consuming applications.

It is intended to hold several kinds of content at once: UI translations, marketing
landing pages, blog articles, documentation, and reusable components.

**Dogfooding constraint.** Quillet's own documentation and landing website will be built
on Quillet. It is a separate Next.js repository with no login, consuming content through
the delivery API and the SDK. This is the acceptance test for the read path: if the docs
site cannot be built on Quillet, the delivery API is wrong.

## 2. Scope of this design

The source ticket describes roughly eleven subsystems. This document specifies only the
first slice — the walking skeleton — and sequences the rest as follow-up work.

**In scope (v1):**

- Accounts, projects, environments, project members
- Documents in folders, three document types (JSON, Markdown, plain text)
- Locales with default-locale fallback
- Immutable version history, publish/unpublish, and time-travel reads
- Management API and a separate cached Delivery API
- Redis caching with publish-driven invalidation
- Scoped API keys for CLI and delivery
- `@quillet/cli` — init, login, pull, push, diff, publish
- Selective folder sync: repository-managed folders alongside dashboard-only folders
- `@quillet/sdk` — isomorphic delivery client
- A dashboard — narrow in scope, held to a full quality bar for layout, copy, and errors
- Deployment: a single-image Dockerfile and a Helm chart for Kubernetes

**Out of scope (v1), sequenced in §13:**

Components and schemas · file storage · image processing · internal and external search ·
MCP server · outbound webhooks · GitHub OAuth · registration toggle · environment
promotion · Python library · content interpolation toolkit · marketing/docs website.

The data model below must accommodate these without migration; that is a design
constraint, not a promise to build them now.

**Since written:** the server half of slice 2 (components and schemas) has landed. It is
designed in `2026-09-11-quillet-components-design.md`, and that document governs it; what
belongs to the model and the API surface here — the `schema` and `refs` fields (§4.5), the
`defaultSchema` folder setting (§4.8), three routes (§5.1), reference inlining on delivery
(§5.2) and the invalidation that follows a reference (§6) — is written into those sections
rather than left for a reader to assemble from two documents.

## 3. Repositories

Three repositories, each independently versioned and released. A fourth follows later.

```
~/projects/Quillet/
  quillet-cms/          Turborepo, npm workspaces, Node 26
    apps/api            NestJS + Mongoose + Redis
    apps/dashboard      Vite + React + TanStack Router
    packages/eslint-config
    packages/typescript-config
    charts/quillet      Helm chart
    Dockerfile          multi-stage, single runtime image
    docker-compose.yml  Mongo + Redis for local development
    docs/superpowers/specs/
    openapi.json        generated from apps/api, committed
  quillet-sdk/          npm @quillet/sdk — isomorphic delivery client
  quillet-cli/          npm @quillet/cli — push / pull / diff / publish
  (later) quillet-www/  Next.js landing + documentation, consumes Quillet
```

`quillet-cms` holds **only** the API and the dashboard. The website is not part of it.

### 3.1 Stack decisions and rationale

| Decision | Choice | Why |
|---|---|---|
| Backend | NestJS + Mongoose | MongoDB-native; TypeScript across the whole developer surface (SDK, CLI, dashboard); module structure suits a multi-tenant API |
| Cache | Redis | Resolved-response cache with explicit invalidation on publish |
| Dashboard | Vite + React + TanStack Router | Login-gated, no SSR need; editors are client-only; static build served by the API container — one runtime, one Helm chart; typed search params for `?env=`, `?locale=`, `?at=` |
| Dashboard UI | Tailwind + shadcn/ui (Radix) | Components are owned in-repo, not inherited from a vendor's design; its `Form` primitive (react-hook-form + zod) makes the §9.2 label → description → control → error contract structural rather than a convention, and wires `aria-describedby`/`aria-invalid` so §9.5's placement tests have something real to assert on |
| Website | Separate Next.js repo | Public and SEO-sensitive; unrelated deployment lifecycle |
| Shared types | OpenAPI codegen | `apps/api` emits `openapi.json` via `@nestjs/swagger`; SDK and CLI regenerate wire types from it. Avoids publishing a types package on day one and avoids hand-written drift across three repos |

### 3.2 Versions

Every dependency is taken at its current stable release, checked against the registry
rather than recalled. As verified on 2026-09-09: Node 26 (24.21.0 "Krypton" is the standing
LTS; 26 enters LTS in October 2026), TypeScript 7, NestJS 12, Mongoose 9, ioredis 6, zod 4,
Express 5, Jest 30, ESLint 10, Turborepo 2. The exact pins and the one live risk —
TypeScript 7's native compiler against NestJS's `emitDecoratorMetadata`-based dependency
injection, proven or disproven in the first task — are recorded in the implementation plan.

Slice 2 added three, and nothing else: `ajv` 8 with `ajv-formats` 3 (the validator every
schema is compiled to) and `json-schema-to-typescript` 16 (the `types` route's generator).
It needed no new configuration — `.env.example` is unchanged by it.

## 4. Domain model

MongoDB collections. All content is scoped to a project and an environment.

### 4.0 Source of truth

**MongoDB is the single source of truth for all content.** Every document lives in the
database, whatever channel created it.

Local files are one *authoring and transport channel* among several — they are not a
mirror of the database and the system never depends on them. Specifically:

- The delivery API and the dashboard read only from MongoDB. Neither reads from a
  filesystem, and no deployment requires a content repository to be present.
- A document created in the dashboard is a first-class document. It is not second-class
  for having no file on disk, and it is not at risk of being removed because some
  repository does not contain it.
- The CLI's `content/` tree is a working copy of the subset of content a given repository
  chooses to manage (§7.1). Content outside that subset is invisible to the CLI.

This matters because Quillet holds several kinds of content with different workflows at
once: `translations/` and `landing/` are naturally repository-managed and move with a
deployment, while `blog/` is written in the dashboard by people who never clone anything.
Both live in the same project, the same environment, and the same collection.

### 4.1 `users`

```
_id, email (unique), passwordHash, name, createdAt, updatedAt
```

Email and password only in v1. GitHub OAuth is a later slice and adds `identities[]`.

### 4.2 `projects`

```
_id, slug (unique), name, defaultLocale, locales[], settings{}, createdAt, updatedAt
```

`defaultLocale` is the fallback source for every read. `locales[]` is the set of locales
content may be authored in.

`locales[]` and `defaultLocale` are chosen from a catalogue the API publishes at
`GET /locales` — a curated, alphabetised list of BCP-47 tags, each a language *and* a
region (`en-US`, `pt-BR`, `uk-UA`: every ISO 639-1 language with a widely used written
form, in each region content is actually published for), with an English name, a native
name and a writing direction. A tag outside it is a 422 on `locales.N` / `defaultLocale`
("Choose a locale from the list."), which a bare language tag now is. On update only tags
being *added* are checked, so a tag a project already holds survives a change to the
catalogue. A locale that still has live documents in any environment cannot be removed:
409 `in_use` with `usedBy: [{ env, key }]` (first 50). The default cannot be removed
without moving it first.

`settings` is opaque to the API and capped at 64 KB serialised; a larger one is a 422 on
`settings`.

### 4.3 `memberships`

```
_id, userId, projectId, role: owner | editor | viewer, createdAt
```

`owner` manages members, keys, and settings. `editor` reads and writes content and
publishes. `viewer` reads only. The caller's own role travels on `ProjectView.role`
(`null` for an API key), so a client never needs `GET /members` to decide what to offer.

### 4.4 `environments`

```
_id, projectId, key ("main", "staging"), name, isDefault, createdAt
```

Every project is created with a default `main` environment. Content in one environment is
fully isolated from another. Copying content between environments is a later slice; the
model already supports it because environment is a first-class axis on every document.

An environment other than `main` may be deleted by an owner (`DELETE
/projects/:project/environments/:env`). Deletion is one transaction: the environment
row, every document and version in it, and every key bound to it (revoked, not
removed — a revoked key is evidence). After the commit an `environment.deleted` event
retires the delivery cache for it. `main` is refused with a 422 on `env`. `GET
/projects/:project/environments/:env` answers the live document and unrevoked key
counts, so a client can say what goes before it asks.

### 4.5 `documents`

```
_id, projectId, envId, key, locale, type: json | md | text,
title, order, tags[], searchable, schemaName, refs[],
currentVersionId, publishedVersionId,
createdBy, createdAt, updatedAt, deletedAt
```

**Identity is the tuple `(projectId, envId, key, locale)`** — unique index. A document is
one locale of one content item in one environment.

`schemaName` is the schema this document's body is checked against, by name (`_schemas/<name>`,
see the components spec), and `null` to inherit the folder's `defaultSchema`. Only `json`
documents may carry one. The API calls it **`schema`** on the wire — `schemaName` is the stored
path because a Mongoose path called `schema` shadows the document's own compiled schema. A
document view serves three fields from it: `schema` (what the document itself names),
`effectiveSchema` (the one in force, folder default included) and `schemaSource`
(`document` | `folder` | `null`). Binding by name rather than by id is what lets a schema and
the documents that use it arrive in the same push.

`refs` is the set of keys this document's **current** version points at with `{ "$ref": "<key>" }`
— distinct and sorted, extracted on every save and never settable by a caller. It is the body read
a second way, and it exists so two questions can be answered by an index rather than by a scan of
every body in the environment: *may this document be deleted* (`DELETE` and `sync/bulk` refuse with
409 `in_use` while anything live still names the key) and *where is this component used* (the
references route below). A schema document is excluded: its `$ref`s name other **schemas**, not
documents. See the components spec §4 for extraction, the target checks and the delivery inlining
that also reads this field.

`key` is a slash-separated path, arbitrary depth, no leading slash:

```
translations/common
translations/checkout
landing/hero
landing/pricing/faq
blog/2026-09-hello-quillet
docs/guides/getting-started
```

Indexes:

- `(projectId, envId, key, locale)` unique
- `(projectId, envId, key)` — locale set lookup for fallback resolution
- `(projectId, envId, key)` prefix scans serve `list` queries
- `(projectId, envId, tags)` — tag queries (used later for blog-style listing)
- `(projectId, envId, refs)` — who points at a key: the deletion guard, the references route, and
  the cache invalidation that has to follow a publish through a reference

### 4.6 `document_versions`

```
_id, documentId, projectId, envId, number,
content, contentHash, message,
createdBy, createdAt,
publishedAt, unpublishedAt
```

Versions are immutable and append-only. `content` is an object for `json` documents and a
string for `md` and `text`. `contentHash` is a stable hash used by the CLI's three-way
diff and by ETag generation.

**Publishing** sets `publishedAt` on the new version, sets `unpublishedAt` on the
previously published version to the same timestamp, and points the document's
`publishedVersionId` at the new one. Unpublishing sets `unpublishedAt` and clears
`publishedVersionId`.

**Time travel** is a direct consequence: the version live at time `T` is the one where
`publishedAt <= T` and (`unpublishedAt` is null or `unpublishedAt > T`). Index
`(documentId, publishedAt)`.

```
doc: landing/hero (en)
  v1  published 2026-01-02 → unpublished 2026-03-01
  v2  published 2026-03-01 → unpublished 2026-04-01   (promotion)
  v3  published 2026-04-01 → live

GET .../landing/hero?locale=en                   → v3
GET .../landing/hero?locale=en&at=2026-03-15     → v2
```

### 4.7 `api_keys`

```
_id, projectId, envId (null = all environments),
name, keyId (public app_id), secretHash,
kind: cli | delivery, scopes[],
expiresAt, lastUsedAt, revokedAt, createdBy, createdAt
```

Secrets are shown once at creation and stored only as a hash. `kind: delivery` keys are
read-only and environment-scoped. `kind: cli` keys carry explicit scopes
(`content:read`, `content:write`, `content:publish`) and are either project-wide
(`envId: null`) or bound to one environment, in which case the management API refuses them
on every other environment with 403. Project-level routes that are not environment-addressed
(`GET /projects/:project`, `GET /projects/:project/environments`) stay reachable to it — they
name environments, they do not touch their content. The MCP slice reuses this collection with
`kind: mcp`.

### 4.8 Folders

Folders are **derived from document keys**, not stored as entities. `docs/guides/intro`
implies `docs/` and `docs/guides/`.

Folder metadata and settings live in a reserved `_index` document within the folder, which
means folders are synced, versioned, and diffed by exactly the same machinery as
everything else, with no second entity type for the CLI to reconcile.

```
translations/_index    { title: "Translations", searchable: false, defaultType: "json" }
blog/_index            { title: "Blog", searchable: true, defaultType: "md", order: 2 }
docs/_index            { title: "Documentation", searchable: true, defaultType: "md", order: 1 }
```

Recognised `_index` settings, all optional:

| Field | Effect |
|---|---|
| `title` | Display name in the dashboard tree and in `list` responses |
| `order` | Sort position among siblings |
| `description` | Shown in the dashboard; available to consumers via `list` |
| `defaultType` | Document type pre-selected when creating a document here |
| `searchable` | Whether descendants are indexed for external search (consumed by the search slice) |
| `syncSource` | `cli`, `dashboard`, or `any` (default). Server-side guard on which channel may write here — see §7.1 |
| `defaultSchema` | Schema name bound to every `json` document in the folder that does not name its own. Not checked for existence when the `_index` is saved: the schema it names may arrive in the same push. Ignored under `_schemas/` — a schema is not content |

**Ordering.** Siblings sort by `_index.order` ascending; a folder or document that states
no order sorts *after* every one that does, and ties break by name. `null` is "unarranged",
not "first" — sorting it as zero would put every folder nobody had thought about in front of
the ones somebody had. The rule lives in `delivery/views.ts byOrderThen` and is the same on
the delivery listing and in the dashboard tree.

**Title.** A folder's display name is its `_index` settings' `title`; failing that, the
`title` of the `_index` *document itself* (the metadata field every document carries);
failing that, the last segment of the path. The dashboard's `readFolderMeta` implements the
chain, and it is written down here because it is a contract between two places that read the
same document: the API surfaces `settings.title` on `DeliveryFolder` and the dashboard fills
the gap from the document it has already loaded.

Settings **inherit down the tree**: the effective value for a document is the nearest
ancestor `_index` that defines the field, with a per-document override winning over all of
them. An empty folder is a folder containing only an `_index`.

`defaultSchema` is the one field an `_index` does not inherit *for itself*. Every other
setting an `_index` reads applies to it too — it lives inside the folder it configures — but
a folder's settings document is the thing that carries the default, not a body the default
could describe, so its own effective schema is always `null` and it is never validated
against one. A schema document is excluded for the mirror-image reason: it *is* a schema.
Both exclusions live in `FoldersService.effectiveSettingsFor`, and the binding rule itself in
`documents/views.ts effectiveSchemaOf`, so every surface that reports a binding reports the
same one.

`_index` is reserved: a user-created document may not use that key segment.

**Reserved folders.** `_schemas/` (schema documents; see the components spec) behaves like
`_index` toward delivery: never served by `GET /content/*key` (404), never listed by
`GET /list` as an item or a folder, and always present on the management API. It is a
top-level folder only, and a schema lives one segment inside it (`_schemas/hero`); its own
`_index` is ordinary folder metadata.

### 4.9 Locale fallback resolution

A read for `(key, locale)` resolves as follows:

1. Load the published version of `(key, locale)`.
2. Load the published version of `(key, project.defaultLocale)`.
3. For `type: json` — deep-merge: the requested locale wins field by field; fields absent
   from it fall back to the default locale. Arrays are replaced wholesale, not merged.
4. For `type: md` and `type: text` — whole-document fallback: use the requested locale if
   it exists, otherwise the default locale.
5. If neither exists, 404.

**Validation follows the same resolution.** A document bound to a schema is measured
against the body a reader would receive, not against the row: the default locale's own
body, and any other locale's merged over it by step 3 above. A save merges over the
default locale's current draft (drafts move together in one push) and a publish over its
published body (that is what a reader will actually be served); `POST …/schemas/{name}/validate`
reports each locale the same way, in the mode it was asked for. Without this, a schema with a
single `required` field made translating impossible: starting a translation is an empty
body, and every field of it falls back. A failure at a field the requested locale does not
itself supply is worded `Inherited from <defaultLocale>: …`, since the fix is in the locale it
came from.

The response carries the resolution outcome:

```json
{
  "key": "landing/hero",
  "locale": "de-DE",
  "type": "json",
  "content": { "title": "...", "body": "...", "cta": "Get started" },
  "_meta": {
    "resolvedLocale": "de-DE",
    "fallbackLocale": "en-US",
    "fallbacks": ["cta"],
    "version": 7,
    "publishedAt": "2026-04-01T10:00:00Z"
  }
}
```

`_meta.fallbacks` is delivery's answer about *published* content: what a consuming
application reads, and what `quillet diff` reports for untranslated fields. The
dashboard's editor marks inherited fields on the *drafts* it is holding, so it computes
the same rule client-side over the two drafts rather than reading `_meta.fallbacks`
(§9.1); the e2e suite proves the two agree.

## 5. API surface

Two APIs with different auth, different caching, and different data visibility. They are
separate NestJS modules mounted on separate path prefixes.

### 5.1 Management API — `/api/v1`

Auth: dashboard session cookie (httpOnly, Redis-backed) **or** a CLI key exchanged for a
short-lived bearer token. Reads drafts and published content. Never cached.

```
POST   /auth/register                       (subject to the registration toggle, later slice)
POST   /auth/login
POST   /auth/logout
GET    /auth/me

GET    /locales

GET    /projects
POST   /projects
GET    /projects/:project
PATCH  /projects/:project
GET    /projects/:project/members
POST   /projects/:project/members
DELETE /projects/:project/members/:userId

GET    /projects/:project/environments
POST   /projects/:project/environments
GET    /projects/:project/environments/:env      → EnvironmentView + { documents, keys }
DELETE /projects/:project/environments/:env      → owner; { deleted: { documents, versions, keys } }

GET    /projects/:project/keys
POST   /projects/:project/keys              → returns the secret once
DELETE /projects/:project/keys/:keyId       → revoke

GET    /projects/:project/envs/:env/documents?prefix=&locale=&type=&limit=&cursor=
GET    /projects/:project/envs/:env/documents/*key?locale=
PUT    /projects/:project/envs/:env/documents/*key?locale=   → creates a new version
                                            Optional If-Match: W/"<contentHash>" — present and
                                              no longer the head, the save is refused with 409
                                              `conflict` and nothing is written; a header this
                                              API could not have issued is a 422 on `_form`.
                                              Absent is last-write-wins, which is what
                                              sync/bulk uses `baseHash` for instead.
DELETE /projects/:project/envs/:env/documents/*key?locale=
GET    /projects/:project/envs/:env/versions/*key?locale=&limit=&cursor=&bodies=
                                            → { items, nextCursor }, keyset on the version
                                              number descending, limit 1-100 (default 50);
                                              bodies omitted unless bodies=1
GET    /projects/:project/envs/:env/references/*key?locale=
                                            → { usedBy: [{ key, locale, path }] }, capped at 200

POST   /projects/:project/envs/:env/schemas/:name/validate?mode=current|published
                                            → report every document bound to the schema
GET    /projects/:project/envs/:env/types?draft=1
                                            → text/plain; charset=utf-8, a .d.ts of every schema

POST   /projects/:project/envs/:env/sync/diff          → CLI three-way diff
POST   /projects/:project/envs/:env/sync/bulk          → CLI batched push
POST   /projects/:project/envs/:env/publish            → publish a set
POST   /projects/:project/envs/:env/unpublish          → unpublish a set
```

Some of those moved from the shapes this design first wrote them in. Express 5
(path-to-regexp v8) reads a `:` in a path as the start of a parameter name, so
`documents:diff` cannot be registered at all; and a `/versions` or `/references`
*suffix* on a wildcard key collides with the legal keys `docs/versions` and
`docs/references`, so the segment leads instead.

`sync/diff` receives `{ scope: [{ prefix, locales? }], documents: [{ key, locale, hash,
lockHash?, lockVersion? }] }` and returns a per-document status computed against current
server state, restricted to the scope — it never reports on content the caller did not
claim, in either dimension. `sync/bulk` receives a batch of upserts and deletions
(optionally under the same `scope`, which it enforces) and applies them in one
transaction, returning per-document results. Each entry may carry `baseHash`; a stale base
refuses the whole batch with 409 `base_mismatch` listing the conflicts, so the three-way
diff's verdict is enforced at the moment of writing, not only at the moment of comparing.
Both exist so the CLI makes a bounded number of requests regardless of content size.

`types` generates one TypeScript module from every schema in the environment — an
interface per schema, a `Ref<T>` for the reference properties, and a `Schemas` map keyed by
schema name (components design §5). It reads the published versions, or the drafts with
`draft=1`, and its weak `ETag` is taken from the `(name, versionId)` pairs it read, so a CLI
or a build that already holds the file pays a 304 rather than a regeneration. `Cache-Control:
no-store`: it is a management-API answer that follows the drafts. A schema the generator will
not take is a 422 on that schema's name, never a 500.

`references/*key` answers what `refs` (§4.5) indexes: every live document in the
environment whose current version points at the key, once per place it does. It is what the
dashboard's "Used by" panel reads and what makes a 409 `in_use` actionable — a delete, and any
`sync/bulk` deletion, is refused while the list is non-empty, and a push is refused entire with
nothing applied, exactly as a stale base is. The segment leads for the same reason `versions/` does:
a suffix after a wildcard key would be ambiguous with the perfectly legal key `docs/references`.

Every write endpoint enforces the folder's inherited `syncSource` (§4.8): a CLI key is
rejected on a folder marked `dashboard`, and a dashboard session is rejected on a folder
marked `cli`. Rejections are per document and reported individually, so a partially
disallowed batch fails as a whole with a clear list rather than applying some of it.

### 5.2 Delivery API — `/d/v1/:project/:env`

Auth: a read-only delivery key, environment-scoped. **Published content only.** Cached.

```
GET /content/*key?locale=&at=&refs=
GET /list?prefix=&locale=&depth=&at=&tags=
```

`content` **inlines references**. After locale fallback, every `{ "$ref": "<key>" }` object
in the body is replaced by the resolved content of the document it names — the published
version live at the same `at`, resolved into the same locale under the same fallback rules,
so a German page falling back to English still gets the German component where one exists.
`refs=` says how many levels to follow: 0 to 5, 3 by default; `refs=0` leaves every
reference exactly as written. A target that is missing, unpublished, or reserved becomes
`null`. A cycle is cut by the depth limit and by nothing else.

`_meta.refs` lists what was reached, in the order a walk of the body meets it:
`{ path, key, resolvedLocale, version }` for a reference that resolved and
`{ path, key, missing: true }` for one that did not. Paths are dotted and relative to the
*root* document — a reference inside an inlined document is re-based onto the path that
reached it (`hero.cta`) — so every entry addresses the body the caller is holding. A
reference the depth limit stopped at is not reported: nothing was decided about it, and its
`{ $ref }` object is still in the body.

One answer inlines at most **200** references in total, across every level together — the
depth bounds how deep a resolution goes and says nothing about how wide it is. A read that
hits the budget leaves every reference past that point as written and out of `_meta.refs`
(the ones it did inline are still listed), and sets `_meta.refsTruncated: true` on the root
answer — the only `_meta` a caller is given, since an inlined document's is discarded with
the rest of its envelope. Within one request the same `(key, locale, depth)` is resolved
once and shared by every slot that points at it, so a component reused across a page costs
one read rather than one per slot.

`list` returns the folder tree with document metadata (key, type, title, order, tags,
`schema`, publishedAt) and folder metadata resolved from `_index` documents, sorted by
`order` then `key`. `schema` is the effective schema — the document's own, else the
folder's `defaultSchema` — and `null` for anything that is not a bound `json` document.
Folder settings are read from the **published** `_index`, like everything else on this
surface. The answer carries `folder` — the prefix's own published `_index` as
`{ title, description, order }`, or `null` — alongside `folders[]`, which describes what is
below the prefix and never the prefix itself. It does not return document bodies. This is what the documentation site's
navigation and the blog's index are built from.

**Why the split.** The delivery path has no route that can reach an unpublished version, a
draft, another environment, or a write operation — not by policy but by construction. This
is the answer to the ticket's `DISCOVERY: data leaks` item. It also means the entire
delivery surface can be cached and CDN-fronted without reasoning about auth variance.

## 6. Caching

Redis, on the delivery path only.

**Keys**

```
q:c:{projectId}:{envId}:{key}:{locale}:{refs}             resolved content response
q:l2:{projectId}:{envId}:{gen}:{prefix}:{depth}:{locale}  list response
q:gen:{envId}                                             integer generation counter
```

`{refs}` is the inline depth the read asked for: `refs=0` and `refs=3` are two different
bodies for one document, and sharing an entry would serve whichever was read first.

**Invalidation**

- Publishing or unpublishing `(key, locale)` deletes `q:c:{proj}:{env}:{key}:*` — **all**
  locales of that key, and every depth each was cached at, because every other locale may
  fall back to it and every depth holds the same body. Deleting the whole key's locale set
  is cheaper than working out which locales actually inherited a field, and is always
  correct.
- It then deletes the content entries of every document that **inlines** that key: an
  indexed `distinct('key')` on `(projectId, envId, refs)` for the live documents whose
  current version names it, and one more hop for the documents that name *those*. A page
  holds a copy of its components' bodies under a cache key that names the page and not the
  component, so without this a republished component would be invisible until the TTL. The
  entries are then **named** rather than scanned for — one per referrer per project locale
  per inline depth (0…5), deleted with chunked `UNLINK`s — because a `SCAN` walks a keyspace
  this cache shares with every live session. Two hops rather than the whole closure:
  following it would make one publish a walk over the environment on the hot path of the
  publish itself. Deeper chains fall back to the TTL. No generation bump — a listing carries
  no bodies, and the publish has already retired them anyway.
- **Known bound:** `refs[]` records the *current* version's references, not the published
  one. A draft that removes a reference removes it from `refs[]` while the page it was
  removed from is still published with the component inlined — so that page is no longer
  reachable from the component and stays cached until its TTL. Recording the published
  version's references in a field of their own is the fix, and is a follow-up.
- Any publish, unpublish, or delete `INCR`s `q:gen:{envId}`, which orphans every cached
  list for that environment in one operation instead of a `SCAN`. Orphans expire by TTL.
- So does **saving a folder's `_index`** (`folder.settings.changed`), even though nothing was
  published: a list item names the schema in force for each document, and that is read from the
  current `_index` rather than the published one. No content entry is affected — only the
  metadata a listing reports.
- All cache entries carry a TTL as a backstop against missed invalidation.

**Time-travel reads (`?at=`) bypass the cache entirely.** They are rare, they are
unbounded in key space, and caching them would multiply the invalidation surface by every
timestamp ever requested.

**HTTP caching.** Every delivery response carries an `ETag` — a hash of the resolved
payload, so it is stable across cache misses — and a `Cache-Control` header, letting a CDN
sit in front. `If-None-Match` returns 304 without touching Mongo.

Outbound webhooks so external consumers can purge their own caches are a later slice; the
invalidation hook they attach to is defined here.

## 7. CLI — `@quillet/cli`

```
quillet login                     store credentials in ~/.quillet/credentials
quillet init                      write quillet.config.ts, create content/
quillet pull   [--env] [--locale] [--force]
quillet push   [--env] [--dry-run]
quillet diff   [--env]
quillet publish [paths...] [--env]
```

### 7.1 Sync scope

A repository declares **which folders it manages**. Everything else in the project is
outside the CLI's view entirely — not pulled, not pushed, not diffed, and never reported
as a deletion.

```ts
// quillet.config.ts
export default defineConfig({
  project: 'quillet',
  env: 'main',
  contentDir: 'content',
  defaultLocale: 'en-US',
  sync: [
    { prefix: 'translations/' },
    { prefix: 'landing/', locales: ['en-US', 'de-DE'] },
  ],
})
```

Here `translations/` and `landing/` move with the repository and the deployment, while
`blog/` and everything else is authored in the dashboard. Running `quillet push` in this
repository can never create, modify, or delete a `blog/` document, because the CLI does not
know they exist.

Rules:

- Every CLI command operates strictly within the declared prefixes.
- A document present on the server but absent locally is a **deletion only if its key
  falls inside a synced prefix**. Outside, it is simply not this repository's concern.
- An optional `locales` narrows a prefix further, so a repository can manage only the
  locales it is responsible for.
- Files found under `contentDir` outside every declared prefix are ignored, with a warning
  on `push`, so a stray file is never silently uploaded.

The API mirrors the scope: `sync/diff` and `sync/bulk` take the same `[{ prefix, locales }]`
list and refuse an entry outside it.

**Server-side guard.** Config alone is client-side and one bad checkout could still do
damage, so a folder may additionally declare `syncSource` in its `_index` (§4.8). A folder
marked `syncSource: "dashboard"` rejects writes from a CLI key at the API, and one marked
`"cli"` rejects writes from a dashboard session. This is defence in depth: the config
decides what a given repository *manages*, the server decides what a channel is *allowed*
to write.

### 7.2 On-disk layout

Within the synced prefixes, `content/` mirrors the key tree. One file per document per
locale; the extension follows the document type.

```
quillet.config.ts
quillet.lock                       committed: key+locale → version & hash last synced
content/
  translations/_index.en.json
  translations/common.en.json      common.de.json      common.uk.json
  landing/_index.en.json
  landing/hero.en.json             hero.de.json
  landing/pricing/faq.en.json
```

`blog/` and `docs/` are absent from this tree by design — they exist in the database and
are edited in the dashboard.

Credentials never live in the config: they come from `QUILLET_APP_ID` /
`QUILLET_APP_SECRET` or `~/.quillet/credentials`.

### 7.3 Three-way diff

Scoped to the synced prefixes. `quillet.lock` records, for every document it manages, the
version number and content hash at the last successful sync. That third point of reference
is what distinguishes a local edit from a remote edit.

| local vs lock | remote vs lock | Result |
|---|---|---|
| same | same | unchanged |
| changed | same | local change → `push` |
| same | changed | remote change → `pull` |
| changed | changed | **conflict** — reported per document, requires `--force` to resolve in a chosen direction |
| missing locally | present | deleted locally → `push --allow-delete`, or `pull` restores — **only inside a synced prefix** |
| present | missing remotely | new locally → `push` creates |

`push` and `pull` both refuse to run with unresolved conflicts unless forced. `push` sends
each document's lock hash as `baseHash` (omitted under `--force`), so a change that lands
between `diff` and `push` is refused by the server rather than overwritten. `--dry-run`
prints the plan and exits.

## 8. SDK — `@quillet/sdk`

An isomorphic read client. `fetch`-based, no Node-only dependencies, so it runs in Node,
in browsers, in Next.js server components, and at build time for static generation — the
documentation site is its first consumer.

```ts
import { quillet } from '@quillet/sdk'

const q = quillet({
  baseUrl: 'https://cms.quillet.dev',
  project: 'quillet',
  env: 'main',
  token: process.env.QUILLET_DELIVERY_TOKEN,
  defaultLocale: 'en-US',
})

await q.get('docs/guides/getting-started', { locale: 'de-DE' })
await q.list('docs/', { depth: 2 })
await q.get('landing/hero', { at: '2026-03-15' })
```

- Typed responses; `q.get<HeroContent>('landing/hero')` for content shapes the caller
  knows. The types themselves are now generated by the API (`types`, §5.1); teaching the
  SDK and the CLI to fetch them is a later slice.
- ETag-aware in-memory cache with a configurable TTL, and a `revalidate` option so
  framework caches can drive it.
- Errors are typed: `QuilletNotFound`, `QuilletUnauthorized`, `QuilletNetworkError`.
- Wire types are generated from the committed `openapi.json`.

## 9. Dashboard

Minimal in *scope*, not in *quality*. The dashboard is the product's face: it must be
clean, modern, and genuinely pleasant to use, and every piece of text, every form control,
and every error must sit exactly where a user expects to find it. That is a requirement of
this slice, not a polish pass scheduled after it.

### 9.1 Screens

- **Login** — email and password.
- **Projects** — list, create, settings (name, locales chosen from the catalogue with the
  default picked among them; a locale in use is refused under the field).
- **Environments** — list, create, delete (owners; never `main`; the confirmation names the
  environment and counts what goes with it).
- **Environment switcher** — persisted in the URL (`?env=`).
- **Document tree** — folder tree derived from keys, with create, rename (key change), and
  delete; ordered by the rule in §4.8 — `_index.order` ascending, unordered after ordered,
  ties by name.
- **Editor** — CodeMirror. JSON with schema-free validation, pretty-print, and error
  markers; Markdown with live preview; plain text unvalidated.
- **Locale switcher** — switches the edited locale; fields inherited from the default locale
  are visually marked. The marking is computed **client-side**, over the two *drafts* the
  editor is holding: `_meta.fallbacks` is delivery's answer about published content for a
  reader, and the editor is looking at unpublished work in a locale that may have nothing
  published at all. The same merge rule (§4.9) produces both, which is why they agree
  wherever they are both defined.
- **Versions** — history list, view any version, publish, unpublish.
- **Keys** — create and revoke CLI and delivery keys; secret shown once.

### 9.2 Layout and text placement

One layout contract, applied everywhere, so nothing is placed by improvisation:

- **App shell** — fixed left sidebar (project, environment switcher, document tree), top
  bar (breadcrumb of the current key, locale switcher, save/publish actions), content area.
  Actions that affect the open document live in the top bar and nowhere else.
- **Forms** — label above the control; help text directly under the label; the control;
  the inline error directly under the control it belongs to. Never a floating label, never
  a help text that pushes the error somewhere else, never a field-level problem reported in
  a page-level banner.
- **Page-level banners** are reserved for things that are genuinely page-level: a failed
  save, a lost connection, a permission denial.
- **Destructive actions** (delete document, revoke key) require confirmation naming the
  exact thing being destroyed.
- **Every screen defines four states** — loading, empty, error, and populated. Empty states
  say what the thing is and offer the action that creates one. No screen is finished with
  only its populated state built.
- **Copy** is specific and free of jargon: "This document has no German translation yet"
  rather than "No data". Buttons name the action, not the outcome.

### 9.3 Field-scoped errors are an API contract

Placing an error next to the field that caused it requires the server to say which field
that was, so validation failures are structured rather than a message string:

```json
{
  "error": "validation_failed",
  "message": "Could not save the document.",
  "fields": { "key": "A document with this key already exists in this environment." }
}
```

The dashboard maps `fields` onto its inputs and renders `message` as a banner only when
there is no field to attach the problem to. This is why it appears in the design and not
only in the UI work: getting it wrong in the API makes correct error placement impossible
in the client.

### 9.4 Accessibility and responsiveness baseline

Keyboard reachable throughout, visible focus rings, labels tied to controls, errors
announced via `aria-live`, and colour never the sole carrier of meaning — which matters
directly for the locale-fallback marking, so inherited fields get an icon and text, not
just a tint. Usable from 1280px down to a narrow laptop; phone layouts are not a target.

### 9.5 Verification

Layout correctness is verified, not asserted:

- Component tests (Vitest + Testing Library) assert that an error message renders as the
  accessible description of the specific input that failed, which is the machine-checkable
  form of "the error is in the right place".
- Each screen is reviewed against §9.2 in all four states before it is considered done,
  with screenshots captured at wide and narrow widths.
- The four states are exercised deliberately in tests, not just the happy path.

## 10. Security

- Passwords hashed with argon2id. Sessions are opaque tokens in httpOnly, SameSite=Lax
  cookies, stored in Redis with absolute and idle expiry.
- API key secrets stored as hashes only, never retrievable after creation.
- Every management request authorises on `(user or key) → project → role or scopes`.
  Environment-scoped keys additionally check the environment on every route addressed to
  one; the binding governs what such a key may act on, not what it may see of its own
  project.
- The delivery API cannot express a write, a draft read, or a cross-environment read.
  Reference inlining does not widen it: a reference resolves to the *published* version of
  a document in the same environment, or to `null`, and it is bounded by the inline depth
  and by a per-answer budget (§5.2).
- A schema is content an author writes and ajv compiles to code, so it is bounded where it
  is saved — size, `pattern` length, `unicodeRegExp`, no remote `$ref` — and a schema that
  will not compile is a 422 on the schema, never a 500 on a document that names it. The
  rules are in the components design §2.1 and §7.
- Rate limiting on auth endpoints and on the delivery API per key.
- No content is public by default; a delivery key is always required.

## 11. Testing and local development

Test-driven throughout — a failing test precedes each behaviour.

| Layer | Approach |
|---|---|
| API unit | Jest, isolated services |
| API integration | Jest + supertest against `mongodb-memory-server` and a real Redis from `docker-compose` |
| Delivery contract | The published `openapi.json` is asserted against real responses, so SDK and CLI codegen cannot silently drift |
| SDK | Vitest with a mocked transport, plus a smoke test against a running API |
| CLI | Vitest for diff logic on a temporary filesystem, plus integration tests that push and pull against a running API |
| Dashboard | Vitest + Testing Library on editor and fallback-highlighting logic |

`docker-compose.yml` in `quillet-cms` provides Mongo and Redis. `turbo dev` runs the API
and dashboard together.

## 12. Deployment

Deployment is part of v1, not a later slice. Standing the system up must be easy: one
image, one chart, a handful of values.

### 12.1 One image

A multi-stage `Dockerfile` at the root of `quillet-cms` produces a **single image running a
single process**:

```
stage build-dashboard   vite build            → static assets
stage build-api         nest build            → dist
stage runtime           node:26-alpine, non-root
                        NestJS serves /api/v1, /d/v1, and the dashboard assets
```

The dashboard is static output served by the API, which is precisely why §3.1 chose Vite
over a second Node runtime: one container, one port, one thing to deploy, one thing to
scale. There is no separate frontend service to keep in sync.

**Serving rules.** The dashboard's `dist` root *is* the public URL root: `index.html` is
served at `/`, `assets/` beneath it, and nothing is rewritten. `Cache-Control` is keyed on
the path rather than on the file: anything under `assets/` is `public, max-age=31536000,
immutable`, because Vite names those files with a content hash and their URL changes
whenever their bytes do; everything else — `index.html` above all, which *names* those
hashed files — is `no-cache`, so a deploy reaches a returning browser at once rather than
when its cache decides to expire. `no-cache` still permits a 304.

The SPA fallback answers for routes and not for files, in two halves. A path under one of
the router's own top-level routes — `/`, `/login`, `/register`, `/p/…`, `/projects/…` — is
always `index.html`, whatever its final segment looks like: a document key may contain a dot
(§4.5), so `/p/acme/docs/landing/hero.md` is a deep link to a document and a reader reloading
it must get the application. Every other unknown path whose final segment carries a dot is a
file request and answers `404 { "error": "not_found", "message": "No such file." }` —
`/robots.txt` served as an HTML page with a 200 is a robots file a crawler reads as "allow
everything". Extensionless unknown paths still get `index.html`. The API's own prefixes
(`/api`, `/d`, `/healthz`, `/readyz`) are excluded before any of this applies, so a typo
under `/api/v1` is this API's own JSON 404 and never a page.

The image is configured entirely by environment variables — Mongo URI, Redis URL, session
secret, base URL, log level — with no build-time baking, so the same artifact promotes
from staging to production unchanged.

### 12.2 Helm chart

`charts/quillet` in `quillet-cms`, with sensible defaults so a minimal `values.yaml`
works:

| Template | Purpose |
|---|---|
| `deployment.yaml` | The app; liveness on `/healthz`, readiness on `/readyz`, configurable resources |
| `service.yaml` | ClusterIP |
| `ingress.yaml` | Optional, with TLS via cert-manager annotations |
| `hpa.yaml` | Optional horizontal autoscaling on CPU |
| `configmap.yaml` | Non-secret configuration |
| `secret.yaml` | Optional; existing-secret reference supported for external secret management |
| `job-migrate.yaml` | Pre-upgrade hook that ensures indexes before new pods take traffic |

MongoDB and Redis are **external by default** — a managed database and a managed cache,
pointed at by URI — because that is how it will run on DOKS. Optional Bitnami subcharts
are available for a self-contained evaluation install.

```yaml
# minimal values.yaml
image: { repository: registry.example.com/quillet, tag: "1.0.0" }
ingress: { enabled: true, host: cms.quillet.dev }
config:
  baseUrl: https://cms.quillet.dev
existingSecret: quillet-secrets   # MONGO_URI, REDIS_URL, SESSION_SECRET
```

`trustProxy` defaults to 1 and the migrate hook to `activeDeadlineSeconds: 120`;
`.Values.existingSecret` must hold `MONGO_URI`, `REDIS_URL`, `SESSION_SECRET`.

### 12.3 Operational requirements on the app

The chart is only easy if the application cooperates, so v1 must provide:

- `/healthz` (process alive) and `/readyz` (Mongo and Redis reachable) as distinct probes.
- Graceful shutdown on `SIGTERM`, draining in-flight requests.
- Structured JSON logs to stdout, with a request id on every line.
- Index creation as an idempotent migration step, never implicit on first write: index
  creation via `npm run migrate` (idempotent `syncIndexes`), run before new pods take
  traffic.
- Startup that fails loudly and immediately on missing or invalid configuration.
- Statelessness: sessions live in Redis, so any pod can serve any request and replicas
  scale freely.

### 12.4 CI

Woodpecker, matching your existing setup: lint, test, build the image, push to DOCR, and
publish `@quillet/sdk` and `@quillet/cli` from their own repositories on tag.

## 13. Follow-up slices

Each becomes its own ticket with its own spec and plan. Ordered by dependency.

| # | Slice | Depends on | Notes |
|---|---|---|---|
| 2 | Components & schemas | v1 | **Server half implemented.** Schema definitions, JSON validation against them, page↔component linking, type generation. Designed in `2026-09-11-quillet-components-design.md`; built to `plans/2026-09-11-quillet-components-api.md`, with `plans/2026-09-11-quillet-components-dashboard.md` still to run. `quillet types` waits on the CLI |
| 3 | File storage | v1 | **Server half implemented.** Disk and S3 (DigitalOcean Spaces) backends, image scale and optimisation, references from documents — done: see `2026-09-12-quillet-file-storage-design.md`; built to `plans/2026-09-12-quillet-file-storage-api.md`. The dashboard's Media page, the `x-quillet` asset keys and delivery's inlining of `$asset` follow in `plans/2026-09-12-quillet-file-storage-dashboard.md` |
| 4 | Search | v1, 2 | Internal (dashboard document search) then external (public content search); honours the inherited `searchable` setting; per-project toggle |
| 5 | Webhooks | v1 | Outbound on publish, signed, with retries; consumer-side cache invalidation — **Server half implemented.** Designed in `2026-09-12-quillet-webhooks-design.md`; built to `plans/2026-09-12-quillet-webhooks-api.md`, with the dashboard plan still to run |
| 6 | Environment promotion | v1 | Copy and promote between environments, document cloning, diff, dry-run, subset selection; the deploy-time sync story |
| 7 | GitHub OAuth & registration toggle | v1 | Developer signup path; disable registration from settings |
| 8 | MCP server | v1, 2 | Scoped MCP keys created in the dashboard; content read and write tools; explicit scope model |
| 9 | Interpolation toolkit | v1 | Variable rendering in content text; requires a templating syntax design pass of its own; ships in `@quillet/sdk` |
| 10 | Python library | 9 | Read client plus interpolation, parity with the Node SDK |
| 11 | `quillet-www` | v1, 2, 4 | Next.js landing and documentation site, built on Quillet |

Two decisions the v1 follow-ups took are recorded here rather than implemented, because
each is a slice of its own and neither blocks v1:

- **A linear-time regular-expression engine, or a deadline on the one we have.** The
  meta-validation gate refuses a `pattern` longer than 256 characters, one that will not
  build under `unicodeRegExp`, and one whose shape can backtrack exponentially (a repetition
  over something that can match the same text twice, and any backreference). That is a
  heuristic: Node cannot time a regular expression out, so a pattern that defeats the
  heuristic blocks the shared event loop. Closing it properly means a linear-time engine
  (RE2) or running user patterns behind a worker with a deadline, and both are "before this
  is a public multi-tenant service" rather than before v1. Recorded on Quillet 16.

- **Empty-object content written before `minimize: false`.** `DocumentVersion` sets
  `minimize: false` so an empty JSON body — which is how a translation starts — is stored as
  `{}` rather than dropped, leaving a version whose `contentHash` says `{}` and whose content
  says nothing at all. No migration was shipped for versions written before that setting,
  because no environment predates it. One that did would need a single pass:
  `db.document_versions.updateMany({ content: { $exists: false } }, { $set: { content: {} } })`
  — restricted to versions whose `contentHash` is the hash of `{}`, so a genuinely missing
  body is not invented.

Deferred items needing their own design conversation before they can be planned: the
templating syntax for slice 9, the MCP scope model for slice 8, and the conflict semantics
for slice 6.

Also open, and deliberately not decided here: the SVG logo and visual identity.

## 14. Success criteria for v1

1. A user registers, creates a project with locales, and creates an environment.
2. `quillet init` and `quillet push` upload a `content/` tree containing JSON, Markdown,
   and text documents across several folders and locales.
3. `quillet diff` correctly classifies local changes, remote changes, and conflicts.
4. A project holds both repository-managed folders (`translations/`, `landing/`) and
   dashboard-only folders (`blog/`) at once. `quillet push` from a repository that syncs
   only the former never modifies or deletes the latter, and a folder marked
   `syncSource: "dashboard"` rejects a CLI write at the API.
5. Content created in the dashboard behaves identically to content pushed by the CLI —
   same collection, same versioning, same delivery path — and no part of the system reads
   from a filesystem at runtime.
6. Publishing a document makes it readable through the delivery API, and the cached
   response is invalidated on the next publish.
7. Reading a partially translated document returns the requested locale with default-locale
   fallback applied, and reports which fields fell back.
8. `?at=` returns the version that was live at that timestamp.
9. An external Next.js application reads content and builds a navigation tree using
   `@quillet/sdk`, at build time and at request time.
10. The dashboard can browse the folder tree, edit all three document types, switch locale
    with fallback fields marked, and publish.
11. Every dashboard screen renders correctly in all four states (loading, empty, error,
    populated), validation errors appear attached to the field that caused them, and the
    layout holds from 1280px down to a narrow laptop.
12. `helm install quillet ./charts/quillet` with a minimal `values.yaml` and an external
    Mongo and Redis produces a working instance: probes pass, the dashboard loads, the
    delivery API serves content.

Slice 2 (§13) adds four more to the same list. They are one walkthrough, and the README's
"Schemas and references" section is it:

13. A `json` document bound to a schema — by its own `schema` or by the folder's
    `defaultSchema` — is refused on save while its body does not fit, with one message per
    failing field under the dotted path that caused it (`content.title`), and a publish
    applies the same check against the schema's *published* version.
14. A page that references a component is delivered with the component's published body
    inlined, and `_meta.refs` names what was reached. Republishing the component changes
    the page's body and its `ETag` on the next read, without the page itself being written
    or published.
15. Deleting a component that something live still references is refused, with the
    referrers listed — through `DELETE` and through a `sync/bulk` deletion alike, and the
    same list is readable in advance from `references/*key`.
16. `GET …/types` returns a `.d.ts` naming every schema in the environment, with the
    reference properties typed `Ref<T>`, and it compiles under `tsc --noEmit`.
