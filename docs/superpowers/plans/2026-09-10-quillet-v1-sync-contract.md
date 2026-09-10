# Quillet v1 Sync Contract Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the three contract gaps the CLI (`@quillet/cli`, Quillet 11) would otherwise freeze against — environment-scoped CLI keys, per-prefix `locales` in `sync/diff`/`sync/bulk`, and `baseHash` conflict detection on `sync/bulk` — in the `quillet-cms` API, with the OpenAPI document and spec updated to match.

**Architecture:** Three self-contained changes to existing NestJS modules, each proven by the existing e2e harness (`withTestApp` + supertest against the shared in-memory replica set and the docker Redis). (1) The actor learns its key *kind*, so the management guard stops inferring "delivery" from `envId`, and the environment guard refuses an env-bound key on any other environment. (2) `sync/diff` and `sync/bulk` take a `scope: [{ prefix, locales? }]` in place of `prefixes: string[]`; the remote query and the per-entry validation both honour locale narrowing. (3) `sync/bulk` entries may carry `baseHash`; inside the batch's transaction every base is checked against the current head and one mismatch refuses the whole batch with a 409 `base_mismatch` envelope that lists the conflicts. Every task regenerates `openapi.json` (the drift test is byte-for-byte) and the dashboard's generated types.

**Tech Stack:** NestJS 12 (ESM), Mongoose 9, zod 4.6, Jest 30 with `--experimental-vm-modules`, supertest; Node 26 via `source ~/.nvm/nvm.sh && nvm use 26`; Redis on host 6381 from `docker compose up -d`.

**Spec:** `docs/superpowers/specs/2026-09-09-quillet-cms-design.md` — §4.7 (`envId (null = all environments)`), §5.1 (sync routes), §7.1 (sync scope: "An optional `locales` narrows a prefix further"), §7.3 (three-way diff), §4.8 (`syncSource`). Decisions of 2026-09-10 recorded on Notion Quillet 14. Prior rulings: `docs/superpowers/plans/2026-09-09-quillet-v1-api-rulings.md` (R11 sync/diff body, R35 authz model), `2026-09-10-quillet-v1-dashboard-rulings.md`.

## Global Constraints

- **Repo:** `~/projects/Quillet/quillet-cms`, branch `feat/v1-sync-contract` from `main` @ `43862f6`. No remote — never push.
- **Node 26**, run every command after `source ~/.nvm/nvm.sh && nvm use 26`; `docker compose up -d` first (Mongo replica set + Redis on **6381**).
- **Tests:** `npm test -w apps/api` (Jest; 469 tests green at base). Each task's e2e tests live in the existing spec files (`test/keys.e2e-spec.ts`, `test/sync.e2e-spec.ts`, `test/documents.e2e-spec.ts`) using the helpers in `test/helpers/factory.ts` (`registerAndLogin`, `createProject`, `createKey`, `basicAuth`, `docs`, `sync`) — read that file before writing a test.
- **OpenAPI drift:** `test/openapi.spec.ts` compares the generated document to the committed `openapi.json` byte for byte. After any route/schema change: `npm run openapi` (root) regenerates it, then `npm run api:types` (root) regenerates `apps/dashboard/src/api/schema.d.ts`; commit both with the change. (The SDK repo keeps its own copy under `spec/`; it is refreshed by the CLI plan, not here.)
- **Error envelopes:** one machine code per envelope shape: `{ error: <snake_code>, message, ...}`; 422 is always `validation_failed` with `fields` keyed by dotted request path (`documents.3.key`); 409 codes: `conflict` (retry exhaustion) and, new here, `base_mismatch`. 403 on the management API for the wrong key kind/env is a `forbidden` `ApiError`.
- **Prettier:** `{ "semi": false, "singleQuote": true, "printWidth": 100, "trailingComma": "all" }`; `npm run lint` at the root = eslint per package + prettier check.
- **Commit messages:** conventional prefix, imperative subject, why-body. **No AI/Claude attribution, no `Co-Authored-By`, no session trailers — ever.**
- **Spec is binding; keep it true:** every task amends the spec paragraphs it changes (listed per task) in the same commit as the code.
- **Zero behaviour change for the dashboard:** the dashboard does not call `sync/*`; key minting for `delivery` keys is unchanged; the dashboard's new-key form may keep offering `env` only for delivery keys (a follow-up on Quillet 17 lets it offer env for CLI keys).

---

## File Structure

