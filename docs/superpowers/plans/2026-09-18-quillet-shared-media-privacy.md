# Quillet Shared Media and Privacy — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An upload can no longer silently resolve to an existing file of the other visibility; a visibility change shows the content it affects before it happens; and one shared image can carry a different description, caption or a decorative marker in each place it is used, without changing the file.

**Architecture:** Deliverable 1 of `docs/reviews/2026-09-17-cms-next-iteration.md`. Three API changes: (1) `AssetsService.upload` compares the *requested* visibility with the existing asset's on both dedup paths and answers a structured 409 `visibility_mismatch` instead of a 200; (2) `isAssetReference` accepts `{ "$asset", "alt"?, "caption"?, "decorative"? }` and the save path validates the three extra keys; (3) delivery inlines the *effective* description (per-use override → asset default; `decorative` wins), plus `caption` and `decorative`, into `InlinedAsset`. Locale fallback needs no new code: the pointer object is merged by `deepMergeWithFallbacks` before assets are inlined, so a translation that omits `alt` inherits the default locale's. On the dashboard the upload queue gains an action-required row with "Use existing … file" / "Review file visibility" / Cancel, the details form confirms a visibility change with the affected content list, and the form's asset field gets "Use default description", a caption and a decorative choice.

**Tech Stack:** NestJS 12 (Express 5), Mongoose 9, zod 4, Jest 30 + supertest for the API; React 19, TanStack Query/Router, react-hook-form, Vitest + Testing Library + MSW for the dashboard.

**Spec:** `docs/reviews/2026-09-17-cms-next-iteration.md` §1 "Shared media and privacy" (lines 58–170). Existing designs this plan amends: `docs/superpowers/specs/2026-09-12-quillet-file-storage-design.md` (§5.2 dedup, §8.1 extraction) and `docs/superpowers/specs/2026-09-14-quillet-private-assets-design.md` (§7.4 "Dedup keeps its promise").

## Design decisions settled here

The review lists four decisions to settle before touching interfaces. These are the rulings; a task that finds the code contradicting one stops and reports rather than improvising.

