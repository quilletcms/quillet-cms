# Quillet File Storage — Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The dashboard half of the file storage design (spec §9, in full): a **Media** section per project — a paged, searchable, type-filtered grid or list of a project's assets with an upload queue that reports progress and places every refusal under the file it is about — a **detail sheet** (preview, name and alt text, size and dimensions, copy URL, Used by across every environment, a delete the referrers gate), an **asset picker** dialog shared by the form view and the JSON view, `image`/`file` form fields generated from `x-quillet.widget`, and an "Insert file…" affordance that writes `{ "$asset": "<id>" }` into the JSON view.

**Architecture:** The API plan ships §5 (management routes), §6 (delivery bytes and `$asset` resolution) and §8 (the three `x-quillet` keys and the target checks) first; this plan starts by regenerating `src/api/schema.d.ts` from the merged `openapi.json` and consumes exactly those contracts. One hook file (`src/api/hooks/assets.ts`) and one transport module (`src/api/upload.ts`, `XMLHttpRequest` for upload progress, answered through the same `toApiError` as every other request) carry the contract; the msw double gains an in-memory asset store that sniffs real bytes, dedups by `sha256`, enforces the cap and the quota, pages by keyset and answers the delivery route, so every screen is tested against the API's own status codes and sentences. The Media page is a route beside `schemas`; the upload queue, the sheet and the picker are components under `src/components/media/`; the form field is a new `kind: 'asset'` in `simple-schema.ts` rendered by `LeafField` exactly as `ref-field` renders a reference. Nothing new is installed.

**Tech Stack:** Node 26; Vite 8 + React 19 + TanStack Router (file-based) + TanStack Query 5 + Tailwind 4 + shadcn (Radix) + react-hook-form + zod 4 + CodeMirror 6 + `@cfworker/json-schema`; Vitest 5 + Testing Library + msw 2; Playwright 1.63 + `@axe-core/playwright`; TypeScript 6.0.3. No new dependency: uploads use `XMLHttpRequest` + `FormData`; the e2e fixtures are generated once with the API's own `sharp`.

