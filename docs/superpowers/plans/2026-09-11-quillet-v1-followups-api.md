# Quillet v1 API Follow-ups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the API-side v1 follow-ups — Quillet 13 (shared grammar, dead exports, false comments), 14 (bounds, ordering, contract gaps), 15 (observability and lifecycle), 16 (test hardening) and 22 (validate a translation against its resolved content) — in `quillet-cms`, producing the two contract additions (`ProjectView.role`, `If-Match` on `PUT /documents/{key}`) that the dashboard plan then consumes.

**Architecture:** Thirteen tasks over the existing NestJS modules, each proven by the existing Jest harness (`withTestApp` + supertest against the shared in-memory replica set and the docker Redis). Five of them change the wire contract and therefore regenerate `openapi.json`: bounds and validation (Task 2), ordering and status (Task 3), the two contract additions (Task 4), the resolved-content validation (Task 5) and the bounded-scan descriptions (Task 10). The rest are internal — one source per duplicated definition, one guarded teardown, one access-log line, one allow-list for the SPA fallback — plus a test-hardening pass that turns the suite's known-vacuous assertions into ones that can fail. The spec is amended in the task that changes what it describes, and once more in the closing docs task for the paragraphs Quillet 14 recorded but no code touches.

**Tech Stack:** NestJS 12 (ESM), Mongoose 9, ioredis 6, zod 4.6, ajv 8, Jest 30 with `--experimental-vm-modules`, supertest, TypeScript 6.0.3; Node 26 via `source ~/.nvm/nvm.sh && nvm use 26`; Mongo (single-node replica set) and Redis on host 6381 from `docker compose up -d`.

**Spec:** `docs/superpowers/specs/2026-09-09-quillet-cms-design.md` (v1 — §4.5, §4.8, §4.9, §5.1, §5.2, §9.1, §12.1, §12.3) and `docs/superpowers/specs/2026-09-11-quillet-components-design.md` (components — §3.1 validation, §3.2 engine, §4 references). Decisions: `/private/tmp/claude-501/-Users-iegorkozakov-projects-Quillet/e0966b47-7319-41a0-88cc-358a3b5cf085/scratchpad/followups-decisions.md` (rulings 1–17). Tickets: Notion Quillet 13, 14, 15, 16, 22. Prior plans for house style: `docs/superpowers/plans/2026-09-10-quillet-v1-sync-contract.md` and `2026-09-11-quillet-components-api.md`.

## Global Constraints