```
apps/api/src/auth/actor.ts                       Actor key variant gains `keyKind: KeyKind`
apps/api/src/keys/guards/api-key.guard.ts        sets `keyKind` from the stored key
apps/api/src/projects/guards/project-role.guard.ts  authoriseKey: refuse by `keyKind === 'delivery'`, not by envId
apps/api/src/documents/environment-param.ts      EnvironmentParamGuard: an env-bound key may only act on its environment
apps/api/src/keys/keys.service.ts                mint: CLI keys accept an optional envId
apps/api/src/keys/keys.controller.ts             route description
apps/api/src/sync/inputs.ts                      scope schema (prefix + locales), baseHash on entries, helpers
apps/api/src/sync/sync-query.service.ts          remoteUnder(ctx, scope): key ranges × locale sets
apps/api/src/sync/sync.service.ts                prepareLocals/prepareBatch honour scope; bases checked in-transaction
apps/api/src/sync/views.schema.ts                (unchanged shapes; BaseMismatch lives in openapi/errors.ts)
apps/api/src/openapi/errors.ts                   BaseMismatch envelope + `baseMismatch` error key
apps/api/src/common/errors/base-mismatch.ts      BaseMismatchException (409)
apps/api/src/documents/documents.service.ts      headOf(session, ctx, key, locale) → { version, hash } | null
apps/api/test/keys.e2e-spec.ts, test/documents.e2e-spec.ts, test/sync.e2e-spec.ts   new cases
openapi.json, apps/dashboard/src/api/schema.d.ts regenerated per task
docs/superpowers/specs/2026-09-09-quillet-cms-design.md  §4.7, §5.1, §7.1 amended
```

---

### Task 1: Environment-scoped CLI keys

**Files:**
- Modify: `apps/api/src/auth/actor.ts`, `apps/api/src/keys/guards/api-key.guard.ts`, `apps/api/src/projects/guards/project-role.guard.ts:153-176`, `apps/api/src/documents/environment-param.ts`, `apps/api/src/keys/keys.service.ts:53-92`, `apps/api/src/keys/keys.controller.ts:100-109`, `docs/superpowers/specs/2026-09-09-quillet-cms-design.md` §4.7
- Test: `apps/api/test/keys.e2e-spec.ts`, `apps/api/test/documents.e2e-spec.ts`
- Regenerate: `openapi.json`, `apps/dashboard/src/api/schema.d.ts` (the route description changes)

**Interfaces:**
- Produces: `Actor` key variant `{ kind: 'key'; keyId; projectId; envId: string | null; keyKind: KeyKind; scopes }`; `KEY_BOUND_TO_OTHER_ENV = 'This key is bound to another environment.'` exported from `environment-param.ts`; `MintInput` unchanged (envId may now be non-null for `cli`).

- [ ] **Step 1: Failing tests**

In `apps/api/test/keys.e2e-spec.ts`, inside the existing `describe` that mints keys (next to the test at line ~94 that mints a CLI key), add:

```ts
  it('binds a cli key to one environment when asked', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/keys`)
      .set('Cookie', cookie)
      .send({ name: 'CI main', kind: 'cli', scopes: ['content:write'], env: 'main' })
      .expect(201)
    expect(res.body).toMatchObject({ kind: 'cli', env: 'main' })
  })

  it('still refuses a cli key bound to an environment the project does not have', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/keys`)
      .set('Cookie', cookie)
      .send({ name: 'CI nope', kind: 'cli', scopes: ['content:write'], env: 'nope' })
      .expect(422)
    expect(res.body.fields).toEqual({ env: 'This project has no environment with that key.' })
  })
```
(`slug`/`cookie` are whatever names that describe block already uses for the owner's project and cookie — match them.)

In `apps/api/test/documents.e2e-spec.ts`, add a new `describe('an environment-bound cli key', …)` using the file's existing fixture helpers (`registerAndLogin`, `createProject`, `createKey`, `basicAuth`, `docs`; the project needs a second environment — create it with `POST /api/v1/projects/${slug}/environments { key: 'staging', name: 'Staging' }` as the owner):

```ts
  describe('an environment-bound cli key', () => {
    let slug: string
    let bound: string // Basic auth for a key bound to `main`
    let free: string // Basic auth for a project-wide key

    beforeAll(async () => {
      const { cookie } = await registerAndLogin(app)
      const project = await createProject(app, cookie)
      slug = project.slug
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/environments`)
        .set('Cookie', cookie)
        .send({ key: 'staging', name: 'Staging' })
        .expect(201)
      const main = await createKey(app, cookie, slug, {
        name: 'main only',
        scopes: ['content:read', 'content:write'],
        env: 'main',
      })
      const any = await createKey(app, cookie, slug, {
        name: 'anywhere',
        scopes: ['content:read', 'content:write'],
      })
      bound = basicAuth(main.keyId, main.secret)
      free = basicAuth(any.keyId, any.secret)
    })

    it('writes to its own environment', async () => {
      await request(app.getHttpServer())
        .put(`/api/v1/projects/${slug}/envs/main/documents/landing/hero`)
        .set('Authorization', bound)
        .send({ type: 'json', content: { v: 1 } })
        .expect(200)
    })

    it('is refused on every other environment, and says why', async () => {
      const res = await request(app.getHttpServer())
        .put(`/api/v1/projects/${slug}/envs/staging/documents/landing/hero`)
        .set('Authorization', bound)
        .send({ type: 'json', content: { v: 1 } })
        .expect(403)
      expect(res.body).toEqual({
        error: 'forbidden',
        message: 'This key is bound to another environment.',
      })
    })

    it('a project-wide key still reaches both', async () => {
      for (const env of ['main', 'staging']) {
        await request(app.getHttpServer())
          .put(`/api/v1/projects/${slug}/envs/${env}/documents/landing/free`)
          .set('Authorization', free)
          .send({ type: 'json', content: { v: 1 } })
          .expect(200)
      }
    })

    it('is still not a delivery key', async () => {
      await request(app.getHttpServer())
        .get(`/d/v1/${slug}/main/content/landing/hero`)
        .set('Authorization', bound)
        .expect(403)
    })
  })
