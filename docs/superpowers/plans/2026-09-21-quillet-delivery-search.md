# Quillet Delivery-side Search — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything in `docs/superpowers/specs/2026-09-21-quillet-delivery-search-design.md` for the API, the dashboard and the SDK: a `search_entries` collection with one MongoDB text index, section-level entries extracted from published bodies with anchors the SDK can render, a `SearchIndexListener` that keeps it in step with publishing, `GET /d/v1/:project/:env/search?q=…` answering ranked hits with plain-text snippets, `POST /api/v1/projects/:project/envs/:env/search/reindex` as the repair, `settings.search.enabled` as the per-project switch with a dashboard toggle and a Rebuild button, and `@quillet/sdk` gaining `search()`, `headingSlug`/`headingSlugs` and `renderMarkdown(md, { headingIds: true })`.

**Architecture:** One new API module pair, the shape `PreviewCoreModule`/`PreviewModule` already has. `SearchCoreModule` registers the `SearchEntry` model and provides `SearchIndexService` (the write) and `SearchQueryService` (the read); `DeliveryModule` imports it for the route and `SearchModule` — the reindex controller and `SearchIndexListener` — imports it for everything else. The index is a derived artefact maintained entirely by events: `PUBLISH_CHANGED` for a document, `PUBLISH_CHANGED` on an `_index` key for a folder's whole subtree, a new `SEARCHABLE_CHANGED` for the document-level flag, and a new `PROJECT_SEARCH_CHANGED` for the toggle. `DeliveryCacheService` moves into a `DeliveryCacheModule` of its own so both listeners can bump the same environment generation without `SearchModule` importing a module full of controllers. Text extraction is a pure module (`apps/api/src/search/extract/`) built on the same `remark-parse` + `remark-gfm` the dashboard and the SDK already use, so what is indexed is what is rendered; the heading slug is duplicated in the API and exported from the SDK, held honest by a byte-identical test vector committed in both repositories.

**Tech Stack:** NestJS 12 (Express 5), Mongoose 9, zod 4, Jest 30 + supertest (existing harness: `test/helpers/factory.ts`, `withTestApp`, one shared mongod, Redis db per worker on 6381), Node 26, TypeScript 6.0.3. Dashboard: Vite 8 + React 19 + TanStack Router/Query 5 + Tailwind 4 + shadcn (Radix) + react-hook-form + zod 4; Vitest + Testing Library + msw 2. SDK (`~/projects/Quillet/quillet-js`): TypeScript 6.0.3, vitest 5, `unified`/`remark-*` already dependencies.

New **API** dependencies, versions read with `npm view <pkg> version` on 2026-09-21 and pinned to the majors `@quillet/sdk` and `apps/dashboard` already resolve (spec §4.1 — two copies of a Markdown parser in one system are two dialects). Re-read them with `npm view` in Task 1 before `npm i` and record any move in this header:

| Package | Version | Why |
| --- | --- | --- |
| `unified` | `11.0.5` | The processor. Same version the dashboard pins and the SDK resolves. |
| `remark-parse` | `11.0.0` | The Markdown parser. Same version the dashboard pins and the SDK resolves. |
| `remark-gfm` | `4.0.1` | Tables, strikethrough and task lists — §2's Markdown contract. Same version both already pin. |
| `mdast-util-to-string` | `4.0.0` | Flattens an mdast node to plain text with `includeImageAlt: false`. Already in the tree as a transitive of remark; this makes it a direct dependency. |

**No new dashboard dependency and no new SDK dependency.**

**Spec:** `docs/superpowers/specs/2026-09-21-quillet-delivery-search-design.md` (binding, every section, **as amended by commit `fb7d18e`** — a folder's `searchable` is read from its **published** `_index`). It extends `2026-09-09-quillet-cms-design.md` (v1 §4.5's `searchable`, §4.8's folder settings, §13's slice 4), `2026-09-14-quillet-content-index-design.md` and `2026-09-20-quillet-draft-preview-design.md`. Rulings from earlier plans apply — in particular: 422 `fields` use dotted request paths and `_form` for the body as a whole; every response carries `x-request-id`; one machine code per envelope; `ConfirmDialog` leaves error display to the caller and takes an `error` prop (dashboard rulings R13/R28); owner-only UI is hidden only on a *known* non-owner (R31).

**The documentation site is NOT in this plan.** `docs/superpowers/specs/2026-09-21-cms-search-design.md` lives in the `quillet-docs` repository and has a plan of its own. Task 6's SDK work is the dependency between the two: the SDK PR merges before the site plan runs.

## Global Constraints

- **Repo/branch:** `~/projects/Quillet/quillet-cms`, branch `feat/delivery-search` (already checked out), based on `main`. **Never push.** Merge locally when the final review is clean (standing authorisation). Task 6 is in a **second repository**, `~/projects/Quillet/quillet-js`, on a branch `feat/search` the implementer cuts from `main` there; it is its own commit and its own PR, and that PR merges before the documentation site's plan runs.
- **Node 26.** Every command runs after `source ~/.nvm/nvm.sh && nvm use 26`. `docker compose up -d` for Mongo (replica set on 27017), Redis (**6381**) and MinIO (9002).
- **An API dev server is already running in this checkout on port 3000.** Do not stop it and do not start a second one. The Jest harness boots its own app in-process and needs no port.
- **New dependencies are the four in the header and nothing else.** Each version is re-checked with `npm view <pkg> version` in the step that installs it and pinned as `^<that version>`, never a remembered number.
- **Suites:** `npm test -w apps/api`, `npm test -w apps/dashboard`, `npm run lint` (root; includes `format:check`). **Never two Jest runs at once** — each worker owns a Redis database and a parallel run would flush another's. `npm run openapi` regenerates `openapi.json`, which is **committed with every contract change** (the drift test is byte-for-byte); `npm run api:types` regenerates `apps/dashboard/src/api/schema.d.ts` in the task that first needs it.
- **The index's identity and its indexes, verbatim from spec §3.1–§3.2:**
  > **Identity:** `{ projectId: 1, envId: 1, key: 1, locale: 1, sectionId: 1 }`, unique. One row per section per translation per environment.
  > ```js
  > SearchEntrySchema.index(
  >   { projectId: 1, envId: 1, locale: 1, title: 'text', heading: 'text', text: 'text' },
  >   { weights: { title: 10, heading: 5, text: 1 }, default_language: 'none', name: 'search_text' },
  > )
  > SearchEntrySchema.index({ projectId: 1, envId: 1, key: 1, locale: 1, sectionId: 1 }, { unique: true })
  > ```
  > Two indexes and no more: `{ projectId, envId, key }` is a strict prefix of the unique one, and `{ projectId, envId, folders }` is queried by nothing (the only `folders` predicate sits beside a `$text`, which the text index serves).
  > There is no `searchable` column and there never will be: an entry exists exactly when the document is searchable.
- **The caps, verbatim from spec §3.4** (UTF-8 bytes; cut at the last whitespace before the limit; a publish may never fail because a page is long; nothing reports a truncation to a reader):
  > `MAX_SECTION_TEXT_BYTES` 8192 · `MAX_DOCUMENT_TEXT_BYTES` 32768 · `MAX_SECTIONS_PER_DOCUMENT` 50 · `MAX_JSON_STRING_LEAVES` 2000 · `MAX_JSON_DEPTH` 20
- **The language map, verbatim from spec §3.3:**
  > `da` → `danish`, `nl` → `dutch`, `en` → `english`, `fi` → `finnish`, `fr` → `french`, `de` → `german`, `hu` → `hungarian`, `it` → `italian`, `nb`/`nn`/`no` → `norwegian`, `pt` → `portuguese`, `ro` → `romanian`, `ru` → `russian`, `es` → `spanish`, `sv` → `swedish`, `tr` → `turkish`. **Everything else is `none`.** A query passes `$language` with the same mapping.
- **The slug algorithm, verbatim from spec §4.2** — one algorithm in three places, held honest by a shared vector:
  > ```
  > slug(text) = text.toLowerCase().trim()
  >                  .replace(/[^\p{L}\p{N}\s-]/gu, '')   // drop everything but letters, digits, space, hyphen
  >                  .replace(/\s/g, '-')                 // spaces to hyphens
  >              || 'section'
  > ```
  > …applied to whitespace-collapsed plain text, with duplicates within one document suffixed in document order: the first occurrence is the bare slug, the second `-1`, the third `-2`.
  > `heading-slugs.json` is committed **byte-identical** to `apps/api/test/fixtures/heading-slugs.json` and `quillet-js/test/fixtures/heading-slugs.json`.
- **The delivery parameters and their exact sentences, verbatim from spec §6.1.** The 422 heading is `Could not search the content.`
  | Parameter | Rule | Refusal |
  |---|---|---|
  | `q` | Required, 1–200 characters after trimming | Missing or empty: 422 on `q`, `Enter something to search for.` Longer: 422 on `q`, `Use at most 200 characters.` |
  | `locale` | Defaults to the project's default, must be one of the project's | The existing `resolveLocale` sentence |
  | `prefix` | `parsePrefix`: slash-terminated or `''` | 404 `Not found.`, as on `list` |
  | `tags` | `parseTags`: comma-separated, ≤ 16, lowercased and sorted | The existing tag sentences, on `tags` |
  | `limit` | 1–50, default 10 | 422 on `limit`, `Ask for between 1 and 50 results.` |
  | `offset` | ≥ 0, and `offset + limit` ≤ 200 | 422 on `offset`, `Search reaches the first 200 results.` |
  | `preview`, `at` | Refused | 422 on the parameter given, `Search covers published content only.` |
- **The other sentences, verbatim:**
  - Search off for the project → **404 `Not found.`**, not a 422 and not an empty list (§6.5).
  - Reindex with the toggle off → 422 `_form` `Turn search on for this project first.` under the heading `Could not rebuild the search index.` (§5.5).
  - Dashboard switch: `Let sites search this project's published content.` (§9)
  - Dashboard confirm on turning it off: `Turning search off deletes this project's search index. Turning it back on rebuilds it.` (§9)
  - Dashboard button: `Rebuild search index`; success `Indexed <n> documents.`; its 429 `You can rebuild the index five times an hour. Try again later.` (§9)
  - `settings.search` is parsed as `z.strictObject({ enabled: z.boolean('Choose yes or no.') })`, 422 on the dotted path `settings.search.enabled` (§5.6).
- **Injection, verbatim from spec §11:** `$text: { $search: q }` takes `q` as a **string value**, never as a fragment of a query object and never as a regular expression. **Nothing in this feature builds a regular expression out of a caller's string.** `prefix` matches an array member by equality and `tags` by `$all`.
- **No draft is ever indexed.** The listener reads `publishedVersionId`'s version and nothing else, and the route refuses `preview` and `at`. There is no code path from a draft to an entry.
- **`SearchIndexListener` bumps the delivery-cache generation itself, after its write** (§6.6), on every handler that changed anything, so the order it and `DeliveryInvalidationListener` run in is irrelevant.
- **Spec paragraphs are amended in the same commit as the code they describe.** A ruling made while implementing a task is written into `docs/superpowers/specs/2026-09-21-quillet-delivery-search-design.md` in that task's own commit; Task 7 gathers them into a closing "Confirmed at implementation" section rather than making them there.
- **Error envelopes:** 422 `{ error: 'validation_failed', message, fields }`, `fields` keyed by dotted request path (`q`, `limit`, `offset`, `preview`, `at`, `tags`, `locale`, `settings.search.enabled`, `_form`); 404 `{ error: 'not_found', message }`; 403 `{ error: 'forbidden', message }`; 429 `{ error: 'rate_limited', message: 'Too many attempts. Try again in a minute.' }` with `Retry-After`.
- **Reading the code in this plan:** a snippet that edits an existing file quotes the lines that change. Where `…` appears inside such a snippet it marks lines that are **unchanged and stay exactly as they are today** — it is never a gap to fill in and never an instruction to write something new. Every line this plan asks for is written out.
- **Prettier** `{ semi: false, singleQuote: true, printWidth: 100, trailingComma: 'all' }` as configured; comment voice matches the surrounding code (short "why" docblocks, not "what" restated). `npm run format:check` covers `**/*.md`, so this plan file is formatted too.
- **Commits:** conventional prefix, imperative subject, a why-body. **No AI/Claude attribution, no `Co-Authored-By`, no session trailers — ever.**

---

## File Structure

```
apps/api/src/search/
  plain-text.ts              ExtractedEntry; collapse(); truncateBytes(); the five caps of §3.4
  heading-slug.ts            headingSlug(), headingSlugs() — the API's copy of §4.2's algorithm
  language.ts                languageFor(), NO_LANGUAGE — §3.3's map
  snippet.ts                 terms(), snippet(), MAX_SNIPPET_TERMS, SNIPPET_WIDTH — §6.7
  merge.ts                   mergeHits() — §6.4's merge as a pure function
  inputs.ts                  REINDEX_BATCH, SEARCH_WINDOW, SEARCH_REINDEX_PER_HOUR,
                             COULD_NOT_REBUILD, TURN_SEARCH_ON
  extract/
    types.ts                 (none — ExtractedEntry lives in plain-text.ts; this folder is extractors only)
    markdown.ts              extractMarkdown(): sections at h2/h3, remark + gfm, no image alt, no raw html
    json.ts                  extractJson(): string leaves, $ref/$asset skipped whole, ids and asset urls dropped
    text.ts                  extractText(): the body, collapsed
    index.ts                 extractEntries(type, content, assetUrls)
  schemas/search-entry.schema.ts   SearchEntry, SearchEntrySchema, SearchEntryDocument
  search-index.service.ts    indexDocument(), reindexSubtree(), reindexEnvironment(),
                             dropEnvironment(), dropProject(), dropUnlistedLocales(), countEntries()
  search-query.service.ts    SearchQueryService.search() — the two queries, the merge, the snippets
  search-core.module.ts      SearchCoreModule: the model + both services
  search-index.listener.ts   SearchIndexListener — the six subscriptions of §5.1
  search.controller.ts       POST …/envs/:env/search/reindex
  search-rate-limit.guard.ts SearchReindexRateLimitGuard — 5/hour per environment
  search.module.ts           SearchModule: the controller and the listener
  views.ts / views.schema.ts SearchReindexView, searchReindexViewSchema
apps/api/src/delivery/
  delivery-cache.module.ts   NEW — DeliveryCacheService alone, so SearchModule can bump a generation
  delivery-cache.service.ts  + searchKey(), normaliseQuery()
  delivery.module.ts         providers → imports DeliveryCacheModule, SearchCoreModule
  delivery.controller.ts     + GET search
  inputs.ts                  + parseSearchQuery, searchQuerySchema, SearchQuery, COULD_NOT_SEARCH,
                             SEARCH_ONLY_PUBLISHED, MAX_SEARCH_LIMIT, MAX_SEARCH_REACH
  views.ts / views.schema.ts + SearchHitView, SearchResultView, searchHitSchema, searchResultSchema
apps/api/src/documents/
  searchable.events.ts       NEW — SEARCHABLE_CHANGED, SearchableChangedEvent
  documents.service.ts       + searchableMoved on WriteOutcome; announceSearchable()
apps/api/src/sync/sync.service.ts   + searchableMoved through AppliedWrite and announce()
apps/api/src/projects/
  search-setting.ts          NEW — searchEnabled(), searchSettingSchema, assertSearchSetting
  search.events.ts           NEW — PROJECT_SEARCH_CHANGED, ProjectSearchChangedEvent
  projects.controller.ts     + settings.search validation on create and update
  projects.service.ts        + announceSearch() after the commit, only when the value moved
apps/api/src/openapi/
  components.ts              + SearchHit, SearchResult, SearchReindexView
  tags.ts                    + the `search` tag, after `delivery`
apps/api/src/app.module.ts   + SearchCoreModule, SearchModule
apps/api/test/
  search-extract.spec.ts     NEW — §12's Markdown, JSON and cap unit cases
  search-heading-slug.spec.ts NEW — the shared vector
  search-language.spec.ts    NEW — §3.3's map
  search-snippet.spec.ts     NEW — terms() and snippet()
  search-merge.spec.ts       NEW — §6.4's merge over two hit lists and a key set
  search.e2e-spec.ts         NEW — §12's fifteen e2e cases
  fixtures/heading-slugs.json NEW — the shared vector
  helpers/factory.ts         + DeliverySearchQuery, delivery().search(), docs client unchanged
  openapi.spec.ts            + the two new paths in ROUTES
  views.e2e-spec.ts          + SearchResult and SearchReindexView
openapi.json                 regenerated
apps/dashboard/src/
  api/schema.d.ts            regenerated
  api/hooks/search.ts        NEW — useReindexSearch
  components/settings/search-panel.tsx  NEW — the switch, the confirm and the Rebuild button
  routes/_app/p.$project/settings/index.tsx  + <SearchPanel>
  lib/copy.ts                + copy.search
apps/dashboard/test/
  msw/handlers.ts            + POST …/envs/:env/search/reindex, and settings.search on PATCH project
  msw/state.ts               + reindexLeft, reindexed
  msw/fixtures.ts            + settings on the project fixture
  settings/search.test.tsx   NEW
README.md                    + the search paragraphs
docs/feature-status.md       the "advanced search" row
docs/superpowers/specs/2026-09-21-quillet-delivery-search-design.md  §16 confirmations

~/projects/Quillet/quillet-js  (branch feat/search, its own PR)
  src/core/markdown.ts       + headingSlug, headingSlugs, MarkdownOptions.headingIds
  src/core/client.ts         + SearchOptions, SearchHit, SearchResult, search()
  src/core/index.ts          + the new exports
  src/next/index.ts          + routes.search, isRead, tagsFor
  test/fixtures/heading-slugs.json  NEW — byte-identical to the API's
  test/core/markdown.test.ts + the slug vector and headingIds
  test/core/client.test.ts   + search()
  test/next/index.test.ts    + the search tag
  test/exports.test.ts       + the new names
  README.md                  + search() and headingSlug
```

---

### Task 1: Text extraction, the slug, and the vector two repositories share

**Files:**
- Create: `apps/api/src/search/plain-text.ts`, `apps/api/src/search/heading-slug.ts`, `apps/api/src/search/language.ts`, `apps/api/src/search/extract/markdown.ts`, `apps/api/src/search/extract/json.ts`, `apps/api/src/search/extract/text.ts`, `apps/api/src/search/extract/index.ts`, `apps/api/test/fixtures/heading-slugs.json`
- Modify: `apps/api/package.json`, `package-lock.json`
- Test: `apps/api/test/search-heading-slug.spec.ts`, `apps/api/test/search-language.spec.ts`, `apps/api/test/search-extract.spec.ts`

**Interfaces:**
- Consumes: `ASSET_ID_PATTERN` (`assets/asset-id.ts`, for nothing directly — the asset URL matcher arrives as an argument); nothing else from the app.
- Produces:
  - `ExtractedEntry = { sectionId: string; heading: string; text: string }` (`search/plain-text.ts`)
  - `collapse(text: string): string`, `truncateBytes(text: string, limit: number): string` (`search/plain-text.ts`)
  - `MAX_SECTION_TEXT_BYTES`, `MAX_DOCUMENT_TEXT_BYTES`, `MAX_SECTIONS_PER_DOCUMENT`, `MAX_JSON_STRING_LEAVES`, `MAX_JSON_DEPTH` (`search/plain-text.ts`)
  - `headingSlug(text: string): string`, `headingSlugs(texts: string[]): string[]` (`search/heading-slug.ts`)
  - `languageFor(locale: string): string`, `NO_LANGUAGE = 'none'` (`search/language.ts`)
  - `extractMarkdown(markdown: string): ExtractedEntry[]`, `extractJson(content: unknown, assetUrls: RegExp | null): string`, `extractText(content: unknown): string`, `extractEntries(type: string, content: unknown, assetUrls: RegExp | null): ExtractedEntry[]`

- [ ] **Step 1: Install the four dependencies, at the versions the other two packages resolve**

```bash
cd ~/projects/Quillet/quillet-cms && git branch --show-current   # feat/delivery-search
source ~/.nvm/nvm.sh && nvm use 26 && docker compose up -d
for p in unified remark-parse remark-gfm mdast-util-to-string; do echo -n "$p "; npm view $p version; done
```

Expected on 2026-09-21: `unified 11.0.5`, `remark-parse 11.0.0`, `remark-gfm 4.0.1`, `mdast-util-to-string 4.0.0`. If any has moved *within its major*, install the new one and amend this plan's header table in this task's commit. If any has moved to a **new major**, stop and ask: `apps/dashboard` pins `unified@^11.0.5`, `remark-parse@^11.0.0` and `remark-gfm@^4.0.1`, and the whole reason this API parses Markdown at all is that it must be the same dialect the page is rendered from (spec §4.1).

```bash
npm i -w apps/api unified@^11.0.5 remark-parse@^11.0.0 remark-gfm@^4.0.1 mdast-util-to-string@^4.0.0
```

- [ ] **Step 2: Write the shared vector, and the failing slug test**

`apps/api/test/fixtures/heading-slugs.json` (new). This file is **copied byte-for-byte** into `quillet-js/test/fixtures/heading-slugs.json` in Task 6; a change to one is a change to both, and the test in each repository is what fails when they drift.

```json
{
  "pairs": [
    { "text": "Publishing", "slug": "publishing" },
    { "text": "Promoting an Environment", "slug": "promoting-an-environment" },
    { "text": "  Leading and trailing space  ", "slug": "leading-and-trailing-space" },
    { "text": "What happens next?", "slug": "what-happens-next" },
    { "text": "Quillet's own rules", "slug": "quillets-own-rules" },
    { "text": "CI/CD", "slug": "cicd" },
    { "text": "The id attribute", "slug": "the-id-attribute" },
    { "text": "Read the SDK guide", "slug": "read-the-sdk-guide" },
    { "text": "Deploy — and roll back", "slug": "deploy--and-roll-back" },
    { "text": "Déploiement", "slug": "déploiement" },
    { "text": "配置とデプロイ", "slug": "配置とデプロイ" },
    { "text": "!!!", "slug": "section" },
    { "text": "already-hyphenated", "slug": "already-hyphenated" },
    { "text": "Version 2.0", "slug": "version-20" }
  ],
  "duplicates": {
    "texts": ["Overview", "Overview", "Overview"],
    "slugs": ["overview", "overview-1", "overview-2"]
  }
}
```

`apps/api/test/search-heading-slug.spec.ts` (new):

```ts
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { headingSlug, headingSlugs } from '../src/search/heading-slug'

/**
 * The same vector `quillet-js/test/fixtures/heading-slugs.json` asserts, and
 * the same file byte for byte (spec §4.2).
 *
 * The API may not depend on `@quillet/sdk` — the SDK is generated *from* this
 * API's OpenAPI document — so twelve lines of slugging live in both, and this
 * file is the thing that makes the duplication safe rather than merely
 * convenient. A change to the algorithm is a change to the vector, which fails
 * on the other side.
 */
const vector = JSON.parse(
  readFileSync(resolve(__dirname, 'fixtures/heading-slugs.json'), 'utf8'),
) as {
  pairs: { text: string; slug: string }[]
  duplicates: { texts: string[]; slugs: string[] }
}

describe('headingSlug', () => {
  it.each(vector.pairs)('slugs $text', ({ text, slug }) => {
    expect(headingSlug(text)).toBe(slug)
  })

  it('never answers an empty string', () => {
    // A heading of pure punctuation has no slug, and an empty fragment would
    // link to the top of the page rather than to the section.
    expect(headingSlug('—')).toBe('section')
    expect(headingSlug('')).toBe('section')
  })
})

describe('headingSlugs', () => {
  it('suffixes duplicates in document order', () => {
    expect(headingSlugs(vector.duplicates.texts)).toEqual(vector.duplicates.slugs)
  })

  it('counts each base separately, and leaves distinct headings alone', () => {
    expect(headingSlugs(['Setup', 'Usage', 'Setup', 'Usage', 'Usage'])).toEqual([
      'setup',
      'usage',
      'setup-1',
      'usage-1',
      'usage-2',
    ])
  })
})
```

- [ ] **Step 3: Run it and watch it fail**

```bash
npm test -w apps/api -- search-heading-slug
```
Expected: FAIL — `Cannot find module '../src/search/heading-slug'`.

- [ ] **Step 4: Write the slug**

`apps/api/src/search/heading-slug.ts` (new):

```ts
/**
 * The anchor a heading gets, and the one string this API and `@quillet/sdk`
 * have to agree on (spec §4.2).
 *
 * Duplicated rather than shared: the API may not depend on `@quillet/sdk`,
 * because the SDK is generated *from* this API's OpenAPI document and the
 * cycle is not one worth introducing for twelve lines. What holds the two
 * copies together is `test/fixtures/heading-slugs.json`, committed
 * byte-identical in both repositories and asserted by a unit test in each.
 *
 * The input is *whitespace-collapsed plain text* — what `mdastToString` gives
 * for a heading node after `collapse`. The algorithm is the documentation
 * site's own, which is the one already in the world: letters and digits of any
 * script are kept, so a French heading slugs to a French anchor rather than to
 * a transliteration nobody linked to.
 */
export function headingSlug(text: string): string {
  const slug = text
    .toLowerCase()
    .trim()
    // Everything but letters, digits, whitespace and hyphens is dropped rather
    // than replaced: `Quillet's` is one word, and hyphenating the apostrophe
    // would make it two.
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s/g, '-')
  // A heading that is only punctuation has no slug at all, and an empty
  // fragment is a link to the top of the page rather than to the section.
  return slug || 'section'
}

/**
 * One document's headings, in order, with repeats suffixed.
 *
 * The first occurrence is the bare slug, the second `-1`, the third `-2` —
 * document order, because that is the only ordering both ends can agree on
 * without reading each other's minds. A pass over the whole list rather than a
 * per-heading call, because "is this the second Overview" is a question about
 * the document and not about the heading.
 */
export function headingSlugs(texts: string[]): string[] {
  const seen = new Map<string, number>()
  return texts.map((text) => {
    const base = headingSlug(text)
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    return count === 0 ? base : `${base}-${count}`
  })
}
```

- [ ] **Step 5: Run it and watch it pass**

```bash
npm test -w apps/api -- search-heading-slug
```
Expected: PASS.

- [ ] **Step 6: The failing language test**

`apps/api/test/search-language.spec.ts` (new):

```ts
import { NO_LANGUAGE, languageFor } from '../src/search/language'

/**
 * The map is half the index: Mongo stems and drops stop words per language,
 * and a query stemmed as English against text stemmed as German finds nothing
 * (spec §3.3). Both ends call this, which is what makes them agree.
 */
describe('languageFor', () => {
  it.each([
    ['da-DK', 'danish'],
    ['nl-NL', 'dutch'],
    ['en-US', 'english'],
    ['fi-FI', 'finnish'],
    ['fr-FR', 'french'],
    ['de-DE', 'german'],
    ['hu-HU', 'hungarian'],
    ['it-IT', 'italian'],
    ['nb-NO', 'norwegian'],
    ['nn-NO', 'norwegian'],
    ['no', 'norwegian'],
    ['pt-BR', 'portuguese'],
    ['ro-RO', 'romanian'],
    ['ru-RU', 'russian'],
    ['es-ES', 'spanish'],
    ['sv-SE', 'swedish'],
    ['tr-TR', 'turkish'],
  ])('maps %s to %s', (locale, language) => {
    expect(languageFor(locale)).toBe(language)
  })

  it('ignores the region subtag, so every German is German', () => {
    expect(languageFor('de-AT')).toBe('german')
    expect(languageFor('de-CH')).toBe('german')
    expect(languageFor('DE')).toBe('german')
  })

  it('answers none for a language Mongo’s community build does not stem', () => {
    // Deliberately not mapped: naming an Enterprise-only language is an index
    // build that fails at deploy time rather than a search that works.
    expect(languageFor('ar-EG')).toBe(NO_LANGUAGE)
    expect(languageFor('zh-CN')).toBe(NO_LANGUAGE)
    expect(languageFor('ja-JP')).toBe(NO_LANGUAGE)
  })

  it('answers none for a locale that is not one', () => {
    expect(languageFor('')).toBe(NO_LANGUAGE)
    expect(languageFor('----')).toBe(NO_LANGUAGE)
  })
})
```

- [ ] **Step 7: Run it and watch it fail**

```bash
npm test -w apps/api -- search-language
```
Expected: FAIL — `Cannot find module '../src/search/language'`.

- [ ] **Step 8: Write the map**

`apps/api/src/search/language.ts` (new):

```ts
/**
 * What an entry the map has nothing to say about is indexed as.
 *
 * Not a failure: `none` indexes the text as whole words with no stemming and
 * no stop-word list, which is what "we do not know this language" honestly
 * means. It is also the index's `default_language`, so a row written before
 * this map knew a subtag behaves the same way.
 */
