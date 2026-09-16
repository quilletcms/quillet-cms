# Quillet Editorial Confidence, Stage 1 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Before an editor confirms a publish, tell them which live documents and locales it changes and why it would be refused (F1); show per-locale translation completeness for a document and missing translations in the content index (F3, derived states only); and keep one index of what Quillet has actually implemented versus only designed (F7).

**Architecture:** F1 adds one read route, `GET …/envs/{env}/publish-impact/{key}`, answered by a dry run of the real publish (the same `assertPublishable` checks, inside a transaction that is always rolled back) plus a walk of the `refs[]` index restricted to *published* bodies. The dashboard's Publish button opens a confirmation that reads that route before letting the person confirm. F3 adds one read route, `GET …/envs/{env}/translations/{key}`, that resolves every locale of a key the way a save and a publish already do (`defaultLocaleBodies` + `mergedBody` + the schema's shared paths) and reports a state per locale; the editor gets a Translations panel and the content index counts missing locales client-side. F7 is a Markdown table that every later task keeps true.

**Tech Stack:** NestJS 12 (Express 5), Mongoose 9, zod 4, Jest 30 + supertest for the API; React 19, TanStack Query/Router, Vitest + Testing Library + MSW for the dashboard.

**Spec:** `docs/reviews/2026-09-15-feature-review.md` (F1, F3, F7 sections; the scope below is the "Suggested first scope" of each, with F3 narrowed to the three derived states and F7 done first). F2 (website preview) is **not** in this plan: it needs a design pass of its own (token scope, TTL, preview URL configuration) and gets a separate plan. F3's "Needs review" state, block IDs, and F1's named releases are explicitly deferred by the review.

## Global Constraints