```
If `documents.e2e-spec.ts` is not the natural home (check whether `keys.e2e-spec.ts` already has a "keys against the management API" block around line 190–310 with `read`/`write`/`delivery`/`elsewhere` keys — it does), put this `describe` there instead and reuse that block's fixture style; the assertions stay the same.

- [ ] **Step 2: Run to verify failure**

Run: `source ~/.nvm/nvm.sh && nvm use 26 && docker compose up -d && npm test -w apps/api -- keys.e2e documents.e2e`
Expected: the first mint test fails with 422 `A CLI key works across every environment…`; the bound-key tests fail (422 at mint).

- [ ] **Step 3: Implement**

`apps/api/src/auth/actor.ts` — the key variant:
```ts
import type { KeyKind } from '../keys/scopes'

export type Actor =
  | { kind: 'user'; userId: string }
  | {
      kind: 'key'
      keyId: string
      projectId: string
      /** The environment the key is bound to, or `null` for every environment in the project. */
      envId: string | null
      /** `delivery` keys are confined to `/d/v1`; `cli` keys work against the management API. */
      keyKind: KeyKind
      scopes: string[]
    }
```
(`keys/scopes.ts` imports `Role` from `projects/roles` only — no cycle with `auth/actor.ts`.)

`apps/api/src/keys/guards/api-key.guard.ts:69-75` — add `keyKind: key.kind,` to the actor literal.

`apps/api/src/projects/guards/project-role.guard.ts` `authoriseKey` — replace the `envId` test and its comment:
```ts
    // `kind` is what makes a key a delivery key, and the management API is not
    // where one belongs. 403 rather than 404: the key is genuinely this
    // project's, so the project is no secret from it. (A CLI key bound to one
    // environment is still a CLI key; which environments it may touch is the
    // environment guard's question, not this one's.)
    if (actor.keyKind === 'delivery') throw new ForbiddenException(DELIVERY_KEY_ON_MANAGEMENT_API)
```
Search the file and the tests for any other `envId !== null` / `envId === null` inference of "delivery" and switch them to `keyKind`.

`apps/api/src/documents/environment-param.ts` — after `req.environment = …`:
```ts
export const KEY_BOUND_TO_OTHER_ENV = 'This key is bound to another environment.'

    // A key minted for one environment is that environment's hands and no
    // other's. The project is no secret from it (it is the project's own key),
    // so this is a 403 that says what is wrong, not a 404 that hides it.
    const actor = req.actor
    if (
      actor?.kind === 'key' &&
      actor.envId !== null &&
      actor.envId !== req.environment._id.toString()
    ) {
      throw new ForbiddenException(KEY_BOUND_TO_OTHER_ENV)
    }
    return true
```
(add `ForbiddenException` to the `@nestjs/common` import). `EnvironmentParamGuard` runs after `ActorGuard`/`ProjectRoleGuard` on every `:env` controller (`documents`, `versions`, `publishing`, `sync` — confirm with `grep -rn EnvironmentParamGuard apps/api/src`), so this one check covers all of them.

`apps/api/src/keys/keys.service.ts` — delete the `else if (input.envId) { … }` branch and its comment; replace with:
```ts
    // A CLI key may be bound to one environment — a CI job that deploys `main`
    // has no business writing to `staging` — or to none, which is every
    // environment in the project. Either is a real permission model; the
    // controller has already turned the environment's key into an id.
```
(no code — the branch simply goes away).

`apps/api/src/keys/keys.controller.ts:103-109` — description:
```ts
      'Owners only, and the only response that ever carries the secret. A ' +
      '`delivery` key needs an `env` and is confined to `/d/v1`; a `cli` key ' +
      'works against the management API — across every environment, or bound ' +
      'to the one named in `env`.',
```
Also update the `env` field description at line ~42–44 if it says CLI keys take none.

Spec §4.7 (line ~229): change "`kind: cli` keys carry explicit scopes" to "`kind: cli` keys carry explicit scopes (`content:read`, `content:write`, `content:publish`) and are either project-wide (`envId: null`) or bound to one environment, in which case the management API refuses them on every other environment with 403."

- [ ] **Step 4: Regenerate, run, commit**

Run: `npm run openapi && npm run api:types && npm test -w apps/api && npm run lint`
Expected: all green (469 + new tests); `git status` shows `openapi.json` and `apps/dashboard/src/api/schema.d.ts` changed (description text only).

```bash
git add apps/api openapi.json apps/dashboard/src/api/schema.d.ts docs/superpowers/specs
git commit -m "feat(api): let a cli key be bound to one environment