**Spec:** `docs/superpowers/specs/2026-09-12-quillet-file-storage-design.md` — **§9 is binding and this plan implements all of it**; §5 (management API), §6 (delivery), §8 (schemas and types) are consumed exactly as written; §11 names the dashboard tests. The v1 spec `docs/superpowers/specs/2026-09-09-quillet-cms-design.md` §9.1–§9.5 supplies the form contract, the four states, the accessibility bar and the verification rule. Prior rulings this plan must not contradict: `docs/superpowers/plans/2026-09-10-quillet-v1-dashboard-rulings.md` and `docs/superpowers/plans/2026-09-11-quillet-components-dashboard-rulings.md` (R1, R4, R18: the reference picker's shape, `ApiError.usedBy`, references queried only when an action reaches for them).

## Global Constraints

- **Repo/branch:** `quillet-cms`, branch `feat/file-storage-dashboard` cut from `main` **after the file-storage API plan has merged**. Nothing here is startable before that: the first step regenerates types from the merged contract and stops if `AssetView` is not in it.
- **Node 26.** Every command in this plan runs after `source ~/.nvm/nvm.sh && nvm use 26`.
- **Consumes (from the API plan — exact contract, already merged; spec §5, §6, §8):**
  - `POST /api/v1/projects/{project}/assets` — `multipart/form-data`, one part `file`, optional text part `alt`. **201** `AssetView` on a new upload; **200** `AssetView` (the existing record, unchanged) when the project already holds the same `sha256`. Refusals: **413** `{ error: 'payload_too_large', message: 'Files may be at most 25 MB.' }`; **422** `fields.file` with one of `Choose a file.` / `This file type is not recognised.` / `Files of type "application/x-msdownload" are not allowed.` / `Images may be at most 50 megapixels.` / `This image could not be read.` / `This SVG contains scripts, event handlers or external references; remove them first.`; **422** `fields._form`: `Upload one file per request.`; **409** `{ error: 'quota_exceeded', message: 'This project has used 4.9 GB of its 5 GB; delete something first.', usedBytes, quotaBytes }`; **429** `rate_limited` with `Retry-After`. 413 and 409 carry no `fields`.
  - `GET /api/v1/projects/{project}/assets?q=&mime=&limit=&cursor=` → `{ items: AssetView[], nextCursor: string | null, usage: { bytes: number, quotaBytes: number | null } }`. Keyset `(createdAt desc, _id desc)`; `limit` 1–100 default 50; `q` case-insensitive substring of `name`, ≤ 100 chars; `mime` a full type or a family (`image/*`), repeatable up to 20, OR-ed; a bad `mime` is 422 `mime`: `Use a type like image/png, or a family like image/*.`; a bad cursor is 422 `cursor`: `Use the cursor from the previous page, or leave it out to start again.`
  - `GET …/assets/{id}` → `AssetView`; 404 `{ error: 'not_found', message: 'No such asset.' }`.
  - `PATCH …/assets/{id}` `{ name?: string, alt?: string | null }` → `AssetView`; 422 `name`: `Enter a name.` / `Use at most 200 characters.`; 422 `alt`: `Use at most 500 characters.`
  - `DELETE …/assets/{id}` → 204; **409** `{ error: 'in_use', message: 'This file is used by documents; remove it from them first.', usedBy: [{ env, key, locale }] }` (first 50, sorted by `env` then `key`).
  - `GET …/assets/{id}/references` → `{ usedBy: [{ env, key, locale, path }] }`, ≤ 200, sorted by `env`, `key`, `locale`, `path`.
  - `AssetView` (§5.1): `{ id, name, mime, size, sha256, width, height, animated, alt, url, variants: { widths: number[], formats: string[] } | null, createdBy, createdAt, updatedAt }`. `variants` is `null` for SVG, animated GIF and non-images; `url` is the public delivery address `…/d/v1/{project}/assets/{id}`, and `?w=<width>&f=<format>` on it is a variant (§6.1, §7.1) — `w` only from `variants.widths`, `f` one of `variants.formats`.
  - `ProjectView.limits: { assetMaxBytes: number }` (§5.6) — the only change to an existing view.
  - `x-quillet` (§8.2): `widget: 'image' | 'file'` on an `object` property; `accept: string[]` (1–20 entries, each `^[a-z]+/(\*|[a-z0-9.+-]+)$`); `maxBytes: integer ≥ 1`. The API's target checks on save (§8.3) answer 422 `content.<path>` with `No asset "b7k2…".` / `"logo.pdf" is not an image.` / `"logo.pdf" is not one of: image/png, image/svg+xml.` / `"hero.png" is 30 MB; this field allows at most 10 MB.`, which the existing problems list and form placement already render word for word.
  - Delivery (§6.1) is public and keyless: an `<img src={url}>` needs no header, and the wildcard CORS on `/d/v1` lets a `fetch` read it.
- **Regenerate types first.** `npm run openapi` at the root (API → `openapi.json`), then `npm run api:types` (→ `apps/dashboard/src/api/schema.d.ts`). Both in Task 1 step 1; every type below is read from the regenerated file — by **path** (`paths['/api/v1/projects/{project}/assets']['get']…`) where the API plan's schema names are not pinned by the spec, by name (`components['schemas']['AssetView']`, `ProjectView`) where they are.
- **No new dependency.** Uploads are `XMLHttpRequest` + `FormData`: §9.2 requires per-file progress, and only `XMLHttpRequest` reports upload progress — so the transport is XHR, decided here and not revisited. Were a dependency ever added, its version is checked with `npm view <pkg> version` in the same step and pinned as `^<that version>`; never a remembered number.
- **Form contract (§9.2/§9.3):** every input goes through `Field`/`FieldLayout` (label → help → control → error, `aria-describedby`/`aria-invalid` wired); a validation error sits under the input that caused it; only page-level problems go in a `Banner`; destructive confirmations name the exact target through `ConfirmDialog`; no toasts for actionable errors. An upload refusal — `fields.file`, a 413's `message`, a 409 `quota_exceeded`'s `message` — sits under the file's own row in the queue, because that row is the input it is about.
- **Four states on every screen** — loading, empty, error, populated — exercised deliberately in tests (§9.2, §9.5); the Media page, the sheet's Used by, the picker and the form field each have all four. `RouteStatusPage` for route-level states.
- **Accessibility (§9.4):** keyboard reachable throughout, visible focus rings, labels tied to controls, errors announced via `aria-live`/`role=alert`, colour never the sole carrier. The picker's grid is a `listbox` of `option`s with full keyboard support (arrows, Home/End, Enter, Escape) and a pointer "Choose"; drag-and-drop always has a button equivalent ("Upload files" / "Upload"); the grid/list toggle is a `radiogroup`; the upload panel is a polite live region and every refusal is `role="alert"`. axe clean (`wcag2a`, `wcag2aa`) on every new screen in every state at **1280** and **1024**, and no horizontal scrollbar at 1024.
- **Copy is specific and free of jargon.** Every user-visible string in this plan is written out verbatim, most of them straight from spec §9; none is to be improvised at implementation time.
- **Sizes are 1024-based**, formatted by one `formatBytes` (Task 1): `25 MB` for 26214400, `4.9 GB`, `5 GB`, `471 KB`. The pre-flight cap sentence has to be *the API's own* sentence for the same number (§9.2: "Files may be at most 25 MB." for `ASSET_MAX_BYTES=25mb`, which the `bytes` package reads as 25 × 1024²), and one formatter is the only way the browser and the server can agree.
- **msw double extended for every new route** with the API's exact status codes and sentences (Task 1); tests that need a state the double cannot reach on its own arrange it through `state` or `server.use`, never by loosening the double.
- **e2e uploads use real files** from `apps/dashboard/e2e/fixtures/` — `one.png` (320×180), `photo.jpg` (2400×1350), `logo.svg`, `note.pdf`, `not-an-image.png` (an executable header renamed) — committed in Task 6; the oversize file is generated on the fly in the test. `e2e/api.env` gains `ASSET_DISK_ROOT=../../.e2e-assets`, gitignored and emptied by `global-setup.ts` under the same name guard as the database.
- **Prettier** as configured (`npm run format:check` at the root is part of `npm run lint`).
- **Verification per task:** `npm test -w apps/dashboard` and `npm run lint` (root). Tasks that touch e2e additionally run `npm run e2e -w apps/dashboard` — before which: `docker compose up -d`, and **kill anything already listening on :3000 or :5173** (`lsof -ti tcp:3000 -ti tcp:5173 | xargs -r kill`), because Playwright's `reuseExistingServer` will otherwise run the suite against a server nobody configured.
- **Commits:** conventional prefix, imperative subject, and a body saying *why*. **No AI/Claude attribution, no `Co-Authored-By`, no session trailers — ever.**

---

## File Structure

```
apps/dashboard/src/api/schema.d.ts                       regenerated from the merged openapi.json
apps/dashboard/src/api/keys.ts                           qk.assets / qk.asset / qk.assetReferences
apps/dashboard/src/api/errors.ts                         usedBy entries keep `env`; assetInUseMessage
apps/dashboard/src/api/upload.ts                         NEW — uploadFile: XMLHttpRequest with progress, answered as a Response
apps/dashboard/src/api/hooks/assets.ts                   NEW — assetsQuery/useAssets (paged), useAsset, useUpdateAsset, useDeleteAsset,
                                                               useAssetReferences, useUploadAsset, useAssetMaxBytes, variantUrl
apps/dashboard/src/lib/format-bytes.ts                   NEW — formatBytes (1024-based, one formatter for every sentence)
apps/dashboard/src/lib/mime.ts                           NEW — TYPE_FILTERS, familyOf, describeAccept, extensionOf
apps/dashboard/src/components/shell/project-nav.tsx      Media between Documents and Schemas, Image icon
apps/dashboard/src/routes/_app/p.$project/media.tsx      NEW — the Media page (§9.1)
apps/dashboard/src/components/media/asset-grid.tsx       NEW — the tiles (list/listitem/button), Load more
apps/dashboard/src/components/media/asset-table.tsx      NEW — the list view (table)
apps/dashboard/src/components/media/asset-tile.tsx       NEW — preview/icon + name + meta, shared by grid and picker
apps/dashboard/src/components/media/layout-toggle.tsx    NEW — radiogroup, remembered per project
apps/dashboard/src/components/media/use-layout-choice.ts NEW — the guarded localStorage read/write
apps/dashboard/src/components/media/use-upload-queue.ts  NEW — the queue: two at a time, pre-flight cap, per-row state (§9.2)
apps/dashboard/src/components/media/upload-panel.tsx     NEW — the rows, progress bars, alerts, live region
apps/dashboard/src/components/media/drop-zone.tsx        NEW — the page/dialog as a drop target, "Drop to upload"
apps/dashboard/src/components/media/asset-sheet.tsx      NEW — the detail sheet (§9.3)
apps/dashboard/src/components/media/asset-preview.tsx    NEW — image/pdf/video/audio/none
apps/dashboard/src/components/media/asset-details-form.tsx NEW — Name + Alt text through useApiForm
apps/dashboard/src/components/media/asset-used-by.tsx    NEW — four states, rows with env, capped at 50
apps/dashboard/src/components/media/use-asset-referrers.ts NEW — count/blocked/reason/refusal for the delete gate
apps/dashboard/src/components/media/delete-asset.tsx     NEW — ConfirmDialog, 409 in_use shown with the documents named
apps/dashboard/src/components/media/asset-picker.tsx     NEW — the dialog: search, type, listbox grid, Choose, Upload (§9.4)
apps/dashboard/src/lib/schema-form/simple-schema.ts      kind: 'asset' (widget, accept, maxBytes)
apps/dashboard/src/components/schema-form/asset-field.tsx NEW — the form field (§9.5)
apps/dashboard/src/components/schema-form/leaf-field.tsx  routes kind 'asset' to AssetField
apps/dashboard/src/components/editor/json-editor.tsx     JsonEditorApi.insertText; `tools` slot in the toolbar
apps/dashboard/src/components/editor/document-body.tsx   passes `tools` through
apps/dashboard/src/components/editor/insert-asset-button.tsx NEW — "Insert file…" (§9.6)
apps/dashboard/src/components/editor/document-editor.tsx renders the button for a json document
apps/dashboard/test/msw/{fixtures,state,handlers}.ts     the asset double: store, sniff, dedup, cap, quota, paging, references, delivery bytes
apps/dashboard/test/{api,lib,media,schema-form,routes}/… the unit suites named per task
apps/dashboard/e2e/fixtures/{one.png,photo.jpg,logo.svg,note.pdf,not-an-image.png}
apps/dashboard/e2e/{media.spec,component-states.spec,a11y.spec,global-setup}.ts, e2e/api.env, .gitignore
README.md                                                the dashboard section and the verification table
```

---

### Task 1: Consume the contract — types, the asset double, the hooks and the upload transport

**Files:**
- Modify: `openapi.json` (regenerated), `apps/dashboard/src/api/schema.d.ts` (regenerated)
- Modify: `src/api/keys.ts`, `src/api/errors.ts`
- Create: `src/api/upload.ts`, `src/api/hooks/assets.ts`, `src/lib/format-bytes.ts`, `src/lib/mime.ts`
- Modify: `test/msw/{fixtures,state,handlers}.ts`
- Test: `test/lib/format-bytes.test.ts`, `test/lib/mime.test.ts`, `test/api/errors.test.ts`, `test/api/upload.test.ts`, `test/api/assets.test.ts`

**Interfaces:**
- Produces: `formatBytes(bytes: number): string` — `0 B`, `471 KB`, `25 MB`, `4.9 GB`, `5 GB` (1024-based; whole numbers for B and KB, one decimal for MB and above with a trailing `.0` dropped).
- Produces: `TYPE_FILTERS: readonly { value: TypeFilter; label: string; mime: string | undefined }[]` with `TypeFilter = 'all' | 'image' | 'document' | 'video' | 'audio' | 'font'`; `familyOf(mime: string): TypeFilter`; `extensionOf(asset: { name: string; mime: string }): string` (upper-case, `JPG`, `PDF`, `SVG`, `WOFF2`); `describeAccept(widget: 'image' | 'file', accept: string[] | undefined, maxBytes: number | undefined): string` — the sentence under the picker's search.
- Produces: `uploadFile(url: string, form: FormData, options: { onProgress?: (loaded: number, total: number) => void; signal?: AbortSignal; xhr?: () => XMLHttpRequest }): Promise<Response>` — resolves with a `Response` for *every* HTTP status (the caller decides), rejects with a `TypeError('Network request failed')` on a network failure and with a `DOMException('Aborted', 'AbortError')` on abort.
- Produces, in `src/api/hooks/assets.ts`:
  - `type AssetView = components['schemas']['AssetView']`, `type AssetPage = paths['/api/v1/projects/{project}/assets']['get']['responses'][200]['content']['application/json']`, `type AssetReferences = paths['/api/v1/projects/{project}/assets/{id}/references']['get']['responses'][200]['content']['application/json']`, `type AssetUse = AssetReferences['usedBy'][number]` (`{ env, key, locale, path }`), all exported.
  - `interface AssetFilters { q?: string; mime?: string[] }`; `assetsQuery(slug, filters)` — an infinite query keyed `qk.assets(slug, filters)`, `limit: 50`; `useAssets(slug, filters) → { items: AssetView[]; usage: AssetPage['usage'] | null; hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => void; isPending: boolean; isError: boolean; error: unknown; refetch: () => void }` — **not** drained: the Media page pages with "Load more".
  - `assetQuery(slug, id)`, `useAsset(slug, id, { enabled?, placeholderData? })`.
  - `useUpdateAsset(slug)` — mutation `({ id, body: { name?: string; alt?: string | null } }) → AssetView`; writes `qk.asset` and invalidates `['assets', slug]`.
  - `useDeleteAsset(slug)` — mutation `(id: string) → void`; removes `qk.asset`, invalidates `['assets', slug]` and `['asset-references', slug]`.
  - `assetReferencesQuery(slug, id)`, `useAssetReferences(slug, id, { enabled? })`.
  - `useUploadAsset(slug)` — mutation `({ file, alt?, onProgress?, signal? }) → { asset: AssetView; existed: boolean }` (`existed` is a 200 rather than a 201); invalidates `['assets', slug]` on success.
  - `useAssetMaxBytes(slug): number | undefined` — `ProjectView.limits.assetMaxBytes` off the cached project (`undefined` until it has loaded).
  - `variantUrl(asset: AssetView, width: number, format: 'webp' | 'avif' | 'jpeg' | 'png'): string` — `${url}?w=<w>&f=<f>` where `w` is the largest of `variants.widths` that is `≤ width` (or the smallest when none is), and the plain `url` when `variants` is `null`, has no widths, or lacks the format.
- Produces: `ApiError.usedBy` entries are `{ key: string; locale: string; env?: string }`; `assetInUseMessage(error: unknown): string` — the API's sentence followed by the referrers as `main · landing/spring`, five then `and N more`.
- Produces, in the double: `state.assets: StoredAsset[]` (`AssetView` plus `bytes`), `state.assetBytes: number`, `state.quotaBytes: number | null` (5 GB), `state.assetMaxBytes: number` (25 MB, echoed as `ProjectView.limits.assetMaxBytes`), `state.uploadsUntilRateLimited: number | null`; `fx.assetView(overrides)`, `fx.storedAsset(overrides)`, `fx.pngBytes`, `fx.pngBytes2x2`, `fx.pdfBytes`; `assetId(seed)`; the handlers for all six management routes and `GET /d/v1/:project/assets/:id`.

- [ ] **Step 1: Regenerate the contract**

```bash
source ~/.nvm/nvm.sh && nvm use 26
npm run openapi          # apps/api → openapi.json
npm run api:types        # openapi.json → apps/dashboard/src/api/schema.d.ts
grep -c "AssetView" apps/dashboard/src/api/schema.d.ts
grep -n "assetMaxBytes" apps/dashboard/src/api/schema.d.ts
grep -n '"/api/v1/projects/{project}/assets' openapi.json
grep -n '"/d/v1/{project}/assets/{id}"' openapi.json
```

Expected: `AssetView` present, `limits.assetMaxBytes` on `ProjectView`, the three management paths (`/assets`, `/assets/{id}`, `/assets/{id}/references`) and `/d/v1/{project}/assets/{id}` in `openapi.json`. If any of those is missing, the API plan is not merged — stop.

- [ ] **Step 2: RED — `formatBytes`, the mime helpers and `usedBy.env`**

`test/lib/format-bytes.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { formatBytes } from '@/lib/format-bytes'

describe('formatBytes', () => {
  it.each([
    [0, '0 B'],
    [999, '999 B'],
    [1024, '1 KB'],
    [482113, '471 KB'],
    [26214400, '25 MB'],
    [10 * 1024 * 1024, '10 MB'],
    [31457280, '30 MB'],
    [Math.round(1.2 * 1024 ** 3), '1.2 GB'],
    [5 * 1024 ** 3, '5 GB'],
    [Math.round(4.9 * 1024 ** 3), '4.9 GB'],
  ])('spells %d as %s, the way the API spells its own limits', (bytes, expected) => {
    expect(formatBytes(bytes)).toBe(expected)
  })
})
```

`test/lib/mime.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { describeAccept, extensionOf, familyOf, TYPE_FILTERS } from '@/lib/mime'

describe('the type filter', () => {
  it('offers the five families of the Media page in order, after "All types"', () => {
    expect(TYPE_FILTERS.map((filter) => filter.label)).toEqual([
      'All types',
      'Images',
      'Documents',
      'Video',
      'Audio',
      'Fonts',
    ])
    expect(TYPE_FILTERS.map((filter) => filter.mime)).toEqual([
      undefined,
      'image/*',
      'application/*',
      'video/*',
      'audio/*',
      'font/*',
    ])
  })

  it.each([
    ['image/svg+xml', 'image'],
    ['application/pdf', 'document'],
    ['video/mp4', 'video'],
    ['audio/mpeg', 'audio'],
    ['font/woff2', 'font'],
    ['text/plain', 'all'],
  ])('files %s under %s', (mime, family) => {
    expect(familyOf(mime)).toBe(family)
  })

  it('names a type by its extension, falling back to the mime subtype', () => {
    expect(extensionOf({ name: 'hero.jpg', mime: 'image/jpeg' })).toBe('JPG')
    expect(extensionOf({ name: 'upload', mime: 'application/pdf' })).toBe('PDF')
    expect(extensionOf({ name: 'logo', mime: 'image/svg+xml' })).toBe('SVG')
    expect(extensionOf({ name: 'x.tar.gz', mime: 'application/gzip' })).toBe('GZ')
  })
})

describe('what the picker says it is showing', () => {
  it.each([
    ['file', undefined, undefined, 'Showing every file in this project.'],
    ['image', undefined, undefined, 'Showing image files.'],
    ['image', ['image/png', 'image/svg+xml'], 10485760, 'Showing PNG and SVG files up to 10 MB.'],
    ['file', ['application/pdf'], undefined, 'Showing PDF files.'],
    ['file', ['image/*', 'video/*'], undefined, 'Showing image and video files.'],
    ['file', ['image/png', 'image/jpeg', 'image/webp'], undefined, 'Showing PNG, JPEG and WEBP files.'],
    ['file', undefined, 2097152, 'Showing every file in this project up to 2 MB.'],
  ] as const)('%s widget, accept %j, maxBytes %s', (widget, accept, maxBytes, sentence) => {
    expect(describeAccept(widget, accept ? [...accept] : undefined, maxBytes)).toBe(sentence)
  })
})
```

`test/api/errors.test.ts` (added to the existing file, importing `assetInUseMessage`):

```ts
it('keeps the environment a referrer lives in, when the envelope names one', async () => {
  const response = new Response(
    JSON.stringify({
      error: 'in_use',
      message: 'This file is used by documents; remove it from them first.',
      usedBy: [
        { env: 'main', key: 'landing/spring', locale: 'en' },
        { env: 'staging', key: 'landing/spring', locale: 'en' },
        { key: 'no/env', locale: 'en' },
      ],
    }),
    { status: 409 },
  )
  const error = await toApiError(response)
  expect(error.usedBy).toEqual([
    { env: 'main', key: 'landing/spring', locale: 'en' },
    { env: 'staging', key: 'landing/spring', locale: 'en' },
    { key: 'no/env', locale: 'en' },
  ])
  expect(assetInUseMessage(error)).toBe(
    'This file is used by documents; remove it from them first. main · landing/spring, staging · landing/spring, no/env.',
  )
})

it('names five referrers and counts the rest', () => {
  const usedBy = Array.from({ length: 7 }, (_, i) => ({ env: 'main', key: `p/${i}`, locale: 'en' }))
  const error = new ApiError(409, 'in_use', 'Used.', {}, usedBy)
  expect(assetInUseMessage(error)).toBe(
    'Used. main · p/0, main · p/1, main · p/2, main · p/3, main · p/4 and 2 more.',
  )
})
```

Run: `npm test -w apps/dashboard -- test/lib/format-bytes test/lib/mime test/api/errors` — FAIL (modules missing; `env` dropped by `readUsedBy`; `assetInUseMessage` not exported).

- [ ] **Step 3: GREEN — `format-bytes.ts`, `mime.ts`, `errors.ts`**

`src/lib/format-bytes.ts`:

```ts
/** The units, each 1024 of the one before — the `bytes` spelling the API's limits are written in. */
const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const

/**
 * A byte count as a person reads one: `471 KB`, `25 MB`, `4.9 GB`.
 *
 * 1024-based, because that is what the API's own sentences are built from:
 * `ASSET_MAX_BYTES=25mb` is 26 214 400 bytes and the 413 says "25 MB", and the
 * pre-flight refusal in the browser has to say the same number the server
 * would — one formatter, or the two disagree by four per cent at every size.
 *
 * Whole numbers below a megabyte, where a decimal is more precision than the
 * eye reads; one decimal from a megabyte up, with `.0` dropped so a limit set
 * as a round number reads as one.
 */
export function formatBytes(bytes: number): string {
  let value = Math.max(0, bytes)
  let unit = 0
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024
    unit += 1
  }
  const text = unit < 2 ? String(Math.round(value)) : value.toFixed(1).replace(/\.0$/, '')
  return `${text} ${UNITS[unit]}`
}
```

`src/lib/mime.ts`:

```ts
import { formatBytes } from './format-bytes'

/** The five families the Media page filters by, and "all". */
export type TypeFilter = 'all' | 'image' | 'document' | 'video' | 'audio' | 'font'

/**
 * The Type select's options (spec §9.1), in the order they are offered. `mime`
 * is what goes on the wire as the listing's `mime=` — a family, so the API's
 * own filter does the work and a page never has to be filtered twice.
 */
export const TYPE_FILTERS: readonly { value: TypeFilter; label: string; mime: string | undefined }[] =
  [
    { value: 'all', label: 'All types', mime: undefined },
    { value: 'image', label: 'Images', mime: 'image/*' },
    { value: 'document', label: 'Documents', mime: 'application/*' },
    { value: 'video', label: 'Video', mime: 'video/*' },
    { value: 'audio', label: 'Audio', mime: 'audio/*' },
    { value: 'font', label: 'Fonts', mime: 'font/*' },
  ]

/** Which family a type belongs to; `all` for one the page has no bucket for. */
export function familyOf(mime: string): TypeFilter {
  const top = mime.split('/')[0]
  if (top === 'image' || top === 'video' || top === 'audio' || top === 'font') return top
  return top === 'application' ? 'document' : 'all'
}

/**
 * What to print on a tile that has no picture: the file's extension, or the
 * mime subtype where the name has none. Upper-case because it is a label, not
 * a word — `PDF`, not `pdf`.
 */
export function extensionOf(asset: { name: string; mime: string }): string {
  const dot = asset.name.lastIndexOf('.')
  if (dot > 0 && dot < asset.name.length - 1) return asset.name.slice(dot + 1).toUpperCase()
  return subtypeWord(asset.mime).toUpperCase()
}

/** `image/svg+xml` → `svg`, `application/pdf` → `pdf`, `font/woff2` → `woff2`. */
function subtypeWord(mime: string): string {
  const subtype = mime.split('/')[1] ?? mime
  return subtype.replace(/\+.*$/, '').replace(/^x-/, '').replace(/^vnd\./, '')
}

/** The plain-words name of a type or a family, for a sentence. */
function typeWord(type: string): string {
  if (type.endsWith('/*')) {
    const family = familyOf(type)
    return family === 'all' ? type.slice(0, -2) : family
  }
  return subtypeWord(type).toUpperCase()
}

/** `a`, `a and b`, `a, b and c`. */
function listWords(words: string[]): string {
  if (words.length <= 1) return words.join('')
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
}

/**
 * The sentence under the picker's search box (spec §9.4): what the dialog is
 * showing, because the schema — not the person — decided the filter.
 */
export function describeAccept(
  widget: 'image' | 'file',
  accept: string[] | undefined,
  maxBytes: number | undefined,
): string {
  const what =
    accept === undefined || accept.length === 0
      ? widget === 'image'
        ? 'image files'
        : 'every file in this project'
      : `${listWords(accept.map(typeWord))} files`
  const cap = maxBytes === undefined ? '' : ` up to ${formatBytes(maxBytes)}`
  return `Showing ${what}${cap}.`
}
```

`src/api/errors.ts` — the `usedBy` entry type becomes `{ key: string; locale: string; env?: string }`, `readUsedBy` keeps `env` when it is a string (`...(typeof env === 'string' ? { env } : {})`), and beside `inUseMessage`:

```ts
/**
 * The same refusal for a file, whose referrers live in more than one
 * environment: each is named as `env · key`, once per document, five then a
 * count — `nameKeys`'s rule with the environment in front, because
 * "landing/spring" alone no longer says which page to open.
 */
export function assetInUseMessage(error: unknown): string {
  if (!isApiError(error)) return copy.somethingWentWrong
  if (error.usedBy.length === 0) return error.message
  const places = [
    ...new Set(error.usedBy.map((use) => (use.env ? `${use.env} · ${use.key}` : use.key))),
  ]
  return `${error.message} ${nameKeys(places)}.`
}
```

Run the three suites — PASS.

- [ ] **Step 4: RED — the transport reports progress and answers as a `Response`**

`test/api/upload.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest'
import { uploadFile } from '@/api/upload'

/**
 * Enough of XMLHttpRequest to drive `uploadFile` by hand: the upload progress
 * events, the status, the headers and the body — the four things the
 * transport reads. msw answers the real thing in the queue's tests; this is
 * the one place progress itself is asserted, because the double never emits
 * it.
 */
class FakeXhr {
  static sent: { method: string; url: string; body: unknown; withCredentials: boolean }[] = []
  static script: { status: number; body: string; headers: string; fail?: 'network' } = {
    status: 201,
    body: '{"id":"x"}',
    headers: 'content-type: application/json\r\n',
  }
  upload = new EventTarget()
  status = 0
  responseText = ''
  withCredentials = false
  private method = ''
  private url = ''
  private listeners = new Map<string, () => void>()
  open(method: string, url: string) {
    this.method = method
    this.url = url
  }
  addEventListener(type: string, listener: () => void) {
    this.listeners.set(type, listener)
  }
  getAllResponseHeaders() {
    return FakeXhr.script.headers
  }
  abort() {
    this.listeners.get('abort')?.()
  }
  send(body: unknown) {
    FakeXhr.sent.push({
      method: this.method,
      url: this.url,
      body,
      withCredentials: this.withCredentials,
    })
    queueMicrotask(() => {
      for (const [loaded, total] of [
        [50, 100],
        [100, 100],
      ]) {
        this.upload.dispatchEvent(
          Object.assign(new Event('progress'), { lengthComputable: true, loaded, total }),
        )
      }
      if (FakeXhr.script.fail === 'network') return this.listeners.get('error')?.()
      this.status = FakeXhr.script.status
      this.responseText = FakeXhr.script.body
      this.listeners.get('load')?.()
    })
  }
}

const xhr = () => new FakeXhr() as unknown as XMLHttpRequest

describe('uploadFile', () => {
  it('posts the form with credentials and reports progress as it goes', async () => {
    const form = new FormData()
    form.append('file', new File(['x'], 'x.png', { type: 'image/png' }))
    const progress = vi.fn()
    const response = await uploadFile('/api/v1/projects/acme/assets', form, {
      onProgress: progress,
      xhr,
    })
    expect(FakeXhr.sent.at(-1)).toMatchObject({ method: 'POST', withCredentials: true, body: form })
    expect(progress.mock.calls).toEqual([
      [50, 100],
      [100, 100],
    ])
    expect(response.status).toBe(201)
    expect(response.headers.get('content-type')).toBe('application/json')
    await expect(response.json()).resolves.toEqual({ id: 'x' })
  })

  it('resolves a refusal as a Response the ApiError reader can parse', async () => {
    FakeXhr.script = {
      status: 413,
      body: '{"error":"payload_too_large","message":"Files may be at most 25 MB."}',
      headers: 'content-type: application/json\r\n',
    }
    const response = await uploadFile('/u', new FormData(), { xhr })
    expect(response.ok).toBe(false)
    expect(response.status).toBe(413)
    await expect(response.json()).resolves.toMatchObject({ error: 'payload_too_large' })
  })

  it('rejects a dropped connection with a TypeError, like fetch does', async () => {
    FakeXhr.script = { status: 0, body: '', headers: '', fail: 'network' }
    await expect(uploadFile('/u', new FormData(), { xhr })).rejects.toBeInstanceOf(TypeError)
  })

  it('aborts through the signal', async () => {
    FakeXhr.script = { status: 201, body: '{}', headers: '' }
    const controller = new AbortController()
    const pending = uploadFile('/u', new FormData(), { xhr, signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })
})
```

Run: `npm test -w apps/dashboard -- test/api/upload` — FAIL, module missing.

- [ ] **Step 5: GREEN — `src/api/upload.ts`**

```ts
/**
 * An upload with progress, which `fetch` cannot do.
 *
 * `fetch` streams a response and says nothing about the request on its way
 * up; `XMLHttpRequest.upload` is the one browser API that reports bytes sent,
 * and a forty-file queue with no bars is a queue somebody cancels (spec §9.2).
 * So this is the one place the dashboard uses XHR — and it answers with a
 * `Response`, so the caller hands a refusal to the same `toApiError` every
 * other request goes through and never learns which transport carried it.
 *
 * Same-origin and cookie-authenticated like `client.ts`: `withCredentials`
 * so the session rides along, no `Content-Type` header because the browser
 * writes the multipart boundary itself, and a URL built on the page's origin.
 */
export interface UploadOptions {
  onProgress?: (loaded: number, total: number) => void
  signal?: AbortSignal
  /** How to get a request object; tests hand in a fake that scripts events. */
  xhr?: () => XMLHttpRequest
}

export function uploadFile(
  url: string,
  form: FormData,
  { onProgress, signal, xhr = () => new XMLHttpRequest() }: UploadOptions = {},
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const request = xhr()
    request.open('POST', url)
    request.withCredentials = true

    request.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded, event.total)
    })
    request.addEventListener('load', () => {
      // A `Response` refuses a status outside 200–599; XHR reports 0 for a
      // connection that never answered, which the `error` handler covers.
      resolve(
        new Response(request.responseText, {
          status: request.status,
          headers: parseHeaders(request.getAllResponseHeaders()),
        }),
      )
    })
    request.addEventListener('error', () => reject(new TypeError('Network request failed')))
    request.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))

    if (signal) {
      if (signal.aborted) {
        request.abort()
        return
      }
      signal.addEventListener('abort', () => request.abort(), { once: true })
    }
    request.send(form)
  })
}

/** `getAllResponseHeaders()` is one CRLF-separated string; `Headers` wants pairs. */
function parseHeaders(raw: string): Headers {
  const headers = new Headers()
  for (const line of raw.trim().split(/[\r\n]+/)) {
    const colon = line.indexOf(':')
    if (colon > 0) headers.append(line.slice(0, colon).trim(), line.slice(colon + 1).trim())
  }
  return headers
}
```

Run: `npm test -w apps/dashboard -- test/api/upload` — PASS.

- [ ] **Step 6: RED — the double and the hooks**

`test/api/assets.test.ts` (the fixtures it imports are written in step 7):

```ts
import { describe, expect, it } from 'vitest'
import { waitFor } from '@testing-library/react'
import { api } from '@/api/client'
import {
  useAssets,
  useDeleteAsset,
  useUpdateAsset,
  useUploadAsset,
  variantUrl,
} from '@/api/hooks/assets'
import { formatBytes } from '@/lib/format-bytes'
import { fx } from '../msw/fixtures'
import { renderHookWithProviders } from '../render'
import { documentId, state } from '../msw/state'

const ASSETS = '/api/v1/projects/{project}/assets'
const ASSET = '/api/v1/projects/{project}/assets/{id}'
const slug = fx.project.slug

/** A multipart upload as the browser sends one, answered by the double. */
async function upload(file: File, alt?: string) {
  const form = new FormData()
  form.append('file', file)
  if (alt !== undefined) form.append('alt', alt)
  const response = await fetch(`${window.location.origin}/api/v1/projects/${slug}/assets`, {
    method: 'POST',
    body: form,
  })
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

const png = () => new File([fx.pngBytes], 'dot.png', { type: 'image/png' })

describe('the asset double', () => {
  it('lists newest first with the project usage, and pages by cursor', async () => {
    for (let i = 0; i < 3; i++) {
      state.assets.push(
        fx.storedAsset({ name: `extra-${i}.png`, createdAt: `2026-09-1${i}T00:00:00.000Z` }),
      )
    }
    const first = (
      await api.GET(ASSETS, { params: { path: { project: slug }, query: { limit: 2 } } })
    ).data!
    expect(first.items).toHaveLength(2)
    expect(first.items[0].name).toBe('extra-2.png')
    expect(first.usage).toEqual({ bytes: state.assetBytes, quotaBytes: state.quotaBytes })
    expect(first.nextCursor).not.toBeNull()

    const second = (
      await api.GET(ASSETS, {
        params: { path: { project: slug }, query: { limit: 2, cursor: first.nextCursor! } },
      })
    ).data!
    expect(second.items[0].name).toBe('extra-0.png')
  })

  it('filters by name and by type family, and refuses a type that is neither', async () => {
    const pdfs = (
      await api.GET(ASSETS, { params: { path: { project: slug }, query: { mime: ['application/*'] } } })
    ).data!
    expect(pdfs.items.map((item) => item.mime)).toEqual(['application/pdf'])

    const named = (
      await api.GET(ASSETS, { params: { path: { project: slug }, query: { q: 'DOT' } } })
    ).data!
    expect(named.items.map((item) => item.name)).toEqual(['dot.png'])

    await expect(
      api.GET(ASSETS, { params: { path: { project: slug }, query: { mime: ['png'] } } }),
    ).rejects.toMatchObject({
      status: 422,
      fields: { mime: 'Use a type like image/png, or a family like image/*.' },
    })
  })

  it('answers 200 for bytes the project already holds and 201 with dimensions for new ones', async () => {
    // The seeded dot.png *is* these bytes: the first upload is already a dedup.
    const again = await upload(new File([fx.pngBytes], 'again.png', { type: 'image/png' }))
    expect(again.status).toBe(200)
    expect(again.body.name).toBe('dot.png')

    const other = await upload(new File([fx.pngBytes2x2], 'two.png', { type: 'image/png' }), 'Two dots')
    expect(other.status).toBe(201)
    expect(other.body).toMatchObject({
      name: 'two.png',
      mime: 'image/png',
      width: 2,
      height: 2,
      alt: 'Two dots',
    })
    expect(state.assets.map((asset) => asset.name)).toContain('two.png')
  })

  it('sniffs the bytes and ignores the declared type and the extension', async () => {
    const exe = await upload(
      new File([new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03])], 'photo.png', { type: 'image/png' }),
    )
    expect(exe.status).toBe(422)
    expect(exe.body).toMatchObject({
      fields: { file: 'Files of type "application/x-msdownload" are not allowed.' },
    })

    const noise = await upload(
      new File([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])], 'noise.png', { type: 'image/png' }),
    )
    expect(noise.body).toMatchObject({ fields: { file: 'This file type is not recognised.' } })

    const scripted = await upload(
      new File(['<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'], 'bad.svg'),
    )
    expect(scripted.body).toMatchObject({
      fields: {
        file: 'This SVG contains scripts, event handlers or external references; remove them first.',
      },
    })
  })

  it('refuses over the cap with 413, over the quota with 409, and too many with 429', async () => {
    state.assetMaxBytes = 4
    const big = await upload(new File([fx.pngBytes2x2], 'big.png'))
    expect(big.status).toBe(413)
    expect(big.body).toEqual({ error: 'payload_too_large', message: 'Files may be at most 4 B.' })

    state.assetMaxBytes = 26214400
    state.quotaBytes = state.assetBytes + 10
    const full = await upload(new File([fx.pngBytes2x2], 'full.png'))
    expect(full.status).toBe(409)
    expect(full.body).toEqual({
      error: 'quota_exceeded',
      message: `This project has used ${formatBytes(state.assetBytes)} of its ${formatBytes(state.quotaBytes)}; delete something first.`,
      usedBytes: state.assetBytes,
      quotaBytes: state.quotaBytes,
    })

    state.quotaBytes = null
    state.uploadsUntilRateLimited = 0
    const limited = await upload(new File([fx.pngBytes2x2], 'later.png'))
    expect(limited.status).toBe(429)
    expect(limited.body).toMatchObject({ error: 'rate_limited' })
  })

  it('patches the name and the alt, refusing an empty name and an over-long alt', async () => {
    const id = state.assets[0].id
    const renamed = (
      await api.PATCH(ASSET, {
        params: { path: { project: slug, id } },
        body: { name: 'renamed.png', alt: null },
      })
    ).data!
    expect(renamed).toMatchObject({ name: 'renamed.png', alt: null })

    await expect(
      api.PATCH(ASSET, { params: { path: { project: slug, id } }, body: { name: '  ' } }),
    ).rejects.toMatchObject({ status: 422, fields: { name: 'Enter a name.' } })
    await expect(
      api.PATCH(ASSET, { params: { path: { project: slug, id } }, body: { alt: 'x'.repeat(501) } }),
    ).rejects.toMatchObject({ status: 422, fields: { alt: 'Use at most 500 characters.' } })
  })

  it('refuses to delete a file a document points at, naming the environment', async () => {
    const id = state.assets[0].id
    state.documents.set(
      documentId('landing/spring', 'en'),
      fx.documentView({ key: 'landing/spring', content: { hero: { $asset: id } } }),
    )
    await expect(
      api.DELETE(ASSET, { params: { path: { project: slug, id } } }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'in_use',
      message: 'This file is used by documents; remove it from them first.',
      usedBy: [{ env: 'main', key: 'landing/spring', locale: 'en' }],
    })
    const references = (
      await api.GET('/api/v1/projects/{project}/assets/{id}/references', {
        params: { path: { project: slug, id } },
      })
    ).data!
    expect(references.usedBy).toEqual([
      { env: 'main', key: 'landing/spring', locale: 'en', path: 'hero' },
    ])

    state.documents.delete(documentId('landing/spring', 'en'))
    await api.DELETE(ASSET, { params: { path: { project: slug, id } } })
    await expect(api.GET(ASSET, { params: { path: { project: slug, id } } })).rejects.toMatchObject({
      status: 404,
      message: 'No such asset.',
    })
  })

  it('serves the bytes publicly with a year of immutable caching', async () => {
    const asset = state.assets[0]
    state.me = null
    const response = await fetch(asset.url)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(response.headers.get('etag')).toBe(`"${asset.sha256}"`)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(fx.pngBytes)
  })
})

describe('the asset hooks', () => {
  it('pages rather than drains, and carries the usage', async () => {
    for (let i = 0; i < 60; i++) state.assets.push(fx.storedAsset({ name: `bulk-${i}.png` }))
    const { result } = renderHookWithProviders(() => useAssets(slug, {}))
    await waitFor(() => expect(result.current.isPending).toBe(false))
    expect(result.current.items).toHaveLength(50)
    expect(result.current.hasNextPage).toBe(true)
    expect(result.current.usage?.quotaBytes).toBe(state.quotaBytes)
    result.current.fetchNextPage()
    await waitFor(() => expect(result.current.items).toHaveLength(62))
    expect(result.current.hasNextPage).toBe(false)
  })

  it('uploads through the transport and says whether the file already existed', async () => {
    const { result } = renderHookWithProviders(() => useUploadAsset(slug))
    const existed = await result.current.mutateAsync({ file: png() })
    expect(existed).toMatchObject({ existed: true, asset: { name: 'dot.png' } })
    const fresh = await result.current.mutateAsync({
      file: new File([fx.pngBytes2x2], 'two.png'),
      alt: 'Two',
    })
    expect(fresh).toMatchObject({ existed: false, asset: { name: 'two.png', alt: 'Two' } })
  })

  it('throws the API error for a refused upload', async () => {
    state.assetMaxBytes = 1
    const { result } = renderHookWithProviders(() => useUploadAsset(slug))
    await expect(result.current.mutateAsync({ file: png() })).rejects.toMatchObject({
      status: 413,
      message: 'Files may be at most 1 B.',
    })
  })

  it('updates and deletes through the cache', async () => {
    const id = state.assets[0].id
    const update = renderHookWithProviders(() => useUpdateAsset(slug))
    await update.result.current.mutateAsync({ id, body: { alt: 'A dot' } })
    expect(update.queryClient.getQueryData(['asset', slug, id])).toMatchObject({ alt: 'A dot' })

    const remove = renderHookWithProviders(() => useDeleteAsset(slug))
    await remove.result.current.mutateAsync(id)
    expect(state.assets.find((asset) => asset.id === id)).toBeUndefined()
  })
})

describe('variantUrl', () => {
  const asset = fx.assetView({
    url: 'http://cms/d/v1/acme/assets/b7k2m9x4q1w8e5r3t6y2u1i8o4',
    width: 2400,
    height: 1350,
    variants: { widths: [320, 640, 960, 1280, 1920], formats: ['webp', 'avif', 'jpeg', 'png'] },
  })
  it('asks for a width the API offers, never one it would refuse', () => {
    expect(variantUrl(asset, 320, 'webp')).toBe(`${asset.url}?w=320&f=webp`)
    expect(variantUrl(asset, 960, 'webp')).toBe(`${asset.url}?w=960&f=webp`)
    expect(variantUrl(asset, 1000, 'webp')).toBe(`${asset.url}?w=960&f=webp`)
    expect(variantUrl(asset, 100, 'webp')).toBe(`${asset.url}?w=320&f=webp`)
  })
  it('hands back the original where there are no variants', () => {
    expect(variantUrl({ ...asset, variants: null }, 320, 'webp')).toBe(asset.url)
    expect(variantUrl({ ...asset, variants: { widths: [], formats: ['webp'] } }, 320, 'webp')).toBe(
      asset.url,
    )
  })
})
```

Run: `npm test -w apps/dashboard -- test/api/assets` — FAIL (no handlers, no hooks, no fixtures).

- [ ] **Step 7: GREEN — fixtures and state**

`test/msw/fixtures.ts` — the imports gain `paths` from `@/api/schema`; add:

```ts
export type AssetView = Schemas['AssetView']
export type AssetPage =
  paths['/api/v1/projects/{project}/assets']['get']['responses'][200]['content']['application/json']
export type AssetReferences =
  paths['/api/v1/projects/{project}/assets/{id}/references']['get']['responses'][200]['content']['application/json']

/** What the double keeps per asset: the view, and the bytes it serves. */
export interface StoredAsset extends AssetView {
  bytes: Uint8Array
}

/** A 1×1 transparent PNG, 67 bytes — the smallest real image `sharp` accepts. */
export const pngBytes = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
)

/** A 2×2 PNG: different bytes, so a second upload is not a dedup of the first. */
export const pngBytes2x2 = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNk+M9Qz8DAwMAAAA0EAgF3O8QAAAAASUVORK5CYII=',
  ),
  (c) => c.charCodeAt(0),
)

/** The smallest PDF that is a PDF: a header, one empty page, a trailer. */
export const pdfBytes = new TextEncoder().encode(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
)

/** An asset id as the API mints one: 26 characters of lower-case base32, from a seed. */
export function assetId(seed: number): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567'
  let out = ''
  let n = (seed * 2654435761) >>> 0
  for (let i = 0; i < 26; i++) {
    out += alphabet[(n + i * 7) % 32]
    n = (Math.floor(n / 3) + i * 31) >>> 0
  }
  return out
}

/** The counter `storedAsset` mints ids and hashes from; reset with the fixtures. */
let nextAsset = 100
export function resetAssetCounter(): void {
  nextAsset = 100
}
```

and, on `fx` (with `fx.project` gaining `limits: { assetMaxBytes: 26214400 }`):

```ts
  pngBytes,
  pngBytes2x2,
  pdfBytes,

  assetView(overrides: Partial<AssetView> = {}): AssetView {
    const id = overrides.id ?? assetId(1)
    return {
      id,
      name: 'dot.png',
      mime: 'image/png',
      size: pngBytes.length,
      sha256: '',
      width: 1,
      height: 1,
      animated: false,
      alt: null,
      url: `${window.location.origin}/d/v1/${fx.project.slug}/assets/${id}`,
      variants: { widths: [], formats: ['webp', 'avif', 'jpeg', 'png'] },
      createdBy: 'user:u1',
      createdAt: NOW,
      updatedAt: NOW,
      ...overrides,
    }
  },

  /**
   * A stored asset with bytes and a fresh id per call, so a loop can seed
   * many. The `sha256` is a stand-in until the first upload compares bytes:
   * `crypto.subtle` is asynchronous and the seed is not, so the handler fills
   * the real hash in the moment it computes one (see `handlers.ts`).
   */
  storedAsset(overrides: Partial<StoredAsset> = {}): StoredAsset {
    nextAsset += 1
    const bytes = overrides.bytes ?? pngBytes
    return {
      ...fx.assetView({
        id: assetId(nextAsset),
        sha256: `seed-${nextAsset}`,
        size: bytes.length,
        url: `${window.location.origin}/d/v1/${fx.project.slug}/assets/${assetId(nextAsset)}`,
        ...overrides,
      }),
      bytes,
    }
  },
```

`test/msw/state.ts` — `HandlerState` gains:

```ts
  /** Every asset of the project; the handlers sort newest first. */
  assets: StoredAsset[]
  /** The project's `assetBytes` counter, kept in step by upload and delete. */
  assetBytes: number
  /** `ASSET_PROJECT_QUOTA_BYTES`; `null` is unlimited. */
  quotaBytes: number | null
  /** `ASSET_MAX_BYTES`, echoed as `ProjectView.limits.assetMaxBytes`. */
  assetMaxBytes: number
  /** Uploads left before the limiter answers 429; `null` never limits. */
  uploadsUntilRateLimited: number | null
```

seeded in `seed()` — after `resetAssetCounter()` — as:

```ts
  const assets: StoredAsset[] = [
    // A 1×1 PNG and a PDF: one thing with a picture and one without.
    fx.storedAsset({ id: assetId(1), name: 'dot.png' }),
    fx.storedAsset({
      name: 'note.pdf',
      mime: 'application/pdf',
      width: null,
      height: null,
      variants: null,
      bytes: pdfBytes,
      createdAt: '2026-09-09T00:00:00.000Z',
    }),
  ]
  // …and in the returned object:
  assets,
  assetBytes: assets.reduce((sum, asset) => sum + asset.size, 0),
  quotaBytes: 5 * 1024 ** 3,
  assetMaxBytes: 26214400,
  uploadsUntilRateLimited: null,
```

- [ ] **Step 8: GREEN — the handlers**

`test/msw/handlers.ts` — the sentences, with the others at the top:

```ts
const NO_SUCH_ASSET = 'No such asset.'
const COULD_NOT_UPLOAD = 'Could not upload the file.'
const COULD_NOT_LIST_ASSETS = 'Could not list the files.'
const COULD_NOT_UPDATE_ASSET = 'Could not update the file.'
const CHOOSE_A_FILE = 'Choose a file.'
const ONE_FILE = 'Upload one file per request.'
const NOT_RECOGNISED = 'This file type is not recognised.'
const SVG_UNSAFE =
  'This SVG contains scripts, event handlers or external references; remove them first.'
const ASSET_IN_USE = 'This file is used by documents; remove it from them first.'
const BAD_MIME = 'Use a type like image/png, or a family like image/*.'
const RATE_LIMITED = 'Too many uploads; try again in a minute.'
/** §5.2's default allow-list, verbatim. */
const ALLOWLIST = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/svg+xml',
  'application/pdf',
  'video/mp4',
  'video/webm',
  'audio/mpeg',
  'font/woff2',
])
const ASSET_ID = /^[a-z2-7]{26}$/
const MIME_PARAM = /^[a-z]+\/(\*|[a-z0-9.+-]+)$/
```

The helpers, after the schema double's helpers:

```ts
// ── the asset double ────────────────────────────────────────────────────────
//
// The shape of §5, not the implementation. Deliberately smaller than the API,
// and a test that needs more belongs against it:
//  - the sniff knows PNG, JPEG, GIF, WebP, PDF, WOFF2, a renamed executable
//    (`MZ`) and the SVG opening-tag rule; anything else is "not recognised";
//  - dimensions are read for PNG and GIF only; JPEG and WebP report `null`;
//  - no megapixel bound, no `animated: true`, no name normalisation beyond
//    the basename, control characters, whitespace and the 200-character cap;
//  - a variant is never resized: `?w=` on the delivery route answers the
//    original's bytes under the variant's ETag;
//  - every referrer is in `main`: the double holds one map of documents.

/** What the bytes are, whatever the part said — `null` for no signature at all. */
function sniff(bytes: Uint8Array): string | null {
  const at = (offset: number, ...expected: number[]) =>
    expected.every((byte, i) => bytes[offset + i] === byte)
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png'
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif'
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp'
  if (at(0, 0x25, 0x50, 0x44, 0x46)) return 'application/pdf'
  if (at(0, 0x4d, 0x5a)) return 'application/x-msdownload'
  if (at(0, 0x77, 0x4f, 0x46, 0x32)) return 'font/woff2'
  // SVG has no magic number: after any BOM, XML declaration, comments and a
  // DOCTYPE, the text must open with an `<svg` element (§5.2).
  const text = new TextDecoder().decode(bytes.slice(0, 4100))
  const opening = text
    .replace(/^\uFEFF/, '')
    .replace(/<\?xml[^>]*>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>/g, '')
    .trimStart()
  return opening.startsWith('<svg') ? 'image/svg+xml' : null
}

/** The conservative scanner of §7.5, over the whole decoded text. */
function svgIsUnsafe(text: string): boolean {
  return [
    /<script/i,
    /\son[a-z]+\s*=/i,
    /javascript:/i,
    /<foreignObject/i,
    /<!ENTITY/i,
    /\s(href|xlink:href)\s*=\s*["'](?!#|data:image\/)/i,
  ].some((rule) => rule.test(text))
}

/** PNG and GIF carry their size in a fixed place; anything else is unmeasured here. */
function dimensionsOf(
  mime: string,
  bytes: Uint8Array,
): { width: number | null; height: number | null } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (mime === 'image/png' && bytes.length >= 24) {
    return { width: view.getUint32(16), height: view.getUint32(20) }
  }
  if (mime === 'image/gif' && bytes.length >= 10) {
    return { width: view.getUint16(6, true), height: view.getUint16(8, true) }
  }
  return { width: null, height: null }
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i])
}

/** §3.1's normalisation: NFC, basename, no control characters, collapsed whitespace, 200 chars. */
function normaliseName(raw: string, mime: string): string {
  const base = raw.normalize('NFC').split(/[\\/]/).pop() ?? ''
  const cleaned = base
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200)
  return cleaned || `upload.${(mime.split('/')[1] ?? 'bin').replace(/\+.*$/, '')}`
}

/** `createdAt|id`, base64url — opaque on the wire, as the API's cursors are. */
function encodeAssetCursor(asset: AssetView): string {
  return btoa(`${asset.createdAt}|${asset.id}`)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

/** `null` for no cursor, `undefined` for one this API never issued. */
function decodeAssetCursor(raw: string | null): { createdAt: string; id: string } | null | undefined {
  if (raw === null || raw === '') return null
  try {
    const [createdAt, id] = atob(raw.replace(/-/g, '+').replace(/_/g, '/')).split('|')
    return createdAt && id && ASSET_ID.test(id) ? { createdAt, id } : undefined
  } catch {
    return undefined
  }
}

function matchesMime(mime: string, filters: string[]): boolean {
  if (filters.length === 0) return true
  return filters.some((f) => (f.endsWith('/*') ? mime.startsWith(f.slice(0, -1)) : mime === f))
}

/** Newest first, then id descending — the listing's keyset. */
function assetsNewestFirst(): StoredAsset[] {
  return [...state.assets].sort((a, b) =>
    a.createdAt !== b.createdAt ? (a.createdAt < b.createdAt ? 1 : -1) : a.id < b.id ? 1 : -1,
  )
}

function viewOfAsset({ bytes: _bytes, ...view }: StoredAsset): AssetView {
  return view
}

/** Every `{ "$asset": id }` in a body with its dotted path — `collectReferences` for files. */
function collectAssets(content: unknown): { path: string; id: string }[] {
  const found: { path: string; id: string }[] = []
  const walk = (node: unknown, path: string[]): void => {
    if (Array.isArray(node)) {
      node.forEach((item, index) => walk(item, [...path, String(index)]))
      return
    }
    if (node === null || typeof node !== 'object') return
    const keys = Object.keys(node)
    const value = (node as { $asset?: unknown }).$asset
    if (keys.length === 1 && keys[0] === '$asset' && typeof value === 'string') {
      found.push({ path: path.join('.'), id: value })
      return
    }
    for (const [name, child] of Object.entries(node)) walk(child, [...path, name])
  }
  walk(content, [])
  return found
}

/** Where an asset is used: every json document but a schema, in `main`. */
function assetUses(id: string): AssetReferences['usedBy'] {
  const uses: AssetReferences['usedBy'] = []
  for (const document of rowsInKeyOrder()) {
    if (document.type !== 'json' || document.key.startsWith(SCHEMAS_PREFIX)) continue
    for (const found of collectAssets(document.content)) {
      if (found.id !== id || uses.length >= MAX_REFERENCES) continue
      uses.push({ env: 'main', key: document.key, locale: document.locale, path: found.path })
    }
  }
  return uses
}

function findAsset(id: unknown): StoredAsset | undefined {
  return state.assets.find((row) => row.id === String(id))
}
```

The handlers, in the `handlers` array after the members block:

```ts
  // ── assets ────────────────────────────────────────────────────────────────
  http.get('/api/v1/projects/:project/assets', ({ params, request }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const query = new URL(request.url).searchParams
    const limit = query.get('limit') ?? '50'
    if (!/^[0-9]+$/.test(limit) || Number(limit) < 1 || Number(limit) > 100) {
      return invalid({ limit: 'Ask for between 1 and 100 files.' }, COULD_NOT_LIST_ASSETS)
    }
    const mimes = query.getAll('mime')
    if (mimes.length > 20 || mimes.some((m) => !MIME_PARAM.test(m))) {
      return invalid({ mime: BAD_MIME }, COULD_NOT_LIST_ASSETS)
    }
    const q = (query.get('q') ?? '').slice(0, 100).toLowerCase()
    const after = decodeAssetCursor(query.get('cursor'))
    if (after === undefined) return invalid({ cursor: BAD_CURSOR }, COULD_NOT_LIST_ASSETS)

    const rows = assetsNewestFirst()
      .filter((asset) => matchesMime(asset.mime, mimes))
      .filter((asset) => q === '' || asset.name.toLowerCase().includes(q))
      .filter(
        (asset) =>
          after === null ||
          asset.createdAt < after.createdAt ||
          (asset.createdAt === after.createdAt && asset.id < after.id),
      )
    const items = rows.slice(0, Number(limit)).map(viewOfAsset)
    const page: AssetPage = {
      items,
      nextCursor: rows.length > items.length ? encodeAssetCursor(items.at(-1)!) : null,
      usage: { bytes: state.assetBytes, quotaBytes: state.quotaBytes },
    }
    return HttpResponse.json(page)
  }),

  http.post('/api/v1/projects/:project/assets', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'editor')
    if (denied) return denied
    // 1. The limiter, before the body is read (§5.2).
    if (state.uploadsUntilRateLimited !== null) {
      if (state.uploadsUntilRateLimited <= 0) {
        return HttpResponse.json(
          { error: 'rate_limited', message: RATE_LIMITED },
          { status: 429, headers: { 'retry-after': '60' } },
        )
      }
      state.uploadsUntilRateLimited -= 1
    }
    const form = await request.formData()
    const files = form.getAll('file').filter((part): part is File => part instanceof File)
    if (files.length === 0) return invalid({ file: CHOOSE_A_FILE }, COULD_NOT_UPLOAD)
    if (files.length > 1) return invalid({ [FORM_FIELD]: ONE_FILE }, COULD_NOT_UPLOAD)
    const file = files[0]
    const bytes = new Uint8Array(await file.arrayBuffer())
    // 2. The cap.
    if (bytes.length > state.assetMaxBytes) {
      return HttpResponse.json(
        {
          error: 'payload_too_large',
          message: `Files may be at most ${formatBytes(state.assetMaxBytes)}.`,
        },
        { status: 413 },
      )
    }
    // 3. The sniff.
    const mime = sniff(bytes)
    if (mime === null) return invalid({ file: NOT_RECOGNISED }, COULD_NOT_UPLOAD)
    if (!ALLOWLIST.has(mime)) {
      return invalid({ file: `Files of type "${mime}" are not allowed.` }, COULD_NOT_UPLOAD)
    }
    if (mime === 'image/svg+xml' && svgIsUnsafe(new TextDecoder().decode(bytes))) {
      return invalid({ file: SVG_UNSAFE }, COULD_NOT_UPLOAD)
    }
    // 4. Dedup — by hash, or by bytes for a seeded row whose hash is a stand-in.
    const sha256 = await sha256Hex(bytes)
    const existing = state.assets.find(
      (asset) => asset.sha256 === sha256 || bytesEqual(asset.bytes, bytes),
    )
    if (existing) {
      existing.sha256 = sha256
      return HttpResponse.json(viewOfAsset(existing), { status: 200 })
    }
    // 5. The quota.
    if (state.quotaBytes !== null && state.assetBytes + bytes.length > state.quotaBytes) {
      return HttpResponse.json(
        {
          error: 'quota_exceeded',
          message: `This project has used ${formatBytes(state.assetBytes)} of its ${formatBytes(state.quotaBytes)}; delete something first.`,
          usedBytes: state.assetBytes,
          quotaBytes: state.quotaBytes,
        },
        { status: 409 },
      )
    }
    // 6. Store.
    const alt = form.get('alt')
    const raster = mime.startsWith('image/') && mime !== 'image/svg+xml' && mime !== 'image/gif'
    const stored = fx.storedAsset({
      name: normaliseName(file.name, mime),
      mime,
      size: bytes.length,
      sha256,
      ...dimensionsOf(mime, bytes),
      animated: false,
      alt: typeof alt === 'string' && alt !== '' ? alt.slice(0, 500) : null,
      variants: raster ? { widths: [], formats: ['webp', 'avif', 'jpeg', 'png'] } : null,
      // Later than everything seeded, so a new upload lists first.
      createdAt: new Date(Date.parse(NOW) + (state.assets.length + 1) * 60_000).toISOString(),
      bytes,
    })
    state.assets.push(stored)
    state.assetBytes += bytes.length
    return HttpResponse.json(viewOfAsset(stored), { status: 201 })
  }),

  http.get('/api/v1/projects/:project/assets/:id/references', ({ params }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const asset = findAsset(params.id)
    if (!asset) return envelope(404, 'not_found', NO_SUCH_ASSET)
    const view: AssetReferences = { usedBy: assetUses(asset.id) }
    return HttpResponse.json(view)
  }),

  http.get('/api/v1/projects/:project/assets/:id', ({ params }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const asset = findAsset(params.id)
    return asset ? HttpResponse.json(viewOfAsset(asset)) : envelope(404, 'not_found', NO_SUCH_ASSET)
  }),

  http.patch('/api/v1/projects/:project/assets/:id', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'editor')
    if (denied) return denied
    const asset = findAsset(params.id)
    if (!asset) return envelope(404, 'not_found', NO_SUCH_ASSET)
    const body = (await request.json()) as { name?: unknown; alt?: unknown }
    const fields: Record<string, string> = {}
    for (const key of Object.keys(body)) {
      if (key !== 'name' && key !== 'alt') fields[key] = `Unknown field \`${key}\`.`
    }
    if (body.name !== undefined) {
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (name === '') fields.name = 'Enter a name.'
      else if (name.length > 200) fields.name = 'Use at most 200 characters.'
    }
    if (
      body.alt !== undefined &&
      body.alt !== null &&
      (typeof body.alt !== 'string' || body.alt.length > 500)
    ) {
      fields.alt = 'Use at most 500 characters.'
    }
    if (Object.keys(fields).length > 0) return invalid(fields, COULD_NOT_UPDATE_ASSET)
    if (typeof body.name === 'string') asset.name = normaliseName(body.name, asset.mime)
    if (body.alt !== undefined) asset.alt = body.alt as string | null
    asset.updatedAt = NOW
    return HttpResponse.json(viewOfAsset(asset))
  }),

  http.delete('/api/v1/projects/:project/assets/:id', ({ params }) => {
    const denied = refuse(String(params.project), 'editor')
    if (denied) return denied
    const asset = findAsset(params.id)
    if (!asset) return envelope(404, 'not_found', NO_SUCH_ASSET)
    const uses = assetUses(asset.id)
    if (uses.length > 0) {
      // Once per document, first fifty, sorted by env then key (§5.4).
      const seen = new Set<string>()
      const usedBy: { env: string; key: string; locale: string }[] = []
      for (const { env, key, locale } of uses) {
        const at = `${env}|${key}|${locale}`
        if (seen.has(at) || usedBy.length >= MAX_USED_BY) continue
        seen.add(at)
        usedBy.push({ env, key, locale })
      }
      return HttpResponse.json({ error: 'in_use', message: ASSET_IN_USE, usedBy }, { status: 409 })
    }
    state.assets = state.assets.filter((row) => row !== asset)
    state.assetBytes -= asset.size
    return new HttpResponse(null, { status: 204 })
  }),

  // ── delivery: the bytes, public and immutable (§6.1) ──────────────────────
  http.get('/d/v1/:project/assets/:id', ({ params, request }) => {
    const id = String(params.id)
    if (!ASSET_ID.test(id)) {
      return HttpResponse.json(
        { error: 'not_found', message: NO_SUCH_ASSET },
        { status: 404, headers: { 'cache-control': 'no-store' } },
      )
    }
    const asset = findAsset(id)
    if (!asset) {
      return HttpResponse.json(
        { error: 'not_found', message: NO_SUCH_ASSET },
        { status: 404, headers: { 'cache-control': 'no-store' } },
      )
    }
    const query = new URL(request.url).searchParams
    const w = query.get('w')
    const f = query.get('f')
    const variant = asset.variants && (w || f) ? `-w${w ?? asset.width}-${f ?? 'jpeg'}` : ''
    const headers = {
      'content-type': asset.mime === 'image/svg+xml' ? 'image/svg+xml; charset=utf-8' : asset.mime,
      'content-length': String(asset.bytes.length),
      'content-disposition': `inline; filename="${asset.name}"`,
      etag: `"${asset.sha256}${variant}"`,
      'cache-control': 'public, max-age=31536000, immutable',
      'accept-ranges': 'bytes',
      'x-content-type-options': 'nosniff',
    }
    if (request.headers.get('if-none-match') === headers.etag) {
      return new HttpResponse(null, { status: 304, headers })
    }
    return new HttpResponse(asset.bytes, { headers })
  }),