1. **Mismatch fires only on an explicit request.** An upload that *sends* `visibility` and gets deduplicated against an asset of the *other* visibility is refused with 409 `visibility_mismatch`. An upload that omits the part expressed no preference and keeps today's 200 with the existing asset, whatever its visibility. Reason: CLI and script callers that never mention visibility must not start failing because someone made a file private; the review asks for compatibility to be preserved or the migration documented, and this preserves it.
2. **The 409 body:** `{ error: 'visibility_mismatch', message, requestedVisibility, asset }` where `asset` is the existing `AssetView` (its `id` and `visibility` are the "existing asset ID and both visibility values" the review names; the whole view is included so a client can offer "use the existing file" without a second request). `message` is `This file already exists as Public. You requested Private.` with the two words capitalised.
3. **Reference shape:** `{ "$asset": "<id>", "alt"?: string, "caption"?: string, "decorative"?: boolean }`. Any *other* key means the object is not an asset reference (the "nothing else" rule moves from "exactly one key" to "no key outside these four"). `alt` and `caption` must be strings of at most `MAX_ALT_LENGTH` (500) characters when present; `decorative` must be a boolean when present. Semantics:
   - `alt` absent → inherit the asset's default `alt`.
   - `alt: ""` → an explicit empty description for this use (checked with `!== undefined`, never truthiness).
   - `decorative: true` → the effective description is `""` whatever `alt` holds; `alt` is kept in the body so switching decorative off restores it.
   - `caption` absent → `null` in delivery. There is no asset-level caption to inherit.
   - Locale: the pointer object is ordinary body data, so `deepMergeWithFallbacks` runs first (a translation's `{ $asset, alt }` inherits the default locale's `caption`; a translation that omits the whole field inherits the whole object; a `translatable: false` field takes the default locale's whole object), and only then does the asset-level default apply to a still-absent `alt`.
4. **No global file replacement, no second logical asset.** Selecting Private for bytes that already exist as Public never creates a second row and never flips the existing one. The person chooses: use the existing file, or open it and change its visibility deliberately with the affected content in front of them.

## Global Constraints

- **Branch:** `feat/cms-next-iteration`, already created from `main` (`e421824`) with the review document cherry-picked. Never push; the user merges.
- **No new dependency.**
- **Environment:** `source ~/.nvm/nvm.sh && nvm use 26` in every shell. `node_modules` is installed. Mongo (27017), Redis (6381) and MinIO (9002) are running in Docker from the main checkout; **never** run `docker compose up/down` here.
- **API tests are safe from this worktree**: `npm test -w apps/api` (the harness namespaces Redis keys per run). Never run two Jest runs at once. A single file: `npm test -w apps/api -- test/assets-private.e2e-spec.ts`.
- **Dashboard tests live under `apps/dashboard/test/`** (`vitest.config.ts` includes only `test/**/*.test.{ts,tsx}`). Helpers: `../render`, `../msw/fixtures`, `../msw/state`, `../msw/server`. A single file: `npm test -w apps/dashboard -- test/media/upload-queue.test.tsx`.
- **Playwright (`npm run e2e -w apps/dashboard`) must NOT be run from this worktree.**
- **Suites before every commit that touches code:** the changed package's tests, then `npm run lint` (eslint + `prettier --check` over ts/tsx/md/json) and `npm run build` (the only thing that typechecks the dashboard) at the end of each task.
- `npm run openapi` regenerates `openapi.json` (byte-for-byte drift test at `apps/api/test/openapi.spec.ts`); `npm run api:types` regenerates `apps/dashboard/src/api/schema.d.ts`. Run both after any change to a route, an error schema, a view schema or `RESPONSE_VIEWS`, and commit both.
- **Prettier** `{ semi: false, singleQuote: true, printWidth: 100, trailingComma: 'all' }`. Comment voice matches the surrounding code: short docblocks that say *why*.
- **Commits:** conventional prefix, imperative subject, a body that says why, ending with `Co-Authored-By: <model> <noreply@anthropic.com>` where `<model>` is the model actually writing the commit (read your own session's attribution reminder).
- **Never weaken an existing assertion** to make something pass. If one breaks, extend its expectation or its setup without narrowing what it proves, and say so in your report.
- **Vocabulary on screen:** "file", "public", "private", "description" (for alt text), "caption", "decorative". Never "asset", "alt", "dedup", "mismatch" in user-facing copy.

---

## File Structure

```
apps/api/src/
  common/errors/visibility-mismatch.ts              NEW. VisibilityMismatchException (409)
  assets/assets.service.ts                          upload(): mismatch check on both dedup paths
  assets/assets.controller.ts                       upload route: errors += 'visibilityMismatch'
  assets/asset-references.ts                        isAssetReference(): the four-key shape; assetReferenceProblem()
  assets/views.ts, views.schema.ts                  InlinedAsset += caption, decorative; toInlinedAsset(asset, url, widths, use)
  documents/documents.service.ts                    assertAssets(): validate alt/caption/decorative
  documents/resolver.service.ts                     inlineAssets(): effective alt, caption, decorative
  schemas/types.generator.ts                        generated Asset type gains the three optional keys
  openapi/errors.ts                                 VisibilityMismatch schema + visibilityMismatch response
openapi.json, apps/dashboard/src/api/schema.d.ts    regenerated
apps/api/test/
  assets-private.e2e-spec.ts                        mismatch cases (both directions, omitted part, race)
  assets.e2e-spec.ts                                the 200-dedup test keeps its meaning (no part sent)
  asset-references.spec.ts                          shape cases
  assets-references.e2e-spec.ts                     save-path validation of the three keys
  assets-delivery.e2e-spec.ts                       effective alt / caption / decorative; locale fallback
  types-generator.spec.ts (or wherever Asset is asserted — grep)

apps/dashboard/src/
  api/errors.ts                                     ApiError.visibilityMismatch; toApiError reads it
  components/media/use-upload-queue.ts              UploadStatus += 'mismatch'; UploadRow.existing; useExisting()
  components/media/upload-panel.tsx                 mismatch row: sentence + three actions
  routes/_app/p.$project/media.tsx                  ?asset= opens the sheet; onReview/onUseExisting wiring
  components/media/asset-picker.tsx                 onUseExisting wiring; review = link to Media in a new tab
  components/media/asset-details-form.tsx           visibility change → VisibilityConfirm; "shared across the project" help
  components/media/visibility-confirm.tsx           NEW. ConfirmDialog listing affected content
  components/media/visibility-toggle.tsx            private help: links expire; anyone holding one can open it
  components/settings/new-key-form.tsx              assets:private help sentence
  components/schema-form/asset-field.tsx            keeps the four keys; description/caption/decorative controls
  components/schema-form/asset-use-fields.tsx       NEW. The controls under a chosen file
  lib/preview/render.tsx                            AssetMark: effective description + caption
apps/dashboard/test/
  api/errors.test.ts                                reads the 409 body
  media/upload-queue.test.tsx                       mismatch row, use-existing, cancel
  media/media-page.test.tsx                         ?asset= opens the sheet; Review opens it
  media/asset-picker.test.tsx                       mismatch in the picker
  media/asset-sheet.test.tsx                        confirmation before a visibility change
  schema-form/asset-field.test.tsx                  the controls
  preview/render.test.tsx (grep for AssetMark)      effective description, caption
  msw/handlers.ts                                   POST assets: 409 on an explicit mismatch
  msw/fixtures.ts                                   fx.assetView unchanged; InlinedAsset fixture if one exists

docs/
  feature-status.md                                 Assets row: Remaining / evidence
  superpowers/specs/2026-09-12-quillet-file-storage-design.md   §5.2, §8.1 amended (dated notes)
  superpowers/specs/2026-09-14-quillet-private-assets-design.md §7.4 superseded note
README.md                                           upload-again walkthrough, $asset shape, dashboard prose, private links
```

---

## Part A — API: a duplicate upload with the other visibility is a 409

### Task 1: `visibility_mismatch` on both dedup paths

**Files:**
- Create: `apps/api/src/common/errors/visibility-mismatch.ts`
- Modify: `apps/api/src/assets/assets.service.ts:218-221` (first dedup) and `:281-293` (the E11000 catch)
- Modify: `apps/api/src/assets/assets.controller.ts:96-130` (upload route `errors`, description, `extraResponses`)
- Modify: `apps/api/src/openapi/errors.ts` (`ERROR_SCHEMAS`, `ERROR_RESPONSES`)
- Test: `apps/api/test/assets-private.e2e-spec.ts`, `apps/api/test/assets.e2e-spec.ts`
- Regenerate: `openapi.json`, `apps/dashboard/src/api/schema.d.ts`

**Interfaces:**
- Produces: `VisibilityMismatchException(requested: AssetVisibility, asset: AssetView)` → HTTP 409 `{ error: 'visibility_mismatch', message, requestedVisibility, asset }`. Exported `VISIBILITY_MISMATCH_CODE = 'visibility_mismatch'` and `visibilityMismatchMessage(existing, requested)`. The dashboard (Task 2) reads `requestedVisibility` and `asset` off the body.

- [ ] **Step 1: Read the two tests that assert today's behaviour**

`apps/api/test/assets-private.e2e-spec.ts:65` ("keeps the existing asset, and its visibility, when the bytes are already here") and `apps/api/test/assets.e2e-spec.ts:180`. The first sends `visibility: 'private'` explicitly and expects 200 — that is the behaviour this task reverses. The second sends no visibility part and must keep passing untouched (decision 1).

- [ ] **Step 2: Write the failing tests**

In `apps/api/test/assets-private.e2e-spec.ts`, replace the test at line 65 with a `describe('the same bytes with the other visibility')` block. Reuse the file's existing `fixture()` and `api` helper (an `AssetsClient` from `assets(app, cookie, slug)`; `upload(name, { visibility })` takes a fixture filename).

```ts
describe('the same bytes with the other visibility', () => {
  it('refuses a private upload of bytes that already exist as public, naming both', async () => {
    const it = await fixture()
    const first = await it.api.upload('pixel.png', { visibility: 'public' }).expect(201)
    const res = await it.api.upload('pixel.png', { visibility: 'private' }).expect(409)
    expect(res.body).toEqual({
      error: 'visibility_mismatch',
      message: 'This file already exists as Public. You requested Private.',
      requestedVisibility: 'private',
      asset: first.body,
    })
    // Nothing moved: the existing file is still public, and still the only row.
    const again = await it.api.get(first.body.id).expect(200)
    expect(again.body.visibility).toBe('public')
    const list = await it.api.list().expect(200)
    expect(list.body.items).toHaveLength(1)
  })

  it('refuses a public upload of bytes that already exist as private', async () => {
    const it = await fixture()
    const first = await it.api.upload('pixel.png', { visibility: 'private' }).expect(201)
    const res = await it.api.upload('pixel.png', { visibility: 'public' }).expect(409)
    expect(res.body.error).toBe('visibility_mismatch')
    expect(res.body.message).toBe('This file already exists as Private. You requested Public.')
    expect(res.body.requestedVisibility).toBe('public')
    expect(res.body.asset.id).toBe(first.body.id)
    expect(res.body.asset.visibility).toBe('private')
  })

  it('keeps the existing asset when the upload asks for the visibility it already has', async () => {
    const it = await fixture()
    const first = await it.api.upload('pixel.png', { visibility: 'private' }).expect(201)
    const second = await it.api.upload('pixel.png', { visibility: 'private' }).expect(200)
    expect(second.body).toEqual(first.body)
  })

  it('keeps the existing asset when the upload says nothing about visibility', async () => {
    // A caller that never mentioned visibility expressed no preference: a
    // script that uploads the same file every deploy must not start failing
    // because somebody made it private in between.
    const it = await fixture()
    const first = await it.api.upload('pixel.png', { visibility: 'private' }).expect(201)
    const second = await it.api.upload('pixel.png').expect(200)
    expect(second.body).toEqual(first.body)
  })
})
```

Then the race. Read `apps/api/test/assets.e2e-spec.ts` around lines 40-110 and 575-600 to see how the suite already provokes the `(projectId, sha256)` duplicate-key path (grep `sha256` and `create` for a `jest.spyOn` on the model). If a test for "the other uploader won the race" exists, copy its mechanism. If none exists, provoke it by spying on the service's `findOne` so the *first* dedup lookup answers `null` and the insert collides:

```ts
it('refuses the mismatch when the other uploader won the race', async () => {
  const it = await fixture()
  const first = await it.api.upload('pixel.png', { visibility: 'public' }).expect(201)
  const service = app.get(AssetsService)
  const model = (service as unknown as { assets: Model<AssetDocument> }).assets
  // The dedup lookup misses once, so the insert runs and hits the unique index.
  const findOne = jest.spyOn(model, 'findOne')
  findOne.mockImplementationOnce(
    () => ({ exec: async () => null }) as unknown as ReturnType<typeof model.findOne>,
  )
  try {
    const res = await it.api.upload('pixel.png', { visibility: 'private' }).expect(409)
    expect(res.body.error).toBe('visibility_mismatch')
    expect(res.body.asset.id).toBe(first.body.id)
  } finally {
    findOne.mockRestore()
  }
  // The losing upload's bytes and quota reservation were reversed.
  const list = await it.api.list().expect(200)
  expect(list.body.items).toHaveLength(1)
  expect(list.body.usage.usedBytes).toBe(first.body.size)
})
```

(`AssetsService` is exported from `apps/api/src/assets/assets.service.ts`; import `AssetDocument` from `apps/api/src/assets/schemas/asset.schema.ts`. If `usage.usedBytes` is not the field name on the list view, read `assetPageSchema` in `views.schema.ts` and use the right one.)

- [ ] **Step 3: Run the new tests to see them fail**

Run: `npm test -w apps/api -- test/assets-private.e2e-spec.ts -t 'other visibility'`
Expected: the four mismatch cases fail with `expected 409, got 200`; the two "keeps the existing" cases pass.

- [ ] **Step 4: Add the exception**

`apps/api/src/common/errors/visibility-mismatch.ts`:

```ts
import { HttpException, HttpStatus } from '@nestjs/common'
import type { AssetView } from '../../assets/views'
import type { AssetVisibility } from '../../assets/visibility'

export const VISIBILITY_MISMATCH_CODE = 'visibility_mismatch'

const LABEL: Record<AssetVisibility, string> = { public: 'Public', private: 'Private' }

export function visibilityMismatchMessage(
  existing: AssetVisibility,
  requested: AssetVisibility,
): string {
  return `This file already exists as ${LABEL[existing]}. You requested ${LABEL[requested]}.`
}

export type VisibilityMismatchBody = {
  error: typeof VISIBILITY_MISMATCH_CODE
  message: string
  requestedVisibility: AssetVisibility
  asset: AssetView
}

/**
 * The same bytes are already in the project with the other visibility.
 *
 * A 409 rather than a 200 with the existing asset: an upload that asked for
 * Private and got a Public file back would have been told the truth in the
 * body and believed by nobody who did not read it. The existing view is on
 * the body so a client can offer "use the existing file" without a second
 * request; nothing about that asset has changed, and nothing about the
 * upload was stored.
 */
export class VisibilityMismatchException extends HttpException {
  constructor(requested: AssetVisibility, asset: AssetView) {
    const body: VisibilityMismatchBody = {
      error: VISIBILITY_MISMATCH_CODE,
      message: visibilityMismatchMessage(asset.visibility, requested),
      requestedVisibility: requested,
      asset,
    }
    super(body, HttpStatus.CONFLICT)
  }
}
```

Check `apps/api/src/common/errors/` for an `index.ts` barrel; if one exists, export from it as the others are.

- [ ] **Step 5: Check both dedup paths in `upload`**

In `apps/api/src/assets/assets.service.ts`, the `visibility` parameter is the raw part (`string | undefined`) and `chosen` is the defaulted value. Add a private helper and call it from both places:

```ts
  /**
   * The dedup's one exception: bytes already here with the *other* visibility,
   * when the upload said which it wanted. An upload that sent no part
   * expressed no preference and takes the existing file as it is.
   */
  private existingOrMismatch(
    ctx: AssetContext,
    existing: AssetDocument,
    requested: string | undefined,
  ): { view: AssetView; created: false } {
    const view = this.view(ctx, existing)
    if (requested !== undefined && requested !== existing.visibility) {
      throw new VisibilityMismatchException(requested as AssetVisibility, view)
    }
    return { view, created: false }
  }
```

Replace line 221 (`if (existing) return { view: this.view(ctx, existing), created: false }`) with `if (existing) return this.existingOrMismatch(ctx, existing, visibility)`, and line 291 (`if (winner) return { view: this.view(ctx, winner), created: false }`) with `if (winner) return this.existingOrMismatch(ctx, winner, visibility)`. The catch block has already reversed the quota reservation and deleted the bytes before it reaches the winner lookup, so a throw here leaves nothing behind. `requested` is already validated against `ASSET_VISIBILITIES` at lines 138-143, so the cast is honest.

- [ ] **Step 6: Run the tests again**

Run: `npm test -w apps/api -- test/assets-private.e2e-spec.ts test/assets.e2e-spec.ts`
Expected: all pass, including the race case and the untouched 200-dedup case at `assets.e2e-spec.ts:180`.

- [ ] **Step 7: Put the 409 in the contract**

In `apps/api/src/openapi/errors.ts`, next to `QuotaExceeded` in `ERROR_SCHEMAS`:

```ts
  VisibilityMismatch: z.strictObject({
    error: z.literal('visibility_mismatch'),
    message: z.string(),
    requestedVisibility: z.enum(ASSET_VISIBILITIES),
    asset: z.lazy(() => assetViewSchema),
  }),
```

Read the top of the file for how other schemas reference view schemas (e.g. `AssetInUse` uses an inline shape; `BaseMismatch` may reference one). If `errors.ts` cannot import `assetViewSchema` without a cycle, use `view('AssetView')` the way `RESPONSE_VIEWS` is referenced elsewhere in `apps/api/src/openapi/` — grep `viewRef\|view(` in that directory and follow the precedent. Then in `ERROR_RESPONSES`, next to `quotaExceeded`:

```ts
  visibilityMismatch: {
    status: 409,
    description:
      'The same bytes are already in the project with the other visibility. Nothing was stored and the existing file is unchanged; `asset` is that file.',
    schema: errorRef('VisibilityMismatch'),
  },
```

Match the exact key names the neighbouring entries use (`status`, `description`, `schema` — read them; do not guess).

In `apps/api/src/assets/assets.controller.ts` add `'visibilityMismatch'` to the upload route's `errors` list, and amend the description sentence at lines 103-105 to: *"The same bytes already in the project answer 200 with the existing asset — nothing about it changes, including its folder — unless the upload named the other `visibility`, which is a 409 `visibility_mismatch` carrying that asset."*

- [ ] **Step 8: Regenerate and verify the contract**

```bash
npm run openapi && npm run api:types
npm test -w apps/api -- test/openapi.spec.ts
git diff --stat openapi.json apps/dashboard/src/api/schema.d.ts
```
Expected: the drift test passes; both files show additions only (`VisibilityMismatch` component and the upload route's 409).

- [ ] **Step 9: Full API suite, lint, commit**

```bash
npm test -w apps/api && npm run lint
git add apps/api/src/common/errors/visibility-mismatch.ts apps/api/src/assets/assets.service.ts apps/api/src/assets/assets.controller.ts apps/api/src/openapi/errors.ts apps/api/test/assets-private.e2e-spec.ts openapi.json apps/dashboard/src/api/schema.d.ts
git commit -m "feat(assets): refuse a duplicate upload that asked for the other visibility

An upload that asked for Private and got the existing Public file back
with a 200 was told the truth in a field nobody reads. Now the dedup
answers 409 visibility_mismatch with the existing asset on the body,
on both the lookup and the lost-race path, so the caller chooses: use
the file as it is, or change its visibility deliberately. An upload
that sent no visibility part expressed no preference and keeps the
200, so scripts that never mentioned it do not start failing.

Co-Authored-By: <model> <noreply@anthropic.com>"
```

---

## Part B — Dashboard: the queue asks instead of guessing

### Task 2: An action-required row in the upload queue

**Files:**
- Modify: `apps/dashboard/src/api/errors.ts:11-74, 152-176` (`ApiError`, `toApiError`)
- Modify: `apps/dashboard/src/components/media/use-upload-queue.ts` (`UploadStatus`, `UploadRow`, `refusal`, new `useExisting`)
- Modify: `apps/dashboard/src/components/media/upload-panel.tsx` (the row)
- Modify: `apps/dashboard/test/msw/handlers.ts:1541-1548` (the dedup branch of `POST assets`)
- Test: `apps/dashboard/test/api/errors.test.ts`, `apps/dashboard/test/media/upload-queue.test.tsx`

**Interfaces:**
- Consumes: the 409 body from Task 1.
- Produces: `ApiError.visibilityMismatch: { asset: AssetView; requestedVisibility: AssetVisibility } | null`; `UploadStatus` gains `'mismatch'`; `UploadRow.existing?: AssetView`; `useUploadQueue()` returns `useExisting(id: string)`; `UploadPanel` props gain `onUseExisting(id)` and `onReview?(asset: AssetView)`. Task 3 wires `onReview`.

- [ ] **Step 1: Failing test for the error reader**

In `apps/dashboard/test/api/errors.test.ts`, find the `describe` that covers `toApiError` reading `usedBy` / `contains` and add beside it:

```ts
it('reads the existing file and the requested visibility off a visibility_mismatch', async () => {
  const asset = fx.assetView({ id: 'a1', visibility: 'public' })
  const error = await toApiError(
    new Response(
      JSON.stringify({
        error: 'visibility_mismatch',
        message: 'This file already exists as Public. You requested Private.',
        requestedVisibility: 'private',
        asset,
      }),
      { status: 409, headers: { 'content-type': 'application/json' } },
    ),
  )
  expect(error.code).toBe('visibility_mismatch')
  expect(error.visibilityMismatch).toEqual({ asset, requestedVisibility: 'private' })
})

it('has no visibility mismatch on any other envelope', async () => {
  const error = await toApiError(
    new Response(JSON.stringify({ error: 'in_use', message: 'x', usedBy: [] }), {
      status: 409,
      headers: { 'content-type': 'application/json' },
    }),
  )
  expect(error.visibilityMismatch).toBeNull()
})
```

Match how the file already constructs a `Response` and imports `fx`; copy its pattern.

- [ ] **Step 2: Extend `ApiError` and `toApiError`**

In `apps/dashboard/src/api/errors.ts`:

```ts
import type { components } from './schema'

export type AssetView = components['schemas']['AssetView']
export type AssetVisibility = AssetView['visibility']
export type VisibilityMismatch = { asset: AssetView; requestedVisibility: AssetVisibility }
```

Add a constructor parameter after `contains` — `readonly visibilityMismatch: VisibilityMismatch | null = null` — and in `toApiError`, where the envelope's `usedBy`/`contains` are read, read `requestedVisibility` and `asset` when `error === 'visibility_mismatch'` and both are present (asset is an object with a string `id`); otherwise `null`. Every other `new ApiError(...)` call in the codebase keeps working because the parameter has a default; grep `new ApiError(` to confirm none passes positional arguments past `contains`.

Run: `npm test -w apps/dashboard -- test/api/errors.test.ts` → pass.

- [ ] **Step 3: Failing queue tests**

Read `apps/dashboard/test/media/upload-queue.test.tsx` top to bottom first: how it renders the hook (`renderHookWithProviders`), how it overrides `POST /api/v1/projects/:project/assets` with `server.use`, how it asserts a row's `status`/`message`/`retryable`, and the existing "reports a file the project already holds as a duplicate" case at line 33. Add:

```ts
describe('the same bytes with the other visibility', () => {
  const existing = fx.assetView({ id: assetId(7), name: 'dot.png', visibility: 'public' })
  const mismatch = () =>
    server.use(
      http.post('/api/v1/projects/:project/assets', () =>
        HttpResponse.json(
          {
            error: 'visibility_mismatch',
            message: 'This file already exists as Public. You requested Private.',
            requestedVisibility: 'private',
            asset: existing,
          },
          { status: 409 },
        ),
      ),
    )

  it('stops the row and asks, rather than failing or retrying', async () => {
    mismatch()
    const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))
    act(() => result.current.add([{ file: png('dot.png'), visibility: 'private' }]))
    await waitFor(() => expect(result.current.rows[0].status).toBe('mismatch'))
    expect(result.current.rows[0].message).toBe(
      'This file already exists as Public. You requested Private.',
    )
    expect(result.current.rows[0].retryable).toBe(false)
    expect(result.current.rows[0].existing).toEqual(existing)
    expect(result.current.summary).toBe('0 of 1 uploaded, 1 needs a decision')
  })

  it('uses the existing file when told to, and tells the listener it existed', async () => {
    mismatch()
    const onUploaded = vi.fn()
    const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme', onUploaded }))
    act(() => result.current.add([{ file: png('dot.png'), visibility: 'private' }]))
    await waitFor(() => expect(result.current.rows[0].status).toBe('mismatch'))
    act(() => result.current.useExisting(result.current.rows[0].id))
    expect(result.current.rows[0].status).toBe('duplicate')
    expect(result.current.rows[0].progress).toBe(100)
    expect(onUploaded).toHaveBeenCalledWith(existing, true)
    expect(result.current.summary).toBe('1 of 1 uploaded')
  })

  it('can be dismissed like any other row', async () => {
    mismatch()
    const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))
    act(() => result.current.add([{ file: png('dot.png'), visibility: 'private' }]))
    await waitFor(() => expect(result.current.rows[0].status).toBe('mismatch'))
    act(() => result.current.dismiss(result.current.rows[0].id))
    expect(result.current.rows).toHaveLength(0)
  })
})
```

Use the file's own `File` builder for `png(...)` (it exists under some name — reuse it) and `assetId` from `../msw/fixtures`.

Also add a panel test in the same file or beside the existing `UploadPanel` render cases (grep `UploadPanel` in `test/media/`):

```ts
it('offers the existing file, a review, and a cancel on a row that needs a decision', async () => {
  const existing = fx.assetView({ id: assetId(7), name: 'dot.png', visibility: 'public' })
  const onUseExisting = vi.fn()
  const onReview = vi.fn()
  const onDismiss = vi.fn()
  renderWithProviders(
    <UploadPanel
      rows={[
        {
          id: 'r1', file: png('dot.png'), name: 'dot.png', status: 'mismatch', progress: 0,
          message: 'This file already exists as Public. You requested Private.',
          retryable: false, existing,
        },
      ]}
      summary="0 of 1 uploaded, 1 needs a decision"
      onDismiss={onDismiss}
      onRetry={vi.fn()}
      onUseExisting={onUseExisting}
      onReview={onReview}
    />,
  )
  expect(screen.getByRole('alert')).toHaveTextContent('This file already exists as Public.')
  await userEvent.click(screen.getByRole('button', { name: 'Use existing public file' }))
  expect(onUseExisting).toHaveBeenCalledWith('r1')
  await userEvent.click(screen.getByRole('button', { name: 'Review file visibility' }))
  expect(onReview).toHaveBeenCalledWith(existing)
  await userEvent.click(screen.getByRole('button', { name: 'Cancel dot.png' }))
  expect(onDismiss).toHaveBeenCalledWith('r1')
})

it('leaves the review out when nobody handles it', () => {
  // The picker inside an editor cannot open the media sheet; it passes no onReview.
  ...render the same row with no onReview...
  expect(screen.queryByRole('button', { name: 'Review file visibility' })).toBeNull()
})
```

- [ ] **Step 4: Run them to see them fail**

Run: `npm test -w apps/dashboard -- test/media/upload-queue.test.tsx`
Expected: `'mismatch'` is not a status; `useExisting` is not a function; the buttons are not found.

- [ ] **Step 5: The queue**

In `apps/dashboard/src/components/media/use-upload-queue.ts`:

```ts
export type UploadStatus = 'queued' | 'uploading' | 'done' | 'duplicate' | 'mismatch' | 'failed'
```

On `UploadRow` add:

```ts
  /**
   * The file the project already holds with the other visibility, when the
   * row is waiting for a decision (`status: 'mismatch'`). Kept on the row so
   * "use the existing file" needs no second request.
   */
  existing?: AssetView
```

(`AssetView` is exported from `@/api/hooks/assets`.) In `send`'s error branch, before `refusal(error)` decides a failed row:

```ts
if (isApiError(error) && error.visibilityMismatch !== null) {
  patch(row.id, {
    status: 'mismatch',
    message: error.message,
    retryable: false,
    existing: error.visibilityMismatch.asset,
  })
  release(row.id)
  pump()
  return
}
```

(Read `send` to place it where the existing `failed` patch happens, with the same `release`/`pump` discipline.) Add:

```ts
  /** The person chose the file the project already holds: the row is done, as a dedup is. */
  function useExisting(id: string) {
    const row = rowsRef.current.find((row) => row.id === id)
    if (!row || row.status !== 'mismatch' || !row.existing) return
    patch(id, { status: 'duplicate', progress: 100, message: null })
    onUploadedRef.current?.(row.existing, true)
  }
```

(`rowsRef` — use whatever ref `commit`/`patch` maintain; read lines 120-135.) Return it: `return { rows, add, dismiss, retry, useExisting, summary }`. In `summary`, count `mismatch` rows separately:

```ts
const waiting = rows.filter((row) => row.status === 'mismatch').length
...
`${finished} of ${rows.length} uploaded${failed === 0 ? '' : `, ${failed} failed`}${waiting === 0 ? '' : `, ${waiting} need${waiting === 1 ? 's' : ''} a decision`}`
```

- [ ] **Step 6: The panel**

In `apps/dashboard/src/components/media/upload-panel.tsx`, the `STATE` record is typed `Exclude<UploadStatus, 'failed'>`; make it `Exclude<UploadStatus, 'failed' | 'mismatch'>` and render a mismatch row like a failed one (the sentence in `role="alert"`) followed by its actions. Props:

```ts
interface UploadPanelProps {
  rows: UploadRow[]
  summary: string
  onDismiss: (id: string) => void
  onRetry: (id: string) => void
  onUseExisting: (id: string) => void
  /** Opens the existing file's details. Absent where there is nowhere to open them. */
  onReview?: (asset: AssetView) => void
}
```

For a `mismatch` row with `existing`:

```tsx
<Button size="sm" onClick={() => onUseExisting(row.id)}>
  {`Use existing ${row.existing.visibility} file`}
</Button>
{onReview ? (
  <Button size="sm" variant="outline" onClick={() => onReview(row.existing)}>
    Review file visibility
  </Button>
) : null}
<Button size="sm" variant="ghost" aria-label={`Cancel ${row.name}`} onClick={() => onDismiss(row.id)}>
  Cancel
</Button>
```

The existing `Dismiss ${row.name}` button is not rendered for a mismatch row (Cancel is its dismiss). Keep the `role="status"` summary as the one live region.

- [ ] **Step 7: The MSW double**

In `apps/dashboard/test/msw/handlers.ts` at the dedup branch (~1541-1548), mirror the API: read the `visibility` part the handler already validated; if it was sent and differs from `existing.visibility`, answer

```ts
return HttpResponse.json(
  {
    error: 'visibility_mismatch',
    message: `This file already exists as ${label(existing.visibility)}. You requested ${label(visibility)}.`,
    requestedVisibility: visibility,
    asset: viewOfAsset(existing),
  },
  { status: 409 },
)
```

with a local `label = (v) => (v === 'public' ? 'Public' : 'Private')`. Then check `apps/dashboard/test/media/upload-dialog.test.tsx` and `media-page.test.tsx` still pass: any test that uploads the seeded `dot.png` bytes with an explicit visibility other than the seed's is now a 409, and must either send the seed's visibility or assert the new row. Do not delete such a test; adjust its setup and say so.

- [ ] **Step 8: Wire the two mount points minimally**

`apps/dashboard/src/routes/_app/p.$project/media.tsx:286-291` and `apps/dashboard/src/components/media/asset-picker.tsx:362` render `<UploadPanel>`; both now need `onUseExisting={queue.useExisting}`. Leave `onReview` for Task 3.

- [ ] **Step 9: Run, lint, build, commit**

```bash
npm test -w apps/dashboard && npm run lint && npm run build
git add apps/dashboard/src/api/errors.ts apps/dashboard/src/components/media/use-upload-queue.ts apps/dashboard/src/components/media/upload-panel.tsx apps/dashboard/src/routes/_app/p.\$project/media.tsx apps/dashboard/src/components/media/asset-picker.tsx apps/dashboard/test/api/errors.test.ts apps/dashboard/test/media/upload-queue.test.tsx apps/dashboard/test/msw/handlers.ts
git commit -m "feat(dashboard): a duplicate with the other visibility waits for a decision

The queue turned every 4xx into a failed row. A visibility_mismatch is
not a failure: the bytes are fine, the project has them, and the only
question is whether this person wants that file as it is. The row now
stops with the sentence, offers the existing file or a cancel, and a
review where there is somewhere to open the file's details.

Co-Authored-By: <model> <noreply@anthropic.com>"
```

### Task 3: "Review file visibility" opens the file's details

**Files:**
- Modify: `apps/dashboard/src/routes/_app/p.$project/media.tsx` (search param `asset`, `onReview`)
- Modify: `apps/dashboard/src/components/media/asset-picker.tsx:362` (review = link to Media in a new tab)
- Modify: `apps/dashboard/src/components/media/upload-panel.tsx` (accept `reviewHref` for the link form)
- Test: `apps/dashboard/test/media/media-page.test.tsx`, `apps/dashboard/test/media/asset-picker.test.tsx`

**Interfaces:**
- Consumes: `UploadPanel.onReview` from Task 2.
- Produces: `/p/$project/media?asset=<id>` opens that file's sheet on load. `UploadPanel` gains `reviewHref?: (asset: AssetView) => string` as the alternative to `onReview` — when given, "Review file visibility" renders as an `<a target="_blank" rel="noopener">`.

- [ ] **Step 1: Failing media-page tests**

Read `apps/dashboard/test/media/media-page.test.tsx` for how it renders the route (`renderRoute('/p/acme/media')`) and asserts the sheet (`screen.findByRole('dialog', …)` — find the sheet's accessible name in `asset-sheet.tsx`). Add:

```ts
it('opens the file named in the address', async () => {
  await renderRoute(`/p/acme/media?asset=${assetId(1)}`)
  const sheet = await screen.findByRole('dialog', { name: /dot\.png/ })
  expect(sheet).toBeInTheDocument()
})

it('opens the existing file when a duplicate row asks to review its visibility', async () => {
  // Seed's dot.png is public; upload its bytes as private.
  const { router } = await renderRoute('/p/acme/media')
  ...open the upload dialog, add pngBytes as dot.png, choose Private, confirm...
  await userEvent.click(await screen.findByRole('button', { name: 'Review file visibility' }))
  await screen.findByRole('dialog', { name: /dot\.png/ })
  expect(router.state.location.search).toEqual(expect.objectContaining({ asset: assetId(1) }))
})
```

(Copy the upload steps from the existing media-page or upload-dialog tests — they already drive the dialog with `userEvent.upload`.)

- [ ] **Step 2: The `asset` search param**

In `media.tsx`, add `validateSearch` with the same tolerant `z.custom` pattern `content.tsx:47-57` uses for `prefix` (an invalid value reads as `undefined`, never throws):

```ts
const search = z.object({
  asset: z
    .custom<string | undefined>()
    .optional()
    .transform((id) => (typeof id === 'string' && id !== '' ? id : undefined)),
})
```

Read the current sheet state in the component (`AssetSheet` gets an `assetId`/`asset` and `onOpenChange` — lines ~351-358). Derive the open asset from the search param instead of, or in addition to, local state: opening the sheet writes `search: (was) => ({ ...was, asset: id })` with `replace: true`; closing writes `asset: undefined`. Keep whatever the page does today for a tile click, routed through the same setter. If the named asset does not exist, the sheet shows its existing not-found/error state; do not add a new one.

Wire `onReview={(asset) => openSheet(asset.id)}` on the media page's `UploadPanel`.

- [ ] **Step 3: The picker's review link**

The picker is a dialog inside an editor; opening a sheet on top of it would stack two dialogs and lose the person's place. Instead it links to Media in a new tab. In `upload-panel.tsx`:

```ts
  /** Where to review the file instead of a handler: rendered as a link that opens elsewhere. */
  reviewHref?: (asset: AssetView) => string
```

Render, when `reviewHref` is given and `onReview` is not:

```tsx
<a
  className={buttonVariants({ size: 'sm', variant: 'outline' })}
  href={reviewHref(row.existing)}
  target="_blank"
  rel="noopener"
>
  Review file visibility
</a>
```

(`buttonVariants` — grep `apps/dashboard/src/components/ui/button.tsx` for the exported variant helper; use its real name.) In `asset-picker.tsx` pass `reviewHref={(asset) => \`/p/${slug}/media?asset=${encodeURIComponent(asset.id)}\`}`. Read how the picker learns `slug` (it has it — it calls `useUploadQueue({ slug })`).

Picker test (`asset-picker.test.tsx`): after provoking the mismatch through the picker's upload dialog, assert `screen.getByRole('link', { name: 'Review file visibility' })` has `href` ending in `/media?asset=<id>` and `target="_blank"`, and that "Use existing public file" selects the file (the picker's `onUploaded` calls `setActive`, so the existing tile becomes the active one — find how the picker test asserts the active tile today).

- [ ] **Step 4: Run, lint, build, commit**

```bash
npm test -w apps/dashboard -- test/media && npm run lint && npm run build
git add -A apps/dashboard/src/routes/_app/p.\$project/media.tsx apps/dashboard/src/components/media/upload-panel.tsx apps/dashboard/src/components/media/asset-picker.tsx apps/dashboard/test/media
git commit -m "feat(dashboard): review a duplicate's visibility from the queue

The media page opens the file named in ?asset=, which is what the queue
row's Review does there. Inside the picker there is no room for a second
dialog, so Review is a link to the media page in a new tab; the draft
underneath stays where it is.

Co-Authored-By: <model> <noreply@anthropic.com>"
```

---

## Part C — Dashboard: a visibility change shows what it touches

### Task 4: Confirm a visibility change with the affected content in front of the person

**Files:**
- Create: `apps/dashboard/src/components/media/visibility-confirm.tsx`
- Modify: `apps/dashboard/src/components/media/asset-details-form.tsx:101-127, 170-179`
- Modify: `apps/dashboard/src/components/media/visibility-toggle.tsx:13-16`
- Modify: `apps/dashboard/src/components/settings/new-key-form.tsx` (the `assets:private` checkbox help)
- Test: `apps/dashboard/test/media/asset-sheet.test.tsx` (the `describe('visibility')` block at 389-420), `apps/dashboard/test/media/visibility-toggle.test.tsx`, the settings test that covers `new-key-form` (grep `assets:private` in `apps/dashboard/test/settings/`)

**Interfaces:**
- Consumes: `useAssetReferences(slug, id)` → `{ usedBy: { env, key, locale, path }[] }` (`apps/dashboard/src/api/hooks/assets.ts:123-131`); `group()` from `asset-used-by.tsx:20-32` (export it if it is not).
- Produces: `VisibilityConfirm({ slug, asset, to, open, onOpenChange, onConfirm })`.

- [ ] **Step 1: Failing tests**

In `asset-sheet.test.tsx`'s `describe('visibility')`, keep the four existing cases (the inline warning still appears as soon as the choice moves) and add:

```ts
it('asks before changing visibility, listing the content that uses the file', async () => {
  // dot.png (assetId(1)) is used by landing/hero in the seed — confirm by reading
  // state.ts; if not, put `{ hero: { $asset: assetId(1) } }` on landing/hero here.
  await openSheet(assetId(1))
  await userEvent.click(screen.getByRole('radio', { name: 'Private' }))
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  const dialog = await screen.findByRole('dialog', { name: 'Make this file private?' })
  expect(dialog).toHaveTextContent('Used by 1 document, in 1 environment')
  expect(within(dialog).getByRole('listitem')).toHaveTextContent('main · landing/hero · en-US')
  expect(dialog).toHaveTextContent('This applies everywhere the file is used, in every environment.')
  expect(dialog).toHaveTextContent('cached copies')
  // Nothing saved yet.
  expect(state.assets.find((a) => a.id === assetId(1))?.visibility).toBe('public')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Make private' }))
  await waitFor(() => expect(state.assets.find((a) => a.id === assetId(1))?.visibility).toBe('private'))
})

it('says what making a file public exposes', async () => {
  ...seed a private asset used nowhere, open it, choose Public, Save...
  const dialog = await screen.findByRole('dialog', { name: 'Make this file public?' })
  expect(dialog).toHaveTextContent('Not used by any document.')
  expect(dialog).toHaveTextContent('Anyone with the link will be able to open it')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Make public' }))
})

it('does not ask when only the name or description changes', async () => {
  await openSheet(assetId(1))
  await userEvent.type(screen.getByLabelText('Description'), ' more')
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(screen.queryByRole('dialog', { name: /Make this file/ })).toBeNull()
})

it('keeps the form as it was when the change is cancelled', async () => { ... Cancel → radio still Private, Save still enabled, state unchanged ... })
```

Use the file's existing sheet-opening helper and label names (read `asset-details-form.tsx` for the radio/labels — `VisibilityToggle` renders radios named `Public`/`Private`; check the test at line 394 for the exact query).

- [ ] **Step 2: The confirmation component**

`apps/dashboard/src/components/media/visibility-confirm.tsx`:

```tsx
import { useAssetReferences, type AssetView } from '@/api/hooks/assets'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { group } from './asset-used-by'

type Visibility = AssetView['visibility']

const MAX_PLACES = 20

const CONSEQUENCE: Record<Visibility, string> = {
  private:
    'Links already handed out stop working straight away, but cached copies — in a CDN, or in ' +
    'someone’s browser — may stay readable for up to a year.',
  public: 'Anyone with the link will be able to open it, and caches may keep a copy after it is made private again.',
}

/**
 * A visibility change touches every document that shows the file, in every
 * environment of the project — the list is the same one the delete guard
 * reads, shown before the change rather than after a refusal.
 */
export function VisibilityConfirm({ slug, asset, to, open, onOpenChange, onConfirm }: {
  slug: string
  asset: AssetView
  to: Visibility
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => Promise<void>
}) {
  const references = useAssetReferences(slug, asset.id, { enabled: open })
  const grouped = references.data ? group(references.data.usedBy) : null
  const environments = grouped ? new Set(grouped.referrers.map((r) => r.env)).size : 0
  const total = grouped ? grouped.referrers.length + grouped.more : 0
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Make this file ${to}?`}
      target={asset.name}
      confirmLabel={`Make ${to}`}
      destructive={to === 'private'}
      confirmDisabled={references.isPending}
      onConfirm={onConfirm}
      description={
        <>
          <span className="block">
            {references.isPending
              ? 'Checking where this file is used…'
              : references.isError
                ? 'Could not check where this file is used.'
                : total === 0
                  ? 'Not used by any document.'
                  : `Used by ${total} document${total === 1 ? '' : 's'}, in ${environments} environment${environments === 1 ? '' : 's'}:`}
          </span>
          {grouped && grouped.referrers.length > 0 ? (
            <span role="list" className="block">
              {grouped.referrers.slice(0, MAX_PLACES).map((r) => (
                <span role="listitem" key={`${r.env}|${r.key}|${r.locale}`} className="list-item font-mono text-xs">
                  {`${r.env} · ${r.key} · ${r.locale}`}
                </span>
              ))}
              {grouped.referrers.length + grouped.more > MAX_PLACES ? (
                <span className="block text-muted-foreground">{`and ${grouped.referrers.length + grouped.more - MAX_PLACES} more`}</span>
              ) : null}
            </span>
          ) : null}
          <span className="block">This applies everywhere the file is used, in every environment.</span>
          <span className="block">{CONSEQUENCE[to]}</span>
        </>
      }
    />
  )
}
```

`ConfirmDialog`'s description is rendered inside a `<p>` (see `apps/dashboard/src/components/confirm-dialog.tsx` and the comment in `publish-dialog.tsx:78-88`): only `span`s with `block`/`list-item`, never `ul`/`div`. Check `group()`'s return shape in `asset-used-by.tsx:20-32` (it may return an array, not `{ referrers, more }` — adapt; the `UsedByPanel` at `apps/dashboard/src/components/editor/used-by-panel.tsx:33-52` has the `{ referrers, more }` shape if that is the one).

- [ ] **Step 3: Gate the form's submit**

In `asset-details-form.tsx`, the `useApiForm` submit calls `update.mutateAsync`. Wrap it: if `values.visibility !== asset.visibility`, hold the values in state (`const [pending, setPending] = useState<FormValues | null>(null)`) and open `VisibilityConfirm` with `to={values.visibility}`; its `onConfirm` runs the original submit with the held values and clears `pending`. Cancelling clears `pending` and leaves the form dirty. Any other change submits directly. Read `useApiForm`'s contract (`apps/dashboard/src/lib/use-api-form.ts` or wherever it lives) so field errors from the mutation still land in the form after a confirmed submit.

Add the "shared" help under the form's heading (or as the description of the name/description fields — pick where `altHelp` already renders): `Name, description and visibility are shared by every use of this file, in every environment.`

- [ ] **Step 4: Copy about private links and the scope**

`visibility-toggle.tsx:13-16`:

```ts
const HELP: Record<AssetVisibility, string> = {
  public: 'Anyone with the link can open this file.',
  private:
    'Opened through links that expire after a few hours. Anyone holding a link can open the file until it expires.',
}
```

Update `visibility-toggle.test.tsx` if it asserts the old sentence (extend, do not weaken).

In `new-key-form.tsx`, find the `assets:private` checkbox (lines ~189-196 / 258-266) and give it a description: `Delivery signs links to private files for this key, valid for a few hours. Without it, private files come back with their details and no link.` Check the settings test that renders the form for an assertion on the checkbox's accessible description; add one.

- [ ] **Step 5: Run, lint, build, commit**

```bash
npm test -w apps/dashboard && npm run lint && npm run build
git add apps/dashboard/src/components/media/visibility-confirm.tsx apps/dashboard/src/components/media/asset-details-form.tsx apps/dashboard/src/components/media/visibility-toggle.tsx apps/dashboard/src/components/settings/new-key-form.tsx apps/dashboard/test/media apps/dashboard/test/settings
git commit -m "feat(dashboard): confirm a visibility change with the content it touches