Spec 4.7 models envId on every key with null meaning all environments;
the API refused it for cli keys and the management guard inferred
'delivery' from a non-null envId. The actor now carries the key's kind,
the guard reads that, and the environment guard refuses an env-bound key
on every other environment with a 403 that says so."
```

---

### Task 2: Per-prefix `locales` in `sync/diff` and `sync/bulk`

**Files:**
- Modify: `apps/api/src/sync/inputs.ts`, `apps/api/src/sync/sync-query.service.ts:47-100`, `apps/api/src/sync/sync.service.ts` (`diff`, `prepareLocals`, `prepareBatch`, `bulk`), `apps/api/src/sync/sync.controller.ts` (descriptions), spec §5.1 (lines ~348–352) and §7.1 (after the rules list)
- Test: `apps/api/test/sync.e2e-spec.ts`
- Regenerate: `openapi.json`, `apps/dashboard/src/api/schema.d.ts`

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces (from `sync/inputs.ts`): `syncScopeSchema = z.object({ prefix: z.string(BAD_PREFIX), locales: z.array(z.string()).min(1).max(64).optional() })`, `type SyncScope = { prefix: string; locales?: string[] }`, `diffSchema = z.object({ scope: z.array(syncScopeSchema).min(1).max(MAX_PREFIXES), documents: … })`, `bulkSchema` gains `scope: z.array(syncScopeSchema).max(MAX_PREFIXES).optional()`, `parseScope(project, raw: SyncScope[], message): SyncScope[]` (validates every prefix with `isFolderPrefix` and every locale against `project.locales`; 422 fields `scope.N.prefix` / `scope.N.locales`), `inScope(scope: SyncScope[], key: string, locale: string): boolean` (some entry whose prefix the key starts with and whose `locales` is absent or contains the locale). The old `prefixes` field and `parsePrefixes`/`isUnderAny` are removed (no consumer exists yet — the dashboard never calls sync; the SDK does not either).
- `SyncQueryService.remoteUnder(ctx, scope: SyncScope[]): Promise<RemoteEntry[]>`.

- [ ] **Step 1: Failing tests**

In `apps/api/test/sync.e2e-spec.ts`: first, mechanically change every existing `prefixes: [...]` in diff bodies to `scope: [{ prefix: '…' }, …]` (same prefixes, no locales) — the existing tests must keep passing with the new shape. Then add a `describe('locale-narrowed scope', …)` using the file's `fixture()`:

```ts
  describe('locale-narrowed scope', () => {
    let fx: Fixture
    let heroEn: Remote
    let heroDe: Remote

    beforeAll(async () => {
      fx = await fixture(['en', 'de'])
      heroEn = await fx.write('landing/hero', { v: 1 }, 'en')
      heroDe = await fx.write('landing/hero', { v: 1 }, 'de')
      await fx.write('landing/cta', { v: 1 }, 'de')
    })

    it('never reports a locale outside the scope as missing locally', async () => {
      const res = await fx.cli
        .diff({
          scope: [{ prefix: 'landing/', locales: ['en'] }],
          documents: [
            {
              key: 'landing/hero',
              locale: 'en',
              hash: heroEn.hash,
              lockHash: heroEn.hash,
              lockVersion: heroEn.version,
            },
          ],
        })
        .expect(200)
      const results = res.body.results as DiffResult[]
      expect(results).toEqual([
        expect.objectContaining({ key: 'landing/hero', locale: 'en', status: 'unchanged' }),
      ])
      // Neither hero@de nor cta@de appear — they are another repository's concern.
      expect(results.some((r) => r.locale === 'de')).toBe(false)
    })

    it('refuses a local entry whose locale the scope does not cover', async () => {
      const res = await fx.cli
        .diff({
          scope: [{ prefix: 'landing/', locales: ['en'] }],
          documents: [{ key: 'landing/hero', locale: 'de', hash: heroDe.hash }],
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'documents.0.locale': 'This locale is outside the scope you named.',
      })
    })

    it('refuses a scope locale the project does not have', async () => {
      const res = await fx.cli
        .diff({ scope: [{ prefix: 'landing/', locales: ['fr'] }], documents: [] })
        .expect(422)
      expect(res.body.fields).toEqual({ 'scope.0.locales': 'This project does not have a fr locale.' })
    })

    it('two entries for one prefix widen the scope rather than fight', async () => {
      const res = await fx.cli
        .diff({
          scope: [
            { prefix: 'landing/', locales: ['en'] },
            { prefix: 'landing/', locales: ['de'] },
          ],
          documents: [],
        })
        .expect(200)
      const locales = (res.body.results as DiffResult[]).map((r) => `${r.key}@${r.locale}`).sort()
      expect(locales).toEqual(['landing/cta@de', 'landing/hero@de', 'landing/hero@en'])
    })

    it('a scoped push refuses entries and deletions outside the scope, applying nothing', async () => {
      const before = await fx.countVersions('landing/hero', 'de')
      const res = await fx.cli
        .bulk({
          scope: [{ prefix: 'landing/', locales: ['en'] }],
          documents: [{ key: 'landing/hero', locale: 'de', type: 'json', content: { v: 2 } }],
          deletions: [{ key: 'landing/cta', locale: 'de' }],
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'documents.0.locale': 'This locale is outside the scope you named.',
        'deletions.0.locale': 'This locale is outside the scope you named.',
      })
      expect(await fx.countVersions('landing/hero', 'de')).toBe(before)
    })

    it('a push without a scope is unrestricted, as before', async () => {
      await fx.cli
        .bulk({ documents: [{ key: 'landing/hero', locale: 'de', type: 'json', content: { v: 3 } }] })
        .expect(200)
    })

    it('the whole-project prefix narrows by locale too', async () => {
      const res = await fx.cli
        .diff({ scope: [{ prefix: '', locales: ['de'] }], documents: [] })
        .expect(200)
      const results = res.body.results as DiffResult[]
      expect(results.length).toBeGreaterThan(0)
      expect(results.every((r) => r.locale === 'de')).toBe(true)
    })
  })