export const NO_LANGUAGE = 'none'

/**
 * The primary subtags MongoDB's *community* build stems, and nothing else.
 *
 * The Enterprise-only languages — Arabic, Farsi, Urdu, Chinese — are
 * deliberately absent: naming a language the server does not have is an index
 * build that fails at deploy time rather than a search that quietly works less
 * well.
 */
const LANGUAGES: Readonly<Record<string, string>> = {
  da: 'danish',
  nl: 'dutch',
  en: 'english',
  fi: 'finnish',
  fr: 'french',
  de: 'german',
  hu: 'hungarian',
  it: 'italian',
  nb: 'norwegian',
  nn: 'norwegian',
  no: 'norwegian',
  pt: 'portuguese',
  ro: 'romanian',
  ru: 'russian',
  es: 'spanish',
  sv: 'swedish',
  tr: 'turkish',
}

/**
 * The text-search language for a locale, from its primary subtag (spec §3.3).
 *
 * Per document rather than per index, because one environment holds every
 * translation of a page in one collection: an index declared `english` would
 * stem `läuft` as if it were English and drop `die` from a German page as a
 * stop word. The region is ignored — `de-AT` is German — because Mongo has one
 * stemmer per language and no opinion about Austria.
 *
 * The query side calls this too, with the locale it is querying. A query
 * stemmed one way against text stemmed another is an index that cannot be
 * read, and one function is what stops the two from drifting.
 */
export function languageFor(locale: string): string {
  if (typeof locale !== 'string') return NO_LANGUAGE
  const primary = locale.split('-')[0].toLowerCase()
  return LANGUAGES[primary] ?? NO_LANGUAGE
}
```

- [ ] **Step 9: Run it and watch it pass**

```bash
npm test -w apps/api -- search-language
```
Expected: PASS.

- [ ] **Step 10: The failing extraction test**

`apps/api/test/search-extract.spec.ts` (new):

```ts
import { MAX_SECTIONS_PER_DOCUMENT, collapse, truncateBytes } from '../src/search/plain-text'
import { extractEntries } from '../src/search/extract'
import { extractJson } from '../src/search/extract/json'
import { extractMarkdown } from '../src/search/extract/markdown'

/** The asset URL shape this deployment emits, as `AssetUrls.matcherFor` builds it. */
const ASSET_URLS = /https:\/\/cms\.example\.com\/d\/v1\/acme\/assets\/([a-z2-7]{26})(?![A-Za-z0-9_-])(?:\?[^\s)\]"'<>]*)?/g

describe('collapse and truncateBytes', () => {
  it('collapses every run of whitespace to one space and trims the ends', () => {
    expect(collapse('  a \n\n b\t\tc  ')).toBe('a b c')
  })

  it('cuts at the last whitespace before the byte limit', () => {
    expect(truncateBytes('alpha beta gamma', 12)).toBe('alpha beta')
  })

  it('counts UTF-8 bytes and never cuts a codepoint in half', () => {
    // Each `é` is two bytes, so twelve characters are twenty-four bytes.
    const text = 'ééé ééé ééé'
    const cut = truncateBytes(text, 9)
    expect(cut).toBe('ééé')
    expect(Buffer.byteLength(cut, 'utf8')).toBeLessThanOrEqual(9)
    expect(cut).not.toContain('�')
  })

  it('returns the text untouched when it fits', () => {
    expect(truncateBytes('short', 4096)).toBe('short')
  })
})

describe('extractMarkdown', () => {
  const page = [
    '# The page title',
    '',
    'An opening paragraph about publishing.',
    '',
    '## Promoting an environment',
    '',
    'Before a promotion the CMS compares the two environments.',
    '',
    '### The comparison',
    '',
    'It lists what would change.',
    '',
    '#### A detail',
    '',
    'Not a section of its own.',
    '',
    '## Promoting an environment',
    '',
    'The second one with the same heading.',
  ].join('\n')

  it('splits at h2 and h3, and at neither h1 nor h4', () => {
    const entries = extractMarkdown(page)
    expect(entries.map((entry) => entry.sectionId)).toEqual([
      '',
      'promoting-an-environment',
      'the-comparison',
      'promoting-an-environment-1',
    ])
    expect(entries[2].text).toContain('It lists what would change.')
    // An `h4` is not a boundary, so its heading and its body stay in the `h3`.
    expect(entries[2].text).toContain('A detail')
    expect(entries[2].text).toContain('Not a section of its own.')
  })

  it('puts the h1 and the lead paragraph in the document entry, with every section after it', () => {
    const [document] = extractMarkdown(page)
    expect(document).toMatchObject({ sectionId: '', heading: '' })
    expect(document.text).toContain('An opening paragraph about publishing.')
    // Every section's heading *and* body, so a query whose terms straddle two
    // of them matches the page (spec §4.1).
    expect(document.text).toContain('Promoting an environment')
    expect(document.text).toContain('It lists what would change.')
  })

  it('carries the heading text on the section entry', () => {
    const entries = extractMarkdown(page)
    expect(entries[1].heading).toBe('Promoting an environment')
    expect(entries[0].heading).toBe('')
  })

  it('keeps fenced code and inline code, and drops image alt text and raw html', () => {
    const md = [
      'Set `QUILLET_WEBHOOK_SECRET` before you start.',
      '',
      '```ts',
      'revalidateTag("quillet")',
      '```',
      '',
      '![a photograph of a lighthouse](https://cdn.example.com/a.png)',
      '',
      '<div data-secret="hidden">markup</div>',
    ].join('\n')
    const [document] = extractMarkdown(md)
    expect(document.text).toContain('QUILLET_WEBHOOK_SECRET')
    expect(document.text).toContain('revalidateTag("quillet")')
    expect(document.text).not.toContain('lighthouse')
    expect(document.text).not.toContain('markup')
    expect(document.text).not.toContain('data-secret')
  })

  it('reads a GFM table as its cells rather than as pipes and dashes', () => {
    const md = ['| Header | Other |', '| --- | --- |', '| cell | value |'].join('\n')
    const [document] = extractMarkdown(md)
    expect(document.text).toContain('Header')
    expect(document.text).toContain('value')
    expect(document.text).not.toContain('---')
    expect(document.text).not.toContain('|')
  })

  it('reads a link as its text rather than as its href', () => {
    const [document] = extractMarkdown('See [the guide](https://example.com/guide) for more.')
    expect(document.text).toContain('the guide')
    expect(document.text).not.toContain('https')
  })

  it('gives one entry to a document with no headings, and one to an empty one', () => {
    expect(extractMarkdown('Just a sentence.')).toEqual([
      { sectionId: '', heading: '', text: 'Just a sentence.' },
    ])
    expect(extractMarkdown('')).toEqual([{ sectionId: '', heading: '', text: '' }])
  })

  it('stops making section entries past the cap, and keeps their text in the document entry', () => {
    const many = Array.from(
      { length: MAX_SECTIONS_PER_DOCUMENT + 2 },
      (_, i) => `## Section ${i}\n\nBody of section ${i}.\n`,
    ).join('\n')
    const entries = extractMarkdown(many)
    // The document entry plus exactly the cap.
    expect(entries).toHaveLength(MAX_SECTIONS_PER_DOCUMENT + 1)
    expect(entries.some((entry) => entry.sectionId === `section-${MAX_SECTIONS_PER_DOCUMENT + 1}`)).toBe(
      false,
    )
    // Still findable, just not at its own anchor.
    expect(entries[0].text).toContain(`Body of section ${MAX_SECTIONS_PER_DOCUMENT + 1}`)
  })

  it('cuts a long section at a whitespace boundary rather than refusing it', () => {
    const body = 'word '.repeat(4000)
    const [document, section] = extractMarkdown(`## Long\n\n${body}`)
    expect(Buffer.byteLength(section.text, 'utf8')).toBeLessThanOrEqual(8192)
    expect(Buffer.byteLength(document.text, 'utf8')).toBeLessThanOrEqual(32768)
    expect(section.text.endsWith('word')).toBe(true)
  })
})

describe('extractJson', () => {
  it('joins every string leaf in document order', () => {
    expect(extractJson({ a: 'one', b: ['two', { c: 'three' }] }, null)).toBe('one two three')
  })

  it('skips a $ref or $asset object whole', () => {
    const body = {
      intro: 'kept',
      hero: { $ref: 'components/hero' },
      image: { $asset: 'aaaaaaaaaaaaaaaaaaaaaaaaaa', alt: 'also dropped' },
      outro: 'kept too',
    }
    expect(extractJson(body, null)).toBe('kept kept too')
  })

  it('drops an asset URL and a 24-character hex id', () => {
    const body = {
      url: 'https://cms.example.com/d/v1/acme/assets/aaaaaaaaaaaaaaaaaaaaaaaaaa',
      id: '65f0a1b2c3d4e5f60718293a',
      text: 'kept',
    }
    expect(extractJson(body, ASSET_URLS)).toBe('kept')
  })

  it('stops at the depth cap and at the leaf cap', () => {
    let deep: unknown = 'too deep to reach'
    for (let i = 0; i < 40; i++) deep = { nested: deep }
    expect(extractJson(deep, null)).toBe('')

    const wide = { items: Array.from({ length: 3000 }, (_, i) => `leaf${i}`) }
    const extracted = extractJson(wide, null)
    expect(extracted).toContain('leaf0')
    expect(extracted).not.toContain('leaf2999')
  })
})

describe('extractEntries', () => {
  it('gives a json document one entry with no heading and no anchor', () => {
    expect(extractEntries('json', { title: 'Settings', body: 'A value' }, null)).toEqual([
      { sectionId: '', heading: '', text: 'Settings A value' },
    ])
  })

  it('gives a text document one entry, parsing nothing', () => {
    expect(extractEntries('text', '# not a heading\n\njust   text', null)).toEqual([
      { sectionId: '', heading: '', text: '# not a heading just text' },
    ])
  })

  it('gives a md document its sections', () => {
    const entries = extractEntries('md', '## One\n\nBody.', null)
    expect(entries.map((entry) => entry.sectionId)).toEqual(['', 'one'])
  })
})
```

- [ ] **Step 11: Run it and watch it fail**

```bash
npm test -w apps/api -- search-extract
```
Expected: FAIL — `Cannot find module '../src/search/plain-text'`.

- [ ] **Step 12: Write the plain-text primitives**

`apps/api/src/search/plain-text.ts` (new):

```ts
/**
 * One row of the index, before it knows which document it belongs to.
 *
 * The extractors answer these and nothing else: what a `key`, a `locale`, a
 * `title` or a `publishedVersionId` are is the index service's business, and
 * an extractor that knew them would be a pure function with a database in it.
 */
export type ExtractedEntry = {
  /** `''` for the document's own entry; the section's anchor otherwise. */
  sectionId: string
  /** The section's heading text, `''` on the document's own entry. */
  heading: string
  /** Plain text, whitespace-collapsed, already cut to its cap. */
  text: string
}

/** How much text one section's entry may carry (spec §3.4). */
export const MAX_SECTION_TEXT_BYTES = 8192

/** How much the document's own entry may carry — it holds all of the text. */
export const MAX_DOCUMENT_TEXT_BYTES = 32768

/**
 * How many sections get an entry of their own.
 *
 * Past it a section's text is still inside the document entry, up to that
 * entry's own cap, so the page is still findable — just not at its 51st
 * anchor.
 */
export const MAX_SECTIONS_PER_DOCUMENT = 50

/** How many string leaves a json body contributes. */
export const MAX_JSON_STRING_LEAVES = 2000

/** How deep the json walk goes before it stops. */
export const MAX_JSON_DEPTH = 20

/**
 * Every run of whitespace as one space, ends trimmed.
 *
 * The one shape every extractor answers in, because it is the shape the slug
 * is defined over (§4.2) and the shape a snippet is cut out of (§6.7): a
 * newline inside a stored `text` would put a line break in the middle of a
 * search result.
 */
export function collapse(text: string): string {
  return text.replace(/\s+/gu, ' ').trim()
}

/**
 * `text`, cut to at most `limit` **UTF-8 bytes**, at a whitespace boundary.
 *
 * Bytes rather than characters because that is what Mongo stores and what a
 * document size limit is expressed in — a cap counted in characters would let
 * a page of Japanese store three times what a page of English does.
 *
 * Cut rather than refused: a publish may never fail because a page is long
 * (§3.4). Nothing reports the truncation to a reader, and there is no field on
 * a hit that says so — adding one would be telling the public web how long
 * somebody's page is.
 *
 * Slicing a `Buffer` can land in the middle of a codepoint, which decodes as a
 * single U+FFFD at the end; it is dropped rather than stored, and then the cut
 * moves back to the last space so a snippet never opens mid-word.
 */
export function truncateBytes(text: string, limit: number): string {
  if (Buffer.byteLength(text, 'utf8') <= limit) return text
  let cut = Buffer.from(text, 'utf8').subarray(0, limit).toString('utf8')
  if (cut.endsWith('�')) cut = cut.slice(0, -1)
  const space = cut.lastIndexOf(' ')
  return (space > 0 ? cut.slice(0, space) : cut).trimEnd()
}
```

- [ ] **Step 13: Write the Markdown extractor**

`apps/api/src/search/extract/markdown.ts` (new):

```ts
import { toString as mdastToString } from 'mdast-util-to-string'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified, type Processor } from 'unified'
import { headingSlugs } from '../heading-slug'
import {
  MAX_DOCUMENT_TEXT_BYTES,
  MAX_SECTIONS_PER_DOCUMENT,
  MAX_SECTION_TEXT_BYTES,
  collapse,
  truncateBytes,
  type ExtractedEntry,
} from '../plain-text'

/** What `remark-parse` answers, in the shape this file walks. */
type MdastNode = { type: string; depth?: number; children?: MdastNode[] }

/**
 * The parser, built once.
 *
 * `remark-parse` + `remark-gfm` and nothing else, which is §2's Markdown
 * contract spelled as code: what the index reads has to be what the SDK
 * renders, and two parsers in one system are two dialects. `unified()` freezes
 * on its first use, so one processor is safe to share — `parse` runs no
 * transformers and holds no per-document state.
 */
let processor: Processor | null = null
function parser(): Processor {
  processor ??= unified().use(remarkParse).use(remarkGfm)
  return processor
}

/** The plain text of one node, with image alt text left out. */
function textOf(node: MdastNode): string {
  // Excluded to agree with the site, whose `plainText` strips tags and so never
  // sees an `alt` attribute. Including it would make a page findable by words
  // no reader can read on it.
  return collapse(mdastToString(node, { includeImageAlt: false }))
}

/** A heading that closes the open section and opens a new one (spec §4.1). */
function isBoundary(node: MdastNode): boolean {
  // Depth 1 is the page's own heading and its anchor is the page, which is the
  // document entry. Depth 4 and below are not boundaries either: a site's table
  // of contents stops at `h3`, so an `h4` anchor is a link to a place the
  // reader's page has no entry for.
  return node.type === 'heading' && (node.depth === 2 || node.depth === 3)
}

/**
 * One Markdown body as the entries it produces: the document's own, then one
 * per `##`/`###` section, in document order (spec §4.1).
 *
 * Parsed rather than stripped with a regular expression. A stripper has to be
 * correct about everything it does not recognise, and every failure is silent:
 * a fenced code block becomes prose so every page matches `const`, a table's
 * pipes become words, a link becomes `[text](https://…)` so every page matches
 * `https`. Each of those is a relevance bug nobody can see from outside.
 *
 * The **document entry holds all of the text** — every section's heading and
 * body concatenated, not the first paragraph. A query whose terms live in two
 * different sections (`"revalidate webhook"`) matches no section and would
 * otherwise find nothing, and the document entry is the only one carrying the
 * title at its full weight. The headings are in it as well as on their own
 * entries, so a query straddling a heading and the paragraph under it matches
 * the page. The cost is that a page's text is stored roughly twice, which the
 * caps bound.
 */
export function extractMarkdown(markdown: string): ExtractedEntry[] {
  const source = typeof markdown === 'string' ? markdown : ''
  const root = parser().parse(source) as unknown as MdastNode
  const children = root.children ?? []

  // Two passes, because a duplicate suffix is a fact about the whole document:
  // the second "Overview" is `overview-1` only once the first has been seen.
  const headings = children.filter(isBoundary).map(textOf)
  const slugs = headingSlugs(headings)

  type OpenSection = { sectionId: string; heading: string; parts: string[] }
  const sections: OpenSection[] = []
  const lead: string[] = []
  let open: OpenSection | null = null
  let next = 0

  for (const node of children) {
    // Raw HTML is outside §2's contract and `rehype-sanitize` drops most of it
    // on the page, so indexing it would make a document findable by markup its
    // readers never see.
    if (node.type === 'html') continue
    if (isBoundary(node)) {
      open = { sectionId: slugs[next], heading: headings[next], parts: [] }
      next += 1
      sections.push(open)
      continue
    }
    const text = textOf(node)
    if (text === '') continue
    ;(open ? open.parts : lead).push(text)
  }

  const whole = [
    ...lead,
    ...sections.map((section) => `${section.heading} ${section.parts.join(' ')}`),
  ].join(' ')

  const entries: ExtractedEntry[] = [
    { sectionId: '', heading: '', text: truncateBytes(collapse(whole), MAX_DOCUMENT_TEXT_BYTES) },
  ]
  for (const section of sections.slice(0, MAX_SECTIONS_PER_DOCUMENT)) {
    entries.push({
      sectionId: section.sectionId,
      heading: section.heading,
      text: truncateBytes(collapse(section.parts.join(' ')), MAX_SECTION_TEXT_BYTES),
    })
  }
  return entries
}
```

- [ ] **Step 14: Write the JSON and text extractors, and the dispatcher**

`apps/api/src/search/extract/json.ts` (new):

```ts
import {
  MAX_DOCUMENT_TEXT_BYTES,
  MAX_JSON_DEPTH,
  MAX_JSON_STRING_LEAVES,
  collapse,
  truncateBytes,
} from '../plain-text'

/** A Mongo ObjectId as a caller would ever see one: 24 lowercase hex digits. */
const HEX_ID = /^[0-9a-f]{24}$/

/**
 * Every string leaf of a json body, in document order, joined with one space.
 *
 * Three exclusions, and each of them is about something that is not a word
 * anybody searches for (spec §4.3):
 *
 * - An object carrying `$ref` or `$asset` is skipped **whole**. A reference's
 *   value is another document's key and is indexed under that document; an
 *   asset pointer is an id, and the `alt` beside it belongs to the asset row.
 * - A leaf that *is* one of this deployment's asset URLs, or is a 24-character
 *   hex id, is dropped. Both are identifiers a public answer should not be
 *   quoting back.
 * - The depth and leaf caps.
 *
 * The schema is deliberately **not** consulted. A schema could mark a field
 * non-searchable, and it is tempting, but it would make the index depend on
 * the published schema in force at index time — so publishing a schema would
 * have to reindex every document bound to it. `searchable` is the flag this
 * slice honours, at document and folder level.
 *
 * `assetUrls` is handed in rather than read here: `AssetUrls.matcherFor` is
 * where the shape of an asset URL is decided, and a pattern reassembled by
 * different hands is one that will eventually disagree with it. `null` for a
 * caller that has no project slug to build one from.
 */
export function extractJson(content: unknown, assetUrls: RegExp | null): string {
  // Anchored once, and without `g`: the question is whether the leaf *is* a
  // URL, not whether it contains one. A `lastIndex` shared between leaves
  // would make the answer depend on the leaf before it.
  const whole =
    assetUrls === null
      ? null
      : new RegExp(`^(?:${assetUrls.source})$`, assetUrls.flags.replace('g', ''))

  const leaves: string[] = []
  const walk = (value: unknown, depth: number): void => {
    if (leaves.length >= MAX_JSON_STRING_LEAVES || depth > MAX_JSON_DEPTH) return
    if (typeof value === 'string') {
      if (HEX_ID.test(value)) return
      if (whole?.test(value)) return
      const text = collapse(value)
      if (text !== '') leaves.push(text)
      return
    }
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1)
      return
    }
    if (value === null || typeof value !== 'object') return
    const record = value as Record<string, unknown>
    if ('$ref' in record || '$asset' in record) return
    for (const item of Object.values(record)) walk(item, depth + 1)
  }
  walk(content, 1)
  return truncateBytes(leaves.join(' '), MAX_DOCUMENT_TEXT_BYTES)
}
```

`apps/api/src/search/extract/text.ts` (new):

```ts
import { MAX_DOCUMENT_TEXT_BYTES, collapse, truncateBytes } from '../plain-text'

/**
 * A `text` body: as it stands, whitespace-collapsed. Nothing is parsed.
 *
 * A `text` document is text because its author said it is not Markdown, and
 * reading a `#` in one as a heading would be this API deciding otherwise.
 */
export function extractText(content: unknown): string {
  if (typeof content !== 'string') return ''
  return truncateBytes(collapse(content), MAX_DOCUMENT_TEXT_BYTES)
}
```

`apps/api/src/search/extract/index.ts` (new):

```ts
import type { ExtractedEntry } from '../plain-text'
import { extractJson } from './json'
import { extractMarkdown } from './markdown'
import { extractText } from './text'

export { extractJson } from './json'
export { extractMarkdown } from './markdown'
export { extractText } from './text'

/**
 * A published body as the entries the index should hold for it.
 *
 * One place that knows which extractor a `type` gets, so the listener, the
 * subtree pass and the rebuild cannot disagree — a rebuild that split sections
 * differently from a publish would be an index that changed under a repair.
 *
 * A `json` or `text` document produces **one** entry, `sectionId: ''`,
 * `heading: ''`: neither has headings, and neither has an anchor to link to.
 */
export function extractEntries(
  type: string,
  content: unknown,
  assetUrls: RegExp | null,
): ExtractedEntry[] {
  if (type === 'md') return extractMarkdown(typeof content === 'string' ? content : '')
  const text = type === 'json' ? extractJson(content, assetUrls) : extractText(content)
  return [{ sectionId: '', heading: '', text }]
}
```

- [ ] **Step 15: Run the extraction tests and watch them pass**

```bash
npm test -w apps/api -- search-extract
```
Expected: PASS, all of them.

- [ ] **Step 16: Lint, then commit**

```bash
npm run lint
git add apps/api/src/search apps/api/test/search-heading-slug.spec.ts apps/api/test/search-language.spec.ts apps/api/test/search-extract.spec.ts apps/api/test/fixtures/heading-slugs.json apps/api/package.json package-lock.json
git commit -m "feat: read a published body as the text a search index holds

Markdown through the same remark the dashboard and the SDK use, so what is
indexed is what is rendered; json as its string leaves with references, asset
pointers and ids skipped; text as it stands. The heading slug is the
documentation site's, duplicated here because the API may not depend on the SDK
and held honest by a test vector both repositories commit byte for byte."
```

---

### Task 2: `search_entries`, and writing one document's entries

**Files:**
- Create: `apps/api/src/search/schemas/search-entry.schema.ts`, `apps/api/src/search/search-index.service.ts`, `apps/api/src/search/search-core.module.ts`, `apps/api/src/projects/search-setting.ts`
- Modify: `apps/api/src/app.module.ts`
- Test: `apps/api/test/search-index.spec.ts` (new)

**Interfaces:**
- Consumes: `extractEntries`, `ExtractedEntry` (Task 1); `languageFor` (Task 1); `FoldersService.effectiveSettings(projectId, envId, key, defaultLocale, source)` (`documents/folders.service.ts`); `AssetUrls.matcherFor(projectSlug)` (`assets/asset-urls.ts`, exported by `AssetsModule`); `Document`, `DocumentVersion` models (exported by `DocumentsModule`); `Project` model (exported by `ProjectsModule`); `ancestorFolders`, `INDEX_KEY`, `isValidKey` (`documents/key.util.ts`); `isSchemaKey` (`schemas/schema-key.ts`).
- Produces:
  - `SearchEntry` / `SearchEntrySchema` / `SearchEntryDocument`, collection `search_entries` (`search/schemas/search-entry.schema.ts`)
  - `searchEnabled(project: { settings: Record<string, unknown> }): boolean` (`projects/search-setting.ts`)
  - `SearchIndexService` with `indexDocument(projectId, envId, key, locale): Promise<void>`, `dropDocument(projectId, envId, key, locale): Promise<void>`, `dropEnvironment(projectId, envId): Promise<void>`, `dropProject(projectId): Promise<void>`, `countEntries(projectId, envId): Promise<number>` (`search/search-index.service.ts`)
  - `SearchCoreModule` (`search/search-core.module.ts`), exporting `SearchIndexService` and the `SearchEntry` model

- [ ] **Step 1: Write the failing test**

`apps/api/test/search-index.spec.ts` (new):

```ts
import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { EnvironmentsService } from '../src/environments/environments.service'
import { Project as ProjectSchemaClass, type ProjectDocument } from '../src/projects/schemas/project.schema'
import {
  Document as DocumentSchemaClass,
  type DocumentDocument,
} from '../src/documents/schemas/document.schema'
import {
  SearchEntry as SearchEntrySchemaClass,
  type SearchEntryDocument,
} from '../src/search/schemas/search-entry.schema'
import { SearchIndexService } from '../src/search/search-index.service'
import { createProject, registerAndLogin, seedDocument, seedIndex } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