- **Branch:** create `feat/editorial-confidence-stage-1` from the current `IegorKozakov/main-4` head (`1656fec`) before Task 1. Never push; the user merges.
- **No new dependency.**
- **Environment:** `source ~/.nvm/nvm.sh && nvm use 26` in every shell (Node 22 is the machine default and the repo needs `>=26`). `node_modules` is **absent** in this worktree: run `npm install` at the repo root once. Mongo (27017), Redis (6381) and MinIO (9002) are already running in Docker from the main checkout; **never** run `docker compose up/down` here.
- **API tests are safe from this worktree** as of 2026-09-15: the harness namespaces Redis keys per run. Run `npm test -w apps/api` plainly. Never run two Jest runs at once.
- **Dashboard tests live under `apps/dashboard/test/`** — `vitest.config.ts` includes only `test/**/*.test.{ts,tsx}`, so a test beside its component under `src/` never runs. Helpers come from `../render`, `../msw/fixtures`, `../msw/state`, `../msw/server`.
- **Playwright (`npm run e2e -w apps/dashboard`) must NOT be run from this worktree**: it would attach to the main checkout's dashboard on 5173. Edit the e2e specs where this plan says so, but verify them by reading only, and say so in the report.
- **Suites:** `npm test -w apps/api`, `npm test -w apps/dashboard`, `npm run lint` (repo-wide; includes `prettier --check` over markdown), `npm run build` (the only thing that typechecks the dashboard).
- `npm run openapi` regenerates `openapi.json` (byte-for-byte drift test at `apps/api/test/openapi.spec.ts`); `npm run api:types` regenerates `apps/dashboard/src/api/schema.d.ts`. Run both after any change to a route, a view schema, or `RESPONSE_VIEWS`, and commit both.
- **Prettier** `{ semi: false, singleQuote: true, printWidth: 100, trailingComma: 'all' }`. Comment voice matches the surrounding code: short docblocks that say *why*, not *what*.
- **Commits:** conventional prefix, imperative subject, a body that says why, ending with `Co-Authored-By: <model> <noreply@anthropic.com>` where `<model>` is the model actually writing that commit (read your own session's attribution reminder; do not copy a name from this plan).
- **Never weaken an existing assertion** to make something pass. If one breaks, extend its expectation or its setup without narrowing what it proves, and say so in your report.
- **Vocabulary on screen:** "document", "locale", "translation", "live". Do not introduce "release", "impact" or "dry run" into user-facing copy; those are API and code words.

---

## File Structure

```
docs/
  feature-status.md                                   NEW (Task 1). The F7 index.
README.md                                             + Layout entry; + "What changed for clients" subsection (Task 9)

apps/api/src/documents/
  resolved.ts                                         + export REFERRER_HOPS (moved from delivery-cache.service.ts)
  publishing.service.ts                               + dryRun(); DryRunRollback; export NOTHING_TO_PUBLISH
  publish-impact.service.ts                           NEW. PublishImpactService.impact()
  publishing.controller.ts                            + GET publish-impact/*key
  translations.service.ts                             NEW. TranslationsService.translations(), TRANSLATION_STATES
  documents.controller.ts                             + GET translations/*key; export localeQuerySchema
  views.schema.ts                                     + publishImpactViewSchema, translationStatusSchema, translationsViewSchema
  views.ts                                            + PublishImpactView, TranslationStatus, TranslationsView types
  documents.module.ts                                 + PublishImpactService, TranslationsService providers
apps/api/src/delivery/
  delivery-cache.service.ts                           imports REFERRER_HOPS from ../documents/resolved
apps/api/src/openapi/
  components.ts                                       + PublishImpactView, TranslationsView in RESPONSE_VIEWS
apps/api/test/
  publish-impact.e2e-spec.ts                          NEW
  translations.e2e-spec.ts                            NEW
openapi.json, apps/dashboard/src/api/schema.d.ts      regenerated

apps/dashboard/src/
  api/keys.ts                                         + qk.publishImpact, qk.translations
  api/hooks/publishing.ts                             + publishImpactQuery, usePublishImpact; translations invalidation
  api/hooks/translations.ts                           NEW. translationsQuery, useTranslations
  api/hooks/documents.ts                              put/delete/rename also invalidate qk.translations
  components/versions/publish-dialog.tsx              NEW. PublishDialog (the confirmation)
  components/versions/publish-controls.tsx            Publish opens PublishDialog; new props
  components/editor/document-editor.tsx               wires PublishDialog; drops the publish banner; + locales prop; + TranslationsPanel
  components/editor/translations-panel.tsx            NEW
  components/content/content-rows.ts                  ContentRow.missing; contentRows() takes locales
  components/content/content-table.tsx                Locales cell shows the missing count
  routes/_app/p.$project/content.$.tsx                passes project.locales to DocumentEditor
  routes/_app/p.$project/content.index.tsx (or wherever contentRows is called — grep)  passes project.locales
apps/dashboard/test/
  msw/handlers.ts                                     + publish-impact and translations handlers; keyOf() resources
  msw/fixtures.ts                                     + PublishImpactView, TranslationsView type exports
  versions/publish-controls.test.tsx                  updated for the dialog; new cases
  versions/publish-dialog.test.tsx                    NEW
  routes/document-versions.test.tsx                   two clicks to publish
  builder/save.test.tsx                               two clicks to publish
  editor/translations-panel.test.tsx                  NEW
  content/content-rows.test.ts                        + missing
  content/index.test.tsx                              + "1 missing"
apps/dashboard/e2e/flow.spec.ts, components.spec.ts   confirm step added (edited, not run)
```

---

## Part A — F7: the feature-status index

### Task 1: Write `docs/feature-status.md` and link it

**Files:**
- Create: `docs/feature-status.md`
- Modify: `README.md` (the `## Layout` block near line 1943)

**Interfaces:**
- Produces: a table later tasks append rows to (Task 9 marks F1 and F3 implemented).

- [ ] **Step 1: Create the branch and install**

```bash
source ~/.nvm/nvm.sh && nvm use 26
git checkout -b feat/editorial-confidence-stage-1
npm install
```

- [ ] **Step 2: Verify each row before writing it**

The table below was drafted from a source read on 2026-09-16. Before writing the file, confirm every row with the grep beside it, and correct any status that the code contradicts. A row's Evidence column must name a test file or a route id that exists.

```bash
cd apps/api
grep -rn "id: '" src --include='*.controller.ts' | sed "s/.*id: '\([^']*\)'.*/\1/" | sort   # every route id
ls test/*.e2e-spec.ts
grep -rln "webhook" src | head                                                            # webhooks: designed or built?
grep -rn "promot" src --include='*.ts' -l | grep -v test                                  # promotion: only comments?
cd ../dashboard && ls test test/builder test/preview test/media
```

- [ ] **Step 3: Write the index**

```markdown
# Feature status

One row per feature: what it is for, whether it works, and where that is
proven. Status words mean exactly this:

- **implemented** — the route or screen exists and a listed test exercises it.
- **partial** — some of the outcome works; the Remaining column says what does not.
- **designed** — a specification exists and no code does.
- **deferred** — named in a review or spec and intentionally not started.

API and dashboard get separate statuses where they differ. The authoritative
specification is the one linked; a later spec that supersedes part of an
earlier one is named in the same cell.

Update this table in the same commit as the change it describes.

| Feature | Outcome for the user | API | Dashboard | Specification | Evidence | Remaining |
| --- | --- | --- | --- | --- | --- | --- |
| Documents, versions, save/publish | Edit content, keep history, choose what goes live | implemented | implemented | [CMS design](superpowers/specs/2026-09-09-quillet-cms-design.md) | `apps/api/test/documents.e2e-spec.ts`, `publishing.e2e-spec.ts`; `apps/dashboard/test/routes/document-versions.test.tsx` | — |
| Locales with per-field fallback | A translation inherits what it does not supply | implemented | implemented | CMS design §4.9 | `apps/api/test/merge.spec.ts`, `delivery.e2e-spec.ts`; `apps/dashboard/test/editor/translations.test.tsx` | Arrays fall back whole; shared-field rules inside lists are inert (feature review F3) |
| Translation status | See which locales are missing or partial | designed (this plan) | designed (this plan) | [Feature review F3](reviews/2026-09-15-feature-review.md) | — | "Needs review" state, block IDs |
| Schemas (components) and validation | Define content types; refuse bodies that do not match | implemented | implemented | [Components design](superpowers/specs/2026-09-11-quillet-components-design.md) | `apps/api/test/schemas.e2e-spec.ts`, `validate.spec.ts` | Schema-change impact workflow (F5) |
| Component builder | Build a component without writing JSON Schema | implemented | implemented | [Component builder design](superpowers/specs/2026-09-12-quillet-component-builder-design.md) | `apps/dashboard/test/builder/` | — |
| Components in content (inline and referenced) | Reuse a block by copy or by reference | implemented | implemented | [Components in content](superpowers/specs/2026-09-14-quillet-components-in-content-design.md) | `apps/api/test/references.e2e-spec.ts`; `apps/dashboard/test/editor/used-by-panel.test.tsx` | Insertion dialog does not yet explain copy vs. reference consequences (F4) |
| Publishing impact | Know which live documents a publish changes before confirming | designed (this plan) | designed (this plan) | [Feature review F1](reviews/2026-09-15-feature-review.md) | — | Named releases, scheduling, approvals |
| Pages and built-in preview | Author a page; preview it by field role | implemented | implemented | [Pages design](superpowers/specs/2026-09-14-quillet-pages-design.md) | `apps/api/test/pages.spec.ts`; `apps/dashboard/test/preview/` | Website (external) preview is future work in the spec (F2) |
| Content index | Find and sort every document in an environment | — | implemented | [Content index design](superpowers/specs/2026-09-14-quillet-content-index-design.md) | `apps/dashboard/test/content/` | Missing-translation count (this plan) |
| Environments | Separate prod from staging content | implemented | implemented | CMS design | `apps/api/test/environments.e2e-spec.ts` | — |
| Environment promotion | Move a set of changes between environments transactionally | designed | designed | [Promotion design](superpowers/specs/2026-09-12-quillet-environment-promotion-design.md) | — | Everything; the batch publish transaction is the foundation |
| Repository sync | Manage selected folders from a git repository | implemented | — | CMS design | `apps/api/test/sync.e2e-spec.ts` | Dashboard does not show which channel manages a folder (feature review, foundations table) |
| Delivery API and cache | Serve published content fast, with ETags | implemented | — | CMS design | `apps/api/test/delivery.e2e-spec.ts`, `delivery-cache.spec.ts` | — |
| Assets: storage, private files, folders, media library | Upload once, use across environments | implemented | implemented | [File storage](superpowers/specs/2026-09-12-quillet-file-storage-design.md), [private assets](superpowers/specs/2026-09-14-quillet-private-assets-design.md), [asset folders](superpowers/specs/2026-09-15-quillet-asset-folders-design.md), [media file structure](superpowers/specs/2026-09-15-quillet-media-file-structure-design.md) | `apps/api/test/assets*.e2e-spec.ts`; `apps/dashboard/test/media/` | — |
| Webhooks | Tell another system what changed | VERIFY IN STEP 2 | — | [Webhooks design](superpowers/specs/2026-09-12-quillet-webhooks-design.md) | VERIFY | VERIFY |
| Conflict recovery | Two editors do not lose each other's work | partial | partial | Feature review F6 | `apps/api/test/documents.e2e-spec.ts` (If-Match); `apps/dashboard/test/editor/` | Compare and per-field choice |
| MCP, additional SDKs, advanced search | Broader integrations | deferred | deferred | Feature review, stage 4 | — | Reassess against usage |
```

Replace every `VERIFY` with what Step 2 found. Delete any row whose feature does not exist in any form and is not named by a spec.

- [ ] **Step 4: Link it from the README**

In the `## Layout` code block, add a line after `openapi.json        the generated contract`:

```
docs/feature-status.md   what is implemented, what is only designed, and where each is proven
```

- [ ] **Step 5: Format and lint**

Run: `npx prettier --write docs/feature-status.md README.md && npm run lint`
Expected: clean.

- [ ] **Step 6: Commit**

```bash
git add docs/feature-status.md README.md
git commit -m "docs: keep one index of what is implemented and what is only designed

The specifications are detailed enough to be mistaken for working
features, and several supersede parts of earlier ones. One table, with a
test or a route id per row, is what a contributor reads instead of the
history of every plan (feature review F7).

Co-Authored-By: <model> <noreply@anthropic.com>"
```

---

## Part B — F1: publishing impact

### Task 2: API — `GET publish-impact/*key`

**Files:**
- Modify: `apps/api/src/documents/resolved.ts` (add `REFERRER_HOPS`)
- Modify: `apps/api/src/delivery/delivery-cache.service.ts:32` (import it instead of declaring it)
- Modify: `apps/api/src/documents/publishing.service.ts` (add `dryRun`, export `NOTHING_TO_PUBLISH`)
- Create: `apps/api/src/documents/publish-impact.service.ts`
- Modify: `apps/api/src/documents/views.ts`, `views.schema.ts`
- Modify: `apps/api/src/openapi/components.ts` (register `PublishImpactView`)
- Modify: `apps/api/src/documents/publishing.controller.ts` (the route)
- Modify: `apps/api/src/documents/documents.controller.ts:96` (`export const localeQuerySchema`)
- Modify: `apps/api/src/documents/documents.module.ts` (provider)
- Test: `apps/api/test/publish-impact.e2e-spec.ts`
- Regenerate: `openapi.json`, `apps/dashboard/src/api/schema.d.ts`

**Interfaces:**
- Consumes: `PublishingService.load`, `assertPublishable`, `refuseDangling`, `stateOf`, `resolveTargets` (private, same file); `collectReferences`, `refKeysOf` from `../schemas/references`; `parseRequestKey`, `resolveLocale` from `./inputs`; `assertMayWriteAll` from `./sync-source`.
- Produces: `PublishingService.dryRun(ctx, targets): Promise<{ results: PublishResult[]; problems: FieldErrors }>`; `PublishImpactService.impact(ctx, key, locale?): Promise<PublishImpactView>`; wire type `PublishImpactView` (below); route id `publishing.impact`.

- [ ] **Step 1: Write the failing e2e test**

`apps/api/test/publish-impact.e2e-spec.ts`:

```ts
import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { createProject, docs, registerAndLogin, type DocumentsClient } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

const HERO = {
  type: 'object',
  properties: { title: { type: 'string' } },
  required: ['title'],
  additionalProperties: false,
}

/** A page: one typed slot, so a reference to a draft is refused on publish. */
const PAGE = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    hero: { type: 'object', 'x-quillet': { ref: 'hero' } },
  },
  additionalProperties: false,
}

/** A component that itself holds a hero, for the second hop. */
const SECTION = {
  type: 'object',
  properties: { hero: { type: 'object', 'x-quillet': { ref: 'hero' } } },
  additionalProperties: false,
}

type Fixture = { api: DocumentsClient; cookie: string[]; slug: string }

describe('publish impact', () => {
  let harness: TestApp
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })
  afterAll(async () => {
    await harness?.close()
  })

  async function fixture(): Promise<Fixture> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE', 'fr-FR'],
    })
    const api = docs(app, cookie, project.slug, 'prod')
    await api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO }).expect(200)
    await api.put('_schemas/page', 'en-US', { type: 'json', content: PAGE }).expect(200)
    await api.put('_schemas/section', 'en-US', { type: 'json', content: SECTION }).expect(200)
    await api
      .publish([{ key: '_schemas/hero' }, { key: '_schemas/page' }, { key: '_schemas/section' }])
      .expect(200)
    await api
      .put('components/hero', 'en-US', { type: 'json', content: { title: 'A' }, schema: 'hero' })
      .expect(200)
    return { api, cookie, slug: project.slug }
  }

  function impact(it: Fixture, key: string, locale?: string): request.Test {
    const query = locale ? `?locale=${locale}` : ''
    return request(app.getHttpServer())
      .get(`/api/v1/projects/${it.slug}/envs/prod/publish-impact/${key}${query}`)
      .set('Cookie', it.cookie)
  }

  it('says a draft would go live and nothing else changes', async () => {
    const it = await fixture()
    const res = await impact(it, 'components/hero').expect(200)
    expect(res.body).toEqual({
      key: 'components/hero',
      locale: 'en-US',
      version: 1,
      status: 'published',
      affects: [],
      fallbackLocales: ['de-DE', 'fr-FR'],
      problems: {},
    })
  })

  it('says when the current version is already live', async () => {
    const it = await fixture()
    await it.api.publish([{ key: 'components/hero' }]).expect(200)
    const res = await impact(it, 'components/hero').expect(200)
    expect(res.body.status).toBe('unchanged')
    expect(res.body.version).toBe(1)
  })

  it('does not write anything: a dry run leaves the document as it was', async () => {
    const it = await fixture()
    await impact(it, 'components/hero').expect(200)
    const after = await it.api.get('components/hero').expect(200)
    expect(after.body.version).toBe(1)
    expect(after.body.publishedVersion).toBeNull()
  })

  it('lists the live documents whose published body uses this one, two hops deep', async () => {
    const it = await fixture()
    await it.api.publish([{ key: 'components/hero' }]).expect(200)
    await it.api
      .put('pages/home', 'en-US', {
        type: 'json',
        content: { title: 'Home', hero: { $ref: 'components/hero' } },
        schema: 'page',
      })
      .expect(200)
    await it.api
      .put('components/section', 'en-US', {
        type: 'json',
        content: { hero: { $ref: 'components/hero' } },
        schema: 'section',
      })
      .expect(200)
    await it.api
      .put('pages/about', 'en-US', {
        type: 'json',
        content: { title: 'About', hero: { $ref: 'components/section' } },
        schema: 'page',
      })
      .expect(200)
    // A draft that points here but is not live is not affected.
    await it.api
      .put('pages/draft', 'en-US', {
        type: 'json',
        content: { title: 'Draft', hero: { $ref: 'components/hero' } },
        schema: 'page',
      })
      .expect(200)
    await it.api
      .publish([{ key: 'components/section' }, { key: 'pages/home' }, { key: 'pages/about' }])
      .expect(200)

    // A new hero version, so there is something to publish.
    await it.api
      .put('components/hero', 'en-US', { type: 'json', content: { title: 'B' }, schema: 'hero' })
      .expect(200)
    const res = await impact(it, 'components/hero').expect(200)
    expect(res.body.status).toBe('published')
    expect(res.body.version).toBe(2)
    expect(res.body.affects).toEqual([
      { key: 'components/section', locale: 'en-US' },
      { key: 'pages/about', locale: 'en-US' },
      { key: 'pages/home', locale: 'en-US' },
    ])
  })

  it('ignores a live page whose published body no longer points here', async () => {
    const it = await fixture()
    await it.api.publish([{ key: 'components/hero' }]).expect(200)
    await it.api
      .put('pages/home', 'en-US', {
        type: 'json',
        content: { title: 'Home', hero: { $ref: 'components/hero' } },
        schema: 'page',
      })
      .expect(200)
    await it.api.publish([{ key: 'pages/home' }]).expect(200)
    // Live version 2 drops the reference; the draft (v3) takes it back. The
    // refs[] index follows the draft, so this row is found and then rejected
    // on its published body.
    await it.api
      .put('pages/home', 'en-US', { type: 'json', content: { title: 'Home' }, schema: 'page' })
      .expect(200)
    await it.api.publish([{ key: 'pages/home' }]).expect(200)
    await it.api
      .put('pages/home', 'en-US', {
        type: 'json',
        content: { title: 'Home', hero: { $ref: 'components/hero' } },
        schema: 'page',
      })
      .expect(200)
    await it.api
      .put('components/hero', 'en-US', { type: 'json', content: { title: 'B' }, schema: 'hero' })
      .expect(200)

    const res = await impact(it, 'components/hero').expect(200)
    expect(res.body.affects).toEqual([])
  })

  it('scopes a translation’s publish to pages in that locale, with no fallback locales', async () => {
    const it = await fixture()
    await it.api.publish([{ key: 'components/hero' }]).expect(200)
    await it.api
      .put('components/hero', 'de-DE', { type: 'json', content: { title: 'A de' } })
      .expect(200)
    for (const locale of ['en-US', 'de-DE']) {
      await it.api
        .put('pages/home', locale, {
          type: 'json',
          content: { title: 'Home', hero: { $ref: 'components/hero' } },
          ...(locale === 'en-US' ? { schema: 'page' } : {}),
        })
        .expect(200)
    }
    await it.api
      .publish([{ key: 'pages/home' }, { key: 'pages/home', locale: 'de-DE' }])
      .expect(200)

    const res = await impact(it, 'components/hero', 'de-DE').expect(200)
    expect(res.body.locale).toBe('de-DE')
    expect(res.body.affects).toEqual([{ key: 'pages/home', locale: 'de-DE' }])
    expect(res.body.fallbackLocales).toEqual([])
  })

  it('names the locales that will be served this version because they have no live translation', async () => {
    const it = await fixture()
    // The default locale has to be live before a translation may be published
    // over it, so en-US goes first; then de-DE; then a new en-US draft.
    await it.api.publish([{ key: 'components/hero' }]).expect(200)
    await it.api
      .put('components/hero', 'de-DE', { type: 'json', content: { title: 'A de' } })
      .expect(200)
    await it.api.publish([{ key: 'components/hero', locale: 'de-DE' }]).expect(200)
    await it.api
      .put('components/hero', 'en-US', { type: 'json', content: { title: 'B' }, schema: 'hero' })
      .expect(200)

    const res = await impact(it, 'components/hero').expect(200)
    expect(res.body.fallbackLocales).toEqual(['fr-FR'])
  })

  it('reports why the publish would be refused, keyed the way the publish would key it', async () => {
    const it = await fixture()
    // components/hero is still a draft: a page pointing at it cannot go live.
    await it.api
      .put('pages/home', 'en-US', {
        type: 'json',
        content: { title: 'Home', hero: { $ref: 'components/hero' } },
        schema: 'page',
      })
      .expect(200)
    const res = await impact(it, 'pages/home').expect(200)
    expect(res.body.status).toBe('published')
    expect(res.body.problems).toEqual({ 'content.hero': 'Publish "components/hero" first.' })

    // And the real publish agrees, entry-prefixed.
    const refused = await it.api.publish([{ key: 'pages/home' }]).expect(422)
    expect(refused.body.fields).toEqual({
      'documents.0.content.hero': 'Publish "components/hero" first.',
    })
  })

  it('refuses a key that names nothing the way a publish does', async () => {
    const it = await fixture()
    const res = await impact(it, 'pages/nowhere').expect(422)
    expect(res.body.fields).toEqual({ 'pages/nowhere': 'Document not found.' })
  })

  it('refuses a locale the project does not have', async () => {
    const it = await fixture()
    const res = await impact(it, 'components/hero', 'xx-XX').expect(422)
    expect(res.body.fields).toEqual({ locale: 'This project does not have a xx-XX locale.' })
  })
})
```

If `it.api.put(...)` for a translation refuses `schema` on a non-default row, drop the `schema` field for `de-DE` as the loop above already does; the key is bound by the default locale's row.

- [ ] **Step 2: Run it to see it fail**

Run: `npm test -w apps/api -- test/publish-impact.e2e-spec.ts`
Expected: every case fails with 404 (no route).

- [ ] **Step 3: Move `REFERRER_HOPS` next to `MAX_REF_DEPTH`**

In `apps/api/src/documents/resolved.ts`, after `MAX_REF_DEPTH`:

```ts
/**
 * How far "who is affected by a change to this key" climbs through `refs[]`.
 *
 * Two hops: a page holding a component holding the thing that changed. The
 * delivery cache purges this far and the publish-impact summary lists this
 * far, and they are one constant so the summary can never promise less than
 * the cache forgets.
 */
export const REFERRER_HOPS = 2
```

In `apps/api/src/delivery/delivery-cache.service.ts`, delete the local `const REFERRER_HOPS = 2` (line 32) and extend the existing import from `'../documents/resolved'` to `{ MAX_REF_DEPTH, REFERRER_HOPS }`.

- [ ] **Step 4: Add `dryRun` to `PublishingService`**

In `apps/api/src/documents/publishing.service.ts`:

Export `NOTHING_TO_PUBLISH` (change `const NOTHING_TO_PUBLISH` to `export const NOTHING_TO_PUBLISH`).

Add near `DanglingVersionException`:

```ts
/**
 * Thrown by `dryRun` to roll its transaction back. Never leaves the method: it
 * is how a check that had to run inside a transaction — `assertPublishable`
 * rewrites a body it sanitises — is undone without a second code path that
 * does everything except write.
 */
class DryRunRollback extends Error {}

/** What a publish would do, without doing it. */
export type DryRun = {
  results: PublishResult[]
  /** Why the publish would be refused, keyed as a 422 would key it; empty when it would go through. */
  problems: FieldErrors
}
```

Add the method after `unpublish`:

```ts
  /**
   * The publish, up to the moment it would write, then undone.
   *
   * Every check the real publish runs — the batch loaded the same way, the
   * same `assertPublishable` — inside a transaction that is always aborted.
   * That is deliberate rather than lazy: a summary built from a *different*
   * set of checks would sooner or later promise a publish the publish then
   * refuses. The cost is one aborted transaction, which is cheaper than being
   * wrong.
   *
   * Refusals that are not about the content — a key that names nothing, a
   * folder a sync source owns, a document with no version — are thrown, as the
   * publish throws them: they are answers to "may I ask?", not to "what would
   * happen?".
   */
  async dryRun(ctx: ContentContext, targets: PublishTarget[]): Promise<DryRun> {
    const resolved = resolveTargets(ctx, targets, COULD_NOT_PUBLISH)
    await assertMayWriteAll(
      this.folders,
      ctx,
      resolved.map((target) => target.parsed),
    )

    const session = await this.connection.startSession()
    let out: DryRun | null = null
    try {
      await session.withTransaction(async () => {
        const { documents, versionOf } = await this.load(ctx, resolved, COULD_NOT_PUBLISH, session)
        let problems: FieldErrors = {}
        try {
          await this.assertPublishable(ctx, documents, resolved, session, COULD_NOT_PUBLISH)
        } catch (error) {
          if (!(error instanceof FieldValidationException)) throw error
          problems = (error.getResponse() as FieldErrorBody).fields
        }
        const results = documents.map((document) => {
          const current = document.currentVersionId
          if (!current) {
            throw new FieldValidationException(
              { [document.key]: NOTHING_TO_PUBLISH },
              COULD_NOT_PUBLISH,
            )
          }
          const version = versionOf(current)
          if (!version) this.refuseDangling(ctx, document, current)
          const live = document.publishedVersionId?.equals(current) ?? false
          return this.stateOf(
            document,
            version.number,
            live ? version.publishedAt : null,
            live ? 'unchanged' : 'published',
          )
        })
        out = { results, problems }
        throw new DryRunRollback()
      })
    } catch (error) {
      if (!(error instanceof DryRunRollback)) throw error
    } finally {
      await session.endSession()
    }
    if (out === null) throw new Error('dryRun: the transaction callback did not run')
    return out
  }
```

Import `type FieldErrorBody` from `'../common/errors/field-error'` alongside the existing `FieldValidationException, type FieldErrors` import. Check `versionOf`'s return type (`VersionLookup`, defined near `load`) and adjust the `if (!version)` guard to match how `publish()` uses it.

- [ ] **Step 5: The view types and wire schema**

`apps/api/src/documents/views.ts`, after `ReferencesView`:

```ts
/** One live document a publish would change, by identity. */
export type AffectedDocument = { key: string; locale: string }

/** `PublishImpactView`: what publishing one document would do, before it is done. */
export type PublishImpactView = {
  key: string
  locale: string
  /** The version that would go live. */
  version: number
  status: 'published' | 'unchanged'
  /** Live documents whose published body inlines this key, within `REFERRER_HOPS`; sorted by key then locale. */
  affects: AffectedDocument[]
  /** Present, and `true`, when more than `MAX_AFFECTED` were found at some hop. */
  affectsTruncated?: true
  /** Locales that will be served this version because they have no live translation of their own. */
  fallbackLocales: string[]
  /** Why the publish would be refused, keyed as the publish would key it minus the entry prefix; empty when it would go through. */
  problems: Record<string, string>
}
```

`apps/api/src/documents/views.schema.ts`, after `referencesViewSchema`:

```ts
/** `PublishImpactView`: what publishing one document would do, before it is done. */
export const publishImpactViewSchema = z
  .strictObject({
    key: z.string(),
    locale: z.string(),
    /** The version that would go live. */
    version: z.number(),
    status: z.enum(['published', 'unchanged']),
    /** Sorted by key then locale, capped at 200 per hop. */
    affects: z.array(z.strictObject({ key: z.string(), locale: z.string() })),
    /** Present, and `true`, when a hop found more than the cap. */
    affectsTruncated: z.literal(true).optional(),
    fallbackLocales: z.array(z.string()),
    /** Field path → message, as the publish’s own 422 keys them minus the `documents.N.` prefix. */
    problems: z.record(z.string(), z.string()),
  })
  .meta({
    description:
      'What publishing this document would do, computed by running every check the ' +
      'publish runs and then rolling back. `affects` lists live documents whose ' +
      '*published* body inlines this key, two hops deep — the same distance the delivery ' +
      'cache forgets on a publish. A draft that dropped a reference its live version ' +
      'still holds is the one case this misses, because `refs[]` follows the draft. ' +
      '`fallbackLocales` is only ever non-empty when the default locale is being ' +
      'published. `problems` empty means the publish would go through.',
  })
```

`apps/api/src/openapi/components.ts`: import `publishImpactViewSchema` and add `PublishImpactView: publishImpactViewSchema,` to `RESPONSE_VIEWS` in alphabetical position.

- [ ] **Step 6: `PublishImpactService`**

Create `apps/api/src/documents/publish-impact.service.ts`:

```ts
import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { collectReferences, refKeysOf } from '../schemas/references'
import type { ContentContext } from './context'
import { parseRequestKey, resolveLocale } from './inputs'
import { COULD_NOT_PUBLISH, PublishingService } from './publishing.service'
import { REFERRER_HOPS } from './resolved'
import { DocumentVersion, type DocumentVersionDocument } from './schemas/document-version.schema'
import { Document, type DocumentDocument } from './schemas/document.schema'
import type { AffectedDocument, PublishImpactView } from './views'

/** Per hop. The same cap the references route has, for the same reason: nobody reads past it. */
export const MAX_AFFECTED = 200

/** The entry prefix a single-target dry run puts on every problem. */
const ENTRY_PREFIX = 'documents.0.'

type ReferrerRow = { key: string; locale: string; publishedVersionId: Types.ObjectId }

/**
 * What a publish would change, for the person about to confirm one (feature
 * review F1).
 *
 * The checks are the publish's own (`PublishingService.dryRun`); what this adds
 * is the *reach*. Publishing a component changes every live page that inlines
 * it, and none of those pages is named in the request — so the summary walks
 * `refs[]` the way the delivery cache does, but keeps only rows that are live
 * and whose *published* body still points here. `refs[]` follows the draft, so
 * a row can be in the index for a reference its live version does not hold.
 */
@Injectable()
export class PublishImpactService {
  constructor(
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
    private readonly publishing: PublishingService,
  ) {}

  async impact(
    ctx: ContentContext,
    key: string,
    locale: string | undefined,
  ): Promise<PublishImpactView> {
    const parsed = parseRequestKey(key, COULD_NOT_PUBLISH)
    const resolved = resolveLocale(ctx.project, locale, COULD_NOT_PUBLISH)
    const isDefault = resolved === ctx.project.defaultLocale

    const { results, problems } = await this.publishing.dryRun(ctx, [
      { key: parsed.key, locale: resolved },
    ])
    const result = results[0]
    if (!result || result.version === null) {
      // `dryRun` throws for both; this is the type system being told so.
      throw new Error(`impact: no dry-run result for ${parsed.key}@${resolved}`)
    }

    // A translation is inlined only by pages in its own locale; the default
    // locale is what every other locale falls back to, so it reaches them all.
    const { affects, truncated } = await this.liveReferrers(
      ctx,
      parsed.key,
      isDefault ? null : resolved,
    )
    const fallbackLocales = isDefault ? await this.fallbackLocales(ctx, parsed.key) : []

    return {
      key: parsed.key,
      locale: resolved,
      version: result.version,
      status: result.status === 'unchanged' ? 'unchanged' : 'published',
      affects,
      ...(truncated ? { affectsTruncated: true as const } : {}),
      fallbackLocales,
      problems: Object.fromEntries(
        Object.entries(problems).map(([path, message]) => [
          path.startsWith(ENTRY_PREFIX) ? path.slice(ENTRY_PREFIX.length) : path,
          message,
        ]),
      ),
    }
  }

  /**
   * Live documents whose published body references `key`, and those whose
   * published body references one of *those*, up to `REFERRER_HOPS`.
   *
   * Found through `refs[]` and then confirmed on the published version: the
   * index is about the draft, and the question is about what readers hold.
   */
  private async liveReferrers(
    ctx: ContentContext,
    key: string,
    onlyLocale: string | null,
  ): Promise<{ affects: AffectedDocument[]; truncated: boolean }> {
    const affects = new Map<string, AffectedDocument>()
    const seenKeys = new Set([key])
    let frontier = [key]
    let truncated = false

    for (let hop = 0; hop < REFERRER_HOPS && frontier.length > 0; hop++) {
      const rows = await this.documents
        .find({
          projectId: ctx.project._id,
          envId: ctx.environment._id,
          refs: { $in: frontier },
          deletedAt: null,
          publishedVersionId: { $ne: null },
          ...(onlyLocale === null ? {} : { locale: onlyLocale }),
        })
        .select({ key: 1, locale: 1, publishedVersionId: 1 })
        .sort({ key: 1, locale: 1 })
        .limit(MAX_AFFECTED + 1)
        .lean<ReferrerRow[]>()
        .exec()
      if (rows.length > MAX_AFFECTED) {
        truncated = true
        rows.length = MAX_AFFECTED
      }
      if (rows.length === 0) break

      const versions = await this.versions
        .find({ _id: { $in: rows.map((row) => row.publishedVersionId) } })
        .select({ content: 1 })
        .lean<{ _id: Types.ObjectId; content?: unknown }[]>()
        .exec()
      const contentOf = new Map(versions.map((version) => [String(version._id), version.content]))

      const next: string[] = []
      for (const row of rows) {
        const live = refKeysOf(collectReferences(contentOf.get(String(row.publishedVersionId))))
        if (!live.some((target) => frontier.includes(target))) continue
        affects.set(`${row.key}@${row.locale}`, { key: row.key, locale: row.locale })
        if (!seenKeys.has(row.key)) {
          seenKeys.add(row.key)
          next.push(row.key)
        }
      }
      frontier = next
    }

    return {
      affects: [...affects.values()].sort(
        (a, b) => a.key.localeCompare(b.key) || a.locale.localeCompare(b.locale),
      ),
      truncated,
    }
  }

  /** The project's other locales with no live row for `key`: served the default's version whole. */
  private async fallbackLocales(ctx: ContentContext, key: string): Promise<string[]> {
    const rows = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        key,
        deletedAt: null,
        publishedVersionId: { $ne: null },
      })
      .select({ locale: 1 })
      .lean<{ locale: string }[]>()
      .exec()
    const live = new Set(rows.map((row) => row.locale))
    return ctx.project.locales.filter(
      (locale) => locale !== ctx.project.defaultLocale && !live.has(locale),
    )
  }
}
```

Check `ctx.project.locales` exists on `ProjectDocument` (it does on the view; confirm the schema field name in `apps/api/src/projects/schemas/project.schema.ts`). Check `refKeysOf` / `collectReferences` signatures in `apps/api/src/schemas/references.ts:54,76`.

- [ ] **Step 7: The route**

In `apps/api/src/documents/documents.controller.ts:96`, change `const localeQuerySchema` to `export const localeQuerySchema`.

In `apps/api/src/documents/publishing.controller.ts`, inject `PublishImpactService` in the constructor and add, after `unpublish`:

```ts
  @Get('publish-impact/*key')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'publishing.impact',
    summary: 'Preview what publishing a document would change',
    description:
      'What `publish` would do to this one document, without doing it: every check the ' +
      'publish runs is run inside a transaction that is then rolled back, so `problems` ' +
      'is exactly the 422 a publish would answer with, keyed without the `documents.N.` ' +
      'entry prefix, and empty when the publish would go through. `affects` lists the ' +
      'live documents whose *published* body inlines this key, two hops deep — the ' +
      'distance the delivery cache forgets on a publish. Publishing a translation ' +
      'reaches only pages in that locale; publishing the default locale reaches every ' +
      'locale, and `fallbackLocales` names the ones with no live translation of their ' +
      'own, which are served this version whole. Under `publish-impact/` rather than ' +
      '`documents/{key}/impact`, for the reason `versions/` is: a suffix after a wildcard ' +
      'key is ambiguous with a legal key. Refusals that are not about the content — a ' +
      'key that names nothing, a folder a sync source owns — are answered as the publish ' +
      'answers them.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env', 'key'],
    query: localeQuerySchema,
    status: 200,
    response: view('PublishImpactView'),
    responseDescription: 'What the publish would change, and why it would be refused.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async impact(
    @Req() req: Request,
    @Param('key') key: unknown,
    @Query('locale') locale?: string,
  ): Promise<PublishImpactView> {
    return this.impacts.impact(contextOf(req), joinKey(key), locale)
  }
```

Import `Get`, `Param`, `Query` from `@nestjs/common` as `documents.controller.ts` does, `joinKey` from `./inputs`, `localeQuerySchema` from `./documents.controller`, `PublishImpactService` from `./publish-impact.service`, and `type PublishImpactView` from `./views`. Name the constructor field `impacts`. If the `ApiRoute` decorator requires the `key` param to be declared in a specific way for wildcard routes, copy exactly what `documents.controller.ts:425` (`references`) does.

Register `PublishImpactService` in `documents.module.ts` `providers`.

- [ ] **Step 8: Run the suite to green**

Run: `npm test -w apps/api -- test/publish-impact.e2e-spec.ts`
Expected: PASS. If the two-hop case lists `components/section` under a different sort position, the assertion is sorted by key: fix the sort, not the test.

- [ ] **Step 9: Regenerate the contract and run everything**

```bash
npm run openapi && npm run api:types
npm test -w apps/api
npm run lint
```
Expected: all green, including `openapi.spec.ts`.

- [ ] **Step 10: Commit**

```bash
git add apps/api openapi.json apps/dashboard/src/api/schema.d.ts
git commit -m "feat(publishing): say what a publish would change before it is done

A read route that runs the publish's own checks inside a rolled-back
transaction and walks refs[] to the live pages that inline the key, two
hops deep — the same distance the cache forgets. The dashboard's
confirmation reads it (feature review F1).

Co-Authored-By: <model> <noreply@anthropic.com>"
```

### Task 3: Dashboard — the impact query and its mock

**Files:**
- Modify: `apps/dashboard/src/api/keys.ts`
- Modify: `apps/dashboard/src/api/hooks/publishing.ts`
- Modify: `apps/dashboard/test/msw/fixtures.ts` (type export)
- Modify: `apps/dashboard/test/msw/handlers.ts` (`keyOf` resources; new handler)
- Test: `apps/dashboard/test/api/handlers.test.ts` (one case for the new handler)

**Interfaces:**
- Consumes: `components['schemas']['PublishImpactView']` from the regenerated `schema.d.ts`.
- Produces: `qk.publishImpact(slug, env, key, locale)`, `publishImpactQuery(slug, env, key, locale)`, `usePublishImpact(slug, env, key, locale, { enabled })` returning a TanStack `UseQueryResult<PublishImpactView>`.

- [ ] **Step 1: Write the failing handler test**

Read the top of `apps/dashboard/test/api/handlers.test.ts` for how it calls a handler (it uses `fetch` against the MSW server with `state` seeded). Add:

```ts
describe('publish impact', () => {
  it('lists live referrers, fallback locales and unpublished targets', async () => {
    // docs/intro is seeded live (publishedVersion 1). Make it point at landing/hero.
    const intro = state.documents.get(documentId('docs/intro', 'en-US'))!
    state.documents.set(
      documentId('docs/intro', 'en-US'),
      fx.documentView({ ...intro, content: { hero: { $ref: 'landing/hero' } } }),
    )
    const res = await fetch(
      '/api/v1/projects/acme/envs/main/publish-impact/landing/hero?locale=en-US',
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as PublishImpactView
    expect(body.status).toBe('published')
    expect(body.affects).toEqual([{ key: 'docs/intro', locale: 'en-US' }])
    // landing/hero has a de-DE row but it is not live.
    expect(body.fallbackLocales).toEqual(['de-DE'])
    expect(body.problems).toEqual({})
  })

  it('names a referenced draft as the reason a publish would be refused', async () => {
    // landing/spring points at landing/hero (a draft) — seed it so.
    const spring = state.documents.get(documentId('landing/spring', 'en-US'))!
    state.documents.set(
      documentId('landing/spring', 'en-US'),
      fx.documentView({ ...spring, content: { title: 'Spring', hero: { $ref: 'landing/hero' } } }),
    )
    const res = await fetch('/api/v1/projects/acme/envs/main/publish-impact/landing/spring')
    const body = (await res.json()) as PublishImpactView
    expect(body.problems).toEqual({ 'content.hero': 'Publish "landing/hero" first.' })
  })
})
```

Adapt the fetch base URL and imports to what the file already does. Import `PublishImpactView` from `../msw/fixtures` (added below).

- [ ] **Step 2: Run it to see it fail**

Run: `npm test -w apps/dashboard -- test/api/handlers.test.ts`
Expected: FAIL (unhandled request / 404).

- [ ] **Step 3: The key, the query and the hook**

`apps/dashboard/src/api/keys.ts`, after `references`:

```ts
  /** What a publish of one document would change; per locale because the reach is. */
  publishImpact: (slug: string, env: string, key: string, locale: string) =>
    ['publish-impact', slug, env, key, locale] as const,
```

`apps/dashboard/src/api/hooks/publishing.ts`, add:

```ts
type PublishImpactView = components['schemas']['PublishImpactView']

const IMPACT = '/api/v1/projects/{project}/envs/{env}/publish-impact/{key}'

/**
 * What publishing this document would change, asked just before asking the
 * person.
 *
 * `staleTime: 0` and refetch on every open (the dialog passes `enabled` only
 * while it is open): the answer is about *now* — another editor may have
 * published a page pointing here a second ago — and a summary read from cache
 * would be a promise about a moment that has passed.
 */
export const publishImpactQuery = (slug: string, env: string, key: string, locale: string) =>
  queryOptions({
    queryKey: qk.publishImpact(slug, env, key, locale),
    queryFn: async (): Promise<PublishImpactView> =>
      (
        await api.GET(IMPACT, {
          params: { path: { project: slug, env, key }, query: { locale } },
        })
      ).data!,
    staleTime: 0,
    gcTime: 0,
  })

export const usePublishImpact = (
  slug: string,
  env: string,
  key: string,
  locale: string,
  options: { enabled?: boolean } = {},
) => useQuery({ ...publishImpactQuery(slug, env, key, locale), ...options })
```

Add `queryOptions, useQuery` to the `@tanstack/react-query` import.

- [ ] **Step 4: The mock**

`apps/dashboard/test/msw/fixtures.ts`: add `export type PublishImpactView = Schemas['PublishImpactView']` beside `ReferencesView`.

`apps/dashboard/test/msw/handlers.ts`:
- Extend `keyOf`'s `resource` union to `'documents' | 'versions' | 'references' | 'publish-impact' | 'translations'`.
- Add beside the `publish` handlers:

```ts
  http.get('/api/v1/projects/:project/envs/:env/publish-impact/*', ({ params, request }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const key = keyOf(request, 'publish-impact')
    const asked = new URL(request.url).searchParams.get('locale')
    const locale = asked || fx.project.defaultLocale
    if (!fx.project.locales.includes(locale)) {
      return invalid({ locale: `This project does not have a ${locale} locale.` }, COULD_NOT_PUBLISH)
    }
    const document = state.documents.get(documentId(key, locale))
    if (!document) return invalid({ [key]: 'Document not found.' }, COULD_NOT_PUBLISH)
    if (document.version === null) {
      return invalid({ [key]: 'This document has no content to publish.' }, COULD_NOT_PUBLISH)
    }
    const isDefault = locale === fx.project.defaultLocale

    // Live rows whose body points here, in this locale or — for the default
    // locale — in every locale. One hop: the double has no second one to prove.
    const affects = rowsInKeyOrder()
      .filter(
        (row) =>
          row.publishedVersion !== null &&
          (isDefault || row.locale === locale) &&
          referencesIn(row).some((reference) => reference.key === key),
      )
      .map((row) => ({ key: row.key, locale: row.locale }))
    const live = new Set(
      rowsInKeyOrder()
        .filter((row) => row.key === key && row.publishedVersion !== null)
        .map((row) => row.locale),
    )
    const fallbackLocales = isDefault
      ? fx.project.locales.filter((other) => other !== locale && !live.has(other))
      : []
    // The one refusal a screen needs shown: a reference to something not live.
    const problems: Record<string, string> = {}
    for (const reference of referencesIn(document)) {
      const target = state.documents.get(documentId(reference.key, fx.project.defaultLocale))
      if (!target || target.publishedVersion === null) {
        problems[reference.path === '' ? 'content' : `content.${reference.path}`] =
          `Publish "${reference.key}" first.`
      }
    }
    const view: PublishImpactView = {
      key,
      locale,
      version: document.version,
      status: document.publishedVersion === document.version ? 'unchanged' : 'published',
      affects,
      fallbackLocales,
      problems,
    }
    return HttpResponse.json(view)
  }),
```

Define `const COULD_NOT_PUBLISH = 'Could not publish.'` beside the other message constants if it is not there already (the `publish` helper builds the same string inline; reuse the constant there too).

- [ ] **Step 5: Run to green, then the whole dashboard suite**

Run: `npm test -w apps/dashboard -- test/api/handlers.test.ts` then `npm test -w apps/dashboard`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/dashboard/src/api apps/dashboard/test
git commit -m "feat(dashboard): read what a publish would change

The query and its double. The dialog that shows it comes next.

Co-Authored-By: <model> <noreply@anthropic.com>"
```

### Task 4: Dashboard — the publish confirmation

**Files:**
- Create: `apps/dashboard/src/components/versions/publish-dialog.tsx`
- Modify: `apps/dashboard/src/components/versions/publish-controls.tsx`
- Modify: `apps/dashboard/src/components/editor/document-editor.tsx` (props to `PublishControls`; remove the publish banner at ~542)
- Test: `apps/dashboard/test/versions/publish-dialog.test.tsx` (new), `publish-controls.test.tsx`, `routes/document-versions.test.tsx`, `builder/save.test.tsx`

**Interfaces:**
- Consumes: `usePublishImpact` (Task 3), `ConfirmDialog` (`@/components/confirm-dialog`), `errorMessage`, `pathLedMessage` from `@/api/errors`.
- Produces: `PublishDialog` props `{ slug, env, document: DocumentView, open, onOpenChange, error: string | null, onConfirm }`; `PublishControls` gains required `slug`, `env` and optional `publishError`, `onPublishClosed`; `onPublish` becomes `() => void | Promise<void>` and is awaited.

- [ ] **Step 1: Write the failing dialog tests**

`apps/dashboard/test/versions/publish-dialog.test.tsx`:

```ts
import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { fx, type PublishImpactView } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'
import { renderWithProviders } from '../render'
import { PublishControls } from '@/components/versions/publish-controls'

const IMPACT = '/api/v1/projects/:project/envs/:env/publish-impact/*'

function controls(overrides: Partial<Parameters<typeof PublishControls>[0]> = {}) {
  const onPublish = vi.fn(async () => {})
  const utils = renderWithProviders(
    <PublishControls
      slug="acme"
      env="main"
      document={fx.documentView({ key: 'landing/hero', version: 2, publishedVersion: 1 })}
      dirty={false}
      onPublish={onPublish}
      onUnpublish={vi.fn()}
      {...overrides}
    />,
  )
  return { ...utils, onPublish }
}

async function openDialog() {
  await userEvent.click(screen.getByRole('button', { name: 'Publish' }))
  return screen.findByRole('dialog', { name: 'Publish this document?' })
}

describe('the publish confirmation', () => {
  it('asks before publishing, and publishes on confirm', async () => {
    const { onPublish } = controls()
    const dialog = await openDialog()
    expect(onPublish).not.toHaveBeenCalled()
    expect(await within(dialog).findByText('Version 2 goes live for readers.')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Publish' }))
    await waitFor(() => expect(onPublish).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('waits for the answer before offering the button', async () => {
    server.use(http.get(IMPACT, () => delay('infinite')))
    controls()
    const dialog = await openDialog()
    expect(within(dialog).getByText('Checking what this changes…')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Publish' })).toBeDisabled()
  })

  it('lists the live documents the publish updates, and the locales served by fallback', async () => {
    const intro = state.documents.get(documentId('docs/intro', 'en-US'))!
    state.documents.set(
      documentId('docs/intro', 'en-US'),
      fx.documentView({ ...intro, content: { hero: { $ref: 'landing/hero' } } }),
    )
    controls()
    const dialog = await openDialog()
    expect(
      await within(dialog).findByText('It also updates 1 live document that uses this one:'),
    ).toBeInTheDocument()
    expect(within(dialog).getByText('docs/intro (en-US)')).toBeInTheDocument()
    expect(
      within(dialog).getByText(
        'Readers in de-DE get this version too: that locale has no published translation of its own.',
      ),
    ).toBeInTheDocument()
  })

  it('says when the live version is already this one', async () => {
    controls({ document: fx.documentView({ key: 'landing/hero', version: 2, publishedVersion: 2 }) })
    const dialog = await openDialog()
    expect(
      await within(dialog).findByText('Version 2 is already live. Publishing again changes nothing.'),
    ).toBeInTheDocument()
  })

  it('refuses when the API says the publish would be refused, and says why', async () => {
    const view: PublishImpactView = {
      key: 'landing/hero',
      locale: 'en-US',
      version: 2,
      status: 'published',
      affects: [],
      fallbackLocales: [],
      problems: { 'content.hero': 'Publish "components/hero" first.' },
    }
    server.use(http.get(IMPACT, () => HttpResponse.json(view)))
    const { onPublish } = controls()
    const dialog = await openDialog()
    expect(await within(dialog).findByText('Publishing would be refused:')).toBeInTheDocument()
    expect(within(dialog).getByText('content.hero: Publish "components/hero" first.')).toBeInTheDocument()
    const confirm = within(dialog).getByRole('button', { name: 'Publish' })
    expect(confirm).toBeDisabled()
    await userEvent.click(confirm)
    expect(onPublish).not.toHaveBeenCalled()
  })

  it('shows a failure to read the summary inside the dialog, and tries again', async () => {
    let broken = true
    server.use(
      http.get(IMPACT, () =>
        broken ? HttpResponse.json({ error: 'internal', message: 'Broke.' }, { status: 500 }) : undefined,
      ),
    )
    controls()
    const dialog = await openDialog()
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Broke.')
    expect(within(dialog).getByRole('button', { name: 'Publish' })).toBeDisabled()
    broken = false
    await userEvent.click(within(dialog).getByRole('button', { name: 'Try again' }))
    expect(await within(dialog).findByText('Version 2 goes live for readers.')).toBeInTheDocument()
  })

  it('keeps the dialog open and shows why when the publish itself fails', async () => {
    const onPublish = vi.fn(async () => {
      throw new Error('refused')
    })
    controls({ onPublish, publishError: 'This needs the editor role.' })
    const dialog = await openDialog()
    await within(dialog).findByText('Version 2 goes live for readers.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Publish' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('This needs the editor role.')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('still refuses to open while there are unsaved edits', async () => {
    controls({ dirty: true })
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
```

Check the exact text of `pathLedMessage(path, message)` in `apps/dashboard/src/api/errors.ts:209` and match the assertion in the "refused" case to it.

- [ ] **Step 2: Run it to see it fail**

Run: `npm test -w apps/dashboard -- test/versions/publish-dialog.test.tsx`
Expected: FAIL — `slug` is not a prop yet; no dialog opens.

- [ ] **Step 3: `PublishDialog`**

`apps/dashboard/src/components/versions/publish-dialog.tsx`:

```tsx
import { usePublishImpact } from '@/api/hooks/publishing'
import { errorMessage, pathLedMessage } from '@/api/errors'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']
type PublishImpactView = components['schemas']['PublishImpactView']

/** Rows listed before the summary starts counting; the API caps at 200 per hop. */
const MAX_LISTED = 50

interface PublishDialogProps {
  slug: string
  env: string
  document: DocumentView
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Why the last publish failed, if it did; the caller owns the mutation. */
  error: string | null
  onConfirm: () => void | Promise<void>
}

/**
 * The question a publish asks first (feature review F1).
 *
 * What is about to happen is read from the API while the dialog is open, and
 * nothing is offered until it arrives: a Publish button that could be pressed
 * before the summary loaded would be a confirmation of nothing in particular.
 * The description is a live region (`ConfirmDialog`), so a screen reader hears
 * the answer swap in.
 *
 * A refusal the API already knows about disables the button rather than
 * letting the press fail: the dialog is then the explanation, and the fix is
 * elsewhere — usually "publish the thing this points at first".
 */
export function PublishDialog({
  slug,
  env,
  document,
  open,
  onOpenChange,
  error,
  onConfirm,
}: PublishDialogProps) {
  const impact = usePublishImpact(slug, env, document.key, document.locale, { enabled: open })
  const problems = impact.data ? Object.entries(impact.data.problems) : []
  const refused = problems.length > 0

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Publish this document?"
      target={`${document.key} (${document.locale})`}
      description={
        impact.data ? (
          <Summary impact={impact.data} problems={problems} />
        ) : impact.isError ? null : (
          'Checking what this changes…'
        )
      }
      action={
        impact.isError ? (
          <Button variant="outline" size="sm" onClick={() => void impact.refetch()}>
            Try again
          </Button>
        ) : undefined
      }
      error={error ?? (impact.isError ? errorMessage(impact.error) : null)}
      confirmDisabled={impact.data === undefined || refused}
      confirmLabel="Publish"
      onConfirm={onConfirm}
    />
  )
}

function Summary({
  impact,
  problems,
}: {
  impact: PublishImpactView
  problems: [string, string][]
}) {
  const listed = impact.affects.slice(0, MAX_LISTED)
  const more = impact.affects.length - listed.length
  const count = impact.affects.length
  return (
    <>
      <span className="block">
        {impact.status === 'unchanged'
          ? `Version ${impact.version} is already live. Publishing again changes nothing.`
          : `Version ${impact.version} goes live for readers.`}
      </span>
      {count > 0 ? (
        <>
          <span className="mt-2 block">
            {`It also updates ${count} live document${count === 1 ? '' : 's'} that use${count === 1 ? 's' : ''} this one:`}
          </span>
          <ul className="mt-1 list-disc pl-5 font-mono text-xs">
            {listed.map((row) => (
              <li key={`${row.key}@${row.locale}`}>{`${row.key} (${row.locale})`}</li>
            ))}
          </ul>
          {more > 0 || impact.affectsTruncated ? (
            <span className="block text-muted-foreground">
              {more > 0 ? `and ${more} more` : 'and more'}
            </span>
          ) : null}
        </>
      ) : null}
      {impact.fallbackLocales.length > 0 ? (
        <span className="mt-2 block">
          {impact.fallbackLocales.length === 1
            ? `Readers in ${impact.fallbackLocales[0]} get this version too: that locale has no published translation of its own.`
            : `Readers in ${impact.fallbackLocales.join(', ')} get this version too: those locales have no published translation of their own.`}
        </span>
      ) : null}
      {problems.length > 0 ? (
        <>
          <span className="mt-2 block text-destructive">Publishing would be refused:</span>
          <ul className="mt-1 list-disc pl-5 text-xs">
            {problems.map(([path, message]) => (
              <li key={path}>{pathLedMessage(path, message)}</li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  )
}
```

`ConfirmDialog` wraps `description` in a `<span role="status">` — so use `span`/`ul` here, never `p`/`div`, or the DOM nests a block in an inline and React warns. Check `pathLedMessage`'s output format and adjust the test in Step 1 if it is not `path: message`.

- [ ] **Step 4: `PublishControls` opens it**

In `publish-controls.tsx`:
- Add props: `slug: string`, `env: string`, `publishError?: string | null`, `onPublishClosed?: () => void`; change `onPublish` to `() => void | Promise<void>`.
- Add `const [publishing, setPublishing] = useState(false)`.
- The Publish button's `onClick` becomes `if (blocked === null) setPublishing(true)`.
- Render, after the button and its hint, unconditionally (a draft can be published):

```tsx
      <PublishDialog
        slug={slug}
        env={env}
        document={document}
        open={publishing}
        onOpenChange={(next) => {
          setPublishing(next)
          if (!next) onPublishClosed?.()
        }}
        error={publishError}
        onConfirm={async () => {
          await onPublish()
        }}
      />
```
- Update the component docblock: the button now asks first; say why (the reach of a publish is not visible from the document).

- [ ] **Step 5: The editor passes what the dialog needs**

In `document-editor.tsx`:
- `PublishControls` gets `slug={slug}`, `env={env}`, `onPublish={async () => { await publish.mutateAsync(targets) }}`, `publishError={publish.error === null ? null : readMessage(publish.error)}`, `onPublishClosed={publish.reset}`.
- Delete the `publishError` const (~line 121 and its comment) and the `{publishError ? (<Banner …>) : null}` block (~line 542). The failure now lives in the dialog, in front of the overlay, for the reason the unpublish one already does.

- [ ] **Step 6: Update the tests that pressed Publish once**

- `test/versions/publish-controls.test.tsx`: every `render(<PublishControls …/>)` becomes `renderWithProviders(…)` with `slug="acme" env="main"` added (the dialog mounts a query hook). The "refuses Publish while there are unsaved edits" case is unchanged in meaning.
- `test/routes/document-versions.test.tsx:90` and `test/builder/save.test.tsx:153`: after the top-bar click, add

```ts
const dialog = await screen.findByRole('dialog', { name: 'Publish this document?' })
await userEvent.click(await within(dialog).findByRole('button', { name: 'Publish' }))
```

Wait for the button to be enabled if `findByRole` returns it disabled: `await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Publish' })).toBeEnabled())`. Any assertion that a *single* click published must become the two-step; do not weaken what it asserts about the result.

- [ ] **Step 7: Run everything**

Run: `npm test -w apps/dashboard && npm run build && npm run lint`
Expected: PASS, typecheck clean.

- [ ] **Step 8: Commit**

```bash
git add apps/dashboard
git commit -m "feat(dashboard): ask before publishing, and say what it changes

Publishing a component changes every live page that inlines it, and none
of those pages is on the screen the button is on. The confirmation reads
the publish-impact route and lists them, names the locales served by
fallback, and refuses up front when the API says the publish would be
refused (feature review F1).

Co-Authored-By: <model> <noreply@anthropic.com>"
```

### Task 5: Browser specs and README for F1

**Files:**
- Modify: `apps/dashboard/e2e/flow.spec.ts:98,150`, `apps/dashboard/e2e/components.spec.ts:455,501,695`
- Modify: `README.md` (the `## The OpenAPI contract` section)

- [ ] **Step 1: Add the confirm step to every Playwright publish**

After each `await page.getByRole('button', { name: 'Publish', exact: true }).click()` add:

```ts
await page.getByRole('dialog', { name: 'Publish this document?' }).getByRole('button', { name: 'Publish' }).click()
```

Do **not** run Playwright from this worktree (Global Constraints). Read each edit back; say in the report that the e2e specs were edited and not executed.

- [ ] **Step 2: README**

Under `## The OpenAPI contract`, after the last "What changed for clients …" subsection, add:

```markdown
### What changed for clients in the editorial-confidence work

- `GET /api/v1/projects/{project}/envs/{env}/publish-impact/{key}?locale=` answers what
  `publish` would do to that document without doing it: the version that would go
  live, the live documents whose published body inlines the key (two hops), the
  locales served by fallback, and the exact `fields` a publish would refuse with.
  Read-only; needs `content:read`.
```

(Task 9 appends the translations bullet.)

- [ ] **Step 3: Lint and commit**

```bash
npx prettier --write README.md && npm run lint
git add apps/dashboard/e2e README.md
git commit -m "docs(publishing): document the publish-impact route; confirm step in browser specs

Co-Authored-By: <model> <noreply@anthropic.com>"
```

---

## Part C — F3: translation status (derived states)

### Task 6: API — `GET translations/*key`

**Files:**
- Create: `apps/api/src/documents/translations.service.ts`
- Modify: `apps/api/src/documents/views.ts`, `views.schema.ts`, `apps/api/src/openapi/components.ts`
- Modify: `apps/api/src/documents/documents.controller.ts` (route), `documents.module.ts` (provider)
- Test: `apps/api/test/translations.e2e-spec.ts`
- Regenerate: `openapi.json`, `apps/dashboard/src/api/schema.d.ts`

**Interfaces:**
- Consumes: `defaultLocaleBodies`, `mergedBody` from `./bases`; `effectiveSchemaOf`, `NO_KEY_BINDING`, `type KeyBinding` from `./views`; `FoldersService.effectiveSettingsFor`; `SchemasService.sharedPaths(scope, name, 'current')`; `NO_SHARED_PATHS` from `./merge`; `NO_SUCH_DOCUMENT`, `parseRequestKey` from `./inputs`.
- Produces: `TranslationsService.translations(ctx, key): Promise<TranslationsView>`; `TRANSLATION_STATES`; wire type `TranslationsView`; route id `documents.translations`.

- [ ] **Step 1: Write the failing e2e test**

`apps/api/test/translations.e2e-spec.ts`:

```ts
import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { createProject, docs, registerAndLogin, type DocumentsClient } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/** Three fields: one translatable, one shared across locales, one optional. */
const PAGE = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    sku: { type: 'string', 'x-quillet': { translatable: false } },
    body: { type: 'string' },
  },
  required: ['title'],
  additionalProperties: false,
}

type Fixture = { api: DocumentsClient; cookie: string[]; slug: string }

describe('translation status', () => {
  let harness: TestApp
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })
  afterAll(async () => {
    await harness?.close()
  })

  async function fixture(): Promise<Fixture> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE', 'fr-FR'],
    })
    const api = docs(app, cookie, project.slug, 'prod')
    await api.put('_schemas/page', 'en-US', { type: 'json', content: PAGE }).expect(200)
    return { api, cookie, slug: project.slug }
  }

  function translations(it: Fixture, key: string): request.Test {
    return request(app.getHttpServer())
      .get(`/api/v1/projects/${it.slug}/envs/prod/translations/${key}`)
      .set('Cookie', it.cookie)
  }

  it('reports source, partial and missing, leaving shared fields out of the count', async () => {
    const it = await fixture()
    await it.api
      .put('landing/spring', 'en-US', {
        type: 'json',
        content: { title: 'Spring', sku: 'A1', body: 'Hello' },
        schema: 'page',
      })
      .expect(200)
    await it.api
      .put('landing/spring', 'de-DE', { type: 'json', content: { title: 'Frühling' } })
      .expect(200)

    const res = await translations(it, 'landing/spring').expect(200)
    expect(res.body).toEqual({
      key: 'landing/spring',
      defaultLocale: 'en-US',
      locales: [
        { locale: 'en-US', state: 'source', fallbacks: [], version: 1, publishedVersion: null },
        { locale: 'de-DE', state: 'partial', fallbacks: ['body'], version: 1, publishedVersion: null },
        { locale: 'fr-FR', state: 'missing', fallbacks: [], version: null, publishedVersion: null },
      ],
    })
  })

  it('becomes translated once every translatable field is supplied', async () => {
    const it = await fixture()
    await it.api
      .put('landing/spring', 'en-US', {
        type: 'json',
        content: { title: 'Spring', sku: 'A1', body: 'Hello' },
        schema: 'page',
      })
      .expect(200)
    await it.api
      .put('landing/spring', 'de-DE', {
        type: 'json',
        content: { title: 'Frühling', body: 'Hallo' },
      })
      .expect(200)
    await it.api.publish([{ key: 'landing/spring' }]).expect(200)

    const res = await translations(it, 'landing/spring').expect(200)
    expect(res.body.locales[0]).toEqual({
      locale: 'en-US',
      state: 'source',
      fallbacks: [],
      version: 1,
      publishedVersion: 1,
    })
    expect(res.body.locales[1]).toEqual({
      locale: 'de-DE',
      state: 'translated',
      fallbacks: [],
      version: 1,
      publishedVersion: null,
    })
  })

  it('measures the draft, not what is live', async () => {
    const it = await fixture()
    await it.api
      .put('landing/spring', 'en-US', {
        type: 'json',
        content: { title: 'Spring', body: 'Hello' },
        schema: 'page',
      })
      .expect(200)
    await it.api
      .put('landing/spring', 'de-DE', { type: 'json', content: { title: 'Frühling', body: 'Hallo' } })
      .expect(200)
    await it.api
      .publish([{ key: 'landing/spring' }, { key: 'landing/spring', locale: 'de-DE' }])
      .expect(200)
    // A second en-US draft adds a field the German draft does not have.
    await it.api
      .put('landing/spring', 'en-US', {
        type: 'json',
        content: { title: 'Spring', body: 'Hello', sku: 'A1' },
        schema: 'page',
      })
      .expect(200)
    const res = await translations(it, 'landing/spring').expect(200)
    // sku is shared, so de-DE is still complete…
    expect(res.body.locales[1].state).toBe('translated')
    // …but the numbers say the draft moved on.
    expect(res.body.locales[0]).toMatchObject({ version: 2, publishedVersion: 1 })
  })

  it('has no partial state for a markdown document: it exists or it does not', async () => {
    const it = await fixture()
    await it.api.put('guides/intro', 'en-US', { type: 'md', content: '# Hi' }).expect(200)
    await it.api.put('guides/intro', 'de-DE', { type: 'md', content: '# Hallo' }).expect(200)
    const res = await translations(it, 'guides/intro').expect(200)
    expect(res.body.locales.map((row: { state: string }) => row.state)).toEqual([
      'source',
      'translated',
      'missing',
    ])
  })

  it('reports a translation with no default locale as translated: there is nothing to inherit', async () => {
    const it = await fixture()
    await it.api
      .put('landing/only-de', 'de-DE', { type: 'json', content: { title: 'Nur' } })
      .expect(200)
    const res = await translations(it, 'landing/only-de').expect(200)
    expect(res.body.locales[0]).toMatchObject({ locale: 'en-US', state: 'missing' })
    expect(res.body.locales[1]).toMatchObject({ locale: 'de-DE', state: 'translated', fallbacks: [] })
  })

  it('answers 404 for a key with no document in any locale', async () => {
    const it = await fixture()
    const res = await translations(it, 'landing/nowhere').expect(404)
    expect(res.body).toEqual({ error: 'not_found', message: 'No such document.' })
  })
})
```

If `put` refuses a translation whose key has no default-locale row (the "only-de" case), check `documents.e2e-spec.ts` for how a translation-only key is written; if the API forbids it outright, delete that case and note it in the report.

- [ ] **Step 2: Run it to see it fail**

Run: `npm test -w apps/api -- test/translations.e2e-spec.ts`
Expected: 404 on every case (no route) — including the one that expects 404; that one must fail on the *body* (Nest's default 404 body differs). Check it does.

- [ ] **Step 3: Types and wire schema**

`views.ts`, after `PublishImpactView`:

```ts
/** `TranslationStatus`: how complete one locale of a key is, measured on the draft. */
export type TranslationStatus = {
  locale: string
  /** `source` for the default locale; `missing` no row; `partial` inherits something; `translated` inherits nothing. */
  state: 'source' | 'missing' | 'partial' | 'translated'
  /** Dotted paths inherited from the default locale; empty unless `partial`. Shared paths are never listed. */
  fallbacks: string[]
  version: number | null
  publishedVersion: number | null
}

/** `TranslationsView`: every project locale of one key, in the project's order. */
export type TranslationsView = {
  key: string
  defaultLocale: string
  locales: TranslationStatus[]
}
```

`views.schema.ts`:

```ts
/** `TranslationStatus`: how complete one locale of a key is. */
export const translationStatusSchema = z
  .strictObject({
    locale: z.string(),
    state: z.enum(TRANSLATION_STATES),
    /** Dotted, root-relative, never a shared path; empty unless `partial`. */
    fallbacks: z.array(z.string()),
    version: z.number().nullable(),
    publishedVersion: z.number().nullable(),
  })
  .meta({ description: 'One locale of a key: whether it exists, and what it still inherits.' })

/** `TranslationsView`: every project locale of one key. */
export const translationsViewSchema = z
  .strictObject({
    key: z.string(),
    defaultLocale: z.string(),
    locales: z.array(translationStatusSchema),
  })
  .meta({
    description:
      'Every locale the project has, in its order, and how complete each is for this key ' +
      '— measured on the *current* versions, which is what the dashboard edits, with the ' +
      'same merge a save and a publish use. `source` is the default locale; `missing` is a ' +
      'locale with no row; `partial` inherits at least one translatable field; ' +
      '`translated` inherits none. Fields the component shares across locales ' +
      '(`translatable: false`) are never counted as missing. Markdown and text documents ' +
      'are `missing` or `translated`, never `partial`.',
  })
```

Import `TRANSLATION_STATES` from `./translations.service` the way `PUBLISH_STATUSES` is imported from `./publishing.service`. Register `TranslationsView: translationsViewSchema` in `RESPONSE_VIEWS`.

- [ ] **Step 4: `TranslationsService`**

`apps/api/src/documents/translations.service.ts`:

```ts
import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { SchemasService } from '../schemas/schemas.service'
import { mergedBody } from './bases'
import { scopeOf, type ContentContext } from './context'
import { FoldersService } from './folders.service'
import { NO_SUCH_DOCUMENT, parseRequestKey } from './inputs'
import { NO_SHARED_PATHS, type SharedPaths } from './merge'
import { DocumentVersion, type DocumentVersionDocument } from './schemas/document-version.schema'
import { Document, type DocumentDocument } from './schemas/document.schema'
import { effectiveSchemaOf, NO_KEY_BINDING, type KeyBinding, type TranslationStatus, type TranslationsView } from './views'

export const TRANSLATION_STATES = ['source', 'missing', 'partial', 'translated'] as const

export const COULD_NOT_LIST_TRANSLATIONS = 'Could not list the translations.'

type Row = {
  locale: string
  type: string
  schemaName?: string | null
  boundSchema?: string | null
  currentVersionId?: Types.ObjectId | null
  publishedVersionId?: Types.ObjectId | null
}

type VersionRow = { _id: Types.ObjectId; number: number; content?: unknown }

/**
 * How complete each locale of a key is (feature review F3).
 *
 * Measured on drafts, with the merge a save already runs: the editor's
 * inherited-fields panel answers the same question for the one locale on
 * screen, and this is that answer for every locale at once, so the two cannot
 * disagree about what "inherited" means. Delivery's `_meta.fallbacks` is the
 * published-side twin and is deliberately not what this reads — a translator
 * wants to know what is still missing *before* it goes live.
 */
@Injectable()
export class TranslationsService {
  constructor(
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
    private readonly folders: FoldersService,
    private readonly schemas: SchemasService,
  ) {}

  async translations(ctx: ContentContext, key: string): Promise<TranslationsView> {
    const parsed = parseRequestKey(key, COULD_NOT_LIST_TRANSLATIONS)
    const defaultLocale = ctx.project.defaultLocale

    const rows = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        key: parsed.key,
        deletedAt: null,
      })
      .select({
        locale: 1,
        type: 1,
        schemaName: 1,
        boundSchema: 1,
        currentVersionId: 1,
        publishedVersionId: 1,
      })
      .lean<Row[]>()
      .exec()
    if (rows.length === 0) throw new NotFoundException(NO_SUCH_DOCUMENT)
    const byLocale = new Map(rows.map((row) => [row.locale, row]))

    const ids = rows.flatMap((row) =>
      [row.currentVersionId, row.publishedVersionId].filter(
        (id): id is Types.ObjectId => id !== null && id !== undefined,
      ),
    )
    const versions = ids.length
      ? await this.versions
          .find({ _id: { $in: ids } })
          .select({ number: 1, content: 1 })
          .lean<VersionRow[]>()
          .exec()
      : []
    const versionOf = new Map(versions.map((version) => [String(version._id), version]))
    const numberOf = (id: Types.ObjectId | null | undefined): number | null =>
      id ? (versionOf.get(String(id))?.number ?? null) : null
    const contentOf = (id: Types.ObjectId | null | undefined): unknown =>
      id ? versionOf.get(String(id))?.content : undefined

    const source = byLocale.get(defaultLocale)
    const shared = await this.sharedPathsFor(ctx, parsed.key, source)

    const locales = ctx.project.locales.map((locale): TranslationStatus => {
      const row = byLocale.get(locale)
      if (!row) return { locale, state: 'missing', fallbacks: [], version: null, publishedVersion: null }
      const numbers = {
        version: numberOf(row.currentVersionId),
        publishedVersion: numberOf(row.publishedVersionId),
      }
      if (locale === defaultLocale) return { locale, state: 'source', fallbacks: [], ...numbers }
      if (row.type !== 'json') return { locale, state: 'translated', fallbacks: [], ...numbers }
      // A key with no default-locale row has nothing to inherit from; `mergedBody`
      // answers that with `null` fallbacks, which is "nothing inherited" here.
      const { fallbacks } = mergedBody(
        source !== undefined,
        contentOf(source?.currentVersionId),
        contentOf(row.currentVersionId),
        shared,
      )
      const inherited = fallbacks ?? []
      return {
        locale,
        state: inherited.length > 0 ? 'partial' : 'translated',
        fallbacks: inherited,
        ...numbers,
      }
    })

    return { key: parsed.key, defaultLocale, locales }
  }

  /**
   * The paths the key's component shares across locales, read from the schema
   * in force for the key — the same binding rule every other surface uses.
   */
  private async sharedPathsFor(
    ctx: ContentContext,
    key: string,
    source: Row | undefined,
  ): Promise<SharedPaths> {
    const settings = await this.folders.effectiveSettingsFor(
      ctx.project._id,
      ctx.environment._id,
      [key],
      ctx.project.defaultLocale,
    )
    const binding: KeyBinding = source
      ? { schemaName: source.schemaName ?? null, boundSchema: source.boundSchema ?? null }
      : NO_KEY_BINDING
    const { effectiveSchema } = effectiveSchemaOf(
      {
        key,
        type: 'json',
        schemaName: source?.schemaName ?? null,
        boundSchema: source?.boundSchema ?? null,
      },
      settings.get(key)?.defaultSchema ?? null,
      binding,
    )
    if (effectiveSchema === null) return NO_SHARED_PATHS
    return this.schemas.sharedPaths(scopeOf(ctx), effectiveSchema, 'current')
  }
}
```

Check `effectiveSchemaOf`'s first-argument type at `views.ts:136` and match it exactly (it may want `type: DocumentType`). Check what `SchemasService.sharedPaths` answers for a schema name that does not exist in `current` mode (probably `NO_SHARED_PATHS`, possibly a throw) and guard accordingly.

- [ ] **Step 5: The route**

In `documents.controller.ts`, inject `TranslationsService` and add after `references`:

```ts
  @Get('translations/*key')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'documents.translations',
    summary: 'How complete each locale of a document is',
    description:
      'Every project locale, in the project’s order, and whether this key exists in it ' +
      'and what it still inherits — measured on the *current* versions with the same ' +
      'merge a save and a publish use, so this, the editor’s inherited-fields panel and ' +
      'a publish’s refusal cannot disagree. Fields the component shares across locales ' +
      'are never counted as missing. Under `translations/` rather than ' +
      '`documents/{key}/translations`, for the reason `versions/` is. 404 when the key ' +
      'has no document in any locale.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env', 'key'],
    status: 200,
    response: view('TranslationsView'),
    responseDescription: 'One entry per project locale.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async translations(@Req() req: Request, @Param('key') key: unknown): Promise<TranslationsView> {
    return this.translationsService.translations(contextOf(req), joinKey(key))
  }
```

Register `TranslationsService` in `documents.module.ts` `providers`.

- [ ] **Step 6: Green, regenerate, full suite**

```bash
npm test -w apps/api -- test/translations.e2e-spec.ts
npm run openapi && npm run api:types
npm test -w apps/api && npm run lint
```
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/api openapi.json apps/dashboard/src/api/schema.d.ts
git commit -m "feat(documents): report how complete each locale of a document is

One read per key: source, missing, partial or translated per project
locale, measured on drafts with the merge a save already runs, so the
editor and the publish cannot disagree with it (feature review F3).

Co-Authored-By: <model> <noreply@anthropic.com>"
```

### Task 7: Dashboard — the translations query, its mock and invalidation

**Files:**
- Modify: `apps/dashboard/src/api/keys.ts`
- Create: `apps/dashboard/src/api/hooks/translations.ts`
- Modify: `apps/dashboard/src/api/hooks/documents.ts` (put/delete/rename invalidate), `publishing.ts` (publish invalidates)
- Modify: `apps/dashboard/test/msw/fixtures.ts`, `handlers.ts`
- Test: `apps/dashboard/test/api/handlers.test.ts`

**Interfaces:**
- Produces: `qk.translations(slug, env, key)`; `useTranslations(slug, env, key, { enabled })` returning `UseQueryResult<TranslationsView>`.

- [ ] **Step 1: Failing handler test**

In `handlers.test.ts`:

```ts
describe('translations', () => {
  it('measures each locale of a key on its draft', async () => {
    const res = await fetch('/api/v1/projects/acme/envs/main/translations/landing/hero')
    expect(res.status).toBe(200)
    const body = (await res.json()) as TranslationsView
    expect(body.defaultLocale).toBe('en-US')
    expect(body.locales.map((row) => [row.locale, row.state])).toEqual([
      ['en-US', 'source'],
      ['de-DE', 'translated'],
    ])
  })

  it('lists what a partial translation inherits, leaving shared fields out', async () => {
    const page = state.documents.get(documentId('_schemas/page', 'en-US'))!
    state.documents.set(
      documentId('_schemas/page', 'en-US'),
      fx.documentView({
        ...page,
        content: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            sku: { type: 'string', 'x-quillet': { translatable: false } },
            body: { type: 'string' },
          },
          additionalProperties: false,
        },
      }),
    )
    const en = state.documents.get(documentId('landing/spring', 'en-US'))!
    state.documents.set(
      documentId('landing/spring', 'en-US'),
      fx.documentView({ ...en, content: { title: 'Spring', sku: 'A1', body: 'Hello' } }),
    )
    const de = state.documents.get(documentId('landing/spring', 'de-DE'))!
    state.documents.set(
      documentId('landing/spring', 'de-DE'),
      fx.documentView({ ...de, content: { title: 'Frühling' } }),
    )
    const res = await fetch('/api/v1/projects/acme/envs/main/translations/landing/spring')
    const body = (await res.json()) as TranslationsView
    expect(body.locales[1]).toMatchObject({ locale: 'de-DE', state: 'partial', fallbacks: ['body'] })
  })

  it('answers 404 for a key nothing holds', async () => {
    const res = await fetch('/api/v1/projects/acme/envs/main/translations/landing/nowhere')
    expect(res.status).toBe(404)
  })
})
```

- [ ] **Step 2: Run to see it fail** — `npm test -w apps/dashboard -- test/api/handlers.test.ts`

- [ ] **Step 3: Key, hook, invalidation**

`keys.ts`:

```ts
  /** Every locale of a key at once; not per locale, because the answer is about all of them. */
  translations: (slug: string, env: string, key: string) =>
    ['translations', slug, env, key] as const,
```

`apps/dashboard/src/api/hooks/translations.ts`:

```ts
import { queryOptions, useQuery } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { components } from '../schema'

type TranslationsView = components['schemas']['TranslationsView']

const TRANSLATIONS = '/api/v1/projects/{project}/envs/{env}/translations/{key}'

/**
 * How complete each locale of this document is, from the API's own merge.
 *
 * Read rather than derived here: the editor already derives the one locale on
 * screen from two drafts it holds, but the other locales' drafts are not on
 * screen, and fetching every one of them to run the merge locally would cost a
 * request per locale for a panel that needs one number each.
 */
export const translationsQuery = (slug: string, env: string, key: string) =>
  queryOptions({
    queryKey: qk.translations(slug, env, key),
    queryFn: async (): Promise<TranslationsView> =>
      (await api.GET(TRANSLATIONS, { params: { path: { project: slug, env, key } } })).data!,
  })

export const useTranslations = (
  slug: string,
  env: string,
  key: string,
  options: { enabled?: boolean } = {},
) => useQuery({ ...translationsQuery(slug, env, key), ...options })
```

In `hooks/documents.ts`, in every `onSuccess` that invalidates `['document', slug, env, key]` (put, delete, rename — for rename both the old and the new key), add beside it:

```ts
void queryClient.invalidateQueries({ queryKey: qk.translations(slug, env, key) })
```

In `hooks/publishing.ts` `usePublishing`'s `onSuccess`, inside the per-key loop that invalidates `document` and `versions`, add the same line.

- [ ] **Step 4: The mock**

`fixtures.ts`: `export type TranslationsView = Schemas['TranslationsView']` and `export type TranslationStatus = Schemas['TranslationStatus']`.

`handlers.ts`, beside the references handler:

```ts
  http.get('/api/v1/projects/:project/envs/:env/translations/*', ({ params, request }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const key = keyOf(request, 'translations')
    const rows = rowsInKeyOrder().filter((row) => row.key === key)
    if (rows.length === 0) return envelope(404, 'not_found', NO_SUCH_DOCUMENT)
    const byLocale = new Map(rows.map((row) => [row.locale, row]))
    const source = byLocale.get(fx.project.defaultLocale)
    // The shared paths of the schema in force, read the way the editor reads them.
    const schemaName = source?.effectiveSchema ?? rows[0]?.effectiveSchema ?? null
    const schema = schemaName === null ? undefined : schemaBodies()[schemaName]
    const shared = schema === undefined ? new Set<string>() : sharedPathsOf(schema, schemaBodies())

    const locales: TranslationStatus[] = fx.project.locales.map((locale) => {
      const row = byLocale.get(locale)
      if (!row) return { locale, state: 'missing', fallbacks: [], version: null, publishedVersion: null }
      const numbers = { version: row.version, publishedVersion: row.publishedVersion }
      if (locale === fx.project.defaultLocale) return { locale, state: 'source', fallbacks: [], ...numbers }
      if (row.type !== 'json') return { locale, state: 'translated', fallbacks: [], ...numbers }
      const fallbacks =
        source === undefined
          ? []
          : deepMergeWithFallbacks(source.content, row.content, '', shared).fallbacks
      return { locale, state: fallbacks.length > 0 ? 'partial' : 'translated', fallbacks, ...numbers }
    })
    const view: TranslationsView = { key, defaultLocale: fx.project.defaultLocale, locales }
    return HttpResponse.json(view)
  }),
```

`deepMergeWithFallbacks` is already imported from `@/lib/merge`; import `sharedPathsOf` from `@/lib/shared-paths`. `schemaBodies()` — find the handler file's existing helper that maps schema name → body for the schema double (grep `_schemas` / `bareRefNames` usage near line 1775) and use it; if none exists as a function, write a three-line one over `state.documents`. Define `NO_SUCH_DOCUMENT = 'No such document.'` if absent.

- [ ] **Step 5: Green; commit**

```bash
npm test -w apps/dashboard
git add apps/dashboard/src/api apps/dashboard/test
git commit -m "feat(dashboard): read each locale's translation status

Co-Authored-By: <model> <noreply@anthropic.com>"
```

### Task 8: Dashboard — the Translations panel and the index's missing count

**Files:**
- Create: `apps/dashboard/src/components/editor/translations-panel.tsx`
- Modify: `apps/dashboard/src/components/editor/document-editor.tsx` (new `locales` prop; render the panel first in the aside)
- Modify: `apps/dashboard/src/routes/_app/p.$project/content.$.tsx` (pass `locales={project.locales}`)
- Modify: `apps/dashboard/src/components/content/content-rows.ts`, `content-table.tsx`, and the route that calls `contentRows` (grep `contentRows(`)
- Test: `apps/dashboard/test/editor/translations-panel.test.tsx` (new), `test/content/content-rows.test.ts`, `test/content/index.test.tsx`

**Interfaces:**
- Consumes: `useTranslations` (Task 7); `Badge`, `LoadingState`, `ErrorState`; `Link` from TanStack Router.
- Produces: `TranslationsPanel` props `{ slug, env, documentKey, locale }`; `ContentRow.missing: string[]`; `contentRows(items, defaultLocale, pages, locales)`.

- [ ] **Step 1: Failing panel tests**

`apps/dashboard/test/editor/translations-panel.test.tsx`:

```ts
import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import { delay, http, HttpResponse } from 'msw'
import { fx, hash } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'
import { renderRoute } from '../render'

const TRANSLATIONS = '/api/v1/projects/:project/envs/:env/translations/*'

function documentHolds(key: string, locale: string, content: unknown) {
  const id = documentId(key, locale)
  const row = state.documents.get(id)!
  state.documents.set(id, fx.documentView({ ...row, content, contentHash: hash(content) }))
}

async function openPanel(path: string) {
  await renderRoute(path)
  return screen.findByRole('region', { name: 'Translations' })
}

describe('the Translations panel', () => {
  it('lists every project locale with its state, and marks the one on screen', async () => {
    documentHolds('landing/spring', 'en-US', { title: 'Spring', body: 'Hello' })
    documentHolds('landing/spring', 'de-DE', { title: 'Frühling' })
    const panel = await openPanel('/p/acme/content/landing/spring')

    const en = await within(panel).findByRole('link', { name: /en-US/ })
    expect(en).toHaveAttribute('aria-current', 'page')
    expect(within(en.closest('li') as HTMLElement).getByText('Source')).toBeInTheDocument()

    const de = within(panel).getByRole('link', { name: /de-DE/ })
    expect(de).toHaveAttribute('href', expect.stringContaining('locale=de-DE'))
    expect(within(de.closest('li') as HTMLElement).getByText('Partial')).toBeInTheDocument()
    expect(within(de.closest('li') as HTMLElement).getByText('1 field inherited')).toBeInTheDocument()
  })

  it('says a locale is missing, and links to where it can be started', async () => {
    const panel = await openPanel('/p/acme/content/docs/intro')
    const de = await within(panel).findByRole('link', { name: /de-DE/ })
    expect(within(de.closest('li') as HTMLElement).getByText('Missing')).toBeInTheDocument()
    expect(de).toHaveAttribute('href', expect.stringContaining('locale=de-DE'))
  })

  it('waits without claiming anything is missing', async () => {
    server.use(http.get(TRANSLATIONS, () => delay('infinite')))
    const panel = await openPanel('/p/acme/content/landing/hero')
    expect(within(panel).getByRole('status', { name: 'Loading translations' })).toBeInTheDocument()
    expect(within(panel).queryByText('Missing')).toBeNull()
  })

  it('says the status could not be loaded, and tries again', async () => {
    let broken = true
    server.use(
      http.get(TRANSLATIONS, () =>
        broken ? HttpResponse.json({ error: 'internal', message: 'Broke.' }, { status: 500 }) : undefined,
      ),
    )
    const panel = await openPanel('/p/acme/content/landing/hero')
    expect(await within(panel).findByRole('alert')).toHaveTextContent('Broke.')
    broken = false
    const { default: userEvent } = await import('@testing-library/user-event')
    await userEvent.click(within(panel).getByRole('button', { name: 'Try again' }))
    expect(await within(panel).findByText('Translated')).toBeInTheDocument()
  })
})
```

(Import `userEvent` at the top instead of dynamically if the file's other tests need it too.) For the first test, seed the `page` schema so that `body` is a plain string property, as `translations.test.tsx`'s `pageIs` helper does; copy that helper.

- [ ] **Step 2: Run to see it fail** — no region named Translations.

- [ ] **Step 3: `TranslationsPanel`**

```tsx
import { Link } from '@tanstack/react-router'
import { useTranslations } from '@/api/hooks/translations'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Badge } from '@/components/ui/badge'
import type { components } from '@/api/schema'

type TranslationStatus = components['schemas']['TranslationStatus']

const STATE_LABEL: Record<TranslationStatus['state'], string> = {
  source: 'Source',
  missing: 'Missing',
  partial: 'Partial',
  translated: 'Translated',
}

interface TranslationsPanelProps {
  slug: string
  env: string
  documentKey: string
  /** The locale on screen, so the list can say which row is this one. */
  locale: string
}

/**
 * Every locale of this document and how complete each is (feature review F3).
 *
 * The answer to "what is still untranslated?" without opening each locale:
 * the inherited-fields panel answers it for the locale on screen, and this is
 * the same measure — the API's, from the same merge — for all of them. A
 * missing locale links to the address that offers to start it, which is the
 * same link the locale switcher would follow.
 *
 * Each row is a link rather than a button because it is navigation: the
 * address changes, and the address is something a person can send.
 */
export function TranslationsPanel({ slug, env, documentKey, locale }: TranslationsPanelProps) {
  const query = useTranslations(slug, env, documentKey)

  return (
    <section aria-label="Translations" className="flex flex-col gap-2">
      <h3 className="font-heading text-sm font-medium">Translations</h3>
      {query.isPending ? (
        <LoadingState label="Loading translations" />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <ul className="flex flex-col gap-1">
          {query.data.locales.map((row) => (
            <li key={row.locale} className="flex flex-wrap items-center gap-1.5 text-sm">
              <Link
                to="."
                search={(previous) => ({ ...previous, locale: row.locale })}
                aria-current={row.locale === locale ? 'page' : undefined}
                className="font-mono text-xs underline-offset-4 hover:underline aria-[current]:font-medium"
              >
                {row.locale}
              </Link>
              <Badge variant={row.state === 'missing' || row.state === 'partial' ? 'outline' : 'secondary'}>
                {STATE_LABEL[row.state]}
              </Badge>
              {row.state === 'partial' ? (
                <span className="text-xs text-muted-foreground">
                  {`${row.fallbacks.length} field${row.fallbacks.length === 1 ? '' : 's'} inherited`}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
```

Check how `LoadingState` names its status (`aria-label` from `label`?) by reading `states/loading-state.tsx`, and how `UsedByPanel` does the same three states — match it exactly. Check `Badge`'s available variants in `ui/badge.tsx`.

- [ ] **Step 4: Mount it**

`document-editor.tsx`: add prop `locales: string[]`; in the aside, before `InheritedPanel`:

```tsx
          {locales.length > 1 ? (
            <TranslationsPanel slug={slug} env={env} documentKey={doc.key} locale={doc.locale} />
          ) : null}
```

`content.$.tsx`: pass `locales={project.locales}` to `DocumentEditor`. Run the panel tests to green.

- [ ] **Step 5: Failing index tests**

`test/content/content-rows.test.ts` — add:

```ts
it('names the project locales a document does not exist in', () => {
  const rows = contentRows(
    [fx.documentView({ key: 'docs/intro', locale: 'en-US' })],
    'en-US',
    new Set(),
    ['en-US', 'de-DE', 'fr-FR'],
  )
  expect(rows[0]?.missing).toEqual(['de-DE', 'fr-FR'])
})
```

`test/content/index.test.tsx` — add a case that renders the index and asserts the `docs/intro` row's Locales cell reads `en-US · 1 missing` and carries `title="Missing: de-DE"`, and that the `landing/hero` row reads `de-DE, en-US` with no count. Read the file's existing row-finding helpers and use them.

- [ ] **Step 6: Implement**

`content-rows.ts`: add `missing: string[]` to `ContentRow`; `contentRows(items, defaultLocale, pages, locales: readonly string[])`; after the loop, set `row.missing = locales.filter((locale) => !row.locales.includes(locale))` for every row. Extend the docblock: the count is what the review calls "finding incomplete translations without opening every document"; "partial" needs a read per key and stays in the editor.

`content-table.tsx:126`:

```tsx
      <td className="px-3 py-2 text-xs text-muted-foreground">
        {row.locales.join(', ')}
        {row.missing.length > 0 ? (
          <span title={`Missing: ${row.missing.join(', ')}`}>{` · ${row.missing.length} missing`}</span>
        ) : null}
      </td>
```

Update the caller of `contentRows` to pass `project.locales`.

- [ ] **Step 7: Everything green**

Run: `npm test -w apps/dashboard && npm run build && npm run lint`

- [ ] **Step 8: Commit**

```bash
git add apps/dashboard
git commit -m "feat(dashboard): show which locales are missing or partial

A Translations panel beside the document, from the API's own measure, and
a missing count in the content index's Locales column, derived from the
project's locale list (feature review F3).

Co-Authored-By: <model> <noreply@anthropic.com>"
```

---

## Part D — close out

### Task 9: Feature index, README, and the final run

**Files:**
- Modify: `docs/feature-status.md` (F1, F3 rows → implemented, with evidence)
- Modify: `README.md` (the subsection from Task 5 gains the translations bullet)

- [ ] **Step 1: Update the index**

- "Publishing impact": API implemented, Dashboard implemented, Evidence `apps/api/test/publish-impact.e2e-spec.ts`; `apps/dashboard/test/versions/publish-dialog.test.tsx`; Remaining: "Named releases, scheduling, approvals; a draft that dropped a reference its live version holds is not listed".
- "Translation status": API implemented, Dashboard implemented, Evidence `apps/api/test/translations.e2e-spec.ts`; `apps/dashboard/test/editor/translations-panel.test.tsx`; Remaining: "Needs-review state; partial count in the index".
- "Content index": Remaining → "Partial count (needs a read per key)".

- [ ] **Step 2: README bullet**

```markdown
- `GET /api/v1/projects/{project}/envs/{env}/translations/{key}` answers, for every project
  locale, whether the key exists there and which translatable fields it still inherits,
  measured on drafts. Read-only; needs `content:read`.
```

- [ ] **Step 3: The whole thing, once**

```bash
npx prettier --write docs/feature-status.md README.md
npm run lint
npm test -w apps/api
npm test -w apps/dashboard
npm run build
git status   # clean except the two files above
```

Expected: all green. Paste the summary lines of each suite into the report.

- [ ] **Step 4: Commit**

```bash
git add docs/feature-status.md README.md
git commit -m "docs: mark publishing impact and translation status implemented

Co-Authored-By: <model> <noreply@anthropic.com>"
```

- [ ] **Step 5: Report**

State: the branch name; every suite's result; that the Playwright specs were edited and not run, and why; any assertion you had to extend and how; anything from this plan you did not do.