```
A key outside every prefix keeps its existing message (`This document is outside the folders you named.`) on `documents.N.key`; a locale outside the matching prefixes' locales gets the new message on `documents.N.locale`.

- [ ] **Step 2: Run to verify failure**

Run: `npm test -w apps/api -- sync.e2e`
Expected: every diff/bulk test fails on the missing `prefixes` (422) or on unknown `scope`.

- [ ] **Step 3: Implement**

`apps/api/src/sync/inputs.ts` — replace the `prefixes` parts:
```ts
export const MAX_SCOPE_ENTRIES = 50
export const MAX_SCOPE_LOCALES = 64

/**
 * One folder a working copy manages, optionally in some of its locales only.
 *
 * Mirrors the CLI's `sync: [{ prefix, locales }]` (spec §7.1) entry for entry:
 * the server is told exactly what the checkout is responsible for, so "absent
 * locally" can be distinguished from "not this repository's concern" — in
 * both dimensions.
 */
export const syncScopeSchema = z.object({
  prefix: z.string(BAD_PREFIX),
  locales: z
    .array(z.string('Name a locale.'), 'Name the locales, or leave this out for all of them.')
    .min(1, 'Name at least one locale, or leave this out for all of them.')
    .max(MAX_SCOPE_LOCALES, `Name at most ${MAX_SCOPE_LOCALES} locales.`)
    .optional(),
})

export type SyncScope = z.infer<typeof syncScopeSchema>

const scopeArray = z
  .array(syncScopeSchema, 'Name the folders this working copy manages.')
  .max(MAX_SCOPE_ENTRIES, `Name at most ${MAX_SCOPE_ENTRIES} folders.`)

export const diffSchema = z.object({
  scope: scopeArray.min(1, 'Name at least one folder, or "" for the whole project.'),
  documents: z
    .array(localEntrySchema, 'Send the documents this working copy holds.')
    .max(MAX_DIFF_DOCUMENTS, `Send at most ${MAX_DIFF_DOCUMENTS} documents at a time.`),
})

export const bulkSchema = z.object({
  /** Optional: when present, every entry and deletion must fall inside it. */
  scope: scopeArray.optional(),
  documents: /* unchanged */,
  deletions: /* unchanged */,
})

export const OUTSIDE_PREFIXES = 'This document is outside the folders you named.'
export const OUTSIDE_LOCALES = 'This locale is outside the scope you named.'

/** The scope, with every prefix and locale checked — a 422 names each bad entry. */
export function parseScope(project: ProjectDocument, raw: SyncScope[], message: string): SyncScope[] {
  const fields: FieldErrors = {}
  raw.forEach((entry, index) => {
    if (!isFolderPrefix(entry.prefix)) fields[`scope.${index}.prefix`] = BAD_PREFIX
    const unknown = entry.locales?.find((locale) => !project.locales.includes(locale))
    if (unknown !== undefined) {
      fields[`scope.${index}.locales`] = `This project does not have a ${unknown} locale.`
    }
  })
  if (Object.keys(fields).length > 0) throw new FieldValidationException(fields, message)
  return raw
}

/** Whether some scope entry covers this key in this locale. */
export function inScope(scope: SyncScope[], key: string, locale: string): boolean {
  return scope.some(
    (entry) => key.startsWith(entry.prefix) && (!entry.locales || entry.locales.includes(locale)),
  )
}

/** Whether some scope entry covers this key in *any* locale — the folder half of `inScope`. */
export function underAnyPrefix(scope: SyncScope[], key: string): boolean {
  return scope.some((entry) => key.startsWith(entry.prefix))
}
```
(import `ProjectDocument` from `../projects/schemas/project.schema`; delete `MAX_PREFIXES`, `parsePrefixes`, `isUnderAny`.)

`apps/api/src/sync/sync-query.service.ts` `remoteUnder(ctx, scope: SyncScope[])`:
```ts
    // One `$or` branch per scope entry: the key range of its prefix (none for
    // `''`, which is every key) narrowed by its locales (none when unnamed).
    // A branch with neither is the whole environment, and then the `$or` is
    // dropped rather than written as a tautology Mongo would scan for.
    const branches = scope.map((entry) => {
      const branch: Record<string, unknown> = {}
      if (entry.prefix !== '') branch.key = { $gte: entry.prefix, $lt: entry.prefix + ABOVE_EVERY_KEY }
      if (entry.locales) branch.locale = { $in: entry.locales }
      return branch
    })
    if (!branches.some((branch) => Object.keys(branch).length === 0)) filter.$or = branches