- **Repo:** `~/projects/Quillet/quillet-cms`, branch `feat/v1-followups-api` from `main` @ `8d045f6`. No remote — never push.
- **Node 26**, every command after `source ~/.nvm/nvm.sh && nvm use 26`; `docker compose up -d` first (Mongo replica set on 27017, Redis on **6381**).
- **TypeScript 6.0.3** across the workspace (root `devDependencies` and the `openapi-typescript` override both pin it). Do not raise it here.
- **Latest library versions, verified.** Before adding *any* dependency run `npm view <name> version` and use what it prints. This plan adds none; if a task turns out to need one, verify first and say so in the commit body.
- **Tests:** `npm test -w apps/api` (Jest; **681 tests green at base**). Every task leaves the suite green and adds to that number — never removes a case to make one pass. Helpers live in `apps/api/test/helpers/factory.ts` (`registerAndLogin`, `createProject`, `createKey`, `basicAuth`, `seedDocument`, `docs`, `sync`, `delivery`) and `apps/api/test/setup.ts` (`withTestApp`); read both before writing a test.
- **Lint and format:** `npm run lint` at the root (eslint per package **and** `prettier --check`). Prettier is `{ "semi": false, "singleQuote": true, "printWidth": 100, "trailingComma": "all" }`.
- **OpenAPI:** `test/openapi.spec.ts` compares the generated document to the committed `openapi.json` **byte for byte**. After any route, body, query, response or description change: `npm run openapi` (root) then `npm run api:types` (root, regenerates `apps/dashboard/src/api/schema.d.ts`), and commit both files with the change.
- **OpenAPI descriptions are part of the behaviour.** A task that changes what a route does amends that route's `description` in the same commit. A behaviour the document does not describe is a behaviour clients cannot rely on.
- **Error envelopes:** one machine code per envelope shape, `{ error: <snake_code>, message, ... }`. 422 is always `validation_failed` with `fields` keyed by dotted request path (`documents.3.key`). Existing 409 codes: `conflict`, `in_use`, `base_mismatch`. This plan adds no new code beyond reusing `conflict` for `If-Match`.
- **Commit messages:** conventional prefix, imperative subject, and a body that says *why*. **No AI/Claude attribution, no `Co-Authored-By`, no session trailers — ever.**
- **The spec is binding; keep it true.** Every task amends the spec paragraphs it changes, in the same commit as the code. The paragraphs are named per task.
- **Nothing here breaks the dashboard.** The two contract additions are additive (`ProjectView` gains a field; `If-Match` is optional and absent means today's behaviour). The dashboard is updated by Plan B, after this merges.

---

## File Structure

```
apps/api/src/common/slug.ts                       NEW — SLUG_PATTERN, SLUG_PATTERN_SOURCE, BAD_SLUG (one grammar)
apps/api/src/delivery/delivery.path.ts            NEW — DELIVERY_BASE / DELIVERY_PREFIX (one prefix)
apps/api/tsconfig.migrate.json                    NEW — the migrate-only compile the image ships
apps/api/src/documents/key.util.ts                exports INDEX_KEY beside ABOVE_EVERY_KEY
apps/api/src/documents/inputs.ts                  NO_SUCH_DOCUMENT moves here; TAG_PATTERN derives from SLUG_PATTERN
apps/api/src/documents/context.ts                 documentFilter(ctx, key, locale)
apps/api/src/documents/documents.controller.ts    versions pagination; If-Match on PUT; descriptions
apps/api/src/documents/documents-query.service.ts history() → keyset page; documentFilter
apps/api/src/documents/documents.service.ts       If-Match check; `revived` on WriteOutcome; documentFilter
apps/api/src/documents/publishing.service.ts      dangling currentVersionId → 500 `internal`
apps/api/src/documents/views.ts / views.schema.ts VersionPage view
apps/api/src/documents/merge.ts                   (unchanged — read by the new resolved-content check)
apps/api/src/delivery/delivery-query.service.ts   `folder` block for the prefix's own _index; shared INDEX_KEY
apps/api/src/delivery/views.ts / views.schema.ts  DeliveryFolderMeta + DeliveryListing.folder
apps/api/src/delivery/delivery-cache.service.ts   listing key version bump; honest `remember` docblock
apps/api/src/projects/projects.controller.ts      settings cap; ProjectView.role
apps/api/src/projects/projects.service.ts         listFor returns memberships
apps/api/src/projects/views.ts / views.schema.ts  ProjectView.role
apps/api/src/sync/inputs.ts                       hash/lockHash grammar; duplicate key@locale
apps/api/src/sync/sync.service.ts                 batched assertBases; announce after the retry loop; revived → updated
apps/api/src/schemas/schemas.service.ts           resolvedBody helper used by the save/publish/validate checks
apps/api/src/schemas/schema-validation.service.ts resolved-content validation per locale; real counts
apps/api/src/common/errors/field-error.ts         `_form` for root-level zod issues
apps/api/src/common/errors/field-error.filter.ts  headersSent guard; report only unexpected 5xx
apps/api/src/common/logging/request-id.middleware.ts  x-request-id grammar
apps/api/src/common/logging/access-log.middleware.ts  NEW — one info line per completed request
apps/api/src/common/logging/logger.ts             total describe(); honest comment
apps/api/src/auth/guards/rate-limit.guard.ts      per-surface 429 wording
apps/api/src/auth/auth.controller.ts              logout drops only the session cookie
apps/api/src/app/lifecycle.ts                     one guarded teardown, raced dependency close, exit codes
apps/api/src/health/health.controller.ts          readiness ping race, own Redis client
apps/api/src/db/redis.module.ts                   READINESS_REDIS beside REDIS
apps/api/src/dashboard/dashboard.module.ts        static fallback allow-list
apps/api/src/openapi/parameters.ts                patterns derived from SLUG_PATTERN
apps/api/src/openapi/api-route.decorator.ts       extraResponses carry headers; ResponseSchema narrowed
apps/api/src/openapi/zod-to-openapi.ts            dead ZodType branch removed
apps/api/src/schemas/types.generator.ts           MAX_BLAMED: a bound on the failed-compile retry
apps/api/src/schemas/schemas.controller.ts        the bounded-scan descriptions
apps/api/src/documents/schemas/document.schema.ts DOCUMENT_TYPES; dropped index; covering (projectId, envId, schemaName)
apps/api/test/route-inventory.spec.ts             NEW — every management handler carries a guard
apps/api/tsconfig.test.json                       NEW — type-checks test/ and scripts/ under npm run lint
apps/api/tsconfig.migrate.json                    (above) the migrate-only compile
packages/eslint-config/eslint.config.mjs          NEW — the shared config lints itself
Dockerfile, apps/api/package.json, scripts/image-smoke.sh   migrate-only script compile in the image
docker-compose.yml, packages/eslint-config/package.json, jest.config.js, .env.example
openapi.json, apps/dashboard/src/api/schema.d.ts  regenerated in Tasks 2, 3, 4, 5, 10
docs/superpowers/specs/2026-09-09-quillet-cms-design.md   §4.5, §4.8, §4.9, §5.1, §5.2, §9.1, §12.1
docs/superpowers/specs/2026-09-11-quillet-components-design.md  §3.1, §3.2
README.md                                          "what changed for clients"
```

---

### Task 1: Quillet 13 — one source per definition, no dead exports, honest comments

Nothing here changes behaviour. Five sub-themes, five commits, one task: they are the same shape of edit and a reviewer gates them together.

**Files:**
- Create: `apps/api/src/common/slug.ts`, `apps/api/src/delivery/delivery.path.ts`, `apps/api/tsconfig.migrate.json`
- Modify: `apps/api/src/projects/projects.controller.ts:24-48`, `apps/api/src/environments/environments.controller.ts:14-28`, `apps/api/src/documents/inputs.ts:24-39,94`, `apps/api/src/openapi/parameters.ts:10-48`, `apps/api/src/documents/key.util.ts:40`, `apps/api/src/delivery/delivery-query.service.ts:24-35,53-67`, `apps/api/src/documents/documents-query.service.ts:8-9,52-56,80-89,138-147`, `apps/api/src/documents/context.ts`, `apps/api/src/documents/documents.service.ts:94,253-263,794-805`, `apps/api/src/app.setup.ts:18,69`, `apps/api/src/delivery/delivery.controller.ts:69,217`, `apps/api/src/documents/schemas/document.schema.ts:28`, `apps/api/src/documents/schemas/document-version.schema.ts:21`, `apps/api/src/projects/roles.ts:25-28`, `apps/api/src/keys/scopes.ts:3-11,16-19`, `apps/api/src/documents/folder-settings.ts:52`, `apps/api/src/openapi/zod-to-openapi.ts:28-45`, `apps/api/src/openapi/api-route.decorator.ts:80-81,114-120,132-136`, `apps/api/src/common/logging/logger.ts:90-116`, `apps/api/src/delivery/delivery-cache.service.ts:276-292`, `apps/api/src/schemas/meta-validation.ts:55-57`, `apps/api/src/auth/actor.ts:1,22`, `apps/api/src/documents/resolved.ts`, `apps/api/test/shared-mongo.ts:12`, `apps/api/jest.config.js:15-19`, `.env.example:1-3`, `Dockerfile:24`, `apps/api/package.json` (`migrate` script), `scripts/image-smoke.sh:45`
- Test: `apps/api/test/key.util.spec.ts`, `apps/api/test/logger.spec.ts`, `apps/api/test/migrate.spec.ts`

**Interfaces:**
- Produces: `SLUG_PATTERN`, `SLUG_PATTERN_SOURCE`, `BAD_SLUG` from `src/common/slug.ts`; `INDEX_KEY` from `src/documents/key.util.ts`; `documentFilter(ctx, key, locale)` from `src/documents/context.ts`; `NO_SUCH_DOCUMENT` from `src/documents/inputs.ts` (moved off `documents.service.ts`); `DELIVERY_BASE` / `DELIVERY_PREFIX` from `src/delivery/delivery.path.ts`; `DocumentType` from `src/documents/folder-settings.ts`; `Actor.scopes: Scope[]`; `ResponseSchema = SchemaObject & Partial<ReferenceObject>` (no longer a `ZodType`).
- Consumes: nothing from other tasks. Tasks 2–10 import `documentFilter`, `INDEX_KEY`, `SLUG_PATTERN` and `NO_SUCH_DOCUMENT` from these homes.

- [x] **Step 1: One grammar, written once**

Create `apps/api/src/common/slug.ts`:

```ts
/**
 * Lowercase letters, digits and hyphens, starting with a letter or a digit.
 *
 * One grammar with four users — a project slug, an environment key, a tag and
 * a schema name — because all four become a path segment somewhere: in a
 * delivery URL, in a cache key, in the CLI's working copy. Written five times
 * (twice as a string in the OpenAPI parameters) it drifted into five rules
 * nobody could compare; here the regular expression is the rule and the
 * document is derived from it.
 */
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/

/**
 * The same grammar as OpenAPI writes it.
 *
 * `RegExp.source` drops the slashes and keeps the anchors, which is exactly
 * what a JSON Schema `pattern` wants — so the document cannot say something the
 * API does not enforce.
 */
export const SLUG_PATTERN_SOURCE = SLUG_PATTERN.source

/** What a value the grammar rejects is told, wherever it is rejected. */
export const BAD_SLUG =
  'Use lowercase letters, numbers and hyphens, starting with a letter or number.'
```

In `apps/api/src/projects/projects.controller.ts` delete the local `SLUG_PATTERN` (lines 24–27), import `{ BAD_SLUG, SLUG_PATTERN } from '../common/slug'`, and use `BAD_SLUG` as the `.regex()` message (line 41–44).

In `apps/api/src/environments/environments.controller.ts` delete `KEY_PATTERN` (lines 14–16) and its comment, import the same two, and use them at lines 25–28.

In `apps/api/src/documents/inputs.ts` replace the `TAG_PATTERN` and `BAD_TAG` declarations (lines 24–39) with:

```ts
/**
 * A tag is a URL-safe label, not a sentence — the project slug's grammar, for
 * the project slug's reason. Re-exported rather than re-declared so the
 * management API's `tags` and the delivery API's `?tags=` filter cannot drift.
 */
export const TAG_PATTERN = SLUG_PATTERN

/** The longest a single tag may be. */
export const MAX_TAG_LENGTH = 64

/** The message a tag the grammar rejects carries, wherever it is rejected. */
export const BAD_TAG = BAD_SLUG
```

(import `{ BAD_SLUG, SLUG_PATTERN } from '../common/slug'` at the top.)

In `apps/api/src/openapi/parameters.ts` import `{ SLUG_PATTERN_SOURCE } from '../common/slug'` and replace the three literal `'^[a-z0-9][a-z0-9-]*$'` strings (lines 15, 21, 47) with `SLUG_PATTERN_SOURCE`.

- [x] **Step 2: One `ABOVE_EVERY_KEY`, one `INDEX_KEY`, one document filter, one delivery prefix**

In `apps/api/src/documents/key.util.ts`, after `ABOVE_EVERY_KEY` (line 40) add:

```ts
/**
 * A folder's settings document, at any depth. `parseKey` allows `_index` only
 * as a final segment, so this matches exactly the folder metadata rows.
 *
 * Here rather than beside either query for the reason `ABOVE_EVERY_KEY` is: it
 * is a fact about the grammar above, and the two copies that existed disagreed
 * about nothing only because nobody had touched either of them yet.
 */
export const INDEX_KEY = new RegExp(`(^|/)${INDEX_SEGMENT}$`)
```

In `apps/api/src/delivery/delivery-query.service.ts` delete the local `ABOVE_EVERY_KEY` (lines 24–29) and `INDEX_KEY` (lines 31–35) and import both: `import { ABOVE_EVERY_KEY, INDEX_KEY, INDEX_SEGMENT } from '../documents/key.util'`.

In `apps/api/src/documents/documents-query.service.ts` delete the local `INDEX_KEY` (lines 52–56) and add it to the existing `key.util` import on line 8.

In `apps/api/src/documents/context.ts`, after `contextOf`, add:

```ts
/**
 * The filter that names one live document: this project, this environment,
 * this key, this locale, not deleted.
 *
 * Four copies of the same five fields is four chances to forget
 * `deletedAt: null` and read a document somebody deleted. `publishing.service`
 * keeps its own: a historical read (`?at=`) deliberately loads a deleted row so
 * it can compare the two instants, which is a different filter wearing the same
 * first four fields.
 */
export function documentFilter(ctx: ContentContext, key: string, locale: string) {
  return {
    projectId: ctx.project._id,
    envId: ctx.environment._id,
    key,
    locale,
    deletedAt: null,
  }
}
```

Use it at `documents-query.service.ts:81-87` (`get`), `documents.service.ts:254-260` (`removeInSession`) and `documents.service.ts:795-801` (`headOf`) — each becomes `.findOne(documentFilter(ctx, parsed.key, wanted))` with the rest of the chain untouched. `history` (line 138–144) deliberately has no `deletedAt`, so it keeps its literal with a one-line comment saying why:

```ts
    // No `deletedAt` filter, deliberately: a deleted document still has a
    // history, and the versions are what a restore would be made of.
```

Create `apps/api/src/delivery/delivery.path.ts`:

```ts
/**
 * Where the delivery API lives, written once.
 *
 * `@Controller` takes it without a leading slash and `app.use` takes it with
 * one, which is exactly how the two copies came to exist. The CORS policy in
 * `app.setup.ts` is scoped by this prefix, so the two disagreeing would mean
 * either a public surface with no CORS or a management API with it.
 */
export const DELIVERY_BASE = 'd/v1'

/** The same, as middleware mounts it. */
export const DELIVERY_PREFIX = `/${DELIVERY_BASE}`
```

In `delivery.controller.ts` line 69: `@Controller(`${DELIVERY_BASE}/:project/:env`)` with the import. In `app.setup.ts` delete the local `DELIVERY_PREFIX` (lines 8–18, keeping the paragraph as the comment above the `app.use` on line 69) and import it from `./delivery/delivery.path`.

Rename the controller-local `DeliveryContext` (`delivery.controller.ts:217`, and its two uses on 220) to `DeliveryReadContext`, so the only `DeliveryContext` in the codebase is the guard's:

```ts
/**
 * The context both handlers work in.
 *
 * Named apart from `DeliveryKeyGuard`'s `DeliveryContext`, which is the
 * authenticated *key*'s project, environment and keyId. This is what the
 * resolver wants: ids as strings, because they also go into a cache key, and an
 * `ObjectId` interpolated into one would be a second spelling of the same entry.
 */
type DeliveryReadContext = ResolveContext & { projectId: string; envId: string }
```

In `apps/api/src/documents/schemas/document.schema.ts:28` replace the hardcoded list:

```ts
  @Prop({ required: true, enum: [...DOCUMENT_TYPES] })
  type!: string
```

with `import { DOCUMENT_TYPES } from '../folder-settings'` at the top (spread because `DOCUMENT_TYPES` is `readonly` and Mongoose's `enum` option is not).

Move `NO_SUCH_DOCUMENT` from `documents.service.ts:94` to `documents/inputs.ts` (beside `COULD_NOT_SAVE`), keeping the comment, and fix the two importers (`documents.service.ts` and `documents-query.service.ts:9`, whose import from `documents.service` was the backwards one).

In `apps/api/src/documents/schemas/document-version.schema.ts:21` drop `index: true` from `documentId`:

```ts
  // No index of its own: `{ documentId: 1, number: -1 }` below is a prefix
  // match for every query that filters on `documentId` alone, and a second
  // single-field index is one more thing every append has to write.
  @Prop({ type: Types.ObjectId, required: true })
  documentId!: Types.ObjectId
```

(`npm run migrate` runs `syncIndexes()` per model, so an existing deployment drops it on the next migration — note that in the commit body.)

- [x] **Step 3: Delete the dead exports**

Delete `isRole` from `apps/api/src/projects/roles.ts:25-28` and `isScope` from `apps/api/src/keys/scopes.ts:16-19` (nothing imports either; `grep -rn "isRole\|isScope" apps/api/src apps/api/test` must come back empty afterwards).

Delete `folderSettingsSchema` from `apps/api/src/documents/folder-settings.ts:52` — `parseFolderSettings` reads `strictSettings.shape` field by field and is the only consumer.

In `apps/api/src/openapi/zod-to-openapi.ts` narrow the response type and delete the unreachable branch: every route declares its answer with `view('…')` or `viewArray('…')`, which are plain schema objects, so the `z.toJSONSchema` half has never run.

```ts
/**
 * What a route declares as its answer: a schema object already written — a
 * `$ref` to a named component, or an array of them.
 *
 * Never a zod schema. The response shapes live in each module's
 * `views.schema.ts` and reach the document through `RESPONSE_VIEWS`, converted
 * together so a nested shape becomes a `$ref` rather than a second copy; a
 * route converting one inline would produce exactly the anonymous twin
 * `components.ts` exists to prevent.
 */
export type ResponseSchema = SchemaObject & Partial<ReferenceObject>
```

Delete the `responseSchema` function (lines 42–45) and drop `ZodType` from the import if nothing else in the file uses it (`requestSchema` and `namedComponents` still do — keep it). In `api-route.decorator.ts` drop `responseSchema` from the import on lines 18–23 and use the value directly: line 118 becomes `...(response ? { schema: response } : {})`, and `body(doc)` (lines 132–136) becomes

```ts
function body(doc: RouteDoc) {
  if (!doc.response) return {}
  return doc.contentType ? { content: { [doc.contentType]: { schema: doc.response } } } : { schema: doc.response }
}
```

- [x] **Step 4: Make the comments true, and the logger total**

`apps/api/src/common/logging/logger.ts` — the docblock on `describe` claims totality the code does not have, and `inspect` can itself throw (a `Proxy` whose traps throw). Replace lines 90–116:

```ts
/**
 * Renders whatever was handed to the logger as a line's worth of fields.
 *
 * Total, and it has to be: a logger that throws turns a diagnostic into a
 * second, worse failure — and through the exception filter, into a 500 for
 * whoever was already having a bad request. `JSON.stringify` throws on a cycle
 * and answers `undefined` for `undefined`, functions and symbols; `inspect`
 * handles all four and renders a cycle as `[Circular *1]`, but it is not itself
 * total — a `Proxy` whose traps throw defeats it — so the last resort below
 * says only what `typeof` can say.
 */
function describe(message: unknown): Described {
  if (message instanceof Error) {
    return { message: message.message || message.name, name: message.name, stack: message.stack }
  }
  if (typeof message === 'string') return { message }
  try {
    return { message: JSON.stringify(message) ?? inspect(message) }
  } catch {
    try {
      return { message: inspect(message, { breakLength: Infinity }) }
    } catch {
      return { message: `[unloggable ${typeof message}]` }
    }
  }
}
```

`apps/api/src/keys/scopes.ts:3-11` — the claim that `SCOPE_MIN_ROLE` is the one place roles and scopes are reconciled is half of it. Replace the last sentence of the docblock:

```ts
 * Roles stay the model for people and scopes for machines, and the two are
 * reconciled in two places that answer opposite questions: `SCOPE_MIN_ROLE`
 * below says which role satisfies a scope, for a person on a `@RequireScope`
 * route; `ProjectRoleGuard.authoriseKey` says which scope satisfies a role, for
 * a key on a `@RequireRole` one. Neither is the inverse of the other, which is
 * why both exist.
```

`apps/api/src/delivery/delivery-cache.service.ts:285-292` — the generation check narrows the race, it does not close it. Replace that paragraph:

```ts
   * The generation is read on either side of `produce`, and a value is only
   * stored if it has not moved. That closes the wide window: a read that
   * misses, reads Mongo, and is overtaken by a publish would otherwise have its
   * invalidation arrive *before* its write and then store content it had
   * already read — stale, addressable, and there for the whole TTL. What is
   * left is one round trip wide: a publish landing between the second
   * `generation()` and the `set()` is not seen, and that entry survives until
   * the next invalidation or the TTL. Closing it would take a Lua script
   * comparing and setting in one command, which is a cost on every miss for a
   * window a publish has to hit within a millisecond.
```

`apps/api/src/delivery/delivery-query.service.ts:64-66` — the class doc says "three queries" and lists two; it is two, plus one more only when something on the page inherits its schema. Replace:

```ts
 * Two queries whatever the folder holds: the candidate rows (both locales, and
 * the `_index` rows of the same subtree) and their published versions in one
 * `$in`. A third — the folder tree — is read only when something on the page
 * inherits its schema from a folder, which `effectiveSchemas` decides.
```

`apps/api/src/schemas/meta-validation.ts:55-57` — `readSchema` does not exist; the strip lives in `SchemasService.compile`. Replace:

```ts
 * `SchemasService` strips it on the way into ajv as well (`withoutIds`), and so
 * does the type generator, because a schema stored before this rule existed
 * still has to compile; this is where the author finds out.
```

`.env.example:1-3` — nothing loads `.env`:

```
# Quillet API — copy to `.env` and edit. Every variable below is read by
# `apps/api/src/config/config.schema.ts`, which validates the process
# environment on boot and refuses to start while any of it is wrong. Nothing
# loads this file for you: export it first (`set -a && . ./.env && set +a`).
```

`apps/api/jest.config.js:15-19` — lead with the reason that still binds:

```js
  // Four is a laptop's worth of parallel mongo clients and jest processes; CI,
  // with more cores to spend, can raise it with `--maxWorkers`. The ceiling is
  // 15: `test/setup.ts` gives each worker a Redis database of its own and Redis
  // ships with 16 (0-15), with worker ids 1-based.
  maxWorkers: 4,
```

`apps/api/test/shared-mongo.ts:12` — the `eslint-disable` is unused (the shared config does not enable `no-var` for this file) and is itself the standing warning. Delete the comment line, leaving:

```ts
declare global {
  var __quilletMongo: MongoMemoryReplSet | undefined
}
```

- [x] **Step 5: The two loose types**

`apps/api/src/auth/actor.ts:1,22` — `ApiKey.scopes` is already `Scope[]`, so the actor's `string[]` is a widening nothing asked for:

```ts
import type { KeyKind, Scope } from '../keys/scopes'
…
      scopes: Scope[]
```

(`api-key.guard.ts:75` assigns `key.scopes`, which is `Scope[]`; `project-role.guard.ts`'s `actor.scopes.includes(scope)` still type-checks.)

`apps/api/src/documents/folder-settings.ts` — export the union the types already imply, beside `DOCUMENT_TYPES`:

```ts
export type DocumentType = (typeof DOCUMENT_TYPES)[number]
```

and use it in `resolved.ts` for `ResolvedDocument.type` (replacing `type: string`), importing `DocumentType` from `./folder-settings`. `delivery/views.schema.ts` already declares `z.enum(DOCUMENT_TYPES)` for the wire shape, so the two now agree by construction.

- [x] **Step 6: Ship only the migrate script in the image**

`npm run openapi` compiles through `tsconfig.scripts.json`, so that config keeps all three scripts. What must not happen is the *runtime image* carrying `docs-app.js` and `generate-openapi.js` — a documentation builder that boots `AppModule` has no business in a production layer.

Create `apps/api/tsconfig.migrate.json`:

```json
{
  "extends": "./tsconfig.scripts.json",
  "compilerOptions": {
    "tsBuildInfoFile": "dist/.scripts/.tsbuildinfo.migrate"
  },
  "include": ["src/**/*.ts", "scripts/migrate.ts"]
}
```

`apps/api/package.json` — point `migrate` at it (`openapi` keeps `tsconfig.scripts.json`, which is what builds `docs-app.ts`):

```json
    "migrate": "tsc -p tsconfig.migrate.json && node dist/.scripts/scripts/migrate.js",
```

`Dockerfile:24` — the build stage compiles the migrate config instead:

```
 && npx --workspace apps/api tsc -p tsconfig.migrate.json
```

and add a line above the `RUN` explaining it:

```
# `tsconfig.migrate.json` rather than `tsconfig.scripts.json`: the runtime layer
# copies `apps/api/dist` whole, and the other two scripts — the OpenAPI
# generator and the Swagger app it boots — are developer tools with no place in
# a production image.
```

`scripts/image-smoke.sh` — after line 45, prove it:

```bash
# …and nothing else from `.scripts` is: the developer tools stay out of the image.
docker exec "$NAME" sh -c '! test -e apps/api/dist/.scripts/scripts/generate-openapi.js' \
  || { echo "generate-openapi shipped in the image"; exit 1; }
```

- [x] **Step 7: Tests for the three things that can actually regress**

In `apps/api/test/key.util.spec.ts`, add to the existing top-level `describe`:

```ts
  describe('INDEX_KEY', () => {
    it('matches a folder settings key at any depth and nothing else', () => {
      for (const key of ['_index', 'docs/_index', 'docs/guides/_index', '_schemas/_index']) {
        expect(INDEX_KEY.test(key)).toBe(true)
      }
      for (const key of ['index', 'docs/_indexes', 'docs/_index/child', 'my_index']) {
        expect(INDEX_KEY.test(key)).toBe(false)
      }
    })
  })
```

(import `INDEX_KEY` alongside whatever that file already imports from `../src/documents/key.util`.)

In `apps/api/test/logger.spec.ts`, add:

```ts
  it('logs something rather than throwing for a value util.inspect cannot render', () => {
    const lines: string[] = []
    const logger = new JsonLogger({ level: 'debug', stream: { write: (line) => lines.push(line) } })
    const hostile = new Proxy(
      {},
      {
        get() {
          throw new Error('no')
        },
        ownKeys() {
          throw new Error('no')
        },
        getOwnPropertyDescriptor() {
          throw new Error('no')
        },
      },
    )

    expect(() => logger.log(hostile)).not.toThrow()
    expect(JSON.parse(lines[0]).message).toBe('[unloggable object]')
  })
```

In `apps/api/test/migrate.spec.ts`, add a block that reads the config the image compiles:

```ts
describe('the compile the image ships', () => {
  /**
   * The runtime layer copies `apps/api/dist` whole, so whatever this config
   * emits is in the production image. The OpenAPI generator boots `AppModule`
   * to build a Swagger document; it is a developer tool, and a tool that boots
   * the application is the last thing a production layer should carry.
   */
  it('compiles the migrate script and neither developer tool', () => {
    const config = JSON.parse(
      readFileSync(join(apiDirectory(), 'tsconfig.migrate.json'), 'utf8'),
    ) as { include: string[] }
    const scripts = config.include.filter((entry) => entry.startsWith('scripts/'))
    expect(scripts).toEqual(['scripts/migrate.ts'])
  })
})
```

(`readFileSync`/`join` from node, `apiDirectory` from `../src/openapi/workspace` — the same helper `dashboard.config.ts` uses.)

- [x] **Step 8: Run everything**

Run: `source ~/.nvm/nvm.sh && nvm use 26 && docker compose up -d && npm test -w apps/api && npm run lint && npm run openapi`
Expected: 681 + 3 tests green; `npm run lint` clean; `git diff --stat openapi.json` empty — **nothing in this task may move the document** (the `pattern` strings are now derived but byte-identical, and no description changed). If `openapi.json` moves, the derivation is wrong: compare `SLUG_PATTERN_SOURCE` against the three literals it replaced.

- [x] **Step 9: Commit, one per sub-theme**

```bash
git add apps/api/src/common/slug.ts apps/api/src/projects/projects.controller.ts apps/api/src/environments/environments.controller.ts apps/api/src/documents/inputs.ts apps/api/src/openapi/parameters.ts
git commit -m "refactor(api): write the slug grammar once and derive the document from it

The same regular expression was written five times, twice as a string in the
OpenAPI parameters, so the document could describe a rule the API did not
enforce and nobody would notice. One export, and the pattern strings come from
its source."

git add apps/api/src/documents apps/api/src/delivery apps/api/src/app.setup.ts
git commit -m "refactor(api): one home for the key range, the index pattern and the live-document filter

Four copies of {projectId, envId, key, locale, deletedAt: null} is four chances
to drop the deletedAt and read a deleted document; two copies of the _index
pattern and the key ceiling are facts about the key grammar living away from it.
The delivery prefix now has one spelling the controller and the CORS scope both
build from."

git add apps/api/src/projects/roles.ts apps/api/src/keys/scopes.ts apps/api/src/documents/folder-settings.ts apps/api/src/openapi
git commit -m "refactor(api): delete the exports and the branch nothing reaches

isRole, isScope and folderSettingsSchema have no callers, and responseSchema's
zod branch cannot run: every route declares its answer as a \$ref through
view(). Dead code in a contract layer reads as a supported way to do something."

git add apps/api/src/common/logging/logger.ts apps/api/src/keys/scopes.ts apps/api/src/delivery/delivery-cache.service.ts apps/api/src/delivery/delivery-query.service.ts apps/api/src/schemas/meta-validation.ts apps/api/test/shared-mongo.ts apps/api/jest.config.js .env.example apps/api/test/logger.spec.ts apps/api/test/key.util.spec.ts
git commit -m "docs(api): make the comments say what the code does

Six comments described a system slightly better than the one we have: a total
describe() that was not total, one reconciliation point that is two, a race
that is narrowed rather than closed, three queries that are two, an env file
nothing loads. The logger is now as total as its docblock claims."

git add apps/api/src/auth/actor.ts apps/api/src/documents/folder-settings.ts apps/api/src/documents/resolved.ts
git commit -m "refactor(api): give the actor's scopes and a resolved type their real types

Both were widened to string for no reason: the stored key already carries
Scope[], and a resolved document's type is one of three. A string is a type
that cannot be switched on exhaustively."

git add Dockerfile apps/api/tsconfig.migrate.json apps/api/package.json scripts/image-smoke.sh apps/api/test/migrate.spec.ts
git commit -m "build: keep the developer scripts out of the runtime image

The runtime layer copies apps/api/dist whole, and dist/.scripts held the
OpenAPI generator and the Swagger app it boots AppModule to build. The image
now compiles only the migrate script; npm run openapi keeps the full config."
```

---

### Task 2: Quillet 14 — bounds on what a caller may send and ask for

Six unbounded inputs, one task: each is a body or a query the API accepts at any size. Rulings 3, 8, 9, 10 and the two Quillet 19 review items.

**Files:**
- Modify: `apps/api/src/documents/documents.controller.ts:31-47,229-252`, `apps/api/src/documents/documents-query.service.ts:123-154`, `apps/api/src/documents/inputs.ts` (version cursor), `apps/api/src/documents/views.ts:173-197`, `apps/api/src/documents/views.schema.ts:52-64`, `apps/api/src/openapi/components.ts:52-82`, `apps/api/src/projects/projects.controller.ts:56-77`, `apps/api/src/common/logging/request-id.middleware.ts:15-30`, `apps/api/src/sync/inputs.ts:53-61,96-128`, `apps/api/src/sync/sync.service.ts:390-420,516-548`, `apps/api/src/documents/documents.service.ts:777-813`
- Test: `apps/api/test/documents.e2e-spec.ts`, `apps/api/test/projects.e2e-spec.ts`, `apps/api/test/logging.e2e-spec.ts`, `apps/api/test/sync.e2e-spec.ts`, `apps/api/test/views.e2e-spec.ts`
- Regenerate: `openapi.json`, `apps/dashboard/src/api/schema.d.ts`
- Spec: `docs/superpowers/specs/2026-09-09-quillet-cms-design.md` §5.1 (versions route), §4.2 (`settings`)

**Interfaces:**
- Produces: `VersionPage = { items: DocumentVersionView[]; nextCursor: string | null }` from `documents-query.service.ts`; `DocumentVersionView.content?: unknown` (optional now); `encodeVersionCursor(number)` / `decodeVersionCursor(raw, message)` from `documents/inputs.ts`; `MAX_SETTINGS_BYTES` from `projects.controller.ts`; `DUPLICATE_ENTRY` from `sync/inputs.ts`; `DocumentsService.headsOf(session, ctx, targets)` replacing `headOf`; the response view name `VersionPage`.
- Consumes: `documentFilter` (Task 1).
- **Breaking for clients:** `GET /versions/{key}` answers an object, not an array, and omits bodies unless `?bodies=1`. Plan B updates the dashboard; `schema.d.ts` is regenerated here so the dashboard's type-check fails loudly rather than silently.

- [x] **Step 1: Write the failing tests**

`apps/api/test/documents.e2e-spec.ts` — beside the block that already exercises `GET .../versions/*key`, add:

```ts
  describe('a paginated history', () => {
    let slug: string
    let cookie: string[]

    beforeAll(async () => {
      const owner = await registerAndLogin(app)
      cookie = owner.cookie
      const project = await createProject(app, cookie)
      slug = project.slug
      for (const n of [1, 2, 3, 4]) {
        await request(app.getHttpServer())
          .put(`/api/v1/projects/${slug}/envs/main/documents/landing/history`)
          .set('Cookie', cookie)
          .send({ type: 'json', content: { n } })
          .expect(200)
      }
    })

    const page = (query: string) =>
      request(app.getHttpServer())
        .get(`/api/v1/projects/${slug}/envs/main/versions/landing/history${query}`)
        .set('Cookie', cookie)

    it('answers newest first, without bodies, and says where to resume', async () => {
      const first = await page('?limit=2').expect(200)
      expect(first.body.items.map((v: { number: number }) => v.number)).toEqual([4, 3])
      expect(first.body.items[0]).not.toHaveProperty('content')
      expect(first.body.nextCursor).toEqual(expect.any(String))

      const next = encodeURIComponent(first.body.nextCursor)
      const second = await page(`?limit=2&cursor=${next}`).expect(200)
      expect(second.body.items.map((v: { number: number }) => v.number)).toEqual([2, 1])
      expect(second.body.nextCursor).toBeNull()
    })

    it('carries the bodies only when asked', async () => {
      const res = await page('?limit=1&bodies=1').expect(200)
      expect(res.body.items[0].content).toEqual({ n: 4 })
    })

    it('refuses a limit outside 1..100 and a cursor it did not hand out', async () => {
      const big = await page('?limit=101').expect(422)
      expect(big.body.fields).toEqual({ limit: 'Ask for between 1 and 100 versions.' })
      const bad = await page('?cursor=not-a-cursor').expect(422)
      expect(bad.body.fields.cursor).toEqual(expect.any(String))
    })
  })
```

`apps/api/test/projects.e2e-spec.ts` — beside the other `PATCH` cases (match that block's `slug`/`cookie` names):

```ts
  it('refuses settings past 64 KB rather than storing them', async () => {
    const res = await request(app.getHttpServer())
      .patch(`/api/v1/projects/${slug}`)
      .set('Cookie', cookie)
      .send({ settings: { blob: 'x'.repeat(70_000) } })
      .expect(422)
    expect(res.body.fields).toEqual({ settings: 'Use at most 65536 bytes of settings.' })
  })

  it('still accepts settings under the cap', async () => {
    await request(app.getHttpServer())
      .patch(`/api/v1/projects/${slug}`)
      .set('Cookie', cookie)
      .send({ settings: { blob: 'x'.repeat(1000) } })
      .expect(200)
  })
```

`apps/api/test/logging.e2e-spec.ts` — beside the existing `x-request-id` adoption test (`UUID` is already declared at the top of that file):

```ts
  it('mints its own id rather than echoing one too long or oddly shaped', async () => {
    const tooLong = await request(app.getHttpServer())
      .get('/probe/log')
      .set('x-request-id', 'a'.repeat(129))
      .expect(200)
    expect(tooLong.headers['x-request-id']).toMatch(UUID)

    const hostile = await request(app.getHttpServer())
      .get('/probe/log')
      .set('x-request-id', 'abc <script>')
      .expect(200)
    expect(hostile.headers['x-request-id']).toMatch(UUID)
  })

  it('still adopts one that fits the grammar', async () => {
    const res = await request(app.getHttpServer())
      .get('/probe/log')
      .set('x-request-id', 'trace-01.abc_DEF')
      .expect(200)
    expect(res.headers['x-request-id']).toBe('trace-01.abc_DEF')
  })
```

`apps/api/test/sync.e2e-spec.ts` — a new `describe` beside the existing diff and bulk blocks, reusing that file's `slug` and `cookie` fixtures:

```ts
  describe('what a push and a compare refuse outright', () => {
    it('refuses a diff hash that is not one of ours, naming the entry', async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/envs/main/sync/diff`)
        .set('Cookie', cookie)
        .send({
          scope: [{ prefix: '' }],
          documents: [
            { key: 'landing/a', hash: 'a'.repeat(64) },
            { key: 'landing/b', hash: 'not-a-hash' },
            { key: 'landing/c', hash: 'c'.repeat(64), lockHash: 'ABCDEF' },
          ],
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'documents.1.hash': 'Send the 64-character hash from the lock file.',
        'documents.2.lockHash': 'Send the 64-character hash from the lock file.',
      })
    })

    it('refuses a push that names one key and locale twice', async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/envs/main/sync/bulk`)
        .set('Cookie', cookie)
        .send({
          documents: [
            { key: 'landing/dup', locale: 'en', type: 'json', content: { v: 1 } },
            { key: 'landing/dup', locale: 'en', type: 'json', content: { v: 2 } },
          ],
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'documents.1.key': 'This document is already in this push; send it once.',
      })
    })

    it('reads every base in one round trip, and still refuses both stale ones', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/envs/main/sync/bulk`)
        .set('Cookie', cookie)
        .send({
          documents: [
            { key: 'bases/one', type: 'json', content: { v: 1 } },
            { key: 'bases/two', type: 'json', content: { v: 1 } },
          ],
        })
        .expect(200)

      const res = await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/envs/main/sync/bulk`)
        .set('Cookie', cookie)
        .send({
          documents: [
            { key: 'bases/one', type: 'json', content: { v: 2 }, baseHash: 'f'.repeat(64) },
            { key: 'bases/two', type: 'json', content: { v: 2 }, baseHash: 'e'.repeat(64) },
          ],
        })
        .expect(409)
      expect(res.body.error).toBe('base_mismatch')
      expect(res.body.conflicts.map((c: { key: string }) => c.key).sort()).toEqual([
        'bases/one',
        'bases/two',
      ])
    })
  })
```

`apps/api/test/views.e2e-spec.ts` — the versions assertion becomes `expectMatches(versionPageSchema, body)` (it is `z.array(documentVersionViewSchema)` today), importing `versionPageSchema` from `../src/documents/views.schema`.

- [x] **Step 2: Run to verify failure**

Run: `source ~/.nvm/nvm.sh && nvm use 26 && docker compose up -d && npm test -w apps/api -- documents.e2e projects.e2e logging.e2e sync.e2e views.e2e`
Expected: the history tests fail (an array comes back, with bodies, and `?limit=` is ignored); the settings test gets 200; the request-id tests echo the hostile header; the diff test gets 200 with results; the duplicate push gets 200. The base test already passes — it is what holds the batching honest.

- [x] **Step 3: Paginate the history**

`apps/api/src/documents/inputs.ts` — beside `encodeCursor`/`decodeCursor`:

```ts
/**
 * Where a page of a history left off: the version number it stopped at.
 *
 * Its own pair rather than `encodeCursor`'s, which carries a key and a locale:
 * a history is one document's, already narrowed by both, and keyset on
 * `number` descending is the whole of its ordering. Base64url because it
 * travels in a query string, and opaque because a client that parsed it would
 * be depending on an ordering we may yet change.
 */
export function encodeVersionCursor(number: number): string {
  return Buffer.from(String(number)).toString('base64url')
}

/** The inverse, refusing anything this API did not hand out. */
export function decodeVersionCursor(raw: string | undefined, message: string): number | null {
  if (raw === undefined || raw === '') return null
  const decoded = Number(Buffer.from(raw, 'base64url').toString('utf8'))
  if (Number.isInteger(decoded) && decoded > 0) return decoded
  throw new FieldValidationException(
    { cursor: 'Use the cursor from the previous page, or leave it out to start again.' },
    message,
  )
}
```

`apps/api/src/documents/views.ts` — `content` becomes optional, and `toVersionView` is told whether to carry it:

```ts
/** One entry of a document's history. Immutable, so there is nothing to hide. */
export type DocumentVersionView = {
  number: number
  contentHash: string
  message: string | null
  createdBy: string
  createdAt: Date
  publishedAt: Date | null
  unpublishedAt: Date | null
  /**
   * Present only when the request asked for bodies. A history of two hundred
   * versions of a long page is two hundred bodies to draw a list of dates, and
   * a list of dates is what a version panel opens with.
   */
  content?: unknown
}

/** As above: field by field, so no internal id can reach a response. */
export function toVersionView(version: DocumentVersion, withBody: boolean): DocumentVersionView {
  return {
    number: version.number,
    contentHash: version.contentHash,
    message: version.message,
    createdBy: version.createdBy,
    createdAt: version.createdAt,
    publishedAt: version.publishedAt,
    unpublishedAt: version.unpublishedAt,
    ...(withBody ? { content: version.content } : {}),
  }
}
```

`apps/api/src/documents/views.schema.ts` — `content: content.optional()` on `documentVersionViewSchema`, and a page view beside it:

```ts
/** `VersionPage`: one page of a document's history, and where to resume. */
export const versionPageSchema = z
  .strictObject({
    items: z.array(documentVersionViewSchema),
    /** Opaque, and `null` when this page was the last one. */
    nextCursor: z.string().nullable(),
  })
  .meta({ description: 'A page of a document history, newest first.' })
```

`apps/api/src/openapi/components.ts` — add `VersionPage: versionPageSchema,` to `RESPONSE_VIEWS` (it sorts after `ValidateResult`) and to the import from `../documents/views.schema`.

`apps/api/src/documents/documents-query.service.ts` — the query and page types beside `ListQuery`/`DocumentPage`:

```ts
/** What `GET /versions/{key}` was asked for, already bounded by the controller. */
export type HistoryQuery = {
  locale?: string
  /** 1 to `MAX_VERSIONS`. */
  limit: number
  cursor?: string
  /** Whether each entry carries its body. */
  bodies: boolean
}

/** One page of a history, and where the next one starts. */
export type VersionPage = {
  items: DocumentVersionView[]
  /** `null` when this page was the last one. */
  nextCursor: string | null
}
```

and `history` (replacing lines 123–154):

```ts
  /**
   * A page of the document's history, newest first.
   *
   * Paginated and bodiless by default, because it was neither: a document
   * edited daily for a year answered with a year of bodies, in one response, to
   * draw a list of dates. Keyset on `number` descending rather than `skip` —
   * versions are append-only, so a write between two pages would shift a
   * counted offset by one and hide an entry.
   *
   * A deleted document still has a history: deleting is a statement about what
   * the key serves now, not a claim that the content never existed, and the
   * versions are what a restore would be made of.
   */
  async history(ctx: ContentContext, key: string, query: HistoryQuery): Promise<VersionPage> {
    const parsed = parseRequestKey(key, COULD_NOT_READ)
    const wanted = resolveLocale(ctx.project, query.locale, COULD_NOT_READ)
    const after = decodeVersionCursor(query.cursor, COULD_NOT_READ)

    const document = await this.documents
      // No `deletedAt` filter, deliberately: see the paragraph above.
      .findOne({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        key: parsed.key,
        locale: wanted,
      })
      .select({ _id: 1 })
      .exec()
    if (!document) throw new NotFoundException(NO_SUCH_DOCUMENT)

    const filter: QueryFilter<DocumentVersionDocument> = { documentId: document._id }
    // Strictly below: the cursor names the last entry of the previous page, and
    // resuming at it would repeat it.
    if (after !== null) filter.number = { $lt: after }

    // One more than asked for, purely to learn whether there is a next page.
    const found = this.versions.find(filter).sort({ number: -1 }).limit(query.limit + 1)
    if (!query.bodies) found.select({ content: 0 })
    const rows = await found.exec()

    const page = rows.slice(0, query.limit)
    const last = page[page.length - 1]
    return {
      items: page.map((version) => toVersionView(version, query.bodies)),
      nextCursor: rows.length > query.limit && last ? encodeVersionCursor(last.number) : null,
    }
  }
```

(add `decodeVersionCursor`, `encodeVersionCursor` to the `./inputs` import; `QueryFilter` is already imported from mongoose.)

`apps/api/src/documents/documents.controller.ts` — beside `MAX_LIMIT`/`DEFAULT_LIMIT`:

```ts
/**
 * How many versions one page may carry.
 *
 * Smaller than a document listing's 500 because every entry may carry a body:
 * `bodies=1` over a hundred versions of a long page is already a large
 * response, and the panel that reads this shows a dozen at a time.
 */
const MAX_VERSIONS = 100
const DEFAULT_VERSIONS = 50

const versionsQuerySchema = z.object({
  locale: z
    .string()
    .optional()
    .meta({ description: 'One of the project’s locales. Defaults to the project’s default.' }),
  limit: z
    .string()
    .optional()
    .transform((value) => (value === undefined || value === '' ? DEFAULT_VERSIONS : Number(value)))
    .refine(
      (value) => Number.isInteger(value) && value >= 1 && value <= MAX_VERSIONS,
      `Ask for between 1 and ${MAX_VERSIONS} versions.`,
    )
    .meta({
      description: `How many versions to return: 1 to ${MAX_VERSIONS}. Defaults to ${DEFAULT_VERSIONS}.`,
    }),
  cursor: z
    .string()
    .optional()
    .meta({ description: 'The `nextCursor` of the previous page. Opaque.' }),
  bodies: z
    .enum(['0', '1'])
    .optional()
    .meta({ description: '`1` includes each version’s body. Omitted by default.' }),
})
```

and the handler, replacing lines 229–252:

```ts
  @Get('versions/*key')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'documents.versions',
    summary: 'Read a document’s history',
    description:
      'Under `versions/` rather than `documents/{key}/versions`, because a suffix ' +
      'would be ambiguous with the perfectly legal key `docs/versions`. Newest first, ' +
      'paged with `cursor` — opaque, and keyed on the version number — and without ' +
      'bodies unless `bodies=1`: a document edited daily for a year would otherwise ' +
      'answer a year of bodies to draw a list of dates. A deleted document still has ' +
      'a history; the versions are what a restore would be made of.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env', 'key'],
    query: versionsQuerySchema,
    status: 200,
    response: view('VersionPage'),
    responseDescription: 'One page of the document’s history, in this locale.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async versions(
    @Req() req: Request,
    @Param('key') key: unknown,
    @Query() query: unknown,
  ): Promise<VersionPage> {
    const parsed = versionsQuerySchema.safeParse(query)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), 'Could not read the document.')
    }
    return this.queries.history(contextOf(req), joinKey(key), {
      ...parsed.data,
      bodies: parsed.data.bodies === '1',
    })
  }
```

(import `VersionPage` from `./documents-query.service`; drop `DocumentVersionView` and `viewArray` from the file's imports — no other route here uses either.)

- [x] **Step 4: Cap the project settings**

`apps/api/src/projects/projects.controller.ts` — replace the `settings` schema (lines 58–60):

```ts
/**
 * How large a project's `settings` may be, serialised.
 *
 * Settings are opaque to the API — a place for a client to keep its own
 * configuration — which is exactly why they need a ceiling: every read of the
 * project carries them, `ProjectRoleGuard` loads the project on every
 * project-scoped request, and an unbounded opaque field is a document store
 * with no schema and no limit behind an endpoint any owner can reach. 64 KB is
 * far more configuration than a dashboard has.
 */
export const MAX_SETTINGS_BYTES = 64 * 1024

// `z.record(key, value)` is the zod 4 spelling; settings are opaque to the API,
// so only the shape and the size of the container are checked.
const settings = z
  .record(z.string(), z.unknown())
  .refine(
    (value) => Buffer.byteLength(JSON.stringify(value), 'utf8') <= MAX_SETTINGS_BYTES,
    `Use at most ${MAX_SETTINGS_BYTES} bytes of settings.`,
  )
```

Both `createProjectSchema` and `updateProjectSchema` already use it. Append to both route descriptions: `'`settings` is opaque to the API and capped at 64 KB serialised.'`

- [x] **Step 5: Bound the adopted request id**

`apps/api/src/common/logging/request-id.middleware.ts` — replace lines 15–30:

```ts
/**
 * What an incoming `x-request-id` has to look like to be adopted.
 *
 * The header is echoed back and written into every log line of the request, so
 * an unbounded one is an unbounded string in the log pipeline and in a response
 * header — and the character class is what keeps a newline out of a JSON log
 * line and a control character out of a header. 128 is longer than any trace id
 * in use.
 */
const REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/

/**
 * Adopts the caller's `x-request-id` when there is one and it fits the grammar
 * above, so a trace survives the proxy hop, and mints one otherwise. Always
 * echoed back: the dashboard quotes it in bug reports, which is the only way to
 * find the matching log lines.
 */
@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    const header = req.headers['x-request-id']
    const incoming = (Array.isArray(header) ? header[0] : header)?.trim()
    const requestId = incoming && REQUEST_ID.test(incoming) ? incoming : randomUUID()
    res.setHeader('x-request-id', requestId)
    // `run` wraps the rest of the chain, so the store is live for the handler,
    // its services, and any exception filter that later reports the failure.
    requestContext.run({ requestId }, next)
  }
}
```

- [x] **Step 6: Constrain the compare hashes and refuse a repeated entry**

`apps/api/src/sync/inputs.ts` — hoist the hash grammar above `localEntrySchema` (it is inline in `baseHashSchema` today, lines 117–121):

```ts
/**
 * A content hash as this API mints them: sha256 over the canonical JSON, in
 * lowercase hex. One pattern for the three fields that carry one — a compare's
 * `hash` and `lockHash`, and a push's `baseHash` — because all three are
 * compared against the same stored value, and a string that could never equal
 * one is a broken client rather than a document that differs.
 */
const HASH_PATTERN = /^[0-9a-f]{64}$/

/** What an entry whose hash is not one of ours is told. */
const BAD_HASH = 'Send the 64-character hash from the lock file.'

const hashSchema = z.string(BAD_HASH).regex(HASH_PATTERN, BAD_HASH)

const localEntrySchema = z.object({
  // Every key here is checked against the key grammar in the service, which is
  // also where a key arriving from any other route is checked.
  key: z.string('Name the document.'),
  locale: z.string().optional(),
  hash: hashSchema,
  lockHash: hashSchema.optional(),
  lockVersion: z.number('Enter a whole number.').int('Enter a whole number.').optional(),
})
```

`baseHashSchema` becomes `hashSchema.nullable().optional()`, keeping its existing docblock; delete the now-duplicated `BAD_BASE` constant.

Add beside `OUTSIDE_PREFIXES`:

```ts
/** What the second entry naming a document already in the push is told. */
export const DUPLICATE_ENTRY = 'This document is already in this push; send it once.'
```

`apps/api/src/sync/sync.service.ts` `prepareBatch` — refuse a repeat within each half:

```ts
    const writeSeen = new Set<string>()
    input.documents.forEach((document, index) => {
      const at = `documents.${index}`
      const prepared = collectFields(fields, at, () => prepareWrite(ctx, document))
      if (!prepared) return
      if (this.outsideScope(fields, at, scope, prepared)) return
      // Two entries for one document are two answers to one question, and which
      // of them wins is not something a client should have to know. Deletions
      // are counted separately: a key written and then deleted in one push is a
      // sequence, and the deletion wins by construction because every deletion
      // is applied after every write.
      const identity = identityOf(prepared.parsed.key, prepared.locale)
      if (writeSeen.has(identity)) {
        fields[`${at}.key`] = DUPLICATE_ENTRY
        return
      }
      writeSeen.add(identity)
      writes.push({ ...prepared, base: document.baseHash, index })
    })
```

and the same three lines in the deletions loop against a `deletionSeen` set, filing under `${at}.key`.

Append to the `sync.bulk` description (`sync.controller.ts:86-97`): `'A document named twice in the same half of a call is refused with 422 on the second entry: two entries for one document are two answers to one question.'`

- [x] **Step 7: Read every base in one round trip**

`apps/api/src/documents/documents.service.ts` — replace `headOf` (lines 777–813) with the batched form. Its only caller is `assertBases`, which asks about every entry of a push at once: five hundred entries were a thousand round trips inside the transaction holding its locks.

```ts
  /**
   * The current version of each live document named, as a client would have
   * recorded it: the number and hash `sync/diff` reports as
   * `remoteVersion`/`remoteHash`, keyed `key@locale`.
   *
   * Absent from the map covers the three ways of holding nothing a caller could
   * have based a write on: no such document, a deleted one, and one with no
   * version yet.
   *
   * Two queries for the whole batch rather than two per entry — the rows in one
   * `$or`, their current versions in one `$in`. The caller checks bases inside
   * the transaction that is about to write, so this runs holding that
   * transaction's locks; five hundred entries at two round trips each is the
   * difference between a push and an outage.
   */
  async headsOf(
    session: ClientSession,
    ctx: ContentContext,
    targets: { key: string; locale: string }[],
  ): Promise<Map<string, { version: number; hash: string }>> {
    const heads = new Map<string, { version: number; hash: string }>()
    if (targets.length === 0) return heads

    const rows = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        deletedAt: null,
        $or: targets.map((target) => ({ key: target.key, locale: target.locale })),
      })
      .select({ key: 1, locale: 1, currentVersionId: 1 })
      .session(session)
      .lean<{ key: string; locale: string; currentVersionId?: Types.ObjectId | null }[]>()
      .exec()

    const ids = rows
      .map((row) => row.currentVersionId)
      .filter((id): id is Types.ObjectId => id !== null && id !== undefined)
    const versions = ids.length
      ? await this.versions
          .find({ _id: { $in: ids } })
          .select({ number: 1, contentHash: 1 })
          .session(session)
          .lean<{ _id: Types.ObjectId; number: number; contentHash: string }[]>()
          .exec()
      : []
    const byId = new Map(versions.map((version) => [String(version._id), version]))

    for (const row of rows) {
      const version = row.currentVersionId ? byId.get(String(row.currentVersionId)) : undefined
      if (version) {
        heads.set(`${row.key}@${row.locale}`, {
          version: version.number,
          hash: version.contentHash,
        })
      }
    }
    return heads
  }
```

(`Types` is imported from mongoose in that file already if `assertTargets` uses it; add it if not.)

`apps/api/src/sync/sync.service.ts` `assertBases` — one read, then the same decision per entry:

```ts
  private async assertBases(
    session: ClientSession,
    ctx: ContentContext,
    writes: BatchWrite[],
    deletions: PreparedDeletion[],
  ): Promise<void> {
    const entries = [
      ...writes.map((write) => ({ key: write.parsed.key, locale: write.locale, base: write.base })),
      ...deletions.map((del) => ({ key: del.parsed.key, locale: del.locale, base: del.base })),
      // No base is a push that made no claim about the server — `--force`, or a
      // client with no lock file — and there is nothing to be stale about, so
      // those entries are not even read.
    ].filter((entry) => entry.base !== undefined)
    if (entries.length === 0) return

    const heads = await this.documents.headsOf(session, ctx, entries)

    const conflicts: BaseConflict[] = []
    for (const entry of entries) {
      const head = heads.get(identityOf(entry.key, entry.locale)) ?? null
      const matches = entry.base === null ? head === null : head?.hash === entry.base
      if (matches) continue
      conflicts.push({
        key: entry.key,
        locale: entry.locale,
        remoteVersion: head?.version ?? null,
        remoteHash: head?.hash ?? null,
      })
    }
    // Not a lost race, so the retry loop rethrows it untouched and
    // `withTransaction` aborts: nothing the batch had written survives.
    if (conflicts.length > 0) throw new BaseMismatchException(conflicts)
  }
```

- [x] **Step 8: Amend the spec**

`docs/superpowers/specs/2026-09-09-quillet-cms-design.md` §5.1 — the `GET /versions/{key}` row gains: "Paged: `{ items, nextCursor }`, keyset on the version number descending, `limit` 1–100 (default 50), bodies omitted unless `bodies=1`." §4.2 `projects` — after the `settings` line: "`settings` is opaque to the API and capped at 64 KB serialised; a larger one is a 422 on `settings`."

- [x] **Step 9: Regenerate, run, commit**

Run: `npm run openapi && npm run api:types && npm test -w apps/api && npm run lint`
Expected: all green; `openapi.json` and `apps/dashboard/src/api/schema.d.ts` both change (a new `VersionPage` component, four query parameters on the versions route, the hash `pattern` on the compare entries).

```bash
git add apps/api/src/documents apps/api/test/documents.e2e-spec.ts apps/api/test/views.e2e-spec.ts apps/api/src/openapi/components.ts openapi.json apps/dashboard/src/api/schema.d.ts docs/superpowers/specs
git commit -m "feat(api): page a document's history and leave the bodies out of it

GET /versions/{key} answered every version of a document with every body, in
one response, to draw a list of dates - a page edited daily for a year was a
year of bodies. It now answers { items, nextCursor }, keyset on the version
number, fifty at a time, with bodies only for bodies=1."

git add apps/api/src/projects/projects.controller.ts apps/api/test/projects.e2e-spec.ts openapi.json apps/dashboard/src/api/schema.d.ts docs/superpowers/specs
git commit -m "feat(api): cap a project's opaque settings at 64 KB

settings is a field the API never reads and every project-scoped request loads.
Unbounded, it is a document store with no schema and no limit behind an
endpoint any owner can reach."

git add apps/api/src/common/logging/request-id.middleware.ts apps/api/test/logging.e2e-spec.ts
git commit -m "fix(api): only adopt an x-request-id that could be one

The header was echoed back and written into every log line of the request
whatever it held: any length, any byte. It is adopted now only when it matches
the documented grammar, and a UUID is minted otherwise."

git add apps/api/src/sync apps/api/src/documents/documents.service.ts apps/api/test/sync.e2e-spec.ts openapi.json apps/dashboard/src/api/schema.d.ts
git commit -m "feat(api): refuse a compare hash and a repeated entry the server could never match

sync/diff accepted any string as a content hash, so a client with a broken
hasher was told every file had changed rather than that its hashes were wrong.
A push naming one document twice was two answers to one question applied in an
order nobody documented. Both are 422s naming the entry now, and every base of
a push is read in two queries rather than two per entry."
```

---

### Task 3: Quillet 14 — say the right thing, in the right order

Seven answers that are wrong or undocumented: an order of checks that makes a 404 an existence oracle, a status that hides a change, a 200 over corruption, three behaviours the document does not mention, and a listing that loads its own folder metadata and throws it away. Rulings 4, 5, 6, 7.

**Files:**
- Modify: `apps/api/src/documents/documents.service.ts:199-281,416-450` (`remove`, `removeInSession`, `writeInSession`, `WriteOutcome`), `apps/api/src/documents/publishing.service.ts:100-157`, `apps/api/src/documents/publishing.controller.ts:79-119`, `apps/api/src/documents/documents.controller.ts:135-153`, `apps/api/src/sync/sync.service.ts:455-482`, `apps/api/src/delivery/delivery-query.service.ts:77-95,272-311`, `apps/api/src/delivery/views.ts:32-49,96-106`, `apps/api/src/delivery/views.schema.ts:79-126`, `apps/api/src/delivery/delivery-cache.service.ts:100-112`, `apps/api/src/delivery/delivery.controller.ts:108-111,169-174`, `apps/api/src/openapi/api-route.decorator.ts:84-85,114-120`, `apps/api/src/openapi/components.ts`, `apps/api/src/openapi/errors.ts:23-35`, `apps/api/src/common/errors/field-error.ts:35-42`
- Test: `apps/api/test/documents.e2e-spec.ts`, `apps/api/test/sync.e2e-spec.ts`, `apps/api/test/publishing.e2e-spec.ts`, `apps/api/test/delivery.e2e-spec.ts`, `apps/api/test/field-error.spec.ts`, `apps/api/test/openapi.spec.ts`, `apps/api/test/views.e2e-spec.ts`
- Regenerate: `openapi.json`, `apps/dashboard/src/api/schema.d.ts`
- Spec: `docs/superpowers/specs/2026-09-09-quillet-cms-design.md` §4.8 (folder ordering is amended in Task 10; here only the listing's own `folder` block), §5.2 (`GET /list`)

**Interfaces:**
- Produces: `WriteOutcome.revived: boolean`; `DocumentsService.removeInSession(session, ctx, parsed, locale, checked, guardReferences?)` — `checked` is now required; `DeliveryFolderMeta` and `toFolderMeta(settings)` from `delivery/views.ts`; `DeliveryListView.folder: DeliveryFolderMeta | null`; the response view name `DeliveryFolderMeta`; `FORM_FIELD = '_form'` from `common/errors/field-error.ts`; `RouteDoc.extraResponses[].headers?: HeadersObject`.
- Consumes: `documentFilter`, `INDEX_KEY` (Task 1).

- [x] **Step 1: Write the failing tests**

`apps/api/test/documents.e2e-spec.ts` — a block for the order of checks. It needs a `dashboard`-only folder and a CLI key, which that file already knows how to build (`createKey`, `basicAuth`):

```ts
  describe('the order a DELETE checks in', () => {
    let slug: string
    let cookie: string[]
    let key: string

    beforeAll(async () => {
      const owner = await registerAndLogin(app)
      cookie = owner.cookie
      slug = (await createProject(app, cookie)).slug
      await request(app.getHttpServer())
        .put(`/api/v1/projects/${slug}/envs/main/documents/ui/_index`)
        .set('Cookie', cookie)
        .send({ type: 'json', content: { syncSource: 'dashboard' } })
        .expect(200)
      const minted = await createKey(app, cookie, slug, {
        name: 'cli',
        scopes: ['content:read', 'content:write'],
      })
      key = basicAuth(minted.keyId, minted.secret)
    })

    /**
     * A key that may not write into `ui/` must hear the same refusal whether or
     * not the key exists. Answering 404 first turns the policy into an
     * existence oracle for a folder the caller may not read the shape of, and
     * `PUT` has always checked the other way round.
     */
    it('refuses a key in a dashboard-only folder before it says whether the key exists', async () => {
      const missing = await request(app.getHttpServer())
        .delete(`/api/v1/projects/${slug}/envs/main/documents/ui/never-existed`)
        .set('Authorization', key)
        .expect(403)
      expect(missing.body.message).toBe('Folder ui/ accepts changes only from the dashboard.')

      await request(app.getHttpServer())
        .put(`/api/v1/projects/${slug}/envs/main/documents/ui/real`)
        .set('Cookie', cookie)
        .send({ type: 'json', content: { v: 1 } })
        .expect(200)
      const existing = await request(app.getHttpServer())
        .delete(`/api/v1/projects/${slug}/envs/main/documents/ui/real`)
        .set('Authorization', key)
        .expect(403)
      expect(existing.body.message).toBe(missing.body.message)
    })

    it('still answers 404 for a missing key in a folder the actor may write', async () => {
      await request(app.getHttpServer())
        .delete(`/api/v1/projects/${slug}/envs/main/documents/open/never-existed`)
        .set('Authorization', key)
        .expect(404)
    })
  })
```

`apps/api/test/sync.e2e-spec.ts`:

```ts
  it('reports a revived document as updated, not unchanged', async () => {
    const body = { key: 'revive/me', type: 'json', content: { v: 1 } }
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/envs/main/sync/bulk`)
      .set('Cookie', cookie)
      .send({ documents: [body] })
      .expect(200)
    await request(app.getHttpServer())
      .delete(`/api/v1/projects/${slug}/envs/main/documents/revive/me`)
      .set('Cookie', cookie)
      .expect(204)

    // The same bytes as before the delete: no version is appended, and the
    // document is nonetheless back.
    const res = await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/envs/main/sync/bulk`)
      .set('Cookie', cookie)
      .send({ documents: [body] })
      .expect(200)
    expect(res.body.results[0]).toMatchObject({ key: 'revive/me', status: 'updated' })

    await request(app.getHttpServer())
      .get(`/api/v1/projects/${slug}/envs/main/documents/revive/me`)
      .set('Cookie', cookie)
      .expect(200)
  })
```

`apps/api/test/publishing.e2e-spec.ts` — the dangling pointer needs the models directly (`seedDocument` in `helpers/factory.ts` is the precedent for writing past the write path):

```ts
  it('refuses to publish a document whose current version is gone', async () => {
    const { documentId, versionId } = await seedDocument(app, {
      projectId: project.id,
      envId,
      key: 'landing/dangling',
      content: { title: 'Hello' },
    })
    const versions = app.get<Model<DocumentVersionDocument>>(
      getModelToken(DocumentVersionSchemaClass.name),
    )
    // The pointer stays; the version it names does not. Only a half-failed
    // write produces this, and publishing it used to answer 200 with a null
    // version — which reads as a successful publish of an empty page.
    await versions.deleteOne({ _id: versionId })

    const res = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/envs/main/publish`)
      .set('Cookie', cookie)
      .send({ documents: [{ key: 'landing/dangling' }] })
      .expect(500)
    expect(res.body).toEqual({ error: 'internal', message: 'Something went wrong.' })
    expect(documentId).toEqual(expect.any(String))
  })