```

`formatBytes` is imported from `@/lib/format-bytes`; `NOW`, `StoredAsset`, `AssetView`, `AssetPage`, `AssetReferences` from `./fixtures`. `projectView()` spreads `limits: { assetMaxBytes: state.assetMaxBytes }` so a test that lowers the cap lowers what the project reports. The `state.me = null` in the delivery test is why that handler calls no `refuse()`.

`setupServer` from `msw/node` already intercepts `XMLHttpRequest`, and undici's `Request` accepts jsdom's `FormData` and `File` by duck-typing, so `test/setup.ts` needs nothing. Should a first run show `request.formData()` throwing inside the upload handler, the double reads `await request.arrayBuffer()` instead and splits the multipart body itself — `parseMultipart(bytes, boundary)`: the boundary from the `content-type` header, the body split on `--<boundary>`, each part's `Content-Disposition` read for its `name` and `filename`, the bytes after the blank line kept — twelve lines, in `handlers.ts` beside `sniff`. Record which path was needed in the commit body.

- [ ] **Step 9: GREEN — `src/api/keys.ts` and `src/api/hooks/assets.ts`**

`keys.ts` gains:

```ts
  assets: (slug: string, filters: { q?: string; mime?: string[] }) =>
    ['assets', slug, filters] as const,
  asset: (slug: string, id: string) => ['asset', slug, id] as const,
  assetReferences: (slug: string, id: string) => ['asset-references', slug, id] as const,
```

`src/api/hooks/assets.ts`:

```ts
import {
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { api } from '../client'
import { toApiError } from '../errors'
import { qk } from '../keys'
import { uploadFile } from '../upload'
import { projectQuery } from './projects'
import type { components, paths } from '../schema'

export type AssetView = components['schemas']['AssetView']
export type AssetPage =
  paths['/api/v1/projects/{project}/assets']['get']['responses'][200]['content']['application/json']
export type AssetReferences =
  paths['/api/v1/projects/{project}/assets/{id}/references']['get']['responses'][200]['content']['application/json']
export type AssetUse = AssetReferences['usedBy'][number]
type PatchBody = NonNullable<
  paths['/api/v1/projects/{project}/assets/{id}']['patch']['requestBody']
>['content']['application/json']

const LIST = '/api/v1/projects/{project}/assets'
const ONE = '/api/v1/projects/{project}/assets/{id}'
const REFERENCES = '/api/v1/projects/{project}/assets/{id}/references'

/** How many tiles one page draws; the API's default, and its ceiling is 100. */
const PAGE = 50

export interface AssetFilters {
  q?: string
  mime?: string[]
}

/**
 * One page of a project's files, following `nextCursor`.
 *
 * Paged rather than drained, unlike the documents listing: a media library is
 * open-ended in a way a folder is not, and the page has a "Load more" for
 * exactly this. The filters are part of the key, so a search is its own cache
 * entry and clearing it is a step back to a page already held.
 */
export const assetsQuery = (slug: string, filters: AssetFilters) =>
  infiniteQueryOptions({
    queryKey: qk.assets(slug, filters),
    queryFn: async ({ pageParam }): Promise<AssetPage> =>
      (
        await api.GET(LIST, {
          params: {
            path: { project: slug },
            query: {
              limit: PAGE,
              ...(filters.q ? { q: filters.q } : {}),
              ...(filters.mime && filters.mime.length > 0 ? { mime: filters.mime } : {}),
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        })
      ).data!,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })

export function useAssets(slug: string, filters: AssetFilters) {
  const query = useInfiniteQuery(assetsQuery(slug, filters))
  return {
    items: query.data?.pages.flatMap((page) => page.items) ?? [],
    // From the newest page: the counter moves with every upload and delete.
    usage: query.data?.pages.at(-1)?.usage ?? null,
    hasNextPage: query.hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
    fetchNextPage: () => void query.fetchNextPage(),
    isPending: query.isPending,
    isError: query.isError,
    error: query.error,
    refetch: () => void query.refetch(),
  }
}

export const assetQuery = (slug: string, id: string) =>
  queryOptions({
    queryKey: qk.asset(slug, id),
    queryFn: async (): Promise<AssetView> =>
      (await api.GET(ONE, { params: { path: { project: slug, id } } })).data!,
  })

/**
 * `placeholderData` is for the sheet, which opens from a tile that already
 * holds the whole view: the preview is drawn from it at once, and the fetch
 * behind it only matters if somebody else changed the alt text since.
 */
export const useAsset = (
  slug: string,
  id: string,
  options: { enabled?: boolean; placeholderData?: AssetView } = {},
) => useQuery({ ...assetQuery(slug, id), ...options })

export const assetReferencesQuery = (slug: string, id: string) =>
  queryOptions({
    queryKey: qk.assetReferences(slug, id),
    queryFn: async (): Promise<AssetReferences> =>
      (await api.GET(REFERENCES, { params: { path: { project: slug, id } } })).data!,
  })

/** `enabled` for the reason `useReferences` has it: asked when a sheet opens, never per tile. */
export const useAssetReferences = (
  slug: string,
  id: string,
  options: { enabled?: boolean } = {},
) => useQuery({ ...assetReferencesQuery(slug, id), ...options })

export function useUpdateAsset(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, body }: { id: string; body: PatchBody }): Promise<AssetView> =>
      (await api.PATCH(ONE, { params: { path: { project: slug, id } }, body })).data!,
    onSuccess: (asset) => {
      queryClient.setQueryData(qk.asset(slug, asset.id), asset)
      void queryClient.invalidateQueries({ queryKey: ['assets', slug] })
    },
  })
}

export function useDeleteAsset(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      await api.DELETE(ONE, { params: { path: { project: slug, id } } })
    },
    onSuccess: (_void, id) => {
      queryClient.removeQueries({ queryKey: qk.asset(slug, id) })
      void queryClient.invalidateQueries({ queryKey: ['assets', slug] })
      void queryClient.invalidateQueries({ queryKey: ['asset-references', slug] })
    },
  })
}

export interface UploadArgs {
  file: File
  alt?: string
  onProgress?: (loaded: number, total: number) => void
  signal?: AbortSignal
}

/** What an upload came back with, and whether it was already here (a 200). */
export interface Uploaded {
  asset: AssetView
  existed: boolean
}

/**
 * One file up, through the XHR transport rather than `openapi-fetch`: the
 * client cannot report progress. The answer is still read by `toApiError`,
 * so a 413, a 409 and a 422 arrive as the same `ApiError` a form would get.
 */
export function useUploadAsset(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ file, alt, onProgress, signal }: UploadArgs): Promise<Uploaded> => {
      const form = new FormData()
      form.append('file', file, file.name)
      if (alt !== undefined) form.append('alt', alt)
      const url = `${window.location.origin}/api/v1/projects/${encodeURIComponent(slug)}/assets`
      const response = await uploadFile(url, form, { onProgress, signal })
      if (!response.ok) throw await toApiError(response)
      return { asset: (await response.json()) as AssetView, existed: response.status === 200 }
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['assets', slug] }),
  })
}

/**
 * The largest upload this deployment takes (§5.6), off the project the route
 * already loaded. `undefined` until then — and a pre-flight with no number
 * simply sends the file, which the API refuses with the same sentence.
 */
export function useAssetMaxBytes(slug: string): number | undefined {
  return useQuery({ ...projectQuery(slug), select: (project) => project.limits.assetMaxBytes })
    .data
}

/**
 * A variant's address (§7.1), asked for only at a width the API offers:
 * `variants.widths` already leaves out anything at or above the image's own
 * width, so the largest width not over the one wanted is always a real file
 * and never an upscale. Nothing is appended for an asset that has no
 * variants — an SVG, an animated GIF, a PDF, an image narrower than the
 * smallest configured width — because `?w=` on those is ignored by the API
 * and would only defeat a cache.
 */
export function variantUrl(
  asset: AssetView,
  width: number,
  format: 'webp' | 'avif' | 'jpeg' | 'png',
): string {
  const variants = asset.variants
  if (!variants || variants.widths.length === 0 || !variants.formats.includes(format)) {
    return asset.url
  }
  const fitting = variants.widths.filter((w) => w <= width)
  const w = fitting.length > 0 ? Math.max(...fitting) : Math.min(...variants.widths)
  return `${asset.url}?w=${w}&f=${format}`
}
```

Run: `npm test -w apps/dashboard -- test/api/assets` — PASS.

- [ ] **Step 10: Run the suite**

Run: `npm test -w apps/dashboard && npm run lint`
Expected: PASS. Existing suites are untouched by the new state fields because `seed()` fills them.

- [ ] **Step 11: Commit**

```bash
git add -A
git commit -m "feat(dashboard): consume the asset contract, with a double that sniffs bytes

The file-storage API is merged, so the dashboard reads AssetView, the
project's upload cap and the asset routes off the regenerated types.
Uploads go through XMLHttpRequest - the only transport that reports upload
progress - and are answered by the same ApiError reader as every other
request. The msw double keeps an in-memory store that sniffs the first
bytes, dedups by sha256, enforces the cap and the quota, pages by keyset,
lists an asset's referrers with their environment and serves the bytes
with the delivery headers, so every screen after this is measured against
the API's own status codes and sentences."
```

---

### Task 2: The Media page — route, sidebar entry, grid and list, four states, search, type filter, paging

**Files:**
- Create: `src/routes/_app/p.$project/media.tsx`, `src/components/media/{asset-tile,asset-grid,asset-table,layout-toggle}.tsx`, `src/components/media/use-layout-choice.ts`
- Modify: `src/components/shell/project-nav.tsx`, `src/routeTree.gen.ts` (regenerated by the router plugin on the first run)
- Test: `test/media/media-page.test.tsx`, `test/schemas/schemas-page.test.tsx` (the `aria-current` assertion gains Media), `test/shell/project-nav.test.tsx` (new)

**Interfaces:**
- Consumes: `useAssets(slug, filters)`, `variantUrl`, `formatBytes`, `TYPE_FILTERS`, `familyOf`, `extensionOf` (Task 1).
- Produces: `AssetTile({ asset, onOpen, selected?, describedBy? })` — the preview-or-icon, name and meta of one asset as a `button`, `aria-labelledby` its name and `aria-describedby` its meta; exported `assetMeta(asset): string` (`471 KB · 2400 × 1350` or `471 KB`).
- Produces: `AssetGrid({ assets, onOpen, hasNextPage, isFetchingNextPage, onLoadMore })` — a `list` of `listitem`s plus `Load more`; `AssetTable` with the same props — a `table` captioned `Files`.
- Produces: `useLayoutChoice(slug): [layout: 'grid' | 'list', setLayout]` (key `quillet.media.layout.<slug>`, every read guarded); `LayoutToggle({ value, onChange })` — `radiogroup` labelled `Layout` with radios `Grid` and `List`.
- Produces: the route `/_app/p/$project/media`, whose page exposes `data-testid="media-drop-target"` on its root so Task 3 can hang the drop zone on it, and a hidden `<input type="file" multiple>` reached by the "Upload files" button (Task 3 wires the queue to it; in this task the input exists and does nothing yet).

- [ ] **Step 1: RED — the navigation**

`test/shell/project-nav.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import { renderRoute } from '../render'