```
(keep the rest of the method as is.)

`apps/api/src/sync/sync.service.ts`:
- `diff`: `const scope = parseScope(ctx.project, input.scope, COULD_NOT_DIFF)`; `prepareLocals(ctx, scope, …)`; `remoteUnder(ctx, scope)`.
- `prepareLocals(ctx, scope: SyncScope[], documents)`: after resolving the key and locale,
  ```ts
      if (!underAnyPrefix(scope, prepared.parsed.key)) {
        fields[`${at}.key`] = OUTSIDE_PREFIXES
        return
      }
      if (!inScope(scope, prepared.parsed.key, prepared.locale)) {
        fields[`${at}.locale`] = OUTSIDE_LOCALES
        return
      }
  ```
- `bulk`: `const scope = input.scope ? parseScope(ctx.project, input.scope, COULD_NOT_PUSH) : null`; pass to `prepareBatch(ctx, input, scope)`, which applies the same two checks to every write (`documents.N.*`) and every deletion (`deletions.N.*`) when `scope` is non-null, collecting into the same `fields` map so one 422 names everything.

`apps/api/src/sync/sync.controller.ts` — descriptions: diff: "Send the scope this checkout manages — folders, each optionally narrowed to some locales — and the hash of every file in it; …". bulk: add "An optional `scope` makes the server refuse any entry outside it, so a mis-configured checkout cannot push past its own config."

Spec §5.1 (the `sync/diff` paragraph): "`sync/diff` receives `{ scope: [{ prefix, locales? }], documents: [{ key, locale, hash, lockHash?, lockVersion? }] }` and returns a per-document status computed against current server state, restricted to the scope — it never reports on content the caller did not claim, in either dimension. `sync/bulk` receives a batch of upserts and deletions (optionally under the same `scope`, which it enforces) and applies them in one transaction, returning per-document results." Spec §7.1: after the rules list add "The API mirrors the scope: `sync/diff` and `sync/bulk` take the same `[{ prefix, locales }]` list and refuse an entry outside it."

- [ ] **Step 4: Regenerate, run, commit**

Run: `npm run openapi && npm run api:types && npm test -w apps/api && npm run lint`

```bash
git add apps/api openapi.json apps/dashboard/src/api/schema.d.ts docs/superpowers/specs
git commit -m "feat(api): scope sync by folder and locale

Spec 7.1 lets a checkout manage only some locales of a folder. The diff
and push bodies now take the CLI's own scope shape, the remote query
narrows by locale as well as key range, and an entry outside the scope
is refused rather than compared or applied."
```

---

### Task 3: `baseHash` on `sync/bulk` — atomic conflict refusal

**Files:**
- Create: `apps/api/src/common/errors/base-mismatch.ts`
- Modify: `apps/api/src/sync/inputs.ts` (entries), `apps/api/src/sync/sync.service.ts` (`applyBatch`), `apps/api/src/documents/documents.service.ts` (`headOf`), `apps/api/src/openapi/errors.ts` (`BaseMismatch` view + `baseMismatch` key), `apps/api/src/sync/sync.controller.ts` (bulk `errors:` + description), spec §5.1 and §7.3
- Test: `apps/api/test/sync.e2e-spec.ts`
- Regenerate: `openapi.json`, `apps/dashboard/src/api/schema.d.ts`

**Interfaces:**
- Consumes: Task 2's `bulkSchema`/`prepareBatch` (`PreparedWrite`/`PreparedDeletion` gain `base?: string | null`).
- Produces: `BaseMismatchException(conflicts: BaseConflict[])` → 409 `{ error: 'base_mismatch', message: 'Another writer changed these documents; pull and retry.', conflicts: [{ key, locale, remoteVersion: number | null, remoteHash: string | null }] }`; `DocumentsService.headOf(session: ClientSession, ctx: ContentContext, key: string, locale: string): Promise<{ version: number; hash: string } | null>` (`null` when no live document or no current version).
- Entry field: `baseHash?: string | null` — a 64-hex sha-256 (the `contentHash`/`remoteHash` string) meaning "the head I last synced", or `null` meaning "there must be no live document"; absent means "don't check".

- [ ] **Step 1: Failing tests**

Add to `apps/api/test/sync.e2e-spec.ts`:

```ts
  describe('push with a base', () => {
    let fx: Fixture
    let hero: Remote

    beforeAll(async () => {
      fx = await fixture()
      await fx.write('landing/hero', { v: 1 })
      hero = await fx.write('landing/hero', { v: 2 })
      await fx.write('landing/cta', { v: 1 })
    })

    it('applies a batch whose bases match the heads', async () => {
      const res = await fx.cli
        .bulk({
          documents: [
            { key: 'landing/hero', locale: 'en', type: 'json', content: { v: 3 }, baseHash: hero.hash },
            { key: 'landing/new', locale: 'en', type: 'json', content: { v: 1 }, baseHash: null },
          ],
        })
        .expect(200)
      expect((res.body.results as BulkResult[]).map((r) => r.status)).toEqual(['updated', 'created'])
    })

    it('refuses the whole batch on one stale base, naming every conflict', async () => {
      const head = await fx.write('landing/hero', { v: 4 }) // the server moved on
      const ctaBefore = await fx.countVersions('landing/cta')
      const res = await fx.cli
        .bulk({
          documents: [
            { key: 'landing/cta', locale: 'en', type: 'json', content: { v: 9 } },
            { key: 'landing/hero', locale: 'en', type: 'json', content: { v: 5 }, baseHash: hero.hash },
          ],
          deletions: [{ key: 'landing/new', locale: 'en', baseHash: 'f'.repeat(64) }],
        })
        .expect(409)
      expect(res.body).toEqual({
        error: 'base_mismatch',
        message: 'Another writer changed these documents; pull and retry.',
        conflicts: [
          { key: 'landing/hero', locale: 'en', remoteVersion: head.version, remoteHash: head.hash },
          expect.objectContaining({ key: 'landing/new', locale: 'en', remoteVersion: 1 }),
        ],
      })
      // Nothing from the batch landed — not even the entry that carried no base.
      expect(await fx.countVersions('landing/cta')).toBe(ctaBefore)
    })

    it('a null base on a document that exists is a conflict', async () => {
      const res = await fx.cli
        .bulk({
          documents: [{ key: 'landing/hero', locale: 'en', type: 'json', content: { v: 6 }, baseHash: null }],
        })
        .expect(409)
      expect(res.body.conflicts).toHaveLength(1)
    })

    it('a base on a deletion must match the head too', async () => {
      const head = await fx.write('landing/cta', { v: 2 })
      await fx.cli
        .bulk({ deletions: [{ key: 'landing/cta', locale: 'en', baseHash: head.hash }] })
        .expect(200)
    })

    it('rejects a malformed base before touching the database', async () => {
      const res = await fx.cli
        .bulk({
          documents: [{ key: 'landing/hero', locale: 'en', type: 'json', content: {}, baseHash: 'nope' }],
        })
        .expect(422)
      expect(res.body.fields).toEqual({ 'documents.0.baseHash': 'Send the 64-character hash from the lock file.' })
    })
  })