A file's visibility is shared by every use in every environment, and
the form changed it on Save with only an inline warning. The save now
opens a confirmation that lists the documents using the file — the same
answer the delete guard reads — and says what each direction costs. The
private help says what a private link is: one that expires, usable by
whoever holds it until then.

Co-Authored-By: <model> <noreply@anthropic.com>"
```

---

## Part D — API: a use of a file can carry its own description

### Task 5: The four-key reference shape, validated on save

**Files:**
- Modify: `apps/api/src/assets/asset-references.ts:25-33, 35-68` (`isAssetReference`, `AssetReference`, new `USE_KEYS`, `assetUseOf`, `assetUseProblem`)
- Modify: `apps/api/src/documents/documents.service.ts:1635-1692` (`assertAssets`)
- Modify: `apps/api/src/assets/inputs.ts` (export the alt-length sentence if it is not)
- Test: `apps/api/test/asset-references.spec.ts`, `apps/api/test/assets-references.e2e-spec.ts`

**Interfaces:**
- Produces:
  ```ts
  export type AssetUse = { alt?: string; caption?: string; decorative?: boolean }
  export type AssetReference = { path: string; segments: readonly string[]; id: string; use: AssetUse }
  export function isAssetReference(value: unknown): value is { $asset: string } & Record<string, unknown>
  export function assetUseProblem(value: { $asset: string } & Record<string, unknown>): { key: 'alt' | 'caption' | 'decorative'; message: string } | null
  ```
  Task 6 reads `reference.use` when inlining.

- [ ] **Step 1: Failing unit tests**

Read `apps/api/test/asset-references.spec.ts` and add to its `isAssetReference` / `collectAssetReferences` cases:

```ts
describe('a use with its own description', () => {
  it('recognises alt, caption and decorative beside $asset', () => {
    expect(isAssetReference({ $asset: 'a', alt: 'A tree', caption: 'Spring', decorative: false })).toBe(true)
    expect(isAssetReference({ $asset: 'a', alt: '' })).toBe(true)
    expect(isAssetReference({ $asset: 'a', decorative: true })).toBe(true)
  })
  it('still refuses any other key', () => {
    expect(isAssetReference({ $asset: 'a', width: 3 })).toBe(false)
    expect(isAssetReference({ $asset: 'a', url: 'x' })).toBe(false)
  })
  it('collects the use with the reference', () => {
    const [found] = collectAssetReferences({ hero: { $asset: 'a', alt: 'A tree', decorative: false } })
    expect(found).toEqual({ path: 'hero', segments: ['hero'], id: 'a', use: { alt: 'A tree', decorative: false } })
  })
  it('records an absent key as absent, not undefined', () => {
    const [found] = collectAssetReferences({ hero: { $asset: 'a' } })
    expect(found.use).toEqual({})
    expect('alt' in found.use).toBe(false)
  })
  it('names the first key holding the wrong kind of value', () => {
    expect(assetUseProblem({ $asset: 'a', alt: 3 })).toEqual({ key: 'alt', message: 'Enter a description of up to 500 characters.' })
    expect(assetUseProblem({ $asset: 'a', alt: 'x'.repeat(501) })).toEqual({ key: 'alt', message: 'Enter a description of up to 500 characters.' })
    expect(assetUseProblem({ $asset: 'a', caption: null })).toEqual({ key: 'caption', message: 'Enter a caption of up to 500 characters.' })
    expect(assetUseProblem({ $asset: 'a', decorative: 'yes' })).toEqual({ key: 'decorative', message: 'Decorative is either true or false.' })
    expect(assetUseProblem({ $asset: 'a', alt: '', caption: 'c', decorative: true })).toBeNull()
  })
})
```

Read `apps/api/src/assets/inputs.ts` for the existing alt-length sentence (the `alt` refusal at `MAX_ALT_LENGTH`) and use its exact text in the `alt` expectation rather than the one above if it differs; export it if it is module-private.

- [ ] **Step 2: Implement the shape**

`apps/api/src/assets/asset-references.ts`:

```ts
/** The keys a use of a file may carry beside `$asset`. Anything else means it is not a pointer. */
const USE_KEYS = new Set(['alt', 'caption', 'decorative'])