describe('SearchIndexService', () => {
  let harness: TestApp
  let app: INestApplication
  let index: SearchIndexService
  let documents: Model<DocumentDocument>
  let entries: Model<SearchEntryDocument>
  let projects: Model<ProjectDocument>
  let projectId: string
  let envId: string

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    index = app.get(SearchIndexService)
    documents = app.get<Model<DocumentDocument>>(getModelToken(DocumentSchemaClass.name))
    entries = app.get<Model<SearchEntryDocument>>(getModelToken(SearchEntrySchemaClass.name))
    projects = app.get<Model<ProjectDocument>>(getModelToken(ProjectSchemaClass.name))
  })

  afterAll(async () => {
    await harness.close()
  })

  beforeEach(async () => {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE'],
    })
    projectId = project.id
    envId = (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString()
  })

  /** Seeds a document and marks its first version published, as a publish would. */
  const publish = async (
    key: string,
    content: unknown,
    options: { type?: string; locale?: string; title?: string | null; tags?: string[]; searchable?: boolean | null } = {},
  ) => {
    const { documentId, versionId } = await seedDocument(app, {
      projectId,
      envId,
      key,
      content,
      type: options.type ?? 'md',
      locale: options.locale ?? 'en-US',
    })
    await documents.updateOne(
      { _id: documentId },
      {
        $set: {
          publishedVersionId: versionId,
          title: options.title ?? null,
          tags: options.tags ?? [],
          searchable: options.searchable ?? null,
        },
      },
    )
    return { documentId, versionId }
  }

  const rows = (key: string, locale = 'en-US') =>
    entries
      .find({ key, locale })
      .sort({ sectionId: 1 })
      .lean<{ key: string; sectionId: string; heading: string; title: string; text: string; language: string; folders: string[]; tags: string[] }[]>()
      .exec()

  it('writes one entry per section plus the document’s own, with the folders it sits under', async () => {
    await publish('docs/guides/intro', '# Intro\n\nOpening.\n\n## Getting started\n\nInstall it.', {
      title: 'Intro',
      tags: ['guide'],
    })
    await index.indexDocument(projectId, envId, 'docs/guides/intro', 'en-US')

    const written = await rows('docs/guides/intro')
    expect(written.map((row) => row.sectionId)).toEqual(['', 'getting-started'])
    expect(written[0]).toMatchObject({
      title: 'Intro',
      heading: '',
      language: 'english',
      tags: ['guide'],
      folders: ['', 'docs/', 'docs/guides/'],
    })
    expect(written[1]).toMatchObject({ heading: 'Getting started', title: 'Intro' })
    expect(written[1].text).toContain('Install it.')
  })

  it('titles a document with no title by its last key segment', async () => {
    await publish('docs/guides/intro', 'Body.', { title: null })
    await index.indexDocument(projectId, envId, 'docs/guides/intro', 'en-US')
    expect((await rows('docs/guides/intro'))[0].title).toBe('intro')
  })

  it('takes the language from the locale of the row the text came from', async () => {
    await publish('docs/intro', 'Der Text.', { locale: 'de-DE' })
    await index.indexDocument(projectId, envId, 'docs/intro', 'de-DE')
    expect((await rows('docs/intro', 'de-DE'))[0].language).toBe('german')
  })

  it('is idempotent, and retires a heading that was removed', async () => {
    const { documentId } = await publish('docs/intro', '## One\n\nA.\n\n## Two\n\nB.')
    await index.indexDocument(projectId, envId, 'docs/intro', 'en-US')
    await index.indexDocument(projectId, envId, 'docs/intro', 'en-US')
    expect((await rows('docs/intro')).map((row) => row.sectionId)).toEqual(['', 'one', 'two'])

    // Republish with one section gone.
    const { versionId } = await seedDocument(app, {
      projectId,
      envId,
      key: 'docs/intro-second',
      content: '## One\n\nA.',
      type: 'md',
    })
    await documents.updateOne({ _id: documentId }, { $set: { publishedVersionId: versionId } })
    await index.indexDocument(projectId, envId, 'docs/intro', 'en-US')
    expect((await rows('docs/intro')).map((row) => row.sectionId)).toEqual(['', 'one'])
  })

  it('writes nothing for an _index or a schema key', async () => {
    await publish('docs/_index', { title: 'Docs' }, { type: 'json' })
    await publish('_schemas/post', { type: 'object' }, { type: 'json' })
    await index.indexDocument(projectId, envId, 'docs/_index', 'en-US')
    await index.indexDocument(projectId, envId, '_schemas/post', 'en-US')
    expect(await entries.countDocuments({ projectId })).toBe(0)
  })

  it('drops the entries of a document that is unpublished, deleted or gone', async () => {
    const { documentId } = await publish('docs/intro', 'Body.')
    await index.indexDocument(projectId, envId, 'docs/intro', 'en-US')
    expect(await rows('docs/intro')).toHaveLength(1)

    await documents.updateOne({ _id: documentId }, { $set: { publishedVersionId: null } })
    await index.indexDocument(projectId, envId, 'docs/intro', 'en-US')
    expect(await rows('docs/intro')).toHaveLength(0)

    await documents.updateOne(
      { _id: documentId },
      { $set: { publishedVersionId: null, deletedAt: new Date() } },
    )
    await index.indexDocument(projectId, envId, 'docs/nothing', 'en-US')
    expect(await rows('docs/nothing')).toHaveLength(0)
  })

  it('honours the document’s own searchable before the folder’s', async () => {
    await publish('docs/secret', 'Body.', { searchable: false })
    await index.indexDocument(projectId, envId, 'docs/secret', 'en-US')
    expect(await rows('docs/secret')).toHaveLength(0)
  })

  it('reads the folder’s searchable from the published _index, not the current one', async () => {
    const { documentId, versionId } = await seedIndex(app, {
      projectId,
      envId,
      folder: 'docs/',
      settings: { searchable: false },
    })
    await publish('docs/intro', 'Body.')

    // Saved and not published: the draft says `false`, and nothing live does.
    await index.indexDocument(projectId, envId, 'docs/intro', 'en-US')
    expect(await rows('docs/intro')).toHaveLength(1)

    // Published: now it is what a reader is served by, and the subtree goes.
    await documents.updateOne({ _id: documentId }, { $set: { publishedVersionId: versionId } })
    await index.indexDocument(projectId, envId, 'docs/intro', 'en-US')
    expect(await rows('docs/intro')).toHaveLength(0)
  })

  it('writes nothing at all while the project has search off', async () => {
    await projects.updateOne({ _id: projectId }, { $set: { settings: { search: { enabled: false } } } })
    await publish('docs/intro', 'Body.')
    await index.indexDocument(projectId, envId, 'docs/intro', 'en-US')
    expect(await rows('docs/intro')).toHaveLength(0)
  })

  it('drops an environment’s entries and a project’s entries', async () => {
    await publish('docs/intro', 'Body.')
    await index.indexDocument(projectId, envId, 'docs/intro', 'en-US')
    expect(await index.countEntries(projectId, envId)).toBe(1)

    await index.dropEnvironment(projectId, envId)
    expect(await index.countEntries(projectId, envId)).toBe(0)

    await index.indexDocument(projectId, envId, 'docs/intro', 'en-US')
    await index.dropProject(projectId)
    expect(await entries.countDocuments({ projectId })).toBe(0)
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npm test -w apps/api -- search-index.spec
```
Expected: FAIL — `Cannot find module '../src/search/schemas/search-entry.schema'`.

- [ ] **Step 3: Write the schema**

`apps/api/src/search/schemas/search-entry.schema.ts` (new):

```ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { SchemaTypes, Types, type HydratedDocument } from 'mongoose'
import { NO_LANGUAGE } from '../language'

/**
 * One stretch of one published document's text, in one locale, under one
 * heading (spec §3.1).
 *
 * A collection of its own rather than fields on `documents`, because MongoDB
 * allows **one** text index per collection: spending `documents`' one on the
 * public half would leave the dashboard's internal search — which wants to
 * search drafts, titles and keys — with nowhere to go. Separate, the index is
 * a thing a listener maintains and a route reads, and a text index over a
 * collection every write path touches is not write amplification on that path.
 *
 * There is **no `searchable` column and there never will be**: an entry exists
 * exactly when the document is searchable, so the flag is a fact about the
 * write and not about the row. Nothing downstream has to remember to filter.
 *
 * `timestamps` is off and `updatedAt` is written by hand. The rebuild sweeps
 * with it — every entry a pass did not touch is one it did not write — and a
 * stamp Mongoose sets behind a `bulkWrite` is one this code cannot reason
 * about.
 */
@Schema({ collection: 'search_entries', timestamps: false })
export class SearchEntry {
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  projectId!: Types.ObjectId

  @Prop({ type: SchemaTypes.ObjectId, required: true })
  envId!: Types.ObjectId

  /** The document's key. `_index` and `_schemas/…` are never indexed (§5.2). */
  @Prop({ required: true })
  key!: string

  /** The locale of the row the text came from — never the one it may be *served* to. */
  @Prop({ required: true })
  locale!: string

  /**
   * `''` for the document's own entry, the section's anchor otherwise, and the
   * fourth part of the identity.
   *
   * Served as a hit's `anchor` (§6.6): one stored field under the name a site
   * uses, because two spellings of one fact are a chance for them to disagree.
   * Not `required`, because `''` is the common case and Mongoose reads an
   * empty string as absent.
   */
  @Prop({ type: String, default: '' })
  sectionId!: string

  /** The document's title, or its last key segment — on *every* entry, so a section hit ranks on it. */
  @Prop({ type: String, default: '' })
  title!: string

  /** The section's heading text, `''` on the document's own entry. */
  @Prop({ type: String, default: '' })
  heading!: string

  /** Plain text, whitespace-collapsed. No Markdown, no HTML, no entities. */
  @Prop({ type: String, default: '' })
  text!: string

  /** The Mongo text-search language for `locale` (§3.3), or `none`. */
  @Prop({ type: String, default: NO_LANGUAGE })
  language!: string

  /** The document's tags, copied, so `?tags=` filters without a join. */
  @Prop({ type: [String], default: [] })
  tags!: string[]

  /**
   * Every ancestor folder of the key, slash-terminated, `''` included:
   * `docs/guides/intro` gives `['', 'docs/', 'docs/guides/']`.
   *
   * What `?prefix=` matches, by **equality on an array member** — not by a
   * regular expression built from a caller's string, and not by a range whose
   * correctness would depend on where `/` sorts.
   */
  @Prop({ type: [String], default: [] })
  folders!: string[]

  /** The version the text was taken from: evidence, and what makes a rebuild able to say "unchanged". */
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  publishedVersionId!: Types.ObjectId

  /** When the entry was written: the tiebreak under equal scores, and the rebuild's sweep. */
  @Prop({ type: Date, required: true })
  updatedAt!: Date
}

export type SearchEntryDocument = HydratedDocument<SearchEntry>
export const SearchEntrySchema = SchemaFactory.createForClass(SearchEntry)

// The text index, **compound**, with `projectId`, `envId` and `locale` in
// front. A compound text index requires every prefix key to be matched by
// equality, which every query here does, so a search scans one project's one
// environment's one locale rather than the whole collection. `tags` and
// `folders` are deliberately absent and cannot be there: a compound text index
// may not include a multikey field, so they are ordinary predicates applied to
// this index's matches.
//
// The weights are the site's MiniSearch boosts restated on Mongo's scale,
// which multiplies the weight into the per-field term score rather than into
// the document score — so the spread is wider here on purpose.
SearchEntrySchema.index(
  { projectId: 1, envId: 1, locale: 1, title: 'text', heading: 'text', text: 'text' },
  {
    weights: { title: 10, heading: 5, text: 1 },
    default_language: 'none',
    language_override: 'language',
    name: 'search_text',
  },
)
// The identity: one row per section per translation per environment, which is
// what makes a rebuild an idempotent `bulkWrite` of upserts.
SearchEntrySchema.index({ projectId: 1, envId: 1, key: 1, locale: 1, sectionId: 1 }, { unique: true })
// Every entry of one key, in every locale: what an unpublish and a delete take.
SearchEntrySchema.index({ projectId: 1, envId: 1, key: 1 })
// Every entry under a folder: the subtree pass of §5.3, which must not be a
// collection scan. For maintenance, not for reads.
SearchEntrySchema.index({ projectId: 1, envId: 1, folders: 1 })
```

- [ ] **Step 4: Write the project's switch, as a reader**

`apps/api/src/projects/search-setting.ts` (new):

```ts
/**
 * Whether a project's published content may be searched (spec §5.6).
 *
 * `settings.search.enabled`, **default true**: an absent `search` key and an
 * absent `enabled` both read as true, so every project that exists today has
 * search on and nobody has to go and turn it on.
 *
 * A reserved key inside the otherwise opaque `settings` bag rather than a
 * modelled column, because the toggle is one boolean a dashboard checkbox owns
 * and `settings` is already carried on every `ProjectView` and already loaded
 * by `ProjectRoleGuard` and by `DeliveryKeyGuard` — so a delivery read costs no
 * extra query to decide whether search exists. The cost is that the API now
 * reads a key out of a bag it documents as opaque, which is why the write side
 * validates it (`searchSettingSchema`) and the route's OpenAPI description says
 * so.
 *
 * Forgiving on the way out and strict on the way in: anything that is not
 * exactly `false` reads as on, so a `settings` written before this key existed
 * — or by a client that put something else there — leaves search working.
 */
export function searchEnabled(project: { settings?: Record<string, unknown> | null }): boolean {
  const settings = project.settings
  if (!settings || typeof settings !== 'object') return true
  const search = (settings as Record<string, unknown>).search
  if (!search || typeof search !== 'object' || Array.isArray(search)) return true
  return (search as Record<string, unknown>).enabled !== false
}
```

- [ ] **Step 5: Write the index service**

`apps/api/src/search/search-index.service.ts` (new):

```ts
import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type AnyBulkWriteOperation, type Model } from 'mongoose'
import { AssetUrls } from '../assets/asset-urls'
import { FoldersService } from '../documents/folders.service'
import { INDEX_KEY, ancestorFolders, isValidKey } from '../documents/key.util'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../documents/schemas/document-version.schema'
import { Project, type ProjectDocument } from '../projects/schemas/project.schema'
import { searchEnabled } from '../projects/search-setting'
import { isSchemaKey } from '../schemas/schema-key'
import { extractEntries } from './extract'
import { languageFor } from './language'
import { SearchEntry, type SearchEntryDocument } from './schemas/search-entry.schema'

/** What the index needs to know about the project a document belongs to. */
type ProjectFacts = {
  _id: Types.ObjectId
  slug: string
  defaultLocale: string
  locales: string[]
  settings: Record<string, unknown>
}

/** What the index needs to know about the document row. */
type DocumentFacts = {
  key: string
  locale: string
  type: string
  title: string | null
  tags: string[]
  searchable: boolean | null
  publishedVersionId: Types.ObjectId | null
  deletedAt: Date | null
}

const oid = (id: string | Types.ObjectId): Types.ObjectId => new Types.ObjectId(id)

/**
 * Whether a key may ever have an entry (spec §5.2, step 1).
 *
 * An `_index` is a folder's settings and `parseDeliveryKey` already refuses to
 * serve one; a `_schemas/…` document is a rule rather than content. Neither is
 * filtered downstream — they simply never enter, which is the property §11
 * states as "the index carries no policy". A key the grammar rejects is
 * skipped rather than thrown on: these come straight out of the database, and
 * one unusable row must not stop a rebuild.
 */
function isIndexable(key: string): boolean {
  return isValidKey(key) && !INDEX_KEY.test(key) && !isSchemaKey(key)
}

/**
 * Writing the search index: the only thing in this API that puts a row in
 * `search_entries`.
 *
 * Nothing calls it on the write path. `SearchIndexListener` calls it after a
 * commit, and the rebuild route calls it in a loop — which is what keeps
 * publishing unaware that an index exists, exactly as it is unaware of the
 * delivery cache.
 */
@Injectable()
export class SearchIndexService {
  constructor(
    @InjectModel(SearchEntry.name) private readonly entries: Model<SearchEntryDocument>,
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
    @InjectModel(Project.name) private readonly projects: Model<ProjectDocument>,
    private readonly folders: FoldersService,
    // For the json walk alone: the pattern that recognises an asset URL is
    // derived from the one that writes them, so the two cannot drift.
    private readonly assetUrls: AssetUrls,
  ) {}

  /**
   * Brings one document-locale's entries up to date, or takes them away.
   *
   * §5.2's five steps, minus the generation bump, which belongs to the
   * listener: this is also called in a loop by the rebuild, and one bump per
   * document would be one `INCR` per document of an environment.
   */
  async indexDocument(projectId: string, envId: string, key: string, locale: string): Promise<void> {
    if (!isIndexable(key)) return
    const project = await this.projectFacts(projectId)
    // A publish into a project with search off writes nothing at all, so no
    // entries accumulate behind a closed toggle and turning it on is always a
    // backfill (§5.6). The entries are already gone — the toggle deleted them
    // — so there is nothing here to clean up.
    if (project === null || !searchEnabled(project)) return
    await this.writeDocument(project, envId, key, locale)
  }

  /** Every entry of one document-locale, gone. The unpublish and the delete path alike. */
  async dropDocument(projectId: string, envId: string, key: string, locale: string): Promise<void> {
    await this.entries.deleteMany({ projectId: oid(projectId), envId: oid(envId), key, locale })
  }

  /** Every entry of one environment, gone. */
  async dropEnvironment(projectId: string, envId: string): Promise<void> {
    await this.entries.deleteMany({ projectId: oid(projectId), envId: oid(envId) })
  }

  /** Every entry of one project, in every environment, gone (§5.6). */
  async dropProject(projectId: string): Promise<void> {
    await this.entries.deleteMany({ projectId: oid(projectId) })
  }

  /** How many entries the index holds for an environment — what a rebuild reports. */
  async countEntries(projectId: string, envId: string): Promise<number> {
    return this.entries.countDocuments({ projectId: oid(projectId), envId: oid(envId) }).exec()
  }

  /**
   * The project as the index reads it, or `null` for one that is not there.
   *
   * `defaultLocale` because folder settings are resolved against it, `slug`
   * because the asset URL matcher is built from it, `settings` for the toggle
   * and `locales` for the removed-locale sweep.
   */
  protected async projectFacts(projectId: string): Promise<ProjectFacts | null> {
    return this.projects
      .findById(projectId)
      .select({ slug: 1, defaultLocale: 1, locales: 1, settings: 1 })
      .lean<ProjectFacts | null>()
      .exec()
  }

  /**
   * Steps 2 to 4 of §5.2, for a project already read.
   *
   * Answers how many entries it wrote, which is what the rebuild counts. The
   * project is passed in rather than read here because the passes call this
   * once per document and would otherwise re-read one row per document of an
   * environment.
   */
  protected async writeDocument(
    project: ProjectFacts,
    envId: string,
    key: string,
    locale: string,
  ): Promise<number> {
    const projectId = project._id.toString()
    const row = await this.documents
      .findOne({ projectId: oid(projectId), envId: oid(envId), key, locale })
      .select({
        key: 1,
        locale: 1,
        type: 1,
        title: 1,
        tags: 1,
        searchable: 1,
        publishedVersionId: 1,
        deletedAt: 1,
      })
      .lean<DocumentFacts | null>()
      .exec()

    // No row, deleted, or nothing published: the unpublish path and the delete
    // path, and they are the same path.
    if (row === null || row.deletedAt !== null || row.publishedVersionId === null) {
      await this.dropDocument(projectId, envId, key, locale)
      return 0
    }

    // The folder's half comes from the **published** `_index` — the read
    // `SettingsSource` reserves for delivery — because a folder's search
    // policy is part of what the public web is served and moves when the
    // folder's metadata is published. The document's own flag is a field on
    // the row and needs no publish, which is what `SEARCHABLE_CHANGED`
    // carries.
    const settings = await this.folders.effectiveSettings(
      projectId,
      envId,
      key,
      project.defaultLocale,
      'published',
    )
    if ((row.searchable ?? settings.searchable) === false) {
      await this.dropDocument(projectId, envId, key, locale)
      return 0
    }

    const version = await this.versions
      .findById(row.publishedVersionId)
      .select({ content: 1 })
      .lean<{ content?: unknown } | null>()
      .exec()
    if (version === null) {
      await this.dropDocument(projectId, envId, key, locale)
      return 0
    }

    const extracted = extractEntries(
      row.type,
      version.content,
      this.assetUrls.matcherFor(project.slug),
    )
    const now = new Date()
    const common = {
      projectId: oid(projectId),
      envId: oid(envId),
      key,
      locale,
      // The document's `title`, or its last key segment where it has none, on
      // every entry — so a section hit ranks on the page's title too.
      title: row.title ?? key.slice(key.lastIndexOf('/') + 1),
      language: languageFor(locale),
      tags: row.tags ?? [],
      folders: ancestorFolders(key),
      publishedVersionId: row.publishedVersionId,
      updatedAt: now,
    }

    // One `bulkWrite`: an upsert per entry keyed on the unique index, plus one
    // delete of every section this document no longer has. One round trip, and
    // the delete is what retires a heading somebody removed.
    const operations: AnyBulkWriteOperation<SearchEntry>[] = extracted.map((entry) => ({
      updateOne: {
        filter: {
          projectId: common.projectId,
          envId: common.envId,
          key,
          locale,
          sectionId: entry.sectionId,
        },
        update: { $set: { ...common, ...entry } },
        upsert: true,
      },
    }))
    operations.push({
      deleteMany: {
        filter: {
          projectId: common.projectId,
          envId: common.envId,
          key,
          locale,
          sectionId: { $nin: extracted.map((entry) => entry.sectionId) },
        },
      },
    })
    await this.entries.bulkWrite(operations)
    return extracted.length
  }
}
```

- [ ] **Step 6: Wire the module**

`apps/api/src/search/search-core.module.ts` (new):

```ts
import { Module, type OnApplicationBootstrap } from '@nestjs/common'
import { InjectModel, MongooseModule } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { AssetsModule } from '../assets/assets.module'
import { DocumentsModule } from '../documents/documents.module'
import { ProjectsModule } from '../projects/projects.module'
import { SearchEntry, SearchEntrySchema, type SearchEntryDocument } from './schemas/search-entry.schema'
import { SearchIndexService } from './search-index.service'

/**
 * The index itself: the model, the write and (from Task 4) the read.
 *
 * Split from `SearchModule` for the reason `PreviewCoreModule` is split from
 * `PreviewModule`: `DeliveryModule` may gain the ability to *read* the index
 * without gaining the listener that writes it, the controller that rebuilds it
 * or the `AuthModule` behind that controller. It brings no route with it.
 *
 * `DocumentsModule` supplies `FoldersService` and the two content models,
 * `ProjectsModule` the `Project` model, `AssetsModule` the URL matcher the
 * json walk excludes leaves with. Nothing imports this back.
 */
@Module({
  imports: [
    DocumentsModule,
    ProjectsModule,
    AssetsModule,
    MongooseModule.forFeature([{ name: SearchEntry.name, schema: SearchEntrySchema }]),
  ],
  providers: [SearchIndexService],
  exports: [SearchIndexService, MongooseModule],
})
export class SearchCoreModule implements OnApplicationBootstrap {
  constructor(
    @InjectModel(SearchEntry.name) private readonly entries: Model<SearchEntryDocument>,
  ) {}

  async onApplicationBootstrap() {
    // Waited for rather than left in the background, as `DocumentsModule` does
    // for its own: the unique index is correctness — without it two writers
    // could both upsert the same section — and the text index is the only
    // thing that makes a query answerable at all. For an empty collection this
    // is instant; on a deploy over existing data it is the build's cost, once
    // (§10).
    await this.entries.init()
  }
}
```

`apps/api/src/app.module.ts` — add the import beside the preview pair:

```ts
import { ProjectsModule } from './projects/projects.module'
import { SearchCoreModule } from './search/search-core.module'
import { SyncModule } from './sync/sync.module'
```

and in `imports`, after `PreviewModule`:

```ts
    PreviewCoreModule,
    PreviewModule,
    SearchCoreModule,
    WebhooksCoreModule,
```

- [ ] **Step 7: Run the test and watch it pass**

```bash
npm test -w apps/api -- search-index.spec
```
Expected: PASS, all eleven.

- [ ] **Step 8: Lint, then commit**

```bash
npm run lint
git add apps/api/src/search apps/api/src/projects/search-setting.ts apps/api/src/app.module.ts apps/api/test/search-index.spec.ts
git commit -m "feat: hold a published document's text in search_entries

A collection of its own, because MongoDB allows one text index per collection
and the dashboard's internal search needs the other one. An entry exists
exactly when the document is searchable, so nothing downstream has to filter: a
folder's flag is read from its published _index, exactly as a reader is served,
and the document's own flag is the row's."
```

---

### Task 3: `SearchIndexListener` — keeping the index in step

**Files:**
- Create: `apps/api/src/documents/searchable.events.ts`, `apps/api/src/projects/search.events.ts`, `apps/api/src/search/inputs.ts`, `apps/api/src/search/search-index.listener.ts`, `apps/api/src/search/search.module.ts`, `apps/api/src/delivery/delivery-cache.module.ts`
- Modify: `apps/api/src/search/search-index.service.ts`, `apps/api/src/documents/documents.service.ts`, `apps/api/src/sync/sync.service.ts`, `apps/api/src/projects/projects.service.ts`, `apps/api/src/delivery/delivery.module.ts`, `apps/api/src/app.module.ts`
- Test: `apps/api/test/search-listener.e2e-spec.ts` (new)

**Interfaces:**
- Consumes: `SearchIndexService` (Task 2); `DeliveryCacheService.bumpGeneration(envId)`; `PUBLISH_CHANGED`/`PublishChangedEvent`, `DOCUMENTS_IMPORTED`/`DocumentsImportedEvent`, `ENVIRONMENT_DELETED`/`EnvironmentDeletedEvent`, `PROJECT_LOCALES_CHANGED`/`ProjectLocalesChangedEvent`; `indexFolderOf`, `ABOVE_EVERY_KEY` (`documents/key.util.ts`); `identityOf` (`documents/key.util.ts`).
- Produces:
  - `SEARCHABLE_CHANGED = 'document.searchable.changed'`, `SearchableChangedEvent = { projectId: string; envId: string; key: string; locale: string }` (`documents/searchable.events.ts`)
  - `announceSearchable(events, ctx, key, locale, moved): Promise<void>` (`documents/documents.service.ts`)
  - `WriteOutcome.searchableMoved: boolean` (`documents/documents.service.ts`)
  - `PROJECT_SEARCH_CHANGED = 'project.search.changed'`, `ProjectSearchChangedEvent = { projectId: string; envIds: string[]; enabled: boolean }` (`projects/search.events.ts`)
  - `REINDEX_BATCH = 100` (`search/inputs.ts`)
  - `SearchIndexService.reindexSubtree(projectId, envId, path): Promise<void>`, `reindexEnvironment(projectId, envId): Promise<{ documents: number; entries: number }>`, `dropUnlistedLocales(projectId, envIds): Promise<void>`
  - `DeliveryCacheModule` (`delivery/delivery-cache.module.ts`), exporting `DeliveryCacheService`
  - `SearchModule` (`search/search.module.ts`)

- [ ] **Step 1: Write the failing e2e**

`apps/api/test/search-listener.e2e-spec.ts` (new). It drives the *real* routes — a publish, a save, a delete, an environment deletion — and asserts on the collection, which is the only way to prove the wiring rather than the service.

```ts
import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import request from 'supertest'
import { EnvironmentsService } from '../src/environments/environments.service'
import {
  SearchEntry as SearchEntrySchemaClass,
  type SearchEntryDocument,
} from '../src/search/schemas/search-entry.schema'
import { createProject, docs, registerAndLogin } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

describe('the search index listener', () => {
  let harness: TestApp
  let app: INestApplication
  let entries: Model<SearchEntryDocument>
  let cookie: string[]
  let slug: string
  let projectId: string
  let envId: string
  let content: ReturnType<typeof docs>

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    entries = app.get<Model<SearchEntryDocument>>(getModelToken(SearchEntrySchemaClass.name))
  })

  afterAll(async () => {
    await harness.close()
  })

  beforeEach(async () => {
    const session = await registerAndLogin(app)
    cookie = session.cookie
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE'],
    })
    slug = project.slug
    projectId = project.id
    envId = (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString()
    content = docs(app, cookie, slug, 'prod')
  })

  const count = (filter: Record<string, unknown> = {}) =>
    entries.countDocuments({ projectId, envId, ...filter }).exec()

  const write = (key: string, body: string, locale = 'en-US') =>
    content.put(key, locale, { type: 'md', content: body }).expect(200)

  it('indexes a page when it is published and forgets it when it is unpublished', async () => {
    await write('docs/guides/intro', '# Intro\n\nOpening.\n\n## Getting started\n\nInstall it.')
    expect(await count({ key: 'docs/guides/intro' })).toBe(0)

    await content.publish([{ key: 'docs/guides/intro', locale: 'en-US' }]).expect(200)
    expect(await count({ key: 'docs/guides/intro' })).toBe(2)

    await content.unpublish([{ key: 'docs/guides/intro', locale: 'en-US' }]).expect(200)
    expect(await count({ key: 'docs/guides/intro' })).toBe(0)
  })

  it('forgets a published page when it is deleted', async () => {
    await write('docs/intro', 'Body.')
    await content.publish([{ key: 'docs/intro', locale: 'en-US' }]).expect(200)
    expect(await count({ key: 'docs/intro' })).toBe(1)

    await content.del('docs/intro', 'en-US').expect(204)
    expect(await count({ key: 'docs/intro' })).toBe(0)
  })

  it('re-evaluates a subtree when a folder’s _index is published, and not when it is only saved', async () => {
    await write('docs/internal/runbook', 'Secret runbook.')
    await write('docs/public/guide', 'Public guide.')
    await content
      .publish([
        { key: 'docs/internal/runbook', locale: 'en-US' },
        { key: 'docs/public/guide', locale: 'en-US' },
      ])
      .expect(200)
    expect(await count()).toBe(2)

    // Saved and not published: the published `_index` has not moved, so
    // nothing a reader is served has, and the index does not move either.
    await content
      .put('docs/internal/_index', 'en-US', { type: 'json', content: { searchable: false } })
      .expect(200)
    expect(await count()).toBe(2)

    // Published: now the subtree goes, and only that subtree.
    await content.publish([{ key: 'docs/internal/_index', locale: 'en-US' }]).expect(200)
    expect(await count({ key: 'docs/internal/runbook' })).toBe(0)
    expect(await count({ key: 'docs/public/guide' })).toBe(1)
    // The `_index` itself is never indexed.
    expect(await count({ key: 'docs/internal/_index' })).toBe(0)

    // Unpublishing it puts the subtree back under whatever its ancestors say.
    await content.unpublish([{ key: 'docs/internal/_index', locale: 'en-US' }]).expect(200)
    expect(await count({ key: 'docs/internal/runbook' })).toBe(1)
  })

  it('honours a document’s own searchable the moment it is saved, with no publish', async () => {
    await write('docs/intro', 'Body.')
    await content.publish([{ key: 'docs/intro', locale: 'en-US' }]).expect(200)
    expect(await count({ key: 'docs/intro' })).toBe(1)

    await content
      .put('docs/intro', 'en-US', { type: 'md', content: 'Body.', searchable: false })
      .expect(200)
    expect(await count({ key: 'docs/intro' })).toBe(0)

    // And back to inheriting brings it back.
    await content
      .put('docs/intro', 'en-US', { type: 'md', content: 'Body.', searchable: null })
      .expect(200)
    expect(await count({ key: 'docs/intro' })).toBe(1)
  })

  it('drops an environment’s entries when the environment is deleted', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)
    const staging = await app.get(EnvironmentsService).byKey(projectId, 'staging')
    const stagingDocs = docs(app, cookie, slug, 'staging')
    await stagingDocs.put('docs/intro', 'en-US', { type: 'md', content: 'Body.' }).expect(200)
    await stagingDocs.publish([{ key: 'docs/intro', locale: 'en-US' }]).expect(200)
    expect(await entries.countDocuments({ projectId, envId: staging._id.toString() })).toBe(1)

    await request(app.getHttpServer())
      .delete(`/api/v1/projects/${slug}/environments/staging`)
      .set('Cookie', cookie)
      .expect(200)
    expect(await entries.countDocuments({ projectId, envId: staging._id.toString() })).toBe(0)
  })

  it('drops the entries of a locale the project no longer has', async () => {
    await write('docs/intro', 'Body.', 'en-US')
    await write('docs/intro', 'Körper.', 'de-DE')
    await content
      .publish([
        { key: 'docs/intro', locale: 'en-US' },
        { key: 'docs/intro', locale: 'de-DE' },
      ])
      .expect(200)
    expect(await count({ locale: 'de-DE' })).toBe(1)

    // The locale goes only once nothing is written in it, so the German
    // document is deleted first — which is the API's own rule, not this test's.
    await content.del('docs/intro', 'de-DE').expect(204)
    await request(app.getHttpServer())
      .patch(`/api/v1/projects/${slug}`)
      .set('Cookie', cookie)
      .send({ locales: ['en-US'] })
      .expect(200)
    expect(await count({ locale: 'de-DE' })).toBe(0)
    expect(await count({ locale: 'en-US' })).toBe(1)
  })

  it('drops a project’s entries when search is turned off, and backfills when it is turned on', async () => {
    await write('docs/intro', 'Body.')
    await content.publish([{ key: 'docs/intro', locale: 'en-US' }]).expect(200)
    expect(await count()).toBe(1)

    await request(app.getHttpServer())
      .patch(`/api/v1/projects/${slug}`)
      .set('Cookie', cookie)
      .send({ settings: { search: { enabled: false } } })
      .expect(200)
    // Awaited: the 200 on the PATCH is the owner's evidence that the text is
    // out of the database, which is the whole point of the switch.
    expect(await count()).toBe(0)

    await request(app.getHttpServer())
      .patch(`/api/v1/projects/${slug}`)
      .set('Cookie', cookie)
      .send({ settings: { search: { enabled: true } } })
      .expect(200)
    // Not awaited: the backfill runs behind the response, so this polls.
    await expect(
      (async () => {
        for (let attempt = 0; attempt < 50; attempt++) {
          if ((await count()) === 1) return true
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
        return false
      })(),
    ).resolves.toBe(true)
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npm test -w apps/api -- search-listener
```
Expected: FAIL on the first assertion that expects an entry — nothing subscribes to anything yet.

- [ ] **Step 3: The two new events**

`apps/api/src/documents/searchable.events.ts` (new):

```ts
/**
 * The name of the event a moved `searchable` flag raises.
 *
 * A constant for the reason `PUBLISH_CHANGED` is one: a subscriber that
 * misspells an event name is not an error anywhere — it simply never fires,
 * and the symptom here is a page an editor hid from search that the public can
 * still find.
 */
export const SEARCHABLE_CHANGED = 'document.searchable.changed'

/**
 * A document whose own `searchable` was just saved to a different value.
 *
 * **Not `PUBLISH_CHANGED` reused**, although it would work: that event means
 * "what this environment serves for this key changed", and a search flag
 * changes no delivery answer. Raising it would purge the key's content entries
 * and bump the listing generation on every metadata save that touched a
 * checkbox — a cache invalidation for a change no cached answer reflects. A
 * second event with one subscriber is the cheaper lie to avoid.
 *
 * The *folder's* flag raises nothing of its own: it is read from the published
 * `_index` (spec §5.2), and publishing one already raises `PUBLISH_CHANGED`.
 *
 * Ids as strings, like `PublishChangedEvent`.
 */
export type SearchableChangedEvent = {
  projectId: string
  envId: string
  key: string
  locale: string
}
```

`apps/api/src/projects/search.events.ts` (new):

```ts
/**
 * The name of the event the per-project search switch raises.
 *
 * A constant for the reason `PROJECT_LOCALES_CHANGED` is one: a misspelled
 * subscription never fires, and the symptom is a project whose owner turned
 * search off still answering queries.
 */
export const PROJECT_SEARCH_CHANGED = 'project.search.changed'

/**
 * A project whose `settings.search.enabled` has moved.
 *
 * `envIds` for the reason `ProjectLocalesChangedEvent` carries them: the
 * setting is the project's, and everything indexed and cached is addressed per
 * environment. `enabled` is carried because the two directions are not
 * symmetrical — off is a delete the caller waits for, on is a backfill that
 * runs behind the response (§5.6).
 */
export type ProjectSearchChangedEvent = {
  projectId: string
  envIds: string[]
  enabled: boolean
}
```

- [ ] **Step 4: Raise `SEARCHABLE_CHANGED` from the two write paths**

`apps/api/src/documents/documents.service.ts`. Add the import beside the others:

```ts
import { PUBLISH_CHANGED, type PublishChangedEvent } from './publishing.events'
import { SEARCHABLE_CHANGED, type SearchableChangedEvent } from './searchable.events'
```

In `WriteOutcome`, after `revived`:

```ts
  revived: boolean
  /**
   * Whether this write moved the row's own `searchable`.
   *
   * On the outcome rather than worked out afterwards, because it is knowable
   * only inside the write: the value before is overwritten by `applyMetadata`
   * and the row is never read again. The search index is the only subscriber,
   * and `applyMetadata` setting the same value again must not raise anything.
   */
  searchableMoved: boolean
```

In `writeInSession`, at the `applyMetadata` call (around line 870):

```ts
    // Read before `applyMetadata` overwrites it and compared after: a
    // `searchable` that moved is the one metadata change nothing else on this
    // path announces, and an editor who turns it off on a published page must
    // not leave it in the index for ever.
    const searchableBefore = document.searchable
    applyMetadata(document, input)
    const searchableMoved = document.searchable !== searchableBefore
```

and in the returned object, beside `revived`:

```ts
      created,
      appended,
      revived,
      searchableMoved,
      revivedItem,
```

In `upsert`, after the `announceSettings` line:

```ts
        if (changed) await announceSchema(this.events, ctx, prepared.parsed.key)
        await announceSettings(this.events, ctx, prepared.parsed.key, changed)
        await announceSearchable(
          this.events,
          ctx,
          prepared.parsed.key,
          prepared.locale,
          outcome.searchableMoved,
        )
```

And the helper, beside `announceSettings` at the foot of the file:

```ts
/**
 * Tells the search index that a document's own `searchable` moved.
 *
 * After the transaction and awaited, exactly as a publish announces itself:
 * the 200 is the caller's evidence that the change is in force. Only when the
 * value actually moved — a `PUT` that re-sent the same `searchable` changed
 * nothing for anyone to re-read, and raising it anyway would reindex the
 * document on every save.
 *
 * Shared by the single write and the push, so the two cannot disagree about
 * when a flag has moved.
 */
export async function announceSearchable(
  events: EventEmitter2,
  ctx: ContentContext,
  key: string,
  locale: string,
  moved: boolean,
): Promise<void> {
  if (!moved) return
  const event: SearchableChangedEvent = {
    projectId: ctx.project._id.toString(),
    envId: ctx.environment._id.toString(),
    key,
    locale,
  }
  await events.emitAsync(SEARCHABLE_CHANGED, event)
}
```

`apps/api/src/sync/sync.service.ts` — the push moves `searchable` through the same `applyMetadata`, so it announces it the same way. The import:

```ts
import {
  announceSchema,
  announceSearchable,
  announceSettings,
  ...
} from '../documents/documents.service'
```

`AppliedWrite` gains the flag beside `revived`:

```ts
type AppliedWrite = {
  result: BulkResult
  revived: boolean
  /** Whether this write moved the row's own `searchable` — the search index's business alone. */
  searchableMoved: boolean
  /** What a `content.published` row says about this revive, or `null` (§4.2). */
  revivedItem: ContentItem | null
}
```

`applyWrite`'s returned object gains it:

```ts
        revived: outcome.revived,
        searchableMoved: outcome.searchableMoved,
        revivedItem: outcome.revivedItem,
```

`applyBatch` collects it exactly as it collects `revived`:

```ts
  ): Promise<{
    results: BulkResult[]
    revived: Set<string>
    searchableMoved: Set<string>
    enqueued: number
  }> {
    const session = await this.connection.startSession()
    let results: BulkResult[] = []
    let revived = new Set<string>()
    let searchableMoved = new Set<string>()
    let revivedItems: ContentItem[] = []
```

inside `withTransaction`, beside the other resets:

```ts
        results = []
        revived = new Set()
        searchableMoved = new Set()
        revivedItems = []
```

inside `record`:

```ts
        const record = (write: BatchWrite, applied: AppliedWrite): void => {
          written[write.index] = applied.result
          if (applied.revived) revived.add(identityOf(write.parsed.key, write.locale))
          if (applied.searchableMoved) {
            searchableMoved.add(identityOf(write.parsed.key, write.locale))
          }
          revivedAt[write.index] = applied.revivedItem
        }
```

and the return:

```ts
    return { results, revived, searchableMoved, enqueued }
```

The caller and `announce`:

```ts
        const { results, revived, searchableMoved, enqueued } = await this.applyBatch(
```
```ts
        await this.announce(ctx, results, revived, searchableMoved)
```
```ts
  private async announce(
    ctx: ContentContext,
    results: BulkResult[],
    revived: Set<string>,
    searchableMoved: Set<string>,
  ): Promise<void> {
    for (const result of results) {
      if (result.status === 'created' || result.status === 'updated') {
        await announceSchema(this.events, ctx, result.key)
        await announceSettings(this.events, ctx, result.key, true)
        // The fourth exception, and the only one that is not about what is
        // served: a push may turn `searchable` off on a page that is live, and
        // nothing else here would say so.
        await announceSearchable(
          this.events,
          ctx,
          result.key,
          result.locale,
          searchableMoved.has(identityOf(result.key, result.locale)),
        )
        ...
```

- [ ] **Step 5: Raise `PROJECT_SEARCH_CHANGED` from the project update**

`apps/api/src/projects/projects.service.ts`. The imports:

```ts
import { PROJECT_LOCALES_CHANGED, type ProjectLocalesChangedEvent } from './projects.events'
import { PROJECT_SEARCH_CHANGED, type ProjectSearchChangedEvent } from './search.events'
import { searchEnabled } from './search-setting'
```

In `update`, beside `localesMoved`:

```ts
    const localesMoved =
      defaultLocale !== project.defaultLocale || !sameLocales(locales, project.locales)
    // The *resolved* value, not the key: a `settings` that never carried
    // `search` reads as on, so a save that adds `{ enabled: true }` has moved
    // nothing and must not drop and rebuild the index for nothing.
    const searchWas = searchEnabled(project)
```

and after the save, beside `announceLocales`:

```ts
    const saved = await project.save()

    if (localesMoved) await this.announceLocales(saved)
    if (searchEnabled(saved) !== searchWas) await this.announceSearch(saved)
    return saved
```

and the announcer, beside `announceLocales`:

```ts
  /**
   * Tells the search index that this project's switch moved (§5.6).
   *
   * An event rather than a call into the index, for the reason
   * `announceLocales` raises one: `SearchModule` imports this one, so a call in
   * the other direction would be a cycle. Awaited, so turning search *off*
   * answers 200 only once the text is out of the database — which is the whole
   * point of the switch. Turning it on is a backfill the listener deliberately
   * does not await (§5.1).
   */
  private async announceSearch(project: ProjectDocument): Promise<void> {
    const environments = await this.environments.list(project._id.toString())
    const event: ProjectSearchChangedEvent = {
      projectId: project._id.toString(),
      envIds: environments.map((environment) => environment._id.toString()),
      enabled: searchEnabled(project),
    }
    await this.events.emitAsync(PROJECT_SEARCH_CHANGED, event)
  }
```

- [ ] **Step 6: The passes — a subtree, an environment, a locale sweep**

`apps/api/src/search/inputs.ts` (new):

```ts
/**
 * How many document rows one step of a pass reads.
 *
 * A pass is a walk plus one bulk write per document; the batch is what keeps
 * the walk's cursor from holding an environment's worth of rows in memory. One
 * hundred is `DocumentsQueryService`'s own page size, and the rebuild route's
 * rate limit is what bounds the cost of the whole thing (§5.5).
 */
export const REINDEX_BATCH = 100
```

`apps/api/src/search/search-index.service.ts` — the imports gain:

```ts
import { ABOVE_EVERY_KEY, INDEX_KEY, ancestorFolders, isValidKey } from '../documents/key.util'
import { REINDEX_BATCH } from './inputs'
```

and three methods, after `countEntries`:

```ts
  /**
   * Re-evaluates `searchable` for every published document under `path`
   * (spec §5.3).
   *
   * Run when a folder's `_index` is published, unpublished or deleted — all
   * three raise `PUBLISH_CHANGED`, and a *save* raises `FOLDER_SETTINGS_CHANGED`
   * and moves no published version, so it correctly moves nothing. The event
   * says nothing about what changed, so the whole subtree is re-evaluated:
   * entries appear for documents that just became searchable and vanish for the
   * ones that stopped being.
   *
   * `path` is slash-terminated, `''` for the project root — where the pass is
   * the whole environment. It is awaited anyway, unlike the import's rebuild
   * and the toggle-on backfill: publishing a root `_index` with
   * `searchable: false` is somebody deciding their content must stop being
   * findable, and the 200 on that publish should mean it has.
   */
  async reindexSubtree(projectId: string, envId: string, path: string): Promise<void> {
    const project = await this.projectFacts(projectId)
    if (project === null || !searchEnabled(project)) return
    await this.walk(project, envId, path, async (row) => {
      await this.writeDocument(project, envId, row.key, row.locale)
    })
  }

  /**
   * Rebuilds an environment's whole index and answers what it did (§5.5).
   *
   * Idempotent: running it twice writes the same rows and answers the same
   * counts. What makes it so is the sweep at the end — every entry whose
   * `updatedAt` is older than the moment the pass started is one this pass did
   * not write, so an entry for a document that was unpublished while the index
   * was not listening, or for a `(key, locale)` the walk never sees, is gone.
   * The pairs are not collected and compared, because that is a set
   * proportional to the environment held in memory to answer a question one
   * timestamp already answers.
   */
  async reindexEnvironment(
    projectId: string,
    envId: string,
  ): Promise<{ documents: number; entries: number }> {
    const project = await this.projectFacts(projectId)
    if (project === null || !searchEnabled(project)) return { documents: 0, entries: 0 }

    // Before the first write, so an entry written by this pass can never be
    // older than it. A clock that went backwards would make the sweep delete
    // rows it had just written; `updatedAt` is set from the same process, so
    // the comparison is with itself.
    const startedAt = new Date()
    let documents = 0
    await this.walk(project, envId, '', async (row) => {
      documents += 1
      await this.writeDocument(project, envId, row.key, row.locale)
    })
    await this.entries.deleteMany({
      projectId: oid(projectId),
      envId: oid(envId),
      updatedAt: { $lt: startedAt },
    })
    return { documents, entries: await this.countEntries(projectId, envId) }
  }

  /**
   * Drops every entry written in a locale the project no longer has.
   *
   * The event carries the environments and not the locales, deliberately — the
   * only correct reaction to it is to read the project again — so the list is
   * read here.
   */
  async dropUnlistedLocales(projectId: string, envIds: string[]): Promise<void> {
    const project = await this.projectFacts(projectId)
    if (project === null) return
    for (const envId of envIds) {
      await this.entries.deleteMany({
        projectId: oid(projectId),
        envId: oid(envId),
        locale: { $nin: project.locales },
      })
    }
  }

  /**
   * Every published, live document row under `path`, in batches, oldest id
   * first.
   *
   * Keyset paging on `_id` rather than `skip`: a `skip` of n is a scan of n,
   * so a rebuild of ten thousand documents would be a hundred scans of an
   * ever-growing prefix. The range on `key` is the same slash-terminated
   * prefix scan a listing uses, closed with `ABOVE_EVERY_KEY` — which is a fact
   * about the key grammar, not a regular expression built from a caller's
   * string.
   */
  private async walk(
    project: ProjectFacts,
    envId: string,
    path: string,
    visit: (row: { key: string; locale: string }) => Promise<void>,
  ): Promise<void> {
    const filter: Record<string, unknown> = {
      projectId: project._id,
      envId: oid(envId),
      publishedVersionId: { $ne: null },
      deletedAt: null,
      ...(path ? { key: { $gte: path, $lt: path + ABOVE_EVERY_KEY } } : {}),
    }
    let after: Types.ObjectId | null = null
    for (;;) {
      const batch: { _id: Types.ObjectId; key: string; locale: string }[] = await this.documents
        .find(after === null ? filter : { ...filter, _id: { $gt: after } })
        .select({ key: 1, locale: 1 })
        .sort({ _id: 1 })
        .limit(REINDEX_BATCH)
        .lean<{ _id: Types.ObjectId; key: string; locale: string }[]>()
        .exec()
      if (batch.length === 0) return
      for (const row of batch) {
        // An `_index` or a schema key is skipped here rather than inside
        // `writeDocument`, so a folder's own settings document never counts
        // against a rebuild's `documents` total.
        if (isIndexable(row.key)) await visit(row)
      }
      after = batch[batch.length - 1]._id
    }
  }
```

- [ ] **Step 7: Split the delivery cache into a module of its own**

`apps/api/src/delivery/delivery-cache.module.ts` (new):

```ts
import { Module } from '@nestjs/common'
import { ProjectsModule } from '../projects/projects.module'
import { DeliveryCacheService } from './delivery-cache.service'

/**
 * The delivery cache alone, so two listeners can retire the same answers.
 *
 * `SearchIndexListener` bumps the environment's generation after its own write
 * (§6.6) — which is what makes the order it and `DeliveryInvalidationListener`
 * run in irrelevant — and it cannot reach `DeliveryCacheService` through
 * `DeliveryModule` without importing a module full of public controllers. The
 * split is `PreviewCoreModule`'s, for the same reason: a module that is only a
 * capability should not drag a surface along with it.
 *
 * `ProjectsModule` supplies the `Project` and `Document` models the service
 * reads; Redis is global.
 */
@Module({
  imports: [ProjectsModule],
  providers: [DeliveryCacheService],
  exports: [DeliveryCacheService],
})
export class DeliveryCacheModule {}
```

`apps/api/src/delivery/delivery.module.ts` — the service moves from `providers` to an import:

```ts
import { DeliveryCacheModule } from './delivery-cache.module'
```
```ts
  imports: [
    DocumentsModule,
    ProjectsModule,
    KeysModule,
    AssetsModule,
    SchemasModule,
    PreviewCoreModule,
    DeliveryCacheModule,
  ],
```
```ts
  providers: [
    DeliveryQueryService,
    DeliveryInvalidationListener,
    DeliveryKeyGuard,
    DeliveryPreAuthGuard,
    DeliveryRateLimitGuard,
  ],
```

- [ ] **Step 8: Write the listener**

`apps/api/src/search/search-index.listener.ts` (new):

```ts
import { Injectable, Logger } from '@nestjs/common'
import { OnEvent } from '@nestjs/event-emitter'
import { DeliveryCacheService } from '../delivery/delivery-cache.service'
import { indexFolderOf } from '../documents/key.util'
import { PUBLISH_CHANGED, type PublishChangedEvent } from '../documents/publishing.events'
import { SEARCHABLE_CHANGED, type SearchableChangedEvent } from '../documents/searchable.events'
import {
  ENVIRONMENT_DELETED,
  type EnvironmentDeletedEvent,
} from '../environments/environments.events'
import { DOCUMENTS_IMPORTED, type DocumentsImportedEvent } from '../import/import.events'
import {
  PROJECT_LOCALES_CHANGED,
  type ProjectLocalesChangedEvent,
} from '../projects/projects.events'
import { PROJECT_SEARCH_CHANGED, type ProjectSearchChangedEvent } from '../projects/search.events'
import { SearchIndexService } from './search-index.service'

/**
 * What keeps the search index in step with what is published.
 *
 * A **second** listener beside `DeliveryInvalidationListener` rather than an
 * edit to the publish path — the property that listener's docblock exists to
 * protect, and the "search index" it names as the second consumer of
 * `PUBLISH_CHANGED`. Every handler is wrapped: the change is already
 * committed, and throwing here would reject a promise nobody is waiting on,
 * which in Node takes the process down.
 *
 * `emitAsync` awaits every listener, so by default the caller's 200 is
 * evidence that the index has moved — which is what a publish, an unpublish, a
 * `searchable` change and a folder pass all want, and each of those is bounded
 * by one document or by the content under one folder. Two handlers are not
 * bounded that way: the import's rebuild and the toggle-on backfill, each
 * proportional to a whole environment. Both **delete first, awaited**, and then
 * run the rebuild without awaiting it. So the caller's response is evidence
 * that nothing stale is being served, and not yet that everything findable is.
 *
 * Every handler that changed anything ends by **bumping the environment's
 * generation itself** (§6.6). `DeliveryInvalidationListener` bumps it on the
 * same `PUBLISH_CHANGED`, in whichever order the emitter runs the two: if that
 * bump landed first, a search arriving in between would be computed from the
 * old index and stored under the *new* generation, where nothing would retire
 * it for an hour. The second bump costs one `INCR` and makes the ordering
 * irrelevant.
 *
 * `FOLDER_SETTINGS_CHANGED` is deliberately **not** subscribed to: it is raised
 * on a *save* of an `_index`, and a save moves that document's current version,
 * which this slice does not read.
 *
 * There is **no project-deletion event**, because there is no route that
 * deletes a project. When one is added it has to take `search_entries` with
 * it.
 */
@Injectable()
export class SearchIndexListener {
  private readonly logger = new Logger(SearchIndexListener.name)

  constructor(
    private readonly index: SearchIndexService,
    private readonly cache: DeliveryCacheService,
  ) {}

  @OnEvent(PUBLISH_CHANGED)
  async onPublishChanged(event: PublishChangedEvent): Promise<void> {
    try {
      const folder = indexFolderOf(event.key)
      if (folder === null) {
        await this.index.indexDocument(event.projectId, event.envId, event.key, event.locale)
      } else {
        // A folder's `_index` has no entries of its own and never will; what
        // its publish changes is the `searchable` every document under it
        // inherits.
        await this.index.reindexSubtree(event.projectId, event.envId, folder)
      }
      await this.cache.bumpGeneration(event.envId)
    } catch (err) {
      this.report(`${event.key} in environment ${event.envId}`, err)
    }
  }

  @OnEvent(SEARCHABLE_CHANGED)
  async onSearchableChanged(event: SearchableChangedEvent): Promise<void> {
    try {
      await this.index.indexDocument(event.projectId, event.envId, event.key, event.locale)
      await this.cache.bumpGeneration(event.envId)
    } catch (err) {
      this.report(`searchable for ${event.key} in environment ${event.envId}`, err)
    }
  }

  @OnEvent(DOCUMENTS_IMPORTED)
  async onDocumentsImported(event: DocumentsImportedEvent): Promise<void> {
    try {
      // Delete awaited, rebuild not: a restore writes a whole environment at
      // once, and making it wait out a full reindex is the alternative.
      await this.index.dropEnvironment(event.projectId, event.envId)
      await this.cache.bumpGeneration(event.envId)
      void this.rebuild(event.projectId, event.envId)
    } catch (err) {
      this.report(`environment ${event.env} (${event.envId}) after an import`, err)
    }
  }

  @OnEvent(ENVIRONMENT_DELETED)
  async onEnvironmentDeleted(event: EnvironmentDeletedEvent): Promise<void> {
    try {
      await this.index.dropEnvironment(event.projectId, event.envId)
      await this.cache.bumpGeneration(event.envId)
    } catch (err) {
      this.report(`environment ${event.key} (${event.envId})`, err)
    }
  }

  @OnEvent(PROJECT_LOCALES_CHANGED)
  async onProjectLocalesChanged(event: ProjectLocalesChangedEvent): Promise<void> {
    try {
      await this.index.dropUnlistedLocales(event.projectId, event.envIds)
      for (const envId of event.envIds) await this.cache.bumpGeneration(envId)
    } catch (err) {
      this.report(`project ${event.projectId}`, err)
    }
  }

  @OnEvent(PROJECT_SEARCH_CHANGED)
  async onProjectSearchChanged(event: ProjectSearchChangedEvent): Promise<void> {
    try {
      if (!event.enabled) {
        // Dropped rather than left dormant, and awaited: the 200 on the PATCH
        // is the owner's evidence that the text is out of the database.
        await this.index.dropProject(event.projectId)
        for (const envId of event.envIds) await this.cache.bumpGeneration(envId)
        return
      }
      for (const envId of event.envIds) {
        await this.cache.bumpGeneration(envId)
        void this.rebuild(event.projectId, envId)
      }
    } catch (err) {
      this.report(`search for project ${event.projectId}`, err)
    }
  }

  /**
   * A whole environment, rebuilt behind the response that asked for it.
   *
   * Not awaited by its caller and therefore catching its own failure: an
   * unhandled rejection here would take the process down for a backfill
   * nobody is waiting on. The generation is bumped again at the end, so a
   * search cached from the half-built index is retired when the build
   * finishes.
   */
  private async rebuild(projectId: string, envId: string): Promise<void> {
    try {
      await this.index.reindexEnvironment(projectId, envId)
      await this.cache.bumpGeneration(envId)
    } catch (err) {
      this.report(`the rebuild of environment ${envId}`, err)
    }
  }

  /**
   * Why a search is behind, as one line.
   *
   * Swallowed, deliberately, exactly as the delivery cache's listener swallows
   * its own — but with one difference worth stating: this index has **no TTL
   * and does not heal itself**. A missed event leaves a page out of the index,
   * or leaves a withdrawn page in it, until somebody rebuilds. That is why the
   * key and the environment are in the line, and why the rebuild route exists.
   */
  private report(what: string, err: unknown): void {
    const reason = err instanceof Error ? err.message : String(err)
    this.logger.error(`Could not update the search index for ${what}: ${reason}`)
  }
}
```

- [ ] **Step 9: Wire `SearchModule`**

`apps/api/src/search/search.module.ts` (new):

```ts
import { Module } from '@nestjs/common'
import { DeliveryCacheModule } from '../delivery/delivery-cache.module'
import { SearchCoreModule } from './search-core.module'
import { SearchIndexListener } from './search-index.listener'

/**
 * Everything that *maintains* the index, and (from Task 5) the route that
 * rebuilds it.
 *
 * `SearchCoreModule` is the model and the services; this is the wiring into
 * the rest of the process. `DeliveryCacheModule` is here for the generation
 * bump alone — the index and the cache are retired together or the cache
 * serves answers computed from an index that has since moved.
 */
@Module({
  imports: [SearchCoreModule, DeliveryCacheModule],
  providers: [SearchIndexListener],
})
export class SearchModule {}
```

`apps/api/src/app.module.ts`:

```ts
import { SearchCoreModule } from './search/search-core.module'
import { SearchModule } from './search/search.module'
```
```ts
    PreviewCoreModule,
    PreviewModule,
    SearchCoreModule,
    SearchModule,
    WebhooksCoreModule,
```

- [ ] **Step 10: Run the listener e2e and watch it pass**

```bash
npm test -w apps/api -- search-listener
```
Expected: PASS, all seven.

- [ ] **Step 11: Run the suites that the two service edits touch**

```bash
npm test -w apps/api -- documents.e2e-spec sync.e2e-spec projects.e2e-spec search-index.spec
```
Expected: PASS. `WriteOutcome` gained a field, so a test constructing one by hand would fail to typecheck — fix it by adding `searchableMoved: false` rather than by loosening the type.

- [ ] **Step 12: Lint, then commit**

```bash
npm run lint
git add apps/api/src/search apps/api/src/documents apps/api/src/projects apps/api/src/sync apps/api/src/delivery apps/api/src/app.module.ts apps/api/test/search-listener.e2e-spec.ts
git commit -m "feat: keep the search index in step with what is published

A second listener beside the delivery cache's, which is the consumer that
listener's docblock reserved. A publish moves one document; a publish of an
_index moves the subtree under it, because that is when a folder's searchable
becomes something a reader is served by; a saved searchable moves one row
through a new event, because reusing PUBLISH_CHANGED would invalidate caches
for a change no delivery answer reflects."
```

---

### Task 4: The delivery route — `GET /d/v1/:project/:env/search`

**Files:**
- Create: `apps/api/src/search/snippet.ts`, `apps/api/src/search/merge.ts`, `apps/api/src/search/search-query.service.ts`, `apps/api/test/search-snippet.spec.ts`, `apps/api/test/search-merge.spec.ts`, `apps/api/test/search.e2e-spec.ts`
- Modify: `apps/api/src/search/inputs.ts`, `apps/api/src/search/search-core.module.ts`, `apps/api/src/delivery/inputs.ts`, `apps/api/src/delivery/views.ts`, `apps/api/src/delivery/views.schema.ts`, `apps/api/src/delivery/delivery-cache.service.ts`, `apps/api/src/delivery/delivery.controller.ts`, `apps/api/src/delivery/delivery.module.ts`, `apps/api/src/openapi/components.ts`, `apps/api/test/helpers/factory.ts`, `apps/api/test/openapi.spec.ts`, `apps/api/test/views.e2e-spec.ts`, `openapi.json`
- Test: `apps/api/test/search-snippet.spec.ts`, `apps/api/test/search-merge.spec.ts`, `apps/api/test/search.e2e-spec.ts`, `apps/api/test/openapi.spec.ts`, `apps/api/test/views.e2e-spec.ts`

**Interfaces:**
- Consumes: `SearchEntry` model, `languageFor` (Tasks 1–2); `searchEnabled` (Task 2); `parsePrefix`, `parseTags`, `resolveLocale`, `NOT_FOUND`, `FieldValidationException`, `zodToFields` (`delivery/inputs.ts`); `DeliveryCacheService.remember`, `.generation` ; `withCacheHeaders(req, res, hash, 'live')`; `contentHash` (`documents/content-hash.ts`); `deliveryOf` (`delivery/guards/delivery-key.guard.ts`).
- Produces:
  - `terms(q: string): string[]`, `snippet(text: string, terms: string[]): string`, `MAX_SNIPPET_TERMS = 10`, `SNIPPET_WIDTH = 180` (`search/snippet.ts`)
  - `MergeCandidate`, `mergeHits<T extends MergeCandidate>(requested: T[], fallback: T[], translated: ReadonlySet<string>): T[]` (`search/merge.ts`)
  - `SEARCH_WINDOW = 200` (`search/inputs.ts`)
  - `SearchQueryService.search(ctx: SearchContext, input: SearchQuery): Promise<SearchResultView>` (`search/search-query.service.ts`), `SearchContext = { projectId: string; envId: string; defaultLocale: string }`
  - `SearchQuery = { q: string; locale: string; prefix: string; tags: string[]; limit: number; offset: number }`, `parseSearchQuery(project, raw)`, `searchQuerySchema`, `COULD_NOT_SEARCH`, `SEARCH_ONLY_PUBLISHED`, `MAX_SEARCH_LIMIT = 50`, `MAX_SEARCH_REACH = 200` (`delivery/inputs.ts`)
  - `SearchHitView`, `SearchResultView` (`delivery/views.ts`), `searchHitSchema`, `searchResultSchema` (`delivery/views.schema.ts`), registered as `SearchHit` and `SearchResult`
  - `DeliveryCacheService.searchKey(...)`, `normaliseQuery(q)` (`delivery/delivery-cache.service.ts`)
  - Operation `delivery.search` at `GET /d/v1/{project}/{env}/search`

- [ ] **Step 1: The failing snippet and merge tests**

`apps/api/test/search-snippet.spec.ts` (new):

```ts
import { SNIPPET_WIDTH, snippet, terms } from '../src/search/snippet'

describe('terms', () => {
  it('lower-cases, splits on anything that is not a letter or digit and drops one-character tokens', () => {
    expect(terms('Promoting AN environment, v2')).toEqual([
      'promoting',
      'an',
      'environment',
      'v2',
    ])
  })

  it('keeps the words of a quoted phrase and drops a negated term', () => {
    // Mongo's own grammar: a phrase's words *are* matched and must be
    // highlighted; a negated term is matched against and must not be.
    expect(terms('"revalidate webhook" -draft')).toEqual(['revalidate', 'webhook'])
  })

  it('keeps at most ten', () => {
    const many = Array.from({ length: 20 }, (_, i) => `term${i}`).join(' ')
    expect(terms(many)).toHaveLength(10)
  })

  it('answers nothing for a query with no words in it', () => {
    expect(terms('  -  ')).toEqual([])
  })
})

describe('snippet', () => {
  const lorem = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ')

  it('centres the window a third of the way in, with ellipses on both sides', () => {
    const out = snippet(lorem, ['word100'])
    expect(out.startsWith('…')).toBe(true)
    expect(out.endsWith('…')).toBe(true)
    expect(out).toContain('word100')
    expect(out.length).toBeLessThanOrEqual(SNIPPET_WIDTH + 2)
  })

  it('opens at the beginning, with no leading ellipsis, for a term near the start', () => {
    const out = snippet(lorem, ['word0'])
    expect(out.startsWith('…')).toBe(false)
    expect(out.startsWith('word0')).toBe(true)
  })

  it('shows the opening of the section when nothing matches', () => {
    // A hit that matched on `title` alone, or on a stem whose surface form
    // differs, has nothing to centre on — and the opening is the most useful
    // thing to show.
    const out = snippet(lorem, ['nothinghere'])
    expect(out.startsWith('word0')).toBe(true)
  })

  it('is case-insensitive about where to centre', () => {
    expect(snippet('Alpha Beta Gamma', ['beta'])).toBe('Alpha Beta Gamma')
  })

  it('leaves a short text whole, with no ellipses at all', () => {
    expect(snippet('A short section.', ['short'])).toBe('A short section.')
  })

  it('answers an empty string for an empty text', () => {
    expect(snippet('', ['anything'])).toBe('')
  })
})
```

`apps/api/test/search-merge.spec.ts` (new):

```ts
import { mergeHits, type MergeCandidate } from '../src/search/merge'

const hit = (over: Partial<MergeCandidate> & { key: string }): MergeCandidate => ({
  sectionId: '',
  score: 1,
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  fallback: false,
  ...over,
})

describe('mergeHits', () => {
  it('drops a fallback hit whose key has any entry in the requested locale', () => {
    const merged = mergeHits(
      [hit({ key: 'a' })],
      [hit({ key: 'b', fallback: true }), hit({ key: 'c', fallback: true })],
      new Set(['c']),
    )
    // `c` exists in the requested locale — whether or not it *matched* — so
    // answering its default-locale text would promise a snippet the reader
    // will not be served.
    expect(merged.map((entry) => entry.key)).toEqual(['a', 'b'])
  })

  it('sorts by score descending', () => {
    const merged = mergeHits(
      [hit({ key: 'low', score: 0.5 }), hit({ key: 'high', score: 9 })],
      [],
      new Set(),
    )
    expect(merged.map((entry) => entry.key)).toEqual(['high', 'low'])
  })

  it('puts the requested locale first under an equal score', () => {
    const merged = mergeHits(
      [hit({ key: 'zeta', score: 2 })],
      [hit({ key: 'alpha', score: 2, fallback: true })],
      new Set(),
    )
    expect(merged.map((entry) => entry.key)).toEqual(['zeta', 'alpha'])
  })

  it('breaks a remaining tie by updatedAt descending, then key, then sectionId', () => {
    const older = new Date('2025-01-01T00:00:00Z')
    const newer = new Date('2026-06-01T00:00:00Z')
    const merged = mergeHits(
      [
        hit({ key: 'b', sectionId: 'two', updatedAt: newer }),
        hit({ key: 'b', sectionId: 'one', updatedAt: newer }),
        hit({ key: 'a', sectionId: '', updatedAt: older }),
      ],
      [],
      new Set(),
    )
    expect(merged.map((entry) => `${entry.key}#${entry.sectionId}`)).toEqual([
      'b#one',
      'b#two',
      'a#',
    ])
  })

  it('answers the requested locale alone when there is no fallback list', () => {
    expect(mergeHits([hit({ key: 'a' })], [], new Set())).toHaveLength(1)
  })
})
```

- [ ] **Step 2: Run them and watch them fail**

```bash
npm test -w apps/api -- search-snippet search-merge
```
Expected: FAIL — `Cannot find module '../src/search/snippet'`.

- [ ] **Step 3: Write the snippet and the merge**

`apps/api/src/search/snippet.ts` (new):

```ts
/** How many of a query's words a snippet will try to centre on. */
export const MAX_SNIPPET_TERMS = 10

/** How many characters one snippet carries, ellipses not counted. */
export const SNIPPET_WIDTH = 180

/**
 * The words of a query, as a snippet should understand them (spec §6.7).
 *
 * `"` and a leading `-` are stripped first, because both are Mongo's own
 * grammar rather than the reader's: a **negated** term is matched *against*
 * and must not be centred on, and a **quoted phrase**'s words are matched and
 * must be. Tokens shorter than two characters are dropped — a one-letter term
 * occurs everywhere and would centre every snippet on the first `a`.
 *
 * Split on anything that is not a Unicode letter or digit, so a German query
 * keeps its umlauts and a Japanese one is not cut into single characters by an
 * ASCII word boundary.
 */
export function terms(q: string): string[] {
  const found: string[] = []
  for (const raw of q.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    const token = raw.replace(/"/g, '').replace(/^-+/, '')
    if (token.length < 2) continue
    found.push(token)
    if (found.length === MAX_SNIPPET_TERMS) break
  }
  return found
}

/**
 * A window of `text` around the earliest of `terms`, in plain text.
 *
 * Deliberately the documentation site's own `snippetFor` with the marking
 * taken out, so the site's results look the same after the switch. The answer
 * carries **no `<mark>` and no HTML**: the site marks the terms itself, which
 * is the only way the marking can match the site's own tokenisation, and it is
 * what keeps this from being something every consumer must sanitise.
 *
 * No match starts at 0 — a hit that matched on `title` alone, or on a stem
 * whose surface form differs from the typed word, has nothing to centre on and
 * the opening of the section is the most useful thing to show. That is a known
 * limit rather than a bug: `publishing` matches an entry containing `publish`.
 */
export function snippet(text: string, words: string[]): string {
  if (text === '') return ''
  const haystack = text.toLowerCase()
  let at = -1
  for (const word of words) {
    const found = haystack.indexOf(word)
    if (found !== -1 && (at === -1 || found < at)) at = found
  }
  // A third of the window before the match, so the reader sees what leads up
  // to it as well as what follows.
  const start = at === -1 ? 0 : Math.max(0, at - Math.floor(SNIPPET_WIDTH / 3))
  const end = start + SNIPPET_WIDTH
  const window = text.slice(start, end)
  return `${start > 0 ? '…' : ''}${window}${end < text.length ? '…' : ''}`
}
```

`apps/api/src/search/merge.ts` (new):

```ts
/** What the merge needs of a hit, and nothing more. */
export type MergeCandidate = {
  key: string
  sectionId: string
  score: number
  updatedAt: Date
  /** Whether this hit came from the project's default locale instead of the one asked for. */
  fallback: boolean
}

/**
 * The two locales' hits as one ordered list (spec §6.4).
 *
 * `translated` is the set of keys that have **any** entry in the requested
 * locale, and a fallback hit whose key is in it is dropped. That is the
 * load-bearing step, and it is about *existence* rather than about matching: a
 * key whose German page exists but does not match the query must not be
 * answered with its English text, because a reader clicking that hit is served
 * the German page, which does not contain what the snippet promised.
 *
 * The two lists' scores are **not strictly comparable** — different stemmers
 * over different text, and `textScore` has no absolute meaning anyway — and
 * they are sorted together regardless, because the alternative (two blocks,
 * translations first) would bury a perfect match under a weak one for the only
 * readers this feature exists for. What the order *does* guarantee is that a
 * requested-locale hit sorts before a fallback hit of **equal** score: the
 * language the reader asked for is the tiebreak before `updatedAt`.
 *
 * Pure, and takes the sets rather than a database: a merge is where a
 * ranking's rules live, and rules are worth testing without a collection.
 */
export function mergeHits<T extends MergeCandidate>(
  requested: readonly T[],
  fallback: readonly T[],
  translated: ReadonlySet<string>,
): T[] {
  const kept = fallback.filter((hit) => !translated.has(hit.key))
  return [...requested, ...kept].sort(
    (a, b) =>
      b.score - a.score ||
      Number(a.fallback) - Number(b.fallback) ||
      b.updatedAt.getTime() - a.updatedAt.getTime() ||
      // The last two so a page of results is stable across two identical
      // requests, which is what makes an ETag and a cache entry mean anything.
      a.key.localeCompare(b.key) ||
      a.sectionId.localeCompare(b.sectionId),
  )
}
```

- [ ] **Step 4: Run them and watch them pass**

```bash
npm test -w apps/api -- search-snippet search-merge
```
Expected: PASS.

- [ ] **Step 5: The query parameters, the views and the cache key**

`apps/api/src/search/inputs.ts` — add beside `REINDEX_BATCH`:

```ts
/**
 * How many entries one query reads, per locale.
 *
 * There is no deep paging: a caller cannot reach the 201st hit, and `total` is
 * exact for everything a caller *can* reach. The alternative is an exact count
 * over the whole match set plus a sort of it, and the sort is the problem — a
 * sort on `{ $meta: 'textScore' }` cannot be served by the index, so Mongo
 * sorts the matches in memory. A window is what keeps a one-word query against
 * a large environment from being an in-memory sort of the environment.
 */
export const SEARCH_WINDOW = 200
```

`apps/api/src/delivery/inputs.ts` — the new sentences and the parser. Add after `COULD_NOT_LIST`:

```ts
export const COULD_NOT_SEARCH = 'Could not search the content.'

/** What a search asking for a draft or an instant is told (§6.5). */
export const SEARCH_ONLY_PUBLISHED = 'Search covers published content only.'

/** The most results one request may ask for. */
export const MAX_SEARCH_LIMIT = 50

/** How far into the ranking a caller may reach at all (§6.2). */
export const MAX_SEARCH_REACH = 200

/** How many characters a query may be, after trimming. */
const MAX_QUERY_LENGTH = 200
```

the query type, beside `ListQuery`:

```ts
/** What the search endpoint accepts, once every parameter is settled. */
export type SearchQuery = {
  /** Trimmed, 1 to 200 characters, and passed to Mongo as a **value** (§11). */
  q: string
  locale: string
  /** Slash-terminated, or `''` for the whole environment. */
  prefix: string
  /** Lowercased, deduplicated and sorted, so two spellings share a cache entry. */
  tags: string[]
  limit: number
  offset: number
}
```

the schema, after `listQuerySchema`:

```ts
export const searchQuerySchema = z.object({
  q: z
    .string()
    .optional()
    .meta({
      description:
        'What to search for. Mongo’s own grammar works inside it — `"a phrase"` and ' +
        '`-excluded` — and it is never read as a regular expression. 1 to 200 characters.',
    }),
  locale: z
    .string()
    .optional()
    .meta({ description: 'The locale to search in. Defaults to the project’s default.' }),
  prefix: z
    .string()
    .optional()
    .meta({ description: 'A slash-terminated folder path: only documents under it.' }),
  tags: z
    .string()
    .optional()
    .meta({ description: 'Comma-separated. A document must carry every one of them.' }),
  preview: z
    .string()
    .optional()
    .meta({ description: 'Refused: search covers published content only.' }),
  at: z.string().optional().meta({ description: 'Refused: the index stores one state, the present.' }),
  limit: z
    .string()
    .optional()
    .transform((value) => (value === undefined || value === '' ? 10 : Number(value)))
    .refine(
      (value) => Number.isInteger(value) && value >= 1 && value <= MAX_SEARCH_LIMIT,
      `Ask for between 1 and ${MAX_SEARCH_LIMIT} results.`,
    )
    .meta({ description: `How many results to answer: 1 to ${MAX_SEARCH_LIMIT}, 10 by default.` }),
  offset: z
    .string()
    .optional()
    .transform((value) => (value === undefined || value === '' ? 0 : Number(value)))
    .refine(
      (value) => Number.isInteger(value) && value >= 0,
      `Search reaches the first ${MAX_SEARCH_REACH} results.`,
    )
    .meta({
      description: `Where to start, 0-based. \`offset + limit\` may not exceed ${MAX_SEARCH_REACH}.`,
    }),
})
```

and the parser, after `parseListQuery`:

```ts
/** `?q=&locale=&prefix=&tags=&limit=&offset=`, checked against the project. */
export function parseSearchQuery(project: ProjectDocument, raw: unknown): SearchQuery {
  const parsed = searchQuerySchema.safeParse(raw)
  if (!parsed.success) {
    throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_SEARCH)
  }
  // Before anything else the query says: a token that opens one document's
  // draft is not a licence to search every draft in the environment, and
  // "what was live at an instant" is a question an index that stores only the
  // present cannot answer without lying. An *empty* parameter is read as
  // absent, exactly as `parseToken` and `parseAt` read it on the other two
  // routes: a client assembling a query string from optional values writes the
  // parameter for a value it does not have.
  for (const name of ['preview', 'at'] as const) {
    if (parseToken(parsed.data[name]) !== null) {
      throw new FieldValidationException({ [name]: SEARCH_ONLY_PUBLISHED }, COULD_NOT_SEARCH)
    }
  }

  const q = (parsed.data.q ?? '').trim()
  if (q === '') {
    throw new FieldValidationException({ q: 'Enter something to search for.' }, COULD_NOT_SEARCH)
  }
  if (q.length > MAX_QUERY_LENGTH) {
    throw new FieldValidationException(
      { q: `Use at most ${MAX_QUERY_LENGTH} characters.` },
      COULD_NOT_SEARCH,
    )
  }
  // Two fields related to each other, which zod cannot express on either one:
  // keyed on `offset`, because `limit` is the parameter a caller meant and
  // `offset` is the one they have to move.
  if (parsed.data.offset + parsed.data.limit > MAX_SEARCH_REACH) {
    throw new FieldValidationException(
      { offset: `Search reaches the first ${MAX_SEARCH_REACH} results.` },
      COULD_NOT_SEARCH,
    )
  }

  return {
    q,
    locale: resolveLocale(project, parsed.data.locale, COULD_NOT_SEARCH),
    // The same grammar `list` uses, shared rather than restated: `_index` and
    // `_schemas/…` have no entries at all, so `?prefix=_schemas/` is a
    // well-formed question with an empty answer, exactly as it is there.
    prefix: parsePrefix(parsed.data.prefix),
    tags: parseTags(parsed.data.tags, COULD_NOT_SEARCH),
    limit: parsed.data.limit,
    offset: parsed.data.offset,
  }
}
```

`apps/api/src/delivery/views.ts` — append:

```ts
/** One hit: a place in a published page that answers the question (spec §6.6). */
export type SearchHitView = {
  key: string
  title: string
  /** `null` on a document-level hit — and `anchor` is null with it, always. */
  heading: string | null
  /** The fragment to scroll to: the heading's slug, or `null`. */
  anchor: string | null
  /** Plain text. The site marks the terms itself. */
  snippet: string
  /** Mongo's `textScore`: comparable within one answer and meaningless across two. */
  score: number
  /** The locale the text was written in, which is `_meta.locale` only when they agree. */
  locale: string
  /** Present only on a hit served from the project's default locale instead (§6.4). */
  fallbackLocale?: string
}

/** What `GET /search` answers. */
export type SearchResultView = {
  hits: SearchHitView[]
  /** The size of the merged window: at most 200, and exact for everything reachable. */
  total: number
  _meta: { q: string; locale: string; limit: number; offset: number }
}
```

`apps/api/src/delivery/views.schema.ts` — append:

```ts
/** `SearchHit`: one place in one published page that answers the question. */
export const searchHitSchema = z
  .strictObject({
    key: z.string(),
    title: z.string(),
    heading: z.string().nullable(),
    anchor: z.string().nullable(),
    snippet: z.string(),
    score: z.number(),
    locale: z.string(),
    fallbackLocale: z.string().optional(),
  })
  .meta({
    description:
      'A hit names the document, the heading it was found under and that heading’s ' +
      '`anchor` — the fragment to append to the page’s URL. `heading` and `anchor` are ' +
      'null **together**, on a hit that is about the page as a whole. `snippet` is plain ' +
      'text with no markup at all: a site marks the terms itself, which is the only way ' +
      'the marking can match its own tokenisation. `score` is comparable within one ' +
      'answer and meaningless across two — sorting by it or showing it is using it ' +
      'right, thresholding on it is not. `locale` is the locale the text was *written* ' +
      'in; `fallbackLocale` is present only when that is the project’s default rather ' +
      'than the locale asked for.',
  })

/** `SearchResult`: what `GET /search` answers. */
export const searchResultSchema = z
  .strictObject({
    hits: z.array(searchHitSchema),
    total: z.number(),
    _meta: z.strictObject({
      q: z.string(),
      locale: z.string(),
      limit: z.number(),
      offset: z.number(),
    }),
  })
  .meta({
    description:
      'The published pages that answer a question, best first. `total` is the size of a ' +
      '**200-entry window per locale**, not of the whole match set: there is no deep ' +
      'paging, and `total` is exact for everything a caller can reach.',
  })
```

`apps/api/src/openapi/components.ts` — the import and two registry entries (the map is alphabetical):

```ts
import {
  deliveryFolderMetaSchema,
  deliveryFolderSchema,
  deliveryItemSchema,
  deliveryListViewSchema,
  resolvedAssetReferenceSchema,
  resolvedDocumentSchema,
  resolvedMetaSchema,
  resolvedReferenceSchema,
  searchHitSchema,
  searchResultSchema,
} from '../delivery/views.schema'
```
```ts
  SchemaSummary: schemaSummarySchema,
  SchemasView: schemasViewSchema,
  SearchHit: searchHitSchema,
  SearchResult: searchResultSchema,
  TranslationStatus: translationStatusSchema,
```

`apps/api/src/delivery/delivery-cache.service.ts` — the key, after `listKey`:

```ts
  /**
   * Where one search answer lives.
   *
   * Every parameter that changes the answer is in it, and the environment's
   * generation is the third segment — so a publish retires every cached search
   * of the environment with the one `INCR` it already performs, and
   * `remember`'s `setIfGeneration` closes the same lost-update race for a
   * search that it closes for a listing.
   *
   * `q` is **normalised** into the key — trimmed, whitespace collapsed,
   * lower-cased — so two spellings of one question are one entry. It is the
   * last segment because it is the only one that may contain a colon.
   */
  async searchKey(
    projectId: string,
    envId: string,
    locale: string,
    prefix: string,
    tags: string[],
    limit: number,
    offset: number,
    q: string,
  ): Promise<string> {
    const generation = await this.generation(envId)
    return `s1:${projectId}:${envId}:${generation}:${locale}:${prefix}:${tags.join(
      ',',
    )}:${limit}:${offset}:${normaliseQuery(q)}`
  }
```

and, at the foot of the file beside `contentPattern`:

```ts
/**
 * One question, however it was typed.
 *
 * Two readers asking "Promotion" and " promotion " are asking the same thing,
 * and Mongo's text search is case-insensitive anyway — so caching them as two
 * entries would be paying twice for one answer.
 */
export function normaliseQuery(q: string): string {
  return q.trim().replace(/\s+/gu, ' ').toLowerCase()
}
```

- [ ] **Step 6: Write the query service**

`apps/api/src/search/search-query.service.ts` (new):

```ts
import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import type { SearchQuery } from '../delivery/inputs'
import type { SearchHitView, SearchResultView } from '../delivery/views'
import { SEARCH_WINDOW } from './inputs'
import { languageFor } from './language'
import { mergeHits, type MergeCandidate } from './merge'
import { SearchEntry, type SearchEntryDocument } from './schemas/search-entry.schema'
import { snippet, terms } from './snippet'

/** The environment a search runs in, and the locale everything falls back to. */
export type SearchContext = {
  projectId: string
  envId: string
  defaultLocale: string
}

/** One entry as the ranking reads it: the stored fields plus Mongo's score. */
type ScoredEntry = MergeCandidate & {
  title: string
  heading: string
  text: string
  locale: string
}

/**
 * Reading the search index: the one query behind `GET …/search`.
 *
 * In `SearchCoreModule` beside the writer, so `DeliveryModule` can reach the
 * read without importing the listener, the rebuild route or the `AuthModule`
 * behind it.
 */
@Injectable()
export class SearchQueryService {
  constructor(
    @InjectModel(SearchEntry.name) private readonly entries: Model<SearchEntryDocument>,
  ) {}

  /**
   * The published pages that answer `input.q`, best first (spec §6.3–§6.6).
   *
   * **Two queries and a merge**, not one. Delivery's whole-document rule is
   * that a key with nothing published in the requested locale is served the
   * default locale's content, and search has to agree or a German reader
   * searching a half-translated site finds nothing for the pages they can in
   * fact read. A precomputed `servedLocales[]` would make it one query and was
   * rejected twice over: the fan-out is proportional to the content, and — the
   * fatal half — a single query over two locales would have to pick one
   * `$language` and be wrong about the other.
   */
  async search(ctx: SearchContext, input: SearchQuery): Promise<SearchResultView> {
    const requested = await this.window(ctx, input, input.locale, false)

    let fallback: ScoredEntry[] = []
    if (input.locale !== ctx.defaultLocale) {
      fallback = await this.window(ctx, input, ctx.defaultLocale, true)
    }

    // Existence, not matching: a key whose translation exists but does not
    // match must not be answered with the default locale's text, because a
    // reader clicking that hit is served the translation.
    const candidates = [...new Set(fallback.map((hit) => hit.key))]
    const translated =
      candidates.length === 0
        ? new Set<string>()
        : new Set(
            await this.entries.distinct<string>('key', {
              projectId: new Types.ObjectId(ctx.projectId),
              envId: new Types.ObjectId(ctx.envId),
              locale: input.locale,
              key: { $in: candidates },
            }),
          )

    const merged = mergeHits(requested, fallback, translated)
    const words = terms(input.q)
    const hits: SearchHitView[] = merged
      .slice(input.offset, input.offset + input.limit)
      .map((entry) => ({
        key: entry.key,
        title: entry.title,
        // Null **together**, always: a site appends `#` + `anchor` only when
        // there is one, and a heading with no anchor would be a link nowhere.
        heading: entry.sectionId === '' ? null : entry.heading,
        anchor: entry.sectionId === '' ? null : entry.sectionId,
        snippet: snippet(entry.text, words),
        score: entry.score,
        locale: entry.locale,
        ...(entry.fallback ? { fallbackLocale: ctx.defaultLocale } : {}),
      }))

    return {
      hits,
      // The merged window's size, at most 400 read and at most 200 answered
      // per locale — exact for everything a caller can reach.
      total: merged.length,
      _meta: { q: input.q, locale: input.locale, limit: input.limit, offset: input.offset },
    }
  }

  /**
   * One locale's window of matches, at most `SEARCH_WINDOW` of them.
   *
   * `$text: { $search: q }` takes `q` as a **string value**, never as a
   * fragment of a query object and never as a regular expression — Mongo's own
   * grammar inside it is a feature and cannot reach the query document.
   * `prefix` matches `folders` by equality on an array member, because
   * `folders` holds every ancestor; `tags` by `$all`. Nothing here is built
   * out of a caller's string.
   *
   * The `$language` is the one `languageFor` gives for *this* locale, which is
   * the same function the write side stemmed with.
   */
  private async window(
    ctx: SearchContext,
    input: SearchQuery,
    locale: string,
    fallback: boolean,
  ): Promise<ScoredEntry[]> {
    const rows = await this.entries
      .find(
        {
          projectId: new Types.ObjectId(ctx.projectId),
          envId: new Types.ObjectId(ctx.envId),
          locale,
          $text: { $search: input.q, $language: languageFor(locale) },
          ...(input.prefix ? { folders: input.prefix } : {}),
          ...(input.tags.length > 0 ? { tags: { $all: input.tags } } : {}),
        },
        {
          score: { $meta: 'textScore' },
          key: 1,
          title: 1,
          heading: 1,
          sectionId: 1,
          text: 1,
          locale: 1,
          updatedAt: 1,
        },
      )
      .sort({ score: { $meta: 'textScore' }, updatedAt: -1, key: 1, sectionId: 1 })
      .limit(SEARCH_WINDOW)
      .lean<
        {
          key: string
          title: string
          heading: string
          sectionId: string
          text: string
          locale: string
          updatedAt: Date
          score: number
        }[]
      >()
      .exec()
    return rows.map((row) => ({ ...row, fallback }))
  }
}
```

`apps/api/src/search/search-core.module.ts` — provide and export the reader too:

```ts
import { SearchIndexService } from './search-index.service'
import { SearchQueryService } from './search-query.service'
```
```ts
  providers: [SearchIndexService, SearchQueryService],
  exports: [SearchIndexService, SearchQueryService, MongooseModule],
```

- [ ] **Step 7: The route**

`apps/api/src/delivery/delivery.module.ts` — the read, and nothing that writes:

```ts
import { SearchCoreModule } from '../search/search-core.module'
```
```ts
    PreviewCoreModule,
    DeliveryCacheModule,
    // The index's *read*, and only that: `SearchModule` — the listener and the
    // rebuild route — is not in this graph, exactly as `PreviewModule` is not.
    SearchCoreModule,
  ],
```

`apps/api/src/delivery/delivery.controller.ts` — the imports:

```ts
import { searchEnabled } from '../projects/search-setting'
import { SearchQueryService } from '../search/search-query.service'
```
```ts
import {
  contentQuerySchema,
  listQuerySchema,
  NOT_FOUND,
  parseContentQuery,
  parseDeliveryKey,
  parseListQuery,
  parseSearchQuery,
  searchQuerySchema,
} from './inputs'
import type { DeliveryListView, SearchResultView } from './views'
```

the constructor gains the service:

```ts
  constructor(
    private readonly resolver: ResolverService,
    private readonly queries: DeliveryQueryService,
    private readonly cache: DeliveryCacheService,
    private readonly preview: PreviewTokenSigner,
    // Named `searches` rather than `search`: a property and the `search()`
    // handler below cannot share a name on one class.
    private readonly searches: SearchQueryService,
  ) {}
```

and the third handler, after `list`:

```ts
  /** Which published pages answer a question, and where in each page. */
  @Get('search')
  @ApiRoute({
    id: 'delivery.search',
    summary: 'Search published content',
    description:
      'The published pages that answer `q`, best first, each naming the document, the ' +
      'heading the answer was found under and that heading’s `anchor` — so a site can ' +
      'link straight to the place rather than to the page. `snippet` is plain text: the ' +
      'site marks the terms itself. ' +
      'Only **published** content is ever searched, in one environment. A locale with ' +
      'nothing published for a key is answered from the project’s default locale, and ' +
      'that hit carries `fallbackLocale` — but only where the key has *nothing* in the ' +
      'requested locale, because a hit whose snippet is in a language the reader will ' +
      'not be served is a lie. ' +
      '`prefix` and `tags` filter exactly as they do on `list`. `q` may use Mongo’s own ' +
      'grammar (`"a phrase"`, `-excluded`); there is no fuzzy matching and no prefix ' +
      'matching. ' +
      'Paging reaches the first 200 results and no further: `total` is the size of that ' +
      'window and is exact for everything reachable. `score` is comparable within one ' +
      'answer and meaningless across two. ' +
      '`preview` and `at` are refused with a 422 — there is no draft in this index and ' +
      'it stores one state, the present. A project that has turned search off answers ' +
      '**404**: the route does not exist for it.',
    auth: [KEY_AUTH],
    params: ['project', 'env'],
    query: searchQuerySchema,
    headers: [
      {
        name: 'If-None-Match',
        description: 'One or more ETags this client already holds, or `*`.',
      },
    ],
    status: 200,
    response: view('SearchResult'),
    responseDescription: 'The pages that answer the question, and where in each.',
    responseHeaders: CACHE_HEADERS,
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
    errors: ['unauthorized', 'forbidden', 'notFound', 'validation', 'rateLimited', 'unavailable'],
  })
  async search(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Query() query: unknown,
  ): Promise<SearchResultView | undefined> {
    const { project } = deliveryOf(req)
    // Before the query is even parsed, and read off the project the key guard
    // already loaded, so this costs no extra round trip. A 404 rather than a
    // 422 or an empty list: a project that turned search off has not asked a
    // question badly, and an empty `hits` array would have a site render "No
    // results" for every query for ever.
    if (!searchEnabled(project)) throw new NotFoundException(NOT_FOUND)

    const parsed = parseSearchQuery(project, query)
    const ctx = contextOf(req)

    const produce = () => this.searches.search(ctx, parsed)
    const result = await this.cache.remember(
      ctx.envId,
      await this.cache.searchKey(
        ctx.projectId,
        ctx.envId,
        parsed.locale,
        parsed.prefix,
        parsed.tags,
        parsed.limit,
        parsed.offset,
        parsed.q,
      ),
      produce,
    )

    // `live`, like a listing: a search answer is public, changes when a publish
    // changes it, and a 304 on a repeated query is the cheapest possible
    // answer. Hashed rather than carried, for the reason a listing's is —
    // there is no stored hash of an assembled answer.
    const { notModified } = withCacheHeaders(req, res, contentHash(result), 'live')
    return notModified ? undefined : result
  }
```

- [ ] **Step 8: The test client and the OpenAPI list**

`apps/api/test/helpers/factory.ts` — beside the other delivery query types:

```ts
/** The parameters the delivery `search` route understands. */
export type DeliverySearchQuery = {
  q?: string
  locale?: string
  prefix?: string
  tags?: string
  limit?: number
  offset?: number
  /** Refused, and here so a suite can prove it is (§6.5). */
  preview?: string
  at?: string
}
```
```ts
export type DeliveryClient = {
  content: (key: string, params?: DeliveryContentQuery) => request.Test
  list: (params?: DeliveryListQuery) => request.Test
  search: (params?: DeliverySearchQuery) => request.Test
}
```
```ts
  return {
    content: (key, params = {}) => get(`${base}/content/${key}${query({ ...params })}`),
    list: (params = {}) => get(`${base}/list${query({ ...params })}`),
    search: (params = {}) => get(`${base}/search${query({ ...params })}`),
  }
```

`apps/api/test/openapi.spec.ts` — add the path to `ROUTES`, in sorted order:

```ts
  '/d/v1/{project}/assets/{id}',
  '/d/v1/{project}/{env}/content/{key}',
  '/d/v1/{project}/{env}/list',
  '/d/v1/{project}/{env}/search',
```

and the 304-header assertion now covers six routes, four of them under `/d/v1/`:

```ts
    // The four delivery reads — two content, one listing, one search — plus
    // the bytes route, the types module and the locale catalogue, so a route
    // that silently stopped documenting its 304 cannot pass this by having no
    // 304 at all.
    expect(found).toHaveLength(6)
    expect(found.filter((where) => where.includes('/d/v1/')).length).toBe(4)
```

- [ ] **Step 9: The delivery e2e**

`apps/api/test/search.e2e-spec.ts` (new). It is the spec's §12 list, minus the reindex and toggle cases, which are Task 5's.

```ts
import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { basicAuth, createKey, createProject, delivery, docs, registerAndLogin } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

describe('the delivery search route', () => {
  let harness: TestApp
  let app: INestApplication
  let cookie: string[]
  let slug: string
  let authorization: string
  let content: ReturnType<typeof docs>
  let read: ReturnType<typeof delivery>

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })

  afterAll(async () => {
    await harness.close()
  })

  beforeEach(async () => {
    const session = await registerAndLogin(app)
    cookie = session.cookie
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE'],
    })
    slug = project.slug
    content = docs(app, cookie, slug, 'prod')
    const key = await createKey(app, cookie, slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'prod',
    })
    authorization = basicAuth(key.keyId, key.secret)
    read = delivery(app, slug, 'prod', authorization)
  })

  /** Writes a Markdown page and publishes it. */
  const page = async (
    key: string,
    body: string,
    options: { locale?: string; title?: string; tags?: string[] } = {},
  ) => {
    const locale = options.locale ?? 'en-US'
    await content
      .put(key, locale, { type: 'md', content: body, title: options.title, tags: options.tags })
      .expect(200)
    await content.publish([{ key, locale }]).expect(200)
  }

  it('answers a hit naming the page, the heading and the heading’s anchor', async () => {
    await page(
      'docs/cms/publishing',
      '# Publishing\n\nAn introduction.\n\n## Promoting an environment\n\nBefore a promotion the CMS compares the two.',
      { title: 'Publishing' },
    )

    const res = await read.search({ q: 'promotion' }).expect(200)
    expect(res.body.total).toBeGreaterThan(0)
    expect(res.body._meta).toEqual({ q: 'promotion', locale: 'en-US', limit: 10, offset: 0 })
    const section = res.body.hits.find((hit: { anchor: string | null }) => hit.anchor !== null)
    expect(section).toMatchObject({
      key: 'docs/cms/publishing',
      title: 'Publishing',
      heading: 'Promoting an environment',
      anchor: 'promoting-an-environment',
      locale: 'en-US',
    })
    expect(section.snippet).toContain('promotion')
    expect(section.fallbackLocale).toBeUndefined()
    // A document-level hit is the two together, or neither.
    for (const hit of res.body.hits) {
      expect(hit.heading === null).toBe(hit.anchor === null)
    }
  })

  it('forgets a page that is unpublished, and one that is deleted', async () => {
    await page('docs/one', '# One\n\nA unicorn lives here.')
    await page('docs/two', '# Two\n\nA unicorn lives here as well.')
    expect((await read.search({ q: 'unicorn' }).expect(200)).body.total).toBeGreaterThan(1)

    await content.unpublish([{ key: 'docs/one', locale: 'en-US' }]).expect(200)
    await content.del('docs/two', 'en-US').expect(204)
    expect((await read.search({ q: 'unicorn' }).expect(200)).body.hits).toEqual([])
  })

  it('hides a subtree when its _index is published with searchable false, and only that subtree', async () => {
    await page('docs/internal/runbook', '# Runbook\n\nA unicorn lives here.')
    await page('docs/public/guide', '# Guide\n\nA unicorn lives here too.')

    await content
      .put('docs/internal/_index', 'en-US', { type: 'json', content: { searchable: false } })
      .expect(200)
    // Saved and not published: nothing a reader is served has moved.
    expect((await read.search({ q: 'unicorn' }).expect(200)).body.total).toBe(2)

    await content.publish([{ key: 'docs/internal/_index', locale: 'en-US' }]).expect(200)
    const after = await read.search({ q: 'unicorn' }).expect(200)
    expect(after.body.hits.map((hit: { key: string }) => hit.key)).toEqual(['docs/public/guide'])
  })

  it('removes a page the moment its own searchable goes false, with no publish', async () => {
    await page('docs/intro', '# Intro\n\nA unicorn lives here.')
    expect((await read.search({ q: 'unicorn' }).expect(200)).body.total).toBe(1)

    await content
      .put('docs/intro', 'en-US', { type: 'md', content: '# Intro\n\nA unicorn lives here.', searchable: false })
      .expect(200)
    expect((await read.search({ q: 'unicorn' }).expect(200)).body.total).toBe(0)

    await content
      .put('docs/intro', 'en-US', { type: 'md', content: '# Intro\n\nA unicorn lives here.', searchable: null })
      .expect(200)
    expect((await read.search({ q: 'unicorn' }).expect(200)).body.total).toBe(1)
  })

  it('falls back to the default locale, and stops as soon as a translation exists', async () => {
    await page('docs/intro', '# Intro\n\nA unicorn lives here.')

    const fell = await read.search({ q: 'unicorn', locale: 'de-DE' }).expect(200)
    expect(fell.body.hits[0]).toMatchObject({
      key: 'docs/intro',
      locale: 'en-US',
      fallbackLocale: 'en-US',
    })

    // A German translation that does *not* contain the query's terms makes the
    // English hit disappear rather than persist: the reader would be served
    // the German page, which does not say what the snippet promised.
    await page('docs/intro', '# Einleitung\n\nHier wohnt ein Pferd.', { locale: 'de-DE' })
    expect((await read.search({ q: 'unicorn', locale: 'de-DE' }).expect(200)).body.hits).toEqual([])
    // And the English reader is unaffected.
    expect((await read.search({ q: 'unicorn' }).expect(200)).body.total).toBe(1)
  })

  it('filters by prefix and by tags, and answers nothing under _schemas/', async () => {
    await page('docs/guides/intro', '# Intro\n\nA unicorn.', { tags: ['guide', 'beta'] })
    await page('docs/reference/api', '# API\n\nA unicorn.', { tags: ['reference'] })

    const guides = await read.search({ q: 'unicorn', prefix: 'docs/guides/' }).expect(200)
    expect(guides.body.hits.every((hit: { key: string }) => hit.key.startsWith('docs/guides/'))).toBe(true)

    const tagged = await read.search({ q: 'unicorn', tags: 'guide,beta' }).expect(200)
    expect(tagged.body.hits.map((hit: { key: string }) => hit.key)).toEqual(['docs/guides/intro'])
    const both = await read.search({ q: 'unicorn', tags: 'guide,reference' }).expect(200)
    expect(both.body.hits).toEqual([])

    expect((await read.search({ q: 'unicorn', prefix: '_schemas/' }).expect(200)).body.total).toBe(0)
    await read.search({ q: 'unicorn', prefix: 'not-a-prefix' }).expect(404)
  })

  it('refuses a missing or oversized q, a bad limit and an unreachable offset, with the exact sentences', async () => {
    const refuse = async (params: Record<string, unknown>, field: string, sentence: string) => {
      const res = await read.search(params).expect(422)
      expect(res.body).toMatchObject({
        error: 'validation_failed',
        message: 'Could not search the content.',
        fields: { [field]: sentence },
      })
    }

    await refuse({}, 'q', 'Enter something to search for.')
    await refuse({ q: '   ' }, 'q', 'Enter something to search for.')
    await refuse({ q: 'a'.repeat(201) }, 'q', 'Use at most 200 characters.')
    await refuse({ q: 'x', limit: 0 }, 'limit', 'Ask for between 1 and 50 results.')
    await refuse({ q: 'x', limit: 51 }, 'limit', 'Ask for between 1 and 50 results.')
    await refuse({ q: 'x', limit: 10, offset: 195 }, 'offset', 'Search reaches the first 200 results.')
  })

  it('refuses a preview token and an instant, and reads an empty one as absent', async () => {
    await page('docs/intro', '# Intro\n\nA unicorn.')

    const mint = await request(app.getHttpServer())
      .patch(`/api/v1/projects/${slug}/environments/prod`)
      .set('Cookie', cookie)
      .send({ previewUrl: 'https://www.example.com/api/preview' })
      .expect(200)
    expect(mint.body.previewUrl).toBe('https://www.example.com/api/preview')
    const token = (
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/envs/prod/preview-tokens`)
        .set('Cookie', cookie)
        .send({ key: 'docs/intro', locale: 'en-US' })
        .expect(201)
    ).body.token

    const previewed = await read.search({ q: 'unicorn', preview: token }).expect(422)
    expect(previewed.body.fields).toEqual({ preview: 'Search covers published content only.' })

    const pinned = await read.search({ q: 'unicorn', at: '2026-01-01T00:00:00Z' }).expect(422)
    expect(pinned.body.fields).toEqual({ at: 'Search covers published content only.' })

    // A client assembling a query string from optional values writes the
    // parameter for a value it does not have.
    await read.search({ q: 'unicorn', preview: '', at: '' }).expect(200)
  })

  it('answers a stable ETag, a 304 on a repeat, and a new tag after a publish', async () => {
    await page('docs/intro', '# Intro\n\nA unicorn.')
    const first = await read.search({ q: 'unicorn' }).expect(200)
    const etag = first.headers.etag
    expect(etag).toMatch(/^W\//)
    expect(first.headers['cache-control']).toBe(
      'public, max-age=60, s-maxage=300, stale-while-revalidate=60',
    )
    expect(first.headers.vary).toBe('Authorization')

    const again = await read.search({ q: 'unicorn' }).expect(200)
    expect(again.headers.etag).toBe(etag)
    await request(app.getHttpServer())
      .get(`/d/v1/${slug}/prod/search?q=unicorn`)
      .set('Authorization', authorization)
      .set('If-None-Match', etag)
      .expect(304)

    // A publish retires the cached answer through the generation, which is the
    // bump this listener performs itself.
    await page('docs/second', '# Second\n\nAnother unicorn.')
    const third = await read.search({ q: 'unicorn' }).expect(200)
    expect(third.body.total).toBe(2)
    expect(third.headers.etag).not.toBe(etag)
  })

  it('indexes a very long page, finds it by a word near the top, and caps the snippet', async () => {
    const body = ['# Long', '', 'A unicorn opens the page.', '', 'filler '.repeat(30000)].join('\n')
    await page('docs/long', body)
    const res = await read.search({ q: 'unicorn' }).expect(200)
    expect(res.body.hits[0].key).toBe('docs/long')
    // 180 characters plus at most two ellipses.
    expect(res.body.hits[0].snippet.length).toBeLessThanOrEqual(182)
  })

  it('pages within the window and reports a total that only counts what is reachable', async () => {
    for (let i = 0; i < 12; i++) await page(`docs/p${i}`, `# Page ${i}\n\nA unicorn lives here.`)
    const first = await read.search({ q: 'unicorn', limit: 5 }).expect(200)
    const second = await read.search({ q: 'unicorn', limit: 5, offset: 5 }).expect(200)
    expect(first.body.hits).toHaveLength(5)
    expect(second.body.hits).toHaveLength(5)
    expect(first.body.total).toBe(second.body.total)
    expect(
      new Set([...first.body.hits, ...second.body.hits].map((hit: { key: string }) => hit.key)).size,
    ).toBe(10)
  })
})
```

`apps/api/test/views.e2e-spec.ts` — the import, and two lines in the delivery block, so the document's `SearchResult` is checked against a real response like every other view:

```ts
import {
  deliveryListViewSchema,
  resolvedDocumentSchema,
  searchResultSchema,
} from '../src/delivery/views.schema'
```
```ts
    const listing = await published.list({ prefix: 'docs/', depth: 2 })
    expect(listing.status).toBe(200)
    expectMatches(deliveryListViewSchema, listing.body)

    // A query that matches the page this block has just published, so the
    // answer carries at least one hit — a `hits: []` would check half the
    // shape.
    const found = await published.search({ q: 'intro' })
    expect(found.status).toBe(200)
    expect(found.body.hits.length).toBeGreaterThan(0)
    expectMatches(searchResultSchema, found.body)
  })