```
Also, in the existing `describe('bulk')` retry-exhaustion test (the one using `losingSession()`), confirm its 409 still has `error: 'conflict'` — the two 409 envelopes are distinct.

- [ ] **Step 2: Run to verify failure**

Run: `npm test -w apps/api -- sync.e2e`
Expected: the base tests fail (`baseHash` unknown → the batch applies, 200 where 409 was expected; the malformed test gets 200).

- [ ] **Step 3: Implement**

`apps/api/src/common/errors/base-mismatch.ts`:
```ts
import { HttpException, HttpStatus } from '@nestjs/common'

export type BaseConflict = {
  key: string
  locale: string
  remoteVersion: number | null
  remoteHash: string | null
}

export type BaseMismatchBody = { error: 'base_mismatch'; message: string; conflicts: BaseConflict[] }

export const BASE_MISMATCH = 'Another writer changed these documents; pull and retry.'

/**
 * A push whose picture of the server is out of date.
 *
 * Its own code rather than `conflict`: that one means "you lost a race, retry
 * as you are", this one means "what you are holding is stale, pull first" —
 * a CLI has to tell them apart, and a status code cannot.
 */
export class BaseMismatchException extends HttpException {
  constructor(conflicts: BaseConflict[]) {
    const body: BaseMismatchBody = { error: 'base_mismatch', message: BASE_MISMATCH, conflicts }
    super(body, HttpStatus.CONFLICT)
  }
}
```

`apps/api/src/sync/inputs.ts` — a shared field:
```ts
const BAD_BASE = 'Send the 64-character hash from the lock file.'
const baseHashSchema = z
  .string(BAD_BASE)
  .regex(/^[0-9a-f]{64}$/, BAD_BASE)
  .nullable()
  .optional()
```
added as `baseHash: baseHashSchema` to both the `documents` entry (`documentBodySchema.extend({ key, locale, baseHash })`) and `deletionSchema`. In `sync.service.ts`, `PreparedWrite`/`PreparedDeletion` carry `base: string | null | undefined` (copy `document.baseHash` through in `prepareBatch`; `undefined` = unchecked).

`apps/api/src/documents/documents.service.ts` — next to `writeInSession`:
```ts
  /**
   * The current version of a live document, as a client would have recorded
   * it: the number and hash a `sync/diff` reports as `remoteVersion`/`remoteHash`.
   * `null` for no such document, a deleted one, or one with no version yet.
   */
  async headOf(
    session: ClientSession,
    ctx: ContentContext,
    key: string,
    locale: string,
  ): Promise<{ version: number; hash: string } | null> {
    const document = await this.documents
      .findOne({ projectId: ctx.project._id, envId: ctx.environment._id, key, locale, deletedAt: null })
      .select({ currentVersionId: 1 })
      .session(session)
      .exec()
    if (!document?.currentVersionId) return null
    const version = await this.versions
      .findById(document.currentVersionId)
      .select({ number: 1, contentHash: 1 })
      .session(session)
      .exec()
    return version ? { version: version.number, hash: version.contentHash } : null
  }
```

`apps/api/src/sync/sync.service.ts` `applyBatch` — inside `session.withTransaction`, before the writes:
```ts
        await this.assertBases(session, ctx, writes, deletions)