describe('the project sections', () => {
  it('lists Media between Documents and Schemas, carrying the environment', async () => {
    await renderRoute('/p/acme/media?env=staging')
    const sections = await screen.findByRole('navigation', { name: 'Project sections' })
    const links = within(sections).getAllByRole('link')
    expect(links.map((link) => link.textContent)).toEqual([
      'Documents',
      'Media',
      'Schemas',
      'Settings',
    ])
    expect(within(sections).getByRole('link', { name: 'Media' })).toHaveAttribute(
      'href',
      '/p/acme/media?env=staging',
    )
  })

  it('marks Media as the current section, and nothing else', async () => {
    await renderRoute('/p/acme/media')
    const sections = await screen.findByRole('navigation', { name: 'Project sections' })
    expect(sections.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
    expect(within(sections).getByRole('link', { name: 'Media' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent('Media')
  })
})
```

Run: `npm test -w apps/dashboard -- test/shell/project-nav` — FAIL (no route, no link).

- [ ] **Step 2: RED — the page's four states, the filters and the paging**

`test/media/media-page.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { fx } from '../msw/fixtures'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'

const ASSETS = '/api/v1/projects/:project/assets'
const BROKE = 'The file store is unreachable.'

describe('the media page', () => {
  it('says what it is and how much is used', async () => {
    await renderRoute('/p/acme/media')
    expect(await screen.findByRole('heading', { name: 'Media' })).toBeInTheDocument()
    expect(
      screen.getByText('Files shared by every environment of this project.'),
    ).toBeInTheDocument()
    // What the seed adds up to, spelled by the one formatter the page uses.
    expect(
      await screen.findByText(`${formatBytes(state.assetBytes)} of 5 GB used`),
    ).toBeInTheDocument()
  })

  it('says "used" alone when the quota is unlimited', async () => {
    state.quotaBytes = null
    await renderRoute('/p/acme/media')
    expect(await screen.findByText(`${formatBytes(state.assetBytes)} used`)).toBeInTheDocument()
  })

  it('draws twelve skeleton tiles under the real header while the listing is in flight', async () => {
    server.use(http.get(ASSETS, () => delay('infinite') as never))
    await renderRoute('/p/acme/media')
    const busy = await screen.findByRole('status', { name: 'Loading files' })
    expect(busy).toHaveAttribute('aria-busy', 'true')
    expect(busy.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(12)
    expect(screen.getByRole('button', { name: 'Upload files' })).toBeInTheDocument()
  })

  it('offers the first upload when the project has no files, and says they are public', async () => {
    state.assets = []
    state.assetBytes = 0
    await renderRoute('/p/acme/media')
    expect(await screen.findByText('No files yet')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Upload images, PDFs and other files here, then place them in documents from the editor. Every uploaded file is public to anyone with its link.',
      ),
    ).toBeInTheDocument()
    // One "Upload files" in the empty state and none in the header: the empty
    // state is the only place offering it while there is nothing to list.
    expect(screen.getAllByRole('button', { name: 'Upload files' })).toHaveLength(1)
  })

  it('says what went wrong, and offers to try again', async () => {
    server.use(
      http.get(ASSETS, () =>
        HttpResponse.json({ error: 'internal', message: BROKE }, { status: 500 }),
      ),
    )
    await renderRoute('/p/acme/media')
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(BROKE)
    expect(within(alert).queryByRole('button')).toBeNull()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('lists every file as a tile named by the file, described by its size and dimensions', async () => {
    await renderRoute('/p/acme/media')
    const list = await screen.findByRole('list', { name: 'Files' })
    const tiles = within(list).getAllByRole('listitem')
    expect(tiles).toHaveLength(2)
    const png = within(list).getByRole('button', { name: 'dot.png' })
    expect(png).toHaveAccessibleDescription('67 B · 1 × 1')
    // A picture for an image, an icon and the extension for anything else.
    expect(within(png).getByRole('presentation')).toHaveAttribute('src', expect.stringContaining('/assets/'))
    const pdf = within(list).getByRole('button', { name: 'note.pdf' })
    expect(within(pdf).getByText('PDF')).toBeInTheDocument()
    expect(within(pdf).queryByRole('img')).toBeNull()
  })

  it('asks for a 320-pixel WebP for a picture that has variants, and the original otherwise', async () => {
    state.assets.push(
      fx.storedAsset({
        name: 'wide.png',
        width: 2400,
        height: 1350,
        variants: { widths: [320, 640, 960], formats: ['webp', 'avif', 'jpeg', 'png'] },
      }),
    )
    await renderRoute('/p/acme/media')
    const list = await screen.findByRole('list', { name: 'Files' })
    const wide = within(within(list).getByRole('button', { name: 'wide.png' })).getByRole('presentation')
    expect(wide).toHaveAttribute('src', expect.stringMatching(/\?w=320&f=webp$/))
    const dot = within(within(list).getByRole('button', { name: 'dot.png' })).getByRole('presentation')
    expect(dot.getAttribute('src')).not.toContain('?')
  })

  it('searches by name and filters by type, and says so when nothing is left', async () => {
    await renderRoute('/p/acme/media')
    await screen.findByRole('list', { name: 'Files' })

    const search = screen.getByRole('searchbox', { name: 'Search by name' })
    await userEvent.type(search, 'note')
    await waitFor(() =>
      expect(within(screen.getByRole('list', { name: 'Files' })).getAllByRole('listitem')).toHaveLength(1),
    )

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Type' }), 'Images')
    expect(await screen.findByText('No files match')).toBeInTheDocument()
    expect(screen.getByText('Nothing here is called “note” of that type.')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(search).toHaveValue('')
    expect(search).toHaveFocus()
    expect(screen.getByRole('combobox', { name: 'Type' })).toHaveValue('all')
    await waitFor(() =>
      expect(within(screen.getByRole('list', { name: 'Files' })).getAllByRole('listitem')).toHaveLength(2),
    )
  })

  it('sends the type as the listing\'s mime family rather than filtering a page', async () => {
    const seen: string[] = []
    server.events.on('request:start', ({ request }) => {
      const url = new URL(request.url)
      if (url.pathname.endsWith('/assets')) seen.push(url.search)
    })
    await renderRoute('/p/acme/media')
    await screen.findByRole('list', { name: 'Files' })
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Type' }), 'Documents')
    await waitFor(() => expect(seen.at(-1)).toContain('mime=application%2F*'))
  })

  it('offers Load more while there is another page, and stops when there is not', async () => {
    for (let i = 0; i < 60; i++) state.assets.push(fx.storedAsset({ name: `bulk-${i}.png` }))
    await renderRoute('/p/acme/media')
    const list = await screen.findByRole('list', { name: 'Files' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(50)
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(62))
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
  })

  it('switches to a table and remembers the choice for this project', async () => {
    await renderRoute('/p/acme/media')
    await screen.findByRole('list', { name: 'Files' })
    const layout = screen.getByRole('radiogroup', { name: 'Layout' })
    await userEvent.click(within(layout).getByRole('radio', { name: 'List' }))

    const table = await screen.findByRole('table', { name: 'Files' })
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Name',
      'Type',
      'Size',
      'Dimensions',
      'Uploaded',
    ])
    expect(within(table).getByRole('button', { name: 'dot.png' })).toBeInTheDocument()
    expect(window.localStorage.getItem('quillet.media.layout.acme')).toBe('list')
  })

  it('still opens when localStorage refuses to be read', async () => {
    const getItem = Storage.prototype.getItem
    Storage.prototype.getItem = () => {
      throw new Error('blocked')
    }
    try {
      await renderRoute('/p/acme/media')
      expect(await screen.findByRole('list', { name: 'Files' })).toBeInTheDocument()
    } finally {
      Storage.prototype.getItem = getItem
    }
  })
})
```

(`formatBytes` is imported from `@/lib/format-bytes` at the top of the file.)

Run: `npm test -w apps/dashboard -- test/media/media-page` — FAIL (route missing).

- [ ] **Step 3: GREEN — the sidebar link**

`src/components/shell/project-nav.tsx`: `Image` joins the lucide import, and between Documents and Schemas:

```tsx
        <li>
          <Link to="/p/$project/media" params={params} search={search} className={SECTION}>
            <Image aria-hidden="true" className="size-4 shrink-0" />
            Media
          </Link>
        </li>
```

The docblock's "three things a project is" becomes four: "its content, the files that content embeds, the shapes that content has to take, and everything about the project that is neither". `aria-current` follows the existing rule: `/media` is a prefix of nothing else, so the default exact match is right.

- [ ] **Step 4: GREEN — the layout choice and the toggle**

`src/components/media/use-layout-choice.ts`:

```ts
import { useCallback, useState } from 'react'

export type Layout = 'grid' | 'list'

/** Where one project's choice is remembered. */
export function layoutStorageKey(slug: string): string {
  return `quillet.media.layout.${slug}`
}

/**
 * Grid or list, remembered per project. Every read and write is guarded for
 * the reason `use-view-choice.ts` gives: `localStorage` throws in a browser
 * with site data blocked, and a remembered layout must never be the reason
 * a page fails to open.
 */
export function useLayoutChoice(slug: string): [Layout, (next: Layout) => void] {
  const [layout, setLayout] = useState<Layout>(() => {
    try {
      const stored = window.localStorage.getItem(layoutStorageKey(slug))
      return stored === 'list' ? 'list' : 'grid'
    } catch {
      return 'grid'
    }
  })
  const choose = useCallback(
    (next: Layout) => {
      setLayout(next)
      try {
        window.localStorage.setItem(layoutStorageKey(slug), next)
      } catch {
        // Not remembered, and still the layout on screen.
      }
    },
    [slug],
  )
  return [layout, choose]
}
```

`src/components/media/layout-toggle.tsx`:

```tsx
import { LayoutGrid, List } from 'lucide-react'
import { cn } from 'cn'
import type { Layout } from './use-layout-choice'

const OPTIONS: { value: Layout; label: string; Icon: typeof LayoutGrid }[] = [
  { value: 'grid', label: 'Grid', Icon: LayoutGrid },
  { value: 'list', label: 'List', Icon: List },
]

/**
 * Grid or list, as a radio group (spec §9.1): two mutually exclusive choices,
 * which is what a radio group *is*, and the one pattern a screen reader
 * announces as "Layout, Grid, selected, 1 of 2". Arrow keys move between the
 * two as the pattern requires; the roving tab stop is the checked one.
 */
export function LayoutToggle({ value, onChange }: { value: Layout; onChange: (next: Layout) => void }) {
  return (
    <div role="radiogroup" aria-label="Layout" className="flex rounded-md border p-0.5">
      {OPTIONS.map(({ value: option, label, Icon }) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={value === option}
          aria-label={label}
          tabIndex={value === option ? 0 : -1}
          onClick={() => onChange(option)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
              event.preventDefault()
              onChange(option === 'grid' ? 'list' : 'grid')
              const sibling = event.currentTarget[
                option === 'grid' ? 'nextElementSibling' : 'previousElementSibling'
              ]
              if (sibling instanceof HTMLElement) sibling.focus()
            }
          }}
          className={cn(
            'rounded px-2 py-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
            value === option ? 'bg-muted text-foreground' : 'text-muted-foreground',
          )}
        >
          <Icon aria-hidden="true" className="size-4" />
        </button>
      ))}
    </div>
  )
}
```

- [ ] **Step 5: GREEN — the tile, the grid and the table**

`src/components/media/asset-tile.tsx`:

```tsx
import { useId } from 'react'
import { cn } from 'cn'
import { File, FileText, Film, Music, Type, type LucideIcon } from 'lucide-react'
import { variantUrl, type AssetView } from '@/api/hooks/assets'
import { formatBytes } from '@/lib/format-bytes'
import { extensionOf, familyOf } from '@/lib/mime'

/** The width a tile's picture is asked at (spec §9.1). */
export const TILE_WIDTH = 320

/** `471 KB · 2400 × 1350`, or the size alone for a file with no dimensions. */
export function assetMeta(asset: AssetView): string {
  const size = formatBytes(asset.size)
  return asset.width !== null && asset.height !== null
    ? `${size} · ${asset.width} × ${asset.height}`
    : size
}

const ICONS: Record<string, LucideIcon> = {
  document: FileText,
  video: Film,
  audio: Music,
  font: Type,
}

/** Whether the tile can draw the file itself: an image the browser can show. */
export function hasPicture(asset: AssetView): boolean {
  return asset.mime.startsWith('image/')
}

/**
 * The picture, or the stand-in for one: a type icon and the extension, both
 * hidden from assistive technology because the name beside them already says
 * what the file is. Shared by the grid, the picker and the form field, so a
 * PDF looks like the same PDF everywhere.
 */
export function AssetThumb({ asset, className }: { asset: AssetView; className?: string }) {
  if (hasPicture(asset)) {
    return (
      <img
        src={variantUrl(asset, TILE_WIDTH, 'webp')}
        // Decorative here: the tile is named by the file's name, and reading
        // the alt text as well would announce the file twice.
        alt=""
        role="presentation"
        loading="lazy"
        className={cn('size-full object-contain', className)}
      />
    )
  }
  const Icon = ICONS[familyOf(asset.mime)] ?? File
  return (
    <div aria-hidden="true" className={cn('flex size-full flex-col items-center justify-center gap-1', className)}>
      <Icon className="size-8 text-muted-foreground" />
      <span className="text-xs font-medium text-muted-foreground">{extensionOf(asset)}</span>
    </div>
  )
}

interface AssetTileProps {
  asset: AssetView
  onOpen: (asset: AssetView) => void
  /** For the picker, where a tile is an option rather than a button. */
  selected?: boolean
}

/**
 * One file as a button (spec §9.1): the preview, the name, and the size and
 * dimensions under it. Named by the name and described by the meta, so a
 * screen reader hears "hero.jpg, button, 471 KB · 2400 × 1350" and not the
 * three run together as one name.
 */
export function AssetTile({ asset, onOpen, selected = false }: AssetTileProps) {
  const id = useId()
  return (
    <button
      type="button"
      aria-labelledby={`${id}-name`}
      aria-describedby={`${id}-meta`}
      onClick={() => onOpen(asset)}
      className={cn(
        'flex w-full flex-col gap-2 rounded-lg border p-2 text-left outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50',
        selected && 'ring-3 ring-ring',
      )}
    >
      <div className="aspect-[4/3] w-full overflow-hidden rounded bg-muted">
        <AssetThumb asset={asset} />
      </div>
      <span id={`${id}-name`} className="truncate text-sm font-medium">
        {asset.name}
      </span>
      <span id={`${id}-meta`} className="text-xs text-muted-foreground">
        {assetMeta(asset)}
      </span>
    </button>
  )
}
```

`src/components/media/asset-grid.tsx`:

```tsx
import { Button } from '@/components/ui/button'
import { AssetTile } from './asset-tile'
import type { AssetView } from '@/api/hooks/assets'

export interface AssetListProps {
  assets: AssetView[]
  onOpen: (asset: AssetView) => void
  hasNextPage: boolean
  isFetchingNextPage: boolean
  onLoadMore: () => void
}

/** The next page, while there is one — a button, so a person asks for it. */
export function LoadMore({ hasNextPage, isFetchingNextPage, onLoadMore }: Omit<AssetListProps, 'assets' | 'onOpen'>) {
  if (!hasNextPage) return null
  return (
    <div className="flex justify-center">
      <Button variant="outline" onClick={onLoadMore} disabled={isFetchingNextPage}>
        {isFetchingNextPage ? 'Loading…' : 'Load more'}
      </Button>
    </div>
  )
}

/**
 * The tiles (spec §9.1): a `list` of `listitem`s, each holding one button, so
 * a screen reader announces "list, 24 items" on the way in and the arrow keys
 * are the browser's own.
 */
export function AssetGrid({ assets, onOpen, ...paging }: AssetListProps) {
  return (
    <div className="flex flex-col gap-4">
      <ul aria-label="Files" className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3">
        {assets.map((asset) => (
          <li key={asset.id}>
            <AssetTile asset={asset} onOpen={onOpen} />
          </li>
        ))}
      </ul>
      <LoadMore {...paging} />
    </div>
  )
}
```

`src/components/media/asset-table.tsx`:

```tsx
import { formatBytes } from '@/lib/format-bytes'
import { extensionOf } from '@/lib/mime'
import { relativeTime } from '@/lib/relative-time'
import { LoadMore, type AssetListProps } from './asset-grid'

/**
 * The same files as rows (spec §9.1): for a library somebody scans by name
 * or sorts in their head by date, where a wall of thumbnails is slower than a
 * column. The name is the same button the tile is, so the sheet opens the
 * same way from either layout.
 */
export function AssetTable({ assets, onOpen, ...paging }: AssetListProps) {
  return (
    <div className="flex flex-col gap-4">
      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Files</caption>
          <thead className="border-b text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-2 font-medium">Name</th>
              <th scope="col" className="px-4 py-2 font-medium">Type</th>
              <th scope="col" className="px-4 py-2 font-medium">Size</th>
              <th scope="col" className="px-4 py-2 font-medium">Dimensions</th>
              <th scope="col" className="px-4 py-2 font-medium">Uploaded</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {assets.map((asset) => (
              <tr key={asset.id}>
                <td className="px-4 py-2">
                  <button
                    type="button"
                    onClick={() => onOpen(asset)}
                    className="rounded text-left font-medium outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    {asset.name}
                  </button>
                </td>
                <td className="px-4 py-2 text-muted-foreground">{extensionOf(asset)}</td>
                <td className="px-4 py-2 text-muted-foreground tabular-nums">{formatBytes(asset.size)}</td>
                <td className="px-4 py-2 text-muted-foreground tabular-nums">
                  {asset.width !== null && asset.height !== null ? `${asset.width} × ${asset.height}` : '—'}
                </td>
                <td className="px-4 py-2 text-muted-foreground">
                  <time dateTime={asset.createdAt}>{relativeTime(asset.createdAt)}</time>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <LoadMore {...paging} />
    </div>
  )
}
```

(`relativeTime` is the existing `src/lib/relative-time.ts` export; check its signature there — it takes an ISO string and an optional `now`.)

- [ ] **Step 6: GREEN — the route**

`src/routes/_app/p.$project/media.tsx`:

```tsx
import { useDeferredValue, useRef, useState } from 'react'
import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { Upload } from 'lucide-react'
import { useAssets } from '@/api/hooks/assets'
import { AssetGrid } from '@/components/media/asset-grid'
import { AssetTable } from '@/components/media/asset-table'
import { LayoutToggle } from '@/components/media/layout-toggle'
import { useLayoutChoice } from '@/components/media/use-layout-choice'
import { useBreadcrumb } from '@/components/shell/use-shell-slots'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { Skeleton } from '@/components/ui/skeleton'
import { formatBytes } from '@/lib/format-bytes'
import { TYPE_FILTERS, type TypeFilter } from '@/lib/mime'
import type { AssetView } from '@/api/hooks/assets'

const shell = getRouteApi('/_app/p/$project')

export const Route = createFileRoute('/_app/p/$project/media')({
  component: MediaPage,
})

/** The API caps `q` at 100 characters; sending more is a 422 about nothing. */
const MAX_QUERY = 100

/** As many placeholder tiles as a first page fills at 1280 px. */
const SKELETON_TILES = 12

/** `1.2 GB of 5 GB used`, or `1.2 GB used` where nothing bounds it (spec §9.1). */
export function usageLine(usage: { bytes: number; quotaBytes: number | null }): string {
  return usage.quotaBytes === null
    ? `${formatBytes(usage.bytes)} used`
    : `${formatBytes(usage.bytes)} of ${formatBytes(usage.quotaBytes)} used`
}

/** What the filter-empty state says, given which filters are set. */
export function noMatchDescription(q: string, type: TypeFilter): string {
  const called = q ? ` called “${q}”` : ''
  const ofType = type === 'all' ? '' : ' of that type'
  return `Nothing here is${called}${ofType}.`
}

/**
 * The files of one project (spec §9.1) — every environment's, which is why
 * this page ignores the switcher: a logo is the same file on main and on
 * staging, and the section link still carries `?env=` only so a click here
 * never moves somebody between environments.
 */
function MediaPage() {
  const { project } = shell.useLoaderData()
  const [layout, setLayout] = useLayoutChoice(project.slug)
  const [q, setQ] = useState('')
  const [type, setType] = useState<TypeFilter>('all')
  // Deferred rather than debounced: the box stays responsive and the listing
  // follows a beat behind, which is what a search box over a network wants.
  const deferredQ = useDeferredValue(q.trim().slice(0, MAX_QUERY))
  const mime = TYPE_FILTERS.find((filter) => filter.value === type)?.mime
  const assets = useAssets(project.slug, {
    ...(deferredQ ? { q: deferredQ } : {}),
    ...(mime ? { mime: [mime] } : {}),
  })
  const [open, setOpen] = useState<AssetView | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  useBreadcrumb([{ label: 'Media' }])

  const filtered = deferredQ !== '' || type !== 'all'
  const empty = assets.isSuccess && assets.items.length === 0

  const uploadButton = (
    <Button onClick={() => fileInput.current?.click()}>
      <Upload aria-hidden="true" />
      Upload files
    </Button>
  )

  const list = layout === 'grid' ? AssetGrid : AssetTable

  return (
    <div data-testid="media-drop-target" className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-semibold">Media</h1>
          <p className="text-sm text-muted-foreground">
            Files shared by every environment of this project.
          </p>
          {assets.usage ? (
            <p className="mt-1 text-sm text-muted-foreground">{usageLine(assets.usage)}</p>
          ) : null}
        </div>
        {/* The header offers the upload whenever there is a list — or a filter
            hiding one; the empty state below is the only offer when the
            project holds nothing at all. */}
        {empty && !filtered ? null : uploadButton}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-60 flex-1 flex-col gap-1">
          <label htmlFor="media-search" className="text-xs font-medium text-muted-foreground">
            Search by name
          </label>
          <Input
            ref={searchRef}
            id="media-search"
            type="search"
            value={q}
            onChange={(event) => setQ(event.target.value)}
            maxLength={MAX_QUERY}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="media-type" className="text-xs font-medium text-muted-foreground">
            Type
          </label>
          <NativeSelect
            id="media-type"
            value={type}
            onChange={(event) => setType(event.target.value as TypeFilter)}
          >
            {TYPE_FILTERS.map((filter) => (
              <option key={filter.value} value={filter.value}>
                {filter.label}
              </option>
            ))}
          </NativeSelect>
        </div>
        <LayoutToggle value={layout} onChange={setLayout} />
      </div>

      {/* Wired by the upload task; `multiple` because a folder of files is the
          ordinary case. Hidden rather than `sr-only`: the button above is the
          control, and a second tab stop would be the same thing twice. */}
      <input ref={fileInput} type="file" multiple hidden aria-hidden="true" tabIndex={-1} />

      {assets.isPending ? (
        <div
          role="status"
          aria-live="polite"
          aria-busy="true"
          aria-label="Loading files"
          className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3"
        >
          {Array.from({ length: SKELETON_TILES }, (_, i) => (
            <Skeleton key={i} className="aspect-[4/3] w-full" />
          ))}
        </div>
      ) : assets.isError ? (
        <ErrorState error={assets.error} onRetry={assets.refetch} />
      ) : empty && filtered ? (
        <EmptyState
          title="No files match"
          description={noMatchDescription(deferredQ, type)}
          action={
            <Button
              variant="outline"
              onClick={() => {
                setQ('')
                setType('all')
                searchRef.current?.focus()
              }}
            >
              Clear filters
            </Button>
          }
        />
      ) : empty ? (
        <EmptyState
          title="No files yet"
          description="Upload images, PDFs and other files here, then place them in documents from the editor. Every uploaded file is public to anyone with its link."
          action={uploadButton}
        />
      ) : (
        list({
          assets: assets.items,
          onOpen: setOpen,
          hasNextPage: assets.hasNextPage,
          isFetchingNextPage: assets.isFetchingNextPage,
          onLoadMore: assets.fetchNextPage,
        })
      )}
      {/* `open` is handed to the sheet in Task 4; until then it is state the
          tile writes and nothing reads. */}
    </div>
  )
}
```

`useAssets` gains `isSuccess: query.isSuccess` in Task 1's hook (add it now; the hook test's shape assertion is unaffected). The `list(...)` call is a plain function call on purpose — both components take `AssetListProps` and the page should not remount the whole grid when the layout flips; if the React compiler lint objects to calling a component as a function, render `layout === 'grid' ? <AssetGrid {...props} /> : <AssetTable {...props} />` with `props` built once.

- [ ] **Step 7: The Schemas page test gains Media**

`test/schemas/schemas-page.test.tsx`'s "marks Schemas as the page being looked at" already asserts exactly one `aria-current`; nothing to change — but run it, because a prefix bug in the new link would fail it.

- [ ] **Step 8: Run**

Run: `npm test -w apps/dashboard && npm run lint`
Expected: PASS; `src/routeTree.gen.ts` now names `/_app/p/$project/media`.

- [ ] **Step 9: Commit**

```bash
git add -A
git commit -m "feat(dashboard): a Media page for a project's files

The files a project holds are shared by every environment, so they get a
section of their own beside Documents and Schemas rather than a folder in
the tree. The page lists them as tiles or as a table, searches by name,
filters by type through the API's own mime family, pages with a button
rather than a drain, remembers the layout per project, and has its four
states: a skeleton grid under the real header, an empty state that says
every file is public, a filter-empty state that keeps focus in the search
box, and the API's sentence with a retry."
```

---

### Task 3: Upload — button and drop, one queue, progress, refusals under the file

**Files:**
- Create: `src/components/media/use-upload-queue.ts`, `src/components/media/upload-panel.tsx`, `src/components/media/drop-zone.tsx`
- Modify: `src/routes/_app/p.$project/media.tsx`
- Test: `test/media/upload-queue.test.tsx`

**Interfaces:**
- Consumes: `useUploadAsset(slug)`, `useAssetMaxBytes(slug)`, `formatBytes`, `errorMessage`/`isApiError`.
- Produces: `useUploadQueue({ slug, onUploaded?: (asset: AssetView, existed: boolean) => void }) → { rows: UploadRow[]; add: (files: File[]) => void; dismiss: (id: string) => void; retry: (id: string) => void; summary: string }` where
  `UploadRow = { id: string; file: File; name: string; status: 'queued' | 'uploading' | 'done' | 'duplicate' | 'failed'; progress: number /* 0–100 */; message: string | null; retryable: boolean }` and `summary` is `"<finished> of <total> uploaded"`.
- Produces: `UploadPanel({ rows, onDismiss, onRetry, summary })` — the pinned panel: a polite live region carrying `summary`, one row per file with the name, a `progressbar` and its state.
- Produces: `DropZone({ onFiles, children, className? })` — wraps its children as a drop target and draws "Drop to upload" over them while files are dragged across.
- Produces the sentences: `Files may be at most <cap>.` (pre-flight, from `formatBytes(assetMaxBytes)`), `Too many uploads at once; try again in a minute.` (429), `Uploaded`, `Already in this project`, `Dismiss`, `Retry`, `Drop to upload`.

- [ ] **Step 1: RED — the queue**

`test/media/upload-queue.test.tsx`:

```tsx
import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { fx } from '../msw/fixtures'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'

const ASSETS = '/api/v1/projects/:project/assets'

const png = (name = 'dot.png') => new File([fx.pngBytes], name, { type: 'image/png' })
const png2 = (name = 'two.png') => new File([fx.pngBytes2x2], name, { type: 'image/png' })

/** The page with the hidden input Playwright's file chooser and this both feed. */
async function openMedia() {
  await renderRoute('/p/acme/media')
  await screen.findByRole('list', { name: 'Files' })
  return screen.getByTestId('media-drop-target').querySelector('input[type="file"]') as HTMLInputElement
}

describe('the upload queue', () => {
  it('uploads a chosen file, shows a bar with its progress, and says Uploaded', async () => {
    const input = await openMedia()
    await userEvent.upload(input, png2())

    const panel = await screen.findByRole('region', { name: 'Uploads' })
    const row = within(panel).getByRole('listitem', { name: 'two.png' })
    const bar = within(row).getByRole('progressbar', { name: 'Uploading two.png' })
    expect(bar).toHaveAttribute('aria-valuemin', '0')
    expect(bar).toHaveAttribute('aria-valuemax', '100')
    await waitFor(() => expect(within(row).getByText('Uploaded')).toBeInTheDocument())
    expect(bar).toHaveAttribute('aria-valuenow', '100')
    // The grid refreshes with the new file on top.
    const list = screen.getByRole('list', { name: 'Files' })
    await waitFor(() =>
      expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent('two.png'),
    )
  })

  it('says a file the project already holds is already here', async () => {
    const input = await openMedia()
    await userEvent.upload(input, png('copy-of-dot.png'))
    const row = await screen.findByRole('listitem', { name: 'copy-of-dot.png' })
    await waitFor(() => expect(within(row).getByText('Already in this project')).toBeInTheDocument())
  })

  it('refuses a file over the cap before sending it, in the API\'s words', async () => {
    const requests: string[] = []
    server.events.on('request:start', ({ request }) => requests.push(request.method + ' ' + new URL(request.url).pathname))
    state.assetMaxBytes = 100
    const input = await openMedia()
    const big = new File([new Uint8Array(101)], 'big.png', { type: 'image/png' })
    await userEvent.upload(input, big)

    const row = await screen.findByRole('listitem', { name: 'big.png' })
    expect(within(row).getByRole('alert')).toHaveTextContent('Files may be at most 100 B.')
    expect(requests.filter((r) => r === 'POST /api/v1/projects/acme/assets')).toHaveLength(0)
    expect(within(row).queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('places a 422 under the file it is about, and a 413 and a quota 409 the same way', async () => {
    const input = await openMedia()
    const exe = new File([new Uint8Array([0x4d, 0x5a, 0, 0])], 'setup.png', { type: 'image/png' })
    await userEvent.upload(input, exe)
    const refused = await screen.findByRole('listitem', { name: 'setup.png' })
    await waitFor(() =>
      expect(within(refused).getByRole('alert')).toHaveTextContent(
        'Files of type "application/x-msdownload" are not allowed.',
      ),
    )

    server.use(
      http.post(ASSETS, () =>
        HttpResponse.json(
          { error: 'payload_too_large', message: 'Files may be at most 25 MB.' },
          { status: 413 },
        ),
      ),
    )
    await userEvent.upload(input, png2('huge.png'))
    const huge = await screen.findByRole('listitem', { name: 'huge.png' })
    await waitFor(() =>
      expect(within(huge).getByRole('alert')).toHaveTextContent('Files may be at most 25 MB.'),
    )

    server.use(
      http.post(ASSETS, () =>
        HttpResponse.json(
          {
            error: 'quota_exceeded',
            message: 'This project has used 4.9 GB of its 5 GB; delete something first.',
            usedBytes: 1,
            quotaBytes: 2,
          },
          { status: 409 },
        ),
      ),
    )
    await userEvent.upload(input, png2('last.png'))
    const last = await screen.findByRole('listitem', { name: 'last.png' })
    await waitFor(() =>
      expect(within(last).getByRole('alert')).toHaveTextContent(
        'This project has used 4.9 GB of its 5 GB; delete something first.',
      ),
    )
    // No banner: every one of these is about its file, and is under it.
    expect(screen.queryByTestId('form-banner')).toBeNull()
  })

  it('offers Retry on a 429, and the retry goes through', async () => {
    state.uploadsUntilRateLimited = 0
    const input = await openMedia()
    await userEvent.upload(input, png2())
    const row = await screen.findByRole('listitem', { name: 'two.png' })
    await waitFor(() =>
      expect(within(row).getByRole('alert')).toHaveTextContent(
        'Too many uploads at once; try again in a minute.',
      ),
    )
    state.uploadsUntilRateLimited = null
    await userEvent.click(within(row).getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(within(row).getByText('Uploaded')).toBeInTheDocument())
  })

  it('runs two at a time, and announces how many have finished', async () => {
    let inFlight = 0
    let peak = 0
    const release: (() => void)[] = []
    server.use(
      http.post(ASSETS, async () => {
        inFlight += 1
        peak = Math.max(peak, inFlight)
        await new Promise<void>((resolve) => release.push(resolve))
        inFlight -= 1
        return HttpResponse.json(fx.assetView({ name: 'x.png' }), { status: 201 })
      }),
    )
    const input = await openMedia()
    await userEvent.upload(input, [png2('a.png'), png2('b.png'), png2('c.png'), png2('d.png'), png2('e.png')])
    await waitFor(() => expect(release).toHaveLength(2))
    expect(peak).toBe(2)
    const status = screen.getByRole('status', { name: 'Upload progress' })
    expect(status).toHaveTextContent('0 of 5 uploaded')
    release.shift()!()
    await waitFor(() => expect(status).toHaveTextContent('1 of 5 uploaded'))
    await waitFor(() => expect(release).toHaveLength(3))
    for (const go of release.splice(0)) go()
    await waitFor(() => expect(release).toHaveLength(2))
    for (const go of release.splice(0)) go()
    await waitFor(() => expect(status).toHaveTextContent('5 of 5 uploaded'))
    expect(peak).toBe(2)
  })

  it('removes a row with Dismiss', async () => {
    const input = await openMedia()
    await userEvent.upload(input, png2())
    const row = await screen.findByRole('listitem', { name: 'two.png' })
    await waitFor(() => expect(within(row).getByText('Uploaded')).toBeInTheDocument())
    await userEvent.click(within(row).getByRole('button', { name: 'Dismiss two.png' }))
    expect(screen.queryByRole('listitem', { name: 'two.png' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Uploads' })).toBeNull()
  })

  it('takes a drop over the page as an upload, and says so while dragging', async () => {
    await openMedia()
    const target = screen.getByTestId('media-drop-target')
    const transfer = { files: [png2('dropped.png')], types: ['Files'] }
    await userEvent.pointer({ target })
    target.dispatchEvent(Object.assign(new Event('dragenter', { bubbles: true }), { dataTransfer: transfer }))
    expect(await screen.findByText('Drop to upload')).toBeInTheDocument()
    target.dispatchEvent(Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: transfer }))
    const row = await screen.findByRole('listitem', { name: 'dropped.png' })
    await waitFor(() => expect(within(row).getByText('Uploaded')).toBeInTheDocument())
    expect(screen.queryByText('Drop to upload')).toBeNull()
  })

  it('offers the upload from the empty state too', async () => {
    state.assets = []
    state.assetBytes = 0
    await renderRoute('/p/acme/media')
    const button = await screen.findByRole('button', { name: 'Upload files' })
    const click = vi.spyOn(HTMLInputElement.prototype, 'click')
    await userEvent.click(button)
    expect(click).toHaveBeenCalled()
    click.mockRestore()
  })
})
```

Run: `npm test -w apps/dashboard -- test/media/upload-queue` — FAIL (no panel, no queue, the input does nothing).

- [ ] **Step 2: GREEN — the queue hook**

`src/components/media/use-upload-queue.ts`:

```ts
import { useCallback, useEffect, useRef, useState } from 'react'
import { isApiError } from '@/api/errors'
import { useAssetMaxBytes, useUploadAsset, type AssetView } from '@/api/hooks/assets'
import { copy } from '@/lib/copy'
import { formatBytes } from '@/lib/format-bytes'

/** How many files go up at once (spec §9.2): enough to fill a connection, few enough never to trip the limiter. */
const CONCURRENCY = 2

export type UploadStatus = 'queued' | 'uploading' | 'done' | 'duplicate' | 'failed'

export interface UploadRow {
  id: string
  file: File
  name: string
  status: UploadStatus
  /** 0–100, what the bar shows. */
  progress: number
  /** Why it failed, under the file — or `null`. */
  message: string | null
  /** Whether trying the same file again could go differently. */
  retryable: boolean
}

/** What a 429 says: the API's envelope names the window, this names the fix. */
export const TOO_MANY = 'Too many uploads at once; try again in a minute.'

/** What a file over the cap is refused with, before any request (spec §9.2). */
export function overCapMessage(maxBytes: number): string {
  return `Files may be at most ${formatBytes(maxBytes)}.`
}

let nextRow = 0

interface Options {
  slug: string
  /** Every file that landed — new or already here — as it lands. */
  onUploaded?: (asset: AssetView, existed: boolean) => void
}

/**
 * One queue for both ways in (spec §9.2): the button and a drop both `add`,
 * and the rows are what the panel draws.
 *
 * Two at a time, by a scheduler that runs whenever the rows change: a slot
 * frees, the next queued row takes it. The pre-flight cap refuses a file
 * before a byte is sent, in the sentence the API would have used, so the
 * one number the deployment set is honoured on both ends. Everything else
 * is the server's verdict, placed under the file it is about — `fields.file`
 * for a 422, the envelope's `message` for a 413 or a 409, because on an
 * upload there is only one thing a refusal can be about.
 */
export function useUploadQueue({ slug, onUploaded }: Options) {
  const [rows, setRows] = useState<UploadRow[]>([])
  const upload = useUploadAsset(slug)
  const maxBytes = useAssetMaxBytes(slug)
  const inFlight = useRef(0)
  // The latest callback, so a row that finishes after a re-render calls the
  // caller's current one rather than the one it was queued under.
  const onUploadedRef = useRef(onUploaded)
  onUploadedRef.current = onUploaded

  const patch = useCallback((id: string, change: Partial<UploadRow>) => {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...change } : row)))
  }, [])

  const add = useCallback(
    (files: File[]) => {
      const fresh: UploadRow[] = files.map((file) => {
        const tooBig = maxBytes !== undefined && file.size > maxBytes
        return {
          id: `u${(nextRow += 1)}`,
          file,
          name: file.name,
          status: tooBig ? 'failed' : 'queued',
          progress: 0,
          message: tooBig ? overCapMessage(maxBytes) : null,
          retryable: false,
        }
      })
      setRows((current) => [...current, ...fresh])
    },
    [maxBytes],
  )

  const dismiss = useCallback((id: string) => {
    setRows((current) => current.filter((row) => row.id !== id))
  }, [])

  const retry = useCallback((id: string) => {
    setRows((current) =>
      current.map((row) =>
        row.id === id ? { ...row, status: 'queued', progress: 0, message: null, retryable: false } : row,
      ),
    )
  }, [])

  // The scheduler. An effect rather than a call inside `add`, so a slot that
  // frees when a row finishes starts the next one without `add` being called
  // again — and so a Retry is nothing more than putting a row back to queued.
  useEffect(() => {
    const queued = rows.filter((row) => row.status === 'queued')
    while (inFlight.current < CONCURRENCY && queued.length > 0) {
      const row = queued.shift()!
      inFlight.current += 1
      patch(row.id, { status: 'uploading' })
      upload
        .mutateAsync({
          file: row.file,
          onProgress: (loaded, total) =>
            patch(row.id, { progress: total > 0 ? Math.round((loaded / total) * 100) : 0 }),
        })
        .then(({ asset, existed }) => {
          patch(row.id, { status: existed ? 'duplicate' : 'done', progress: 100 })
          onUploadedRef.current?.(asset, existed)
        })
        .catch((error: unknown) => {
          patch(row.id, { status: 'failed', ...refusal(error) })
        })
        .finally(() => {
          inFlight.current -= 1
          // One more pass, for the row that was waiting on this slot.
          setRows((current) => [...current])
        })
    }
  }, [rows, patch, upload])

  const finished = rows.filter((row) => row.status === 'done' || row.status === 'duplicate').length
  const summary = rows.length === 0 ? '' : `${finished} of ${rows.length} uploaded`

  return { rows, add, dismiss, retry, summary }
}

/** The sentence for a failed row, and whether a Retry is worth offering. */
function refusal(error: unknown): { message: string; retryable: boolean } {
  if (!isApiError(error)) {
    // A dropped connection: the same file can go up once it is back.
    return { message: copy.somethingWentWrong, retryable: true }
  }
  if (error.status === 429) return { message: TOO_MANY, retryable: true }
  // A 422 about the file, or a 413 / 409 that has no field because there is
  // only one thing it can be about. Retrying the same bytes changes nothing.
  return { message: error.fields.file ?? error.fields._form ?? error.message, retryable: false }
}
```

- [ ] **Step 3: GREEN — the panel and the drop zone**

`src/components/media/upload-panel.tsx`:

```tsx
import { useId } from 'react'
import { Button } from '@/components/ui/button'
import type { UploadRow } from './use-upload-queue'

interface UploadPanelProps {
  rows: UploadRow[]
  summary: string
  onDismiss: (id: string) => void
  onRetry: (id: string) => void
}

/** What a finished row says (spec §9.2). */
const STATE: Record<UploadRow['status'], string> = {
  queued: 'Waiting',
  uploading: 'Uploading',
  done: 'Uploaded',
  duplicate: 'Already in this project',
  failed: '',
}

/**
 * The queue, pinned above the grid: one row per file, a bar, and its state.
 *
 * The count is the live region and the rows are not, for the reason the
 * schema problems list gives: "3 of 5 uploaded" is what changes and what is
 * worth hearing; a bar moving from 41 to 42 per cent is not. A refusal is
 * `role="alert"` on its own row, so it interrupts once and stays where the
 * file is (spec §9.2, §9.4).
 */
export function UploadPanel({ rows, summary, onDismiss, onRetry }: UploadPanelProps) {
  const headingId = useId()
  if (rows.length === 0) return null
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2 rounded-xl border p-3">
      <div className="flex items-center justify-between">
        <h2 id={headingId} className="text-sm font-medium">
          Uploads
        </h2>
        <p role="status" aria-live="polite" aria-label="Upload progress" className="text-xs text-muted-foreground">
          {summary}
        </p>
      </div>
      <ul className="flex flex-col gap-2">
        {rows.map((row) => (
          <li key={row.id} aria-label={row.name} className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm">{row.name}</span>
              {row.status === 'failed' ? null : (
                <span className="text-xs text-muted-foreground">{STATE[row.status]}</span>
              )}
              {row.retryable ? (
                <Button size="sm" variant="outline" onClick={() => onRetry(row.id)}>
                  Retry
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Dismiss ${row.name}`}
                onClick={() => onDismiss(row.id)}
              >
                Dismiss
              </Button>
            </div>
            {row.status === 'failed' ? (
              <p role="alert" className="text-sm text-destructive">
                {row.message}
              </p>
            ) : (
              <div
                role="progressbar"
                aria-label={`Uploading ${row.name}`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={row.progress}
                className="h-1.5 w-full overflow-hidden rounded bg-muted"
              >
                <div className="h-full bg-primary transition-[width]" style={{ width: `${row.progress}%` }} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
```

`src/components/media/drop-zone.tsx`:

```tsx
import { useRef, useState, type DragEvent, type ReactNode } from 'react'
import { cn } from 'cn'

interface DropZoneProps {
  onFiles: (files: File[]) => void
  children: ReactNode
  className?: string
}

/** Whether a drag carries files, rather than text or a link from the page. */
function carriesFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files')
}

/**
 * Its children as a drop target (spec §9.1): the whole page, or the whole
 * picker. A counter rather than a flag, because `dragleave` fires on every
 * child the pointer crosses and a flag would flicker the overlay off over
 * every tile.
 *
 * Purely additive: nothing here is the only way to upload, so the overlay
 * is `aria-hidden` and a keyboard user is served by the button beside it.
 */
export function DropZone({ onFiles, children, className }: DropZoneProps) {
  const [over, setOver] = useState(false)
  const depth = useRef(0)

  return (
    <div
      className={cn('relative', className)}
      onDragEnter={(event) => {
        if (!carriesFiles(event)) return
        depth.current += 1
        setOver(true)
      }}
      onDragOver={(event) => {
        if (!carriesFiles(event)) return
        // Without this the browser opens the file instead of dropping it.
        event.preventDefault()
      }}
      onDragLeave={(event) => {
        if (!carriesFiles(event)) return
        depth.current = Math.max(0, depth.current - 1)
        if (depth.current === 0) setOver(false)
      }}
      onDrop={(event) => {
        if (!carriesFiles(event)) return
        event.preventDefault()
        depth.current = 0
        setOver(false)
        const files = Array.from(event.dataTransfer?.files ?? [])
        if (files.length > 0) onFiles(files)
      }}
    >
      {children}
      {over ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-ring bg-background/80 text-lg font-medium"
        >
          Drop to upload
        </div>
      ) : null}
    </div>
  )
}
```

- [ ] **Step 4: GREEN — wire the page**

`src/routes/_app/p.$project/media.tsx`: the page's root becomes `<DropZone onFiles={queue.add} className="mx-auto flex w-full max-w-6xl flex-col gap-6"><div data-testid="media-drop-target" …>` — keep `data-testid` on the element that receives the events (the `DropZone`'s own `div`; simplest is to give `DropZone` a `data-testid` pass-through and drop the inner one). The queue:

```tsx
  const queue = useUploadQueue({ slug: project.slug })
  // …the hidden input:
  <input
    ref={fileInput}
    type="file"
    multiple
    hidden
    aria-hidden="true"
    tabIndex={-1}
    onChange={(event) => {
      queue.add(Array.from(event.target.files ?? []))
      // So the same file can be chosen twice in a row: a `change` only fires
      // when the value changes, and a refused file is exactly the one somebody
      // fixes and picks again.
      event.target.value = ''
    }}
  />
  // …pinned above the grid, after the filters row:
  <UploadPanel rows={queue.rows} summary={queue.summary} onDismiss={queue.dismiss} onRetry={queue.retry} />
```

No `onUploaded` here: `useUploadAsset` already invalidates `['assets', slug]`, so a finished upload refreshes the listing on its own with the asset first, because the API orders by upload time. A dedup's asset keeps its original place — the listing is a keyset on `createdAt` and the record is unchanged — and its row says so.

- [ ] **Step 5: Run**

Run: `npm test -w apps/dashboard && npm run lint`
Expected: PASS. If the drag test's synthetic `dataTransfer` is not read by React's synthetic event in jsdom, dispatch with `fireEvent.dragEnter(target, { dataTransfer: transfer })` from Testing Library instead — same assertion.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat(dashboard): an upload queue that says where each file stands

The button and a drop feed one queue, two files at a time so a folder of
forty never trips the rate limit. Each row has a progress bar from the XHR
transport and, when refused, the reason under the file it is about: a
file over the cap is refused before a byte is sent in the API's own
sentence, a 422 lands from fields.file, a 413 and a quota 409 from their
message, and a 429 gets a Retry. A finished row says Uploaded or Already
in this project, and the count is the one live region."
```

---

### Task 4: The detail sheet — preview, name and alt text, details, copy URL, Used by, delete

**Files:**
- Create: `src/components/media/{asset-sheet,asset-preview,asset-details-form,asset-used-by,delete-asset}.tsx`, `src/components/media/use-asset-referrers.ts`
- Modify: `src/routes/_app/p.$project/media.tsx`
- Test: `test/media/asset-sheet.test.tsx`

**Interfaces:**
- Consumes: `useAsset`, `useUpdateAsset`, `useDeleteAsset`, `useAssetReferences`, `variantUrl`, `assetInUseMessage`, `formatBytes`, `useApiForm`/`ApiForm`/`Field`, `ConfirmDialog`, `Sheet`, `relativeTime`, `documentPath`, `folderOf`.
- Produces: `AssetSheet({ slug, asset: AssetView | null, defaultEnv: string, onOpenChange: (open: boolean) => void })` — open while `asset` is not `null`; titled with the asset's name.
- Produces: `AssetPreview({ asset })` — an `img` at `variantUrl(asset, 960, 'webp')` whose alt is `asset.alt` or `Preview of <name>`; an `object` for a PDF, `video`/`audio` with controls; otherwise the icon and `No preview for this type.`
- Produces: `AssetDetailsForm({ slug, asset })` — `Name` and `Alt text`, `Save` enabled while dirty, 422s under their fields, the rest in the form banner.
- Produces: `AssetUsedBy({ slug, asset, defaultEnv })` — four states; rows `main · landing/spring · en` linking to `/p/:project/docs/<key>?env=&locale=`, paths under them, capped at 50 places with `and N more`.
- Produces: `useAssetReferrers(slug, id, { enabled }) → { count, blocked, reason, refusal }` — documents (distinct `env · key`), `Used by N documents`, and the refusal sentence `assetInUseMessage` would build.
- Produces: `DeleteAsset({ slug, asset, referrers, onDeleted })` — the `Delete file` button (`aria-disabled` + `aria-description` while blocked) and its `ConfirmDialog`.
- Produces the sentences: `Preview of <name>`, `No preview for this type.`, `Name`, `Alt text`, `Describes the image to someone who cannot see it. Leave it empty for a decorative image.`, `Save`, `Type`, `Size`, `Dimensions`, `Uploaded`, `Copy URL`, `Copy as JSON`, `Copied`, `Could not copy.`, `Used by`, `Checking where this file is used…`, `Not used by any document.`, `Could not check where this file is used.`, `Retry`, `and N more`, `Delete file`, `Delete this file?`, `Its URL will stop working everywhere it is embedded.`, `Used by N documents`.

- [ ] **Step 1: RED**

`test/media/asset-sheet.test.tsx`:

```tsx
import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { fx } from '../msw/fixtures'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'

const REFERENCES = '/api/v1/projects/:project/assets/:id/references'
const ASSET = '/api/v1/projects/:project/assets/:id'

async function openSheet(name = 'dot.png') {
  await renderRoute('/p/acme/media')
  await userEvent.click(await screen.findByRole('button', { name }))
  return screen.findByRole('dialog', { name })
}

/** A page in `main` pointing at the seeded PNG from two slots, and one in German. */
function pointAtDot() {
  const id = state.assets[0].id
  state.documents.set(
    documentId('landing/spring', 'en'),
    fx.documentView({ key: 'landing/spring', content: { hero: { $asset: id }, footer: { logo: { $asset: id } } } }),
  )
  state.documents.set(
    documentId('landing/spring', 'de'),
    fx.documentView({ key: 'landing/spring', locale: 'de', content: { hero: { $asset: id } } }),
  )
  return id
}

describe('the detail sheet', () => {
  it('opens from a tile, titled with the file, with a preview and the details', async () => {
    const sheet = await openSheet()
    expect(within(sheet).getByRole('img', { name: 'Preview of dot.png' })).toHaveAttribute(
      'src',
      state.assets[0].url,
    )
    const details = within(sheet).getByRole('list', { name: 'Details' })
    expect(details).toHaveTextContent('Typeimage/png')
    expect(details).toHaveTextContent('Size67 B')
    expect(details).toHaveTextContent('Dimensions1 × 1')
    expect(details).toHaveTextContent(/Uploaded.*by you/)
    expect(within(sheet).getByText(state.assets[0].url)).toBeInTheDocument()
  })

  it('uses the alt text as the preview\'s name once there is one, and asks for a 960 WebP', async () => {
    state.assets[0].alt = 'A single dark pixel'
    state.assets[0].variants = { widths: [320, 640, 960], formats: ['webp'] }
    const sheet = await openSheet()
    const img = within(sheet).getByRole('img', { name: 'A single dark pixel' })
    expect(img).toHaveAttribute('src', `${state.assets[0].url}?w=960&f=webp`)
  })

  it('draws a PDF in its own element, and says so for a type it cannot draw', async () => {
    const pdf = await openSheet('note.pdf')
    expect(pdf.querySelector('object[type="application/pdf"]')).toHaveAttribute('data', state.assets[1].url)
    await userEvent.keyboard('{Escape}')

    state.assets.push(fx.storedAsset({ name: 'brand.woff2', mime: 'font/woff2', width: null, height: null, variants: null }))
    await userEvent.click(await screen.findByRole('button', { name: 'brand.woff2' }))
    const font = await screen.findByRole('dialog', { name: 'brand.woff2' })
    expect(within(font).getByText('No preview for this type.')).toBeInTheDocument()
  })

  it('saves the name and the alt text, with Save enabled only while something changed', async () => {
    const sheet = await openSheet()
    const save = within(sheet).getByRole('button', { name: 'Save' })
    expect(save).toBeDisabled()
    const alt = within(sheet).getByLabelText('Alt text')
    expect(alt).toHaveAccessibleDescription(
      'Describes the image to someone who cannot see it. Leave it empty for a decorative image.',
    )
    await userEvent.type(alt, 'One pixel')
    expect(save).toBeEnabled()
    await userEvent.click(save)
    await waitFor(() => expect(state.assets[0].alt).toBe('One pixel'))
    await waitFor(() => expect(save).toBeDisabled())
    // The tile behind reflects the change without a reload.
    expect(within(sheet).getByRole('img', { name: 'One pixel' })).toBeInTheDocument()
  })

  it('puts a 422 under the field it names', async () => {
    const sheet = await openSheet()
    const name = within(sheet).getByLabelText('Name')
    await userEvent.clear(name)
    await userEvent.type(name, ' ')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(name).toHaveAttribute('aria-invalid', 'true'))
    expect(name).toHaveAccessibleDescription('Enter a name.')
    expect(within(sheet).queryByTestId('form-banner')).toBeNull()
  })

  it('copies the URL and the JSON pointer, and announces it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    const sheet = await openSheet()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Copy URL' }))
    expect(writeText).toHaveBeenCalledWith(state.assets[0].url)
    expect(await within(sheet).findByRole('status')).toHaveTextContent('Copied')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Copy as JSON' }))
    expect(writeText).toHaveBeenLastCalledWith(`{ "$asset": "${state.assets[0].id}" }`)
  })

  it('says where the file is used, per document and environment, with the paths under it', async () => {
    pointAtDot()
    const sheet = await openSheet()
    const usedBy = within(sheet).getByRole('region', { name: 'Used by' })
    const en = await within(usedBy).findByRole('link', { name: 'main · landing/spring · en' })
    expect(en).toHaveAttribute('href', '/p/acme/docs/landing/spring?locale=en&prefix=landing%2F')
    expect(en.closest('li')).toHaveTextContent('hero')
    expect(en.closest('li')).toHaveTextContent('footer.logo')
    expect(within(usedBy).getByRole('link', { name: 'main · landing/spring · de' })).toBeInTheDocument()
  })

  it('carries the environment into the link when it is not the default one', async () => {
    const id = pointAtDot()
    server.use(
      http.get(REFERENCES, () =>
        HttpResponse.json({ usedBy: [{ env: 'staging', key: 'landing/spring', locale: 'en', path: 'hero' }] }),
      ),
    )
    const sheet = await openSheet()
    const link = await within(sheet).findByRole('link', { name: 'staging · landing/spring · en' })
    expect(link).toHaveAttribute('href', '/p/acme/docs/landing/spring?env=staging&locale=en&prefix=landing%2F')
    expect(id).toBe(state.assets[0].id)
  })

  it('has the four states of Used by', async () => {
    server.use(http.get(REFERENCES, () => delay('infinite') as never))
    let sheet = await openSheet()
    expect(within(sheet).getByRole('status', { name: 'Checking where this file is used…' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')

    server.resetHandlers()
    server.use(http.get(REFERENCES, () => HttpResponse.json({ error: 'internal', message: 'No.' }, { status: 500 })))
    await userEvent.click(await screen.findByRole('button', { name: 'dot.png' }))
    sheet = await screen.findByRole('dialog', { name: 'dot.png' })
    const usedBy = within(sheet).getByRole('region', { name: 'Used by' })
    expect(await within(usedBy).findByRole('alert')).toHaveTextContent('Could not check where this file is used.')
    server.resetHandlers()
    await userEvent.click(within(usedBy).getByRole('button', { name: 'Retry' }))
    expect(await within(usedBy).findByText('Not used by any document.')).toBeInTheDocument()
  })

  it('caps the places at fifty and counts the rest', async () => {
    server.use(
      http.get(REFERENCES, () =>
        HttpResponse.json({
          usedBy: Array.from({ length: 60 }, (_, i) => ({ env: 'main', key: `p/${i}`, locale: 'en', path: 'hero' })),
        }),
      ),
    )
    const sheet = await openSheet()
    const usedBy = within(sheet).getByRole('region', { name: 'Used by' })
    await within(usedBy).findByRole('link', { name: 'main · p/0 · en' })
    expect(within(usedBy).getAllByRole('link')).toHaveLength(50)
    expect(within(usedBy).getByText('and 10 more')).toBeInTheDocument()
  })

  it('takes Delete away while the file is used, saying why, and names the documents in the dialog', async () => {
    pointAtDot()
    const sheet = await openSheet()
    const remove = within(sheet).getByRole('button', { name: 'Delete file' })
    await waitFor(() => expect(remove).toHaveAttribute('aria-disabled', 'true'))
    expect(remove).toHaveAttribute('aria-description', 'Used by 1 document')
    await userEvent.click(remove)
    const dialog = await screen.findByRole('dialog', { name: 'Delete this file?' })
    expect(dialog).toHaveTextContent('dot.png')
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'This file is used by documents; remove it from them first. main · landing/spring.',
    )
    expect(within(dialog).getByRole('button', { name: 'Delete file' })).toBeDisabled()
  })

  it('deletes an unused file after a confirmation that names it', async () => {
    const sheet = await openSheet('note.pdf')
    const usedBy = within(sheet).getByRole('region', { name: 'Used by' })
    await within(usedBy).findByText('Not used by any document.')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Delete file' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete this file?' })
    expect(dialog).toHaveTextContent('note.pdf')
    expect(dialog).toHaveTextContent('Its URL will stop working everywhere it is embedded.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete file' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(state.assets.some((asset) => asset.name === 'note.pdf')).toBe(false)
    expect(screen.queryByRole('button', { name: 'note.pdf' })).toBeNull()
  })

  it('shows a 409 that comes back anyway inside the dialog, with the documents named', async () => {
    const sheet = await openSheet('note.pdf')
    await within(within(sheet).getByRole('region', { name: 'Used by' })).findByText('Not used by any document.')
    server.use(
      http.delete(ASSET, () =>
        HttpResponse.json(
          {
            error: 'in_use',
            message: 'This file is used by documents; remove it from them first.',
            usedBy: [{ env: 'staging', key: 'pages/about', locale: 'en' }],
          },
          { status: 409 },
        ),
      ),
    )
    await userEvent.click(within(sheet).getByRole('button', { name: 'Delete file' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete this file?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete file' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This file is used by documents; remove it from them first. staging · pages/about.',
    )
    expect(dialog).toBeInTheDocument()
  })
})
```

Run: `npm test -w apps/dashboard -- test/media/asset-sheet` — FAIL (no sheet).

- [ ] **Step 2: GREEN — the preview**

`src/components/media/asset-preview.tsx`:

```tsx
import { variantUrl, type AssetView } from '@/api/hooks/assets'
import { AssetThumb } from './asset-tile'

/** The width the sheet's picture is asked at (spec §9.3). */
const PREVIEW_WIDTH = 960

/**
 * The file, as far as a browser can show it: a picture, a PDF, a video or an
 * audio track in the element made for it — and for anything else the same
 * icon the tile draws, with a sentence saying why there is nothing more.
 *
 * The picture's alternative text is the asset's own `alt` where there is
 * one: that is what the alt text is *for*, and the sheet is where it is
 * written. Until there is one the name stands in, so the image is never
 * nameless.
 */
export function AssetPreview({ asset }: { asset: AssetView }) {
  const label = `Preview of ${asset.name}`
  if (asset.mime.startsWith('image/')) {
    return (
      <img
        src={variantUrl(asset, PREVIEW_WIDTH, 'webp')}
        alt={asset.alt || label}
        className="max-h-80 w-full rounded-lg bg-muted object-contain"
      />
    )
  }
  if (asset.mime === 'application/pdf') {
    return (
      <object data={asset.url} type="application/pdf" aria-label={label} className="h-80 w-full rounded-lg border">
        <p className="p-3 text-sm text-muted-foreground">Open the URL below to read it.</p>
      </object>
    )
  }
  if (asset.mime.startsWith('video/')) {
    return <video src={asset.url} controls aria-label={label} className="max-h-80 w-full rounded-lg bg-black" />
  }
  if (asset.mime.startsWith('audio/')) {
    return <audio src={asset.url} controls aria-label={label} className="w-full" />
  }
  return (
    <div className="flex h-40 flex-col items-center justify-center gap-2 rounded-lg bg-muted">
      <div className="size-16">
        <AssetThumb asset={asset} />
      </div>
      <p className="text-sm text-muted-foreground">No preview for this type.</p>
    </div>
  )
}
```

- [ ] **Step 3: GREEN — the details form**

`src/components/media/asset-details-form.tsx`:

```tsx
import { useEffect } from 'react'
import { z } from 'zod'
import { useUpdateAsset, type AssetView } from '@/api/hooks/assets'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

const ALT_HELP =
  'Describes the image to someone who cannot see it. Leave it empty for a decorative image.'

/** The API's own bounds, refused here first so the sentence arrives without a round trip. */
const schema = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(200, 'Use at most 200 characters.'),
  alt: z.string().max(500, 'Use at most 500 characters.'),
})

/**
 * The two things about a file that can change (spec §9.3): what it is called
 * and what it shows. Everything else on the sheet is read-only, because the
 * bytes are immutable and so is what describes them.
 *
 * An empty alt is sent as `null` — "decorative", which the help text says —
 * and never as `""`, which the API would store as an alt of nothing.
 */
export function AssetDetailsForm({ slug, asset }: { slug: string; asset: AssetView }) {
  const update = useUpdateAsset(slug)
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { name: asset.name, alt: asset.alt ?? '' },
    mutate: (values) =>
      update.mutateAsync({
        id: asset.id,
        body: { name: values.name, alt: values.alt.trim() === '' ? null : values.alt },
      }),
    onSuccess: (saved) => form.reset({ name: saved.name, alt: saved.alt ?? '' }),
  })

  // Somebody else's change arriving through the query: the form follows what
  // the API holds, unless the person here is halfway through their own edit.
  useEffect(() => {
    if (!form.formState.isDirty) form.reset({ name: asset.name, alt: asset.alt ?? '' })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset on the asset, not on the form's identity
  }, [asset.name, asset.alt])

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field control={form.control} name="name" label="Name">
        {(field) => <Input {...field} aria-required="true" />}
      </Field>
      <Field control={form.control} name="alt" label="Alt text" help={ALT_HELP}>
        {(field) => <Textarea {...field} rows={3} />}
      </Field>
      <div>
        <Button type="submit" size="sm" disabled={!form.formState.isDirty || pending}>
          Save
        </Button>
      </div>
    </ApiForm>
  )
}
```

- [ ] **Step 4: GREEN — Used by, the referrers gate and the delete**

`src/components/media/use-asset-referrers.ts`:

```ts
import { nameKeys } from '@/api/errors'
import { useAssetReferences } from '@/api/hooks/assets'

/** The API's own sentence for a refused delete, said here before the attempt. */
export const ASSET_IN_USE_MESSAGE = 'This file is used by documents; remove it from them first.'

export interface AssetReferrers {
  /** How many documents — `env · key` pairs — point at the file. */
  count: number
  blocked: boolean
  /** `Used by N documents`, or `null`. */
  reason: string | null
  /** The refusal with the documents named, as `assetInUseMessage` would build it from a 409. */
  refusal: string | null
}

/**
 * The delete gate for a file, on the same terms as `useReferrers` for a
 * document: a courtesy, never the rule. The 409 is what refuses; a count
 * still loading or failed leaves the button exactly as it was, so a request
 * that has not come back cannot take an action away.
 */
export function useAssetReferrers(
  slug: string,
  id: string,
  options: { enabled?: boolean } = {},
): AssetReferrers {
  const { data } = useAssetReferences(slug, id, options)
  const places = [...new Set((data?.usedBy ?? []).map((use) => `${use.env} · ${use.key}`))]
  const count = places.length
  return {
    count,
    blocked: count > 0,
    reason: count === 0 ? null : `Used by ${count} document${count === 1 ? '' : 's'}`,
    refusal: count === 0 ? null : `${ASSET_IN_USE_MESSAGE} ${nameKeys(places)}.`,
  }
}
```

`src/components/media/asset-used-by.tsx`:

```tsx
import { useId, useMemo } from 'react'
import { Link } from '@tanstack/react-router'
import { useAssetReferences, type AssetUse, type AssetView } from '@/api/hooks/assets'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
import { folderOf } from '@/lib/key'
import { documentPath } from '@/lib/tree'

/** As many places as the panel lists before it starts counting (spec §9.3). */
const MAX_PLACES = 50

interface Referrer {
  env: string
  key: string
  locale: string
  paths: string[]
}

/** Grouped by document — env, key and locale — with the paths under each. */
function group(usedBy: AssetUse[]): { referrers: Referrer[]; more: number } {
  const byDocument = new Map<string, Referrer>()
  let shown = 0
  for (const use of usedBy) {
    if (shown >= MAX_PLACES) break
    const id = `${use.env}|${use.key}|${use.locale}`
    const held = byDocument.get(id)
    if (held) held.paths.push(use.path)
    else byDocument.set(id, { env: use.env, key: use.key, locale: use.locale, paths: [use.path] })
    shown += 1
  }
  return { referrers: [...byDocument.values()], more: usedBy.length - shown }
}

interface AssetUsedByProps {
  slug: string
  asset: AssetView
  /** The project's default environment, which a link never spells out. */
  defaultEnv: string
}

/**
 * Every document, in every environment, that embeds this file (spec §9.3) —
 * the one question the Media page can answer that the editor cannot, and
 * the reason a delete is refused. `env` is on every row because the
 * referrers of a file live in more than one environment, and a key alone
 * would send somebody to the wrong copy.
 */
export function AssetUsedBy({ slug, asset, defaultEnv }: AssetUsedByProps) {
  const headingId = useId()
  const query = useAssetReferences(slug, asset.id)
  const { referrers, more } = useMemo(() => group(query.data?.usedBy ?? []), [query.data])

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h3 id={headingId} className="font-heading text-sm font-medium">
        Used by
      </h3>
      {query.isPending ? (
        <LoadingState label="Checking where this file is used…" rows={2} />
      ) : query.isError ? (
        <div className="flex flex-col items-start gap-2">
          <p role="alert" className="text-sm">
            Could not check where this file is used.
          </p>
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            Retry
          </Button>
        </div>
      ) : referrers.length === 0 ? (
        <p className="text-xs text-muted-foreground">Not used by any document.</p>
      ) : (
        <>
          <ul className="flex flex-col gap-2">
            {referrers.map((referrer) => (
              <li key={`${referrer.env}|${referrer.key}|${referrer.locale}`} className="flex min-w-0 flex-col">
                <Link
                  to={documentPath(slug, referrer.key)}
                  search={{
                    env: referrer.env === defaultEnv ? undefined : referrer.env,
                    locale: referrer.locale,
                    prefix: folderOf(referrer.key),
                  }}
                  className="truncate text-sm hover:underline"
                >
                  {`${referrer.env} · ${referrer.key} · ${referrer.locale}`}
                </Link>
                {referrer.paths.map((path) => (
                  <span key={path} className="truncate pl-2 font-mono text-xs text-muted-foreground">
                    {path}
                  </span>
                ))}
              </li>
            ))}
          </ul>
          {more > 0 ? <p className="text-xs text-muted-foreground">and {more} more</p> : null}
        </>
      )}
    </section>
  )
}
```

`src/components/media/delete-asset.tsx`:

```tsx
import { useState } from 'react'
import { assetInUseMessage, isApiError } from '@/api/errors'
import { useDeleteAsset, type AssetView } from '@/api/hooks/assets'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'
import type { AssetReferrers } from './use-asset-referrers'

interface DeleteAssetProps {
  slug: string
  asset: AssetView
  referrers: AssetReferrers
  onDeleted: () => void
}

/**
 * Deleting a file, which is deleting its URL everywhere it is embedded — so
 * the confirmation says exactly that (spec §9.3), and the button is taken
 * away up front while Used by is not empty, with the reason on it. The
 * dialog still opens from the disabled button: it is the explanation, and
 * a refusal nobody can read is a click that did nothing.
 */
export function DeleteAsset({ slug, asset, referrers, onDeleted }: DeleteAssetProps) {
  const remove = useDeleteAsset(slug)
  const [open, setOpen] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  return (
    <ConfirmDialog
      trigger={
        <Button
          variant="destructive"
          size="sm"
          aria-disabled={referrers.blocked || undefined}
          aria-description={referrers.reason ?? undefined}
          className="aria-disabled:opacity-50"
        >
          Delete file
        </Button>
      }
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setFailure(null)
      }}
      title="Delete this file?"
      target={asset.name}
      description="Its URL will stop working everywhere it is embedded."
      error={failure ?? referrers.refusal}
      confirmDisabled={referrers.blocked}
      confirmLabel="Delete file"
      destructive
      onConfirm={async () => {
        setFailure(null)
        try {
          await remove.mutateAsync(asset.id)
          onDeleted()
        } catch (error) {
          setFailure(isApiError(error) ? assetInUseMessage(error) : copy.somethingWentWrong)
          throw error
        }
      }}
    />
  )
}
```

- [ ] **Step 5: GREEN — the sheet**

`src/components/media/asset-sheet.tsx`:

```tsx
import { useEffect, useState } from 'react'
import { useMe } from '@/api/hooks/auth'
import { useAsset, type AssetView } from '@/api/hooks/assets'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { formatBytes } from '@/lib/format-bytes'
import { relativeTime } from '@/lib/relative-time'
import { AssetDetailsForm } from './asset-details-form'
import { AssetPreview } from './asset-preview'
import { AssetUsedBy } from './asset-used-by'
import { DeleteAsset } from './delete-asset'
import { useAssetReferrers } from './use-asset-referrers'

/** How long "Copied" stays on screen before it stops being news. */
const COPIED_FOR = 2000

interface AssetSheetProps {
  slug: string
  /** The file that is open, or `null` for a closed sheet. */
  asset: AssetView | null
  defaultEnv: string
  onOpenChange: (open: boolean) => void
}

/** `by you`, `by an API key`, `by another member` — `createdBy` for a person. */
function uploaderLabel(createdBy: string, me: string | undefined): string {
  if (createdBy.startsWith('key:')) return 'by an API key'
  return createdBy === `user:${me}` ? 'by you' : 'by another member'
}

/**
 * One file, beside the grid rather than instead of it (spec §9.3): what it
 * looks like, what it is called and what it shows, what it is, where it is
 * used, and the one way to get rid of it.
 */
export function AssetSheet({ slug, asset: opened, defaultEnv, onOpenChange }: AssetSheetProps) {
  // Held while the sheet closes, so the slide-out is not an empty panel.
  const [held, setHeld] = useState(opened)
  useEffect(() => {
    if (opened) setHeld(opened)
  }, [opened])
  const asset = opened ?? held

  return (
    <Sheet open={opened !== null} onOpenChange={onOpenChange}>
      {asset ? (
        <AssetSheetBody slug={slug} asset={asset} defaultEnv={defaultEnv} onDeleted={() => onOpenChange(false)} />
      ) : null}
    </Sheet>
  )
}

function AssetSheetBody({
  slug,
  asset: initial,
  defaultEnv,
  onDeleted,
}: {
  slug: string
  asset: AssetView
  defaultEnv: string
  onDeleted: () => void
}) {
  // The tile's copy at once, the fetched one when it lands — so an alt text
  // saved a moment ago is what the preview reads.
  const query = useAsset(slug, initial.id, { placeholderData: initial })
  const asset = query.data ?? initial
  const me = useMe()
  const referrers = useAssetReferrers(slug, asset.id)
  const [copied, setCopied] = useState<string | null>(null)

  useEffect(() => {
    if (copied === null) return
    const timer = setTimeout(() => setCopied(null), COPIED_FOR)
    return () => clearTimeout(timer)
  }, [copied])

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied('Copied')
    } catch {
      setCopied('Could not copy.')
    }
  }

  return (
    <SheetContent side="right" className="gap-0 overflow-y-auto sm:max-w-md">
      <SheetHeader>
        <SheetTitle className="truncate">{asset.name}</SheetTitle>
        <SheetDescription>{asset.mime}</SheetDescription>
      </SheetHeader>
      <div className="flex flex-col gap-6 p-4">
        <AssetPreview asset={asset} />

        <AssetDetailsForm slug={slug} asset={asset} />

        <dl aria-label="Details" role="list" className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Type</dt>
          <dd>{asset.mime}</dd>
          <dt className="text-muted-foreground">Size</dt>
          <dd>{formatBytes(asset.size)}</dd>
          <dt className="text-muted-foreground">Dimensions</dt>
          <dd>{asset.width !== null && asset.height !== null ? `${asset.width} × ${asset.height}` : '—'}</dd>
          <dt className="text-muted-foreground">Uploaded</dt>
          <dd>
            <time dateTime={asset.createdAt}>{relativeTime(asset.createdAt)}</time>{' '}
            {uploaderLabel(asset.createdBy, me.data?.id)}
          </dd>
        </dl>

        <div className="flex flex-col gap-2">
          <code className="break-all rounded bg-muted px-2 py-1 text-xs">{asset.url}</code>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => void copyText(asset.url)}>
              Copy URL
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void copyText(`{ "$asset": "${asset.id}" }`)}
            >
              Copy as JSON
            </Button>
            <p role="status" aria-live="polite" className="text-xs text-muted-foreground">
              {copied}
            </p>
          </div>
        </div>

        <AssetUsedBy slug={slug} asset={asset} defaultEnv={defaultEnv} />

        <div>
          <DeleteAsset slug={slug} asset={asset} referrers={referrers} onDeleted={onDeleted} />
        </div>
      </div>
    </SheetContent>
  )
}
```

A `<dl>` with `role="list"` so `getByRole('list', { name: 'Details' })` finds it: a definition list has the `list` role implicitly in the accessibility tree but not in Testing Library's role mapping without the attribute; it is harmless to the outline.

`src/routes/_app/p.$project/media.tsx`: `const { project, environments } = shell.useLoaderData()`, `const defaultEnv = environments.find((environment) => environment.isDefault)?.key ?? environments[0]?.key ?? 'main'`, and at the end of the page:

```tsx
      <AssetSheet
        slug={project.slug}
        asset={open}
        defaultEnv={defaultEnv}
        onOpenChange={(next) => {
          if (!next) setOpen(null)
        }}
      />