```

`apps/api/test/delivery.e2e-spec.ts` — the prefix's own `_index`:

```ts
  it('describes the listed folder itself, from its published _index', async () => {
    const root = await published.list({ prefix: 'docs/' })
    expect(root.body.folder).toEqual({
      title: 'Documentation',
      description: null,
      order: 1,
    })
  })

  it('answers a null folder when the prefix has no published _index', async () => {
    const res = await published.list({ prefix: 'untitled/' })
    expect(res.body.folder).toBeNull()
  })
```

(build the fixture the way that file already builds its published documents: `PUT docs/_index` with `{ title: 'Documentation', order: 1 }`, publish it, and put one published page under `untitled/` with no `_index`.)

`apps/api/test/field-error.spec.ts`:

```ts
  it('files a root-level issue under _form rather than dropping it', () => {
    const schema = z.array(z.string()).min(1, 'Send at least one.')
    const parsed = schema.safeParse([])
    expect(parsed.success).toBe(false)
    expect(zodToFields(parsed.error!)).toEqual({ _form: 'Send at least one.' })
  })

  it('leaves a field-level issue where it is', () => {
    const schema = z.object({ name: z.string('Enter a name.') })
    const parsed = schema.safeParse({})
    expect(zodToFields(parsed.error!)).toEqual({ name: 'Enter a name.' })
  })
```

`apps/api/test/openapi.spec.ts` — the 304s carry headers:

```ts
  /**
   * A 304 carries no body and three headers that matter: the `ETag` the client
   * will send back, the `Cache-Control` a shared cache acts on, and the `Vary`
   * that keeps one project's answer out of another's. A document that named
   * none of them describes a bare status code.
   */
  it('documents the headers a delivery 304 actually carries', () => {
    for (const [where, operation] of operations()) {
      const notModified = (operation.responses as Record<string, ResponseObject>)['304']
      if (!notModified) continue
      expect(`${where}: ${Object.keys(notModified.headers ?? {}).sort().join(',')}`).toBe(
        `${where}: Cache-Control,ETag,Vary`,
      )
    }
  })
```

`apps/api/test/views.e2e-spec.ts` — no change needed beyond the strict schema picking up `folder`; the delivery listing assertion fails until `deliveryListViewSchema` declares it.

- [x] **Step 2: Run to verify failure**

Run: `npm test -w apps/api -- documents.e2e sync.e2e publishing.e2e delivery.e2e field-error openapi views.e2e`
Expected: the DELETE order test gets 404 for the missing key; the revive test reports `unchanged`; the dangling publish answers 200; the listing has no `folder`; `zodToFields` returns `{}`; the 304 header test finds no headers.

- [x] **Step 3: Check the policy before probing for the document**

`apps/api/src/documents/documents.service.ts` — `remove` enforces the folder policy first, and `removeInSession` stops carrying two meanings in one flag:

```ts
  async remove(ctx: ContentContext, key: string, locale: string | undefined): Promise<void> {
    const parsed = parseRequestKey(key, COULD_NOT_DELETE)
    const wanted = resolveLocale(ctx.project, locale, COULD_NOT_DELETE)
    // Before the existence probe, which is the order `PUT` has always used.
    // Asking the other way round made the 404 an existence oracle: a CLI key
    // barred from a `dashboard`-only folder could still learn, key by key,
    // which documents that folder holds.
    const checked = await assertMayWrite(this.folders, ctx, parsed)
    const deleted = await this.removeInSession(null, ctx, parsed, wanted, checked, true)
    if (!deleted) throw new NotFoundException(NO_SUCH_DOCUMENT)
    …
  }
```

```ts
  /**
   * The delete itself, in whatever session the caller is holding.
   *
   * Answers `false` for a key that names nothing rather than throwing, because
   * the two callers disagree about what that means: a `DELETE` of a missing
   * document is a 404, and a batch removing files that are already gone is a
   * `not-found` line in an otherwise successful push.
   *
   * `checked` is the folder policy the caller has already enforced, along with
   * the settings it read doing so — required, because both callers enforce it
   * before they get here: a batch checks its whole set up front, and a single
   * `DELETE` checks before it probes. `guardReferences` is the other half a
   * batch does for itself: `assertDeletableAll` guards every deletion together
   * so a push is refused once, with every referrer named, rather than at
   * whichever deletion happened to be reached first.
   */
  async removeInSession(
    session: ClientSession | null,
    ctx: ContentContext,
    parsed: ParsedKey,
    locale: string,
    checked: EffectiveFolderSettings,
    guardReferences = false,
  ): Promise<boolean> {
    const document = await this.documents
      .findOne(documentFilter(ctx, parsed.key, locale))
      .session(session)
      .exec()
    if (!document) return false

    // After the existence probe on purpose: a key that holds nothing cannot be
    // deleted, and 409 "still in use" about a document that is not there would
    // be a worse answer than 404.
    if (guardReferences) await this.assertKeysFree(session, ctx, [parsed.key])

    document.deletedAt = new Date()
    await document.save({ session: session ?? undefined })
    return true
  }
```

`checked` is unused inside the body — it always was; it is the caller's assertion. Keep the parameter and mark it read: the settings it carries are what `applyDeletion` already passes and what a future caller will need. If eslint flags the unused parameter, rename it `_checked` and say why in the docblock.

`apps/api/src/sync/sync.service.ts` `applyDeletion` already passes `settings.get(...) ?? FOLDER_DEFAULTS`; it needs no change (the new sixth argument defaults to `false`, which is the batch's contract).

- [x] **Step 4: Report a revived document as changed**

`apps/api/src/documents/documents.service.ts` — `WriteOutcome` gains the fact:

```ts
export type WriteOutcome = {
  view: DocumentView
  /** Whether this write is what brought the document into existence. */
  created: boolean
  /** Whether it appended a version, which is to say whether the body changed. */
  appended: boolean
  /**
   * Whether it brought a deleted document back. Separate from `appended`
   * because the two come apart exactly where it matters: re-pushing an
   * identical body to a key somebody deleted appends no version and still
   * changes what the environment serves.
   */
  revived: boolean
}
```

In `writeInSession`, at the `deletedAt` assignment (line 420–422):

```ts
    // A write to a deleted key revives it: the caller asked for this content to
    // exist at this key, which is exactly what undelete means.
    const revived = document.deletedAt !== null
    document.deletedAt = null
```

and add `revived,` to the returned object.

`upsert` (lines 180–186) — the announcements follow the change rather than the append:

```ts
        const outcome = await this.writeOnce(ctx, prepared)
        // Both after the commit, and both only when something actually moved: a
        // save that changed nothing is a schema nobody has to recompile and a
        // folder policy nobody has to re-read. A revive counts as movement —
        // the `_index` that was not there a moment ago is in force again.
        const changed = outcome.appended || outcome.revived
        if (changed) await announceSchema(this.events, ctx, prepared.parsed.key)
        await announceSettings(this.events, ctx, prepared.parsed.key, changed)
        return outcome.view
```

`apps/api/src/sync/sync.service.ts` `applyWrite` (line 475):

```ts
        // A document whose body has not changed still has a version, and that
        // number is what the client writes back into `quillet.lock`. A revive
        // is `updated` rather than `unchanged`: the bytes are the same and the
        // key is serving again, and a CLI told `unchanged` would write nothing
        // down about a change it had just made.
        status: outcome.created
          ? 'created'
          : outcome.appended || outcome.revived
            ? 'updated'
            : 'unchanged',
```

(`announce` keys off that status, so a revived `_index` or schema document raises its events for free.)

- [x] **Step 5: Refuse to publish a dangling pointer**

`apps/api/src/documents/publishing.service.ts` — beside `COULD_NOT_PUBLISH`:

```ts
/**
 * A document whose `currentVersionId` names a version that is not there.
 *
 * Corruption rather than a bad request: only a write that failed between
 * creating the version and moving the pointer can produce it, and there is
 * nothing the caller can change about their request to make it work. It used to
 * publish — moving the live pointer onto nothing and answering 200 with
 * `version: null`, which reads as a successful publish of an empty page.
 *
 * The documented `internal` envelope, verbatim, so the 500 a client sees is the
 * one the contract describes; which document it was goes to the log, where the
 * person who can repair it will look.
 */