```
with
```ts
  /**
   * Every entry that named a base is checked against the head it will be
   * applied to — inside the transaction, so the check and the write see one
   * snapshot. One mismatch refuses the whole batch: a push is one change to
   * the working copy, and half of it landing is the state the lock file can
   * least describe.
   */
  private async assertBases(
    session: ClientSession,
    ctx: ContentContext,
    writes: PreparedWrite[],
    deletions: PreparedDeletion[],
  ): Promise<void> {
    const conflicts: BaseConflict[] = []
    const entries = [
      ...writes.map((w) => ({ key: w.parsed.key, locale: w.locale, base: w.base })),
      ...deletions.map((d) => ({ key: d.parsed.key, locale: d.locale, base: d.base })),
    ]
    for (const entry of entries) {
      if (entry.base === undefined) continue
      const head = await this.documents.headOf(session, ctx, entry.key, entry.locale)
      const matches = entry.base === null ? head === null : head?.hash === entry.base
      if (!matches) {
        conflicts.push({
          key: entry.key,
          locale: entry.locale,
          remoteVersion: head?.version ?? null,
          remoteHash: head?.hash ?? null,
        })
      }
    }
    if (conflicts.length > 0) throw new BaseMismatchException(conflicts)
  }
```
`BaseMismatchException` is not a lost race (`isLostRace` is false for it), so the retry loop in `bulk` rethrows it untouched and `withTransaction` aborts — nothing applied. Confirm `withTransaction` propagates a non-transient throw from the callback without retrying (it does; the existing `WriteConflict` handling is separate).

`apps/api/src/openapi/errors.ts` — add the view:
```ts
  BaseMismatch: z
    .object({
      error: z.literal('base_mismatch'),
      message: z.string(),
      conflicts: z.array(
        z.object({
          key: z.string(),
          locale: z.string(),
          remoteVersion: z.number().nullable(),
          remoteHash: z.string().nullable(),
        }),
      ),
    })
    .meta({
      description:
        'A push named a base for some documents and the server has moved past it. ' +
        'Nothing was applied. `conflicts` lists each one with the head it has now; ' +
        'pull, resolve, and push again.',
    }),
```
and the error key:
```ts
  baseMismatch: {
    status: 409,
    description:
      'Either a lost race (`conflict` — retry as you are) or a stale base ' +
      '(`base_mismatch` — pull first); the body says which.',
    schema: { oneOf: [errorRef('Conflict'), errorRef('BaseMismatch')] },
  },
```
In `sync.controller.ts` the bulk route's `errors:` becomes `['forbiddenBatch', 'notFound', 'baseMismatch', 'payloadTooLarge', 'validation']` (replacing `conflict` — the 409 slot now documents both envelopes; check `api-route.decorator.ts` allows one key per status — it does, keys map to statuses). Description: add "Any entry may carry `baseHash` — the head the lock file recorded, or `null` for 'must not exist yet'; one stale base refuses the whole batch with 409 `base_mismatch`."

Spec §5.1: append to the `sync/bulk` sentence: "Each entry may carry `baseHash`; a stale base refuses the whole batch with 409 `base_mismatch` listing the conflicts, so the three-way diff's verdict is enforced at the moment of writing, not only at the moment of comparing." Spec §7.3: after "`push` and `pull` both refuse to run with unresolved conflicts unless forced." add "`push` sends each document's lock hash as `baseHash` (omitted under `--force`), so a change that lands between `diff` and `push` is refused by the server rather than overwritten."

- [ ] **Step 4: Regenerate, run, commit**

Run: `npm run openapi && npm run api:types && npm test -w apps/api && npm run lint`

```bash
git add apps/api openapi.json apps/dashboard/src/api/schema.d.ts docs/superpowers/specs
git commit -m "feat(api): refuse a push whose bases are stale

The CLI's three-way diff decides client-side; nothing stopped a write
landing between diff and push. Each batch entry may now carry the lock
file's hash, every base is checked inside the batch's transaction, and one
mismatch refuses the whole batch with 409 base_mismatch listing the heads."
```

---

## Self-review

**Spec coverage:** §4.7 `envId (null = all environments)` for CLI keys — Task 1. §7.1 "An optional `locales` narrows a prefix further" and "never reported as a deletion" outside scope — Task 2 (diff never reports, bulk refuses under a scope). §7.3 conflict enforcement at write time — Task 3. §5.1 route descriptions amended in each task. The role-exposure item is deferred by decision (Quillet 14).

**Placeholder scan:** none; `/* unchanged */` in Task 2's `bulkSchema` marks fields the task does not touch (their code is in the file at lines 43–52 today).

**Type consistency:** `SyncScope`, `parseScope`, `inScope`, `underAnyPrefix` (Task 2) are what Task 3's `prepareBatch` already runs before `assertBases`; `PreparedWrite`/`PreparedDeletion.base` (Task 3) is read only by `assertBases`; `headOf` returns `{ version, hash }` matching `RemoteEntry`'s field names; `BaseConflict` mirrors `DiffResult`'s `remoteVersion`/`remoteHash` so the CLI parses both with one type.

## Definition of done

- `npm test -w apps/api` green with the new cases (≥ 469 + 17); `npm run lint` clean; `openapi.json` and `apps/dashboard/src/api/schema.d.ts` regenerated and committed in each task; spec paragraphs amended.
- Notion **Quillet 19** (created at execution start: "Sync contract for the CLI") moves In development → Done; Quillet 14's three implemented decisions are marked done on that page.