```

- [ ] **Step 6: Run**

Run: `npm test -w apps/dashboard && npm run lint`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat(dashboard): a detail sheet for a file

Opened from a tile: a preview in the element the type calls for, a form
for the two things about a file that can change - its name and its alt
text - with every 422 under its field, the size, dimensions and uploader,
the URL with a copy of it and of the JSON pointer, and Used by across
every environment with a link into each document. Delete is taken away
while the file is used, with the reason on the button and the documents
named in the dialog; a 409 that comes back anyway is shown in the same
place, and the confirmation names the file and what its deletion does."
```

---

### Task 5: The asset picker, the `asset` field kind and the `image`/`file` form field

**Files:**
- Create: `src/components/media/asset-picker.tsx`, `src/components/schema-form/asset-field.tsx`
- Modify: `src/lib/schema-form/simple-schema.ts`, `src/components/schema-form/leaf-field.tsx`, `src/components/media/use-upload-queue.ts` (field-level pre-flight), `src/components/media/asset-grid.tsx` (the skeleton grid becomes a shared export), `src/routes/_app/p.$project/media.tsx` (uses it)
- Test: `test/lib/simple-schema.test.ts`, `test/media/asset-picker.test.tsx`, `test/schema-form/asset-field.test.tsx`, `test/schema-form/schema-form.test.tsx` (one row in `EVERYTHING`)