- [ ] **Step 10: Run the e2e, regenerate the contract, run the drift test**

```bash
npm test -w apps/api -- search.e2e-spec
npm run openapi
npm test -w apps/api -- openapi.spec views.e2e-spec delivery.e2e-spec
```
Expected: PASS. `openapi.json` now carries `/d/v1/{project}/{env}/search`, `SearchHit` and `SearchResult`; the byte-for-byte test is what proves the committed file was regenerated rather than hand-edited.

- [ ] **Step 11: Lint, then commit**

```bash
npm run lint
git add apps/api/src apps/api/test openapi.json
git commit -m "feat: answer which published pages answer a question

One query per locale against the compound text index, merged so a reader whose
locale is half translated still finds the pages they can read — and a fallback
hit is dropped the moment the key has any entry in their own locale, because a
snippet in a language they will not be served is a lie. The query text reaches
Mongo as a value and never as a pattern."
```

---

### Task 5: The project's switch, the rebuild route and the two dashboard controls

**Files:**
- Create: `apps/api/src/search/search.controller.ts`, `apps/api/src/search/search-rate-limit.guard.ts`, `apps/api/src/search/views.ts`, `apps/api/src/search/views.schema.ts`, `apps/dashboard/src/api/hooks/search.ts`, `apps/dashboard/src/components/settings/search-panel.tsx`, `apps/dashboard/test/settings/search.test.tsx`
- Modify: `apps/api/src/projects/search-setting.ts`, `apps/api/src/projects/projects.controller.ts`, `apps/api/src/search/inputs.ts`, `apps/api/src/search/search.module.ts`, `apps/api/src/openapi/tags.ts`, `apps/api/src/openapi/components.ts`, `apps/api/test/openapi.spec.ts`, `apps/api/test/views.e2e-spec.ts`, `openapi.json`, `apps/dashboard/src/api/schema.d.ts`, `apps/dashboard/src/lib/copy.ts`, `apps/dashboard/src/routes/_app/p.$project/settings/index.tsx`, `apps/dashboard/test/msw/state.ts`, `apps/dashboard/test/msw/fixtures.ts`, `apps/dashboard/test/msw/handlers.ts`
- Test: `apps/api/test/search-reindex.e2e-spec.ts` (new), `apps/api/test/projects.e2e-spec.ts`, `apps/dashboard/test/settings/search.test.tsx`