export type AssetUse = { alt?: string; caption?: string; decorative?: boolean }

/**
 * `{ "$asset": "<id>" }`, optionally with `alt`, `caption` and `decorative` —
 * a description of *this* use, which the shared file's own `alt` is only the
 * default for. The "nothing else" rule (§6.2) still holds for every other
 * key: an object that also carries a `width` is content that happens to
 * mention a file, not a pointer.
 */
export function isAssetReference(value: unknown): value is { $asset: string } & Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (typeof record.$asset !== 'string') return false
  return Object.keys(record).every((key) => key === '$asset' || USE_KEYS.has(key))
}

export function assetUseOf(value: { $asset: string } & Record<string, unknown>): AssetUse {
  const use: AssetUse = {}
  // `!== undefined`, never truthiness: `alt: ""` is a decision.
  if (value.alt !== undefined) use.alt = value.alt as string
  if (value.caption !== undefined) use.caption = value.caption as string
  if (value.decorative !== undefined) use.decorative = value.decorative as boolean
  return use
}

export const BAD_CAPTION = `Enter a caption of up to ${MAX_ALT_LENGTH} characters.`
export const BAD_DECORATIVE = 'Decorative is either true or false.'

/** The first key of a use holding the wrong kind of value, for the save path to refuse at its path. */
export function assetUseProblem(
  value: { $asset: string } & Record<string, unknown>,
): { key: 'alt' | 'caption' | 'decorative'; message: string } | null {
  if (value.alt !== undefined && !(typeof value.alt === 'string' && value.alt.length <= MAX_ALT_LENGTH)) {
    return { key: 'alt', message: BAD_ALT }
  }
  if (value.caption !== undefined && !(typeof value.caption === 'string' && value.caption.length <= MAX_ALT_LENGTH)) {
    return { key: 'caption', message: BAD_CAPTION }
  }
  if (value.decorative !== undefined && typeof value.decorative !== 'boolean') {
    return { key: 'decorative', message: BAD_DECORATIVE }
  }
  return null
}
```

`AssetReference` gains `use: AssetUse`; `walk` records `use: assetUseOf(node)`. `MAX_ALT_LENGTH` and the alt sentence (`BAD_ALT` or whatever it is called) come from `./inputs` — check for an import cycle (`inputs.ts` must not import `asset-references.ts`); if there is one, move `MAX_ALT_LENGTH` and the sentence into a tiny `apps/api/src/assets/limits.ts` both import.

Run the unit file: `npm test -w apps/api -- test/asset-references.spec.ts` → pass.

- [ ] **Step 3: Failing e2e for the save path**

In `apps/api/test/assets-references.e2e-spec.ts` (fixture with `PAGE` schema marking `hero` as an image; `Fixture { media, prod, … }`), add:

```ts
it('saves a use with its own description and reports the file as used', async () => {
  const uploaded = await it.media.upload('pixel.png', { alt: 'Default' }).expect(201)
  await it.prod
    .put('pages/home', 'en-US', {
      type: 'json',
      content: { hero: { $asset: uploaded.body.id, alt: 'A tree in spring', caption: 'Spring', decorative: false } },
      schema: 'page',
    })
    .expect(200)
  const refs = await it.media.references(uploaded.body.id).expect(200)
  expect(refs.body.usedBy).toEqual([{ env: 'prod', key: 'pages/home', locale: 'en-US', path: 'hero' }])
})