**Interfaces:**
- Produces, in `simple-schema.ts`: `LeafSpec` gains `{ kind: 'asset'; widget: 'image' | 'file'; accept?: string[]; maxBytes?: number }` for an `object` property with `x-quillet.widget: 'image' | 'file'`; `ALLOWED.asset = ANNOTATIONS + 'type'`; a `string` with that widget is refused with `REASONS.unsupported`.
- Produces: `AssetGridSkeleton({ label, count })` — the `role="status"`/`aria-busy` skeleton grid (moved out of the Media page).
- Produces: `useUploadQueue` options gain `accept?: string[]` and `maxBytes?: number` — the field's own bounds, checked before the request with the API's §8.3 sentences: `"logo.pdf" is not an image.`, `"logo.pdf" is not one of: image/png, image/svg+xml.`, `"hero.png" is 30 MB; this field allows at most 10 MB.` (the declared `file.type` is a courtesy check; the server's sniff still decides).
- Produces: `AssetPicker({ slug, open, onOpenChange, widget, accept?, maxBytes?, onChoose: (asset: AssetView) => void })` — the dialog of §9.4: title `Choose a file` / `Choose an image`, search box `Search by name`, the Type select unless `accept` pins it, the sentence from `describeAccept`, a `listbox` grid of `option` tiles (`Files`), `Choose`, `Upload`, a drop target, four states.
- Produces: `AssetField({ slug, spec, value, onChange, error })` — the `group` labelled by the field's label: thumbnail, name and size with `Change` and `Clear`, or `Choose a file` / `Choose an image` when empty; the not-found hint `This file was not found or is not an image.` (image) / `This file was not found.` (file). Writes `{ $asset: id }` — exactly one key, as §6.2 resolves it — and `undefined` on Clear.

- [ ] **Step 1: RED — the schema analysis**

`test/lib/simple-schema.test.ts`, in `describe('the kinds a form can edit')`:

```ts
  it('takes an image or a file property, with the bounds the schema set', () => {
    expect(
      fieldOf({
        type: 'object',
        'x-quillet': { widget: 'image', accept: ['image/png', 'image/svg+xml'], maxBytes: 10485760 },
      }),
    ).toEqual({
      kind: 'asset',
      name: 'it',
      label: 'it',
      required: false,
      widget: 'image',
      accept: ['image/png', 'image/svg+xml'],
      maxBytes: 10485760,
    })
    expect(fieldOf({ type: 'object', 'x-quillet': { widget: 'file' } })).toMatchObject({
      kind: 'asset',
      widget: 'file',
      accept: undefined,
      maxBytes: undefined,
    })
  })

  it('refuses an image widget on anything but an object, and an object with both a ref and a widget', () => {
    expect(reasonFor(withProperty({ type: 'string', 'x-quillet': { widget: 'image' } }))).toBe(
      REASONS.unsupported,
    )
    expect(
      reasonFor(withProperty({ type: 'object', 'x-quillet': { ref: 'hero', widget: 'image' } })),
    ).toBe(REASONS.unsupported)
  })
```

`test/schema-form/schema-form.test.tsx`: `EVERYTHING.properties` gains `cover: { type: 'object', 'x-quillet': { widget: 'image', label: 'Cover' } }`, and one assertion in the "renders every kind" test: `expect(screen.getByRole('group', { name: 'Cover' })).toBeInTheDocument()`.

Run: `npm test -w apps/dashboard -- test/lib/simple-schema test/schema-form/schema-form` — FAIL.

- [ ] **Step 2: GREEN — `simple-schema.ts`**

`ALLOWED` gains `asset: new Set([...ANNOTATIONS, 'type'])`; `LeafSpec`'s union gains:

```ts
    /** A file, chosen from the project's assets: `x-quillet.widget: image | file` (design §8.2). */
    | { kind: 'asset'; widget: 'image' | 'file'; accept?: string[]; maxBytes?: number }
```

In `readField`, inside `if (property.type === 'object')`, after the `ref` branch:

```ts
    const widget = assetWidgetOf(property)
    if (widget !== undefined) {
      // A property is a reference or a file, not both — the API refuses the
      // schema (§8.2), and a form that drew one of the two would be guessing.
      if (ref !== undefined) throw new NotSimple(REASONS.unsupported)
      refuseUnknown(property, 'asset')
      const x = extension(property)
      return {
        ...named,
        kind: 'asset',
        widget,
        accept: stringList(x.accept),
        maxBytes: numberOr(x.maxBytes),
      }
    }
```

(the `ref` check moves above so both are known: `const ref = refOf(property); const widget = assetWidgetOf(property); if (ref !== undefined && widget !== undefined) throw …; if (ref !== undefined) {…}; if (widget !== undefined) {…}`), plus:

```ts
function assetWidgetOf(schema: Record<string, unknown>): 'image' | 'file' | undefined {
  const widget = extension(schema).widget
  return widget === 'image' || widget === 'file' ? widget : undefined
}
```

and in `readPrimitive`'s string branch, before `refuseUnknown(schema, 'string')`: `if (assetWidgetOf(schema) !== undefined) throw new NotSimple(REASONS.unsupported)` — a string cannot hold a file, and the API says so with `REF_NEEDS_OBJECT`.

`LeafField` (step 6) routes `kind === 'asset'` to `AssetField`; until then the schema-form test's group assertion stays red — write `AssetField` before running it.

- [ ] **Step 3: RED — the picker**

`test/media/asset-picker.test.tsx`:

```tsx
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { AssetPicker } from '@/components/media/asset-picker'
import { fx } from '../msw/fixtures'
import { renderWithProviders } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'
import type { AssetView } from '@/api/hooks/assets'

const ASSETS = '/api/v1/projects/:project/assets'

function renderPicker(props: Partial<Parameters<typeof AssetPicker>[0]> = {}) {
  const chosen: AssetView[] = []
  function Harness() {
    const [open, setOpen] = useState(true)
    return (
      <AssetPicker
        slug="acme"
        open={open}
        onOpenChange={setOpen}
        widget="file"
        onChoose={(asset) => {
          chosen.push(asset)
          setOpen(false)
        }}
        {...props}
      />
    )
  }
  return { chosen, ...renderWithProviders(<Harness />) }
}

describe('the asset picker', () => {
  it('is a dialog with a listbox of the project\'s files, chosen with the keyboard', async () => {
    const { chosen } = renderPicker()
    const dialog = await screen.findByRole('dialog', { name: 'Choose a file' })
    expect(within(dialog).getByText('Showing every file in this project.')).toBeInTheDocument()
    const list = await within(dialog).findByRole('listbox', { name: 'Files' })
    const options = within(list).getAllByRole('option')
    expect(options.map((option) => option.getAttribute('aria-label'))).toEqual(['dot.png', 'note.pdf'])

    list.focus()
    expect(list).not.toHaveAttribute('aria-activedescendant')
    await userEvent.keyboard('{ArrowDown}')
    expect(list.getAttribute('aria-activedescendant')).toBe(options[0].id)
    expect(options[0]).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{ArrowRight}')
    expect(list.getAttribute('aria-activedescendant')).toBe(options[1].id)
    await userEvent.keyboard('{Home}')
    expect(list.getAttribute('aria-activedescendant')).toBe(options[0].id)
    await userEvent.keyboard('{End}{Enter}')
    expect(chosen.map((asset) => asset.name)).toEqual(['note.pdf'])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('confirms a pointer\'s highlight with Choose, and closes on Escape', async () => {
    const { chosen } = renderPicker()
    const dialog = await screen.findByRole('dialog', { name: 'Choose a file' })
    const choose = within(dialog).getByRole('button', { name: 'Choose' })
    expect(choose).toBeDisabled()
    await userEvent.click(await within(dialog).findByRole('option', { name: 'dot.png' }))
    expect(choose).toBeEnabled()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(chosen).toHaveLength(0)
  })

  it('titles itself for an image, sends image/* and hides the Type select', async () => {
    const seen: string[] = []
    server.events.on('request:start', ({ request }) => seen.push(new URL(request.url).search))
    renderPicker({ widget: 'image' })
    const dialog = await screen.findByRole('dialog', { name: 'Choose an image' })
    await within(dialog).findByRole('listbox')
    expect(seen.at(-1)).toContain('mime=image%2F*')
    expect(within(dialog).queryByRole('combobox', { name: 'Type' })).toBeNull()
    expect(within(dialog).getByText('Showing image files.')).toBeInTheDocument()
    expect(within(dialog).getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual(['dot.png'])
  })

  it('hands accept over as the listing\'s mime filter, and hides files over maxBytes', async () => {
    state.assets.push(fx.storedAsset({ name: 'big.png', size: 5000 }))
    const seen: string[] = []
    server.events.on('request:start', ({ request }) => seen.push(new URL(request.url).search))
    renderPicker({ widget: 'image', accept: ['image/png', 'image/svg+xml'], maxBytes: 1000 })
    const dialog = await screen.findByRole('dialog', { name: 'Choose an image' })
    await within(dialog).findByRole('listbox')
    expect(seen.at(-1)).toContain('mime=image%2Fpng&mime=image%2Fsvg%2Bxml')
    expect(within(dialog).getByText('Showing PNG and SVG files up to 1000 B.')).toBeInTheDocument()
    expect(within(dialog).getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual(['dot.png'])
  })

  it('has the four states', async () => {
    server.use(http.get(ASSETS, () => delay('infinite') as never))
    const first = renderPicker()
    expect(await screen.findByRole('status', { name: 'Loading files' })).toHaveAttribute('aria-busy', 'true')
    first.unmount()

    server.resetHandlers()
    server.use(http.get(ASSETS, () => HttpResponse.json({ error: 'internal', message: 'No.' }, { status: 500 })))
    const second = renderPicker()
    expect(await screen.findByRole('alert')).toHaveTextContent('No.')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    second.unmount()

    server.resetHandlers()
    state.assets = []
    const third = renderPicker()
    expect(await screen.findByText('No files in this project yet — upload one.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upload' })).toHaveFocus()
    third.unmount()

    state.assets = [fx.storedAsset({ name: 'only.png' })]
    renderPicker()
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('listbox')
    await userEvent.type(within(dialog).getByRole('searchbox', { name: 'Search by name' }), 'zzz')
    expect(await within(dialog).findByText('No files match')).toBeInTheDocument()
  })

  it('uploads in place, highlights what arrived, and shows a refusal under its row', async () => {
    const { chosen } = renderPicker()
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('listbox')
    const input = dialog.querySelector('input[type="file"]') as HTMLInputElement
    await userEvent.upload(input, new File([fx.pngBytes2x2], 'fresh.png', { type: 'image/png' }))
    await waitFor(() =>
      expect(within(dialog).getByRole('option', { name: 'fresh.png' })).toHaveAttribute('aria-selected', 'true'),
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Choose' }))
    expect(chosen.map((asset) => asset.name)).toEqual(['fresh.png'])
  })

  it('refuses a file the field would not take before sending it, in the API\'s words', async () => {
    renderPicker({ widget: 'image', accept: ['image/png'], maxBytes: 100 })
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('listbox')
    const input = dialog.querySelector('input[type="file"]') as HTMLInputElement
    await userEvent.upload(input, new File([fx.pdfBytes], 'logo.pdf', { type: 'application/pdf' }))
    const pdf = await within(dialog).findByRole('listitem', { name: 'logo.pdf' })
    expect(within(pdf).getByRole('alert')).toHaveTextContent('"logo.pdf" is not one of: image/png.')
    await userEvent.upload(input, new File([new Uint8Array(101)], 'hero.png', { type: 'image/png' }))
    const big = await within(dialog).findByRole('listitem', { name: 'hero.png' })
    expect(within(big).getByRole('alert')).toHaveTextContent('"hero.png" is 101 B; this field allows at most 100 B.')
  })

  it('is a drop target too', async () => {
    renderPicker()
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('listbox')
    const zone = within(dialog).getByTestId('picker-drop-target')
    const transfer = { files: [new File([fx.pngBytes2x2], 'dropped.png', { type: 'image/png' })], types: ['Files'] }
    zone.dispatchEvent(Object.assign(new Event('dragenter', { bubbles: true }), { dataTransfer: transfer }))
    expect(await within(dialog).findByText('Drop to upload')).toBeInTheDocument()
    zone.dispatchEvent(Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: transfer }))
    await waitFor(() => expect(within(dialog).getByRole('option', { name: 'dropped.png' })).toBeInTheDocument())
  })
})
```

(`vi` is not used above — leave it out of the import.)

Run: `npm test -w apps/dashboard -- test/media/asset-picker` — FAIL.

- [ ] **Step 4: GREEN — the shared skeleton and the queue's field bounds**

`src/components/media/asset-grid.tsx` gains:

```tsx
/**
 * The wait, as the shape of what is coming (spec §9.1): twelve tiles under
 * the real header. `aria-busy` on a polite region, so a screen reader hears
 * that the page is working and not that it is empty.
 */
export function AssetGridSkeleton({ label, count = 12 }: { label: string; count?: number }) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={label}
      className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3"
    >
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} className="aspect-[4/3] w-full" />
      ))}
    </div>
  )
}
```

and `media.tsx` renders `<AssetGridSkeleton label="Loading files" />` in place of its inline grid.

`src/components/media/use-upload-queue.ts` — `Options` gains:

```ts
  /** The field's own type list (§8.2), checked against the declared type before sending. */
  accept?: string[]
  /** The field's own size bound (§8.2). */
  maxBytes?: number
  /** Which widget is asking, for the sentence when a type is refused with no `accept`. */
  widget?: 'image' | 'file'
```

and `add` refuses, after the deployment cap and in the API's own words (§8.3), so the picker never uploads what the field could not then hold:

```ts
        const declared = file.type
        const wrongType =
          declared !== '' &&
          ((accept && accept.length > 0 && !accept.some((t) => matches(declared, t))) ||
            (widget === 'image' && (!accept || accept.length === 0) && !declared.startsWith('image/')))
        const tooBigForField = maxBytes !== undefined && file.size > maxBytes
        const message = tooBig
          ? overCapMessage(cap)
          : wrongType
            ? accept && accept.length > 0
              ? `"${file.name}" is not one of: ${accept.join(', ')}.`
              : `"${file.name}" is not an image.`
            : tooBigForField
              ? `"${file.name}" is ${formatBytes(file.size)}; this field allows at most ${formatBytes(maxBytes)}.`
              : null
```

with `matches(type, pattern)` = `pattern.endsWith('/*') ? type.startsWith(pattern.slice(0, -1)) : type === pattern`. Inside the hook the deployment cap from `useAssetMaxBytes` is renamed `cap` (`tooBig = cap !== undefined && file.size > cap`), so `maxBytes` can be the field's bound as the options name it. A row with a `message` starts as `failed`, `retryable: false`.

- [ ] **Step 5: GREEN — the picker**

`src/components/media/asset-picker.tsx`:

```tsx
import { useDeferredValue, useEffect, useId, useRef, useState } from 'react'
import { cn } from 'cn'
import { Upload } from 'lucide-react'
import { useAssets, type AssetView } from '@/api/hooks/assets'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { describeAccept, TYPE_FILTERS, type TypeFilter } from '@/lib/mime'
import { AssetGridSkeleton } from './asset-grid'
import { assetMeta, AssetThumb } from './asset-tile'
import { DropZone } from './drop-zone'
import { UploadPanel } from './upload-panel'
import { useUploadQueue } from './use-upload-queue'

interface AssetPickerProps {
  slug: string
  open: boolean
  onOpenChange: (open: boolean) => void
  widget: 'image' | 'file'
  /** The field's `accept` (§8.2), sent as the listing's repeated `mime`. */
  accept?: string[]
  /** The field's `maxBytes` (§8.2), applied to each page as it arrives. */
  maxBytes?: number
  onChoose: (asset: AssetView) => void
}

/**
 * One dialog for both callers (spec §9.4): the form field and the JSON view.
 *
 * A `listbox` rather than a list of buttons, because a choice among many is
 * what a listbox is for: one tab stop, arrows to move, Enter to take, and a
 * "Choose" for the pointer that highlighted an option by clicking it. The
 * list itself holds focus and names the active option through
 * `aria-activedescendant`, so the highlight and the announcement are one
 * thing. `accept` goes to the API as the listing's filter so tiles of the
 * wrong type are never fetched; `maxBytes` is a client-side filter on each
 * page, which is why a page may come back short and "Load more" is offered
 * regardless.
 */
export function AssetPicker({ slug, open, onOpenChange, widget, accept, maxBytes, onChoose }: AssetPickerProps) {
  const listId = useId()
  const [q, setQ] = useState('')
  const [type, setType] = useState<TypeFilter>('all')
  const deferredQ = useDeferredValue(q.trim().slice(0, 100))
  const pinned = accept !== undefined && accept.length > 0
  const mime = pinned
    ? accept
    : widget === 'image'
      ? ['image/*']
      : TYPE_FILTERS.find((filter) => filter.value === type)?.mime
        ? [TYPE_FILTERS.find((filter) => filter.value === type)!.mime!]
        : undefined
  const assets = useAssets(slug, {
    ...(deferredQ ? { q: deferredQ } : {}),
    ...(mime ? { mime } : {}),
  })
  const items = maxBytes === undefined ? assets.items : assets.items.filter((asset) => asset.size <= maxBytes)
  const [active, setActive] = useState<number | null>(null)
  const [highlight, setHighlight] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const uploadButton = useRef<HTMLButtonElement>(null)
  const queue = useUploadQueue({
    slug,
    widget,
    accept,
    maxBytes,
    onUploaded: (asset) => setHighlight(asset.id),
  })

  // A finished upload is selected once the refreshed listing carries it.
  useEffect(() => {
    if (highlight === null) return
    const index = items.findIndex((asset) => asset.id === highlight)
    if (index >= 0) {
      setActive(index)
      setHighlight(null)
    }
  }, [highlight, items])

  const empty = !assets.isPending && !assets.isError && items.length === 0
  const filtered = deferredQ !== '' || type !== 'all'
  // The one state whose action is the whole point: an empty project needs an
  // upload, so the button takes focus rather than the search box.
  useEffect(() => {
    if (open && empty && !filtered) uploadButton.current?.focus()
  }, [open, empty, filtered])

  const at = active === null ? null : Math.min(active, items.length - 1)
  const optionId = (index: number) => `${listId}-${index}`

  function choose(index: number | null) {
    const asset = index === null ? undefined : items[index]
    if (asset) onChoose(asset)
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLUListElement>) {
    if (items.length === 0) return
    const last = items.length - 1
    const moves: Record<string, number | null> = {
      ArrowRight: at === null ? 0 : Math.min(last, at + 1),
      ArrowDown: at === null ? 0 : Math.min(last, at + 1),
      ArrowLeft: at === null ? last : Math.max(0, at - 1),
      ArrowUp: at === null ? last : Math.max(0, at - 1),
      Home: 0,
      End: last,
    }
    if (event.key in moves) {
      event.preventDefault()
      setActive(moves[event.key])
      return
    }
    if (event.key === 'Enter' && at !== null) {
      event.preventDefault()
      choose(at)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{widget === 'image' ? 'Choose an image' : 'Choose a file'}</DialogTitle>
          <DialogDescription>{describeAccept(widget, accept, maxBytes)}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-end gap-3">
          <div className="flex min-w-48 flex-1 flex-col gap-1">
            <label htmlFor={`${listId}-search`} className="text-xs font-medium text-muted-foreground">
              Search by name
            </label>
            <Input
              id={`${listId}-search`}
              type="search"
              value={q}
              onChange={(event) => setQ(event.target.value)}
              maxLength={100}
            />
          </div>
          {pinned || widget === 'image' ? null : (
            <div className="flex flex-col gap-1">
              <label htmlFor={`${listId}-type`} className="text-xs font-medium text-muted-foreground">
                Type
              </label>
              <NativeSelect id={`${listId}-type`} value={type} onChange={(event) => setType(event.target.value as TypeFilter)}>
                {TYPE_FILTERS.map((filter) => (
                  <option key={filter.value} value={filter.value}>
                    {filter.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
          <Button ref={uploadButton} variant="outline" onClick={() => fileInput.current?.click()}>
            <Upload aria-hidden="true" />
            Upload
          </Button>
          <input
            ref={fileInput}
            type="file"
            hidden
            aria-hidden="true"
            tabIndex={-1}
            accept={accept?.join(',') ?? (widget === 'image' ? 'image/*' : undefined)}
            onChange={(event) => {
              queue.add(Array.from(event.target.files ?? []))
              event.target.value = ''
            }}
          />
        </div>

        <UploadPanel rows={queue.rows} summary={queue.summary} onDismiss={queue.dismiss} onRetry={queue.retry} />

        <DropZone onFiles={queue.add} className="min-h-0 flex-1 overflow-y-auto" data-testid="picker-drop-target">
          {assets.isPending ? (
            <AssetGridSkeleton label="Loading files" count={8} />
          ) : assets.isError ? (
            <ErrorState error={assets.error} onRetry={assets.refetch} />
          ) : empty ? (
            <EmptyState
              title={filtered ? 'No files match' : 'No files in this project yet — upload one.'}
              description={
                filtered
                  ? `Nothing here is${deferredQ ? ` called “${deferredQ}”` : ''}${type === 'all' ? '' : ' of that type'}.`
                  : 'Every uploaded file is public to anyone with its link.'
              }
            />
          ) : (
            <ul
              id={listId}
              role="listbox"
              aria-label="Files"
              tabIndex={0}
              aria-activedescendant={at !== null ? optionId(at) : undefined}
              onKeyDown={onKeyDown}
              className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-3 rounded-lg p-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {items.map((asset, index) => (
                <li
                  key={asset.id}
                  id={optionId(index)}
                  role="option"
                  aria-label={asset.name}
                  aria-selected={index === at}
                  onClick={() => setActive(index)}
                  onDoubleClick={() => choose(index)}
                  className={cn(
                    'flex cursor-default flex-col gap-1 rounded-lg border p-2',
                    index === at && 'ring-3 ring-ring',
                  )}
                >
                  <div className="aspect-[4/3] w-full overflow-hidden rounded bg-muted">
                    <AssetThumb asset={asset} />
                  </div>
                  <span aria-hidden="true" className="truncate text-sm font-medium">{asset.name}</span>
                  <span aria-hidden="true" className="text-xs text-muted-foreground">{assetMeta(asset)}</span>
                </li>
              ))}
            </ul>
          )}
          {assets.hasNextPage ? (
            <div className="flex justify-center py-3">
              <Button variant="outline" onClick={assets.fetchNextPage} disabled={assets.isFetchingNextPage}>
                {assets.isFetchingNextPage ? 'Loading…' : 'Load more'}
              </Button>
            </div>
          ) : null}
        </DropZone>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={at === null} onClick={() => choose(at)}>
            Choose
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
```

`DropZone` passes `data-testid` through (`...rest` onto its `div`). The name and meta inside an option are `aria-hidden` because the option is named by `aria-label` — the same "not twice" rule the reference picker's active row keeps (R26 M10).

- [ ] **Step 6: RED — the form field**

`test/schema-form/asset-field.test.tsx`:

```tsx
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AssetField } from '@/components/schema-form/asset-field'
import { fx } from '../msw/fixtures'
import { renderWithProviders } from '../render'
import { state } from '../msw/state'
import type { LeafSpec } from '@/lib/schema-form/simple-schema'

type AssetSpec = Extract<LeafSpec, { kind: 'asset' }>

function spec(overrides: Partial<AssetSpec> = {}): AssetSpec {
  return { kind: 'asset', name: 'cover', label: 'Cover', required: false, widget: 'image', ...overrides }
}

function renderField(fieldSpec: AssetSpec, initial?: unknown, error?: string) {
  const seen: { value: unknown } = { value: initial }
  function Harness() {
    const [value, setValue] = useState<unknown>(initial)
    seen.value = value
    return <AssetField slug="acme" spec={fieldSpec} value={value} onChange={setValue} error={error} />
  }
  return { seen, ...renderWithProviders(<Harness />) }
}

describe('the image/file field', () => {
  it('is a group named by the label, offering to choose when empty', async () => {
    renderField(spec())
    const group = screen.getByRole('group', { name: 'Cover' })
    expect(within(group).getByRole('button', { name: 'Choose an image' })).toBeInTheDocument()
    expect(within(group).queryByRole('button', { name: 'Clear' })).toBeNull()
  })

  it('shows the chosen file as a thumbnail with its name and size', async () => {
    const { seen } = renderField(spec(), { $asset: state.assets[0].id })
    const group = screen.getByRole('group', { name: 'Cover' })
    expect(await within(group).findByText('dot.png')).toBeInTheDocument()
    expect(within(group).getByText('67 B')).toBeInTheDocument()
    expect(within(group).getByRole('presentation')).toHaveAttribute('src', state.assets[0].url)
    expect(within(group).getByRole('button', { name: 'Change' })).toBeInTheDocument()
    await userEvent.click(within(group).getByRole('button', { name: 'Clear' }))
    expect(seen.value).toBeUndefined()
  })

  it('opens the picker with the field\'s bounds and writes exactly { $asset }', async () => {
    const { seen } = renderField(spec({ accept: ['image/png'], maxBytes: 1000 }), { $asset: 'x'.repeat(26), note: 'kept?' })
    await userEvent.click(await screen.findByRole('button', { name: 'Change' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose an image' })
    expect(within(dialog).getByText('Showing PNG files up to 1000 B.')).toBeInTheDocument()
    await userEvent.click(await within(dialog).findByRole('option', { name: 'dot.png' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Choose' }))
    // One key and nothing else: that is the only shape delivery resolves (§6.2).
    expect(seen.value).toEqual({ $asset: state.assets[0].id })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('keeps a file it cannot account for, and says what is wrong with it', async () => {
    const { seen } = renderField(spec(), { $asset: 'zzzzzzzzzzzzzzzzzzzzzzzzzz' })
    const group = screen.getByRole('group', { name: 'Cover' })
    const hint = await within(group).findByText('This file was not found or is not an image.')
    expect(group.getAttribute('aria-describedby')?.split(' ')).toContain(hint.id)
    expect(seen.value).toEqual({ $asset: 'zzzzzzzzzzzzzzzzzzzzzzzzzz' })
    expect(within(group).getByRole('button', { name: 'Change' })).toBeInTheDocument()
  })

  it('says so for a file that exists but is not an image', async () => {
    renderField(spec(), { $asset: state.assets[1].id })
    expect(await screen.findByText('This file was not found or is not an image.')).toBeInTheDocument()
  })

  it('says only "not found" for a file widget, which takes any type', async () => {
    renderField(spec({ widget: 'file', label: 'Attachment' }), { $asset: 'zzzzzzzzzzzzzzzzzzzzzzzzzz' })
    expect(await screen.findByText('This file was not found.')).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Attachment' })).toBeInTheDocument()
  })

  it('puts the server\'s sentence under the field, word for word', async () => {
    renderField(spec(), { $asset: state.assets[1].id }, '"note.pdf" is not an image.')
    const group = screen.getByRole('group', { name: 'Cover' })
    expect(group).toHaveAttribute('aria-invalid', 'true')
    expect(group).toHaveAccessibleDescription(expect.stringContaining('"note.pdf" is not an image.'))
  })
})
```

(The sixth test's `fx` import is unused once `state.assets[1]` is read directly — drop it.)

Run: `npm test -w apps/dashboard -- test/schema-form/asset-field` — FAIL.

- [ ] **Step 7: GREEN — the field**

`src/components/schema-form/asset-field.tsx`:

```tsx
import { useId, useState } from 'react'
import { X } from 'lucide-react'
import { isApiError } from '@/api/errors'
import { useAsset } from '@/api/hooks/assets'
import { FieldLayout } from '@/components/form/field'
import { AssetPicker } from '@/components/media/asset-picker'
import { AssetThumb } from '@/components/media/asset-tile'
import { Button } from '@/components/ui/button'
import { formatBytes } from '@/lib/format-bytes'
import { isObject } from '@/lib/json-schema-problems'
import type { LeafSpec } from '@/lib/schema-form/simple-schema'

/** What a file property holds: the id of the asset it points at. */
const ASSET = '$asset'

interface AssetFieldProps {
  slug: string
  spec: Extract<LeafSpec, { kind: 'asset' }>
  value: unknown
  /** The whole property's new value, or `undefined` to take it off the body. */
  onChange: (next: unknown) => void
  error?: string
}

/**
 * A file, chosen from the project's assets (spec §9.5).
 *
 * The shape written is the contract: `{ "$asset": "<id>" }` with exactly one
 * key, because that is the only object delivery resolves (§6.2) — so, unlike
 * a reference, nothing else the property carried survives a choice. A value
 * that cannot be shown — deleted, or the wrong type for an `image` widget —
 * keeps its place with a sentence under it rather than being cleared: the
 * API's 422 on save replaces the sentence word for word, and clearing would
 * turn "wrong" into "gone" without anybody deciding it.
 */
export function AssetField({ slug, spec, value, onChange, error }: AssetFieldProps) {
  const held = isObject(value) ? value : {}
  const id = typeof held[ASSET] === 'string' ? held[ASSET] : ''
  const hintId = useId()
  const [open, setOpen] = useState(false)
  const asset = useAsset(slug, id, { enabled: id !== '' })
  const image = spec.widget === 'image'
  const chooseLabel = image ? 'Choose an image' : 'Choose a file'

  const notFound = id !== '' && asset.isError && isApiError(asset.error) && asset.error.status === 404
  const wrongType = image && asset.data !== undefined && !asset.data.mime.startsWith('image/')
  const hint = notFound || wrongType
    ? image
      ? 'This file was not found or is not an image.'
      : 'This file was not found.'
    : null

  return (
    <FieldLayout label={spec.label} help={spec.help} error={error}>
      {(wiring) => (
        <div
          role="group"
          id={wiring.id}
          aria-label={spec.label}
          aria-describedby={[wiring['aria-describedby'], hint ? hintId : null].filter(Boolean).join(' ') || undefined}
          aria-invalid={wiring['aria-invalid']}
          aria-required={spec.required || undefined}
          className="flex flex-col gap-2 rounded-lg border p-3"
        >
          {id === '' ? (
            <div>
              <Button type="button" variant="outline" onClick={() => setOpen(true)}>
                {chooseLabel}
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <div className="size-16 shrink-0 overflow-hidden rounded bg-muted">
                {asset.data && !wrongType ? <AssetThumb asset={asset.data} /> : null}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{asset.data?.name ?? id}</p>
                {asset.data ? (
                  <p className="text-xs text-muted-foreground">{formatBytes(asset.data.size)}</p>
                ) : null}
              </div>
              <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
                Change
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => onChange(undefined)}>
                <X aria-hidden="true" />
                Clear
              </Button>
            </div>
          )}
          {hint ? (
            <p id={hintId} className="text-xs text-muted-foreground">
              {hint}
            </p>
          ) : null}
          <AssetPicker
            slug={slug}
            open={open}
            onOpenChange={setOpen}
            widget={spec.widget}
            accept={spec.accept}
            maxBytes={spec.maxBytes}
            onChoose={(chosen) => {
              onChange({ [ASSET]: chosen.id })
              setOpen(false)
            }}
          />
        </div>
      )}
    </FieldLayout>
  )
}
```

`src/components/schema-form/leaf-field.tsx`, before the `array` branch:

```tsx
  if (spec.kind === 'asset') {
    return <AssetField slug={slug} spec={spec} value={value} onChange={onChange} error={error} />
  }
```

The `FieldLayout`'s `<label htmlFor={id}>` now points at a `div[role=group]`; the group carries `aria-label` as well, so it is named either way and axe is satisfied (a label for a non-labelable element is not a violation; an unnamed group would be).

- [ ] **Step 8: Run**

Run: `npm test -w apps/dashboard && npm run lint`
Expected: PASS, including the schema-form suite's new group.

- [ ] **Step 9: Commit**

```bash
git add -A
git commit -m "feat(dashboard): an asset picker, and image/file fields in the form view

A schema marks a property as an image or a file with x-quillet.widget, and
the form draws it as a group holding the chosen file's thumbnail, name and
size with Change and Clear, or a button to choose one. The picker is one
dialog for the form and, next, the JSON view: a listbox of tiles with full
keyboard support, the field's accept sent as the listing's own mime filter
so the wrong type is never fetched, maxBytes applied to each page, an
upload in place whose result is selected, and every refusal under its row
in the API's own sentences. A value the picker cannot account for keeps
its place with a sentence under it rather than being cleared."
```

---

### Task 6: "Insert file…" in the JSON view, and the end-to-end flow in a real browser

**Files:**
- Create: `src/components/editor/insert-asset-button.tsx`
- Modify: `src/components/editor/json-editor.tsx`, `src/components/editor/document-body.tsx`, `src/components/editor/document-editor.tsx`
- Create: `e2e/fixtures/{one.png,photo.jpg,logo.svg,note.pdf,not-an-image.png}`, `e2e/media.spec.ts`
- Modify: `e2e/api.env`, `e2e/global-setup.ts`, `.gitignore` (root)
- Test: `test/editor/json-editor.test.tsx`, `test/routes/document-json-insert.test.tsx`, `e2e/media.spec.ts`

**Interfaces:**
- Produces: `JsonEditorApi.insertText(text: string): void` — replaces the selection (or inserts at the cursor) and focuses the editor; `JsonEditorProps.tools?: ReactNode` — rendered in the toolbar after Pretty-print; `DocumentBodyProps.tools` passed through.
- Produces: `InsertAssetButton({ slug, onInsert: (id: string) => void })` — the `Insert file…` button and the picker it opens (`widget: 'file'`, no `accept`).
- Produces: `e2e/api.env` gains `ASSET_DISK_ROOT=../../.e2e-assets`; `global-setup.ts` exports `emptyTheAssetRoot()` and runs it beside the database drop; `.gitignore` gains `.e2e-assets/`.
- §9.7: the document page's Used by panel is unchanged; the tree is unchanged; the nav link landed in Task 2.

- [ ] **Step 1: RED — the editor's insertion and the toolbar slot**

`test/editor/json-editor.test.tsx`, added:

```tsx
it('inserts text at the cursor, replacing a selection, through its api', async () => {
  let api: JsonEditorApi | null = null
  const onChange = vi.fn()
  const { container } = render(
    <JsonEditor value='{"hero": null}' onChange={onChange} onValidity={() => {}} onReady={(a) => (api = a)} />,
  )
  await waitFor(() => expect(api).not.toBeNull())
  const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)!
  // Select the `null`.
  view.dispatch({ selection: { anchor: 9, head: 13 } })
  api!.insertText('{ "$asset": "abc" }')
  expect(onChange).toHaveBeenLastCalledWith('{"hero": { "$asset": "abc" }}')
})

it('draws the tools it is handed in the toolbar, after Pretty-print', () => {
  render(
    <JsonEditor value="{}" onChange={() => {}} onValidity={() => {}} tools={<button type="button">Insert file…</button>} />,
  )
  const buttons = screen.getAllByRole('button')
  expect(buttons.map((b) => b.textContent)).toEqual(['Pretty-print', 'Insert file…'])
})
```

`test/routes/document-json-insert.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { preferJsonView, renderRoute } from '../render'
import { state } from '../msw/state'

describe('inserting a file into the JSON view', () => {
  it('offers Insert file… on a json document and writes the pointer at the cursor', async () => {
    preferJsonView('landing/hero')
    await renderRoute('/p/acme/docs/landing/hero')
    const editor = await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(editor)
    await userEvent.keyboard('{Control>}{End}{/Control}')
    await userEvent.click(screen.getByRole('button', { name: 'Insert file…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose a file' })
    await userEvent.click(await within(dialog).findByRole('option', { name: 'note.pdf' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Choose' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const id = state.assets[1].id
    await waitFor(() => expect(editor).toHaveTextContent(`{ "$asset": "${id}" }`))
    // Back where the person was: the picker was a detour from typing.
    expect(editor).toHaveFocus()
  })

  it('offers it on no markdown document and on no schema', async () => {
    await renderRoute('/p/acme/docs/docs/intro')
    await screen.findByRole('textbox', { name: 'Document content' })
    expect(screen.queryByRole('button', { name: 'Insert file…' })).toBeNull()

    preferJsonView('_schemas/hero')
    await renderRoute('/p/acme/docs/_schemas/hero')
    await screen.findByRole('textbox', { name: 'Document content' })
    expect(screen.queryByRole('button', { name: 'Insert file…' })).toBeNull()
  })
})
```

Run: `npm test -w apps/dashboard -- test/editor/json-editor test/routes/document-json-insert` — FAIL.

- [ ] **Step 2: GREEN — the editor, the body, the button, the wiring**

`src/components/editor/json-editor.tsx`: `JsonEditorApi` gains `insertText`; `JsonEditorProps` gains `tools?: ReactNode`; beside `focusAt`:

```ts
  const insertText = useCallback((text: string) => {
    const view = viewRef.current
    if (!view) return
    // Over the selection, or at the cursor when there is none: the same edit a
    // paste makes, so undo takes it back in one step.
    view.dispatch(view.state.replaceSelection(text))
    view.focus()
  }, [])
  // …and the effect publishes both:
  useEffect(() => {
    onReady?.({ focusAt, insertText })
    return () => onReady?.(null)
  }, [onReady, focusAt, insertText])
```

and the toolbar renders `{tools}` after the Pretty-print button. `src/components/editor/document-body.tsx` takes `tools?: ReactNode` and passes it to `JsonEditor` only.

`src/components/editor/insert-asset-button.tsx`:

```tsx
import { useState } from 'react'
import { Image } from 'lucide-react'
import { AssetPicker } from '@/components/media/asset-picker'
import { Button } from '@/components/ui/button'

interface InsertAssetButtonProps {
  slug: string
  /** Handed the chosen file's id; the caller writes the pointer into the text. */
  onInsert: (id: string) => void
}

/**
 * The JSON view's way to a file (spec §9.6): the same picker the form field
 * opens, with no `accept` because the text has no schema to ask. What is
 * inserted is the pointer and only the pointer — `{ "$asset": "<id>" }` —
 * because that is the contract, and the schema problems list already
 * places a 422 on `content.<path>` if the file turns out to be the wrong
 * kind for where it was put.
 */
export function InsertAssetButton({ slug, onInsert }: InsertAssetButtonProps) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Image aria-hidden="true" />
        Insert file…
      </Button>
      <AssetPicker
        slug={slug}
        open={open}
        onOpenChange={setOpen}
        widget="file"
        onChoose={(asset) => {
          onInsert(asset.id)
          setOpen(false)
        }}
      />
    </>
  )
}
```

`src/components/editor/document-editor.tsx`: the `body` element gains

```tsx
      tools={
        // Any json document that can hold content — not a schema, which the
        // API refuses a `$asset` in (§8.1). A folder's `_index` may hold one;
        // whether it should is the folder's business.
        doc.type === 'json' && !isSchemaKey(doc.key) ? (
          <InsertAssetButton
            slug={slug}
            onInsert={(id) => editor.current?.insertText(`{ "$asset": "${id}" }`)}
          />
        ) : undefined
      }
```

Run: the two suites — PASS. Then `npm test -w apps/dashboard && npm run lint` — PASS.

- [ ] **Step 3: The e2e fixtures, the asset root and its guard**

Generate the two raster fixtures once with the API's own `sharp` (present in the tree since the API plan merged), commit the files, never the script:

```bash
source ~/.nvm/nvm.sh && nvm use 26
mkdir -p apps/dashboard/e2e/fixtures
cd apps/api && node --input-type=module -e "
import sharp from 'sharp'
await sharp({ create: { width: 320, height: 180, channels: 3, background: '#2b6cb0' } })
  .png().toFile('../dashboard/e2e/fixtures/one.png')
await sharp({ create: { width: 2400, height: 1350, channels: 3, background: '#c05621' } })
  .jpeg({ quality: 82 }).toFile('../dashboard/e2e/fixtures/photo.jpg')
" && cd ../..
printf '%s\n' '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="#2b6cb0"/></svg>' > apps/dashboard/e2e/fixtures/logo.svg
printf '%%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%%%EOF\n' > apps/dashboard/e2e/fixtures/note.pdf
printf 'MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00\xff\xff' > apps/dashboard/e2e/fixtures/not-an-image.png
ls -la apps/dashboard/e2e/fixtures
```

Expected: five files; `photo.jpg` well under 200 KB (a flat colour compresses to almost nothing), `one.png` a few hundred bytes.

`apps/dashboard/e2e/api.env` gains, with a comment in the file's voice:

```
# Where uploaded files land. Relative to apps/api like DASHBOARD_DIST, so this
# is `<repo>/.e2e-assets` — gitignored, and emptied at the start of every run
# by `global-setup.ts` beside the database drop, under the same rule: only a
# path named for the suite is ever removed.
ASSET_DISK_ROOT=../../.e2e-assets
```

Root `.gitignore` gains `.e2e-assets/` under the browser-verification block.

`apps/dashboard/e2e/global-setup.ts`:

```ts
import { rm } from 'node:fs/promises'

/** The only directory this suite is allowed to empty. */
const E2E_ASSETS = 'e2e-assets'

/**
 * Empties the asset root before the first test runs, for the reason the
 * database is dropped: a run starts from nothing and keeps what it made.
 *
 * Guarded the same way. `rm -rf` on a path from a file a developer edits is
 * the one thing in this suite that could take a directory nobody meant, so
 * the name is checked before anything is removed — and a root that is unset
 * is left alone, because the API then uses its own default under
 * `apps/api/data/` and that is not this suite's to clear.
 */
export async function emptyTheAssetRoot(): Promise<void> {
  const root = readApiEnv().ASSET_DISK_ROOT
  if (!root) return
  const resolved = path.resolve(import.meta.dirname, '../../api', root)
  if (!path.basename(resolved).includes(E2E_ASSETS)) {
    throw new Error(
      `Refusing to empty \`${resolved}\`: ASSET_DISK_ROOT in ${API_ENV} must name a ` +
        `directory called for \`${E2E_ASSETS}\`.`,
    )
  }
  await rm(resolved, { recursive: true, force: true })
}