**Interfaces:**
- Consumes: `SearchIndexService.reindexEnvironment` (Task 3); `searchEnabled` (Task 2); `ActorGuard`, `ProjectRoleGuard`, `projectOf`, `@RequireRole('owner')`, `EnvironmentParamGuard`, `environmentOf`; `RateLimitGuard.with`; `FieldValidationException`; `DeliveryCacheService.bumpGeneration`.
- Produces:
  - `searchSettingSchema` (zod), `assertSearchSetting(settings, message): void` (`projects/search-setting.ts`)
  - `SEARCH_REINDEX_PER_HOUR = 5`, `COULD_NOT_REBUILD = 'Could not rebuild the search index.'`, `TURN_SEARCH_ON = 'Turn search on for this project first.'` (`search/inputs.ts`)
  - `SearchReindexView = { documents: number; entries: number }` (`search/views.ts`), `searchReindexViewSchema` (`search/views.schema.ts`), registered as `SearchReindexView`
  - `SearchReindexRateLimitGuard` (`search/search-rate-limit.guard.ts`)
  - Operation `search.reindex` at `POST /api/v1/projects/{project}/envs/{env}/search/reindex`
  - Dashboard: `useReindexSearch(slug, env)` (`api/hooks/search.ts`), `<SearchPanel project={…} />` (`components/settings/search-panel.tsx`), `copy.search` (`lib/copy.ts`)