it('refuses a description that is not text, at the use', async () => {
  const uploaded = await it.media.upload('pixel.png').expect(201)
  const res = await it.prod
    .put('pages/home', 'en-US', { type: 'json', content: { hero: { $asset: uploaded.body.id, alt: 3 } }, schema: 'page' })
    .expect(422)
  expect(res.body.fields).toEqual({ 'content.hero.alt': BAD_ALT })
})

it('accepts an explicit empty description and a decorative marker', async () => {
  const uploaded = await it.media.upload('pixel.png', { alt: 'Default' }).expect(201)
  await it.prod
    .put('pages/home', 'en-US', { type: 'json', content: { hero: { $asset: uploaded.body.id, alt: '', decorative: true } }, schema: 'page' })
    .expect(200)
  const saved = await it.prod.get('pages/home', 'en-US').expect(200)
  expect(saved.body.content.hero).toEqual({ $asset: uploaded.body.id, alt: '', decorative: true })
})

it('treats a pointer carrying any other key as ordinary content, as before', async () => {
  // Not a reference: the schema check answers, not the asset check.
  const uploaded = await it.media.upload('pixel.png').expect(201)
  const res = await it.prod
    .put('pages/home', 'en-US', { type: 'json', content: { hero: { $asset: uploaded.body.id, width: 3 } }, schema: 'page' })
    .expect(422)
  expect(Object.keys(res.body.fields)).toEqual(['content.hero'])
})
```

Use the file's actual fixture variable names and the `PAGE` schema's exact property set. **Check the schema validator first:** if `PAGE.properties.hero` is `{ type: 'object', 'x-quillet': { widget: 'image' } }` with no `properties`/`additionalProperties`, a `{ $asset, alt }` body passes JSON Schema and the last test's 422 must come from somewhere else (it may be a 200). Run the test and report what the validator does; if `{ $asset, width }` saves as ordinary content with a 200, change the last test to assert the 200 and that `references` does **not** list the file. Do not invent an `additionalProperties` rule.

- [ ] **Step 4: Validate the three keys in `assertAssets`**

In `documents.service.ts` `assertAssets`, the first loop already refuses `SCHEMA_HOLDS_NO_ASSET` / `NOT_AN_ASSET_ID` per reference at `referenceField(reference.path)`. `collectAssetReferences` gives each reference a `use`, but the *problem* needs the raw object: extend `AssetReference` with the raw node (`raw: { $asset: string } & Record<string, unknown>`) in `walk`, or re-read the node at `reference.segments` — pick the first (cheaper, one walk). Then:

```ts
for (const reference of references) {
  const at = referenceField(reference.path)
  if (binding.definesSchema !== null) refused[at] ??= SCHEMA_HOLDS_NO_ASSET
  else if (!isAssetId(reference.id)) refused[at] ??= NOT_AN_ASSET_ID
  else {
    const problem = assetUseProblem(reference.raw)
    if (problem) refused[`${at}.${problem.key}`] ??= problem.message
  }
}
```

`referenceField(path)` yields `content.<path>`; the key lands at `content.hero.alt`, which is where the form editor shows a field error.

- [ ] **Step 5: Run, lint, commit**

```bash
npm test -w apps/api -- test/asset-references.spec.ts test/assets-references.e2e-spec.ts test/assets.e2e-spec.ts test/references.e2e-spec.ts && npm run lint
git add apps/api/src/assets apps/api/src/documents/documents.service.ts apps/api/test/asset-references.spec.ts apps/api/test/assets-references.e2e-spec.ts
git commit -m "feat(assets): a use of a file may carry its own description