class DanglingVersionException extends HttpException {
  constructor() {
    super({ error: 'internal', message: 'Something went wrong.' }, HttpStatus.INTERNAL_SERVER_ERROR)
  }
}
```

(import `HttpException`, `HttpStatus` and `Logger` from `@nestjs/common`; add `private readonly logger = new Logger(PublishingService.name)` to the class.)

In `publish`'s `decide` callback, replacing lines 114–128:

```ts
        const version = state.versionOf(current)
        if (!version) {
          this.logger.error(
            `Publish refused: ${document.key}@${document.locale} in ${ctx.project.slug}/` +
              `${ctx.environment.key} points at version ${String(current)}, which does not exist`,
          )
          throw new DanglingVersionException()
        }

        if (document.publishedVersionId?.equals(current)) {
          return {
            result: this.stateOf(document, version.number, version.publishedAt, 'unchanged'),
            changed: false,
          }
        }

        return {
          result: this.stateOf(document, version.number, now, 'published'),
          changed: true,
          write: async () => {
```

(the `decide` closure already has `ctx` in scope — it is defined inside `publish(ctx, …)`.)

Append to the `publishing.publish` description in `publishing.controller.ts`: `'A document whose current version has gone missing is refused with a 500 rather than published as an empty page: that is corruption, and the key is named in the log.'`

- [x] **Step 6: Document the three behaviours nobody wrote down**

`apps/api/src/documents/publishing.controller.ts` — both descriptions gain the deduplication paragraph, and `publish` the error-path one:

```
      'A document named twice is one target: the response carries one entry per ' +
      'distinct `key`+`locale`, so it can be shorter than the request. Bad input is ' +
      'reported two ways on purpose — a key the grammar rejects, or one that names ' +
      'nothing, is a 422 keyed by the offending key itself (`key`, or `landing/typo`), ' +
      'while a body a schema refuses is keyed by the entry that sent it ' +
      '(`documents.3.content.title`), because that one is about a position in the batch.'
```

`apps/api/src/documents/documents.controller.ts` — the `PUT` description gains:

```
      'Sending content equal to the head is a no-op rather than an empty version, and ' +
      'a `message` sent with it is discarded along with it: a commit message describes ' +
      'a version, and a no-op save has no version for it to sit on. Metadata in the ' +
      'same request is still applied.'
```

- [x] **Step 7: Surface the listed folder's own `_index`**

`apps/api/src/delivery/views.ts` — the shape and the one builder both callers use:

```ts
/**
 * What a folder's published `_index` says about it: the fields, without the
 * path.
 *
 * Shared by `DeliveryFolderView` — which adds the `path`, because a folder in a
 * list has to be identified — and by the listing's own `folder`, where the path
 * is the `prefix` the caller asked for and repeating it would be a second
 * spelling of one thing.
 */
export type DeliveryFolderMeta = {
  /** `null` when the folder has no published `_index` in the default locale. */
  title: string | null
  description: string | null
  order: number | null
}

/** One folder under the prefix, as its published `_index` describes it. */
export type DeliveryFolderView = DeliveryFolderMeta & {
  /** Slash-terminated, and always below the requested prefix. */
  path: string
}

/** What `GET /list` answers. */
export type DeliveryListView = {
  prefix: string
  /** The locale that was asked for, not the one each item resolved to. */
  locale: string
  /**
   * The prefix's *own* `_index`, or `null` when it has no published one.
   *
   * `folders[]` describes what is below the prefix and never the prefix itself,
   * so a client rendering `docs/` had the titles of every child folder and no
   * name for the page it was on. The rows were already loaded — the `_index` of
   * the listed folder is in the same key range as everything under it — and
   * thrown away.
   */
  folder: DeliveryFolderMeta | null
  folders: DeliveryFolderView[]
  items: DeliveryItemView[]
}
```

```ts
/** Whatever an `_index` said about its folder, with the defaults for what it did not. */
export function toFolderMeta(settings: FolderSettings | null): DeliveryFolderMeta {
  return {
    title: settings?.title ?? null,
    description: settings?.description ?? null,
    // `null` rather than 0: a folder that says nothing about its order is not
    // claiming to come first, and `byOrderThen` sorts it after the ones that do.
    order: settings?.order ?? null,
  }
}

/** A folder and whatever its `_index` said about it. */
export function toFolderView(path: string, settings: FolderSettings | null): DeliveryFolderView {
  return { path, ...toFolderMeta(settings) }
}
```

`apps/api/src/delivery/delivery-query.service.ts` — `list` reads the settings map once and asks it two questions; `foldersOf` takes the map rather than rebuilding it:

```ts
  async list(ctx: ResolveContext, query: ListQuery): Promise<DeliveryListView> {
    const rows = await this.candidates(ctx, query)
    const live = await this.published(rows, query.at)

    // Folder settings and schema documents are both reserved: neither is an
    // item, and dropping them here also keeps `_schemas/` out of `folders`,
    // which is derived from whatever content survives this filter.
    const content = live.filter(
      (entry) => !INDEX_KEY.test(entry.row.key) && !isSchemaKey(entry.row.key),
    )
    const chosen = this.collapseLocales(content, ctx.defaultLocale, query)
    const schemas = await this.effectiveSchemas(chosen, ctx)
    const items = chosen.map((entry) =>
      toItemView(entry.row, entry.version, schemas.get(entry.row.key) ?? null),
    )

    const settingsByFolder = settingsOf(live, ctx.defaultLocale)
    // The prefix's own `_index`, keyed by the slash-terminated folder it
    // configures — which is exactly what `query.prefix` is, including `''` for
    // the root, whose settings document is the bare key `_index`.
    const own = settingsByFolder.get(query.prefix) ?? null

    return {
      prefix: query.prefix,
      locale: query.locale,
      folder: own ? toFolderMeta(own) : null,
      folders: this.foldersOf(content, settingsByFolder, query),
      items,
    }
  }
```

```ts
  private foldersOf(
    content: LiveRow[],
    settingsByFolder: Map<string, FolderSettings>,
    query: ListQuery,
  ): DeliveryFolderView[] {
    const paths = new Set<string>()
    for (const entry of content) {
      for (const path of ancestorsUnder(entry.row.key, query.prefix, query.depth)) {
        paths.add(path)
      }
    }

    return [...paths]
      .map((path) => toFolderView(path, settingsByFolder.get(path) ?? null))
      .sort(
        byOrderThen(
          (folder) => folder.order,
          (folder) => folder.path,
        ),
      )
  }
```

and the map builder as a module function beside `relativeDepth`:

```ts
/**
 * Every published `_index` in the scanned range, by the folder it configures.
 *
 * The default locale's, always: a folder is one thing whatever language it is
 * being read in. The key is slash-terminated — `docs/_index` configures
 * `docs/`, and the root's bare `_index` configures `''` — so a lookup by a
 * listing prefix and a lookup by an ancestor path are the same lookup.
 */
function settingsOf(live: LiveRow[], defaultLocale: string): Map<string, FolderSettings> {
  const byFolder = new Map<string, FolderSettings>()
  for (const entry of live) {
    if (!INDEX_KEY.test(entry.row.key) || entry.row.locale !== defaultLocale) continue
    byFolder.set(
      entry.row.key.slice(0, entry.row.key.length - INDEX_SEGMENT.length),
      parseFolderSettings(entry.version.content),
    )
  }
  return byFolder
}
```

`apps/api/src/delivery/views.schema.ts` — a component for the shape and the new field:

```ts
/** `DeliveryFolderMeta`: what a folder's published `_index` says about it. */
export const deliveryFolderMetaSchema = z
  .strictObject({
    title: z.string().nullable(),
    description: z.string().nullable(),
    /** Null rather than 0: a folder nobody arranged sorts after the ones that were. */
    order: z.number().nullable(),
  })
  .meta({ description: 'A folder’s own metadata, as its published `_index` describes it.' })

/** `DeliveryFolder`: one folder under the prefix, and where it sits. */
export const deliveryFolderSchema = deliveryFolderMetaSchema
  .extend({
    /** Slash-terminated, and always below the requested prefix. */
    path: z.string(),
  })
  .meta({ description: 'A folder below the requested prefix.' })
```

and on `deliveryListViewSchema`, between `locale` and `folders`:

```ts
    /** The prefix's own `_index`, or null when it has no published one. */
    folder: deliveryFolderMetaSchema.nullable(),
```

`apps/api/src/openapi/components.ts` — add `DeliveryFolderMeta: deliveryFolderMetaSchema,` to `RESPONSE_VIEWS` and to the `../delivery/views.schema` import.

`apps/api/src/delivery/delivery-cache.service.ts` — the listing answer grew a field, and a cached one from before the deploy has not got it. The generation counter cannot help: it is bumped by publishes, not by releases. Version the key instead (lines 100–112):

```ts
  /**
   * Where one listing lives. Every parameter that changes the answer is in it —
   * including the tag filter, or two different filters would share one entry.
   *
   * `l2` rather than `l`: the listing shape gained `folder`, and an entry
   * written by the previous release is a valid JSON document missing a field
   * the contract now promises. Bumping the segment retires all of them at once
   * — the old keys are addressable by nothing and expire on their own — which
   * is what a rolling deploy needs and what the generation counter, bumped by
   * publishes rather than by releases, cannot do.
   */
  async listKey(…): Promise<string> {
    const generation = await this.generation(envId)
    return `q:l2:${projectId}:${envId}:${generation}:${prefix}:${depth}:${locale}:${tags.join(',')}`
  }
```

Update the `GET /list` description in `delivery.controller.ts` (lines 156–159):

```
      'The navigation under a prefix: the prefix’s own `_index` as `folder`, the ' +
      'folders below it as their published `_index` describes them, and the items in ' +
      'it. Each of the three is null or empty rather than absent when there is ' +
      'nothing to say. Bodies are deliberately absent.'
```

- [x] **Step 8: Document the 304 headers and the `_form` bucket**

`apps/api/src/openapi/api-route.decorator.ts` — `extraResponses` may name headers (line 84–85 and 114–120):

```ts
  /** Further answers: a 304, say, which is neither a failure nor the norm. */
  extraResponses?: readonly {
    status: number
    description: string
    response?: ResponseSchema
    /** A 304 carries no body and three headers that matter; this is where it says so. */
    headers?: HeadersObject
  }[]
```

```ts
    ...(doc.extraResponses ?? []).map(({ status, description, response, headers }) =>
      ApiResponse({
        status,
        description,
        ...(response ? { schema: response } : {}),
        ...(headers ? { headers } : {}),
      }),
    ),
```

`apps/api/src/delivery/delivery.controller.ts` — both 304 entries (lines 110 and 173) become:

```ts
    extraResponses: [
      {
        status: 304,
        description:
          'The copy the caller already holds is current. The `ETag` is the one to send ' +
          'back next time, and `Cache-Control` and `Vary` are the same as on a 200 — a ' +
          '304 that dropped them would have a shared cache forget how long to hold the ' +
          'copy it is revalidating.',
        headers: CACHE_HEADERS,
      },
    ],
```

`apps/api/src/common/errors/field-error.ts` — root-level issues get a bucket instead of being dropped:

```ts
/**
 * Where an issue with no path goes.
 *
 * A body that is an array or a scalar — `sync/bulk`'s `documents`, a publish's
 * `documents` — fails at the root, and `issue.path` is empty for it. Dropped,
 * those refusals produced `fields: {}`: a 422 that said something was wrong and
 * named nothing at all, which a form cannot render and a CLI cannot report.
 * `_form` is not a field name any request has, so it can never collide with one.
 */
export const FORM_FIELD = '_form'

/**
 * Maps a Zod error onto the field map. The full dotted path is the key, so a
 * nested value still addresses exactly one input in the form; an issue about
 * the body as a whole is filed under `_form`.
 *
 * The first issue per path wins: Zod reports checks in declaration order, so
 * this shows the most fundamental problem ("too short") rather than whichever
 * check happened to run last.
 */
export function zodToFields(error: ZodError): FieldErrors {
  const fields: FieldErrors = {}
  for (const issue of error.issues) {
    const path = issue.path.join('.') || FORM_FIELD
    if (!(path in fields)) fields[path] = issue.message
  }
  return fields
}
```

`apps/api/src/openapi/errors.ts` — the `ValidationError` description says so (lines 30–35):

```ts
    .meta({
      description:
        'Input the API refused, with one message per offending field. The keys are ' +
        'dotted paths into the request, so a form can place every message under the ' +
        'input that caused it. The one key that is not a path is `_form`: a problem ' +
        'with the body as a whole — an array that is empty, a scalar where an object ' +
        'belongs — has no field to sit under and belongs in the banner.',
    }),
```

- [x] **Step 9: Amend the spec**

`docs/superpowers/specs/2026-09-09-quillet-cms-design.md` §5.2, the `GET /list` entry: append "The answer carries `folder` — the prefix's own published `_index` as `{ title, description, order }`, or `null` — alongside `folders[]`, which describes what is below the prefix and never the prefix itself."

- [x] **Step 10: Regenerate, run, commit**

Run: `npm run openapi && npm run api:types && npm test -w apps/api && npm run lint`

```bash
git add apps/api/src/documents/documents.service.ts apps/api/test/documents.e2e-spec.ts
git commit -m "fix(api): check the folder policy before a DELETE probes for the document

A key barred from a dashboard-only folder was told 404 for a key that is not
there and 403 for one that is, which made the refusal an existence oracle for a
folder the caller may not read the shape of. PUT has always checked the other
way round; DELETE now matches."

git add apps/api/src/documents/documents.service.ts apps/api/src/sync/sync.service.ts apps/api/test/sync.e2e-spec.ts
git commit -m "fix(api): report a revived document as updated

Re-pushing an identical body to a key somebody had deleted appended no version
and answered unchanged, so a CLI wrote nothing down about a change it had just
made. A revive is movement whether or not the bytes moved."

git add apps/api/src/documents/publishing.service.ts apps/api/src/documents/publishing.controller.ts apps/api/test/publishing.e2e-spec.ts openapi.json apps/dashboard/src/api/schema.d.ts
git commit -m "fix(api): refuse to publish a pointer to a version that is gone

A currentVersionId naming a missing version published happily, answering 200
with version: null - a successful publish of an empty page. Only a half-failed
write produces it, so it is a 500 with the key in the log rather than something
a caller can fix."

git add apps/api/src/delivery apps/api/test/delivery.e2e-spec.ts apps/api/test/views.e2e-spec.ts apps/api/src/openapi/components.ts openapi.json apps/dashboard/src/api/schema.d.ts docs/superpowers/specs
git commit -m "feat(delivery): say what the listed folder itself is called

foldersOf loaded the prefix's own _index - it is in the key range it was
already scanning - and threw it away, so a client rendering docs/ had a title
for every child folder and no name for the page it was on."

git add apps/api/src/common/errors/field-error.ts apps/api/src/openapi apps/api/src/delivery/delivery.controller.ts apps/api/src/documents/documents.controller.ts apps/api/test/field-error.spec.ts apps/api/test/openapi.spec.ts openapi.json apps/dashboard/src/api/schema.d.ts
git commit -m "fix(api): give a root-level refusal somewhere to be reported

zodToFields keyed by the issue's path and dropped the ones with none, so a body
that was an array or a scalar came back as a 422 naming nothing. They go under
_form now. The delivery 304s document the three headers they carry, and PUT and
publish document the no-op message and the deduplicated batch."
```

---

### Task 4: The two contract additions the dashboard is waiting on

Rulings 1 and 2. Both are additive: a new field on a view every client already reads, and an optional request header whose absence is today's behaviour. They ship together because they are the two things Plan B consumes, and a dashboard branch waiting on one regenerated `schema.d.ts` is better than one waiting on two.

**Files:**
- Create: `apps/api/src/common/http/if-match.ts`
- Modify: `apps/api/src/projects/views.ts:4-38`, `apps/api/src/projects/views.schema.ts:12-23`, `apps/api/src/projects/projects.controller.ts:107-178`, `apps/api/src/projects/projects.service.ts:108-112`, `apps/api/src/projects/memberships.service.ts:48-56`, `apps/api/src/documents/documents.controller.ts:135-165`, `apps/api/src/documents/documents.service.ts:60-84,166-197,315-400`
- Test: `apps/api/test/projects.e2e-spec.ts`, `apps/api/test/views.e2e-spec.ts`, `apps/api/test/documents.e2e-spec.ts`, `apps/api/test/if-none-match.spec.ts` (add an `ifMatchHash` block beside the existing one)
- Regenerate: `openapi.json`, `apps/dashboard/src/api/schema.d.ts`
- Spec: `docs/superpowers/specs/2026-09-09-quillet-cms-design.md` §4.3 (membership on the view), §5.1 (`PUT /documents/{key}`)

**Interfaces:**
- Produces: `ProjectView.role: Role | null`; `toProjectView(project, role)` — the second argument is required; `ProjectsService.listFor(userId): Promise<{ project: ProjectDocument; role: Role }[]>`; `MembershipsService.forUser(userId): Promise<MembershipDocument[]>`; `ifMatchHash(header): string | null` from `common/http/if-match.ts`; `UpsertInput.ifMatch?: string`.
- Consumes: nothing from other tasks.
- **For Plan B:** `useMyRole` reads `project.role` instead of calling `GET /members`; the editor sends `If-Match: W/"<contentHash>"` on save and renders the 409.

- [x] **Step 1: Write the failing tests**

`apps/api/test/projects.e2e-spec.ts`:

```ts
  it('tells each caller the role they hold, on every project route', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set('Cookie', cookie)
      .send({ slug: `roles-${Date.now()}`, name: 'Roles', defaultLocale: 'en', locales: ['en'] })
      .expect(201)
    expect(created.body.role).toBe('owner')

    const read = await request(app.getHttpServer())
      .get(`/api/v1/projects/${created.body.slug}`)
      .set('Cookie', cookie)
      .expect(200)
    expect(read.body.role).toBe('owner')

    const listed = await request(app.getHttpServer())
      .get('/api/v1/projects')
      .set('Cookie', cookie)
      .expect(200)
    expect(listed.body.find((p: { slug: string }) => p.slug === created.body.slug).role).toBe(
      'owner',
    )
  })

  it('reports a viewer as a viewer, not as an owner', async () => {
    const viewer = await registerAndLogin(app)
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/members`)
      .set('Cookie', cookie)
      .send({ email: viewer.user.email, role: 'viewer' })
      .expect(201)

    const read = await request(app.getHttpServer())
      .get(`/api/v1/projects/${slug}`)
      .set('Cookie', viewer.cookie)
      .expect(200)
    expect(read.body.role).toBe('viewer')
  })

  /** A key holds scopes and no role at all, so it is told so rather than guessed at. */
  it('answers a null role for an API key', async () => {
    const minted = await createKey(app, cookie, slug, { name: 'cli', scopes: ['content:read'] })
    const read = await request(app.getHttpServer())
      .get(`/api/v1/projects/${slug}`)
      .set('Authorization', basicAuth(minted.keyId, minted.secret))
      .expect(200)
    expect(read.body.role).toBeNull()
  })
```

`apps/api/test/documents.e2e-spec.ts`:

```ts
  describe('If-Match on a save', () => {
    let slug: string
    let cookie: string[]
    const key = 'landing/concurrent'

    beforeAll(async () => {
      const owner = await registerAndLogin(app)
      cookie = owner.cookie
      slug = (await createProject(app, cookie)).slug
    })

    const put = (body: unknown) =>
      request(app.getHttpServer())
        .put(`/api/v1/projects/${slug}/envs/main/documents/${key}`)
        .set('Cookie', cookie)
        .send(body)

    it('saves when the header names the version the editor was holding', async () => {
      const first = await put({ type: 'json', content: { v: 1 } }).expect(200)
      const res = await request(app.getHttpServer())
        .put(`/api/v1/projects/${slug}/envs/main/documents/${key}`)
        .set('Cookie', cookie)
        .set('If-Match', `W/"${first.body.contentHash}"`)
        .send({ type: 'json', content: { v: 2 } })
        .expect(200)
      expect(res.body.version).toBe(2)
    })

    it('refuses when somebody else has saved since', async () => {
      const stale = (await put({ type: 'json', content: { v: 3 } }).expect(200)).body.contentHash
      await put({ type: 'json', content: { v: 4 } }).expect(200)

      const res = await request(app.getHttpServer())
        .put(`/api/v1/projects/${slug}/envs/main/documents/${key}`)
        .set('Cookie', cookie)
        .set('If-Match', `W/"${stale}"`)
        .send({ type: 'json', content: { v: 5 } })
        .expect(409)
      expect(res.body).toEqual({ error: 'conflict', message: expect.any(String) })

      // Nothing was written: the head is still what the other writer left.
      const head = await request(app.getHttpServer())
        .get(`/api/v1/projects/${slug}/envs/main/documents/${key}`)
        .set('Cookie', cookie)
        .expect(200)
      expect(head.body.content).toEqual({ v: 4 })
    })

    it('refuses a header naming a document that does not exist yet', async () => {
      await request(app.getHttpServer())
        .put(`/api/v1/projects/${slug}/envs/main/documents/landing/brand-new`)
        .set('Cookie', cookie)
        .set('If-Match', `W/"${'a'.repeat(64)}"`)
        .send({ type: 'json', content: { v: 1 } })
        .expect(409)
    })

    it('refuses a header this API could never have issued', async () => {
      await request(app.getHttpServer())
        .put(`/api/v1/projects/${slug}/envs/main/documents/${key}`)
        .set('Cookie', cookie)
        .set('If-Match', 'not-an-etag')
        .send({ type: 'json', content: { v: 6 } })
        .expect(409)
    })

    it('behaves exactly as before when the header is absent', async () => {
      await put({ type: 'json', content: { v: 7 } }).expect(200)
    })
  })
```

`apps/api/test/if-none-match.spec.ts` — a block for the new parser:

```ts
describe('ifMatchHash', () => {
  it('reads the hash out of the weak and the strong form', () => {
    const hash = 'a'.repeat(64)
    expect(ifMatchHash(`W/"${hash}"`)).toBe(hash)
    expect(ifMatchHash(`"${hash}"`)).toBe(hash)
  })

  it('answers null for anything this API did not issue', () => {
    for (const header of [undefined, '', '*', 'not-an-etag', `W/"${'A'.repeat(64)}"`, 'W/"abc"']) {
      expect(ifMatchHash(header)).toBeNull()
    }
  })
})
```

`apps/api/test/views.e2e-spec.ts` — no new assertion; `projectViewSchema` is a `strictObject`, so it fails until `role` is declared.

- [x] **Step 2: Run to verify failure**

Run: `npm test -w apps/api -- projects.e2e documents.e2e views.e2e if-none-match`
Expected: `role` is `undefined` everywhere; every `If-Match` request answers 200; `ifMatchHash` is not defined.

- [x] **Step 3: Put the caller's role on the project**

`apps/api/src/projects/views.ts`:

```ts
/** Everything a client may see of a project, and nothing else. */
export type ProjectView = {
  id: string
  slug: string
  name: string
  defaultLocale: string
  locales: string[]
  settings: Record<string, unknown>
  createdAt: Date
  /**
   * The role the *caller* holds in this project, or `null` for an API key.
   *
   * On the project rather than in a `me` block of its own: every route that
   * answers a project has already loaded the membership to authorise the
   * request, so this costs nothing, and a client that has the project has the
   * one fact it needs to decide what to offer. `null` is honest rather than a
   * gap — a key holds scopes and no role at all, and guessing one from its
   * scopes would invent a membership that does not exist.
   */
  role: Role | null
}
```

```ts
/**
 * Built field by field rather than by spreading the document: a spread would
 * carry `_id`, `__v` and anything a later migration adds straight out to the
 * client, and the leak would be silent.
 *
 * `role` is passed in rather than read off the project, because it is not a
 * fact about the project: it is a fact about who is asking.
 */
export function toProjectView(project: ProjectDocument, role: Role | null): ProjectView {
  return {
    id: project._id.toString(),
    slug: project.slug,
    name: project.name,
    defaultLocale: project.defaultLocale,
    locales: project.locales,
    settings: project.settings,
    createdAt: project.createdAt,
    role,
  }
}
```

`apps/api/src/projects/views.schema.ts` — add to `projectViewSchema`, after `createdAt`:

```ts
    /** The caller's own role, or null for an API key, which holds scopes instead. */
    role: z.enum(ROLES).nullable(),
```

`apps/api/src/projects/memberships.service.ts` — the rows, not just the ids (lines 48–56):

```ts
  /** This person's memberships, oldest first. */
  async forUser(userId: string): Promise<MembershipDocument[]> {
    // A path segment reaches here as an arbitrary string, and Mongoose throws a
    // `CastError` — a 500 — on anything that is not a valid id.
    if (!Types.ObjectId.isValid(userId)) return []
    return this.memberships
      .find({ userId: new Types.ObjectId(userId) })
      .sort({ createdAt: 1 })
      .exec()
  }

  /** The projects this person can see, oldest membership first. */
  async projectIdsFor(userId: string): Promise<Types.ObjectId[]> {
    return (await this.forUser(userId)).map((row) => row.projectId)
  }
```

`apps/api/src/projects/projects.service.ts` — `listFor` carries the role, and finally keeps the ordering its docblock promises (a `$in` returns index order, not membership order):

```ts
  /**
   * Every project this person belongs to, with the role they hold in each,
   * oldest membership first.
   *
   * The membership rows are the list — the projects are looked up from them —
   * so the order is the one the docblock has always claimed, and the role
   * travels with the project rather than costing a second request per row.
   */
  async listFor(userId: string): Promise<{ project: ProjectDocument; role: Role }[]> {
    const memberships = await this.memberships.forUser(userId)
    if (memberships.length === 0) return []
    const projects = await this.projects
      .find({ _id: { $in: memberships.map((row) => row.projectId) } })
      .exec()
    const byId = new Map(projects.map((project) => [String(project._id), project]))
    // `flatMap` rather than `map`: a membership whose project has been removed
    // is a row this list cannot describe, and `undefined` is not a project.
    return memberships.flatMap((row) => {
      const project = byId.get(String(row.projectId))
      return project ? [{ project, role: row.role }] : []
    })
  }
```

(import `Role` from `./roles` in `projects.service.ts`.)

`apps/api/src/projects/projects.controller.ts` — the three call sites:

```ts
    const project = await this.projects.create(userIdOf(req), parsed.data)
    // The creator is its owner: that is what `create` grants, in the same
    // transaction that makes the project.
    return toProjectView(project, 'owner')
```

```ts
  async list(@Req() req: Request): Promise<ProjectView[]> {
    const rows = await this.projects.listFor(userIdOf(req))
    return rows.map(({ project, role }) => toProjectView(project, role))
  }
```

```ts
  read(@Req() req: Request): ProjectView {
    // Both already loaded by the guard, which had to fetch them to authorise at
    // all. `req.membership` is null for a key, which is the answer.
    return toProjectView(projectOf(req), req.membership?.role ?? null)
  }
```

```ts
    const project = await this.projects.update(projectOf(req), parsed.data)
    // Only an owner reaches this route, and the guard loaded the membership
    // that says so.
    return toProjectView(project, req.membership?.role ?? null)
```

Append to the `projects.get` and `projects.list` descriptions: `'`role` is the caller’s own membership — `null` for an API key, which holds scopes and no role — so a client can decide what to offer without a second request.'`

- [x] **Step 4: Accept `If-Match` on a save**

Create `apps/api/src/common/http/if-match.ts`:

```ts
/** A content hash as this API mints them: sha256 over canonical JSON, lowercase hex. */
const HASH = /^[0-9a-f]{64}$/

/**
 * The content hash inside an `If-Match` header, or `null` when there is not one.
 *
 * Both spellings are read — `W/"<hash>"` as `DocumentView.contentHash` would be
 * quoted, and the bare `"<hash>"` a client may send instead — because the
 * comparison is semantic either way: the hash is of the canonical JSON, so it
 * is already a weak validator whatever marker precedes it.
 *
 * `null` for a header this API could not have issued, `*` included. That is not
 * the same as an absent header, and the caller must not treat it as one: a
 * header nothing can match is a client sending a validator from somewhere else,
 * and admitting it would make `If-Match` a field that silently does nothing.
 *
 * A list is deliberately not accepted. `If-Match` may carry several ETags per
 * RFC 9110, but a save is about the one version the editor was holding, and
 * "any of these five" is not a question an editor asks.
 */
export function ifMatchHash(header: string | undefined): string | null {
  if (!header) return null
  const trimmed = header.trim()
  const quoted = trimmed.startsWith('W/') ? trimmed.slice(2) : trimmed
  if (!quoted.startsWith('"') || !quoted.endsWith('"') || quoted.length < 3) return null
  const hash = quoted.slice(1, -1)
  return HASH.test(hash) ? hash : null
}
```

`apps/api/src/documents/documents.service.ts` — `UpsertInput` gains the header's value (add to the type beside `message`):

```ts
  /**
   * The `If-Match` header's raw value, when the request sent one.
   *
   * Raw rather than parsed, so the one place that decides what a header means
   * is the one place that compares it: a caller that parsed it first would have
   * to decide, on its own, what an unreadable header means.
   */
  ifMatch?: string
```

and the message a mismatch carries, beside `SAVE_RACE_LOST`:

```ts
/**
 * What a save whose `If-Match` no longer names the head is told.
 *
 * 409 `conflict`, the same envelope a lost race gets, because it is the same
 * situation seen a moment earlier: somebody else wrote, and this caller is
 * holding a version that is no longer current. The difference is only that the
 * caller asked to be told rather than finding out by overwriting.
 */
export const HEAD_MOVED =
  'This document has changed since you opened it. Reload it and apply your change again.'
```

In `writeInSession`, immediately after `latest` is read (lines 374–382) and before anything is created:

```ts
    // Optimistic concurrency, inside the transaction and against the head this
    // write is about to append to — read anywhere else, the head could move
    // between the check and the write it is checking.
    //
    // An unreadable header is a mismatch rather than an absent one: a validator
    // this API did not issue cannot name the version the caller is holding, and
    // admitting it would make `If-Match` a header that silently does nothing on
    // the day a client's quoting breaks.
    if (input.ifMatch !== undefined) {
      const expected = ifMatchHash(input.ifMatch)
      if (expected === null || latest?.contentHash !== expected) {
        throw new WriteConflictException(HEAD_MOVED)
      }
    }
```

(`latest` is `null` for a document that does not exist yet, so `latest?.contentHash` is `undefined` and any header at all is refused — which is the right answer: `If-Match` asserts that a particular version is there.)

`WriteConflictException` is not a lost race (`isLostRace` is false for it), so `upsert`'s retry loop rethrows it untouched and `withTransaction` aborts — nothing is written.

`apps/api/src/documents/documents.controller.ts` — the header reaches the service, and the route documents it:

```ts
    headers: [
      {
        name: 'If-Match',
        description:
          'The `contentHash` of the version the editor was holding, quoted as ' +
          '`W/"<contentHash>"`. When present and no longer the head, the save is ' +
          'refused with 409 `conflict` and nothing is written. Absent, the save ' +
          'overwrites whatever is there, which is what a CLI push and every client ' +
          'written before this header existed do.',
      },
    ],
```

and in the handler:

```ts
  async put(
    @Req() req: Request,
    @Param('key') key: unknown,
    @Body() body: unknown,
    @Query('locale') locale?: string,
  ): Promise<DocumentView> {
    const parsed = documentBodySchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_SAVE)
    }
    const ifMatch = req.headers['if-match']
    return this.documents.upsert(contextOf(req), {
      ...parsed.data,
      key: joinKey(key),
      locale,
      // Express lowercases header names and may hand back an array for a
      // repeated one; a repeated `If-Match` is not a question a save asks, so
      // the first is taken and the service refuses it if it does not parse.
      ifMatch: Array.isArray(ifMatch) ? ifMatch[0] : ifMatch,
    })
  }
```

and the route's `errors:` already lists `conflict`, so the 409 is documented; extend the route description:

```
      'Appends a version and moves the draft head. It never publishes: what ' +
      'delivery serves only changes when `publish` says so. Sending content equal ' +
      'to the head is a no-op rather than an empty version, and a `message` sent ' +
      'with it is discarded along with it. Send `If-Match: W/"<contentHash>"` to ' +
      'make the save conditional on the version you were editing.'
```

(this supersedes the `PUT` description written in Task 3 Step 6 — keep both sentences.)

- [x] **Step 5: Amend the spec**

`docs/superpowers/specs/2026-09-09-quillet-cms-design.md` §4.3 (`memberships`) — append: "The caller's own role travels on `ProjectView.role` (`null` for an API key), so a client never needs `GET /members` to decide what to offer." §5.1, the `PUT /documents/{key}` row — append: "Optional `If-Match: W/\"<contentHash>\"`: present and no longer the head, the save is refused with 409 `conflict` and nothing is written. Absent is last-write-wins, which is what `sync/bulk` uses `baseHash` for instead."

- [x] **Step 6: Regenerate, run, commit**

Run: `npm run openapi && npm run api:types && npm test -w apps/api && npm run lint`
Expected: green; `openapi.json` gains `role` on `ProjectView` and the `If-Match` header parameter on `documents.put`; `apps/dashboard/src/api/schema.d.ts` follows.

```bash
git add apps/api/src/projects apps/api/test/projects.e2e-spec.ts apps/api/test/views.e2e-spec.ts openapi.json apps/dashboard/src/api/schema.d.ts docs/superpowers/specs
git commit -m "feat(api): tell each caller which role they hold in a project

The role was exposed nowhere, so the dashboard learned it by asking for the
member list - a request only editors may make, which turned a viewer's settings
tab into a 403. Every project route has already loaded the membership to
authorise the call, so the field costs nothing."

git add apps/api/src/common/http/if-match.ts apps/api/src/documents apps/api/test/documents.e2e-spec.ts apps/api/test/if-none-match.spec.ts openapi.json apps/dashboard/src/api/schema.d.ts docs/superpowers/specs
git commit -m "feat(api): let a save say which version it was editing

PUT had no optimistic-concurrency check at all: two editors on one document
meant the second save silently discarded the first. An optional If-Match
carrying the contentHash makes the save conditional, checked inside the
transaction against the head it would append to. Absent, nothing changes."
```

---

### Task 5: Quillet 22 — validate a translation against the body a reader will get

Ruling 14. A translation is served merged over the default locale (§4.9), and it was being validated on its own — so a schema with `required: ["title"]` refused an empty translation nobody could ever see empty, and the CMS was unusable the moment a schema had a required field and a project had two locales.

**Files:**
- Modify: `apps/api/src/documents/documents.service.ts:361,486-550,568-600`, `apps/api/src/documents/publishing.service.ts:403-524`, `apps/api/src/schemas/schema-validation.service.ts:93-131,283-298`, `apps/api/src/schemas/views.schema.ts` (the `ValidateResult` description), `apps/api/src/documents/documents.controller.ts` and `apps/api/src/documents/publishing.controller.ts` and `apps/api/src/schemas/schemas.controller.ts` (descriptions)
- Test: `apps/api/test/documents.e2e-spec.ts`, `apps/api/test/publishing.e2e-spec.ts`, `apps/api/test/schemas.e2e-spec.ts`
- Regenerate: `openapi.json`, `apps/dashboard/src/api/schema.d.ts` (descriptions only)
- Spec: `docs/superpowers/specs/2026-09-09-quillet-cms-design.md` §4.9; `docs/superpowers/specs/2026-09-11-quillet-components-design.md` §3.1

**Interfaces:**
- Produces: `DocumentsService.resolvedBody(session, ctx, key, locale, content)` (private); `PublishingService.publishedBases(ctx, documents, session)` (private); `SchemaValidationService.basesOf(ctx, keys, mode)` (private). Nothing crosses a module boundary — the shared rule is `deepMergeWithFallbacks`, which all three call, and which already exists.
- Consumes: `documentFilter` (Task 1).

- [x] **Step 1: Write the failing tests**

`apps/api/test/documents.e2e-spec.ts` — the save path. That file's schema fixtures write a schema document to `_schemas/<name>`; build a two-locale project (`createProject(app, cookie, { locales: ['en', 'de'], defaultLocale: 'en' })`):

```ts
  describe('a translation is measured against what a reader will get', () => {
    let slug: string
    let cookie: string[]

    beforeAll(async () => {
      const owner = await registerAndLogin(app)
      cookie = owner.cookie
      slug = (await createProject(app, cookie, { locales: ['en', 'de'], defaultLocale: 'en' })).slug
      await request(app.getHttpServer())
        .put(`/api/v1/projects/${slug}/envs/main/documents/_schemas/hero`)
        .set('Cookie', cookie)
        .send({
          type: 'json',
          content: {
            type: 'object',
            required: ['title'],
            properties: { title: { type: 'string' } },
            additionalProperties: false,
          },
        })
        .expect(200)
      await request(app.getHttpServer())
        .put(`/api/v1/projects/${slug}/envs/main/documents/landing/hero?locale=en`)
        .set('Cookie', cookie)
        .send({ type: 'json', content: { title: 'Hello' }, schema: 'hero' })
        .expect(200)
    })

    const de = (content: unknown) =>
      request(app.getHttpServer())
        .put(`/api/v1/projects/${slug}/envs/main/documents/landing/hero?locale=de`)
        .set('Cookie', cookie)
        .send({ type: 'json', content })

    /** Starting a translation is an empty body, and every field falls back. */
    it('accepts an empty translation under a schema with a required field', async () => {
      await de({}).expect(200)
    })

    it('still refuses a translation that sets the field to the wrong type', async () => {
      const res = await de({ title: 7 }).expect(422)
      expect(res.body.fields['content.title']).toEqual(expect.any(String))
    })

    it('still refuses the default locale for a field it is missing', async () => {
      const res = await request(app.getHttpServer())
        .put(`/api/v1/projects/${slug}/envs/main/documents/landing/other?locale=en`)
        .set('Cookie', cookie)
        .send({ type: 'json', content: {}, schema: 'hero' })
        .expect(422)
      expect(res.body.fields.content ?? res.body.fields['content.title']).toEqual(expect.any(String))
    })

    it('refuses a translation of a key whose default locale does not exist either', async () => {
      // Nothing to merge over, so the translation is measured on its own.
      const res = await request(app.getHttpServer())
        .put(`/api/v1/projects/${slug}/envs/main/documents/landing/orphan?locale=de`)
        .set('Cookie', cookie)
        .send({ type: 'json', content: {}, schema: 'hero' })
        .expect(422)
      expect(res.body.error).toBe('validation_failed')
    })
  })
```

`apps/api/test/publishing.e2e-spec.ts` — publish reads the default locale's *published* body, not its draft:

```ts
  it('refuses a translation whose default locale has not published the field it inherits', async () => {
    // `en` holds a draft with `title` and has never been published; `de` is
    // empty and inherits it. Merged against the draft it is fine; merged
    // against what is live it has no `title` at all, which is what a reader
    // would get.
    const res = await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/envs/main/publish`)
      .set('Cookie', cookie)
      .send({ documents: [{ key: 'landing/hero', locale: 'de' }] })
      .expect(422)
    expect(res.body.fields['documents.0.content'] ?? res.body.fields['documents.0.content.title'])
      .toEqual(expect.any(String))
  })

  it('accepts the pair published together', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/envs/main/publish`)
      .set('Cookie', cookie)
      .send({
        documents: [
          { key: 'landing/hero', locale: 'en' },
          { key: 'landing/hero', locale: 'de' },
        ],
      })
      .expect(200)
  })
```

(build the fixture in that block's `beforeAll`: the two-locale project, the `hero` schema published, `landing/hero` in `en` with `{ title: 'Hello' }` and in `de` with `{}`, neither published.)

`apps/api/test/schemas.e2e-spec.ts` — the validate action reports per locale the same way:

```ts
  it('reports a translation against its resolved body, not its own', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/envs/main/schemas/hero/validate`)
      .set('Cookie', cookie)
      .expect(200)

    const byIdentity = new Map(
      res.body.results.map((r: { key: string; locale: string }) => [`${r.key}@${r.locale}`, r]),
    )
    expect(byIdentity.get('landing/hero@en')).toMatchObject({ valid: true })
    // Empty, and valid: every field of it falls back to `en`.
    expect(byIdentity.get('landing/hero@de')).toMatchObject({ valid: true, fields: {} })
  })
```

- [x] **Step 2: Run to verify failure**

Run: `npm test -w apps/api -- documents.e2e publishing.e2e schemas.e2e`
Expected: the empty `de` save is a 422 for a missing `title`; the paired publish is a 422 for the same reason; the validate action reports `landing/hero@de` invalid.

- [x] **Step 3: Validate the resolved body on a save**

`apps/api/src/documents/documents.service.ts` — the body the schema is measured against, and where it comes from:

```ts
  /**
   * The body a schema has to accept for this write: its own for the default
   * locale, and its own merged over the default locale's for any other.
   *
   * The same rule delivery resolves with (§4.9), through the same function, for
   * the reason `effectiveSchemaOf` is shared: what a reader is served is the
   * merge, so the merge is the thing that either satisfies the schema or does
   * not. Measured on its own, a translation that omits a required field is
   * refused for a hole nobody could ever see — starting a translation is an
   * empty body, and a schema with one `required` field made that impossible —
   * while a translation that *sets* the field to a number is refused either
   * way, because the override is what wins in a merge.
   *
   * The default locale's *current draft*, because this is a save and a save is
   * measured against drafts throughout (§3.1 of the components spec): the two
   * locales of a page move together in one push, and against the published body
   * a translation of an unpublished page could never be saved at all. Publishing
   * asks the same question against what is live.
   *
   * A key with no default-locale document at all merges over nothing, so the
   * translation is measured on its own — which is right: there is no fallback
   * for a reader to receive either.
   */
  private async resolvedBody(
    session: ClientSession,
    ctx: ContentContext,
    key: string,
    locale: string,
    content: unknown,
  ): Promise<unknown> {
    if (locale === ctx.project.defaultLocale) return content

    const base = await this.documents
      .findOne(documentFilter(ctx, key, ctx.project.defaultLocale))
      .select({ currentVersionId: 1 })
      .session(session)
      .exec()
    if (!base?.currentVersionId) return content

    const version = await this.versions
      .findById(base.currentVersionId)
      .select({ content: 1 })
      .session(session)
      .exec()
    if (!version) return content

    return deepMergeWithFallbacks(version.content, content).merged
  }
```

(import `deepMergeWithFallbacks` from `./merge` and `documentFilter` from `./context`.)

`assertBodyValid` takes the key and the locale so it can ask, and measures the resolved body:

```ts
  private async assertBodyValid(
    session: ClientSession,
    ctx: ContentContext,
    parsed: ParsedKey,
    locale: string,
    input: UpsertInput,
    binding: WriteBinding,
  ): Promise<void> {
    if (input.type !== 'json') return

    if (binding.definesSchema !== null) {
      // A schema document is checked by compiling it, and a schema lives in the
      // default locale and nowhere else (§2.1), so there is nothing to resolve.
      …unchanged…
    }

    const effectiveSchema = binding.effectiveSchema
    if (effectiveSchema === null) return

    const body = await this.resolvedBody(session, ctx, parsed.key, locale, input.content)
    const check = await this.schemas.check(ctx, effectiveSchema, 'current', body, {
      session,
      cache: binding.cache,
    })
    …unchanged…
  }
```

and its call site in `writeInSession` (line 361):

```ts
    await this.assertBodyValid(session, ctx, parsed, locale, input, {
      definesSchema,
      effectiveSchema,
      cache,
    })
```

`assertReferences` keeps reading `input.content` and not the merge. The refusals it raises are about the body *this author wrote* — pointing at itself, at an `_index`, at a schema — and reporting one on a field that came from another locale would name a path the author cannot see in their editor, let alone fix. The inherited reference was checked when the default locale's own body was saved. Add that as a sentence to its docblock:

```
   * The body as written, not the merge a translation resolves to: a refusal
   * here names a `$ref` the author put there, and an inherited one was checked
   * when the default locale was saved.
```

- [x] **Step 4: Validate the resolved body on a publish**

`apps/api/src/documents/publishing.service.ts` — the bases, in one query for the batch, and the same merge:

```ts
  /**
   * The default locale's *published* body for every translated document in the
   * batch, by key.
   *
   * What is live, because that is what a reader merging over it will get: a
   * translation published over an unpublished default locale would go live with
   * a hole exactly where the fallback was supposed to be. One query for the
   * whole batch, like every other read here — a release of two hundred
   * translations must not be two hundred round trips inside the transaction.
   */
  private async publishedBases(
    ctx: ContentContext,
    documents: DocumentDocument[],
    session: ClientSession,
  ): Promise<Map<string, unknown>> {
    const defaultLocale = ctx.project.defaultLocale
    const keys = [
      ...new Set(
        documents.filter((doc) => doc.locale !== defaultLocale).map((doc) => doc.key),
      ),
    ]
    if (keys.length === 0) return new Map()

    const rows = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        deletedAt: null,
        key: { $in: keys },
        locale: defaultLocale,
      })
      .select({ key: 1, publishedVersionId: 1 })
      .session(session)
      .lean<{ key: string; publishedVersionId?: Types.ObjectId | null }[]>()
      .exec()

    const ids = rows
      .map((row) => row.publishedVersionId)
      .filter((id): id is Types.ObjectId => id !== null && id !== undefined)
    const versions = ids.length
      ? await this.versions
          .find({ _id: { $in: ids } })
          .select({ content: 1 })
          .session(session)
          .lean<{ _id: Types.ObjectId; content?: unknown }[]>()
          .exec()
      : []
    const contentById = new Map(versions.map((version) => [String(version._id), version.content]))

    const bases = new Map<string, unknown>()
    for (const row of rows) {
      if (!row.publishedVersionId) continue
      bases.set(row.key, contentById.get(String(row.publishedVersionId)))
    }
    return bases
  }