export default async function globalSetup(): Promise<void> {
  await dropTheDatabase()
  await emptyTheAssetRoot()
}
```

(`dropTheDatabase` stops being the default export and is called from the new one; `path` is already imported.)

- [ ] **Step 4: RED — `e2e/media.spec.ts` (§11's flow)**

```ts
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import type { APIRequestContext, Page } from '@playwright/test'
import {
  createProject,
  expect,
  putDocument,
  signIn,
  test,
  unique,
} from './helpers'

/**
 * Files end to end (spec §9, §15.1, §15.4): a real PNG through the file
 * chooser and by drop, listed with its dimensions, opened, described, its
 * URL copied and fetched as a variant, placed in a document through the
 * form view, named under Used by, refused a delete, released, deleted.
 *
 * On a project of its own, because everything here writes. The screens are
 * photographed and audited in `component-states.spec.ts`; what is here is
 * behaviour.
 */
test.beforeEach(async ({ page, seed }) => {
  await signIn(page.request, seed.owner)
})

const FIXTURES = path.resolve(import.meta.dirname, 'fixtures')
const fixture = (name: string) => path.join(FIXTURES, name)

/** A page whose schema takes a cover image, so the form view draws the field. */
const PAGE = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    cover: { type: 'object', 'x-quillet': { widget: 'image', label: 'Cover' } },
  },
  required: ['title'],
}

async function aProjectWithAPage(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, { slug: `media-${unique()}`, name: 'Media' })
  await putDocument(request, { slug, key: '_schemas/page', type: 'json', content: PAGE })
  await putDocument(request, { slug, key: 'pages/_index', type: 'json', content: { defaultSchema: 'page' } })
  await putDocument(request, { slug, key: 'pages/home', type: 'json', content: { title: 'Home' }, title: 'Home' })
  return slug
}

async function axeIsClean(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
}