{ \$asset } was one key and nothing else, so two pages showing the same
photo shared one description. A pointer may now also hold alt, caption
and decorative for that use; any other key still means the object is
not a pointer. Absent inherits the file's default, an empty string is
a decision, and the save refuses the wrong kind of value at the key.

Co-Authored-By: <model> <noreply@anthropic.com>"
```

### Task 6: Delivery and the generated types say what a use resolves to

**Files:**
- Modify: `apps/api/src/assets/views.ts:43-46, 80-97` (`InlinedAsset`, `toInlinedAsset`)
- Modify: `apps/api/src/assets/views.schema.ts:77-96` (`inlinedAssetSchema`)
- Modify: `apps/api/src/documents/resolver.service.ts:232-277` (`inlineAssets`)
- Modify: `apps/api/src/schemas/types.generator.ts:57, 79` (the `Asset` union)
- Test: `apps/api/test/assets-delivery.e2e-spec.ts` (or `assets-private.e2e-spec.ts` "what delivery inlines" block — whichever holds the inlining cases), the generator's spec (grep `ResolvedAsset` in `apps/api/test`)
- Regenerate: `openapi.json`, `apps/dashboard/src/api/schema.d.ts`

**Interfaces:**
- Consumes: `AssetReference.use` from Task 5.
- Produces: `InlinedAsset` gains `caption: string | null` and `decorative: boolean`; its `alt` is the *effective* description. `toInlinedAsset(asset, url, widths, use: AssetUse = {})`. `effectiveAlt(use, asset)` exported from `views.ts`.

- [ ] **Step 1: Failing delivery tests**

Find the block that asserts what delivery inlines for `{ $asset }` (grep `_meta.assets` in `apps/api/test/*.e2e-spec.ts`). It has a fixture with a published document pointing at an uploaded file and a delivery client (`delivery(app, slug, env, auth)`). Add, following its setup verbatim:

```ts
describe('what a use says about the file', () => {
  it('serves the use’s own description over the file’s default, and the caption', async () => {
    ...upload pixel.png with alt 'Default'; put+publish pages/home with hero { $asset, alt: 'A tree', caption: 'Spring' }...
    const res = await it.reader.content('pages/home').expect(200)
    expect(res.body.content.hero).toMatchObject({ id, alt: 'A tree', caption: 'Spring', decorative: false })
  })
  it('inherits the file’s default when the use says nothing', async () => {
    ... hero { $asset } → alt: 'Default', caption: null, decorative: false
  })
  it('keeps an explicit empty description empty', async () => {
    ... hero { $asset, alt: '' } → alt: ''
  })
  it('serves no description for a decorative use, whatever else it holds', async () => {
    ... hero { $asset, alt: 'A tree', decorative: true } → alt: '', decorative: true
  })
  it('lets a translation inherit the default locale’s caption and override its description', async () => {
    // Project with en-US + de-DE (createProject with locales). en-US: { $asset, alt: 'A tree', caption: 'Spring' };
    // de-DE: { $asset, alt: 'Ein Baum' } (no caption). Publish both. Read de-DE.
    expect(res.body.content.hero).toMatchObject({ alt: 'Ein Baum', caption: 'Spring' })
    expect(res.body._meta.fallbacks).toEqual(['hero.caption'])
  })
  it('moves the ETag when a use’s description changes', async () => {
    ... read, save+publish a new alt, read again → different ETag
  })
})
```

The fallback path in the fifth test: confirm with `apps/api/src/documents/merge.ts:70-153` — the pointer objects are both plain objects, so keys merge and `hero.caption` is reported as a fallback. If the merge reports it differently (e.g. the whole `hero`), adapt the expectation to what the merge actually reports and say so; do not change the merge.

- [ ] **Step 2: Implement**

`views.ts`:

```ts
export type InlinedAsset = {
  ...existing fields...
  /** The description for *this* use: the pointer's own, else the file's default, `''` when decorative. */
  alt: string
  caption: string | null
  decorative: boolean
}