```

In `assertPublishable`, before the loop (beside `alsoPublishing`):

```ts
    const bases = await this.publishedBases(ctx, publishable, session)
    // The batch's own documents by identity, so a page and its translation
    // published together are one decision: the base is the body this very call
    // is about to make live, exactly as `alsoPublishing` treats the schemas it
    // is publishing. Without it, publishing the pair in one action would be
    // refused for a field the same action was supplying.
    const batchByIdentity = new Map(
      documents.map((document) => [identityOf(document.key, document.locale), document]),
    )
```

and inside the loop, after `effectiveSchema` is settled and before the `check` (replacing the `content` argument on lines 480 and 508):

```ts
      // What a reader will be served: the default locale's body with this
      // locale's over it (§4.9). The default locale is its own body.
      const inBatch = batchByIdentity.get(identityOf(document.key, ctx.project.defaultLocale))
      const base =
        inBatch?.currentVersionId !== null && inBatch?.currentVersionId !== undefined
          ? contentOf.get(String(inBatch.currentVersionId))
          : bases.get(document.key)
      const body =
        document.locale === ctx.project.defaultLocale
          ? content
          : deepMergeWithFallbacks(base, content).merged

      const check = await this.schemas.check(ctx, effectiveSchema, 'published', body, {
        session,
        cache,
        alsoPublishing,
      })
```

and the reference walk below it reads the same body — a reference a translation inherits is one delivery will inline, so it has to have a live target:

```ts
      for (const reference of collectReferences(body)) {
```

(import `deepMergeWithFallbacks` from `./merge`.)

- [x] **Step 5: Report per locale the same way**

`apps/api/src/schemas/schema-validation.service.ts` — the bases for the report, in the mode asked for:

```ts
  /**
   * The default locale's body for each key, in the mode being reported on.
   *
   * The same resolution a save and a publish use, because this action exists to
   * tell an author what those two would say: a report that measured a
   * translation on its own would list every translation of every document as
   * broken the moment a schema gained a required field.
   */
  private async basesOf(
    ctx: ContentContext,
    keys: string[],
    mode: SchemaMode,
  ): Promise<Map<string, unknown>> {
    if (keys.length === 0) return new Map()

    const rows = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        deletedAt: null,
        type: 'json',
        key: { $in: keys },
        locale: ctx.project.defaultLocale,
      })
      .select({ key: 1, currentVersionId: 1, publishedVersionId: 1 })
      .lean<{ key: string; currentVersionId?: IdOrNull; publishedVersionId?: IdOrNull }[]>()
      .exec()

    const idOf = (row: { currentVersionId?: IdOrNull; publishedVersionId?: IdOrNull }) =>
      mode === 'published' ? row.publishedVersionId : row.currentVersionId
    const ids = rows.map(idOf).filter((id): id is Types.ObjectId => id !== null && id !== undefined)
    const versions = ids.length
      ? await this.versions
          .find({ _id: { $in: ids } })
          .select({ content: 1 })
          .lean<{ _id: Types.ObjectId; content?: unknown }[]>()
          .exec()
      : []
    const contentById = new Map(versions.map((version) => [String(version._id), version.content]))

    const bases = new Map<string, unknown>()
    for (const row of rows) {
      const id = idOf(row)
      if (id) bases.set(row.key, contentById.get(String(id)))
    }
    return bases
  }
```

and `validateAll`'s loop (lines 115–129):

```ts
    const bound = await this.boundTo(ctx, name)
    const contents = await this.contentsOf(bound, mode)
    const defaultLocale = ctx.project.defaultLocale
    const bases = await this.basesOf(
      ctx,
      [...new Set(bound.filter((row) => row.locale !== defaultLocale).map((row) => row.key))],
      mode,
    )

    const results: ValidateResult[] = []
    for (const document of bound) {
      const versionId =
        mode === 'published' ? document.publishedVersionId : document.currentVersionId
      // Nothing live to check: a draft nobody has published is not something
      // `published` mode has an opinion about.
      if (!versionId) continue
      const content = contents.get(String(versionId))
      // The body a reader would be served, exactly as a save and a publish
      // measure it (§4.9): the default locale's own, and any other locale's
      // merged over it.
      const body =
        document.locale === defaultLocale
          ? content
          : deepMergeWithFallbacks(bases.get(document.key), content).merged
      const fields = validateBody(compiled.validate, body)
      results.push({
        key: document.key,
        locale: document.locale,
        valid: fields === null,
        fields: fields ?? {},
      })
    }
    return { results }
```

(import `deepMergeWithFallbacks` from `../documents/merge`.)

- [x] **Step 6: Say so in the three route descriptions and the view**

`documents.controller.ts` `PUT` — append: `'A translation is measured against the body a reader will get: this locale’s fields merged over the default locale’s current draft, which is how delivery resolves it. So an empty translation of a page with a required field is accepted, and one that sets that field to the wrong type is not.'`

`publishing.controller.ts` `publish` — append: `'A translation is measured against its resolved body — this locale’s fields over the default locale’s *published* ones — so publishing a translation over an unpublished default locale is refused rather than serving a hole. Publishing the pair in one call is one decision and is accepted.'`

`schemas.controller.ts` `validate` — append: `'A translation is reported against its resolved body, exactly as a save and a publish measure it, so an untranslated field is not a failure.'`

`apps/api/src/schemas/views.schema.ts` — the `ValidateResult` description gains: `'For a locale other than the project’s default, `fields` describes the resolved body — this locale merged over the default’s — because that is what a reader receives.'`

- [x] **Step 7: Amend both specs**

`docs/superpowers/specs/2026-09-09-quillet-cms-design.md` §4.9, after the numbered list and before the example:

```
**Validation follows the same resolution.** A document bound to a schema is measured
against the body a reader would receive, not against the row: the default locale's own
body, and any other locale's merged over it by step 3 above. A save merges over the
default locale's current draft (drafts move together in one push) and a publish over its
published body (that is what a reader will actually be served); `POST …/schemas/{name}/validate`
reports each locale the same way, in the mode it was asked for. Without this, a schema with a
single `required` field made translating impossible: starting a translation is an empty
body, and every field of it falls back.
```

`docs/superpowers/specs/2026-09-11-quillet-components-design.md` §3.1 — the first two table rows gain "for a locale other than the project's default, the body validated is this locale's merged over the default locale's (current version on a save, published version on a publish), because that is what §4.9 serves", and the paragraph under the table gains a sentence: "A translation is validated against its resolved body for the same reason the binding is read from the current folder settings on every surface — the thing the schema describes is the thing a reader receives."

> Note for the executor: the controller's decision names "components spec §4 (validation)". Validation is **§3** in that document (§4 is References). The amendment goes in §3.1, where the rule actually lives.

- [x] **Step 8: Regenerate, run, commit**

Run: `npm run openapi && npm run api:types && npm test -w apps/api && npm run lint`

```bash
git add apps/api/src/documents apps/api/src/schemas apps/api/test/documents.e2e-spec.ts apps/api/test/publishing.e2e-spec.ts apps/api/test/schemas.e2e-spec.ts openapi.json apps/dashboard/src/api/schema.d.ts docs/superpowers/specs
git commit -m "fix(api): validate a translation against the body a reader will get

A translation is served merged over the default locale and was validated on its
own, so a schema with one required field made translating impossible: starting
a translation is an empty body, and every field of it falls back. Saves now
merge over the default locale's draft, publishes over its published body, and
the validate action reports each locale the same way."
```

---

> **Tasks 6–11 did not run.** The controller cut them from this branch on 2026-09-11 and
> parked them for a later API plan: Quillet 15 (observability, shutdown, readiness) and
> Quillet 16 (test hardening and tooling) are still In development, and nothing on this
> branch documents them.

### Task 6: Quillet 15 — an observable request

Four logging defects: no record that a request happened at all, one refusal logged twice at two severities, a filter that writes to a response already on the wire, and a 429 message written for one surface and served by two. Ruling 11.

**Files:**
- Create: `apps/api/src/common/logging/access-log.middleware.ts`
- Modify: `apps/api/src/app.module.ts:56-69`, `apps/api/src/common/errors/field-error.filter.ts:97-135`, `apps/api/src/auth/guards/rate-limit.guard.ts:17-47,99-112`, `apps/api/src/auth/rate-limit.ts`, `apps/api/src/delivery/guards/delivery-rate-limit.guard.ts:16-20`
- Test: `apps/api/test/logging.e2e-spec.ts`, `apps/api/test/auth-rate-limit.e2e-spec.ts`, `apps/api/test/delivery.e2e-spec.ts`

**Interfaces:**
- Produces: `AccessLogMiddleware` from `common/logging/access-log.middleware.ts`; `RateLimitOptions.refusal: (config: AppConfig) => string`; `windowInWords(ms)` from `auth/rate-limit.ts`.
- Consumes: `requestContext` from `request-id.middleware.ts` (already exists) — the access line is written inside it, so it carries the request id like every other line.
- Interacts with Task 3: `PublishingService` logs its own `error` line naming the dangling document *before* raising the 500; the filter's new `warn` is a second, shorter line and that is intended — the detail is in the first.

- [ ] **Step 1: Write the failing tests**

`apps/api/test/logging.e2e-spec.ts` — the probe controller in that file already has `/probe/log`, `/probe/fields`, `/probe/boom` and `/probe/deliberate-500`:

```ts
  it('writes one access line per request, with the id, the status and a duration', async () => {
    lines = []
    const res = await request(app.getHttpServer()).get('/probe/log').expect(200)

    const access = records().filter((r) => r.context === 'Request')
    expect(access).toHaveLength(1)
    expect(access[0]).toMatchObject({
      level: 'info',
      requestId: res.headers['x-request-id'],
    })
    expect(access[0].message).toMatch(/^GET \/probe\/log 200 \d+(\.\d+)?ms$/)
  })

  it('writes an access line for a failure too, with the status it answered', async () => {
    lines = []
    await request(app.getHttpServer()).get('/probe/fields').expect(422)
    const access = records().filter((r) => r.context === 'Request')
    expect(access).toHaveLength(1)
    expect(access[0].message).toMatch(/^GET \/probe\/fields 422 /)
  })

  it('leaves the query string out of the access line', async () => {
    lines = []
    await request(app.getHttpServer()).get('/probe/log?secret=hunter2').expect(200)
    const access = records().filter((r) => r.context === 'Request')
    expect(access[0].message).not.toContain('hunter2')
  })

  /**
   * A 5xx somebody chose is not an incident. Logging it at `error` with a
   * stack, on top of the line the thrower had already written, turned every
   * rate-limited request into an alert about an unhandled exception.
   */
  it('logs a deliberate 5xx once, at warn, without a stack', async () => {
    lines = []
    await request(app.getHttpServer()).get('/probe/deliberate-500').expect(500)

    const filter = records().filter((r) => r.context === 'FieldErrorFilter')
    expect(filter).toHaveLength(1)
    expect(filter[0].level).toBe('warn')
    expect(filter[0]).not.toHaveProperty('stack')
  })

  it('still logs an unexpected throw at error, with its stack', async () => {
    lines = []
    await request(app.getHttpServer()).get('/probe/boom').expect(500)

    const filter = records().filter((r) => r.context === 'FieldErrorFilter')
    expect(filter).toHaveLength(1)
    expect(filter[0].level).toBe('error')
    expect(filter[0].stack).toContain('refused the write')
  })
```

and a probe that answers and *then* throws, added to `ProbeController` in the same file:

```ts
  /**
   * A handler that has already written to the socket and then fails. Nothing
   * shipped does this yet; the filter has to survive one that does, because the
   * alternative is `ERR_HTTP_HEADERS_SENT` in the log and a truncated body
   * behind a 200 status line.
   */
  @Get('half-written')
  halfWritten(@Res() res: Response): void {
    res.status(200)
    res.write('{"partial":')
    throw new Error('fell over mid-answer')
  }
```

```ts
  it('does not try to replace a response already on the wire', async () => {
    lines = []
    await request(app.getHttpServer())
      .get('/probe/half-written')
      .catch(() => undefined)

    const filter = records().filter((r) => r.context === 'FieldErrorFilter')
    expect(filter).toHaveLength(1)
    expect(filter[0].level).toBe('error')
    // The give-away of the bug this guards: Express's own complaint.
    expect(lines.join('\n')).not.toContain('ERR_HTTP_HEADERS_SENT')
  })
```

`apps/api/test/auth-rate-limit.e2e-spec.ts` — the refusal says the surface's own window:

```ts
  it('says how long the auth window is, in the auth budget’s own words', async () => {
    const fresh = await withTestApp({
      env: { AUTH_RATE_LIMIT: '1', AUTH_RATE_LIMIT_WINDOW_MS: '120000' },
    })
    try {
      const login = () =>
        request(fresh.app.getHttpServer())
          .post('/api/v1/auth/login')
          .send({ email: 'nobody@example.com', password: PASSWORD })
      await login()
      const res = await login().expect(429)
      expect(res.body).toEqual({
        error: 'rate_limited',
        message: 'Too many attempts. Try again in 2 minutes.',
      })
    } finally {
      await fresh.close()
    }
  })
```

`apps/api/test/delivery.e2e-spec.ts` — and the delivery budget says something true of a delivery read:

```ts
  it('refuses a key over its budget in words about reads, not about attempts', async () => {
    const fresh = await withTestApp({
      env: { DELIVERY_RATE_LIMIT: '1', DELIVERY_RATE_LIMIT_WINDOW_MS: '30000' },
    })
    try {
      // …mint a delivery key against a project in this app, then read twice…
      const res = await read(fresh).expect(429)
      expect(res.body).toEqual({
        error: 'rate_limited',
        message: 'Too many requests for this key. Try again in 30 seconds.',
      })
    } finally {
      await fresh.close()
    }
  })
```

(build the project, the delivery key and the published document in that block the way `delivery.e2e-spec.ts` already does; only the assertion above is new.)

- [ ] **Step 2: Run to verify failure**

Run: `npm test -w apps/api -- logging.e2e auth-rate-limit delivery.e2e`
Expected: no `Request` lines at all; the deliberate 500 logs at `error` with a stack; `/probe/half-written` produces an `ERR_HTTP_HEADERS_SENT` line; both rate-limit tests get "Too many attempts. Try again in a minute."

- [ ] **Step 3: One line per completed request**

Create `apps/api/src/common/logging/access-log.middleware.ts`:

```ts
import { Injectable, Logger, type NestMiddleware } from '@nestjs/common'
import type { NextFunction, Request, Response } from 'express'

/**
 * One `info` line per completed request: what was asked, what was answered, and
 * how long it took.
 *
 * Without it the log held only the lines a handler chose to write, so a request
 * that succeeded left no trace at all — "did the deploy take traffic", "which
 * route is slow", "what happened at 14:02" were questions with no data behind
 * them, in a system whose §12.3 promise is structured logs. One line, not two:
 * a start line doubles the volume and says nothing a finish line does not.
 *
 * `finish` *and* `close`, behind one flag. `finish` fires when the answer is
 * fully written; `close` fires when the socket ends, including for a client
 * that hung up mid-answer — the request that vanished from the log because
 * nobody was listening is exactly the one worth knowing about.
 *
 * The path without its query string. A `?cursor=` or an `?at=` is not worth the
 * width, and a query string is where a credential most often ends up by
 * accident. The path itself is left whole rather than reduced to a route
 * pattern: `req.route` is not reliably set by the time these events fire, and a
 * line naming a document key is more useful than one naming `/documents/*key`.
 */
@Injectable()
export class AccessLogMiddleware implements NestMiddleware {
  private readonly logger = new Logger('Request')

  use(req: Request, res: Response, next: NextFunction) {
    const started = process.hrtime.bigint()
    let logged = false

    const write = () => {
      if (logged) return
      logged = true
      const ms = Number(process.hrtime.bigint() - started) / 1e6
      const path = req.originalUrl.split('?')[0]
      // `writableEnded` is false when the socket closed before the answer was
      // finished, which is a client that hung up rather than a status we chose.
      const outcome = res.writableEnded ? String(res.statusCode) : 'aborted'
      this.logger.log(`${req.method} ${path} ${outcome} ${ms.toFixed(1)}ms`)
    }

    res.on('finish', write)
    res.on('close', write)
    next()
  }
}
```

`apps/api/src/app.module.ts` — third in the chain, and the comment says why:

```ts
    // In this order: the request id has to exist before anything can log under
    // it; the access line is registered inside that context, so its `finish`
    // listener carries the same id; and a body the parser refuses is logged and
    // answered under the id of the request that sent it.
    consumer
      .apply(RequestIdMiddleware, AccessLogMiddleware, JsonBodyMiddleware)
      .forRoutes({ path: '*path', method: RequestMethod.ALL })
```

(`AsyncLocalStorage` propagates into a listener registered inside `requestContext.run`, which is what puts the id on the line.)

- [ ] **Step 4: Log a deliberate 5xx once, and never write to a sent response**

`apps/api/src/common/errors/field-error.filter.ts`:

```ts
  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>()

    // A response already on the wire cannot be replaced. A handler that threw
    // after writing — a `@Res()` route that answered and then failed — would
    // otherwise make Express log `ERR_HTTP_HEADERS_SENT` and leave the caller
    // with a truncated body behind a status line that says everything is fine.
    // There is nothing to answer with, so the failure is recorded and the
    // socket is closed.
    if (res.headersSent) {
      this.report(exception)
      res.end()
      return
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus()
      const body = exception.getResponse()
      // A 5xx somebody chose is worth a line and is not an incident: the
      // thrower picked the status and the body, and usually logged the detail
      // itself — the rate-limit guard names the counter it could not read, and
      // publishing names the document whose version is missing. A second line
      // at `error`, with the stack of the `throw` that carried out the
      // decision, turned every one of those into an alert. `warn`, once.
      if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
        this.logger.warn(`Answered ${status}: ${describeRefusal(body, status)}`)
      }
      res.status(status).json(asEnvelope(status, body))
      return
    }
    …unchanged…
  }

  /**
   * Anything that is *not* an `HttpException` is a bug or an outage: nobody
   * chose it, nobody logged it, and the stack is the only thing that says where
   * it came from. `error`, with the stack, under the failing request's id.
   */
  private report(exception: unknown) {
    const stack =
      exception instanceof Error
        ? (exception.stack ?? `${exception.name}: ${exception.message}`)
        : String(exception)
    // Two arguments only: Nest's `Logger` appends its own context, which the
    // JSON logger then reads off the end.
    this.logger.error('Unhandled exception', stack)
  }
```

and beside `asEnvelope`:

```ts
/** The message a deliberate 5xx carried, for the one line that records it. */
function describeRefusal(body: string | object, status: number): string {
  if (typeof body === 'string') return body
  const { message } = body as { message?: unknown }
  return typeof message === 'string' ? message : codeFor(status)
}
```

- [ ] **Step 5: One refusal per surface, in that surface's words**

`apps/api/src/auth/rate-limit.ts` — the words for a window, once:

```ts
/**
 * A window as a person would say it: "a minute", "30 seconds", "2 minutes".
 *
 * Both budgets are configurable, and both refusals used to say "in a minute"
 * whatever the operator had set — so an installation with a five-minute auth
 * window told people to come back in sixty seconds and refused them again.
 */
export function windowInWords(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds} seconds`
  const minutes = Math.round(seconds / 60)
  return minutes === 1 ? 'a minute' : `${minutes} minutes`
}
```

`apps/api/src/auth/guards/rate-limit.guard.ts` — the message belongs to the budget:

```ts
export type RateLimitOptions = {
  /** … unchanged … */
  keyOf: (req: Request, context: ExecutionContext) => string
  limit: (config: AppConfig) => number
  windowMs: (config: AppConfig) => number
  /**
   * What a caller over the line is told.
   *
   * Per budget, because the two surfaces are refusing different people for
   * different reasons: one is a person mistyping a password, the other is a
   * program reading published content. "Too many attempts" is wrong for the
   * second in both nouns, and both budgets' windows are configurable, so the
   * duration has to come from the configuration rather than from the sentence.
   */
  refusal: (config: AppConfig) => string
}

const AUTH_BUDGET: RateLimitOptions = {
  keyOf: (req, context) =>
    `${context.getClass().name}.${context.getHandler().name}:${req.ip ?? 'unknown'}`,
  limit: (config) => config.authRateLimit,
  windowMs: (config) => config.authRateLimitWindowMs,
  refusal: (config) =>
    `Too many attempts. Try again in ${windowInWords(config.authRateLimitWindowMs)}.`,
}
```

and in `canActivate`:

```ts
    if (hits > this.options.limit(config)) {
      throw new HttpException(
        { error: 'rate_limited', message: this.options.refusal(config) },
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }
```

(delete the `TOO_MANY` constant.)

`apps/api/src/delivery/guards/delivery-rate-limit.guard.ts`:

```ts
export const DeliveryRateLimitGuard = RateLimitGuard.with({
  keyOf: (req) => `delivery:${deliveryOf(req).keyId}`,
  limit: (config) => config.deliveryRateLimit,
  windowMs: (config) => config.deliveryRateLimitWindowMs,
  // About the key, because the key is what is counted, and about requests
  // rather than attempts: the caller is a site rendering pages, not somebody
  // guessing a password.
  refusal: (config) =>
    `Too many requests for this key. Try again in ${windowInWords(config.deliveryRateLimitWindowMs)}.`,
})
```

The guard's own `warn` on an unreadable counter (line 135) stays exactly as it is: it names the counter and the reason, which is the line an operator needs, and it is now the only one that request produces.

- [ ] **Step 6: Run and commit**

Run: `npm test -w apps/api && npm run lint && npm run openapi`
Expected: green, and `openapi.json` unchanged (no route, body or description moved).

```bash
git add apps/api/src/common/logging/access-log.middleware.ts apps/api/src/app.module.ts apps/api/test/logging.e2e-spec.ts
git commit -m "feat(api): write one access line per request

The log held only what a handler chose to write, so a request that succeeded
left no trace and 'which route is slow' had no data behind it. One info line on
finish or close, under the request's own id, with the query string left off."

git add apps/api/src/common/errors/field-error.filter.ts apps/api/test/logging.e2e-spec.ts
git commit -m "fix(api): log a deliberate 5xx once, and never answer a sent response

A 503 from the rate-limit guard produced two lines - the guard's warn naming
the counter, and the filter's error with the stack of the throw that carried
out the decision - so every one of them read as an unhandled exception. The
filter also wrote over responses already on the wire, which Express reports as
ERR_HTTP_HEADERS_SENT and a caller sees as a truncated body behind a 200."

git add apps/api/src/auth apps/api/src/delivery/guards/delivery-rate-limit.guard.ts apps/api/test/auth-rate-limit.e2e-spec.ts apps/api/test/delivery.e2e-spec.ts
git commit -m "fix(api): refuse each surface in its own words, with its own window

One message served both budgets: a site whose delivery key was over its limit
was told it had made too many attempts and to try again in a minute, when the
window is configurable and its own. The refusal now belongs to the budget."
```

---

### Task 7: Quillet 15 — stopping, and saying whether to send traffic

Rulings 12 and 13. The teardown ran twice on a second signal, spent an unbounded amount of time after its own grace period, and always exited 0; readiness could block on an unreachable Redis; a sign-out dropped every cookie on the response; and a push announced itself inside a retry loop.

**Files:**
- Modify: `apps/api/src/app/lifecycle.ts:101-177`, `apps/api/src/db/redis.module.ts`, `apps/api/src/health/health.controller.ts:1-18,82-104`, `apps/api/src/auth/auth.controller.ts:122-130`, `apps/api/src/sync/sync.service.ts:230-252`, `apps/api/test/setup.ts` (expose the readiness client), `apps/api/test/global-setup.ts`
- Test: `apps/api/test/shutdown.spec.ts`, `apps/api/test/health.e2e-spec.ts`, `apps/api/test/auth.e2e-spec.ts`

**Interfaces:**
- Produces: `READINESS_REDIS` symbol from `db/redis.module.ts`; `ShutdownService.beginShutdown(signal?): Promise<boolean>` (the boolean is whether the drain finished); `TestApp.readinessRedis: Redis`.
- Consumes: nothing from other tasks.
- Note for every other task's tests: `withTestApp` now boots **two** Redis clients per application. `harness.redis` is still the app-wide one (sessions, rate limits, the delivery cache); `harness.readinessRedis` is the probe's.

- [ ] **Step 1: Write the failing tests**

`apps/api/test/shutdown.spec.ts` — the claim that has never been tested, plus the two decisions:

```ts
  /**
   * "Stops accepting new connections" was asserted nowhere: every test here
   * drove `beginShutdown()` and then made a request over a connection supertest
   * had already opened, which a draining server answers by design. A *new* TCP
   * connection is the thing that has to be refused, and only a raw socket can
   * ask for one.
   */
  it('refuses a new connection once the drain has begun', async () => {
    const draining = await withTestApp()
    try {
      const address = draining.app.getHttpServer().address() as AddressInfo
      // Connectable before, so the refusal below is the shutdown and not the
      // port never having been open.
      await expect(connect(address.port)).resolves.toBeUndefined()

      await draining.app.get(ShutdownService).beginShutdown('SIGTERM')

      await expect(connect(address.port)).rejects.toMatchObject({
        code: expect.stringMatching(/ECONNREFUSED|ECONNRESET/),
      })
    } finally {
      await draining.close()
    }
  })
```

with a helper at the top of the file:

```ts
/** Opens a TCP connection and closes it, or rejects with the socket's error. */
function connect(port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ port, host: '127.0.0.1' })
    socket.once('connect', () => {
      socket.destroy()
      resolve()
    })
    socket.once('error', reject)
  })
}
```

(`createConnection` from `node:net`, `AddressInfo` from `node:net`, `ShutdownService` is already imported.)

```ts
  it('reports whether the drain finished, so the caller can choose an exit code', async () => {
    const quick = await withTestApp({ controllers: [SlowController], env: { SHUTDOWN_GRACE_MS: '50' } })
    try {
      const slow = inFlight(quick.app, '/__test/slow')
      await settle()
      // The route holds the request for 300ms and the grace is 50ms.
      await expect(quick.app.get(ShutdownService).beginShutdown('SIGTERM')).resolves.toBe(false)
      await slow.catch(() => undefined)
    } finally {
      await quick.close()
    }
  })

  it('reports true when nothing was in flight', async () => {
    const idle = await withTestApp()
    try {
      await expect(idle.app.get(ShutdownService).beginShutdown('SIGTERM')).resolves.toBe(true)
    } finally {
      await idle.close()
    }
  })

  it('answers one drain to a second signal rather than starting another', async () => {
    const twice = await withTestApp()
    try {
      const shutdown = twice.app.get(ShutdownService)
      const [first, second] = await Promise.all([
        shutdown.beginShutdown('SIGTERM'),
        shutdown.beginShutdown('SIGINT'),
      ])
      expect([first, second]).toEqual([true, true])
    } finally {
      await twice.close()
    }
  })
```

`apps/api/test/health.e2e-spec.ts` — the Mongo branch, and the probe's own Redis client:

```ts
  /**
   * The `degraded` branch for Mongo has never run: only Redis was ever taken
   * down. `readyState` is what the probe reads, so it is what the test moves —
   * closing the connection instead would take the rest of the suite with it.
   */
  it('reports degraded when mongo is not connected', async () => {
    const connection = app.get<Connection>(getConnectionToken())
    const real = Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(connection) as object,
      'readyState',
    )
    Object.defineProperty(connection, 'readyState', { get: () => 0, configurable: true })
    try {
      const res = await request(app.getHttpServer()).get('/readyz').expect(503)
      expect(res.body).toEqual({ status: 'degraded', mongo: 'down', redis: 'up' })
    } finally {
      delete (connection as unknown as Record<string, unknown>).readyState
      expect(real).toBeDefined()
    }
  })

  it('answers rather than hanging when the probe’s redis is unreachable', async () => {
    await takeDown(harness!.readinessRedis)
    try {
      const started = Date.now()
      const res = await request(app.getHttpServer()).get('/readyz').expect(503)
      expect(res.body).toMatchObject({ status: 'degraded', redis: 'down' })
      // The race, not the driver's own patience: without it an unreachable
      // Redis leaves the probe queued until the caller's timeout fires.
      expect(Date.now() - started).toBeLessThan(2000)
    } finally {
      harness!.readinessRedis.connect().catch(() => undefined)
    }
  })
```