- [ ] **Step 1: The failing API e2e**

`apps/api/test/search-reindex.e2e-spec.ts` (new):

```ts
import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import request from 'supertest'
import { EnvironmentsService } from '../src/environments/environments.service'
import {
  SearchEntry as SearchEntrySchemaClass,
  type SearchEntryDocument,
} from '../src/search/schemas/search-entry.schema'
import { basicAuth, createKey, createProject, delivery, docs, registerAndLogin } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

describe('the search toggle and the rebuild route', () => {
  let harness: TestApp
  let app: INestApplication
  let entries: Model<SearchEntryDocument>
  let cookie: string[]
  let slug: string
  let projectId: string
  let envId: string
  let cliAuth: string
  let content: ReturnType<typeof docs>
  let read: ReturnType<typeof delivery>

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    entries = app.get<Model<SearchEntryDocument>>(getModelToken(SearchEntrySchemaClass.name))
  })

  afterAll(async () => {
    await harness.close()
  })

  beforeEach(async () => {
    const session = await registerAndLogin(app)
    cookie = session.cookie
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US'],
    })
    slug = project.slug
    projectId = project.id
    envId = (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString()
    content = docs(app, cookie, slug, 'prod')
    const key = await createKey(app, cookie, slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'prod',
    })
    read = delivery(app, slug, 'prod', basicAuth(key.keyId, key.secret))
    cliAuth = basicAuth(
      (await createKey(app, cookie, slug, { kind: 'cli' })).keyId,
      'irrelevant-but-parsed',
    )
  })

  const reindex = () =>
    request(app.getHttpServer()).post(`/api/v1/projects/${slug}/envs/prod/search/reindex`)

  const page = async (key: string, body: string) => {
    await content.put(key, 'en-US', { type: 'md', content: body }).expect(200)
    await content.publish([{ key, locale: 'en-US' }]).expect(200)
  }

  const patch = (body: unknown) =>
    request(app.getHttpServer()).patch(`/api/v1/projects/${slug}`).set('Cookie', cookie).send(body)

  it('refuses a settings.search that is not { enabled: boolean }, on the dotted path', async () => {
    const res = await patch({ settings: { search: { enabled: 'yes' } } }).expect(422)
    expect(res.body).toMatchObject({
      error: 'validation_failed',
      fields: { 'settings.search.enabled': 'Choose yes or no.' },
    })
    await patch({ settings: { search: { enabled: true, extra: 1 } } }).expect(422)
    // Everything else in `settings` stays opaque.
    await patch({ settings: { theme: { anything: [1, 2, 3] } } }).expect(200)
  })

  it('turns search off into a 404, takes the text out of the database, and turns it back on', async () => {
    await page('docs/intro', '# Intro\n\nA unicorn.')
    expect((await read.search({ q: 'unicorn' }).expect(200)).body.total).toBe(1)

    await patch({ settings: { search: { enabled: false } } }).expect(200)
    // Awaited, so the 200 on the PATCH is already evidence.
    expect(await entries.countDocuments({ projectId })).toBe(0)
    const refused = await read.search({ q: 'unicorn' }).expect(404)
    expect(refused.body).toMatchObject({ error: 'not_found', message: 'Not found.' })

    await patch({ settings: { search: { enabled: true } } }).expect(200)
    // The backfill is not awaited; the rebuild route is how an owner makes it so.
    const rebuilt = await reindex().set('Cookie', cookie).expect(200)
    expect(rebuilt.body).toEqual({ documents: 1, entries: 1 })
    expect((await read.search({ q: 'unicorn' }).expect(200)).body.total).toBe(1)
  })

  it('rebuilds idempotently, and repairs a row deleted out from under the index', async () => {
    await page('docs/intro', '# Intro\n\nA unicorn.\n\n## More\n\nAnother unicorn.')
    const first = await reindex().set('Cookie', cookie).expect(200)
    const second = await reindex().set('Cookie', cookie).expect(200)
    expect(second.body).toEqual(first.body)
    expect(first.body.entries).toBe(2)

    // Straight through the model, which is the damage a missed event does.
    await entries.deleteMany({ projectId })
    expect((await read.search({ q: 'unicorn' }).expect(200)).body.total).toBe(0)
    await reindex().set('Cookie', cookie).expect(200)
    expect((await read.search({ q: 'unicorn' }).expect(200)).body.total).toBe(2)

    // And an entry for a page that is no longer published is swept.
    await content.unpublish([{ key: 'docs/intro', locale: 'en-US' }]).expect(200)
    await entries.create({
      projectId,
      envId,
      key: 'docs/ghost',
      locale: 'en-US',
      sectionId: '',
      title: 'Ghost',
      heading: '',
      text: 'A unicorn that is not there.',
      language: 'english',
      tags: [],
      folders: ['', 'docs/'],
      publishedVersionId: projectId,
      updatedAt: new Date(0),
    })
    const swept = await reindex().set('Cookie', cookie).expect(200)
    expect(swept.body).toEqual({ documents: 0, entries: 0 })
  })

  it('is owners only, and is not a route a key may reach', async () => {
    const editor = await registerAndLogin(app)
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/members`)
      .set('Cookie', cookie)
      .send({ email: editor.user.email, role: 'editor' })
      .expect(201)

    await reindex().set('Cookie', editor.cookie).expect(403)
    // An API key never holds the owner role, whatever its scopes.
    await reindex().set('Authorization', cliAuth).expect(401)
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/envs/nope/search/reindex`)
      .set('Cookie', cookie)
      .expect(404)
  })

  it('refuses a rebuild while search is off, on _form, with the exact sentence', async () => {
    await patch({ settings: { search: { enabled: false } } }).expect(200)
    const res = await reindex().set('Cookie', cookie).expect(422)
    expect(res.body).toMatchObject({
      error: 'validation_failed',
      message: 'Could not rebuild the search index.',
      fields: { _form: 'Turn search on for this project first.' },
    })
  })

  it('allows five rebuilds an hour per environment, and refuses the sixth', async () => {
    for (let attempt = 0; attempt < 5; attempt++) await reindex().set('Cookie', cookie).expect(200)
    const over = await reindex().set('Cookie', cookie).expect(429)
    expect(over.body).toMatchObject({ error: 'rate_limited' })
    expect(over.headers['retry-after']).toBe('3600')

    // The budget belongs to the environment, not to the credential: a second
    // owner must not buy five more passes over the same content.
    const second = await registerAndLogin(app)
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/members`)
      .set('Cookie', cookie)
      .send({ email: second.user.email, role: 'owner' })
      .expect(201)
    await reindex().set('Cookie', second.cookie).expect(429)
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npm test -w apps/api -- search-reindex
```
Expected: FAIL — the route answers 404 because nothing declares it.

- [ ] **Step 3: Validate the reserved key**

`apps/api/src/projects/search-setting.ts` — append:

```ts
import { z } from 'zod'
import { FieldValidationException } from '../common/errors/field-error'