test('uploads, describes, embeds, is refused a delete, and deletes', async ({ page, request }) => {
  test.slow()
  const slug = await aProjectWithAPage(page.request)
  await page.goto(`/p/${slug}/media`)
  await expect(page.getByText('No files yet')).toBeVisible()

  // --- Through the file chooser -------------------------------------------
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Upload files' }).click()
  await (await chooser).setFiles(fixture('photo.jpg'))
  const row = page.getByRole('listitem', { name: 'photo.jpg' })
  await expect(row.getByRole('progressbar', { name: 'Uploading photo.jpg' })).toBeVisible()
  await expect(row.getByText('Uploaded')).toBeVisible()
  const list = page.getByRole('list', { name: 'Files' })
  const tile = list.getByRole('button', { name: 'photo.jpg' })
  await expect(tile).toBeVisible()
  await expect(tile).toHaveAccessibleDescription(/· 2400 × 1350$/)

  // --- By drop, and the same bytes again is one asset ---------------------
  // A `DataTransfer` built in the page from the fixture's bytes: Playwright
  // has no drop-a-file gesture of its own, and `setInputFiles` is the chooser
  // path already covered above.
  const dataTransfer = await page.evaluateHandle((bytes) => {
    const transfer = new DataTransfer()
    transfer.items.add(new File([new Uint8Array(bytes)], 'one.png', { type: 'image/png' }))
    return transfer
  }, Array.from(await readFile(fixture('one.png'))))
  const target = page.getByTestId('media-drop-target')
  await target.dispatchEvent('dragenter', { dataTransfer })
  await expect(page.getByText('Drop to upload')).toBeVisible()
  await target.dispatchEvent('drop', { dataTransfer })
  await expect(page.getByRole('listitem', { name: 'one.png' }).getByText('Uploaded')).toBeVisible()
  await target.dispatchEvent('drop', { dataTransfer })
  await expect(
    page.getByRole('listitem', { name: 'one.png' }).last().getByText('Already in this project'),
  ).toBeVisible()
  await expect(list.getByRole('listitem')).toHaveCount(2)

  // --- A renamed executable is refused under its row, in the API's words --
  const refused = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Upload files' }).click()
  await (await refused).setFiles(fixture('not-an-image.png'))
  await expect(page.getByRole('listitem', { name: 'not-an-image.png' }).getByRole('alert')).toHaveText(
    'Files of type "application/x-msdownload" are not allowed.',
  )

  // --- And one over the cap never leaves the browser -----------------------
  const cap = (await page.request.get(`/api/v1/projects/${slug}`).then((r) => r.json())) as {
    limits: { assetMaxBytes: number }
  }
  const oversize = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Upload files' }).click()
  await (await oversize).setFiles({
    name: 'huge.png',
    mimeType: 'image/png',
    buffer: Buffer.alloc(cap.limits.assetMaxBytes + 1),
  })
  await expect(page.getByRole('listitem', { name: 'huge.png' }).getByRole('alert')).toHaveText(
    'Files may be at most 25 MB.',
  )

  // --- The sheet: alt text, copy URL, the variant ---------------------------
  await tile.click()
  const sheet = page.getByRole('dialog', { name: 'photo.jpg' })
  await sheet.getByLabel('Alt text').fill('A wide orange field')
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect(sheet.getByRole('img', { name: 'A wide orange field' })).toBeVisible()
  await axeIsClean(page)

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await sheet.getByRole('button', { name: 'Copy URL' }).click()
  await expect(sheet.getByRole('status')).toHaveText('Copied')
  const url = await page.evaluate(() => navigator.clipboard.readText())
  expect(url).toMatch(new RegExp(`/d/v1/${slug}/assets/[a-z2-7]{26}$`))

  const variant = await request.get(`${url}?w=320&f=webp`)
  expect(variant.status()).toBe(200)
  expect(variant.headers()['content-type']).toBe('image/webp')
  expect(variant.headers()['cache-control']).toBe('public, max-age=31536000, immutable')
  await page.keyboard.press('Escape')

  // --- Placed in a document through the form view ---------------------------
  await page.goto(`/p/${slug}/docs/pages/home`)
  const cover = page.getByRole('group', { name: 'Cover' })
  await cover.getByRole('button', { name: 'Choose an image' }).click()
  const picker = page.getByRole('dialog', { name: 'Choose an image' })
  await expect(picker.getByRole('option')).toHaveCount(2)
  await picker.getByRole('listbox', { name: 'Files' }).focus()
  await page.keyboard.press('ArrowDown')
  await expect(picker.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await expect(cover.getByText(/\.(jpg|png)$/)).toBeVisible()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved.')).toBeVisible()

  // --- Used by knows, and the delete is refused before the attempt ---------
  const chosen = (await cover.getByText(/\.(jpg|png)$/).textContent())!
  await page.goto(`/p/${slug}/media`)
  await page.getByRole('list', { name: 'Files' }).getByRole('button', { name: chosen }).click()
  const open = page.getByRole('dialog', { name: chosen })
  await expect(open.getByRole('link', { name: 'main · pages/home · en' })).toBeVisible()
  await expect(open.getByText('cover', { exact: true })).toBeVisible()
  const remove = open.getByRole('button', { name: 'Delete file' })
  await expect(remove).toHaveAttribute('aria-disabled', 'true')
  await expect(remove).toHaveAttribute('aria-description', 'Used by 1 document')
  await remove.click({ force: true })
  const refusal = page.getByRole('dialog', { name: 'Delete this file?' })
  await expect(refusal.getByRole('alert')).toContainText(
    'This file is used by documents; remove it from them first. main · pages/home.',
  )
  await expect(refusal.getByRole('button', { name: 'Delete file' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  // --- Released, deleted, and the URL 404s ---------------------------------
  await putDocument(page.request, { slug, key: 'pages/home', type: 'json', content: { title: 'Home' }, title: 'Home' })
  await page.reload()
  await page.getByRole('list', { name: 'Files' }).getByRole('button', { name: chosen }).click()
  await expect(page.getByRole('dialog', { name: chosen }).getByText('Not used by any document.')).toBeVisible()
  await page.getByRole('dialog', { name: chosen }).getByRole('button', { name: 'Delete file' }).click()
  await page.getByRole('dialog', { name: 'Delete this file?' }).getByRole('button', { name: 'Delete file' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('list', { name: 'Files' }).getByRole('button', { name: chosen })).toHaveCount(0)
  if (chosen === 'photo.jpg') {
    expect((await request.get(url)).status()).toBe(404)
  }
})

test('the JSON view inserts a pointer at the cursor', async ({ page }) => {
  const slug = await aProjectWithAPage(page.request)
  await page.goto(`/p/${slug}/media`)
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Upload files' }).click()
  await (await chooser).setFiles(fixture('note.pdf'))
  await expect(page.getByRole('listitem', { name: 'note.pdf' }).getByText('Uploaded')).toBeVisible()

  await page.goto(`/p/${slug}/docs/pages/home`)
  await page.getByRole('tab', { name: 'JSON' }).click()
  const editor = page.getByRole('textbox', { name: 'Document content' })
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('{"title": "Home", "brochure": ')
  await page.getByRole('button', { name: 'Insert file…' }).click()
  const picker = page.getByRole('dialog', { name: 'Choose a file' })
  await picker.getByRole('option', { name: 'note.pdf' }).click()
  await picker.getByRole('button', { name: 'Choose' }).click()
  await expect(editor).toContainText('"brochure": { "$asset": "')
})
```

The oversize sentence `Files may be at most 25 MB.` assumes `api.env` leaves `ASSET_MAX_BYTES` at its default; if the suite sets it, spell the sentence from the value.

- [ ] **Step 5: Run the browser suite**

```bash
docker compose up -d
lsof -ti tcp:3000 -ti tcp:5173 | xargs -r kill
npm run e2e -w apps/dashboard -- media
```

Expected: both tests PASS on both projects; `.e2e-assets/` exists at the repository root and holds `<projectId>/<assetId>/original` files, and `git status` does not list it.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat(dashboard): insert a file into the JSON view, and prove the flow in a browser

The JSON editor's toolbar gains Insert file…, which opens the same picker
the form field uses and writes the pointer at the cursor. The browser
suite gains the file flow from the spec: a real JPEG through the chooser
and a PNG by drop, the same bytes recognised as one asset, a renamed
executable and an oversize file refused under their rows, alt text saved,
the URL copied and fetched as a WebP variant, the image placed in a page
from the form, named under Used by, refused a delete until the page lets
go, then deleted with its URL gone. The API's upload root for the suite is
a gitignored directory emptied under the same name guard as the database."
```

---

### Task 7: Browser verification — every new screen in every state at both widths — and the README

**Files:**
- Modify: `e2e/component-states.spec.ts`, `e2e/a11y.spec.ts`, `e2e/helpers.ts` (the seed uploads `one.png` into `full`), `README.md`
- Run: `apps/dashboard/e2e` on both projects

**Interfaces:**
- Consumes: everything Tasks 2–6 produced; the fixtures under `e2e/fixtures/`; `shot`, `stall`, `serverError`, `settle`, `expectFitsWhenNarrow`, `expectBoxToFit`, `pathIs` from `e2e/helpers.ts`.

- [ ] **Step 1: RED — the states, photographed and audited**

`e2e/component-states.spec.ts` gains a project helper and four `describe`s. The imports gain `readFile` from `node:fs/promises` and `path`; `const FIXTURES = path.resolve(import.meta.dirname, 'fixtures')`.

```ts
const assetsIn = (slug: string) => pathIs(`/api/v1/projects/${slug}/assets`)
const assetReferences = (slug: string) => (url: URL) =>
  url.pathname.startsWith(`/api/v1/projects/${slug}/assets/`) && url.pathname.endsWith('/references')

/** A cover-image schema and a page under it, plus two uploaded files — one embedded. */
async function aProjectWithFiles(request: APIRequestContext): Promise<{ slug: string; embedded: string }> {
  const slug = await createProject(request, { slug: `media-${unique()}`, name: 'Media' })
  await putDocument(request, {
    slug,
    key: '_schemas/page',
    type: 'json',
    content: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        cover: { type: 'object', 'x-quillet': { widget: 'image', label: 'Cover', accept: ['image/png', 'image/jpeg'], maxBytes: 10485760 } },
      },
      required: ['title'],
    },
  })
  await putDocument(request, { slug, key: 'pages/_index', type: 'json', content: { defaultSchema: 'page' } })
  const ids: Record<string, string> = {}
  for (const name of ['one.png', 'photo.jpg', 'note.pdf']) {
    const response = await request.post(`/api/v1/projects/${slug}/assets`, {
      multipart: { file: { name, mimeType: 'application/octet-stream', buffer: await readFile(path.join(FIXTURES, name)) } },
    })
    expect(response.ok(), await response.text()).toBe(true)
    ids[name] = ((await response.json()) as { id: string }).id
  }
  await putDocument(request, {
    slug,
    key: 'pages/home',
    type: 'json',
    content: { title: 'Home', cover: { $asset: ids['photo.jpg'] } },
    title: 'Home',
  })
  // The one with nothing pointing at it, for the sheet's empty Used by.
  await putDocument(request, { slug, key: 'pages/about', type: 'json', content: { title: 'About' }, title: 'About' })
  return { slug, embedded: ids['photo.jpg'] }
}

// --- The Media page ---------------------------------------------------------

test.describe('the media page', () => {
  test('loading', async ({ page, seed }) => {
    await stall(page, assetsIn(seed.full))
    await page.goto(`/p/${seed.full}/media`)
    await expect(page.getByRole('status', { name: 'Loading files' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'media-loading')
  })

  test('empty', async ({ page, seed }) => {
    await page.goto(`/p/${seed.empty}/media`)
    await expect(page.getByText('No files yet')).toBeVisible()
    await expect(page.getByText('Every uploaded file is public to anyone with its link.')).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'media-empty')
    await axeIsClean(page)
  })

  test('error', async ({ page, seed }) => {
    await serverError(page, assetsIn(seed.full))
    await page.goto(`/p/${seed.full}/media`)
    await expect(page.getByRole('alert')).toContainText(SERVER_ERROR.message)
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'media-error')
    await axeIsClean(page)
  })

  test('populated, as a grid and as a list', async ({ page }) => {
    const { slug } = await aProjectWithFiles(page.request)
    await page.goto(`/p/${slug}/media`)
    const list = page.getByRole('list', { name: 'Files' })
    await expect(list.getByRole('listitem')).toHaveCount(3)
    await expect(list.getByRole('button', { name: 'photo.jpg' })).toHaveAccessibleDescription(/2400 × 1350$/)
    await expect(page.getByText(/of 5 GB used$/)).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'media-grid')
    await axeIsClean(page)

    await page.getByRole('radiogroup', { name: 'Layout' }).getByRole('radio', { name: 'List' }).click()
    await expect(page.getByRole('table', { name: 'Files' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'media-list')
    await axeIsClean(page)
  })

  test('filter-empty', async ({ page }) => {
    const { slug } = await aProjectWithFiles(page.request)
    await page.goto(`/p/${slug}/media`)
    await page.getByRole('searchbox', { name: 'Search by name' }).fill('logo')
    await page.getByRole('combobox', { name: 'Type' }).selectOption('Fonts')
    await expect(page.getByText('No files match')).toBeVisible()
    await expect(page.getByText('Nothing here is called “logo” of that type.')).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'media-filter-empty')
    await axeIsClean(page)
  })

  test('with the upload queue, one refused', async ({ page }) => {
    const { slug } = await aProjectWithFiles(page.request)
    await page.goto(`/p/${slug}/media`)
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Upload files' }).click()
    await (await chooser).setFiles([path.join(FIXTURES, 'logo.svg'), path.join(FIXTURES, 'not-an-image.png')])
    await expect(page.getByRole('listitem', { name: 'logo.svg' }).getByText('Uploaded')).toBeVisible()
    await expect(page.getByRole('listitem', { name: 'not-an-image.png' }).getByRole('alert')).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'media-uploads')
    await axeIsClean(page)
  })
})

// --- The detail sheet -------------------------------------------------------

test.describe('the detail sheet', () => {
  test('used-by loading', async ({ page }) => {
    const { slug } = await aProjectWithFiles(page.request)
    await stall(page, assetReferences(slug), 3000)
    await page.goto(`/p/${slug}/media`)
    await page.getByRole('button', { name: 'photo.jpg' }).click()
    const sheet = page.getByRole('dialog', { name: 'photo.jpg' })
    await expect(sheet.getByRole('status', { name: 'Checking where this file is used…' })).toBeVisible()
    await expectBoxToFit(page, sheet)
    await shot(page, 'asset-sheet-loading')
  })

  test('used-by empty, with a PDF preview', async ({ page }) => {
    const { slug } = await aProjectWithFiles(page.request)
    await page.goto(`/p/${slug}/media`)
    await page.getByRole('button', { name: 'note.pdf' }).click()
    const sheet = page.getByRole('dialog', { name: 'note.pdf' })
    await expect(sheet.getByText('Not used by any document.')).toBeVisible()
    await expectBoxToFit(page, sheet)
    await shot(page, 'asset-sheet-empty')
    await settle(sheet)
    await axeIsClean(page)
  })

  test('used-by error', async ({ page }) => {
    const { slug } = await aProjectWithFiles(page.request)
    await serverError(page, assetReferences(slug))
    await page.goto(`/p/${slug}/media`)
    await page.getByRole('button', { name: 'photo.jpg' }).click()
    const sheet = page.getByRole('dialog', { name: 'photo.jpg' })
    await expect(sheet.getByRole('alert')).toHaveText('Could not check where this file is used.')
    await expect(sheet.getByRole('button', { name: 'Retry' })).toBeVisible()
    await expectBoxToFit(page, sheet)
    await shot(page, 'asset-sheet-error')
    await settle(sheet)
    await axeIsClean(page)
  })

  test('populated, with the delete taken away and the refusal', async ({ page }) => {
    const { slug } = await aProjectWithFiles(page.request)
    await page.goto(`/p/${slug}/media`)
    await page.getByRole('button', { name: 'photo.jpg' }).click()
    const sheet = page.getByRole('dialog', { name: 'photo.jpg' })
    await expect(sheet.getByRole('img', { name: 'Preview of photo.jpg' })).toBeVisible()
    await expect(sheet.getByRole('link', { name: 'main · pages/home · en' })).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Delete file' })).toHaveAttribute('aria-disabled', 'true')
    await expectBoxToFit(page, sheet)
    await shot(page, 'asset-sheet')
    await settle(sheet)
    await axeIsClean(page)

    await sheet.getByRole('button', { name: 'Delete file' }).click({ force: true })
    const refusal = page.getByRole('dialog', { name: 'Delete this file?' })
    await expect(refusal.getByRole('alert')).toContainText('main · pages/home')
    await expectBoxToFit(page, refusal)
    await shot(page, 'asset-delete-refused')
    await settle(refusal)
    await axeIsClean(page)
  })
})

// --- The picker and the field ------------------------------------------------

test.describe('the asset picker', () => {
  test('loading', async ({ page }) => {
    const { slug } = await aProjectWithFiles(page.request)
    await page.goto(`/p/${slug}/docs/pages/about`)
    await stall(page, assetsIn(slug), 3000)
    await page.getByRole('group', { name: 'Cover' }).getByRole('button', { name: 'Choose an image' }).click()
    const picker = page.getByRole('dialog', { name: 'Choose an image' })
    await expect(picker.getByRole('status', { name: 'Loading files' })).toBeVisible()
    await expectBoxToFit(page, picker)
    await shot(page, 'picker-loading')
  })

  test('empty', async ({ page }) => {
    // A project with no files and a page whose schema wants one.
    const slug = await createProject(page.request, { slug: `pick-${unique()}`, name: 'Pick' })
    await putDocument(page.request, {
      slug,
      key: '_schemas/page',
      type: 'json',
      content: { type: 'object', properties: { cover: { type: 'object', 'x-quillet': { widget: 'image', label: 'Cover' } } } },
    })
    await putDocument(page.request, { slug, key: 'pages/_index', type: 'json', content: { defaultSchema: 'page' } })
    await putDocument(page.request, { slug, key: 'pages/home', type: 'json', content: {} })
    await page.goto(`/p/${slug}/docs/pages/home`)
    await page.getByRole('group', { name: 'Cover' }).getByRole('button', { name: 'Choose an image' }).click()
    const picker = page.getByRole('dialog', { name: 'Choose an image' })
    await expect(picker.getByText('No files in this project yet — upload one.')).toBeVisible()
    await expect(picker.getByRole('button', { name: 'Upload' })).toBeFocused()
    await expectBoxToFit(page, picker)
    await shot(page, 'picker-empty')
    await settle(picker)
    await axeIsClean(page)
  })

  test('error', async ({ page }) => {
    const { slug } = await aProjectWithFiles(page.request)
    await page.goto(`/p/${slug}/docs/pages/about`)
    await serverError(page, assetsIn(slug))
    await page.getByRole('group', { name: 'Cover' }).getByRole('button', { name: 'Choose an image' }).click()
    const picker = page.getByRole('dialog', { name: 'Choose an image' })
    await expect(picker.getByRole('alert')).toContainText(SERVER_ERROR.message)
    await expectBoxToFit(page, picker)
    await shot(page, 'picker-error')
    await settle(picker)
    await axeIsClean(page)
  })

  test('populated, with a highlighted option, and no match', async ({ page }) => {
    const { slug } = await aProjectWithFiles(page.request)
    await page.goto(`/p/${slug}/docs/pages/about`)
    await page.getByRole('group', { name: 'Cover' }).getByRole('button', { name: 'Choose an image' }).click()
    const picker = page.getByRole('dialog', { name: 'Choose an image' })
    await expect(picker.getByText('Showing PNG and JPEG files up to 10 MB.')).toBeVisible()
    // Two images and not the PDF: `accept` went to the API as the filter.
    await expect(picker.getByRole('option')).toHaveCount(2)
    await picker.getByRole('listbox', { name: 'Files' }).focus()
    await page.keyboard.press('ArrowDown')
    await expect(picker.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
    await expectBoxToFit(page, picker)
    await shot(page, 'picker-populated')
    await settle(picker)
    await axeIsClean(page)

    await picker.getByRole('searchbox', { name: 'Search by name' }).fill('zzz')
    await expect(picker.getByText('No files match')).toBeVisible()
    await shot(page, 'picker-no-match')
    await axeIsClean(page)
  })
})

test.describe('the image field', () => {
  test('empty, chosen, and not found', async ({ page }) => {
    const { slug, embedded } = await aProjectWithFiles(page.request)
    await page.goto(`/p/${slug}/docs/pages/about`)
    const cover = page.getByRole('group', { name: 'Cover' })
    await expect(cover.getByRole('button', { name: 'Choose an image' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'field-empty')
    await axeIsClean(page)

    await page.goto(`/p/${slug}/docs/pages/home`)
    await expect(cover.getByText('photo.jpg')).toBeVisible()
    await expect(cover.getByRole('button', { name: 'Change' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'field-chosen')
    await axeIsClean(page)

    // Staged, like the loading and error states: the API's target check
    // (§8.3) refuses a save that names a missing asset, so a document
    // pointing at one cannot be written — the field meets a 404 only when
    // the file was deleted after the save, which is what this answers.
    await page.route(pathIs(`/api/v1/projects/${slug}/assets/${embedded}`), (route) =>
      route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'not_found', message: 'No such asset.' }),
      }),
    )
    await page.reload()
    await expect(cover.getByText('This file was not found or is not an image.')).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'field-not-found')
    await axeIsClean(page)
  })

  test('the field loading', async ({ page }) => {
    const { slug, embedded } = await aProjectWithFiles(page.request)
    await stall(page, pathIs(`/api/v1/projects/${slug}/assets/${embedded}`), 3000)
    await page.goto(`/p/${slug}/docs/pages/home`)
    const cover = page.getByRole('group', { name: 'Cover' })
    // While the asset is on its way the field shows the id it holds and no
    // thumbnail; nothing is claimed about a file not yet seen.
    await expect(cover.getByText(embedded)).toBeVisible()
    await shot(page, 'field-loading')
  })
})
```

`e2e/a11y.spec.ts`'s `SCREENS` gains the Media page:

```ts
  {
    path: (seed) => `/p/${seed.full}/media`,
    ready: (page) => page.getByRole('heading', { name: 'Media' }),
  },
```

and one more test after the row-menu one:

```ts
/**
 * The picker open over the editor: a listbox in a dialog is the one control
 * this work added that no static audit of a page reaches, and its active
 * option is the one most likely to be wrong in a way only a tool notices.
 */
test('the asset picker has no WCAG A/AA violations', async ({ page }) => {
  const slug = await createProject(page.request, { slug: `a11y-${unique()}`, name: 'A11y' })
  await putDocument(page.request, {
    slug,
    key: '_schemas/page',
    type: 'json',
    content: { type: 'object', properties: { cover: { type: 'object', 'x-quillet': { widget: 'image', label: 'Cover' } } } },
  })
  await putDocument(page.request, { slug, key: 'pages/_index', type: 'json', content: { defaultSchema: 'page' } })
  await putDocument(page.request, { slug, key: 'pages/home', type: 'json', content: {} })
  const upload = await page.request.post(`/api/v1/projects/${slug}/assets`, {
    multipart: { file: { name: 'one.png', mimeType: 'image/png', buffer: await readFile(path.join(FIXTURES, 'one.png')) } },
  })
  expect(upload.ok(), await upload.text()).toBe(true)

  await page.goto(`/p/${slug}/docs/pages/home`)
  await page.getByRole('group', { name: 'Cover' }).getByRole('button', { name: 'Choose an image' }).click()
  const picker = page.getByRole('dialog', { name: 'Choose an image' })
  await expect(picker.getByRole('option')).toHaveCount(1)
  await picker.getByRole('listbox', { name: 'Files' }).focus()
  await page.keyboard.press('ArrowDown')
  await settle(picker)
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
})
```

(with `createProject`, `putDocument`, `unique` added to the helpers import, `readFile`/`path` imported, and `FIXTURES` declared as in `component-states.spec.ts`). The Media page also joins the seed: `helpers.ts`'s worker seed uploads `one.png` into `full` so the a11y walk audits a populated page — one `request.post(…/assets, { multipart })` after the documents, with the fixture read from `e2e/fixtures/`.

Run: `npm run e2e -w apps/dashboard -- component-states a11y` — FAIL until the states are arranged as above (they should mostly pass on the first run; the point of the RED is the screens, not the code).

- [ ] **Step 2: GREEN — look at every screenshot**

`docker compose up -d`, kill :3000/:5173, then `npm run e2e -w apps/dashboard` in full. Open `apps/dashboard/screenshots/` and check, wide and narrow:

| Screen | States to see |
| --- | --- |
| Media page | loading (twelve skeletons under the real header), empty (public-files sentence, one Upload button), error, grid, list, filter-empty (Clear filters), uploads panel with one refusal under its row |
| Detail sheet | Used by loading, empty with a PDF drawn in its own element, error with Retry, populated with the referrer link and Delete taken away, the refusal dialog naming `main · pages/home` |
| Asset picker | loading, empty with Upload focused, error, populated with the highlighted option and the "Showing PNG and JPEG files up to 10 MB." sentence, no match |
| Image field | empty (Choose an image), chosen (thumbnail, name, Change, Clear), not found (the sentence under the group), loading (the id and no claim) |
| Sidebar | Media between Documents and Schemas, `aria-current` on it |

Anything that does not fit at 1024, is missing a state, or reads wrong is fixed here before the commit; the failure is recorded in the commit body.

- [ ] **Step 3: axe clean**

Run: `npm run e2e -w apps/dashboard -- a11y` for both projects. Expected: zero `wcag2a`/`wcag2aa` violations on every screen in `SCREENS` — the Media page included — and on the picker.

- [ ] **Step 4: README**

Under **In the dashboard**, after the references paragraph, a **Media** paragraph:

> The **Media** page (`/p/<project>/media`) is a project's files — shared by every environment, so the page ignores the environment switcher. Files are uploaded with the button or by dropping them anywhere on the page, two at a time, each with a progress bar and, if refused, the reason under it: a file over the deployment's cap is refused before a byte is sent, in the same sentence the API would use; a file the API will not take — an unrecognised type, an executable renamed `.png`, an SVG with a script in it — is refused with the API's sentence from `fields.file`; a full project is refused with the quota sentence. The same bytes uploaded twice are one file, and the row says so. A tile opens a sheet: the preview, the name and alt text (the only two things about a file that change), the size and dimensions, the URL with a copy of it and of `{ "$asset": "<id>" }`, and **Used by** — every document in every environment that embeds the file, each a link. Delete is taken away while Used by is not empty, with the reason on the button; the API's 409 is what refuses, and the dashboard says it early.
>
> In the editor, a schema property marked `x-quillet.widget: "image"` or `"file"` is drawn as a field holding the chosen file's thumbnail, name and size, with Change and Clear; choosing opens the **asset picker**, a searchable listbox of the project's files filtered by the property's `accept` (sent to the API as the listing's own `mime` filter) and `maxBytes`, with an Upload button and a drop target of its own. The JSON view's toolbar has "Insert file…", which opens the same picker and writes the pointer at the cursor.

Under **Browser verification**, the table gains a row and the `component-states.spec.ts` row grows:

| File | What it proves |
| --- | --- |
| `media.spec.ts` | A real JPEG through the chooser and a PNG by drop, the same bytes recognised as one file, an executable and an oversize file refused under their rows, alt text saved, the URL copied and fetched as a WebP variant, the image placed in a page from the form, named under Used by, refused a delete until the page lets go, then deleted with its URL gone. |
| `component-states.spec.ts` | …and the Media page, the detail sheet, the asset picker and the image field, in each state each has, at both widths, fitting 1024 px and axe-clean in every state but the wait. |

"The suite is eight files" becomes nine. `e2e/api.env`'s new variable gets one sentence in the prerequisites paragraph: the API's upload root for the suite is `.e2e-assets/` at the repository root, gitignored and emptied at the start of every run.

- [ ] **Step 5: Spec §9 confirmed**

Read spec §9.1–§9.7 once more against the screenshots and the suites. Where the built behaviour differs from a sentence, the difference is one of the rulings recorded in this plan's self-review below — and nothing else. If anything else differs, it is a bug in the implementation and is fixed here, not in the spec.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "test(dashboard): photograph and audit every file-storage screen in every state

The Media page in seven states, the detail sheet in four with the refusal
dialog, the picker in five and the image field in four, at 1280 and 1024,
fitting the narrow width and axe-clean in every state but the wait; the
Media page and the open picker join the accessibility baseline. The README
says what the dashboard now does with files and how the browser suite
proves it."
```

---

## Self-review

**Spec §9 → task.** §9 preamble (project-scoped, `?env=` carried, four states, keyboard, axe) → T2 (nav, `?env=`), T7 (axe at both widths, every state). §9.1 header (heading, subtitle, usage line with and without a quota, Upload files with `multiple`, Search by name, Type select with its six options, grid/list `radiogroup` remembered in guarded `localStorage`) → T2; populated (tiles as `list`/`listitem`/button named by the name with `?w=320&f=webp`, icon + extension `aria-hidden`, `482 KB · 2400 × 1350`, Load more while `nextCursor`, the table's five columns, the page as a drop target with "Drop to upload") → T2 + T3; loading (twelve skeletons, `aria-busy`) → T2; empty (`No files yet` and the public-files sentence, `Upload files`; filter-empty `No files match` / `Nothing here is called “logo” of that type.` with `Clear filters` keeping focus in the search box) → T2; error (`ErrorState` + retry) → T2. §9.2 (one queue for button and drop, a row per file with `progressbar` + `aria-valuenow`, two at a time, `XMLHttpRequest`, `ApiError` reader, pre-flight `Files may be at most 25 MB.` from `limits.assetMaxBytes`, `fields.file` / 413 `message` / 409 `quota_exceeded` `message` under the row, 429 `Too many uploads at once; try again in a minute.` with Retry, `Dismiss`, `Uploaded`, `Already in this project`, the grid refreshed, the polite `3 of 5 uploaded`, `role="alert"` on a refusal) → T1 (transport), T3 (queue and panel). §9.3 (Sheet titled with the name; preview at `?w=960&f=webp` with `alt` or `Preview of hero.jpg`, PDF/video/audio native, `No preview for this type.`; Name required and Alt text with its help, label→help→control→error, 422s under fields, Save while dirty; type, size, dimensions, uploaded by/at; `Copy URL` announcing `Copied`, `Copy as JSON`; Used by in four states with `main · landing/spring · en` links to `/p/:project/docs/<key>?env=&locale=` and mono paths, 50 places then `and N more`; `Delete file` `aria-disabled` with `Used by N documents`, the dialog naming the file and the documents, a 409 shown in the dialog) → T4. §9.4 (one dialog for field and JSON view, `Choose a file`/`Choose an image`, search, Type select unless `accept` pins it, `listbox`/`option` with arrows/Enter/Escape, `Choose`, `accept` as repeated `mime` — `image/*` for an image widget — `maxBytes` client-side per page with Load more, the `Showing PNG and SVG files up to 10 MB.` sentence, drop target + `Upload`, a finished upload selected, refusals under the row, four states with `No files in this project yet — upload one.` and Upload focused) → T5. §9.5 (`kind: 'asset'` with `accept`/`maxBytes`; thumbnail at 320, name, size, `Change`/`Clear`, `Choose a file` when empty, one `group` labelled by the field's label, `This file was not found or is not an image.` kept in place, the API's 422 word for word after a save, Clear removes the property) → T5. §9.6 (`Insert file…` on the JSON view's toolbar, picker with no `accept`, `{ "$asset": "<id>" }` at the cursor replacing a selection) → T6. §9.7 (Used by panel unchanged, Media link between Documents and Schemas with the `Image` icon, `aria-current` by the existing rule) → T2. §11 dashboard unit and e2e bullets → T1 (double), T2–T6 (unit suites), T6 (`media.spec.ts`, `ASSET_DISK_ROOT`, `global-setup`), T7 (`component-states`, `a11y`). §15.1, §15.4, §15.6 → T6 and T7.

**Rulings recorded here (the only places the built behaviour reads differently from a §9 sentence):**
1. The delete confirmation is `ConfirmDialog`'s house shape — title `Delete this file?`, the file's name in bold as the target, then `Its URL will stop working everywhere it is embedded.` — rather than the name inside the title; the dialog still names the exact file, which is what §9.2 of v1 requires.
2. A deduplicated upload's asset is not "on top" of the refreshed grid: the listing is a keyset on `createdAt`, and the existing record is unchanged by design (§5.2). The row says `Already in this project`; the grid refreshes.
3. Sizes are 1024-based everywhere (`471 KB` for 482 113 bytes, where §9.1's example says `482 KB`), because the pre-flight sentence must equal the API's own for the same `ASSET_MAX_BYTES`.
4. Retry on a row is offered for a 429 and for a dropped connection (both can go differently next time), not for a 422/413/409 (the same bytes get the same answer).
5. The form field writes `{ "$asset": id }` with exactly one key and drops anything else the property carried — §6.2's "nothing else" rule — where the reference field keeps sibling keys.
6. The file widget's not-found sentence is `This file was not found.`; the image widget's is the spec's `This file was not found or is not an image.` (also used for a found file of the wrong type).
7. The picker's error state uses `ErrorState`, whose button reads `Try again` (existing copy); the sheet's Used by error is the spec's own sentence with a `Retry` button.
8. `Insert file…` is offered on every json document except a `_schemas/` one (the API refuses a `$asset` there, §8.1).

**Placeholder scan.** No "TBD", no "add appropriate error handling", no "similar to Task N". Every user-visible string is written out; every new symbol is named with its signature in the task that produces it. The one deliberately open instruction — the msw/jsdom `FormData` caveat in T1 step 8 — names the exact symptom and the exact place to record the outcome.

**Name consistency.** `useAssets(slug, filters) → { items, usage, hasNextPage, isFetchingNextPage, fetchNextPage, isPending, isSuccess, isError, error, refetch }` (T1, `isSuccess` added in T2) is consumed by the Media page (T2) and the picker (T5). `useUploadAsset` → `{ asset, existed }` (T1) is consumed by `useUploadQueue` (T3), whose `{ rows, add, dismiss, retry, summary }` is consumed by the page (T3) and the picker (T5) and whose options grow `accept`/`maxBytes`/`widget` in T5. `variantUrl(asset, width, format)` (T1) is consumed by `AssetThumb` (T2) and `AssetPreview` (T4). `assetInUseMessage` (T1) is consumed by `DeleteAsset` (T4); `useAssetReferrers → { count, blocked, reason, refusal }` (T4) mirrors `useReferrers`. `AssetPicker({ slug, open, onOpenChange, widget, accept, maxBytes, onChoose })` (T5) is consumed by `AssetField` (T5) and `InsertAssetButton` (T6). `JsonEditorApi.insertText` (T6) is consumed by `DocumentEditor` (T6). `AssetGridSkeleton` (T5) is consumed by the page (T5 modifies T2's file) and the picker. `describeAccept(widget, accept, maxBytes)` (T1) is consumed by the picker (T5). `formatBytes` (T1) is consumed by the double, the queue, the tile, the table, the sheet, the field and the picker.

## Not in this plan

- **`$asset` resolution in a delivery double** — the msw double serves no `/d/v1/…/content` route today, so there is nothing to resolve in; delivery's inlining is proven by the API's own e2e (§11) and, in a browser, by `media.spec.ts` fetching the variant URL.
- **`ProjectView.limits` on the projects list and settings screens** — additive and unread there; nothing changes.
- **A `sha256=` listing filter, folders or tags for assets, per-project quota editing, private assets, the CLI** — out of scope by spec §1 and §13.
- **Dimensions for JPEG/WebP in the msw double, the megapixel bound, real variant resizing** — the double's documented gaps; the API's suite proves them.
- **The `env` of a referrer in the msw double** — always `main` (one map of documents); the sheet's non-default-environment link is tested through `server.use`.
- **An upload's per-file `alt` text at upload time** — the contract allows it; the dashboard sets alt text in the sheet, as §9.3 places it.

## Definition of done

`npm test -w apps/dashboard`, `npm run lint`, `npm run build -w apps/dashboard` and `npm run e2e -w apps/dashboard` (both projects) green; axe clean at 1280 and 1024 on every screen in `SCREENS`, on the picker, and on every state in `component-states.spec.ts`; screenshots reviewed against §9 in every state; README updated; spec §9 confirmed against the built screens with the eight rulings above as the only differences; the Notion ticket for the file-storage dashboard moved to Done.