export function effectiveAlt(use: AssetUse, asset: { alt: string | null }): string {
  if (use.decorative === true) return ''
  if (use.alt !== undefined) return use.alt
  return asset.alt ?? ''
}

export function toInlinedAsset(asset: AssetRow, url: string | null, widths: readonly number[], use: AssetUse = {}): InlinedAsset {
  return {
    ...as today...,
    alt: effectiveAlt(use, asset),
    caption: use.caption ?? null,
    decorative: use.decorative === true,
  }
}
```

Check what `alt` is today on `InlinedAsset` (`string | null`?). If it is nullable and a client could rely on `null`, keep `string | null` and return `null` only when there is no default and no override — but decorative must be `''`. Write down which you chose in the commit body.

`views.schema.ts` `inlinedAssetSchema` gains `caption: z.string().nullable()` and `decorative: z.boolean()`.

`resolver.service.ts` `inlineAssets`: the loop over references calls `toInlinedAsset(row, this.urlFor(ctx, row), widths)` — pass `reference.use` as the fourth argument. `_meta.assets` entries stay `{ path, id }`. `contentHash` is already recomputed over the substituted body, so the ETag moves.

`types.generator.ts`: the generated `Asset` union becomes

```ts
export type Asset =
  | { $asset: string; alt?: string; caption?: string; decorative?: boolean }
  | ResolvedAsset
```

and `ResolvedAsset` gains `caption: string | null; decorative: boolean`. Update the generator's spec expectation (grep the literal in `apps/api/test`).

- [ ] **Step 3: Run, regenerate, commit**

```bash
npm test -w apps/api && npm run openapi && npm run api:types && npm test -w apps/api -- test/openapi.spec.ts && npm run lint
git add apps/api/src apps/api/test openapi.json apps/dashboard/src/api/schema.d.ts
git commit -m "feat(delivery): inline the description a use chose, with its caption

Delivery answered every use of a file with the file's own alt. It now
answers with the use's: the pointer's alt when it has one, the file's
default when it does not, and an empty string for a decorative use —
plus caption and decorative on the inlined payload. Locale fallback
needs nothing new: the pointer is merged as body data before assets are
inlined, so a translation inherits the caption it left out.

Co-Authored-By: <model> <noreply@anthropic.com>"
```

---

## Part E — Dashboard: the description belongs to the use

### Task 7: The form field keeps the use and edits it

**Files:**
- Create: `apps/dashboard/src/components/schema-form/asset-use-fields.tsx`
- Modify: `apps/dashboard/src/components/schema-form/asset-field.tsx:30-39, 41-162`
- Test: `apps/dashboard/test/schema-form/asset-field.test.tsx` (create if the asset field has no test file — grep `AssetField` under `apps/dashboard/test/schema-form/`)

**Interfaces:**
- Consumes: the four-key shape (Task 5); `useAsset(slug, id)` for the default description.
- Produces: `AssetField` writes `{ $asset, alt?, caption?, decorative? }` and preserves the three keys across "Change".

- [ ] **Step 1: Failing tests**

Read how `apps/dashboard/test/schema-form/` renders a single field (a `SchemaForm` with a one-property schema, or `AssetField` directly with `spec`/`value`/`onChange`). Then:

```ts
describe('a use of a file', () => {
  const chosen = { $asset: assetId(1) }

  it('inherits the file’s description by default and shows what that is', async () => {
    render(<AssetField slug="acme" spec={IMAGE} value={chosen} onChange={onChange} />)
    expect(await screen.findByRole('checkbox', { name: 'Use default description' })).toBeChecked()
    expect(screen.getByText('Default: A dot')).toBeInTheDocument()   // seed dot.png alt — set it in the test if the seed's alt is null
    expect(screen.queryByLabelText('Description for this use')).toBeNull()
  })

  it('reveals a description for this use when the default is turned off', async () => {
    ...uncheck → input appears, type 'A tree' → onChange({ $asset, alt: 'A tree' })
  })

  it('keeps an emptied description as an explicit empty, not as inherit', async () => {
    ...value { $asset, alt: 'A tree' } → uncheck is already unchecked; clear the input → onChange({ $asset, alt: '' })
  })

  it('turning the default back on drops the override', async () => {
    ...value { $asset, alt: 'A tree' } → check → onChange({ $asset })
  })

  it('a caption is its own optional field', async () => {
    ...type in 'Caption' → onChange({ $asset, caption: 'Spring' }); clearing it → onChange({ $asset })
  })

  it('a decorative image suppresses the description and says so', async () => {
    ...check 'Decorative image' → onChange({ $asset, decorative: true }); the description controls are hidden;
    expect(screen.getByText('No description is announced for this use. Other uses of this file keep theirs.'))
  })

  it('keeps the use when the file is changed', async () => {
    ...value { $asset: a, alt: 'A tree', caption: 'Spring' }; Change → pick asset b → onChange({ $asset: b, alt: 'A tree', caption: 'Spring' })
  })

  it('clears everything with Clear', ...)   // existing behaviour: onChange(undefined)
})
```

- [ ] **Step 2: The controls**

`asset-use-fields.tsx`:

```tsx
export type AssetUseValue = { alt?: string; caption?: string; decorative?: boolean }