/**
 * The one key this API reserves inside the otherwise opaque `settings` bag.
 *
 * `strictObject`, so `{ enabled: true, extra: 1 }` is refused rather than
 * quietly stored: a key the API reads is a key whose shape it owns, and a
 * second field inside it would be a setting nothing implements.
 */
export const searchSettingSchema = z.strictObject({
  enabled: z.boolean('Choose yes or no.'),
})

/**
 * Refuses a malformed `settings.search`, on the dotted path.
 *
 * Everything else in `settings` stays opaque — the container's shape and its
 * 64 KB ceiling and nothing more. This is the one exception, and it is written
 * down here, in the spec and in the route's OpenAPI description, because an
 * API that reads a key out of a bag it documents as opaque owes an explanation
 * for it.
 *
 * The path is `settings.search.enabled` rather than `settings`, which is the
 * rulings' rule for a nested field: the message goes on the input a form would
 * have to fix.
 */
export function assertSearchSetting(
  settings: Record<string, unknown> | undefined,
  message: string,
): void {
  const search = settings?.search
  if (search === undefined) return
  const parsed = searchSettingSchema.safeParse(search)
  if (parsed.success) return
  const fields: Record<string, string> = {}
  for (const issue of parsed.error.issues) {
    const path = issue.path.length > 0 ? `.${issue.path.join('.')}` : ''
    fields[`settings.search${path}`] = issue.message
  }
  throw new FieldValidationException(fields, message)
}
```

`apps/api/src/projects/projects.controller.ts` — the import and the two call sites. The check runs *after* the generic `settings` schema, so a body that is not even an object is refused as `settings` first:

```ts
import { assertSearchSetting } from './search-setting'
```

In `create`, after the generic parse and before the service is called — so a body whose `settings` is not even an object is refused as `settings` first, by the schema that already owns that:

```ts
  async create(@Req() req: Request, @Body() body: unknown): Promise<ProjectView> {
    const parsed = createProjectSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), 'Could not create the project.')
    }
    assertSearchSetting(parsed.data.settings, 'Could not create the project.')
    const project = await this.projects.create(userIdOf(req), parsed.data)
```

and in `update`, in the same position:

```ts
  async update(@Req() req: Request, @Body() body: unknown): Promise<ProjectView> {
    const parsed = updateProjectSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), 'Could not update the project.')
    }
    assertSearchSetting(parsed.data.settings, 'Could not update the project.')
    const project = await this.projects.update(projectOf(req), parsed.data)
```

(The two headings are spelled out here because the controller spells them out — `COULD_NOT_CREATE` and `COULD_NOT_UPDATE` are `projects.service.ts`'s private constants and are not exported.)

Both route descriptions gain one sentence, beside the existing opaque-settings one:

```ts
      '`settings` is opaque to the API and capped at 64 KB serialised; a larger one is ' +
      'a 422 on `settings`. One key inside it is reserved: `settings.search` must be ' +
      '`{ "enabled": boolean }` when present, and controls whether the delivery API ' +
      'answers searches for this project. It defaults to **on**. Turning it off deletes ' +
      'the project’s search index; turning it back on rebuilds it in the background.',
```

- [ ] **Step 4: The rebuild route**

`apps/api/src/search/inputs.ts` — append:

```ts
/** How many rebuilds one environment may buy in an hour (§5.5). */
export const SEARCH_REINDEX_PER_HOUR = 5

/** The heading on a 422 from the rebuild route. */
export const COULD_NOT_REBUILD = 'Could not rebuild the search index.'

/** What a rebuild of a project with search off is told. */
export const TURN_SEARCH_ON = 'Turn search on for this project first.'
```

`apps/api/src/search/views.ts` (new):

```ts
/** What a rebuild did (§5.5). */
export type SearchReindexView = {
  /** How many published documents the pass considered. */
  documents: number
  /** How many entries the index holds for this environment afterwards. */
  entries: number
}
```

`apps/api/src/search/views.schema.ts` (new):

```ts
import { z } from 'zod'

/** `SearchReindexView`: what a rebuild did. */
export const searchReindexViewSchema = z
  .strictObject({
    documents: z.number(),
    entries: z.number(),
  })
  .meta({
    description:
      'How many published documents the rebuild considered, and how many entries the ' +
      'index holds for this environment afterwards. Running it twice answers the same ' +
      'counts: the pass is idempotent.',
  })
```

`apps/api/src/search/search-rate-limit.guard.ts` (new):

```ts
import type { Request } from 'express'
import { RateLimitGuard } from '../auth/guards/rate-limit.guard'
import { environmentOf } from '../documents/environment-param'
import { SEARCH_REINDEX_PER_HOUR } from './inputs'

/**
 * Five rebuilds an hour, per **environment** (§5.5).
 *
 * Keyed on the environment rather than on the credential, which is the point:
 * the cost belongs to the environment — a rebuild is a walk of its published
 * content — and two owners pressing the button must not buy ten passes between
 * them. It sits after `EnvironmentParamGuard`, which is what has already put
 * the environment on the request.
 */
export const SearchReindexRateLimitGuard = RateLimitGuard.with({
  keyOf: (req: Request) => `search-reindex:${environmentOf(req)._id.toString()}`,
  limit: () => SEARCH_REINDEX_PER_HOUR,
  windowMs: () => 60 * 60 * 1000,
})
```

`apps/api/src/openapi/tags.ts` — the new group, after `delivery`:

```ts
  { name: 'delivery', description: 'The public read API: published content, one environment.' },
  {
    name: 'search',
    description: 'Finding published content, and rebuilding the index behind it.',
  },
  {
    name: 'webhooks',
```

`apps/api/src/openapi/components.ts` — the import and the entry:

```ts
import { searchReindexViewSchema } from '../search/views.schema'
```
```ts
  SearchHit: searchHitSchema,
  SearchReindexView: searchReindexViewSchema,
  SearchResult: searchResultSchema,
```

`apps/api/src/search/search.controller.ts` (new):

```ts
import { Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common'
import type { Request } from 'express'
import { ActorGuard } from '../auth/guards/actor.guard'
import { FieldValidationException } from '../common/errors/field-error'
import { DeliveryCacheService } from '../delivery/delivery-cache.service'
import { EnvironmentParamGuard, environmentOf } from '../documents/environment-param'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard, projectOf } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { searchEnabled } from '../projects/search-setting'
import { COULD_NOT_REBUILD, TURN_SEARCH_ON } from './inputs'
import { SearchIndexService } from './search-index.service'
import { SearchReindexRateLimitGuard } from './search-rate-limit.guard'
import type { SearchReindexView } from './views'

/**
 * The repair (§5.5, §5.7).
 *
 * The search index has **no TTL and does not heal itself**: a crash between a
 * commit and the index write leaves a page out of the index, or leaves a
 * withdrawn page in it, until somebody rebuilds. That is the whole reason this
 * route exists as a route with a button on it.
 *
 * Synchronous: the API's only background machinery is the webhook outbox
 * worker, and a job runner is a slice of its own. The work is one bulk write
 * per hundred documents, and the rate limit is what bounds the cost.
 *
 * Under `envs/:env` rather than `environments/:env` because it is a content
 * gesture rather than a setting — the same prefix documents, publishing and
 * sync are addressed by.
 */
@Controller('api/v1/projects/:project/envs/:env')
@UseGuards(ActorGuard, ProjectRoleGuard, EnvironmentParamGuard, SearchReindexRateLimitGuard)
@ApiResource('search')
export class SearchController {
  constructor(
    private readonly index: SearchIndexService,
    private readonly cache: DeliveryCacheService,
  ) {}

  @Post('search/reindex')
  @HttpCode(200)
  @RequireRole('owner')
  @ApiRoute({
    id: 'search.reindex',
    summary: 'Rebuild the search index for an environment',
    description:
      'Walks every published document in the environment, writes the entries it should ' +
      'have, and deletes every entry the pass did not write. **Idempotent**: running it ' +
      'twice writes the same rows and answers the same counts. ' +
      'It is the repair for the one thing the index cannot fix by itself — a crash ' +
      'between a publish and the index write leaves a page out, or leaves a withdrawn ' +
      'page in, and there is no TTL behind it. ' +
      'Owners only, and **five an hour per environment** rather than per credential: the ' +
      'cost belongs to the environment, so two owners cannot buy ten passes between ' +
      'them. With `settings.search.enabled` false this answers 422 — rebuilding an index ' +
      'that is about to be dropped is not a thing to let somebody wait for.',
    auth: [SESSION_AUTH],
    params: ['project', 'env'],
    status: 200,
    response: view('SearchReindexView'),
    responseDescription: 'How many documents were considered, and how many entries the index now holds.',
    errors: ['forbidden', 'notFound', 'validation', 'rateLimited', 'unavailable'],
  })
  async reindex(@Req() req: Request): Promise<SearchReindexView> {
    const project = projectOf(req)
    const environment = environmentOf(req)
    if (!searchEnabled(project)) {
      throw new FieldValidationException({ _form: TURN_SEARCH_ON }, COULD_NOT_REBUILD)
    }

    const counts = await this.index.reindexEnvironment(
      project._id.toString(),
      environment._id.toString(),
    )
    // The same bump every handler of the listener performs, and for the same
    // reason: a search cached from the index as it was is retired along with
    // the rebuild that moved it.
    await this.cache.bumpGeneration(environment._id.toString())
    return counts
  }
}
```

`apps/api/src/search/search.module.ts` — the controller and its guards:

```ts
import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { DeliveryCacheModule } from '../delivery/delivery-cache.module'
import { EnvironmentParamGuard } from '../documents/environment-param'
import { KeysModule } from '../keys/keys.module'
import { ProjectsModule } from '../projects/projects.module'
import { SearchCoreModule } from './search-core.module'
import { SearchController } from './search.controller'
import { SearchIndexListener } from './search-index.listener'
import { SearchReindexRateLimitGuard } from './search-rate-limit.guard'

/**
 * Everything that maintains the index, and the route that rebuilds it.
 *
 * `AuthModule` and `KeysModule` supply the three halves of `ActorGuard`, which
 * Nest resolves in whichever module declares the controller; `ProjectsModule`
 * supplies `ProjectRoleGuard` and `EnvironmentsService`. `DeliveryCacheModule`
 * is here for the generation bump alone. `SearchCoreModule` is the model and
 * the services, and `DeliveryModule` imports *that* rather than this one — so
 * the public surface never gains an authenticating guard.
 */
@Module({
  imports: [AuthModule, KeysModule, ProjectsModule, SearchCoreModule, DeliveryCacheModule],
  controllers: [SearchController],
  // `EnvironmentParamGuard` is declared here as it is in the other modules
  // owning `envs/:env` routes: Nest builds a guard in the module declaring the
  // controller, and `ProjectsModule` exports the service it needs rather than
  // the guard itself.
  providers: [SearchIndexListener, EnvironmentParamGuard, SearchReindexRateLimitGuard],
})
export class SearchModule {}
```

`apps/api/test/openapi.spec.ts` — the path, in sorted order:

```ts
  '/api/v1/projects/{project}/envs/{env}/schemas',
  '/api/v1/projects/{project}/envs/{env}/schemas/{name}/validate',
  '/api/v1/projects/{project}/envs/{env}/search/reindex',
  '/api/v1/projects/{project}/envs/{env}/sync/bulk',
```

- [ ] **Step 5: Run the API e2e, regenerate the contract**

```bash
npm test -w apps/api -- search-reindex projects.e2e-spec
npm run openapi
npm run api:types
npm test -w apps/api -- openapi.spec views.e2e-spec
```
Expected: PASS. `apps/api/test/views.e2e-spec.ts` gains the import and one case, beside the management views:

```ts
import { searchReindexViewSchema } from '../src/search/views.schema'
```
```ts
  it('answers the rebuild as `SearchReindexView` describes', async () => {
    const rebuilt = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/envs/main/search/reindex`)
      .set('Cookie', owner.cookie)
    expect(rebuilt.status).toBe(200)
    expectMatches(searchReindexViewSchema, rebuilt.body)
  })
```

(The environment key is whichever one that suite's `project` fixture was created with; read the file's `beforeAll` rather than assuming `main`.)

- [ ] **Step 6: The dashboard double**

`apps/dashboard/test/msw/state.ts` — two fields on `HandlerState`, beside `previewMintsLeft`:

```ts
  previewMintsLeft: number
  /**
   * Rebuilds left in the hour (API §5.5 caps it at five per *environment*). A
   * count rather than a clock: the 429 is reachable from a test without one.
   */
  reindexLeft: number
  /** What the next rebuild answers, so a test can assert on the sentence it produces. */
  reindexed: { documents: number; entries: number }
}
```

and in `seed()`, beside `previewMintsLeft: 30,` — which is what `resetFixtures()` reassigns field by field, so both come back on every test:

```ts
    testEventsLeft: 10,
    previewMintsLeft: 30,
    reindexLeft: 5,
    reindexed: { documents: 3, entries: 7 },
  }
```

`apps/dashboard/test/msw/fixtures.ts` — the project fixture's `settings` becomes the shape the panel reads, so the switch has something to start from:

```ts
    settings: { search: { enabled: true } },
```

`apps/dashboard/test/msw/handlers.ts` — the rebuild route, beside the preview mint:

```ts
  http.post('/api/v1/projects/:project/envs/:env/search/reindex', ({ params }) => {
    const slug = String(params.project)
    const denied = refuse(slug, 'owner')
    if (denied) return denied
    const environment = state.environments.find((env) => env.key === String(params.env))
    if (!environment) return envelope(404, 'not_found', NO_SUCH_ENVIRONMENT)
    // Before anything else, because `SearchReindexRateLimitGuard` is a guard:
    // the API's order is actor → role → environment → limiter → handler.
    if (state.reindexLeft <= 0) {
      return HttpResponse.json(
        { error: 'rate_limited', message: RATE_LIMITED },
        { status: 429, headers: { 'retry-after': '3600' } },
      )
    }
    state.reindexLeft -= 1
    const project = state.projects.find((candidate) => candidate.slug === slug)
    if ((project?.settings as { search?: { enabled?: boolean } } | undefined)?.search?.enabled === false) {
      return invalid({ [FORM_FIELD]: 'Turn search on for this project first.' }, 'Could not rebuild the search index.')
    }
    return HttpResponse.json(state.reindexed)
  }),
```

The existing `PATCH /api/v1/projects/:project` handler already merges `settings` through its `{ ...previous, ...body }` spread, so the switch needs nothing added there.

- [ ] **Step 7: The failing dashboard test**

`apps/dashboard/test/settings/search.test.tsx` (new). It renders the **route**, as every other file in `test/settings/` does, rather than the component on its own — the panel is owner-only furniture on a page whose owner check is the thing worth exercising with it.

```tsx
import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
import { state } from '../msw/state'
import { copy } from '@/lib/copy'

/** Flips the seeded project's switch before the route loads it. */
function searchIs(enabled: boolean): void {
  const project = state.projects.find((candidate) => candidate.slug === 'acme')!
  project.settings = { search: { enabled } }
}

const toggle = () => screen.findByRole('checkbox', { name: copy.search.label })

describe('/settings — search', () => {
  it('shows the switch on, and the Rebuild button enabled', async () => {
    searchIs(true)
    await renderRoute('/p/acme/settings')
    expect(await toggle()).toBeChecked()
    expect(await screen.findByRole('button', { name: copy.search.rebuild })).toBeEnabled()
  })

  it('confirms before turning it off, and says what turning it off costs', async () => {
    searchIs(true)
    await renderRoute('/p/acme/settings')
    await userEvent.click(await toggle())
    expect(await screen.findByText(copy.search.turnOff)).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: copy.search.turnOffConfirm }))
    await waitFor(async () => expect(await toggle()).not.toBeChecked())
  })

  it('turns it back on without a confirmation', async () => {
    searchIs(false)
    await renderRoute('/p/acme/settings')
    await userEvent.click(await toggle())
    await waitFor(async () => expect(await toggle()).toBeChecked())
    expect(screen.queryByText(copy.search.turnOff)).toBeNull()
  })

  it('disables Rebuild while the switch is off', async () => {
    searchIs(false)
    await renderRoute('/p/acme/settings')
    expect(await screen.findByRole('button', { name: copy.search.rebuild })).toBeDisabled()
  })

  it('reports how many documents were indexed', async () => {
    searchIs(true)
    state.reindexed = { documents: 42, entries: 108 }
    await renderRoute('/p/acme/settings')
    await userEvent.click(await screen.findByRole('button', { name: copy.search.rebuild }))
    expect(await screen.findByText(copy.search.indexed(42))).toBeVisible()
  })

  it('says how often the index may be rebuilt when the limiter refuses', async () => {
    searchIs(true)
    state.reindexLeft = 0
    await renderRoute('/p/acme/settings')
    await userEvent.click(await screen.findByRole('button', { name: copy.search.rebuild }))
    expect(await screen.findByText(copy.search.rebuildRateLimited)).toBeVisible()
  })

  it('is not on screen for an editor, who cannot see the settings page at all', async () => {
    state.role = 'editor'
    await renderRoute('/p/acme/settings')
    expect(await screen.findByText('Only an owner can change this')).toBeVisible()
    expect(screen.queryByRole('button', { name: copy.search.rebuild })).toBeNull()
  })
})
```

- [ ] **Step 8: Run it and watch it fail**

```bash
npm test -w apps/dashboard -- search
```
Expected: FAIL — `Cannot find module '@/components/settings/search-panel'`.

- [ ] **Step 9: The hook, the copy and the panel**

`apps/dashboard/src/api/hooks/search.ts` (new):

```ts
import { useMutation } from '@tanstack/react-query'
import { api } from '../client'
import type { components } from '../schema'

type SearchReindexView = components['schemas']['SearchReindexView']

/**
 * Rebuilds one environment's search index.
 *
 * No cache to invalidate: the index is not something this dashboard reads, and
 * the only observable result is the sentence the button reports. Five an hour
 * per environment, which is why the 429 has a sentence of its own.
 */
export function useReindexSearch(slug: string, env: string) {
  return useMutation({
    mutationFn: async (): Promise<SearchReindexView> =>
      (
        await api.POST('/api/v1/projects/{project}/envs/{env}/search/reindex', {
          params: { path: { project: slug, env } },
        })
      ).data!,
  })
}
```

`apps/dashboard/src/lib/copy.ts` — a `search` group inside the existing `copy` object (the file exports one object, not a name per feature):

```ts
  /** The search settings' sentences, which are the spec's own (§9). */
  search: {
    label: "Let sites search this project's published content.",
    help: 'A site asks the delivery API a question and is told which published pages answer it. Pages marked not searchable, and folders marked not searchable in their published settings, are never included.',
    turnOffTitle: 'Turn search off?',
    turnOff:
      'Turning search off deletes this project’s search index. Turning it back on rebuilds it.',
    turnOffConfirm: 'Turn search off',
    rebuild: 'Rebuild search index',
    rebuildHelp:
      'The index keeps itself up to date as you publish. Rebuild it if a search result looks out of date.',
    indexed: (documents: number) => `Indexed ${documents} documents.`,
    rebuildRateLimited: 'You can rebuild the index five times an hour. Try again later.',
  },
```

(indent the group's other keys to match, and leave the object's trailing `} as const` where it is.)

`apps/dashboard/src/components/settings/search-panel.tsx` (new):

```tsx
import { useId, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ApiError, errorMessage } from '@/api/errors'
import { environmentsQuery } from '@/api/hooks/environments'
import { useUpdateProject } from '@/api/hooks/projects'
import { useReindexSearch } from '@/api/hooks/search'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { copy } from '@/lib/copy'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

/** The project's switch, read the way the API reads it: absent means on. */
function enabledOf(project: ProjectView): boolean {
  const search = (project.settings as { search?: { enabled?: boolean } } | undefined)?.search
  return search?.enabled !== false
}

/**
 * Whether the site may search this project, and the button that repairs the
 * index behind it (spec §9).
 *
 * Two controls and nothing else in this slice. The document editor's
 * `Searchable` select and the folder settings' `searchable` are unchanged —
 * they already exist, they already mean this, and this slice is what finally
 * makes them do something.
 *
 * Turning it **off** is confirmed and turning it on is not, because the two
 * are not symmetrical: off deletes the project's entries, and rebuilding them
 * is a walk of every published document in every environment. Turning it on
 * costs the person nothing and asks nothing.
 *
 * The button rebuilds the project's **default** environment, which is the one
 * a site is almost always reading; the route is per environment because the
 * index is, and an owner who needs another one calls it directly. That is
 * named on screen rather than implied.
 */
export function SearchPanel({ project }: { project: ProjectView }) {
  const update = useUpdateProject(project.slug)
  const environments = useQuery(environmentsQuery(project.slug))
  const primary = environments.data?.find((environment) => environment.isDefault)
  const reindex = useReindexSearch(project.slug, primary?.key ?? '')
  const [confirming, setConfirming] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [indexed, setIndexed] = useState<number | null>(null)
  const id = useId()

  const enabled = enabledOf(project)

  const setEnabled = async (next: boolean) => {
    setFailure(null)
    setIndexed(null)
    await update.mutateAsync({ settings: { ...project.settings, search: { enabled: next } } })
  }

  return (
    <section className="flex flex-col gap-4" aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`} className="text-lg font-medium">
        Search
      </h2>

      {indexed !== null ? <Banner tone="success">{copy.search.indexed(indexed)}</Banner> : null}
      {failure !== null ? <Banner tone="danger">{failure}</Banner> : null}

      <div className="flex items-start gap-2 text-sm">
        <Checkbox
          id={`${id}-enabled`}
          className="mt-0.5"
          checked={enabled}
          aria-describedby={`${id}-help`}
          disabled={update.isPending}
          onCheckedChange={(checked) => {
            // Off is destructive and is confirmed; on is not.
            if (checked === true) {
              void setEnabled(true).catch((err: unknown) => setFailure(errorMessage(err)))
              return
            }
            setConfirming(true)
          }}
        />
        <div>
          <label htmlFor={`${id}-enabled`} className="font-medium">
            {copy.search.label}
          </label>
          <p id={`${id}-help`} className="text-muted-foreground">
            {copy.search.help}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={!enabled || reindex.isPending || primary === undefined}
            onClick={() => {
              setFailure(null)
              setIndexed(null)
              reindex.mutate(undefined, {
                onSuccess: (counts) => setIndexed(counts.documents),
                onError: (err: unknown) =>
                  setFailure(
                    // The limiter's own sentence, because the platform's
                    // "Too many attempts" says nothing about what the limit is
                    // or how long it lasts.
                    err instanceof ApiError && err.status === 429
                      ? copy.search.rebuildRateLimited
                      : errorMessage(err),
                  ),
              })
            }}
          >
            {copy.search.rebuild}
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          {copy.search.rebuildHelp}
          {primary ? ` Rebuilds ${primary.name}.` : ''}
        </p>
      </div>

      <ConfirmDialog
        open={confirming}
        onOpenChange={(next) => {
          if (!next) setFailure(null)
          setConfirming(next)
        }}
        title={copy.search.turnOffTitle}
        target={project.name}
        description={copy.search.turnOff}
        confirmLabel={copy.search.turnOffConfirm}
        error={failure}
        onConfirm={async () => {
          setFailure(null)
          try {
            await setEnabled(false)
            setConfirming(false)
          } catch (err) {
            setFailure(errorMessage(err))
            throw err
          }
        }}
      />
    </section>
  )
}
```

`apps/dashboard/src/routes/_app/p.$project/settings/index.tsx` — render it under the form, inside the owner branch:

```tsx
import { ProjectForm } from '@/components/settings/project-form'
import { SearchPanel } from '@/components/settings/search-panel'
```
```tsx
  return (
    <div className="flex flex-col gap-8">
      <ProjectForm project={project} />
      <SearchPanel project={project} />
    </div>
  )
```

- [ ] **Step 10: Run the dashboard suite**

```bash
npm test -w apps/dashboard -- search settings
```
Expected: PASS. If `ConfirmDialog`'s confirm button is labelled from `confirmLabel` differently from `Turn search off`, read the component rather than changing the copy — the sentence is the spec's.

- [ ] **Step 11: Lint, then commit**

```bash
npm run lint
git add apps/api apps/dashboard openapi.json
git commit -m "feat: let a project turn search off, and rebuild it when it drifts