(rename the file's existing `takeRedisDown` to `takeDown(client: Redis)` so both clients can be taken down by it, and point the existing "redis down" test at `harness.readinessRedis` — the probe reads that one now. The app-wide client is still `harness.redis` and is still what the rate-limit and cache suites use.)

`apps/api/test/auth.e2e-spec.ts`:

```ts
  it('expires the session cookie without dropping any other Set-Cookie on the response', async () => {
    const { cookie } = await registerAndLogin(app)
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Cookie', cookie)
      .expect(204)

    const set = res.headers['set-cookie'] as unknown as string[]
    // Exactly one instruction about the session cookie, and it expires it.
    const session = set.filter((value) => value.startsWith('quillet_session='))
    expect(session).toHaveLength(1)
    expect(session[0]).toMatch(/Expires=Thu, 01 Jan 1970|Max-Age=0/)
  })
```

(use whatever `SESSION_COOKIE` actually is — import it from `../src/auth/session.cookie` rather than hardcoding the string.)

- [ ] **Step 2: Run to verify failure**

Run: `npm test -w apps/api -- shutdown health.e2e auth.e2e`
Expected: `beginShutdown` resolves `undefined`, not a boolean; the raw-socket test fails to compile until `connect` exists and then passes or fails depending on `closeIdleConnections` — read the result carefully, the assertion is about a *new* connection; the Mongo branch is untested and passes only once written; the readiness client does not exist.

- [ ] **Step 3: One guarded teardown, bounded by one grace**

`apps/api/src/app/lifecycle.ts` — `drain` reports, and `beginShutdown` passes it on:

```ts
  /**
   * Steps 1 to 3, once. A second `SIGTERM` — or the `SIGINT` a terminal sends
   * after it — joins the drain already running rather than starting another.
   *
   * Resolves `true` when every in-flight request finished inside the grace and
   * `false` when the wait timed out, because the caller has to choose an exit
   * code and "we dropped requests on the floor" is not a clean stop.
   */
  beginShutdown(signal?: string): Promise<boolean> {
    if (this.draining) return this.draining
    this.shuttingDown = true
    this.logger.log(
      `Shutdown started${signal ? ` on ${signal}` : ''}: /readyz now answers 503, ` +
        `${this.inFlight} request(s) in flight`,
    )
    this.draining = this.drain()
    return this.draining
  }
```

```ts
  private draining: Promise<boolean> | undefined
```

```ts
  private async drain(): Promise<boolean> {
    this.stopAccepting()

    const graceMs = this.config.get().shutdownGraceMs
    const started = Date.now()
    const finished = await this.waitForInFlight(graceMs)
    const elapsed = Date.now() - started

    if (finished) {
      this.logger.log(`Drained: every in-flight request finished after ${elapsed}ms`)
    } else {
      this.logger.warn(
        `Drain timed out: ${this.inFlight} request(s) still in flight after ${graceMs}ms, ` +
          'closing anyway',
      )
    }
    return finished
  }
```

and the handlers become one guarded teardown with one budget:

```ts
/**
 * Wires `SIGTERM` and `SIGINT` to the sequence above, once between them.
 *
 * `once` *per signal* was two listeners and therefore two teardowns: a SIGTERM
 * followed by the SIGINT a terminal sends when somebody presses Ctrl-C again
 * ran `app.close()` twice and `process.exit` twice, the second of them
 * frequently in the middle of the first's dependency close. One flag across
 * both signals is what "a second signal means hurry up" actually looks like.
 *
 * `process.exit` at the end rather than letting the loop empty on its own,
 * because a single leaked handle anywhere in the dependency tree would turn a
 * clean stop into a hang the orchestrator has to `SIGKILL`.
 */
export function installSignalHandlers(app: INestApplication): void {
  const shutdown = app.get(ShutdownService)
  const config = app.get(ConfigService)
  let started = false

  for (const signal of GRACEFUL_SIGNALS) {
    process.on(signal, () => {
      if (started) return
      started = true
      void teardown(app, shutdown, config.get().shutdownGraceMs, signal)
    })
  }
}

/**
 * The whole stop, inside one budget.
 *
 * `SHUTDOWN_GRACE_MS` used to bound the drain alone, and `app.close()` ran
 * after it with no bound at all — so a Mongo or Redis close that hung added its
 * own unbounded wait, and an orchestrator that had promised the pod thirty
 * seconds `SIGKILL`ed it mid-close. The grace is the budget for the sequence:
 * the drain spends what it needs, and the dependency close races whatever is
 * left.
 *
 * Exit 0 on a clean drain and 1 on a timed-out one. An instance that cut
 * requests off did not stop cleanly, and an orchestrator reading the exit code
 * is entitled to be told which of the two happened.
 */
async function teardown(
  app: INestApplication,
  shutdown: ShutdownService,
  graceMs: number,
  signal: string,
): Promise<void> {
  const started = Date.now()
  const drained = await shutdown.beginShutdown(signal)
  const left = Math.max(0, graceMs - (Date.now() - started))
  // Closes Mongo and Redis, then fires `onApplicationShutdown`.
  await Promise.race([app.close(), delay(left)])
  process.exit(drained ? 0 : 1)
}

/** Resolves after `ms`, without keeping the event loop alive waiting for it. */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms).unref()
  })
}
```

`main.ts` needs no change: `installSignalHandlers(app)` reads `ConfigService` off the application itself.

- [ ] **Step 4: A Redis client for the probe, and a bound on the probe**

`apps/api/src/db/redis.module.ts`:

```ts
export const REDIS = Symbol('REDIS')

/**
 * A second client, for the readiness probe and nothing else.
 *
 * `maxRetriesPerRequest: 1` was applied to the *shared* client so that a
 * readiness `ping()` would reject rather than queue — which bought the probe an
 * answer at the cost of every session lookup, rate-limit counter and cache read
 * in the process failing on the second attempt of a reconnect that would have
 * succeeded. The two want opposite things: the application wants commands held
 * until the connection comes back, and the probe wants an answer now. So they
 * get a connection each.
 */
export const READINESS_REDIS = Symbol('READINESS_REDIS')

@Global()
@Module({
  providers: [
    {
      provide: REDIS,
      inject: [ConfigService],
      // The driver's defaults: commands queue while it reconnects, which is
      // what a request mid-failover should do rather than fail.
      useFactory: (config: ConfigService) => new Redis(config.get().redisUrl),
    },
    {
      provide: READINESS_REDIS,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new Redis(config.get().redisUrl, { maxRetriesPerRequest: 1 }),
    },
  ],
  exports: [REDIS, READINESS_REDIS],
})
export class RedisModule implements OnModuleDestroy {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(READINESS_REDIS) private readonly readiness: Redis,
  ) {}

  async onModuleDestroy() {
    // `quit()` is a command, so it only lands on a live connection — on a
    // client that is still retrying it would queue and never settle. Waiting
    // for it when we can, and always following with `disconnect()`, releases
    // the socket in both cases so the process can exit.
    for (const client of [this.redis, this.readiness]) {
      if (client.status === 'ready') await client.quit().catch(() => undefined)
      client.disconnect()
    }
  }
}
```

(`lazyConnect: false` is the default and was always redundant; dropping it is part of saying what is actually configured.)

`apps/api/src/health/health.controller.ts` — inject the probe's client and race it:

```ts
/**
 * How long readiness waits for Redis before calling it down.
 *
 * A probe that can block is not a probe: whatever fires instead is the
 * kubelet's own timeout, and until it does the request holds a connection on an
 * instance that is trying to say it is unhealthy. A second is far past a
 * healthy round trip and far short of any probe timeout worth configuring.
 */
const READINESS_TIMEOUT_MS = 1000
```

```ts
  constructor(
    @InjectConnection() private readonly mongo: Connection,
    @Inject(READINESS_REDIS) private readonly redis: Redis,
    private readonly shutdown: ShutdownService,
  ) {}
```

```ts
    const mongo = this.mongo.readyState === 1 ? 'up' : 'down'
    const redis = await Promise.race([
      this.redis
        .ping()
        .then(() => 'up' as const)
        .catch(() => 'down' as const),
      // Unreferenced, so a probe that answered through the ping does not hold
      // the loop open waiting for a timer it no longer needs.
      new Promise<'down'>((resolve) => {
        setTimeout(() => resolve('down'), READINESS_TIMEOUT_MS).unref()
      }),
    ])
    const ok = mongo === 'up' && redis === 'up'
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', mongo, redis })
```

(the shutting-down branch above it still reads `this.redis.status` without dialling, which is right and unchanged.)

`apps/api/test/setup.ts` — expose it, so a suite can take the probe's connection down:

```ts
export type TestApp = {
  app: INestApplication
  /** The application's own client: sessions, rate limits, the delivery cache. */
  redis: Redis
  /** The readiness probe's. Separate connection, separate retry policy. */
  readinessRedis: Redis
  close: () => Promise<void>
}
```

```ts
    const redis = booted.get<Redis>(REDIS)
    const readinessRedis = booted.get<Redis>(READINESS_REDIS)
    // Flushing this worker's own database gives every suite a clean cache. One
    // flush, not two: both clients address the same database.
    await redis.flushdb()

    return { app: booted, redis, readinessRedis, async close() { … } }
```

- [ ] **Step 5: Sign out of one cookie, not all of them**

`apps/api/src/auth/auth.controller.ts` `logout` (lines 122–130):

```ts
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.signedCookies?.[SESSION_COOKIE])
    // `SessionGuard` has already re-issued the session cookie on the way in and
    // `clearCookie` appends rather than replaces, so the response would
    // otherwise carry two instructions about one cookie. Only that cookie's is
    // dropped: `removeHeader('Set-Cookie')` took every one of them, so anything
    // else on the way out — today nothing, tomorrow a locale or a consent flag
    // — was silently discarded by signing out, which is the kind of coupling
    // nobody discovers until the cookie that went missing mattered.
    const header = res.getHeader('Set-Cookie')
    const others = (
      Array.isArray(header) ? header.map(String) : header === undefined ? [] : [String(header)]
    ).filter((cookie) => !cookie.startsWith(`${SESSION_COOKIE}=`))
    if (others.length > 0) res.setHeader('Set-Cookie', others)
    else res.removeHeader('Set-Cookie')
    // Same attributes as when it was set, or the browser keeps the old cookie.
    res.clearCookie(SESSION_COOKIE, expiredSessionCookieOptions(this.auth.secureCookies))
  }
```

- [ ] **Step 6: Announce a push after the retry loop, not inside its `try`**

`apps/api/src/sync/sync.service.ts` (lines 233–252) — the loop produces results and nothing else:

```ts
    const results = await this.applyWithRetry(ctx, writes, deletions, settings)
    // After the loop rather than inside its `try`. `announce` runs on a batch
    // that has already committed, and a failure in it is not a lost race: the
    // loop would have caught it, seen a duplicate-key error from somewhere
    // inside a listener, and applied the entire push a second time against a
    // tree it had just changed.
    await this.announce(ctx, results)
    return results
  }

  /**
   * The batch, retried the bounded number of times a lost race is allowed.
   *
   * The same loop a single write has, and for the same reason. The driver's
   * `withTransaction` retries a `WriteConflict` on its own, but two writers
   * appending to one document collide on the unique `(documentId, number)`
   * index instead — a duplicate key, which carries no
   * `TransientTransactionError` label and comes straight back out. A push is
   * the most collision-prone call in the API (a long transaction over up to
   * five hundred keys, and CI and a person pushing the same tree), so losing
   * one of five hundred documents must not turn the whole batch into a 500.
   */
  private async applyWithRetry(
    ctx: ContentContext,
    writes: BatchWrite[],
    deletions: PreparedDeletion[],
    settings: FolderSettingsByKey,
  ): Promise<BulkResult[]> {
    for (let attempt = 1; ; attempt++) {
      try {
        // One cache per attempt, not per batch: a retry re-runs the whole
        // transaction against a tree somebody else has moved, so it has to ask
        // the questions again.
        return await this.applyBatch(ctx, writes, deletions, settings, newSchemaBatchCache())
      } catch (err) {
        if (!isLostRace(err)) throw err
        if (attempt < MAX_ATTEMPTS) continue
        throw new WriteConflictException(PUSH_RACE_LOST)
      }
    }
  }
```

- [ ] **Step 7: Do not orphan a mongod when the replica set fails to start**

`apps/api/test/global-setup.ts`:

```ts
export default async function globalSetup(): Promise<void> {
  // Constructed and started separately, rather than through `create`, purely so
  // there is a handle to stop. Jest skips `globalTeardown` when `globalSetup`
  // throws, so a replica set that started some of its members and then failed
  // used to leave a mongod running and a data directory behind — one per failed
  // run, on somebody's laptop, until they noticed.
  const replSet = new MongoMemoryReplSet({ replSet: { count: 1 } })
  setSharedMongo(replSet)
  try {
    await replSet.start()
    // Without a database name on the end: `withTestApp` adds its own.
    process.env.TEST_MONGO_URI = replSet.getUri()
  } catch (err) {
    await replSet.stop().catch(() => undefined)
    setSharedMongo(undefined)
    throw err
  }
}
```

- [ ] **Step 8: Run and commit**

Run: `npm test -w apps/api && npm run lint && npm run openapi`
Expected: green; `openapi.json` unchanged. Watch the whole-suite run rather than the four files: the extra Redis client per application is one more connection per harness, and `maxWorkers: 4` with a suite per worker is well inside Redis's defaults — but a `MaxClientsReached` in an unrelated suite is what it would look like if it were not.

```bash
git add apps/api/src/app/lifecycle.ts apps/api/test/shutdown.spec.ts
git commit -m "fix(api): stop once, inside one grace, with an honest exit code

process.once per signal is two listeners: a SIGTERM then a SIGINT ran the whole
teardown twice, the second usually mid-close. SHUTDOWN_GRACE_MS bounded only
the drain, so a hung dependency close added an unbounded wait after it, and the
process exited 0 whether or not it had cut requests off. One guarded teardown,
one budget for the sequence, and 1 when the drain timed out. The raw-socket
test finally asserts the claim that it stops accepting."

git add apps/api/src/db/redis.module.ts apps/api/src/health/health.controller.ts apps/api/test/setup.ts apps/api/test/health.e2e-spec.ts
git commit -m "fix(api): give the readiness probe its own redis connection and a deadline

maxRetriesPerRequest: 1 was set on the shared client so a probe would reject
rather than queue - which meant every session lookup and cache read in the
process failed on the second attempt of a reconnect that would have worked. The
probe gets its own connection and a one-second race; the application keeps the
driver's defaults."

git add apps/api/src/auth/auth.controller.ts apps/api/test/auth.e2e-spec.ts
git commit -m "fix(api): sign out of the session cookie, not of every cookie

logout called removeHeader('Set-Cookie') to drop the cookie SessionGuard had
just re-issued, taking anything else on the response with it. It now filters to
the session cookie's own instruction."

git add apps/api/src/sync/sync.service.ts
git commit -m "fix(api): announce a push after the retry loop rather than inside it

announce() ran in the loop's try, so a duplicate-key error raised anywhere
inside a listener would have been read as a lost race and replayed the whole
committed batch against a tree it had already changed."

git add apps/api/test/global-setup.ts
git commit -m "test(api): stop the replica set when it fails to start

Jest skips globalTeardown when globalSetup throws, so a partially started
replica set left a mongod and its data directory behind - one per failed run.
Constructing before starting gives the catch something to stop."
```

---

### Task 8: Quillet 16 — make the tests that cannot fail able to fail

Four assertions that pass whatever the code does, and one guard that checks the wrong thing. A test that cannot fail is worse than no test: it is a claim in the suite that nobody will re-check.

**Files:**
- Modify: `apps/api/src/delivery/guards/delivery-key.guard.ts:70-96`
- Test: `apps/api/test/resolver.spec.ts:130-138`, `apps/api/test/openapi.spec.ts:131-144`, `apps/api/test/views.e2e-spec.ts`, `apps/api/test/sync.e2e-spec.ts:804-833`, `apps/api/test/delivery.e2e-spec.ts`

**Interfaces:**
- Produces: nothing new. `DeliveryKeyGuard` refuses a delivery key without `content:read` with the same `NOT_FOR_THIS_SURFACE` 403 it already uses for every other mismatch.
- Consumes: nothing from other tasks.

- [ ] **Step 1: Make the resolver test assert the thing it is named after**

`apps/api/test/resolver.spec.ts:130-138` — "does not look the default locale up when it is the one asked for" asserts only the content, which is identical either way. The saving is one database read per delivery request, which is the whole point of the branch:

```ts
    it('does not look the default locale up when it is the one asked for', async () => {
      // The claim is about the number of reads, and the content is the same
      // whether or not the second one happens — so the count is the assertion.
      const lookups = jest.spyOn(PublishingService.prototype, 'versionAtByKey')
      try {
        const res = await fx.resolve('landing/hero', 'en')
        expect(res?.content).toMatchObject({ cta: 'Get started' })
        expect(res?._meta).toMatchObject({
          resolvedLocale: 'en',
          fallbackLocale: null,
          fallbacks: [],
        })
        expect(lookups).toHaveBeenCalledTimes(1)
        expect(lookups).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          'landing/hero',
          'en',
          null,
        )
      } finally {
        lookups.mockRestore()
      }
    })

    it('does look it up when another locale was asked for', async () => {
      // The other half, so the count above is a fact about the branch rather
      // than about how many reads a resolution happens to make.
      const lookups = jest.spyOn(PublishingService.prototype, 'versionAtByKey')
      try {
        await fx.resolve('landing/complete', 'fr')
        expect(lookups).toHaveBeenCalledTimes(2)
      } finally {
        lookups.mockRestore()
      }
    })
```

(import `PublishingService` from `../src/documents/publishing.service`. `jest.spyOn` without an implementation calls through, so the resolution is the real one.)

- [ ] **Step 2: Make "named schemas" mean named**

`apps/api/test/openapi.spec.ts:131-144` — `'oneOf' in schema` accepts a `oneOf` of inlined objects, which is precisely the anonymous-twin case the test exists to prevent:

```ts
  it('answers with references to named schemas rather than inlined shapes', () => {
    for (const [where, operation] of operations()) {
      for (const [status, response] of Object.entries(operation.responses)) {
        const schema = (response as ResponseObject).content?.['application/json']?.schema
        // A 204 and a 304 carry no body, so they declare no content at all.
        if (!schema) continue
        // A `oneOf` counts only when every member is a reference: a union of
        // inlined objects is the anonymous twin this test exists to prevent,
        // one per branch.
        const named =
          '$ref' in schema ||
          (Array.isArray(schema.oneOf) &&
            schema.oneOf.length > 0 &&
            schema.oneOf.every((member) => '$ref' in (member as object))) ||
          ('items' in schema && !!schema.items && '$ref' in schema.items)
        expect(named ? '' : `${where} ${status}`).toBe('')
      }
    }
  })
```

- [ ] **Step 3: Prove the strictness is nested, not only top-level**

`apps/api/test/views.e2e-spec.ts` — the existing "strictly rejects an extra key" test adds a key to the root object, which every schema in `RESPONSE_VIEWS` refuses. What it is really claiming is that the *nested* components are strict too, and that is what the OpenAPI document promises with `additionalProperties: false` all the way down:

```ts
  /**
   * The nested components, not just the roots. `resolvedDocumentSchema` is a
   * `strictObject` whether or not `resolvedMetaSchema` is, so a root-level
   * probe passes for a `_meta` that would accept anything — and the emitted
   * document would go on telling clients `additionalProperties: false` about a
   * shape nothing enforces.
   */
  it('strictly rejects an extra key inside a nested component too', () => {
    const resolved = resolvedDocumentSchema.safeParse({
      key: 'landing/hero',
      locale: 'en',
      type: 'json',
      content: {},
      _meta: {
        resolvedLocale: 'en',
        fallbackLocale: null,
        fallbacks: [],
        version: 1,
        publishedAt: '2026-01-01T00:00:00.000Z',
        contentHash: 'a'.repeat(64),
        refs: [],
        surprise: true,
      },
    })
    expect(resolved.success).toBe(false)

    const listing = deliveryListViewSchema.safeParse({
      prefix: '',
      locale: 'en',
      folder: null,
      folders: [],
      items: [
        {
          key: 'landing/hero',
          locale: 'en',
          type: 'json',
          title: null,
          order: 0,
          tags: [],
          schema: null,
          version: 1,
          publishedAt: '2026-01-01T00:00:00.000Z',
          contentHash: 'a'.repeat(64),
          surprise: true,
        },
      ],
    })
    expect(listing.success).toBe(false)
  })
```

(`folder: null` is the field Task 3 adds; if this task runs first, drop that line and add it back with Task 3.)

- [ ] **Step 4: Say what the concurrent-push test actually proves**

`apps/api/test/sync.e2e-spec.ts:804-833` — two pushes started with `Promise.all` against a **single-node** replica set, over one connection pool, rarely overlap inside the transaction at all: the test passes whether or not the retry loop exists. It is still worth keeping — it proves two pushes of the same keys produce one consistent tree — but it must stop reading as a proof of the race. Add to its `describe` block:

```ts
  /**
   * A note on what this proves, and what it does not.
   *
   * `Promise.all` over two pushes against a single-node replica set is not a
   * reliable collision: the second transaction usually starts after the first
   * has committed, so the retry loop is not exercised and this passes with it
   * removed. What it does prove is that two pushes of the same keys leave one
   * consistent tree with one version history, which is worth keeping.
   *
   * The loop itself is proven by the test below it, which forces the failure
   * through the always-losing session rather than by racing for one.
   */
```

(the "always-losing session" helper is already in the file at line 70.)

- [ ] **Step 5: Check the scope a delivery key was minted with**

`apps/api/src/delivery/guards/delivery-key.guard.ts` — `kind` is what a delivery key *is*, and `content:read` is what it may *do*. Only the first was checked, so a delivery key minted without the scope — which `KeysService` refuses today, and which a migration, a fixture or a future kind could produce tomorrow — read published content anyway:

```ts
    // A CLI key is a person's hands: it can write, bound to an environment or
    // not. It is a real credential, so this is a 403 rather than a 401 — and it
    // is the same 403 as every other mismatch, so nothing about the
    // installation is confirmed by which one you get.
    if (key.kind !== 'delivery') throw new ForbiddenException(NOT_FOR_THIS_SURFACE)

    // And the scope, not only the kind. `kind` says which surface a key belongs
    // to and `scopes` says what it may do there; minting enforces that a
    // delivery key carries exactly `content:read`, but a guard that trusts the
    // mint is a guard that fails open the day a row is written any other way —
    // a migration, a fixture, a second kind that also lives here.
    if (!key.scopes.includes(DELIVERY_SCOPE)) {
      throw new ForbiddenException(NOT_FOR_THIS_SURFACE)
    }
```

with, beside `NOT_FOR_THIS_SURFACE`:

```ts
/** The one scope that opens this surface. See `DELIVERY_SCOPES` in `keys/scopes.ts`. */
const DELIVERY_SCOPE: Scope = 'content:read'
```

(import `type Scope` from `../../keys/scopes`.)

`apps/api/test/delivery.e2e-spec.ts` — the row a mint would never write, written through the model:

```ts
  it('refuses a delivery key that does not carry content:read', async () => {
    const keys = app.get<Model<ApiKeyDocument>>(getModelToken(ApiKeySchemaClass.name))
    // Past the mint, which enforces the scope: the guard has to hold on its
    // own, because a row can arrive from a migration or a fixture too.
    await keys.updateOne({ keyId: deliveryKey.keyId }, { scopes: [] })
    try {
      const res = await request(app.getHttpServer())
        .get(`/d/v1/${project.slug}/main/content/landing/hero`)
        .set('Authorization', basicAuth(deliveryKey.keyId, deliveryKey.secret))
        .expect(403)
      expect(res.body.message).toBe('This key cannot read that environment.')
    } finally {
      await keys.updateOne({ keyId: deliveryKey.keyId }, { scopes: ['content:read'] })
    }
  })
```

(import `ApiKey as ApiKeySchemaClass, type ApiKeyDocument` from `../src/keys/schemas/api-key.schema`, and `getModelToken` from `@nestjs/mongoose`. Put it in a block of its own or restore the scopes in a `finally` as above — the rest of the suite shares that key.)

- [ ] **Step 6: Run and commit**

Run: `npm test -w apps/api -- resolver openapi views.e2e sync.e2e delivery.e2e && npm run lint`
Expected: green. Then prove the two rewritten tests can now fail, which is the point of the task:
- comment out the `wantsDefault` branch in `resolver.service.ts:166-171` and confirm the resolver test goes red; restore it.
- change `errorRef('Conflict')` in `openapi/errors.ts` to an inline `{ type: 'object' }` and confirm the OpenAPI test goes red; restore it.

```bash
git add apps/api/test/resolver.spec.ts apps/api/test/openapi.spec.ts apps/api/test/views.e2e-spec.ts apps/api/test/sync.e2e-spec.ts
git commit -m "test(api): make four assertions able to fail

The resolver test named a saved database read and asserted only content that is
identical either way; the OpenAPI test accepted any oneOf as named, including a
union of inlined twins; the strictness test probed only the root object; and
the concurrent-push test does not reliably collide on a single-node replica
set, which it now says rather than implies."

git add apps/api/src/delivery/guards/delivery-key.guard.ts apps/api/test/delivery.e2e-spec.ts
git commit -m "fix(delivery): check the scope a key holds, not only its kind

The guard admitted any key whose kind was delivery, trusting the mint to have
attached content:read. A guard that trusts the mint fails open the day a row
arrives from a migration or a fixture."
```

---

### Task 9: Quillet 16 — the cases nothing covers

Twelve behaviours the suite asserts nothing about, several of them security-shaped. All test-only.

**Files:**
- Test: `apps/api/test/sync.e2e-spec.ts`, `apps/api/test/projects.e2e-spec.ts`, `apps/api/test/keys.e2e-spec.ts`, `apps/api/test/publishing.e2e-spec.ts`, `apps/api/test/documents.e2e-spec.ts`, `apps/api/test/content-hash.spec.ts`, `apps/api/test/folders.spec.ts`, `apps/api/test/auth-rate-limit.e2e-spec.ts`

**Interfaces:**
- Consumes: `MAX_KEY_LENGTH` / `MAX_KEY_DEPTH` from `src/documents/key.util.ts` and `MAX_TAG_LENGTH` from `src/documents/inputs.ts` (existing exports), `parseFolderSettings` from `src/documents/folder-settings.ts`, `SCOPE_MIN_ROLE` from `src/keys/scopes.ts`.
- Produces: nothing.

- [ ] **Step 1: The sync cases**

`apps/api/test/sync.e2e-spec.ts`:

```ts
  it('narrows only the prefixes that asked to be narrowed', async () => {
    // A scope with `''` alongside `landing/`: the root entry covers every key,
    // so the `$or` is dropped entirely rather than written as a tautology
    // beside a range. Nothing exercised the mixed shape, and a regression in it
    // is a compare that silently reports half the environment as missing.
    await fx.cli.bulk({
      documents: [
        { key: 'landing/one', locale: 'en', type: 'json', content: { v: 1 } },
        { key: 'elsewhere/two', locale: 'en', type: 'json', content: { v: 1 } },
      ],
    })

    const res = await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/envs/main/sync/diff`)
      .set('Cookie', cookie)
      .send({ scope: [{ prefix: '' }, { prefix: 'landing/' }], documents: [] })
      .expect(200)

    const keys = res.body.results.map((r: { key: string }) => r.key)
    expect(keys).toContain('landing/one')
    expect(keys).toContain('elsewhere/two')
    // Once each: two scope entries covering one key is one document.
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('lets a deletion win over a write of the same key in one push', async () => {
    await fx.cli.bulk({ documents: [{ key: 'both/ways', locale: 'en', type: 'json', content: { v: 1 } }] })

    const res = await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/envs/main/sync/bulk`)
      .set('Cookie', cookie)
      .send({
        documents: [{ key: 'both/ways', locale: 'en', type: 'json', content: { v: 2 } }],
        deletions: [{ key: 'both/ways', locale: 'en' }],
      })
      .expect(200)

    // Every deletion is applied after every write, so the key ends up deleted —
    // which is worth pinning, because it is the order and not a coincidence.
    expect(res.body.results).toEqual([
      { key: 'both/ways', locale: 'en', status: 'updated', version: 2 },
      { key: 'both/ways', locale: 'en', status: 'deleted', version: null },
    ])
    await fx.api.get('both/ways', 'en').expect(404)
  })
```

- [ ] **Step 2: The authorisation cases**

`apps/api/test/projects.e2e-spec.ts`:

```ts
  /**
   * `POST` and `GET /api/v1/projects` are about a *person's* projects, so they
   * are guarded by `SessionGuard` rather than `ActorGuard` — a key never
   * reaches a handler that could refuse it. Nothing asserted it, and the
   * difference between "turned away at the door" and "let in and refused" is
   * the difference between a key being unable to create a project and a key
   * being able to enumerate one.
   */
  it('turns a key away from the routes about a person’s projects', async () => {
    const minted = await createKey(app, cookie, slug, { name: 'cli', scopes: ['content:read'] })
    const auth = basicAuth(minted.keyId, minted.secret)

    await request(app.getHttpServer()).get('/api/v1/projects').set('Authorization', auth).expect(401)
    await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set('Authorization', auth)
      .send({ slug: 'from-a-key', name: 'No', defaultLocale: 'en', locales: ['en'] })
      .expect(401)
  })

  it('answers 404, not 403, when a non-member tries to change a project', async () => {
    const stranger = await registerAndLogin(app)
    const res = await request(app.getHttpServer())
      .patch(`/api/v1/projects/${slug}`)
      .set('Cookie', stranger.cookie)
      .send({ name: 'Mine now' })
      .expect(404)
    expect(res.body.message).toBe('No such project.')
  })

  it('refuses a non-owner creating an environment', async () => {
    const editor = await registerAndLogin(app)
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/members`)
      .set('Cookie', cookie)
      .send({ email: editor.user.email, role: 'editor' })
      .expect(201)

    const res = await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/environments`)
      .set('Cookie', editor.cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(403)
    expect(res.body.message).toBe('This needs the owner role.')
  })

  it('leaks no storage fields in an environment or a member payload', async () => {
    const envs = await request(app.getHttpServer())
      .get(`/api/v1/projects/${slug}/environments`)
      .set('Cookie', cookie)
      .expect(200)
    const members = await request(app.getHttpServer())
      .get(`/api/v1/projects/${slug}/members`)
      .set('Cookie', cookie)
      .expect(200)

    for (const row of [...envs.body, ...members.body]) {
      expect(row).not.toHaveProperty('_id')
      expect(row).not.toHaveProperty('__v')
      expect(row).not.toHaveProperty('projectId')
    }
  })

  /**
   * Creating a project is one transaction: the project, the owner membership
   * and the default environment. Nothing proved the rollback, so a change that
   * moved one of the three outside the transaction would leave orphaned
   * projects nobody is a member of and no test would say so.
   */
  it('leaves nothing behind when the default environment cannot be created', async () => {
    const environments = app.get(EnvironmentsService)
    const failing = jest
      .spyOn(environments, 'createDefault')
      .mockRejectedValue(new Error('no environment for you'))
    const taken = `rollback-${Date.now()}`
    try {
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Cookie', cookie)
        .send({ slug: taken, name: 'Rollback', defaultLocale: 'en', locales: ['en'] })
        .expect(500)
    } finally {
      failing.mockRestore()
    }

    // The slug is free again, which it would not be if the project row had
    // survived the failure.
    await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set('Cookie', cookie)
      .send({ slug: taken, name: 'Rollback', defaultLocale: 'en', locales: ['en'] })
      .expect(201)
  })
```

`apps/api/test/keys.e2e-spec.ts` — the user side of `SCOPE_MIN_ROLE`, which only the key side was ever exercised on:

```ts
  /**
   * A person holds no scopes, so their role has to answer for them. Two rows of
   * `SCOPE_MIN_ROLE` decide it — `content:read → viewer` and
   * `content:write → editor` — and neither had a test: a viewer must be able to
   * read content and must not be able to write it.
   */
  it('lets a viewer read content and refuses them a write', async () => {
    const viewer = await registerAndLogin(app)
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/members`)
      .set('Cookie', cookie)
      .send({ email: viewer.user.email, role: 'viewer' })
      .expect(201)

    await request(app.getHttpServer())
      .get(`/api/v1/projects/${slug}/envs/main/documents`)
      .set('Cookie', viewer.cookie)
      .expect(200)

    const refused = await request(app.getHttpServer())
      .put(`/api/v1/projects/${slug}/envs/main/documents/landing/nope`)
      .set('Cookie', viewer.cookie)
      .send({ type: 'json', content: {} })
      .expect(403)
    expect(refused.body.message).toBe('This needs the editor role.')
  })

  it('pins the two rows the routes above depend on', () => {
    expect(SCOPE_MIN_ROLE['content:read']).toBe('viewer')
    expect(SCOPE_MIN_ROLE['content:write']).toBe('editor')
  })
```

- [ ] **Step 3: The publishing and document cases**

`apps/api/test/publishing.e2e-spec.ts`:

```ts
  /**
   * A folder marked `cli` locks its own policy away from the dashboard, because
   * the setting lives in the `_index` the policy governs. The owner bypass is
   * the door out of that — narrow on purpose: only an owner, only signed in,
   * only the `_index` itself — and publishing is one of the three operations it
   * has to cover, because publishing changes what the folder serves.
   */
  it('lets an owner publish a cli folder’s own _index', async () => {
    await request(app.getHttpServer())
      .put(`/api/v1/projects/${slug}/envs/main/documents/fromcli/_index`)
      .set('Cookie', cookie)
      .send({ type: 'json', content: { syncSource: 'cli', title: 'From CI' } })
      .expect(200)

    const res = await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/envs/main/publish`)
      .set('Cookie', cookie)
      .send({ documents: [{ key: 'fromcli/_index' }] })
      .expect(200)
    expect(res.body.results[0]).toMatchObject({ key: 'fromcli/_index', status: 'published' })
  })

  it('still refuses an owner publishing ordinary content in a cli folder', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/envs/main/publish`)
      .set('Cookie', cookie)
      .send({ documents: [{ key: 'fromcli/page' }] })
      .expect(403)
  })