export function AssetUseFields({ id, use, defaultAlt, onChange }: {
  id: string
  use: AssetUseValue
  /** The file's own description, or null when it has none. */
  defaultAlt: string | null
  onChange: (next: AssetUseValue) => void
}) {
  const decorative = use.decorative === true
  const inherits = use.alt === undefined
  return (
    <div className="flex flex-col gap-2">
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={decorative} onCheckedChange={(on) => onChange(on ? { ...use, decorative: true } : omit(use, 'decorative'))} />
        Decorative image
      </label>
      {decorative ? (
        <p className="text-xs text-muted-foreground">No description is announced for this use. Other uses of this file keep theirs.</p>
      ) : (
        <>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={inherits} onCheckedChange={(on) => onChange(on ? omit(use, 'alt') : { ...use, alt: '' })} />
            Use default description
          </label>
          {inherits ? (
            <p className="text-xs text-muted-foreground">{defaultAlt ? `Default: ${defaultAlt}` : 'This file has no default description.'}</p>
          ) : (
            <Field label="Description for this use" id={`${id}-alt`}>
              <Input id={`${id}-alt`} value={use.alt ?? ''} maxLength={500} onChange={(e) => onChange({ ...use, alt: e.target.value })} />
            </Field>
          )}
        </>
      )}
      <Field label="Caption" id={`${id}-caption`}>
        <Input id={`${id}-caption`} value={use.caption ?? ''} maxLength={500}
          onChange={(e) => onChange(e.target.value === '' ? omit(use, 'caption') : { ...use, caption: e.target.value })} />
      </Field>
    </div>
  )
}
```

Use the project's real `Checkbox`/`Input`/label components (`apps/dashboard/src/components/ui/`) and the way other schema-form fields label inputs (read `apps/dashboard/src/components/schema-form/` for a `Field`/`FieldLabel` wrapper and error rendering). `omit` — a three-line local helper, or whatever the codebase already has.

Note the asymmetry between the two clears: an emptied *description* stays as `alt: ''` (a decision), an emptied *caption* is removed (there is nothing to inherit, so absent and empty mean the same and absent keeps the JSON clean).

- [ ] **Step 3: The field keeps the use**

In `asset-field.tsx`: read `held` as today; `const use = pick(held, ['alt', 'caption', 'decorative'])`. On choose: `onChange({ [ASSET]: chosen.id, ...use })`. Render `<AssetUseFields>` under the thumbnail row when an id is held and the asset loaded (`defaultAlt={asset.data?.alt ?? null}`), with `onChange={(next) => onChange({ [ASSET]: id, ...next })}`. Rewrite the doc comment at 30-39: the object keeps the three use keys and nothing else, for the reason `isAssetReference` gives. Field errors: the API refuses at `content.<path>.alt` etc. — check how `error` reaches `AssetField` (a string for the whole field?) and whether `SchemaForm` routes `content.hero.alt` to the `hero` field; if it does not, make the field show any error whose path starts with its own (read `apps/dashboard/src/lib/schema-form/` error routing and follow the simplest existing precedent; if none, show it on the field and say so).

- [ ] **Step 4: Run, lint, build, commit**

```bash
npm test -w apps/dashboard -- test/schema-form && npm run lint && npm run build
git add apps/dashboard/src/components/schema-form apps/dashboard/test/schema-form
git commit -m "feat(dashboard): describe a file for this use, or mark it decorative

The form field wrote { \$asset } and nothing else, so every page showing
a photo read the file's one description. Under the chosen file it now
offers the file's default, a description for this use, a caption, and
a decorative choice that says it changes nothing for other uses. An
emptied description stays an explicit empty; an emptied caption is
removed, since there is nothing for it to inherit.

Co-Authored-By: <model> <noreply@anthropic.com>"
```

### Task 8: The built-in preview reads the use the way delivery does

**Files:**
- Modify: `apps/dashboard/src/lib/preview/render.tsx:88-110, 298-303` (`AssetMark`, `case 'asset'`)
- Test: the preview test that covers `AssetMark` (grep `AssetMark\|\$asset` under `apps/dashboard/test/preview/` and `test/lib/preview/`)

**Interfaces:**
- Consumes: the four-key shape.

- [ ] **Step 1: Failing tests**

```ts
it('uses the description this use chose over the file’s default', ...)   // value { $asset, alt: 'A tree' } → img alt 'A tree'
it('inherits the file’s default when the use says nothing', ...)          // → img alt = asset.alt; when null, today's fallback (field label)
it('keeps an explicit empty description empty', ...)                      // { $asset, alt: '' } → alt=''
it('renders a decorative image with an empty alt and no label fallback', ...)  // { $asset, decorative: true } → alt=''
it('shows the caption under the image', ...)                              // { $asset, caption: 'Spring' } → figcaption 'Spring'
```

- [ ] **Step 2: Implement**

`case 'asset'` passes `use` (the three keys off `value`) to `AssetMark`. In `AssetMark`, replace `const alt = asset.data.alt || field.label` with:

```ts
const alt =
  use.decorative === true ? '' : use.alt !== undefined ? use.alt : (asset.data.alt ?? field.label)
```

(keeping today's label fallback only for the *inherit* case with no default — the `||` became `??` so an empty explicit override stays empty). Wrap the image in a `<figure>` with `<figcaption>` when `use.caption` is a non-empty string.

- [ ] **Step 3: Run, lint, build, commit**

```bash
npm test -w apps/dashboard && npm run lint && npm run build
git add apps/dashboard/src/lib/preview apps/dashboard/test
git commit -m "feat(dashboard): the preview reads a use's description as delivery does

Co-Authored-By: <model> <noreply@anthropic.com>"
```

---

## Part F — Documentation

### Task 9: Say what changed, where the old statements are

**Files:**
- Modify: `README.md` (lines ~561-596 dashboard media prose; 1088-1098 intro; 1145-1157 "Upload it again"; 1296-1340 pointers and inlined payload; 1355-1406 "Make a file private"; 1025 generated types; add a bullet to a new `### What changed for clients in the shared-media work` after line 1953)
- Modify: `docs/superpowers/specs/2026-09-12-quillet-file-storage-design.md` §5.2 (step 5 and step 7) and §8.1
- Modify: `docs/superpowers/specs/2026-09-14-quillet-private-assets-design.md` §7.4
- Modify: `docs/feature-status.md` (the Assets row)

- [ ] **Step 1: README**

- "Upload it again" (1145-1157): after the 200 sentence, add a paragraph: *"Unless the upload named the other `visibility`: then it is a **409** `visibility_mismatch`, with `requestedVisibility` and the existing `asset` on the body and nothing stored. Leave the part off to take the file as it is."* Add a curl showing the 409 body.
- Pointers (1296-1340): show `{ "$asset": "<id>", "alt": "A tree in spring", "caption": "Spring", "decorative": false }`, state the three rules from decision 3 in one short list, and update the inlined payload sample with `caption` and `decorative`.
- Generated types (1025): the new `Asset` union.
- "Make a file private" (1355-1406): one sentence on what a private link is (expires after six to twelve hours; anyone holding it can open the file until then), and one on `assets:private` (without it delivery returns the file's details with `url: null`).
- Dashboard prose (561-596): the queue row that waits for a decision and its three actions; the confirmation on a visibility change; "Use default description", caption and decorative under a chosen file.
- New client-facing bullet list under `### What changed for clients in the shared-media work`: the 409, the pointer keys, the two new `InlinedAsset` fields.

- [ ] **Step 2: Specs**

File-storage §5.2 step 5 and step 7: add a dated note (`*Amended 2026-09-18:*`) describing the mismatch rule and pointing at the review. §8.1: the four-key shape replaces "exactly one key". Private-assets §7.4: a dated note that the 200-with-the-truth argument was superseded because nobody reads the field, and the 409 is the replacement; the "never flip the existing asset" half of the argument stands.

- [ ] **Step 3: Feature status**

Assets row: Evidence gains `assets-private.e2e-spec.ts` (mismatch), `assets-references.e2e-spec.ts` (uses), `apps/dashboard/test/media/upload-queue.test.tsx`, `asset-sheet.test.tsx`, `schema-form/asset-field.test.tsx`; Specification gains a link to the review §1; Remaining: "Cross-project sharing, byte replacement, media history, image editing, per-link revocation, configurable privacy default (deferred by the review)".

- [ ] **Step 4: Lint and commit**

```bash
npx prettier --write README.md docs && npm run lint
git add README.md docs
git commit -m "docs(assets): the visibility mismatch, per-use descriptions, and what a private link is

Co-Authored-By: <model> <noreply@anthropic.com>"
```

---

## Verification focus (from the review, mapped to tasks)

| Review item | Where proven |
| --- | --- |
| Duplicate uploads in both privacy directions and under concurrency | Task 1 tests |
| Explicit empty / decorative values | Task 5 (save), Task 6 (delivery), Task 7 (form), Task 8 (preview) |
| Locale fallback | Task 6 fifth test |
| Older references render unchanged | Task 6 "inherits the default" + every pre-existing `{ $asset }` test still passing |
| Usage extraction and delete protection recognise the extended shape | Task 5 first e2e (`references` lists the use) + `assets-references.e2e-spec.ts` delete-guard tests unchanged |
| Role restrictions | unchanged: upload/patch need `editor`; Task 4's confirm is UI only, the PATCH still enforces |
| All affected environments | Task 4 lists `env · key · locale` from the project-wide `references` route |