One reserved key inside the opaque settings bag, validated on the dotted path,
because a bag the API reads a key out of is a bag whose shape it owns for that
key. Turning it off deletes the project's entries and the PATCH waits for it;
turning it on backfills behind the response, and the Rebuild button is for the
owner who wants to know it has finished. Five rebuilds an hour per environment,
because the cost belongs to the environment rather than to whoever asked."
```

---

### Task 6: The SDK — `search()`, `headingSlug` and `renderMarkdown({ headingIds })`

**This task is in a different repository.** `~/projects/Quillet/quillet-js`, on a branch `feat/search` cut from `main`. It has its own commit, its own PR and its own review, and **that PR merges before the documentation site's plan runs** — the site deletes its own MiniSearch index and its own `slugify`, and both of those are replaced by what this task ships. Nothing in `quillet-cms` changes here.

**Files:**
- Create: `~/projects/Quillet/quillet-js/test/fixtures/heading-slugs.json`
- Modify: `src/core/markdown.ts`, `src/core/client.ts`, `src/core/types.ts`, `src/core/index.ts`, `src/next/index.ts`, `test/core/markdown.test.ts`, `test/core/client.test.ts`, `test/next/index.test.ts`, `test/exports.test.ts`, `README.md`
- Test: `test/core/markdown.test.ts`, `test/core/client.test.ts`, `test/next/index.test.ts`, `test/exports.test.ts`

**Interfaces:**
- Consumes: `deliveryUrl`, `requestWithRetry` (`src/core/transport.ts`); `assertPrefix` (`src/core/keys.ts`); `ResponseCache`; the delivery route `GET /d/v1/{project}/{env}/search` shipped in Task 4.
- Produces:
  - `headingSlug(text: string): string`, `headingSlugs(texts: string[]): string[]` (`src/core/markdown.ts`)
  - `MarkdownOptions.headingIds?: boolean` (default **false**)
  - `SearchOptions`, `SearchHit`, `SearchResult` (`src/core/types.ts`), `QuilletClient.search(q: string, options?: SearchOptions): Promise<SearchResult>`
  - `routesFor(...).search`, `tagsFor` answering `['quillet', 'quillet:<project>/<env>', 'quillet:search:<project>/<env>']`

- [ ] **Step 1: Branch, and copy the vector across byte for byte**

```bash
cd ~/projects/Quillet/quillet-js && source ~/.nvm/nvm.sh && nvm use 26
git switch main && git pull --ff-only && git switch -c feat/search
mkdir -p test/fixtures
cp ~/projects/Quillet/quillet-cms/apps/api/test/fixtures/heading-slugs.json test/fixtures/heading-slugs.json
diff ~/projects/Quillet/quillet-cms/apps/api/test/fixtures/heading-slugs.json test/fixtures/heading-slugs.json && echo identical
```
Expected: `identical`. **Do not reformat it.** Prettier must leave it alone; if `npm run lint` wants to change it, add `test/fixtures/heading-slugs.json` to `.prettierignore` in this commit and say why in the commit body — the file is a contract with another repository, and a formatter is not entitled to an opinion about it.

- [ ] **Step 2: The failing markdown tests**

Append to `test/core/markdown.test.ts`:

```ts
import { headingSlug, headingSlugs, renderMarkdown } from '../../src/core/markdown.js'
import vector from '../fixtures/heading-slugs.json' with { type: 'json' }

/**
 * The same file `quillet-cms/apps/api/test/fixtures/heading-slugs.json` holds,
 * byte for byte.
 *
 * The CMS predicts the anchor it indexes and this package renders the `id` the
 * anchor points at. They have to produce the same string for the same heading
 * or every deep link in every search answer is broken — silently, and for
 * exactly the headings whose text has punctuation in it.
 */
describe('headingSlug', () => {
  it.each(vector.pairs)('slugs $text', ({ text, slug }) => {
    expect(headingSlug(text)).toBe(slug)
  })

  it('never answers an empty string', () => {
    expect(headingSlug('—')).toBe('section')
    expect(headingSlug('')).toBe('section')
  })
})

describe('headingSlugs', () => {
  it('suffixes duplicates in document order', () => {
    expect(headingSlugs(vector.duplicates.texts)).toEqual(vector.duplicates.slugs)
  })
})

describe('renderMarkdown headingIds', () => {
  const md = '# Title\n\n## Promoting an Environment\n\nBody.\n\n### CI/CD\n\nMore.\n\n## Promoting an Environment\n\nAgain.'

  it('emits no ids by default, so no existing consumer’s HTML moves', async () => {
    const html = await renderMarkdown(md)
    expect(html).not.toContain('id=')
  })

  it('puts the shared slug on h2 and h3 when asked, with duplicates suffixed', async () => {
    const html = await renderMarkdown(md, { headingIds: true })
    expect(html).toContain('<h2 id="promoting-an-environment">')
    expect(html).toContain('<h3 id="cicd">')
    expect(html).toContain('<h2 id="promoting-an-environment-1">')
    // The page's own heading is the page, and its anchor is the document.
    expect(html).toContain('<h1>Title</h1>')
  })

  it('still sanitises with ids on', async () => {
    const html = await renderMarkdown('## Hi\n\n<script>alert(1)</script>', { headingIds: true })
    expect(html).not.toContain('<script>')
  })
})
```

- [ ] **Step 3: Run it and watch it fail**

```bash
npm test -- markdown
```
Expected: FAIL — `headingSlug is not a function`.

- [ ] **Step 4: Write the slug and the option**

`src/core/markdown.ts` — the whole file becomes:

```ts
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import rehypeStringify from 'rehype-stringify'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { unified } from 'unified'

export interface MarkdownOptions {
  /** Keep raw HTML from the source. Off by default, so a variable's value cannot become markup. */
  allowHtml?: boolean
  /**
   * Put an `id` on every `h2` and `h3`, so a search hit's `anchor` has
   * somewhere to land.
   *
   * **Off by default**, and that is deliberate: turning it on moves the HTML
   * of every page every existing consumer renders, and a default that rewrote
   * output on a patch release would be a breaking change wearing a feature's
   * clothes.
   */
  headingIds?: boolean
}

/**
 * The anchor a heading gets, shared with the CMS (delivery search spec §4.2).
 *
 * The CMS *predicts* this string when it indexes a page, and this package
 * *renders* it — so a search hit's `anchor` is a fragment the rendered page
 * actually has. The two implementations are held together by
 * `test/fixtures/heading-slugs.json`, which is committed byte-identical here
 * and in `quillet-cms/apps/api/test/fixtures/`, and asserted by a test in
 * each.
 *
 * The input is whitespace-collapsed plain text. Letters and digits of any
 * script are kept, so a French heading slugs to a French anchor rather than to
 * a transliteration nobody linked to.
 */
export function headingSlug(text: string): string {
  const slug = text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s/g, '-')
  return slug || 'section'
}

/**
 * One document's headings, in order, with repeats suffixed `-1`, `-2`, …
 *
 * Document order, because that is the only ordering the renderer and the
 * indexer can agree on without reading each other's minds.
 */
export function headingSlugs(texts: string[]): string[] {
  const seen = new Map<string, number>()
  return texts.map((text) => {
    const base = headingSlug(text)
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    return count === 0 ? base : `${base}-${count}`
  })
}

/** An hast element, in the shape the id pass walks. */
interface HastNode {
  type: string
  tagName?: string
  properties?: Record<string, unknown>
  value?: string
  children?: HastNode[]
}

/** The text of an hast subtree, whitespace-collapsed — what the slug is taken from. */
function textOf(node: HastNode): string {
  if (node.type === 'text') return node.value ?? ''
  return (node.children ?? []).map(textOf).join('')
}

/**
 * A rehype plugin that puts the shared slug on every `h2` and `h3`.
 *
 * After `rehype-sanitize` rather than before it: the sanitizer's schema
 * decides which attributes survive, and an `id` written ahead of it would be
 * dropped. Written here rather than taken from `rehype-slug`, because the
 * algorithm is not `rehype-slug`'s — it is the one the CMS indexes with, and a
 * library's opinion about GitHub's slugger would break every deep link.
 */
function headingIdPlugin() {
  return (tree: HastNode): void => {
    const headings: HastNode[] = []
    const walk = (node: HastNode): void => {
      if (node.tagName === 'h2' || node.tagName === 'h3') headings.push(node)
      for (const child of node.children ?? []) walk(child)
    }
    walk(tree)
    const slugs = headingSlugs(headings.map((node) => textOf(node).replace(/\s+/gu, ' ').trim()))
    headings.forEach((node, index) => {
      node.properties = { ...(node.properties ?? {}), id: slugs[index] }
    })
  }
}

/**
 * Markdown to HTML through the pipeline the dashboard previews with (spec §6.2):
 * remark with GFM, then rehype with GitHub's sanitize schema unless `allowHtml`.
 */
export async function renderMarkdown(
  markdown: string,
  options: MarkdownOptions = {},
): Promise<string> {
  const base = unified().use(remarkParse).use(remarkGfm)
  const html = options.allowHtml
    ? base.use(remarkRehype, { allowDangerousHtml: true })
    : base.use(remarkRehype).use(rehypeSanitize, defaultSchema)
  const withIds = options.headingIds ? html.use(headingIdPlugin) : html
  const file = options.allowHtml
    ? await withIds.use(rehypeStringify, { allowDangerousHtml: true }).process(markdown)
    : await withIds.use(rehypeStringify).process(markdown)
  return String(file)
}
```

- [ ] **Step 5: Run it and watch it pass**

```bash
npm test -- markdown
```
Expected: PASS. If `rehype-sanitize`'s default schema strips the `id`, add `id` to the schema's `attributes['*']` **only when `headingIds` is on**, so the default pipeline is byte-identical to today's; assert that in the "emits no ids by default" test rather than assuming it.

- [ ] **Step 6: The failing `search()` tests**

Append to `test/core/client.test.ts`:

```ts
const results = {
  hits: [
    {
      key: 'docs/cms/publishing',
      title: 'Publishing',
      heading: 'Promoting an environment',
      anchor: 'promoting-an-environment',
      snippet: '…before a promotion…',
      score: 3.75,
      locale: 'en-US',
    },
  ],
  total: 1,
  _meta: { q: 'promotion', locale: 'en-US', limit: 10, offset: 0 },
}

describe('search', () => {
  it('builds the URL with every parameter that changes the answer', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(results))
    const q = createClient(testConfig({ locale: 'en-US', fetch }))
    const answer = await q.search('promotion', {
      locale: 'de-DE',
      prefix: 'docs/',
      tags: ['guide', 'beta'],
      limit: 5,
      offset: 5,
    })
    expect(calls[0].url).toBe(
      'https://cms.test/d/v1/acme/main/search?q=promotion&locale=de-DE&prefix=docs%2F&tags=guide%2Cbeta&limit=5&offset=5',
    )
    expect(answer.hits[0].anchor).toBe('promoting-an-environment')
  })

  it('falls back to the configured locale and sends nothing it was not given', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(results))
    const q = createClient(testConfig({ locale: 'en-US', fetch }))
    await q.search('promotion')
    expect(calls[0].url).toBe('https://cms.test/d/v1/acme/main/search?q=promotion&locale=en-US')
  })

  it('refuses a bad prefix before any request', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(results))
    const q = createClient(testConfig({ fetch }))
    await expect(q.search('promotion', { prefix: 'docs' })).rejects.toMatchObject({
      code: 'invalid_prefix',
    })
    expect(calls).toHaveLength(0)
  })

  it('caches an answer under its URL, so a repeated question does not fetch', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(results))
    const q = createClient(testConfig({ fetch }), { cache: new ResponseCache() })
    await q.search('promotion')
    await q.search('promotion')
    expect(calls).toHaveLength(1)
  })

  it('answers a fresh copy each time, so a caller sorting hits cannot corrupt the store', async () => {
    const { fetch } = fakeFetch(() => jsonResponse(results))
    const q = createClient(testConfig({ fetch }), { cache: new ResponseCache() })
    const first = await q.search('promotion')
    first.hits.length = 0
    expect((await q.search('promotion')).hits).toHaveLength(1)
  })
})
```

Append to `test/next/index.test.ts`:

```ts
describe('tagsFor on a search URL', () => {
  it('answers one tag for every query, because the queries are unbounded', () => {
    const tags = tagsFor(
      new URL('https://cms.test/d/v1/acme/main/search?q=anything&prefix=docs%2F'),
      'acme',
      'main',
    )
    expect(tags).toEqual(['quillet', 'quillet:acme/main', 'quillet:search:acme/main'])
    // Two different questions share the tag: a site cannot enumerate its
    // queries to revalidate them, and what invalidates all of them is one
    // event.
    expect(tagsFor(new URL('https://cms.test/d/v1/acme/main/search?q=other'), 'acme', 'main')).toEqual(
      tags,
    )
  })

  it('is a read Next stores, and a project named search is still not one', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse({ hits: [], total: 0 }))
    const wrapped = withNextCache(fetch, 'search', 'main')
    await wrapped('https://cms.test/d/v1/search/main/search?q=anything')
    // The asset bytes route of a project named `search` must never look like a
    // search read: the whole prefix is anchored, not the last segment, and a
    // private file's bytes must not reach the data cache.
    await wrapped('https://cms.test/d/v1/search/assets/aaaaaaaaaaaaaaaaaaaaaaaaaa')

    const read = calls[0].init as { next?: { tags: string[] } }
    expect(read.next?.tags).toEqual(['quillet', 'quillet:search/main', 'quillet:search:search/main'])
    expect(calls[1].init.cache).toBe('no-store')
    expect((calls[1].init as { next?: unknown }).next).toBeUndefined()
  })
})
```

Append the three names to `test/exports.test.ts`'s core list: `'headingSlug'`, `'headingSlugs'`, and — since `search` is a method rather than an export — assert on the client instead, beside whatever that file already checks about `createClient`.

- [ ] **Step 7: Run them and watch them fail**

```bash
npm test
```
Expected: FAIL — `q.search is not a function`.

- [ ] **Step 8: Write `search()` and the types**

`src/core/types.ts` — append, with the note `ResolvedMeta` already carries:

```ts
/**
 * Search's three shapes, hand-written ahead of the wire.
 *
 * The same note `ResolvedMeta['preview']` carries: the CMS's delivery search
 * task has not yet landed in the `openapi.json` this package syncs against, so
 * `Schemas['SearchHit']` does not exist. Once it has and `npm run api:sync`
 * has been run again, these become `Schemas['SearchHit']` and
 * `Schemas['SearchResult']` — safe to swap, not required to.
 */
export interface SearchOptions {
  locale?: string
  /** A slash-terminated folder path; only documents under it. */
  prefix?: string
  /** Every tag a document must carry. */
  tags?: string[]
  /** 1–50, default 10. */
  limit?: number
  /** 0-based; `offset + limit` may not exceed 200. */
  offset?: number
}

export interface SearchHit {
  key: string
  title: string
  /** Null on a hit about the page as a whole — and `anchor` is null with it. */
  heading: string | null
  /** The fragment to append to the page's URL, or null. */
  anchor: string | null
  /** Plain text. Mark the terms yourself; only you know how your page tokenises. */
  snippet: string
  /** Comparable within one answer and meaningless across two. */
  score: number
  locale: string
  /** Set when the hit came from the project's default locale instead. */
  fallbackLocale?: string
}

export interface SearchResult {
  hits: SearchHit[]
  /** The size of the 200-entry window, not of the whole match set. */
  total: number
  _meta: { q: string; locale: string; limit: number; offset: number }
}
```

`src/core/client.ts` — the import, the interface method and the implementation:

```ts
import type {
  Document,
  FolderMeta,
  FolderNode,
  Listing,
  ListingItem,
  QuilletConfig,
  SearchOptions,
  SearchResult,
} from './types.js'
```
```ts
export interface QuilletClient {
  readonly config: QuilletConfig
  readonly fetch: typeof fetch
  get<T = unknown>(key: string, options?: GetOptions): Promise<Document<T>>
  list(prefix?: string, options?: ListOptions): Promise<Listing>
  search(q: string, options?: SearchOptions): Promise<SearchResult>
  walk<T = unknown>(prefix?: string, options?: WalkOptions): AsyncIterable<WalkEntry<T>>
  tree(prefix?: string, options?: ListOptions): Promise<FolderNode>
  invalidate(key?: string): void
  readonly assets: { url: typeof assetUrl; signedUrl: typeof signedUrl; srcset: typeof srcset }
}
```

and, after `list`:

```ts
  /**
   * Which published pages answer a question, and where in each page.
   *
   * It takes **no `at` and no `preview`**: the API refuses both — there is no
   * draft in the index, and it stores one state, the present — and offering an
   * option whose only outcome is a 422 is offering a mistake.
   *
   * Cacheable like a listing, under its URL, which carries every parameter
   * that changes the answer.
   */
  async function search(q: string, options: SearchOptions = {}): Promise<SearchResult> {
    if (options.prefix !== undefined) assertPrefix(options.prefix)
    const url = deliveryUrl(config, '/search', {
      q,
      locale: options.locale ?? config.locale,
      prefix: options.prefix || undefined,
      tags: options.tags?.join(','),
      limit: options.limit,
      offset: options.offset,
    })
    return read<SearchResult>(url, true)
  }
```

and the returned object:

```ts
    get,
    list,
    search,
    walk,
```

> `deliveryUrl` drops an `undefined` or `''` value, so an unset `prefix`, `tags`, `limit` or `offset` never reaches the query string — and `offset: 0` is dropped too, which is the API's own default and so changes no answer.

`src/core/index.ts` — the new exports:

```ts
export { headingSlug, headingSlugs, renderMarkdown } from './markdown.js'
export type { MarkdownOptions } from './markdown.js'
```
```ts
export type {
  Asset,
  AssetVariants,
  AssetsConfig,
  Document,
  DocumentType,
  Folder,
  FolderMeta,
  FolderNode,
  InlinedAsset,
  Listing,
  ListingItem,
  QuilletConfig,
  ResolvedDocument,
  ResolvedMeta,
  SearchHit,
  SearchOptions,
  SearchResult,
  Transport,
} from './types.js'
```

`src/next/index.ts` — the third route:

```ts
interface Routes {
  content: string
  list: string
  search: string
}
```
```ts
function routesFor(project: string, env: string): Routes {
  const root = `/d/v1/${project}/${env}`
  return { content: `${root}/content/`, list: `${root}/list`, search: `${root}/search` }
}
```
```ts
/** A document read, a listing or a search — the three answers worth storing, and the three that are JSON. */
function isRead(url: URL, routes: Routes): boolean {
  return (
    url.pathname.startsWith(routes.content) ||
    url.pathname === routes.list ||
    url.pathname === routes.search
  )
}
```
```ts
export function tagsFor(url: URL, project: string, env: string): string[] {
  const base = ['quillet', `quillet:${project}/${env}`]
  const routes = routesFor(project, env)
  if (url.pathname.startsWith(routes.content))
    return [...base, `quillet:${decodeURIComponent(url.pathname.slice(routes.content.length))}`]
  if (url.pathname === routes.list)
    return [...base, `quillet:list:${url.searchParams.get('prefix') ?? ''}`]
  // One tag for *every* query rather than one per query string: the queries are
  // unbounded and a site cannot enumerate them to revalidate, while what
  // invalidates all of them is the same event. A site's webhook endpoint calls
  // `revalidateTag('quillet:search:<project>/<env>')` on any
  // `content.published`, `content.unpublished` or `content.deleted` envelope.
  if (url.pathname === routes.search) return [...base, `quillet:search:${project}/${env}`]
  return base
}
```

- [ ] **Step 9: Run everything, typecheck and build**

```bash
npm test && npm run typecheck && npm run build && npm run lint
```
Expected: PASS.

- [ ] **Step 10: The README, then commit and open the PR**

Add a `search()` section to `README.md` beside `list()`, covering: the options, that `heading` and `anchor` are null together, that the snippet is plain text and the site marks it, that scores are comparable within one answer only, that paging stops at 200, that there is no fuzzy or prefix matching, and that a project with search off answers 404. Add `headingSlug`/`headingSlugs` and `renderMarkdown(md, { headingIds: true })` to the Markdown section, saying in one line that the id and the CMS's `anchor` are the same string by construction.

```bash
git add -A
git commit -m "feat: search published content, and render the anchors it points at

search() is the delivery API's new route, cached like a listing and tagged once
for every query — the queries are unbounded and what invalidates them is one
event. headingSlug is the algorithm the CMS indexes with, committed here with
the same test vector, so a hit's anchor is a fragment the rendered page has;
renderMarkdown emits those ids only when asked, so no existing consumer's HTML
moves."
gh pr create --fill --base main
```

Do **not** merge it from this task; the review gate is the plan's, and the documentation site's plan is what waits on the merge.

---

### Task 7: The documentation, the spec confirmations and the final verification

**Files:**
- Modify: `README.md`, `docs/feature-status.md`, `docs/superpowers/specs/2026-09-21-quillet-delivery-search-design.md`
- Test: every suite

- [ ] **Step 1: The README**

Add to the delivery API section, after the `list` paragraph:

```markdown
`GET /d/v1/:project/:env/search?q=…` answers the published pages that answer a
question, best first. Each hit names the document, the heading the answer was
found under and that heading's `anchor`, with a plain-text `snippet` around the
match — so a site links straight to the place rather than to the page, and marks
the terms itself. `prefix` and `tags` filter as they do on `list`; `limit` and
`offset` reach the first 200 results and no further. A locale with nothing
published for a key is answered from the project's default locale, and that hit
carries `fallbackLocale`. Only published content is ever searched: `preview` and
`at` are refused.

A document is searchable unless its own **Searchable** setting says otherwise,
or the published `_index` of a folder above it does — a folder's setting takes
effect when that `_index` is published, exactly as its `defaultSchema` does, and
a document's own setting takes effect as soon as it is saved. A whole project
can be switched off in **Settings › Project**, which deletes its index; turning
it back on rebuilds it. **Rebuild search index** there is the repair for the one
thing the index cannot fix by itself — a crash between a publish and the index
write — and is allowed five times an hour per environment.
```

and to the SDK section:

```markdown
`@quillet/sdk` gains `q.search('promotion', { prefix: 'docs/', limit: 10 })`,
`headingSlug`/`headingSlugs`, and `renderMarkdown(md, { headingIds: true })` —
which puts on each `h2` and `h3` the very `id` a hit's `anchor` names.
```

- [ ] **Step 2: The feature status**

`docs/feature-status.md` — the last row (`MCP, additional SDKs, advanced search`) becomes three, because half of "advanced search" has shipped. The columns are `Feature | Outcome for the user | API | Dashboard | Specification | Evidence | Remaining`:

```markdown
| Delivery-side content search | Ask a site's content a question in words and be told which published pages answer it, and where | implemented | implemented | [Delivery search design](superpowers/specs/2026-09-21-quillet-delivery-search-design.md) | `apps/api/test/search.e2e-spec.ts`, `search-reindex.e2e-spec.ts`, `search-listener.e2e-spec.ts`, `search-index.spec.ts`, `search-extract.spec.ts`, `search-heading-slug.spec.ts`, `search-language.spec.ts`, `search-snippet.spec.ts`, `search-merge.spec.ts`, `openapi.spec.ts`, `views.e2e-spec.ts`; `apps/dashboard/test/settings/search.test.tsx`; `quillet-js` `test/core/client.test.ts`, `test/core/markdown.test.ts`, `test/next/index.test.ts` | No fuzzy and no prefix matching; no deep paging past 200; references are not inlined; a missed event needs a rebuild |
| Dashboard content search | Find a document you are working on, drafts and all | deferred | deferred | [Delivery search design §1](superpowers/specs/2026-09-21-quillet-delivery-search-design.md) | — | Slice 4's internal half: drafts, titles, keys and every locale an editor can see, behind a session rather than a delivery key — a different index with a different security model |
| MCP, additional SDKs | Broader integrations | deferred | deferred | [Feature review, stage 4](reviews/2026-09-15-feature-review.md) | — | Reassess against usage |
```

- [ ] **Step 3: The spec's confirmations**

Append a section to `docs/superpowers/specs/2026-09-21-quillet-delivery-search-design.md`, after §15:

```markdown
## 16. Confirmed at implementation

Rulings made while building this, each one a place the design left a choice open.

- **The document entry carries each section's *heading* as well as its body.** §4.1 said "every section concatenated"; the headings are in it too, so a query whose terms straddle a heading and the paragraph under it (`"promotion environment"`) matches the page. The section entries are unchanged, and the heading is still separately weighted there.
- **A rebuild sweeps by `updatedAt`, not by the `(key, locale)` pairs it wrote.** §5.5 described collecting the pairs; the pass instead records the instant it started and deletes every entry of the environment older than it, which is exactly "what this pass did not write" in one bounded query rather than a set proportional to the environment held in memory. `SearchEntry` therefore writes `updatedAt` by hand and has Mongoose's `timestamps` off.
- **`SearchIndexService.indexDocument` returns quietly when the project has search off** rather than deleting first. The toggle's own handler has already dropped the project's entries, and a `deleteMany` per publish to confirm it would be a round trip to learn nothing. A missed toggle-off is what §5.5 exists for.
- **`DeliveryCacheService` moved into `DeliveryCacheModule`.** Both listeners bump the same generation, and `SearchModule` reaching it through `DeliveryModule` would have put the public controllers in its import graph. The split is `PreviewCoreModule`'s.
- **The dashboard's Rebuild button rebuilds the project's *default* environment**, and says which one on screen. The route is per environment because the index is; §9 asked for one button, and the default environment is the one a site is almost always reading.
- **`renderMarkdown`'s `headingIds` puts the id on *after* sanitising**, because the sanitizer's schema decides which attributes survive. The default pipeline is byte-identical to the one before this slice, which the SDK's test asserts directly.
```

Plus anything a task recorded in its own commit; each of those should already be a sentence edited into the section it belongs to, and this list is the index of them.

- [ ] **Step 4: The full verification**

Two Jest runs must never overlap, so these are sequential and each one's output is read before the next is started.

```bash
cd ~/projects/Quillet/quillet-cms && source ~/.nvm/nvm.sh && nvm use 26 && docker compose up -d
npm test -w apps/api
npm test -w apps/dashboard
npm run lint
npm run openapi && git diff --exit-code openapi.json
npm run api:types && git diff --exit-code apps/dashboard/src/api/schema.d.ts
npm run build -w apps/api
npm run build -w apps/dashboard
```
Expected: every one of them clean, and both `git diff --exit-code` silent — which is what proves the committed contract and the generated client were regenerated in the task that changed them rather than left behind.

Then the Playwright slice that touches the settings page. It is the one command that needs port 3000 free, so **stop nothing** — run it only if :3000 is not in use, and otherwise say so in the review rather than killing the dev server somebody else is using:

```bash
lsof -i :3000 >/dev/null && echo 'port 3000 busy — skip the e2e and say so' || npm run e2e -w apps/dashboard -- settings
```

And the SDK, in its own checkout:

```bash
cd ~/projects/Quillet/quillet-js && npm test && npm run typecheck && npm run build && npm run lint
```

- [ ] **Step 5: Commit**

```bash
cd ~/projects/Quillet/quillet-cms
git add README.md docs
git commit -m "docs: say what search does, and what it cannot do

The delivery route, the two settings that hide a page from it and when each
takes effect, and the rebuild. The feature-status row splits, because slice 4's
external half is done and its internal half is not."
```

- [ ] **Step 6: Hand off**

The branch is complete. Report to the reviewer:
1. `feat/delivery-search` in `quillet-cms`, seven commits, **not pushed**.
2. `feat/search` in `quillet-js`, one commit, **pushed with a PR open** — it merges before the documentation site's plan runs.
3. The known limits this slice ships with, from §13: no fuzzy and no prefix matching (a real regression for the documentation site's current search box), stems rather than terms in a snippet, no deep paging past 200, references not inlined, and no self-healing without a rebuild.