```

(write `fromcli/page` through a CLI key first, which is the only actor allowed to.)

`apps/api/test/documents.e2e-spec.ts`:

```ts
  /**
   * The gap between `version` and `publishedVersion` is what an editor's
   * "unpublished changes" badge is made of, and the save response has always
   * carried it without anything asserting it — so a save that quietly reported
   * its own version as published would look exactly the same in the suite.
   */
  it('reports what is live beside what was just saved', async () => {
    const created = await put({ type: 'json', content: { v: 1 } }).expect(200)
    expect(created.body).toMatchObject({ version: 1, publishedVersion: null })

    await publish(key)
    const afterPublish = await put({ type: 'json', content: { v: 2 } }).expect(200)
    expect(afterPublish.body).toMatchObject({ version: 2, publishedVersion: 1 })
  })

  it('reports the key limits it enforces, from the constants that set them', () => {
    // Imported rather than retyped: a test that spelled `512` would keep
    // passing after somebody changed the constant to 256.
    const deep = Array(MAX_KEY_DEPTH + 1).fill('a').join('/')
    const long = 'a'.repeat(MAX_KEY_LENGTH + 1)
    return Promise.all([
      request(app.getHttpServer())
        .put(`/api/v1/projects/${slug}/envs/main/documents/${deep}`)
        .set('Cookie', cookie)
        .send({ type: 'json', content: {} })
        .expect(422)
        .expect((res) => {
          expect(res.body.fields.key).toBe(`A key must be at most ${MAX_KEY_DEPTH} folders deep.`)
        }),
      request(app.getHttpServer())
        .put(`/api/v1/projects/${slug}/envs/main/documents/${long}`)
        .set('Cookie', cookie)
        .send({ type: 'json', content: {} })
        .expect(422)
        .expect((res) => {
          expect(res.body.fields.key).toBe(`A key must be at most ${MAX_KEY_LENGTH} characters.`)
        }),
    ])
  })
```

- [ ] **Step 4: The hash edges and the settings parser**

`apps/api/test/content-hash.spec.ts` — the cases canonicalisation actually has to decide:

```ts
  /**
   * JSON has one number type, so `1.0` and `1` are the same value and must hash
   * the same — otherwise a body round-tripped through a formatter reads as an
   * edit, every time, forever. `-0` is the same number as `0` by `===` and
   * serialises as `0`, so it must not fork the history either.
   */
  it('hashes numbers by value, not by how they were written', () => {
    expect(contentHash({ n: 1.0 })).toBe(contentHash({ n: 1 }))
    expect(contentHash({ n: -0 })).toBe(contentHash({ n: 0 }))
    expect(contentHash({ n: 1e2 })).toBe(contentHash({ n: 100 }))
  })

  it('distinguishes values that only look alike', () => {
    expect(contentHash({ n: 1 })).not.toBe(contentHash({ n: '1' }))
    expect(contentHash({ n: null })).not.toBe(contentHash({}))
  })

  /**
   * A lone surrogate is a string `JSON.parse` will produce and `JSON.stringify`
   * escapes rather than refuses, so it reaches the hash — and it must reach it
   * deterministically, because the CLI hashes the same bytes on the other side.
   */
  it('hashes strings outside the basic plane, lone surrogates included', () => {
    const emoji = { s: '👋🏽' }
    expect(contentHash(emoji)).toBe(contentHash({ s: '👋🏽' }))
    expect(contentHash({ s: '\ud83d' })).toBe(contentHash({ s: '\ud83d' }))
    expect(contentHash({ s: '\ud83d' })).not.toBe(contentHash({ s: '\ude00' }))
  })
```

`apps/api/test/folders.spec.ts` — `parseFolderSettings` is pure and is exercised only through the database, which makes a failure in it a failure somewhere else:

```ts
describe('parseFolderSettings', () => {
  it('keeps the fields it recognises and drops the rest', () => {
    expect(
      parseFolderSettings({
        title: 'Docs',
        order: 2,
        defaultType: 'md',
        searchable: false,
        syncSource: 'cli',
        defaultSchema: 'hero',
        somethingElse: { a: 1 },
      }),
    ).toEqual({
      title: 'Docs',
      order: 2,
      defaultType: 'md',
      searchable: false,
      syncSource: 'cli',
      defaultSchema: 'hero',
    })
  })

  /**
   * Field by field, never all-or-nothing: an `_index` is a document anybody
   * with write access can put anything in, and a typo in one setting must not
   * take out the folder's other settings — let alone fail the read of every
   * document underneath it.
   */
  it('drops one wrong-typed field without losing the others', () => {
    expect(parseFolderSettings({ title: 'Docs', order: 'second', searchable: 'yes' })).toEqual({
      title: 'Docs',
    })
  })

  it('refuses a defaultSchema that could never be a schema key', () => {
    expect(parseFolderSettings({ defaultSchema: 'Not A Name' })).toEqual({})
    expect(parseFolderSettings({ defaultSchema: 'hero' })).toEqual({ defaultSchema: 'hero' })
  })

  it('answers an empty object for a body that is not one', () => {
    for (const content of [null, undefined, 'text', 42, ['a']]) {
      expect(parseFolderSettings(content)).toEqual({})
    }
  })
})
```

- [ ] **Step 5: Make the rate-limit tests independent**

`apps/api/test/auth-rate-limit.e2e-spec.ts:54-70` — "refuses the request when the counter cannot be read" finds its Redis key by listing the ones the *previous* test spent. Running it alone, or after a reorder, finds none and fails on `expect(key).toBeDefined()`:

```ts
  it('refuses the request when the counter cannot be read, rather than waving it through', async () => {
    // Spend one attempt of this test's own, so the counter exists whatever else
    // has or has not run. Depending on the previous test's leftovers made this
    // one unrunnable on its own — and a suite whose tests can only pass in
    // order hides which of them actually broke.
    await http().post('/api/v1/auth/login').send({ email: 'nobody@example.com', password: PASSWORD })

    const [key] = await ctx.redis.keys('q:ratelimit:AuthController.login:*')
    expect(key).toBeDefined()
    …unchanged…
  })
```

- [ ] **Step 6: Let `createKey` say what actually came back**

`apps/api/test/helpers/factory.ts:179-184` — `createProject` reports a bad answer through `describeResponse`, which names the status, the content type and the first 300 characters of the *text*; `createKey` still builds its own message from `JSON.stringify(created.body)`, which is `{}` for any non-JSON body. A key fixture failing against an HTML error page therefore says `createKey: expected 201, got 500 {}`.

```ts
  if (created.status !== 201) {
    throw new Error(`createKey: expected 201, got ${describeResponse(created)}`)
  }
```

- [ ] **Step 7: Run and commit**

Run: `npm test -w apps/api && npm run lint`
Expected: green, with roughly twenty new cases. Then run the rate-limit file on its own — `npm test -w apps/api -- auth-rate-limit -t 'counter cannot be read'` — and confirm it passes alone, which it could not before.

```bash
git add apps/api/test/helpers/factory.ts
git commit -m "test(api): let createKey say what actually came back

describeResponse was wired into createProject only, so a key fixture failing
against a non-JSON error page reported 'got 500 {}' - supertest's body for any
body it could not parse."

git add apps/api/test
git commit -m "test(api): cover the cases nothing asserted

Twenty behaviours the suite was silent about, several of them
authorisation-shaped: a key on the person-only project routes, a non-member
patching a project, a non-owner creating an environment, the two SCOPE_MIN_ROLE
rows the dashboard depends on, the owner _index bypass on publish, the
create-project rollback, the publishedVersion a save reports, the number and
surrogate edges of the content hash, parseFolderSettings on its own, a mixed
sync scope, and a key sent as both a write and a deletion."
```

---

### Task 10: Quillet 16 — the debts the components-API branch left in the code

Three behaviours worth fixing and four tests that were owed. Each is a cost or an order that only shows up on a path the suite never took.

**Files:**
- Modify: `apps/api/src/schemas/types.generator.ts:304-336`, `apps/api/src/documents/documents.service.ts:322-346`, `apps/api/src/documents/schemas/document.schema.ts:104-116`, `apps/api/src/schemas/schema-validation.service.ts:33-42,210-281`, `apps/api/src/schemas/schemas.controller.ts:57-98`
- Test: `apps/api/test/types.spec.ts`, `apps/api/test/schemas.e2e-spec.ts`, `apps/api/test/references.e2e-spec.ts`, `apps/api/test/documents.e2e-spec.ts`
- Regenerate: `openapi.json`, `apps/dashboard/src/api/schema.d.ts` (two route descriptions)
- Spec: `docs/superpowers/specs/2026-09-11-quillet-components-design.md` §3.2 (the bounded-scan bullet)

**Interfaces:**
- Produces: `MAX_BLAMED` in `types.generator.ts`; `SchemaValidationService.countByName(ctx)` and `scanInheriting(ctx)` replacing `scan(ctx)` (both private); a new index on `documents`.
- Consumes: `documentFilter` (Task 1).

- [ ] **Step 1: Write the failing tests**

`apps/api/test/schemas.e2e-spec.ts`:

```ts
  /**
   * Both schema routes are `viewer` + `content:read`, which a CLI key can hold.
   * Only a session ever exercised them, so a guard change that quietly shut
   * them to keys — the shape `members.list` deliberately has — would have
   * broken every CI job that checks a schema before pushing, silently.
   */
  it('answers both schema routes to a cli key with content:read', async () => {
    const minted = await createKey(app, cookie, slug, { name: 'ci', scopes: ['content:read'] })
    const auth = basicAuth(minted.keyId, minted.secret)

    await request(app.getHttpServer())
      .get(`/api/v1/projects/${slug}/envs/main/schemas`)
      .set('Authorization', auth)
      .expect(200)
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/envs/main/schemas/hero/validate`)
      .set('Authorization', auth)
      .expect(200)
  })

  /**
   * Deleting a schema is a rule the environment no longer has, and the compiled
   * validators held for it are rules built from a body that is gone. The
   * `SCHEMA_CHANGED` event drops them; nothing proved a *delete* raises it, only
   * a save.
   */
  it('drops the compiled validator when a schema is deleted', async () => {
    await request(app.getHttpServer())
      .put(`/api/v1/projects/${slug}/envs/main/documents/landing/uses-temp`)
      .set('Cookie', cookie)
      .send({ type: 'json', content: { label: 'ok' }, schema: 'temp' })
      .expect(200)

    await request(app.getHttpServer())
      .delete(`/api/v1/projects/${slug}/envs/main/documents/_schemas/temp`)
      .set('Cookie', cookie)
      .expect(204)

    // The binding is still on the row and the schema is gone, so the next save
    // has to be refused for a missing schema rather than accepted by a
    // validator nobody has dropped.
    const res = await request(app.getHttpServer())
      .put(`/api/v1/projects/${slug}/envs/main/documents/landing/uses-temp`)
      .set('Cookie', cookie)
      .send({ type: 'json', content: { label: 'still ok' } })
      .expect(422)
    expect(res.body.fields.schema).toContain('temp')
  })

  /**
   * The report is capped at `MAX_VALIDATED` and the scan behind it at
   * `MAX_SCANNED`. Neither bound had a test, so an environment past either of
   * them was covered by a sentence in a route description and nothing else.
   */
  it('reports at most MAX_VALIDATED documents', async () => {
    const documents = app.get<Model<DocumentDocument>>(getModelToken(DocumentSchemaClass.name))
    const versions = app.get<Model<DocumentVersionDocument>>(
      getModelToken(DocumentVersionSchemaClass.name),
    )
    // Straight through the models: five hundred and one saves over HTTP is a
    // minute of wall clock to prove an off-by-one.
    const rows = Array.from({ length: MAX_VALIDATED + 1 }, (_, i) => ({
      projectId: new Types.ObjectId(project.id),
      envId: new Types.ObjectId(envId),
      key: `bulk/doc-${String(i).padStart(4, '0')}`,
      locale: 'en',
      type: 'json',
      schemaName: 'hero',
      createdBy: 'user:seed',
    }))
    const created = await documents.insertMany(rows)
    await versions.insertMany(
      created.map((row) => ({
        documentId: row._id,
        projectId: row.projectId,
        envId: row.envId,
        number: 1,
        content: { title: 'Hello' },
        contentHash: 'a'.repeat(64),
        createdBy: 'user:seed',
      })),
    )
    // Pointers, so the rows have something to validate.
    await Promise.all(
      created.map((row, i) =>
        documents.updateOne({ _id: row._id }, { currentVersionId: created[i]._id }),
      ),
    )

    const res = await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/envs/main/schemas/hero/validate`)
      .set('Cookie', cookie)
      .expect(200)
    expect(res.body.results.length).toBe(MAX_VALIDATED)
  }, 30_000)
```

(the `currentVersionId` line above needs the version ids, not the document ids — build the versions with `insertMany` first, keep the returned ids, and pair them by index. Write it whichever way is clearest; the assertion is the cap.)

`apps/api/test/references.e2e-spec.ts`:

```ts
  /**
   * A page published over a component that is still a draft would serve a hole
   * where the component goes. The refusal exists; nothing exercised the case
   * where the target is *only* a draft, as opposed to missing or deleted.
   */
  it('refuses to publish a page whose typed reference target is still a draft', async () => {
    await docsFor(cookie).put('components/cta', { type: 'json', content: { label: 'Go' }, schema: 'cta' })
    await docsFor(cookie).put('landing/page', {
      type: 'json',
      content: { cta: { $ref: 'components/cta' } },
      schema: 'page',
    })

    const res = await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/envs/main/publish`)
      .set('Cookie', cookie)
      .send({ documents: [{ key: 'landing/page' }] })
      .expect(422)
    expect(res.body.fields['documents.0.cta']).toBe('Publish "components/cta" first.')
  })

  it('accepts the pair published together', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/envs/main/publish`)
      .set('Cookie', cookie)
      .send({ documents: [{ key: 'components/cta' }, { key: 'landing/page' }] })
      .expect(200)
  })
```

`apps/api/test/types.spec.ts`:

```ts
  it('does not recompile every schema in the environment to blame one', async () => {
    // `blame` retries each schema alone until one fails, which is N compiles on
    // a path that is already failing. The bound is what keeps a bad schema in a
    // large environment from being an expensive bad schema.
    expect(MAX_BLAMED).toBeLessThanOrEqual(20)
  })
```

(and, if the file already has a fixture that forces a generation failure, assert the error still names the broken schema — the bound must not cost the answer for any realistic set.)

- [ ] **Step 2: Run to verify failure**

Run: `npm test -w apps/api -- schemas.e2e references.e2e types`
Expected: the CLI-key test passes already (which is the point of pinning it), the delete-cache and draft-target tests fail or pass depending on the branch — read them carefully, both are behaviours that should already hold and are being pinned; the `MAX_VALIDATED` test fails because the scan bound cuts in first; `MAX_BLAMED` is not defined.

- [ ] **Step 3: Bound the blame**

`apps/api/src/schemas/types.generator.ts`, beside `blame`:

```ts
/**
 * How many schemas a failed generation will retry on their own.
 *
 * `blame` exists because the tool resolves the whole document at once and its
 * error names a JSON pointer rather than a schema anybody wrote — so each is
 * recompiled alone until one fails. That is N compiles on a path that is
 * already failing, and an environment with two hundred schemas turns one bad
 * body into two hundred compiles inside the request that found it. Twenty is
 * far past any hand-written set, and past it the fallback answers.
 */
export const MAX_BLAMED = 20
```

```ts
async function blame(
  schemas: SchemaBody[],
  names: ReadonlySet<string>,
  err: unknown,
): Promise<TypeGenerationError> {
  for (const schema of schemas.slice(0, MAX_BLAMED)) {
    …unchanged…
  }
  // Past the bound, or a set that fails only together: the first name in file
  // order, with the tool's own message. A message naming the wrong schema is
  // still a better answer than a 500, and it is a far better answer than two
  // hundred compiles inside a request.
  return new TypeGenerationError(schemas[0].name, reasonOf(err))
}
```

(exported, so the test asserts the bound rather than restating it.)

- [ ] **Step 4: Ask about the folder before asking about the schemas**

`apps/api/src/documents/documents.service.ts` `writeInSession` — `assertTypeNameFree` and `assertSchemaBindable` both read the environment's schema names before anything has established that this actor may write here at all. A CLI key barred from a `dashboard` folder could learn, one save at a time, which schema names the environment holds. Move the policy up (lines 338–346 become):

```ts
    // The folder policy first, before anything is read about the environment's
    // schemas. Both checks below probe the `_schemas/` folder for existing
    // names, and an actor who may not write here should not be able to ask.
    // It is also the cheaper refusal: one folder read against a page of
    // metadata, rather than a scan of the schema folder.
    const effective = checked ?? (await assertMayWrite(this.folders, ctx, parsed))

    // Before anything is written and after the key has been settled: two
    // schemas whose names differ only by a hyphen would generate one type name,
    // and the second of them is a rename rather than a save.
    const definesSchema = schemaNameOf(parsed.key)
    if (definesSchema !== null) await this.assertTypeNameFree(session, ctx, definesSchema, cache)

    await this.assertSchemaBindable(session, ctx, parsed, input, cache)
```

(the `const { effectiveSchema } = effectiveSchemaOf(…)` block that follows already reads `effective`, so nothing else moves. The type-conflict check at lines 327–336 stays first: it needs only the row this method has already loaded, and "you cannot change a document's type" is a better answer than a folder policy for a document that exists.)

- [ ] **Step 5: Count the bindings that are a query, and scan only the ones that are not**

`apps/api/src/documents/schemas/document.schema.ts` — the covering index, beside the others:

```ts
// Which documents a schema is in force for, for the documents that name one
// themselves. `_index`-inherited bindings are not on the row and cannot be
// indexed; these can, and they are the large half of the answer.
DocumentSchema.index({ projectId: 1, envId: 1, schemaName: 1 })
```

`apps/api/src/schemas/schema-validation.service.ts` — the scan shrinks to the rows that can inherit, and the named half becomes an exact count:

```ts
/**
 * How many documents the scan behind the report may read.
 *
 * A folder-inherited binding cannot be expressed as a query — `defaultSchema`
 * lives in an `_index` body, and the nearest ancestor that names one wins — so
 * that half of the answer is a scan that resolves each key's folder settings.
 * It reads only the documents that could inherit (`schemaName: null`), because
 * a document that names its own binding is a query away and is counted as one.
 */
const MAX_SCANNED = 4 * MAX_VALIDATED
```

```ts
  /**
   * How many documents each schema is in force for: exactly, for the ones that
   * say so, plus whatever the bounded scan finds inheriting.
   *
   * Both halves used to come out of one bounded scan, so an environment with
   * more than `MAX_SCANNED` json documents under-reported every schema —
   * including the ones nothing inherits, where the true answer was a `$group`
   * away. The scan is now only for the half that cannot be queried, and an
   * environment past its bound under-reports only the inherited part.
   */
  private async countBySchema(ctx: ContentContext): Promise<Map<string, number>> {
    const counts = await this.countByName(ctx)
    for (const { effectiveSchema } of await this.scanInheriting(ctx)) {
      if (effectiveSchema === null) continue
      counts.set(effectiveSchema, (counts.get(effectiveSchema) ?? 0) + 1)
    }
    return counts
  }

  /** The exact count of the json documents that name each schema themselves. */
  private async countByName(ctx: ContentContext): Promise<Map<string, number>> {
    const rows = await this.documents.aggregate<{ _id: string; count: number }>([
      {
        $match: {
          projectId: ctx.project._id,
          envId: ctx.environment._id,
          deletedAt: null,
          type: 'json',
          // `$ne: null` also excludes a row written before the field existed,
          // which has no `schemaName` at all — Mongo compares a missing field
          // equal to null.
          schemaName: { $ne: null },
        },
      },
      { $group: { _id: '$schemaName', count: { $sum: 1 } } },
    ])
    return new Map(rows.map((row) => [row._id, row.count]))
  }

  /**
   * The documents whose effective schema is `name`, in key order, capped at
   * `MAX_VALIDATED`.
   *
   * Two halves for the reason `countBySchema` gives: the ones that name it are
   * a query against `{ projectId, envId, schemaName }`, and only the ones that
   * might inherit it cost a scan.
   */
  private async boundTo(ctx: ContentContext, name: string): Promise<Candidate[]> {
    const named = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        deletedAt: null,
        type: 'json',
        schemaName: name,
      })
      .sort({ key: 1, locale: 1 })
      .limit(MAX_VALIDATED)
      .select({
        key: 1,
        locale: 1,
        type: 1,
        schemaName: 1,
        currentVersionId: 1,
        publishedVersionId: 1,
      })
      .lean<Candidate[]>()
      .exec()

    const bound: Candidate[] = [...named]
    for (const row of await this.scanInheriting(ctx)) {
      if (bound.length >= MAX_VALIDATED) break
      if (row.effectiveSchema === name) bound.push(row)
    }
    return bound
  }
```

and `scan` becomes `scanInheriting`, with `schemaName: null` added to its filter and its docblock amended:

```ts
  /**
   * The bounded scan itself: the environment's json documents that name no
   * schema of their own, in key order, each with the schema its folder binds
   * it to.
   *
   * One implementation for both callers. A binding that is inherited from a
   * folder cannot be filtered in the database, so the alternative to a scan is
   * an index on a value that lives in another document's body — and the
   * alternative to sharing it is two answers to "does an inherited binding
   * count" that drift the first time either is touched.
   *
   * Narrowed to `schemaName: null`, which is the only place inheritance can
   * happen: a document that names its own schema is answered by a query, and
   * leaving those rows in the scan spent the bound on documents that did not
   * need it.
   */
  private async scanInheriting(ctx: ContentContext): Promise<Bound[]> {
    const rows = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        deletedAt: null,
        // Only a json document has a body a schema could describe.
        type: 'json',
        schemaName: null,
      })
      …unchanged from here…
```

`apps/api/src/schemas/schemas.controller.ts` — both descriptions stop promising a scan that no longer describes the whole answer:

```
      '… `documents` counts the json documents the schema is in force for. The ones ' +
      'that name it are counted exactly; folder-inherited bindings live in an `_index` ' +
      'body and cannot be queried, so those are found by scanning the first 2000 json ' +
      'documents that name no schema of their own, in key order. A larger environment ' +
      'under-reports the inherited part rather than costing a full walk for a listing.'
```

```
      '… At most 500 documents, in key order: the ones that name the schema come from ' +
      'a query, and the ones that inherit it from a bounded scan of the first 2000 ' +
      'json documents with no schema of their own — a folder-inherited binding cannot ' +
      'be expressed as a query. A larger environment may not be reported in full.'
```

- [ ] **Step 6: Amend the components spec**

`docs/superpowers/specs/2026-09-11-quillet-components-design.md` §3.2, the third bullet: replace "both it and `GET …/schemas` find them by resolving the folder settings of the first **2000** json keys in key order" with "a document that names its own schema is found by a query against `{ projectId, envId, schemaName }` and counted exactly; only the documents that name none are scanned — the first **2000** of them, in key order, with their folder settings resolved. An environment past that bound under-reports the *inherited* half of a count, not the whole of it."

- [ ] **Step 7: Run and commit**

Run: `npm run openapi && npm run api:types && npm test -w apps/api && npm run lint`

```bash
git add apps/api/src/schemas/types.generator.ts apps/api/test/types.spec.ts
git commit -m "perf(api): bound the schema the type generator blames

blame recompiles each schema alone until one fails, which is N compiles on a
path that has already failed: one bad body in an environment with two hundred
schemas was two hundred compiles inside the request that found it."

git add apps/api/src/documents/documents.service.ts apps/api/test/documents.e2e-spec.ts
git commit -m "fix(api): settle the folder policy before probing the environment's schemas

assertTypeNameFree and assertSchemaBindable both read the _schemas/ folder
before anything established that the actor may write here, so a key barred from
a folder could learn which schema names the environment holds, one save at a
time. It is also the cheaper refusal."

git add apps/api/src/documents/schemas/document.schema.ts apps/api/src/schemas apps/api/test/schemas.e2e-spec.ts apps/api/test/references.e2e-spec.ts openapi.json apps/dashboard/src/api/schema.d.ts docs/superpowers/specs
git commit -m "perf(api): count the bindings that are a query, scan only the ones that are not

Both halves of 'how many documents use this schema' came out of one 2000-row
scan, so a large environment under-reported even the schemas nothing inherits -
where the answer was a \$group away. The named half is now exact behind a
covering index, and the scan is spent only on the documents that could inherit."
```

---

### Task 11: Quillet 16 — fixtures that leak, and tooling that does not look

Five suites that share state they should not, one guard nobody would notice losing, and four tooling gaps.

**Files:**
- Create: `apps/api/test/route-inventory.spec.ts`, `apps/api/tsconfig.test.json`, `packages/eslint-config/eslint.config.mjs`
- Modify: `apps/api/test/delivery.e2e-spec.ts`, `apps/api/test/keys.e2e-spec.ts`, `apps/api/test/sync.e2e-spec.ts`, `apps/api/package.json`, `packages/eslint-config/package.json`, `docker-compose.yml`

**Interfaces:**
- Produces: `apps/api` `lint` runs `eslint . && tsc -p tsconfig.test.json`, so the test files are type-checked by `npm run lint` for the first time.
- Consumes: nothing from other tasks.

- [ ] **Step 1: A test that notices a handler losing its guard**

`members.controller.ts` puts its guards on the handlers rather than on the class, deliberately and with a docblock explaining why — the three routes do not authenticate the same way. The cost of that decision is that a fourth route added to it, or a decorator dropped in a refactor, is a management route with **no** guard at all and nothing to say so.

Create `apps/api/test/route-inventory.spec.ts`:

```ts
import { DiscoveryService, MetadataScanner, NestFactory } from '@nestjs/core'
import { GUARDS_METADATA } from '@nestjs/common/constants'
import { AppModule } from '../src/app.module'
…

/**
 * Every management handler carries an authenticating guard.
 *
 * Guards are per handler on `MembersController` on purpose — its three routes
 * do not authenticate the same way — and Nest *adds* a controller's guards to a
 * handler's rather than replacing them, so the two styles coexist correctly.
 * What they do not do is fail loudly: a route added without a decorator is an
 * unguarded management route, and the only thing that would notice is a
 * penetration test. This is the thing that notices.
 *
 * The health probes and the delivery surface are listed explicitly: the probes
 * are public by design (§12.3) and delivery has its own guard chain, which this
 * test also requires rather than exempting.
 */
const PUBLIC_PATHS = ['/healthz', '/readyz']
```

```ts
describe('the route inventory', () => {
  it('gives every route outside the probes an authenticating guard', async () => {
    const context = await NestFactory.createApplicationContext(AppModule, { logger: false })
    try {
      const unguarded = routesOf(context).filter(
        (route) => !PUBLIC_PATHS.includes(route.path) && route.guards.length === 0,
      )
      expect(unguarded.map((route) => `${route.method} ${route.path}`)).toEqual([])
    } finally {
      await context.close()
    }
  })
})
```

The executor writes `routesOf` against whichever of the two enumerations is stable in Nest 12 — walk the controllers with `DiscoveryService` and read `Reflect.getMetadata(GUARDS_METADATA, handler)` and `Reflect.getMetadata(GUARDS_METADATA, controller)` per handler, taking the union. Verify the test fails by deleting `@UseGuards(SessionGuard, ProjectRoleGuard)` from `MembersController.list` and confirming it reports `GET /api/v1/projects/:project/members`; restore it. If an application context cannot enumerate routes without an HTTP adapter, boot through `withTestApp()` instead and read the same metadata off `app.get(DiscoveryService)`; the assertion does not change.

- [ ] **Step 2: Stop the suites sharing what they mutate**

`apps/api/test/delivery.e2e-spec.ts` — the locale-change test sets `defaultLocale: 'de'` on the suite's shared project and sets it back at the end. A failure between the two leaves every later test in the file reading a project whose default locale is German, and the cascade buries the one real failure. Give it a project of its own:

```ts
  describe('when a project changes its default locale', () => {
    // Its own project, its own key, its own documents: the test mutates the
    // project itself, and a failure before the restore used to hand every later
    // test in this file a German default locale.
    let own: TestProject
    let key: TestKey

    beforeAll(async () => {
      own = await createProject(app, cookie, { defaultLocale: 'en', locales: ['en', 'de'] })
      key = await createKey(app, cookie, own.slug, {
        name: 'delivery',
        kind: 'delivery',
        scopes: ['content:read'],
        env: 'main',
      })
      …seed and publish the documents this block reads…
    })
    …the existing assertions, against `own.slug` and `key`…
  })
```

`apps/api/test/keys.e2e-spec.ts` — two blocks each `POST /environments { key: 'staging' }` against the shared project, so the second gets a 409 or a 422 depending on which ran first. Create `staging` once, in the file's top-level `beforeAll`, and have both blocks use it:

```ts
  beforeAll(async () => {
    …
    // Once for the file: two blocks needed a second environment and each
    // created it, so whichever ran second was testing a duplicate-key refusal
    // it had not asked for.
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)
  })
```

`apps/api/test/sync.e2e-spec.ts` — the `baseHash` block. Two of its five cases pass with the feature removed (they send no base at all, or a base that happens to match), and the `push with a base` describe depends on the order its own tests run in. Give each case a key of its own and make the two weak ones assert the feature:

```ts
  describe('pushing with a base', () => {
    /** A key per test, so no case depends on what the one before it left. */
    const keyFor = (name: string) => `bases/${name}-${process.env.JEST_WORKER_ID ?? '1'}`

    it('applies a write whose base is the current head', async () => {
      const key = keyFor('current')
      const created = await fx.cli.bulk({ documents: [{ key, locale: 'en', type: 'json', content: { v: 1 } }] })
      const head = created.body.results[0]
      const base = (await fx.api.get(key, 'en').expect(200)).body.contentHash
      expect(head.version).toBe(1)

      const res = await fx.cli.bulk({
        documents: [{ key, locale: 'en', type: 'json', content: { v: 2 }, baseHash: base }],
      })
      expect(res.body.results[0]).toMatchObject({ status: 'updated', version: 2 })
    })

    it('refuses a write whose base is a hash the server never held', async () => {
      const key = keyFor('stale')
      await fx.cli.bulk({ documents: [{ key, locale: 'en', type: 'json', content: { v: 1 } }] })
      const res = await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/envs/main/sync/bulk`)
        .set('Cookie', cookie)
        .send({ documents: [{ key, locale: 'en', type: 'json', content: { v: 2 }, baseHash: 'b'.repeat(64) }] })
        .expect(409)
      expect(res.body.conflicts[0]).toMatchObject({ key, remoteVersion: 1 })
    })
    …the remaining cases, each on `keyFor(…)` of its own…
  })
```

and, beside the mixed-scope case added in Task 9, the overlap the `$or` has to survive:

```ts
  it('reports a document covered by two overlapping scope entries once', async () => {
    // `remoteUnder` builds one `$or` branch per scope entry, and two entries
    // that both cover a key match the same row twice. Mongo's `$or` returns
    // each document once, which is what makes this correct rather than lucky —
    // so it is worth a test, because the day somebody rewrites it as a
    // `$unionWith` the duplicates come back as phantom `missing-local` entries.
    await fx.cli.bulk({ documents: [{ key: 'overlap/one', locale: 'en', type: 'json', content: { v: 1 } }] })
    const res = await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/envs/main/sync/diff`)
      .set('Cookie', cookie)
      .send({ scope: [{ prefix: 'overlap/' }, { prefix: 'overlap/' }], documents: [] })
      .expect(200)
    expect(res.body.results.filter((r: { key: string }) => r.key === 'overlap/one')).toHaveLength(1)
  })
```

- [ ] **Step 3: Type-check the test files**

`apps/api/tsconfig.json` builds `src/` into `dist/` and must keep doing exactly that. What is missing is a configuration that *checks* everything, which is where the test files have been going unchecked — ts-jest compiles each file in isolation as it runs it, so a test referring to a type that no longer exists fails as a runtime error inside one suite rather than as a compile error before any of them.

Create `apps/api/tsconfig.test.json`:

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "noEmit": true,
    "rootDir": "."
  },
  "include": ["src/**/*.ts", "test/**/*.ts", "scripts/**/*.ts"]
}
```

`apps/api/package.json`:

```json
    "lint": "eslint . && tsc -p tsconfig.test.json",
```

(so `npm run lint` at the root — which is `turbo lint && prettier --check` — type-checks the tests. Expect a first run to surface real errors in the test files; fix them, and say what they were in the commit body.)

- [ ] **Step 4: Declare the shared config's peers, and lint it**

`packages/eslint-config/package.json` — the package `import`s `eslint`'s own plugin packages and is consumed by workspaces that install `eslint` and `typescript` themselves. Without `peerDependencies` nothing states the versions it works against, and npm has no way to complain when they diverge:

```json
  "peerDependencies": {
    "eslint": "^10.10.0",
    "typescript": "^6.0.3"
  },
  "scripts": {
    "lint": "eslint ."
  },
```

Create `packages/eslint-config/eslint.config.mjs`:

```js
import config from './index.js'

/**
 * The shared config, linting itself.
 *
 * `turbo lint` fans out over the workspaces that declare the task, and this one
 * declared none — so the file that decides how every other package is linted
 * was the one file nothing checked.
 *
 * The `**\/*.js` block in `index.js` assumes CommonJS, which is true of every
 * loose `.js` in the workspace (the jest configs) and false of this package,
 * which is `"type": "module"`. Re-stated here for its own files rather than
 * widened for everybody.
 */
export default [
  ...config,
  { files: ['*.js', '*.mjs'], languageOptions: { sourceType: 'module' } },
]
```

Run `npm run lint -w packages/eslint-config` and fix whatever it reports before wiring it into the root run (it is picked up automatically: `turbo lint` runs the task in every workspace that has it).

- [ ] **Step 5: Say what the compose file is really doing, and cap the retries**

`docker-compose.yml`:

```yaml
  # One-shot sidecar: promotes the standalone mongo into a single-node replica
  # set. Transactions (`sync/bulk`, every batch write) require one.
  #
  # `on-failure:5` rather than an uncapped `on-failure`: the command is
  # idempotent and usually succeeds on the first or second try, and a genuinely
  # broken mongo used to leave this restarting forever — a container in a
  # permanent crash loop looks identical to one that is about to succeed.
  mongo-init:
    image: mongo:8
    depends_on:
      mongo:
        condition: service_healthy
    restart: on-failure:5
    # The member advertises itself as `localhost:27017`, which is the address
    # that works from the *host* — where every developer and the whole test
    # suite connects from. It is deliberately not reachable from inside another
    # container: `scripts/image-smoke.sh` therefore dials the member directly
    # with `?directConnection=true` rather than through replica-set discovery.
    # A compose file for a multi-container deployment would advertise
    # `mongo:27017` instead, and break every host client.
    command: >
      mongosh --host mongo:27017 --quiet --eval
      "try { rs.status().ok } catch (e) { rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: 'localhost:27017' }] }) }"
```

Verify with `docker compose config` that `on-failure:5` parses, and with `docker compose up -d` that the set still initiates.

- [ ] **Step 6: Run and commit**

Run: `source ~/.nvm/nvm.sh && nvm use 26 && docker compose down && docker compose up -d && npm test -w apps/api && npm run lint`
Expected: green, including the new type-check over `test/`. Then run `npm test -w apps/api -- delivery.e2e -t 'default locale'` and `npm test -w apps/api -- keys.e2e` on their own and confirm both pass in isolation.

```bash
git add apps/api/test/route-inventory.spec.ts
git commit -m "test(api): notice a management route that has no guard

MembersController puts its guards on the handlers because its three routes
authenticate differently, which is right and which means a route added without
a decorator is an unguarded management route with nothing to say so."

git add apps/api/test/delivery.e2e-spec.ts apps/api/test/keys.e2e-spec.ts apps/api/test/sync.e2e-spec.ts
git commit -m "test(api): stop three suites sharing what they mutate

The locale-change test changed the shared project's default locale and restored
it at the end, so a failure in the middle handed every later test a German
project; two blocks each created the same staging environment; and the baseHash
cases depended on the order they ran in, with two of five passing without the
feature at all."

git add apps/api/tsconfig.test.json apps/api/package.json
git commit -m "build(api): type-check the test files

tsconfig.json includes only src/, so nothing checked test/ ahead of a run:
ts-jest compiles each file as it executes it, and a test naming a type that no
longer exists failed as a runtime error inside one suite."

git add packages/eslint-config
git commit -m "build: declare the shared eslint config's peers and lint it

The package that decides how every workspace is linted declared no lint task of
its own and no peer versions, so nothing checked it and nothing could complain
when a consumer's eslint or typescript drifted away from what it expects."

git add docker-compose.yml
git commit -m "build: cap the replica-set init retries and write down the localhost caveat

An uncapped on-failure leaves a genuinely broken mongo restarting forever,
which looks exactly like one about to succeed. The member advertises itself as
localhost:27017 because that is the address host clients use - which is why the
image smoke dials the member directly, and that was written down nowhere."
```

---

### Task 12: The SPA fallback stops answering for files

Ruling 16, as refined. `DashboardModule`'s catch-all sends `index.html` for every path the API does not own, so `/robots.txt`, `/favicon.ico` and `/sitemap.xml` come back as an HTML page with a 200 — which a crawler reads as a robots file that allows everything, and a browser as a broken icon it will keep asking for.

The rule is in two halves, and the order matters:

1. A path under one of the dashboard router's own top-level routes always gets `index.html`, whatever it looks like. A document key may contain a dot (`key.util.ts`'s `SEGMENT` allows `.`), so `/p/acme/docs/landing/hero.md` is a deep link to a document and not a request for a file.
2. Anything else whose final segment carries a dot is a file request, and an unknown one is `404 { "error": "not_found", "message": "No such file." }`. Extensionless unknown paths still get `index.html`.

**Files:**
- Modify: `apps/api/src/dashboard/dashboard.module.ts:14-118`
- Test: `apps/api/test/dashboard-static.e2e-spec.ts:13-87`

**Interfaces:**
- Produces: `APP_ROUTES`, `SPA_FALLBACK`, `FILE_REQUEST`, `NO_SUCH_FILE`, `isApiPath(path)` in `dashboard.module.ts`; `API_PATHS` is now derived from `API_PREFIXES` and `API_EXACT` rather than written out.
- Consumes: nothing from other tasks.

- [x] **Step 1: Write the failing tests**

`apps/api/test/dashboard-static.e2e-spec.ts` — the fake build gains a real file with an extension, so "served because it exists" and "404 because it does not" are distinguishable:

```ts
/** A dashboard build, as far as the API is concerned: an `index.html` and assets. */
function fakeBuild(): string {
  const dist = mkdtempSync(join(tmpdir(), 'quillet-dist-'))
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Quillet</title>')
  // A real file with an extension, at the root: the rule below is about paths
  // that match *nothing*, and a build that ships a robots.txt must still serve
  // it — the static middleware runs before the fallback.
  writeFileSync(join(dist, 'robots.txt'), 'User-agent: *\nAllow: /\n')
  mkdirSync(join(dist, 'assets'))
  writeFileSync(join(dist, 'assets', 'app-abc123.js'), 'console.log(1)')
  return dist
}
```

```ts
    /**
     * A single-page app needs every unknown *route* to answer with its shell.
     * It does not need every unknown *file* to: `/robots.txt` answered as HTML
     * with a 200 is a robots file a crawler reads as "allow everything", and
     * `/favicon.ico` answered as HTML is a broken icon the browser will ask for
     * again on every page.
     */
    it('answers an unknown path with a file extension as a 404 that says so', async () => {
      for (const path of ['/favicon.ico', '/sitemap.xml', '/nope/thing.png', '/apple-touch-icon.png']) {
        const res = await http().get(path).expect(404).expect('content-type', /json/)
        expect(res.body).toEqual({ error: 'not_found', message: 'No such file.' })
      }
    })

    it('still serves a file with an extension that the build actually ships', async () => {
      await http().get('/robots.txt').expect(200).expect('content-type', /text\/plain/)
      await http().get('/assets/app-abc123.js').expect(200).expect('cache-control', /immutable/)
    })

    it('still answers an extensionless unknown path with index.html', async () => {
      for (const path of ['/', '/nothing-here', '/deep/unknown/path']) {
        await http().get(path).expect(200).expect('content-type', /html/)
      }
    })

    /**
     * The half of the rule that has to come first. A document key may contain a
     * dot, so `landing/hero.md` is a key and `/p/acme/docs/landing/hero.md` is a
     * deep link to it — a reader reloading that page must get the app, not a
     * 404 about a file nobody asked for. Every top-level route the router file
     * tree defines is treated the same way.
     */
    it('always answers an app route with index.html, dotted segment or not', async () => {
      for (const path of [
        '/p/acme/docs/landing/hero.md',
        '/p/acme/docs/landing/hero',
        '/p/acme/settings/keys',
        '/projects/new',
        '/login',
        '/register',
      ]) {
        await http().get(path).expect(200).expect('content-type', /html/)
      }
    })

    /** And the API's own 404s keep their own message: they are not file requests. */
    it('leaves an unknown api path answering as the api', async () => {
      const res = await http().get('/api/v1/nothing-here.json').expect(404)
      expect(res.body.message).not.toBe('No such file.')
    })
```

(the existing "does not answer an unknown api or delivery path with the dashboard" test is unchanged and still runs.)

- [x] **Step 2: Run to verify failure**

Run: `npm test -w apps/api -- dashboard-static`
Expected: the four file paths answer 200 with an HTML body; everything else passes, including the app-route test — which is the point of writing it, because the change below must not break it.

- [x] **Step 3: Teach the fallback the difference between a route and a file**

`apps/api/src/dashboard/dashboard.module.ts` — replace the `API_PATHS` declaration (lines 14–28) with one that has a single source, and add the two new rules beside it:

```ts
/** The prefixes the API owns, as its controllers mount them. */
const API_PREFIXES = ['/api', '/d']

/** The paths the API owns exactly. */
const API_EXACT = ['/healthz', '/readyz']

/**
 * The paths the API owns, and the SPA fallback must never answer.
 *
 * Express 5 (Nest 12) matches these with path-to-regexp v8, where a wildcard
 * has to be named and braces make it optional: `'/api/{*path}'` covers `/api`
 * itself as well as everything under it, which the Express 4 `'/api/(.*)'`
 * spelling no longer does — it is not valid syntax there at all. `/api/docs`
 * (Swagger, outside production) is covered by the first entry.
 *
 * What this list protects is not the routes themselves — those are registered
 * before the fallback and win on their own — but the *misses*: a `/api/v1/typo`
 * has to come back as this API's JSON 404 rather than as a page, or the client
 * that made the typo gets a parse error naming nothing.
 */
const API_PATHS = [...API_PREFIXES.map((prefix) => `${prefix}/{*path}`), ...API_EXACT]

/** Whether a path belongs to the API rather than to the dashboard. */
function isApiPath(path: string): boolean {
  return (
    API_EXACT.includes(path) ||
    API_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))
  )
}

/**
 * The top-level paths the dashboard's router owns.
 *
 * Enumerated from `apps/dashboard/src/routes`: `_app/index.tsx` (`/` itself),
 * `login.tsx`, `register.tsx`, `_app/projects.new.tsx` and the whole
 * `_app/p.$project` tree. `_app` is a pathless layout and contributes no
 * segment of its own, so these four names plus the root are the entire public
 * surface. A route added to that tree belongs here too — which is the one
 * maintenance cost of this rule, and the reason the list is named rather than
 * inlined into the pattern below.
 */
const APP_ROUTES = ['login', 'register', 'p', 'projects'] as const

/**
 * The paths the SPA fallback answers for.
 *
 * Two alternatives, and the first is what makes the second safe. A path under
 * an app route is the app's, whatever its last segment looks like: a document
 * key may contain a dot (`key.util.ts`'s `SEGMENT` allows one), so
 * `/p/acme/docs/landing/hero.md` is a deep link to the document `landing/hero.md`
 * and a reader reloading that page must get the application. Everything else
 * gets the shell only if its final segment carries no dot.
 *
 * `@nestjs/serve-static` otherwise sends `index.html` for every path its
 * `exclude` list does not cover, which is right for a route and wrong for a
 * file. `/robots.txt` answered as HTML with a 200 is a robots file a crawler
 * reads as "allow everything"; `/favicon.ico` answered as HTML is an icon the
 * browser fails to parse and asks for again on the next page.
 *
 * Files the build *does* ship are unaffected — `express.static` runs before
 * this and serves them — so this only ever decides what a miss looks like.
 */
const SPA_FALLBACK = new RegExp(
  `^/(?:${APP_ROUTES.join('|')})(?:/|$)` + '|' + '^/(?:[^?]*/)?[^/.]*$',
)

/** A path whose final segment carries an extension: a request for a file. */
const FILE_REQUEST = /\/[^/]*\.[^/]*$/

/** What an unknown file path is told, instead of being handed the application. */
const NO_SUCH_FILE = { error: 'not_found', message: 'No such file.' } as const
```

The `HttpOnlyExpressLoader` gains the 404, which has to be registered *after* everything `super.register` adds — the static middleware and the fallback route both — or it would answer for files the build actually ships:

```ts
@Injectable()
class HttpOnlyExpressLoader extends ExpressLoader {
  override register(
    // Widened from `ExpressLoader`'s own signature, which promises an adapter
    // that an application context does not have.
    httpAdapter: AbstractHttpAdapter | null,
    config: ApplicationConfig,
    optionsArr: ServeStaticModuleOptions[],
  ): void {
    if (!httpAdapter) return
    super.register(httpAdapter, config, optionsArr)
    // Nothing to serve is nothing to 404 about: an API-only deployment
    // registers no dashboard at all, and this route would be the module
    // claiming a surface it is not serving.
    if (optionsArr.length === 0) return

    // After `super`, deliberately: the static middleware and the SPA fallback
    // are both registered by the call above, so a request only reaches this
    // when neither answered it. Two kinds arrive here and they want different
    // answers — an unknown `/api/v1/...` is this API's own 404 and keeps its
    // own message, and an unknown file is this one.
    httpAdapter.get('/{*path}', (req: Request, res: Response, next: NextFunction) => {
      if (!FILE_REQUEST.test(req.path) || isApiPath(req.path)) {
        next()
        return
      }
      res.status(404).json(NO_SUCH_FILE)
    })
  }
}
```

(import `type { NextFunction, Request, Response } from 'express'`.)

and the options gain the narrowed fallback:

```ts
        return [
          {
            rootPath: dist,
            exclude: API_PATHS,
            // Without this, `renderPath` defaults to "every path", which is how
            // the fallback came to answer for files.
            renderPath: SPA_FALLBACK,
            serveStaticOptions: {
              index: 'index.html',
              setHeaders: (res: ServerResponse, path: string) => {
                // Everything under `assets/` is named with a content hash by
                // Vite, so its URL changes whenever its bytes do and it can be
                // cached forever. Everything else — `index.html` above all,
                // which names those hashed files — must be revalidated, or a
                // deploy reaches a returning browser only once its cache
                // decides to expire. `no-cache` still allows a 304.
                res.setHeader('Cache-Control', path.startsWith(assets) ? IMMUTABLE : 'no-cache')
              },
            },
          },
        ]
```

(`ServeStaticModuleOptions.renderPath` takes a `string | RegExp` and is handed to the adapter's `get`; Express 5 still routes a `RegExp`. If the installed version's types say `string` only, pass the equivalent path-to-regexp v8 pattern instead and keep the tests as they are — they describe the behaviour, not the mechanism.)

- [x] **Step 4: Run and commit**

Run: `npm test -w apps/api && npm run lint && npm run openapi`
Expected: green; `openapi.json` unchanged — the fallback is not a documented route. Then check the no-build half of the suite still holds: `npm test -w apps/api -- dashboard-static -t 'without a dashboard build'`, where `/` must still be a 404 and the probes must still answer.

```bash
git add apps/api/src/dashboard/dashboard.module.ts apps/api/test/dashboard-static.e2e-spec.ts
git commit -m "fix(api): stop the SPA fallback answering for files

/robots.txt, /favicon.ico and /sitemap.xml came back as index.html with a 200,
so a crawler read the first as a robots file allowing everything and a browser
re-asked for the second on every page. A path under one of the router's own
top-level routes still always gets the app - a document key may contain a dot,
so /p/acme/docs/landing/hero.md is a deep link and not a file - and every other
unknown path with a dotted last segment answers 404 'No such file.'"
```

---

### Task 13: The documents that describe all of this

Ruling 17's five spec amendments, ruling 15's recorded deferral, a final OpenAPI check, and one short note in the README for the people who generate clients from `openapi.json`.

**Files:**
- Modify: `docs/superpowers/specs/2026-09-09-quillet-cms-design.md` §4.8, §9.1, §12.1; `README.md` (the OpenAPI section); `docs/superpowers/plans/2026-09-11-quillet-v1-followups-api.md` (tick the boxes)
- Regenerate: `openapi.json`, `apps/dashboard/src/api/schema.d.ts`

**Interfaces:**
- Consumes: every earlier task. This one runs last because the "what changed for clients" note lists what they did.

- [x] **Step 1: §4.8 — the folder ordering rule, and the title fallback**

`docs/superpowers/specs/2026-09-09-quillet-cms-design.md` §4.8, after the settings table and before "Settings **inherit down the tree**":

```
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
```

- [x] **Step 2: §9.1 — fallback marking is the client's, over drafts**

Same file, §9.1, replace the **Locale switcher** bullet:

```
- **Locale switcher** — switches the edited locale; fields inherited from the default locale
  are visually marked. The marking is computed **client-side**, over the two *drafts* the
  editor is holding: `_meta.fallbacks` is delivery's answer about published content for a
  reader, and the editor is looking at unpublished work in a locale that may have nothing
  published at all. The same merge rule (§4.9) produces both, which is why they agree
  wherever they are both defined.
```

and append to the **Document tree** bullet: "ordered by the rule in §4.8 — `_index.order` ascending, unordered after ordered, ties by name."

- [x] **Step 3: §12.1 — what the runtime actually serves**

Same file, §12.1, after the paragraph ending "no separate frontend service to keep in sync":

```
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
```

- [x] **Step 4: The two decisions that are recorded rather than implemented**

Same file, §13 (Follow-up slices), add two entries:

```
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
```

- [x] **Step 5: Tell the people who generate clients what moved**

`README.md`, in "The OpenAPI contract", after the existing paragraph:

```markdown
### What changed for clients in the v1 follow-ups

Three of these need a client change; the rest are additive.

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
  one that sets that field to the wrong type is still refused.

Additive, and safe to ignore until you want them:

- `ProjectView.role` — the caller's own role, `null` for an API key. No more `GET /members`
  to find out what to offer.
- `PUT …/documents/{key}` accepts `If-Match: W/"<contentHash>"`. Present and stale: 409
  `conflict`, nothing written. Absent: exactly as before.
- `GET /d/v1/{project}/{env}/list` carries `folder` — the listed prefix's own published
  `_index` as `{ title, description, order }`, or `null`. `folders[]` still describes only
  what is *below* the prefix.
- Bounds that refuse what was previously accepted silently: `settings` over 64 KB (422),
  an `x-request-id` outside `^[A-Za-z0-9._-]{1,128}$` (ignored, a UUID is minted), a
  `sync/diff` `hash`/`lockHash` that is not 64 lowercase hex characters (422), and a
  `sync/bulk` naming one `key`+`locale` twice in the same half of the call (422).
- The dashboard's SPA fallback no longer answers for files: an unknown path whose final
  segment contains a dot answers `404 { "error": "not_found", "message": "No such file." }`
  rather than `index.html`. Paths under the dashboard's own routes (`/p/…`, `/projects/…`,
  `/login`, `/register`, `/`) are unaffected, dotted document keys included.
```

- [x] **Step 6: Prove the document is the one the code produces**

Run: `npm run openapi && npm run api:types && git status --porcelain openapi.json apps/dashboard/src/api/schema.d.ts`
Expected: **no output**. Every task that changed the contract regenerated both files in its own commit; anything appearing here is a task that did not, and the fix is to find which and say so in this commit's body rather than to quietly absorb it.

Then the whole run: `npm test -w apps/api && npm run lint && npm run build`
Expected: green, and comfortably above the 681 the branch started at.

- [x] **Step 7: Commit**

```bash
git add docs/superpowers/specs README.md openapi.json apps/dashboard/src/api/schema.d.ts
git commit -m "docs: write down the rules the code has been following

Five paragraphs the v1 follow-ups turned up as undocumented: the folder
ordering rule, the folder title fallback, that draft fallback marking is the
client's and not _meta.fallbacks, what the runtime actually serves and caches,
and the two decisions deferred rather than taken - the regular-expression
engine and the empty-object migration nobody needs yet. The README gains a
short note for whoever regenerates a client."
```

- [x] **Step 8: Close the tickets**

Notion: move **Quillet 13**, **14** (API half) and **22** from In development to Done. **Quillet 15** and **16** stay In development — Tasks 6–11 were cut, so neither is finished; each records which of its steps were parked. On **Quillet 16**, record ruling 15 verbatim — the ReDoS heuristic stays, a linear-time engine or a worker deadline is a "before public multi-tenant" item, and no code was written for it here (it is now §13 of the v1 spec). On **Quillet 14**, mark the implemented decisions done and leave the dashboard halves — the role gating, the `If-Match` save, the `_form` placement — for Plan B. On **Quillet 17**, note that ruling 16's item (`dashboard.module.ts` static fallback) was taken here rather than in Plan B.

---

## Self-review

**Spec and ticket coverage.** Every bullet of Quillet 13, 14 (API half), 15, 16 and 22 maps to a step:

| Ticket section | Task |
|---|---|
| Q13 duplicated definitions (regex ×5, `ABOVE_EVERY_KEY`, `INDEX_KEY`, document filter, `DELIVERY_PREFIX`, `DOCUMENT_TYPES`, `NO_SUCH_DOCUMENT`, two `DeliveryContext`s, redundant index) | 1, steps 1–2 |
| Q13 dead exports (`isRole`, `isScope`, `folderSettingsSchema`, `responseSchema`'s ZodType branch) | 1, step 3 |
| Q13 false comments (logger, scopes, cache `remember`, "three queries", `.env.example`, `jest.config.js`, `SCHEMA_ID`, `shared-mongo` disable) | 1, step 4 |
| Q13 types (`Actor.scopes`, `ResolvedDocument.type`) | 1, step 5 |
| Q13 `dist/.scripts` | 1, step 6 (re-scoped per the controller's correction: the image, not `tsconfig.scripts.json`) |
| Q14 bounds (versions, settings, `x-request-id`, `sync/diff` hashes) | 2 |
| Q14 Quillet-19 review items (`assertBases` batching, duplicate `key@locale`) | 2, steps 6–7 |
| Q14 ordering and status (DELETE order, revive, dangling pointer, no-op message, publish dedup, root `_index`) | 3 |
| Q14 contract gaps (304 headers, `_form`, `If-Match`, caller's role) | 3 steps 8, 4 |
| Q14 spec amendments (ruling 17) | 13 |
| Q15 logging (access line, double log, `headersSent`, 429 wording) | 6 |
| Q15 shutdown (double teardown, grace, exit code, raw-socket test, refusal documented) | 7 |
| Q15 readiness and Redis (ping race, `maxRetriesPerRequest`, mongo-down test) | 7 |
| Q15 misc (`logout` cookies, `globalSetup` orphan, `announce()` placement) | 7 |
| Q15 misc (`describeResponse` in `createKey`) | 9, step 6 |
| Q16 tests that cannot fail | 8 |
| Q16 uncovered cases | 9 |
| Q16 tooling (`tsconfig`, eslint peers, docker-compose) | 11 |
| Q16 later branches (route inventory, leaky fixtures, `remoteUnder` overlap, `baseHash` fixtures, `keys.e2e` staging, `blame`, `writeInSession` order, covering index, tests owed) | 10, 11 |
| Q16 ReDoS (ruling 15) | 13, step 4 — recorded, no code |
| Q22 resolved-content validation + spec amendments | 5 |
| Ruling 16 (`dashboard.module.ts`) | 12 |

**Placeholder scan.** No "TBD", no "add validation", no "similar to Task N". Two steps deliberately delegate a mechanism rather than a behaviour and say so explicitly: Task 11 step 1 (`routesOf` — two ways to enumerate Nest routes, either acceptable, with the falsification procedure written out) and Task 12 step 3 (`renderPath` as a `RegExp` if the installed `@nestjs/serve-static` types allow it, otherwise the equivalent pattern). Both name the assertion that decides whether the choice was right.

**Type and name consistency.** `documentFilter(ctx, key, locale)` (Task 1) is used by Tasks 2, 3, 5 and 10. `INDEX_KEY` (Task 1) is used by Task 3's `settingsOf`. `WriteOutcome.revived` (Task 3) is read by Task 3's `applyWrite` and `upsert` only. `DocumentsService.headsOf` (Task 2) replaces `headOf` and is called only by `assertBases`. `toProjectView(project, role)` (Task 4) has exactly four call sites, all in `projects.controller.ts`. `DeliveryFolderMeta`/`toFolderMeta` (Task 3) are used by `toFolderView` and by `list`. `VersionPage` (Task 2) is the response view name, the service return type and the controller return type. `ifMatchHash` (Task 4) is called once. `READINESS_REDIS` (Task 7) is injected once and exposed on `TestApp` for the health suite. `scanInheriting` (Task 10) replaces `scan` and has exactly two callers. `SPA_FALLBACK` (Task 12) is used once.

**Ordering.** Task 1 first because Tasks 2–10 import from the homes it creates. Task 4 before Plan B starts. Tasks 8–11 are test-first and can run in any order among themselves, but after 1–7, whose behaviour several of them pin. Task 13 last, because its OpenAPI check is a check on every task before it.

## Definition of done

- `npm test -w apps/api` green, comfortably above the 681 the branch started at; `npm run lint` clean, now including a type-check over `apps/api/test`; `npm run build` green.
- `npm run openapi && npm run api:types` leaves the working tree clean (Task 13, step 6).
- The spec paragraphs named in Tasks 2, 3, 4, 5, 10 and 13 are amended in the same commits as their code.
- No commit carries an AI or Claude attribution, a `Co-Authored-By` line, or a session trailer.
- Notion Quillet 13, 14 (API half), 15, 16 and 22 move In development → Done; ruling 15 is recorded on Quillet 16; Quillet 17's ruling-16 item is marked as taken here.

## Not in this plan

- **Quillet 17 and every Plan B item.** The dashboard follow-ups are `docs/superpowers/plans/2026-09-11-quillet-v1-followups-dashboard.md`, after this merges. Ruling 16's `dashboard.module.ts` item is the one exception and is Task 12 here.
- **The msw double's PUT metadata bug** (Q14: "msw double ignores metadata on a PUT whose content hash is unchanged"). It is a fault in the dashboard's test double, not in the API — the real API applies the metadata, which Task 3 step 6 now documents. Plan B.
- **A ReDoS-proof regular-expression engine** (ruling 15, explicit). The heuristic gate stays; RE2 or a worker deadline is recorded as a follow-up slice in §13 of the v1 spec and on Quillet 16. No code here.
- **A migration for empty-object content written before `minimize: false`** (Q14). No environment predates the setting, so shipping a migration would be shipping an untestable pass over every version in every installation. The one-liner is written into §13 for whoever finds an environment that does.
- **A 503 rather than a connection refusal for requests arriving after the drain** (Q15). Documented as the behaviour rather than changed, per the ticket: an instance that has stopped listening cannot answer 503, and holding the listener open to say so is the thing draining exists to stop. Revisit only if an ingress needs it.
- **`GET /versions/{key}`'s dashboard consumer.** The route's shape changes in Task 2 and the dashboard's call site does not — deliberately, so the regenerated `schema.d.ts` breaks the dashboard's type-check and Plan B has to look at it.

## Ticket bullets the code no longer matches

- **Q14 / Q16: "`sync/diff` mixed `prefixes: ['', 'landing/']` (`ranges.length === prefixes.length` branch; rewrite as `!prefixes.includes('')`)."** That rewrite has already happened: `sync-query.service.ts:65` reads `if (!branches.some((branch) => Object.keys(branch).length === 0)) filter.$or = branches`, and `prefixes: string[]` became `scope: [{ prefix, locales? }]` in the sync-contract plan. Only the missing *test* survives, and it is Task 9 step 1.
- **Q16: "`sync/bulk` schema: `documents` lacks `default: []` that `deletions` carries → align."** Already aligned: `sync/inputs.ts:148-150` gives both `.optional().default([])`. Nothing to do; recorded here so the ticket can be closed rather than re-opened.

## Execution handoff

Plan complete and saved to `docs/superpowers/plans/2026-09-11-quillet-v1-followups-api.md`. Two execution options:

1. **Subagent-Driven (recommended)** — a fresh subagent per task, reviewed between tasks, fast iteration.
2. **Inline Execution** — executed in this session using `superpowers:executing-plans`, batched with checkpoints for review.
