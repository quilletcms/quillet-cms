# Quillet Private Assets — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every asset a `visibility`, serve a `private` one only against a stateless HMAC token the API mints, let a delivery key opt in to receiving those tokens through a new `assets:private` scope, carry the privacy level on the delivered payload, and put all of it on the Media page.

**Architecture:** One new field on `assets` (`visibility`, defaulting to `public`, so no migration and no existing row or caller changes) and one new service (`AssetSigner`) that mints and verifies `?exp=&sig=` from a key derived from `SESSION_SECRET`. The expiry is rounded into a six-hour window so every mint inside one window is byte-identical — that is what keeps delivery's payload hash, its `ETag` and its Redis entry stable. `AssetDeliveryController` verifies before it sets a single serving header and answers a bad token with the same 404 it answers an unknown id. `ResolverService` signs when the caller's key holds `assets:private` and writes `url: null` when it does not, which forces a caller segment onto the content cache key. The dashboard gains a toggle, a badge, a filter and one warning.

**Tech Stack:** NestJS 12 (Express 5), Mongoose 9, zod 4, `node:crypto` (`hkdfSync`, `createHmac`, `timingSafeEqual` — no new dependency), Jest 30 + supertest for the API, React 19 + TanStack Query/Router + Vitest + Testing Library + MSW for the dashboard.

**Spec:** `docs/superpowers/specs/2026-09-14-quillet-private-assets-design.md` (binding). It extends `2026-09-12-quillet-file-storage-design.md` (slice 3) and supersedes that document's §10; where this plan is silent, the slice 3 spec applies.

## Global Constraints

- **Branch:** `feat/private-assets`, already created from `IegorKozakov/main` and already carrying the two spec commits. Never push; the user merges.
- **No new dependency.** Everything the signer needs is in `node:crypto`. Do not add `jsonwebtoken`, `jose`, `@aws-sdk/s3-request-presigner` or anything else.
- **Suites:** `npm test -w apps/api` (Jest) and `npm test -w apps/dashboard` (Vitest) both stay green; `npm run lint` at the repo root. **Never two Jest runs at once** — each worker owns a Redis database and a parallel run flushes another's.
- **`npm run openapi` regenerates `openapi.json`, committed with every contract change** — the drift test is byte-for-byte. `npm run api:types` regenerates `apps/dashboard/src/api/schema.d.ts` before any dashboard task consumes a new field.
- **`docker compose up -d` first** (Mongo replica set on 27017, Redis on 6381, MinIO on 9002/9003).
- **Values pinned by the spec, verbatim:** window `6 * 60 * 60` seconds; HKDF info string `quillet.asset-signature.v1`; HKDF hash `sha256`, no salt, 32-byte output; signed material `` `${projectId}.${assetId}.${exp}` ``; signature encoding `base64url`; query parameters `exp` and `sig`; private cache header `private, max-age=<seconds to exp>`; scope name `assets:private`; `ASSET_SIGNING_SECRET` minimum 32 characters, optional.
- **A refused token is a 404**, never a 403 and never a distinct envelope — `NotFoundException(NOT_FOUND)` with `Cache-Control: no-store`, exactly as an unknown asset id is answered. Nothing is logged at `error` level for one.
- **Both halves of verification are computed before either is judged.** No early return on expiry ahead of the signature comparison.
- **Prettier** `{ semi: false, singleQuote: true, printWidth: 100, trailingComma: 'all' }`. Comment voice matches the surrounding code: short docblocks that say *why*, not *what*.
- **Commits:** conventional prefix, imperative subject, a body that says why. End every commit message with the two trailers this repo's history carries:
  ```
  Co-Authored-By: <model> <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
  ```
  `<model>` is **the model actually writing that commit**, taken from your own session's attribution reminder — not a name copied out of this plan. The trailer is a record of who did the work, so a task implemented by one model must not sign as another. The `Claude-Session` line is the same for every commit on this branch and is copied verbatim.
- **Spec paragraphs are amended in the same commit as the code they describe.** Task 4 amends §4.5; Task 10 amends the slice 3 spec's §10.

---

## File Structure

```
apps/api/src/assets/
  visibility.ts                 NEW. ASSET_VISIBILITIES, AssetVisibility. Its own module so the Mongoose
                                schema can import the value without a cycle through views.ts.
  asset-signer.ts               NEW. AssetSigner: expiryAt(), sign(), verify(). SIGNATURE_WINDOW_SECONDS.
  schemas/asset.schema.ts       + visibility prop, + { projectId, visibility, createdAt, _id } index
  views.ts                      AssetRow/AssetView/InlinedAsset gain visibility; InlinedAsset.url widens
                                to string | null; toInlinedAsset takes a nullable url
  views.schema.ts               assetViewSchema + visibility; inlinedAssetSchema + visibility, url nullable
  inputs.ts                     listAssetsQuerySchema + visibility; patchAssetSchema + visibility
  upload-reader.ts              reads the `visibility` text part alongside `alt`
  assets.service.ts             upload() and patch() honour visibility; view() signs a private URL;
                                list() filters by it
  assets.controller.ts          UPLOAD_BODY documents the visibility part
  asset-urls.ts                 + signedUrlOf(projectSlug, projectId, id), taking AssetSigner
  assets.module.ts              + AssetSigner provider and export
apps/api/src/delivery/
  asset-headers.ts              + privateCacheControl(exp, now)
  asset-delivery.controller.ts  verifies a private asset before any serving header; private cache header
  guards/delivery-key.guard.ts  DeliveryContext gains scopes: Scope[]
  delivery.controller.ts        builds ResolveContext.signPrivateAssets from the key's scopes
  delivery-query.service.ts     passes signPrivateAssets through (listings inline nothing, but the type
                                is shared so it must be supplied)
  delivery-cache.service.ts     contentKey gains a trailing :{0|1}; invalidateReferrers names both
apps/api/src/documents/
  resolver.service.ts           ResolveContext gains signPrivateAssets; inlineAssets chooses the url
apps/api/src/keys/
  scopes.ts                     SCOPES + 'assets:private'; SCOPE_MIN_ROLE + entry; DELIVERY_SCOPES + entry
  keys.service.ts               the delivery-scope refusal reads as a plural sentence
apps/api/src/config/
  config.schema.ts              ASSET_SIGNING_SECRET; AssetConfig.signingSecret
apps/api/test/
  asset-signer.spec.ts          NEW. unit
  asset-views.spec.ts           NEW. unit for toInlinedAsset/toAssetView
  assets-private.e2e-spec.ts    NEW. the whole private path end to end
apps/dashboard/src/
  api/hooks/assets.ts           UploadArgs.visibility, appended as a multipart part
  components/media/use-upload-queue.ts     Options.visibility, kept current in a ref
  components/media/upload-panel.tsx        (no change — the choice lives on the page)
  components/media/visibility-toggle.tsx   NEW. AssetVisibility + the shared control
  components/media/asset-details-form.tsx  the visibility field and the flip warning
  components/media/asset-meta.ts           assetMeta names a private file; isPrivate()
  components/media/asset-tile.tsx          the Private badge
  components/media/asset-table.tsx         the Private badge
  components/media/asset-picker.tsx        empty-state copy
  routes/_app/p.$project/media.tsx         the upload choice, the Show filter, the copy
apps/dashboard/test/
  msw/fixtures.ts               assetView gains a default visibility (required after Task 10)
  msw/handlers.ts               the upload part, the patch field and the list parameter
  media/visibility-toggle.test.tsx  NEW
  media/upload-queue.test.tsx   the part is sent, and omitted when unset
  media/asset-sheet.test.tsx    the field, the warning, and the save
  media/media-page.test.tsx     the upload choice, the badge, the filter, the new copy
                                Vitest only collects `test/**/*.test.{ts,tsx}`
                                (`vitest.config.ts`): a test beside its component never runs.
.env.example                    ASSET_SIGNING_SECRET
charts/quillet/                 values.yaml + the secret template
openapi.json                    regenerated
```

---

### Task 1: `visibility` on the model and the views

**Files:**
- Create: `apps/api/src/assets/visibility.ts`
- Create: `apps/api/test/asset-views.spec.ts`
- Modify: `apps/api/src/assets/schemas/asset.schema.ts`
- Modify: `apps/api/src/assets/views.ts`
- Modify: `apps/api/src/assets/views.schema.ts`

**Interfaces:**
- Produces: `ASSET_VISIBILITIES: readonly ['public', 'private']`, `type AssetVisibility = 'public' | 'private'` from `assets/visibility.ts`. `Asset.visibility: AssetVisibility`. `AssetView.visibility`, `InlinedAsset.visibility`, `InlinedAsset.url: string | null`. `toInlinedAsset(asset: AssetRow, url: string | null, widths: number[]): InlinedAsset`, `toAssetView(asset: AssetRow, url: string, widths: number[]): AssetView`.

- [ ] **Step 1: Write the failing test**

Create `apps/api/test/asset-views.spec.ts`:

```ts
import { toAssetView, toInlinedAsset, type AssetRow } from '../src/assets/views'

const WIDTHS = [320, 640, 960]

function row(overrides: Partial<AssetRow> = {}): AssetRow {
  return {
    _id: 'a'.repeat(26),
    name: 'hero.jpg',
    mime: 'image/jpeg',
    size: 1024,
    sha256: 'f'.repeat(64),
    width: 1200,
    height: 800,
    animated: false,
    alt: 'A hero',
    visibility: 'public',
    createdBy: 'user:1',
    createdAt: new Date('2026-09-14T00:00:00.000Z'),
    updatedAt: new Date('2026-09-14T00:00:00.000Z'),
    ...overrides,
  }
}

describe('toInlinedAsset', () => {
  it('carries the reference, the dimensions and the privacy level', () => {
    const inlined = toInlinedAsset(row(), 'https://cms.test/d/v1/acme/assets/x', WIDTHS)
    expect(inlined.id).toBe('a'.repeat(26))
    expect(inlined.width).toBe(1200)
    expect(inlined.height).toBe(800)
    expect(inlined.visibility).toBe('public')
  })

  it('nulls the width and height of a file that is not an image', () => {
    const inlined = toInlinedAsset(
      row({ mime: 'application/pdf', width: null, height: null }),
      'https://cms.test/d/v1/acme/assets/x',
      WIDTHS,
    )
    expect(inlined.width).toBeNull()
    expect(inlined.height).toBeNull()
    expect(inlined.variants).toBeNull()
  })

  it('keeps every other field when the url is withheld', () => {
    const inlined = toInlinedAsset(row({ visibility: 'private' }), null, WIDTHS)
    expect(inlined.url).toBeNull()
    expect(inlined.visibility).toBe('private')
    expect(inlined.alt).toBe('A hero')
    expect(inlined.width).toBe(1200)
    expect(inlined.variants).toEqual({ widths: WIDTHS, formats: ['webp', 'avif', 'jpeg', 'png'] })
  })
})

describe('toAssetView', () => {
  it('carries the privacy level and a non-null url', () => {
    const view = toAssetView(row({ visibility: 'private' }), 'https://cms.test/x?exp=1&sig=a', WIDTHS)
    expect(view.visibility).toBe('private')
    expect(view.url).toBe('https://cms.test/x?exp=1&sig=a')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -w apps/api -- asset-views`
Expected: FAIL — TypeScript rejects `visibility` on `AssetRow` and `null` as the `url` argument.

- [ ] **Step 3: Create the visibility module**

Create `apps/api/src/assets/visibility.ts`:

```ts
/**
 * Who may read an asset's bytes.
 *
 * Its own module rather than a member of `views.ts`, which imports the Mongoose
 * schema for `AssetRow` and would therefore be a cycle the moment the schema
 * imported a *value* back. A string enum rather than an `isPublic` boolean
 * because a third state is plausible and widening a published boolean is a
 * breaking change where adding an enum member is not.
 */
export const ASSET_VISIBILITIES = ['public', 'private'] as const

export type AssetVisibility = (typeof ASSET_VISIBILITIES)[number]
```

- [ ] **Step 4: Add the field and the index**

In `apps/api/src/assets/schemas/asset.schema.ts`, add the import:

```ts
import { ASSET_VISIBILITIES, type AssetVisibility } from '../visibility'
```

Add the property after `alt`:

```ts
  /**
   * Who may read the bytes. `public` is the keyless, immutable URL every asset
   * has had; `private` is served only against a token this API minted.
   *
   * Mutable like `name` and `alt`, and like them not versioned — the bytes are
   * immutable, and this says who may see them rather than what they are. A row
   * written before this field existed has no value and reads as `public`, which
   * is exactly what it is: its URL is already embedded in published content.
   */
  @Prop({ type: String, required: true, enum: ASSET_VISIBILITIES, default: 'public' })
  visibility!: AssetVisibility
```

Add the index beside the others at the foot of the file:

```ts
// The Media page's visibility filter, within a project, on the listing's own order.
AssetSchema.index({ projectId: 1, visibility: 1, createdAt: 1, _id: 1 })
```

- [ ] **Step 5: Widen the views**

In `apps/api/src/assets/views.ts`, add the import:

```ts
import type { AssetVisibility } from './visibility'
```

Add to `AssetView`, after `alt`:

```ts
  /** Who may read the bytes. `private` is served only against a signed URL. */
  visibility: AssetVisibility
```

Replace the `InlinedAsset` type:

```ts
/**
 * `AssetView` minus what describes the upload: what a page needs to draw an
 * `<img>`, plus what it needs to decide whether it can.
 *
 * `url` is `null` when the asset is private and the caller's key does not hold
 * `assets:private`. Every other field is present either way, so a page reads
 * `visibility: "private"` beside the null and can draw a deliberate placeholder
 * at the right size with the right alt text, instead of inferring a failure
 * from an absence.
 */
export type InlinedAsset = Pick<
  AssetView,
  'id' | 'name' | 'mime' | 'size' | 'width' | 'height' | 'alt' | 'variants' | 'visibility'
> & { url: string | null }
```

Add `'visibility'` to the `AssetRow` `Pick` list, after `'alt'`.

Change `toInlinedAsset` to take a nullable url and carry the field:

```ts
export function toInlinedAsset(
  asset: AssetRow,
  url: string | null,
  widths: number[],
): InlinedAsset {
  return {
    id: asset._id,
    url,
    name: asset.name,
    mime: asset.mime,
    size: asset.size,
    width: asset.width,
    height: asset.height,
    alt: asset.alt,
    visibility: asset.visibility,
    variants: variantsOf(asset, widths),
  }
}
```

Set `url` again in `toAssetView`, which narrows it back to `string`:

```ts
export function toAssetView(asset: AssetRow, url: string, widths: number[]): AssetView {
  return {
    ...toInlinedAsset(asset, url, widths),
    // Narrows the nullable `url` above: a management answer always has one.
    url,
    sha256: asset.sha256,
    animated: asset.animated,
    createdBy: asset.createdBy,
    createdAt: asset.createdAt,
    updatedAt: asset.updatedAt,
  }
}
```

- [ ] **Step 6: Widen the wire schemas**

In `apps/api/src/assets/views.schema.ts`, add the import:

```ts
import { ASSET_VISIBILITIES } from './visibility'
```

In `assetViewSchema`, after `alt`:

```ts
    visibility: z.enum(ASSET_VISIBILITIES),
```

and change its `.meta` description to:

```ts
    description:
      'One file of a project. The bytes never change — `name`, `alt` and `visibility` are the ' +
      'only mutable fields, and none is versioned. A `public` file’s `url` is readable by ' +
      'anyone who has it; a `private` file’s is signed and expires.',
```

In `inlinedAssetSchema`, change `url` and add `visibility`:

```ts
    url: z.string().nullable(),
    ...
    visibility: z.enum(ASSET_VISIBILITIES),
```

and change its `.meta` description to:

```ts
    description:
      'An asset as delivery inlines it: everything a page needs to draw an `<img>`, ' +
      'and nothing that describes the upload. `url` is `null` on a private asset when ' +
      'the key does not hold the `assets:private` scope.',
```

- [ ] **Step 7: Run the unit test and the whole API suite**

Run: `npm test -w apps/api -- asset-views`
Expected: PASS

Run: `npm test -w apps/api`
Expected: PASS. If a test asserts an exact `AssetView` or `InlinedAsset` object, add `visibility: 'public'` to its expectation — do not loosen the assertion to `objectContaining`.

- [ ] **Step 8: Regenerate the OpenAPI document**

Run: `npm run openapi`
Expected: `openapi.json` gains `visibility` on `AssetView` and `InlinedAsset`, and `InlinedAsset.url` becomes nullable.

- [ ] **Step 9: Commit**

```bash
git add apps/api/src/assets apps/api/test/asset-views.spec.ts openapi.json
git commit -F - <<'MSG'
feat(assets): give every asset a visibility

A string enum defaulting to public, so no migration runs and no existing
row changes meaning: every row written before this field has its URL
embedded in published content already, and public is what it is.

It rides on the delivered payload as well as on AssetView, so a
consuming site is told what it is rendering rather than inferring it
from whether a url came back. InlinedAsset.url widens to nullable for
the caller that may not read one.

Co-Authored-By: <the model writing this commit, per your session’s system reminder> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

### Task 2: Upload and patch accept `visibility`

**Files:**
- Modify: `apps/api/src/assets/upload-reader.ts`
- Modify: `apps/api/src/assets/inputs.ts`
- Modify: `apps/api/src/assets/assets.service.ts`
- Modify: `apps/api/src/assets/assets.controller.ts`
- Modify: `apps/api/test/helpers/factory.ts`
- Create: `apps/api/test/assets-private.e2e-spec.ts`

**Interfaces:**
- Consumes: `ASSET_VISIBILITIES`, `AssetVisibility` (Task 1).
- Produces: `UploadRead` variants carry `visibility: AssetVisibility | undefined`. `AssetsService.upload(ctx, file, alt, visibility)`. `PatchAssetInput.visibility?: AssetVisibility`. `AssetsClient.upload(file, options?)` in the test factory, where `options` is `{ alt?: string; visibility?: string }`.

- [ ] **Step 1: Write the failing test**

Create `apps/api/test/assets-private.e2e-spec.ts`:

```ts
import { assets, createProject, registerAndLogin } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

describe('private assets', () => {
  let ctx: TestApp
  let cookie: string[]
  let slug: string

  beforeAll(async () => {
    ctx = await withTestApp()
    const user = await registerAndLogin(ctx.app)
    cookie = user.cookie
    slug = (await createProject(ctx.app, cookie)).slug
  })

  afterAll(async () => {
    await ctx.close()
  })

  it('defaults an upload to public', async () => {
    const created = await assets(ctx.app, cookie, slug).upload('pixel.png').expect(201)
    expect(created.body.visibility).toBe('public')
  })

  it('takes a visibility part on the upload', async () => {
    const created = await assets(ctx.app, cookie, slug)
      .upload('wide.png', { visibility: 'private' })
      .expect(201)
    expect(created.body.visibility).toBe('private')
  })

  it('refuses a visibility that is neither', async () => {
    const refused = await assets(ctx.app, cookie, slug)
      .upload('noise.jpg', { visibility: 'secret' })
      .expect(422)
    expect(refused.body.fields.visibility).toBe('Choose public or private.')
  })

  it('flips both ways through PATCH', async () => {
    const client = assets(ctx.app, cookie, slug)
    const created = await client.upload('photo.jpg').expect(201)
    const id = created.body.id as string

    const made = await client.patch(id, { visibility: 'private' }).expect(200)
    expect(made.body.visibility).toBe('private')

    const back = await client.patch(id, { visibility: 'public' }).expect(200)
    expect(back.body.visibility).toBe('public')
  })

  it('keeps the existing asset, and its visibility, when the bytes are already here', async () => {
    const client = assets(ctx.app, cookie, slug)
    const first = await client.upload('still.gif').expect(201)
    const again = await client.upload('still.gif', { visibility: 'private' }).expect(200)
    expect(again.body.id).toBe(first.body.id)
    expect(again.body.visibility).toBe('public')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -w apps/api -- assets-private`
Expected: FAIL — the factory's `upload` takes an `alt` string, not an options object.

- [ ] **Step 3: Widen the test factory**

In `apps/api/test/helpers/factory.ts`, replace the `upload` signature in `AssetsClient` and its implementation:

```ts
/** The optional text parts an upload may carry beside the file. */
export type UploadParts = { alt?: string; visibility?: string }

export type AssetsClient = {
  /** `file` is a fixture name under `test/fixtures/assets/`, or a `[Buffer, filename]` pair. */
  upload: (file: string | [Buffer, string], parts?: UploadParts) => request.Test
  // ... the rest unchanged
}
```

```ts
    upload: (file, parts = {}) => {
      let req = authorize(request(app.getHttpServer()).post(base), auth)
      if (parts.alt !== undefined) req = req.field('alt', parts.alt)
      if (parts.visibility !== undefined) req = req.field('visibility', parts.visibility)
      return typeof file === 'string'
        ? req.attach('file', join(FIXTURES, file))
        : req.attach('file', file[0], file[1])
    },
```

Run: `grep -rn "\.upload(" apps/api/test` and change every existing call that passed an alt as a bare string — `upload('pixel.png', 'An alt')` becomes `upload('pixel.png', { alt: 'An alt' })`.

- [ ] **Step 4: Read the part**

In `apps/api/src/assets/upload-reader.ts`, add the import:

```ts
import type { AssetVisibility } from './visibility'
```

Widen `UploadRead`:

```ts
export type UploadRead =
  | { kind: 'file'; file: UploadFile; alt: string | undefined; visibility: string | undefined }
  | { kind: 'no-file'; alt: string | undefined; visibility: string | undefined }
  | { kind: 'too-large' }
  | { kind: 'malformed' }
  | { kind: 'extra-file' }
```

(Keep whatever the other three variants already are; only the two that carry `alt` gain the field.)

Declare it beside `alt`:

```ts
    let alt: string | undefined
    let visibility: string | undefined
```

Read it in the field handler, beside the `alt` line:

```ts
      if (name === 'alt') alt = value
      if (name === 'visibility') visibility = value
```

Carry it on all three `resolve` calls that currently carry `alt`:

```ts
        resolve({ kind: 'no-file', alt: undefined, visibility: undefined })
        ...
            resolve({ kind: 'no-file', alt, visibility })
            ...
            resolve({ kind: 'file', file, alt, visibility })
```

The string is passed through unvalidated: `AssetsService.upload` is where it is judged, so the sentence a person reads lives beside the one for `alt`.

- [ ] **Step 5: Add the patch field and the refusal sentence**

In `apps/api/src/assets/inputs.ts`, add the import and a shared message:

```ts
import { ASSET_VISIBILITIES } from './visibility'
```

```ts
/** What a `visibility` that is neither is told, on the upload and on the patch alike. */
export const BAD_VISIBILITY = 'Choose public or private.'
```

Add to `patchAssetSchema`:

```ts
  visibility: z.enum(ASSET_VISIBILITIES, BAD_VISIBILITY).optional(),
```

- [ ] **Step 6: Honour it in the service**

In `apps/api/src/assets/assets.service.ts`, add the imports:

```ts
import { ASSET_VISIBILITIES, type AssetVisibility } from './visibility'
import { BAD_VISIBILITY } from './inputs'
```

(`inputs` is already imported; add `BAD_VISIBILITY` to the existing import list rather than a second statement.)

Change `upload`'s signature and validate the part beside `alt`:

```ts
  async upload(
    ctx: AssetContext,
    file: UploadFile,
    alt: string | undefined,
    visibility: string | undefined,
  ): Promise<{ view: AssetView; created: boolean }> {
    if (alt !== undefined && alt.length > MAX_ALT_LENGTH) {
      throw new FieldValidationException(
        { alt: `Use at most ${MAX_ALT_LENGTH} characters.` },
        COULD_NOT_UPLOAD,
      )
    }
    // Judged here rather than in `readUpload`, so both sentences a multipart
    // upload can be refused with live in one place.
    if (
      visibility !== undefined &&
      !(ASSET_VISIBILITIES as readonly string[]).includes(visibility)
    ) {
      throw new FieldValidationException({ visibility: BAD_VISIBILITY }, COULD_NOT_UPLOAD)
    }
    const chosen = (visibility ?? 'public') as AssetVisibility
```

Pass it to `this.assets.create`, after `alt`:

```ts
          alt: alt ?? null,
          visibility: chosen,
```

Leave the dedup branch at step 5 exactly as it is. The existing asset is returned unchanged, which is the documented promise: the bytes are the identity, and letting an upload's `visibility` win would let anyone retract a published file by uploading a copy of it.

Add the patch arm, after the `alt` one:

```ts
    if (input.visibility !== undefined) asset.visibility = input.visibility
```

- [ ] **Step 7: Pass it through the controller and document the part**

In `apps/api/src/assets/assets.controller.ts`, add to `UPLOAD_BODY.properties`:

```ts
    visibility: {
      type: 'string',
      enum: ['public', 'private'],
      default: 'public',
      description:
        'Who may read the bytes. A private file is served only against a signed, expiring URL. Optional.',
    },
```

Extend the route description's first sentence to name the part:

```ts
      'One multipart file part named `file`, an optional text part `alt`, an optional text part ' +
      '`visibility` (`public` by default). The type is sniffed from the ' +
```

Pass the field through:

```ts
    const { view: created, created: isNew } = await this.assets.upload(
      contextOf(req),
      read.file,
      read.alt,
      read.visibility,
    )
```

- [ ] **Step 7: Run the tests**

Run: `npm test -w apps/api -- assets-private`
Expected: PASS

Run: `npm test -w apps/api`
Expected: PASS

- [ ] **Step 9: Regenerate and commit**

```bash
npm run openapi
git add apps/api openapi.json
git commit -F - <<'MSG'
feat(assets): take a visibility on upload and on patch

An optional multipart part and an optional patch field, both defaulting
to public so no existing caller changes behaviour. Both spellings are
refused with one sentence, kept beside the one for alt.

Dedup keeps its promise: uploading the bytes of an existing asset
returns that asset unchanged, private part or not. The bytes are the
identity, and letting the upload's visibility win would let anyone
retract a published file by uploading a copy of it.

Co-Authored-By: <the model writing this commit, per your session’s system reminder> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

### Task 3: Filter the listing by visibility

**Files:**
- Modify: `apps/api/src/assets/inputs.ts`
- Modify: `apps/api/src/assets/assets.service.ts`
- Modify: `apps/api/test/helpers/factory.ts`
- Modify: `apps/api/test/assets-private.e2e-spec.ts`

**Interfaces:**
- Consumes: `ASSET_VISIBILITIES`, `BAD_VISIBILITY` (Tasks 1–2).
- Produces: `ListAssetsQuery.visibility: AssetVisibility | null`.

- [ ] **Step 1: Write the failing test**

Append to `apps/api/test/assets-private.e2e-spec.ts`:

```ts
  describe('the listing filter', () => {
    it('returns only the visibility asked for, and composes with the type filter', async () => {
      const client = assets(ctx.app, cookie, slug)
      const pub = await client.upload('clean.svg').expect(201)
      const priv = await client.upload('rotated.jpg', { visibility: 'private' }).expect(201)

      const privateOnly = await client.list({ visibility: 'private' }).expect(200)
      const ids = privateOnly.body.items.map((item: { id: string }) => item.id)
      expect(ids).toContain(priv.body.id)
      expect(ids).not.toContain(pub.body.id)

      const narrowed = await client
        .list({ visibility: 'private', mime: 'image/png' })
        .expect(200)
      expect(narrowed.body.items.map((item: { id: string }) => item.id)).not.toContain(priv.body.id)
    })

    it('refuses a visibility that is neither', async () => {
      const refused = await assets(ctx.app, cookie, slug).list({ visibility: 'secret' }).expect(422)
      expect(refused.body.fields.visibility).toBe('Choose public or private.')
    })
  })
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -w apps/api -- assets-private`
Expected: FAIL — `visibility` is not a member of `ListAssetsQuery`, and the parameter is ignored.

- [ ] **Step 3: Widen the test factory's query type**

In `apps/api/test/helpers/factory.ts`:

```ts
export type ListAssetsQuery = {
  q?: string
  mime?: string | string[]
  visibility?: string
  limit?: number | string
  cursor?: string
}
```

The `list` implementation already walks `Object.entries(params)`, so it needs no change.

- [ ] **Step 4: Parse it**

In `apps/api/src/assets/inputs.ts`, add to `listAssetsQuerySchema`:

```ts
  visibility: z
    .enum(ASSET_VISIBILITIES, BAD_VISIBILITY)
    .optional()
    .meta({ description: '`public` or `private`. Absent returns both.' }),
```

Add to the `ListAssetsQuery` type:

```ts
  visibility: AssetVisibility | null
```

(and import `type AssetVisibility` from `./visibility`).

Add to `parseListAssetsQuery`'s return:

```ts
    visibility: parsed.data.visibility ?? null,
```

- [ ] **Step 5: Apply it**

In `apps/api/src/assets/assets.service.ts`'s `list`, after the `mime` clause:

```ts
    // A row written before the field existed has no value and is public, so
    // the public filter has to take those too — otherwise the very rows the
    // default exists for are the ones it leaves out.
    if (query.visibility === 'private') clauses.push({ visibility: 'private' })
    if (query.visibility === 'public') {
      clauses.push({ $or: [{ visibility: 'public' }, { visibility: { $exists: false } }] })
    }
```

- [ ] **Step 5: Run the tests**

Run: `npm test -w apps/api -- assets-private`
Expected: PASS

Run: `npm test -w apps/api`
Expected: PASS

- [ ] **Step 7: Regenerate and commit**

```bash
npm run openapi
git add apps/api openapi.json
git commit -F - <<'MSG'
feat(assets): filter the listing by visibility

Composes with the name search and the type filter as those compose with
each other, and is backed by the index added with the field.

The public filter matches a missing field as well as an explicit
"public": a row written before the field existed is public, and a filter
that left those out would leave out precisely the rows the default was
chosen for.

Co-Authored-By: <the model writing this commit, per your session’s system reminder> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

### Task 4: `AssetSigner`, its key and its configuration

**Files:**
- Create: `apps/api/src/assets/asset-signer.ts`
- Create: `apps/api/test/asset-signer.spec.ts`
- Modify: `apps/api/src/config/config.schema.ts`
- Modify: `apps/api/src/assets/assets.module.ts`
- Modify: `.env.example`
- Modify: `charts/quillet/values.yaml` and the chart's secret/env template
- Modify: `docs/superpowers/specs/2026-09-14-quillet-private-assets-design.md` (§4.5)

**Interfaces:**
- Produces: `SIGNATURE_WINDOW_SECONDS = 21600`. `AssetSigner.expiryAt(now?: Date): number`, `AssetSigner.sign(projectId: string, assetId: string, now?: Date): { exp: number; sig: string }`, `AssetSigner.verify(projectId: string, assetId: string, exp: unknown, sig: unknown, now?: Date): number | null` — **the expiry when the token is good, `null` when it is not.** `AssetConfig.signingSecret: string | null`.

- [ ] **Step 1: Write the failing test**

Create `apps/api/test/asset-signer.spec.ts`:

```ts
import { AssetSigner, SIGNATURE_WINDOW_SECONDS } from '../src/assets/asset-signer'

const PROJECT = '65f0000000000000000000aa'
const ASSET = 'b'.repeat(26)

/** A `ConfigService` is a class with a `get()`; the signer reads two fields off it. */
function signerWith(sessionSecret: string, signingSecret: string | null = null): AssetSigner {
  return new AssetSigner({
    get: () => ({ sessionSecret, assets: { signingSecret } }),
  } as never)
}

const signer = signerWith('a-session-secret-of-at-least-32-chars')

describe('the window', () => {
  it('mints the identical token twice inside one window', () => {
    const early = new Date('2026-09-14T00:00:01.000Z')
    const late = new Date('2026-09-14T05:59:59.000Z')
    expect(signer.sign(PROJECT, ASSET, early)).toEqual(signer.sign(PROJECT, ASSET, late))
  })

  it('mints a different token either side of a boundary', () => {
    const before = new Date('2026-09-14T05:59:59.000Z')
    const after = new Date('2026-09-14T06:00:01.000Z')
    expect(signer.sign(PROJECT, ASSET, before)).not.toEqual(signer.sign(PROJECT, ASSET, after))
  })

  it('always leaves between one and two windows of life', () => {
    for (const minute of [0, 1, 137, 359]) {
      const now = new Date(Date.UTC(2026, 8, 14, 0, minute, 0))
      const { exp } = signer.sign(PROJECT, ASSET, now)
      const left = exp - Math.floor(now.getTime() / 1000)
      expect(left).toBeGreaterThanOrEqual(SIGNATURE_WINDOW_SECONDS)
      expect(left).toBeLessThanOrEqual(SIGNATURE_WINDOW_SECONDS * 2)
    }
  })
})

describe('verification', () => {
  const now = new Date('2026-09-14T00:00:00.000Z')

  it('answers with the expiry for a good token', () => {
    const { exp, sig } = signer.sign(PROJECT, ASSET, now)
    expect(signer.verify(PROJECT, ASSET, String(exp), sig, now)).toBe(exp)
  })

  it('refuses a tampered signature', () => {
    const { exp, sig } = signer.sign(PROJECT, ASSET, now)
    const flipped = `${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`
    expect(signer.verify(PROJECT, ASSET, String(exp), flipped, now)).toBeNull()
  })

  it('refuses a stretched expiry', () => {
    const { exp, sig } = signer.sign(PROJECT, ASSET, now)
    expect(signer.verify(PROJECT, ASSET, String(exp + 3600), sig, now)).toBeNull()
  })

  it('refuses a token for another asset, and for another project', () => {
    const { exp, sig } = signer.sign(PROJECT, ASSET, now)
    expect(signer.verify(PROJECT, 'c'.repeat(26), String(exp), sig, now)).toBeNull()
    expect(signer.verify('65f0000000000000000000bb', ASSET, String(exp), sig, now)).toBeNull()
  })

  it('refuses an expired token', () => {
    const { exp, sig } = signer.sign(PROJECT, ASSET, now)
    const later = new Date((exp + 1) * 1000)
    expect(signer.verify(PROJECT, ASSET, String(exp), sig, later)).toBeNull()
  })

  it('refuses a missing, repeated or unparseable parameter', () => {
    const { exp, sig } = signer.sign(PROJECT, ASSET, now)
    expect(signer.verify(PROJECT, ASSET, undefined, sig, now)).toBeNull()
    expect(signer.verify(PROJECT, ASSET, String(exp), undefined, now)).toBeNull()
    expect(signer.verify(PROJECT, ASSET, [String(exp)], sig, now)).toBeNull()
    expect(signer.verify(PROJECT, ASSET, 'soon', sig, now)).toBeNull()
    expect(signer.verify(PROJECT, ASSET, String(exp), '', now)).toBeNull()
  })
})

describe('the key', () => {
  const now = new Date('2026-09-14T00:00:00.000Z')

  it('is not the session secret itself', () => {
    const secret = 'a-session-secret-of-at-least-32-chars'
    const { sig } = signerWith(secret).sign(PROJECT, ASSET, now)
    expect(sig).not.toContain(Buffer.from(secret, 'utf8').toString('base64url'))
  })

  it('differs when the session secret differs', () => {
    const one = signerWith('a-session-secret-of-at-least-32-chars').sign(PROJECT, ASSET, now)
    const two = signerWith('a-different-secret-of-at-least-32-ch').sign(PROJECT, ASSET, now)
    expect(one.sig).not.toBe(two.sig)
  })

  it('is overridden by ASSET_SIGNING_SECRET', () => {
    const derived = signerWith('a-session-secret-of-at-least-32-chars').sign(PROJECT, ASSET, now)
    const overridden = signerWith(
      'a-session-secret-of-at-least-32-chars',
      'an-asset-signing-secret-of-32-chars-',
    ).sign(PROJECT, ASSET, now)
    expect(overridden.sig).not.toBe(derived.sig)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -w apps/api -- asset-signer`
Expected: FAIL with "Cannot find module '../src/assets/asset-signer'".

- [ ] **Step 3: Write the signer**

Create `apps/api/src/assets/asset-signer.ts`:

```ts
import { Injectable } from '@nestjs/common'
import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'
import { ConfigService } from '../config/config.module'

/**
 * How long an expiry is rounded into.
 *
 * A constant rather than configuration, and that is deliberate: the rounding is
 * what keeps every mint inside one window byte-identical, which is what keeps a
 * resolved document's payload hash — and therefore its `ETag` and its Redis
 * entry — stable. An operator who lowered it below delivery's cache horizon
 * (an hour's Redis backstop plus `s-maxage=300` plus 60s of
 * `stale-while-revalidate`) would hand out links that die inside a cached page,
 * and the failure is invisible until a reader reports a broken image.
 */
export const SIGNATURE_WINDOW_SECONDS = 6 * 60 * 60

/** Separates this key from the session cookie's; `v1` is how a future scheme rotates. */
const HKDF_INFO = 'quillet.asset-signature.v1'

/** The derived key's length, matching HMAC-SHA256's block requirement comfortably. */
const KEY_BYTES = 32

/**
 * Mints and checks the `?exp=&sig=` that opens a private asset.
 *
 * Stateless: nothing is stored, so there is no Redis command on a route that is
 * public, keyless and as hot as an `<img>` tag. The trade is that an individual
 * token cannot be revoked — flipping the asset to `public`/`private` and
 * rotating the key are the controls, and both are in the spec.
 */
@Injectable()
export class AssetSigner {
  private readonly key: Buffer

  constructor(config: ConfigService) {
    const { sessionSecret, assets } = config.get()
    // Derived rather than required, so no deployment can run without one and
    // none has to be reconfigured to get one. Derived rather than *used
    // directly*, so a flaw that leaks the session key does not hand this one
    // over with it.
    this.key = assets.signingSecret
      ? Buffer.from(assets.signingSecret, 'utf8')
      : Buffer.from(
          hkdfSync('sha256', Buffer.from(sessionSecret, 'utf8'), Buffer.alloc(0), HKDF_INFO, KEY_BYTES),
        )
  }

  /** The next window boundary, plus a window: six to twelve hours of life. */
  expiryAt(now: Date = new Date()): number {
    const seconds = Math.floor(now.getTime() / 1000)
    return Math.ceil(seconds / SIGNATURE_WINDOW_SECONDS) * SIGNATURE_WINDOW_SECONDS +
      SIGNATURE_WINDOW_SECONDS
  }

  sign(projectId: string, assetId: string, now: Date = new Date()): { exp: number; sig: string } {
    const exp = this.expiryAt(now)
    return { exp, sig: this.signature(projectId, assetId, exp) }
  }

  /**
   * The expiry when the token is good, `null` when it is not.
   *
   * The expiry rather than a boolean because the caller owes the answer a
   * `max-age` measured against it, and asking for it twice is how the header
   * and the check come to disagree.
   *
   * Both halves are computed before either is judged: a fast path that refused
   * an expired token without comparing the signature would answer a guessed id
   * faster than an unguessed one.
   */
  verify(
    projectId: string,
    assetId: string,
    exp: unknown,
    sig: unknown,
    now: Date = new Date(),
  ): number | null {
    // A repeated parameter arrives as an array and `Number` makes it NaN; a
    // missing one is `undefined`. Neither is a token.
    const expiry = typeof exp === 'string' ? Number(exp) : NaN
    if (!Number.isInteger(expiry)) return null
    if (typeof sig !== 'string' || sig === '') return null

    const expected = Buffer.from(this.signature(projectId, assetId, expiry), 'utf8')
    const given = Buffer.from(sig, 'utf8')
    const matches = given.length === expected.length && timingSafeEqual(given, expected)
    const live = expiry * 1000 > now.getTime()
    return matches && live ? expiry : null
  }

  private signature(projectId: string, assetId: string, exp: number): string {
    return createHmac('sha256', this.key)
      .update(`${projectId}.${assetId}.${exp}`)
      .digest('base64url')
  }
}
```

- [ ] **Step 4: Add the configuration**

In `apps/api/src/config/config.schema.ts`, add beside the other `ASSET_*` variables:

```ts
  // Overrides the key derived from SESSION_SECRET for signing private asset
  // URLs, so an operator can rotate asset links without logging anyone out.
  ASSET_SIGNING_SECRET: z.string().min(32, 'must be at least 32 characters').optional(),
```

Add to `AssetConfig`:

```ts
  /** `null` derives the key from `SESSION_SECRET`. */
  signingSecret: string | null
```

Add to the `assets:` block of the returned config, beside `publicUrl`:

```ts
      signingSecret: v.ASSET_SIGNING_SECRET ?? null,
```

- [ ] **Step 5: Register the provider**

In `apps/api/src/assets/assets.module.ts`, import `AssetSigner`, add it to `providers` beside `AssetUrls`, and add it to `exports` beside `AssetUrls`.

- [ ] **Step 6: Document the variable**

In `.env.example`, after the `ASSET_PUBLIC_URL` block:

```
# Signs the URLs that open a private file. Optional: leave it unset and the key
# is derived from SESSION_SECRET. Setting it lets you rotate asset links without
# logging anyone out; rotating either invalidates every outstanding link at once.
# At least 32 characters: `openssl rand -base64 48` produces something suitable.
ASSET_SIGNING_SECRET=
```

Add the same variable to `charts/quillet/values.yaml` (empty by default) and to whichever template renders `SESSION_SECRET` into the pod's environment, following that variable's pattern exactly — including how an empty value is omitted rather than rendered as an empty string.

- [ ] **Step 7: Amend the spec's §4.5**

The spec writes `verify(...): boolean`. Change that block to the signature this task produced, and add the sentence that explains it:

```
sign(projectId: string, assetId: string, now?: Date): { exp: number; sig: string }
verify(projectId: string, assetId: string, exp: unknown, sig: unknown, now?: Date): number | null
```

> `verify` answers with the expiry rather than a boolean: §5.3's `max-age` is measured against it, and reading it off the query a second time is how the header and the check come to disagree.

- [ ] **Step 8: Run the tests**

Run: `npm test -w apps/api -- asset-signer`
Expected: PASS

Run: `npm test -w apps/api -- config env-example`
Expected: PASS — `env-example.spec.ts` requires every variable to appear in `.env.example`.

Run: `npm test -w apps/api`
Expected: PASS

- [ ] **Step 9: Commit**

```bash
git add apps/api .env.example charts docs/superpowers/specs/2026-09-14-quillet-private-assets-design.md
git commit -F - <<'MSG'
feat(assets): add the signer that mints and checks a private URL

Stateless HMAC over the project, the asset and an expiry rounded into a
six-hour window. The rounding is the load-bearing part: every mint inside
one window is byte-identical, so a resolved document's payload hash, its
ETag and its Redis entry all stay stable. An opaque token in Redis would
have bought revocation at the cost of a Redis command on the hottest
keyless route in the system.

The key is HKDF'd from SESSION_SECRET so no deployment can run without
one, and is separate from the cookie's so a leak of one is not a leak of
both. ASSET_SIGNING_SECRET overrides it for rotation without a logout.

verify answers with the expiry rather than a boolean, because the caller
owes a max-age measured against it; the spec's §4.5 is amended to match.

Co-Authored-By: <the model writing this commit, per your session’s system reminder> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

### Task 5: The management API hands back a signed URL

**Files:**
- Modify: `apps/api/src/assets/asset-urls.ts`
- Modify: `apps/api/src/assets/assets.service.ts`
- Modify: `apps/api/test/assets-private.e2e-spec.ts`

**Interfaces:**
- Consumes: `AssetSigner` (Task 4), `AssetView.visibility` (Task 1).
- Produces: `AssetUrls.signedUrlOf(projectSlug: string, projectId: string, id: string): string`.

**Every `describe` block you add from here on creates its own project.** `assets-private.e2e-spec.ts` shares one project across the whole file, and dedup is scoped to `(projectId, sha256)` — so re-uploading a fixture an earlier block already stored answers **200 with that block's asset and its original visibility**, not 201 with yours. Open each new block with its own:

```ts
  let blockSlug: string
  beforeAll(async () => {
    blockSlug = (await createProject(ctx.app, cookie)).slug
  })
```

and address it with `assets(ctx.app, cookie, blockSlug)`. `createProject` mints a unique slug per call, so this is free. Within one block, keep every upload on a distinct fixture unless the test is deliberately exercising dedup.

- [ ] **Step 1: Write the failing test**

Append to `apps/api/test/assets-private.e2e-spec.ts`:

```ts
  describe('the url the management API returns', () => {
    it('is plain for a public asset and signed for a private one', async () => {
      const client = assets(ctx.app, cookie, slug)
      const pub = await client.upload('clean.svg').expect(201)
      expect(pub.body.url).not.toContain('sig=')

      const priv = await client.upload('sample.pdf', { visibility: 'private' }).expect(201)
      expect(priv.body.url).toMatch(/[?&]exp=\d+/)
      expect(priv.body.url).toMatch(/[?&]sig=[A-Za-z0-9_-]+/)
    })

    it('signs on the listing and on the single read too, identically', async () => {
      const client = assets(ctx.app, cookie, slug)
      const created = await client.upload('animated.gif', { visibility: 'private' }).expect(201)
      const one = await client.get(created.body.id).expect(200)
      const page = await client.list({ visibility: 'private' }).expect(200)
      const listed = page.body.items.find((item: { id: string }) => item.id === created.body.id)
      // The same window, so byte-identical: this is what keeps an ETag stable.
      expect(one.body.url).toBe(created.body.url)
      expect(listed.url).toBe(created.body.url)
    })
  })
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -w apps/api -- assets-private`
Expected: FAIL — the private asset's `url` has no `exp` or `sig`.

- [ ] **Step 3: Teach `AssetUrls` to sign**

Replace `apps/api/src/assets/asset-urls.ts`:

```ts
import { Injectable } from '@nestjs/common'
import { ConfigService } from '../config/config.module'
import { AssetSigner } from './asset-signer'

/** The two URL shapes an asset has, written in one place so they cannot drift. */
@Injectable()
export class AssetUrls {
  constructor(
    private readonly config: ConfigService,
    private readonly signer: AssetSigner,
  ) {}

  /** `${ASSET_PUBLIC_URL || BASE_URL}/d/v1/{project}/assets/{id}`. */
  urlOf(projectSlug: string, id: string): string {
    const { baseUrl, assets } = this.config.get()
    return `${assets.publicUrl ?? baseUrl.replace(/\/$/, '')}/d/v1/${projectSlug}/assets/${id}`
  }

  /**
   * The same URL with the token that opens a private asset.
   *
   * `projectId` as well as the slug because the signature covers the id, not
   * the slug: a slug is editable and a signature over one would die on a
   * rename.
   */
  signedUrlOf(projectSlug: string, projectId: string, id: string): string {
    const { exp, sig } = this.signer.sign(projectId, id)
    return `${this.urlOf(projectSlug, id)}?exp=${exp}&sig=${sig}`
  }
}
```

The signature is base64url, whose alphabet is already URL-safe, so nothing is escaped — and nothing must be, or two spellings of one token would reach two different cache entries.

- [ ] **Step 4: Sign in the service's view**

In `apps/api/src/assets/assets.service.ts`, replace `view`:

```ts
  /**
   * The caller has already passed `ActorGuard` and `ProjectRoleGuard`, so they
   * may see the asset — but the browser's own `<img>`, which carries no session,
   * may not. Signing here is what makes the Media page draw a private file at
   * all; without it the grid would show a broken image for exactly the files
   * this feature adds.
   */
  private view(ctx: AssetContext, asset: AssetDocument): AssetView {
    const url =
      asset.visibility === 'private'
        ? this.urls.signedUrlOf(ctx.project.slug, asset.projectId.toString(), asset._id)
        : this.urls.urlOf(ctx.project.slug, asset._id)
    return toAssetView(asset, url, this.config.get().assets.imageWidths)
  }
```

- [ ] **Step 4: Run the tests**

Run: `npm test -w apps/api -- assets-private`
Expected: PASS

Run: `npm test -w apps/api`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/api
git commit -F - <<'MSG'
feat(assets): sign the url the management API returns for a private file

The caller has already passed the actor and project-role guards, so they
may see the asset — but the browser's <img>, which carries no session,
may not. Without this the Media grid would show a broken image for
exactly the files this feature adds.

Every mint inside one window is identical, so the upload response, the
single read and the listing all hand back the same string.

Co-Authored-By: <the model writing this commit, per your session’s system reminder> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

### Task 6: The bytes route verifies the token

**Files:**
- Modify: `apps/api/src/delivery/asset-headers.ts`
- Modify: `apps/api/src/delivery/asset-delivery.controller.ts`
- Modify: `apps/api/test/assets-private.e2e-spec.ts`

**Interfaces:**
- Consumes: `AssetSigner.verify` (Task 4), `AssetUrls.signedUrlOf` (Task 5).
- Produces: `privateCacheControl(exp: number, now?: Date): string` from `delivery/asset-headers.ts`.

**Every `describe` block you add from here on creates its own project.** `assets-private.e2e-spec.ts` shares one project across the whole file, and dedup is scoped to `(projectId, sha256)` — so re-uploading a fixture an earlier block already stored answers **200 with that block's asset and its original visibility**, not 201 with yours. Open each new block with its own:

```ts
  let blockSlug: string
  beforeAll(async () => {
    blockSlug = (await createProject(ctx.app, cookie)).slug
  })
```

and address it with `assets(ctx.app, cookie, blockSlug)`. `createProject` mints a unique slug per call, so this is free. Within one block, keep every upload on a distinct fixture unless the test is deliberately exercising dedup.

- [ ] **Step 1: Write the failing test**

Append to `apps/api/test/assets-private.e2e-spec.ts`. Add `import request from 'supertest'` at the top of the file if it is not already there.

```ts
  describe('the bytes route', () => {
    /** The path and query of a management URL, which is what supertest takes. */
    const pathOf = (url: string): string => new URL(url).pathname + new URL(url).search

    it('refuses an unsigned request for a private asset with the same 404 as an unknown id', async () => {
      const created = await assets(ctx.app, cookie, slug)
        .upload('pixel.png', { visibility: 'private' })
        .expect(201)
      const plain = pathOf(created.body.url).split('?')[0]

      const refused = await request(ctx.app.getHttpServer()).get(plain).expect(404)
      expect(refused.headers['cache-control']).toBe('no-store')
      expect(refused.headers.etag).toBeUndefined()
      expect(refused.headers['content-disposition']).toBeUndefined()

      const head = await request(ctx.app.getHttpServer()).head(plain).expect(404)
      expect(head.headers['cache-control']).toBe('no-store')
    })

    it('serves a signed request, privately cached and never immutable', async () => {
      const created = await assets(ctx.app, cookie, slug)
        .upload('wide.png', { visibility: 'private' })
        .expect(201)

      const served = await request(ctx.app.getHttpServer())
        .get(pathOf(created.body.url))
        .expect(200)
      expect(served.headers['cache-control']).toMatch(/^private, max-age=\d+$/)
      expect(served.headers['cache-control']).not.toContain('immutable')
      expect(served.headers.etag).toBeDefined()

      const maxAge = Number(/max-age=(\d+)/.exec(served.headers['cache-control'])![1])
      const exp = Number(new URL(created.body.url).searchParams.get('exp'))
      expect(maxAge).toBeLessThanOrEqual(exp - Math.floor(Date.now() / 1000) + 1)
    })

    it('refuses a tampered signature and a stretched expiry', async () => {
      const created = await assets(ctx.app, cookie, slug)
        .upload('noise.jpg', { visibility: 'private' })
        .expect(201)
      const url = new URL(created.body.url)
      const sig = url.searchParams.get('sig')!
      const exp = url.searchParams.get('exp')!
      const base = url.pathname

      await request(ctx.app.getHttpServer())
        .get(`${base}?exp=${exp}&sig=${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`)
        .expect(404)
      await request(ctx.app.getHttpServer())
        .get(`${base}?exp=${Number(exp) + 3600}&sig=${sig}`)
        .expect(404)
    })

    it('honours the variant query on a signed url', async () => {
      const created = await assets(ctx.app, cookie, slug)
        .upload('photo.jpg', { visibility: 'private' })
        .expect(201)
      const url = new URL(created.body.url)

      const variant = await request(ctx.app.getHttpServer())
        .get(`${url.pathname}${url.search}&w=320&f=webp`)
        .expect(200)
      expect(variant.headers['content-type']).toBe('image/webp')
    })

    it('leaves a public asset exactly as it was', async () => {
      const created = await assets(ctx.app, cookie, slug).upload('clean.svg').expect(201)
      const served = await request(ctx.app.getHttpServer())
        .get(pathOf(created.body.url))
        .expect(200)
      expect(served.headers['cache-control']).toBe('public, max-age=31536000, immutable')
    })

    it('serves a public asset that carries a token, ignoring it', async () => {
      const created = await assets(ctx.app, cookie, slug).upload('still.gif').expect(201)
      await request(ctx.app.getHttpServer())
        .get(`${pathOf(created.body.url)}?exp=1&sig=nonsense`)
        .expect(200)
    })
  })
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -w apps/api -- assets-private`
Expected: FAIL — the unsigned request for a private asset answers 200.

- [ ] **Step 3: Add the header helper**

In `apps/api/src/delivery/asset-headers.ts`, beside `ASSET_CACHE_CONTROL`:

```ts
/**
 * What a private asset's bytes may be cached as: exactly as long as the token
 * that opened them, and never by a shared cache.
 *
 * `private` rather than `public` even though the token is in the URL, so a
 * URL-keyed cache would in fact be safe: an edge that ignored the expiry would
 * be serving bytes nobody may read any more, and an edge is the one copy this
 * API cannot reach. No `immutable`, because the URL demonstrably does change.
 */
export function privateCacheControl(exp: number, now: Date = new Date()): string {
  const seconds = Math.max(0, Math.floor(exp - now.getTime() / 1000))
  return `private, max-age=${seconds}`
}
```

- [ ] **Step 4: Verify before any serving header is set**

In `apps/api/src/delivery/asset-delivery.controller.ts`:

Add the imports:

```ts
import { AssetSigner } from '../assets/asset-signer'
```

and add `privateCacheControl` to the existing import from `./asset-headers`.

Inject the signer in the constructor, after `variants`:

```ts
    private readonly signer: AssetSigner,
```

In `serve`, immediately after the `if (!asset)` block and **before** the variant parse:

```ts
    // Before a single serving header is set, and before the variant query is
    // even read: a refusal is about to be a JSON envelope, and it must not
    // inherit this asset's ETag, its filename or a year of immutable caching.
    // A 404 rather than a 403, and the same 404 an unknown id gets: a 403 would
    // confirm the asset exists to somebody who guessed 128 random bits.
    let expiry: number | null = null
    if (asset.visibility === 'private') {
      expiry = this.signer.verify(
        String(asset.projectId),
        asset._id,
        req.query.exp,
        req.query.sig,
      )
      if (expiry === null) {
        res.setHeader('Cache-Control', 'no-store')
        throw new NotFoundException(NOT_FOUND)
      }
    }
```

Change the `Cache-Control` line further down:

```ts
    res.setHeader(
      'Cache-Control',
      expiry === null ? ASSET_CACHE_CONTROL : privateCacheControl(expiry),
    )
```

`parseVariantQuery` reads `w` and `f` off the raw query individually rather than through a strict schema, so the extra `exp` and `sig` need no allow-listing and nothing else on this route changes.

- [ ] **Step 5: Document the two parameters**

In the `@ApiRoute` block for `get`, extend `description` so the route says what opens a private asset:

```ts
      'Public and immutable for a `public` file: an `<img>` sends no key, and the id is the only thing ' +
      'between the bytes and a reader who does not know it. A `private` file additionally requires the ' +
      '`exp` and `sig` this API mints; without them, or with them tampered or expired, the answer is the ' +
      'same 404 an unknown id gets. `?w=` and `?f=` ask for a scaled, re-encoded copy of a raster ' +
      'image; both are ignored on an SVG, an animated GIF or a non-image. `HEAD` answers the same headers.',
```

- [ ] **Step 6: Run the tests**

Run: `npm test -w apps/api -- assets-private`
Expected: PASS

Run: `npm test -w apps/api -- assets-delivery`
Expected: PASS — the public path is untouched.

Run: `npm test -w apps/api`
Expected: PASS

- [ ] **Step 7: Regenerate and commit**

```bash
npm run openapi
git add apps/api openapi.json
git commit -F - <<'MSG'
feat(delivery): serve a private asset only against its token

Verified after the lookup and before a single serving header is set, so
a refusal cannot inherit the asset's ETag, its filename or a year of
immutable caching. It is the same 404 an unknown id gets, because a 403
would confirm to anyone who guessed 128 random bits that the guess was
right — and nothing is logged, since an expired link is the ordinary
case rather than an incident.

A valid hit is cached private, for exactly as long as the token lives,
and never immutable. The consequence is that a CDN in front will not
store private bytes: that is the trade, since an edge is the one copy
this API cannot reach.

HEAD verifies identically, so it cannot be used to confirm that a
private asset exists.

Co-Authored-By: <the model writing this commit, per your session’s system reminder> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

### Task 7: The `assets:private` scope

**Files:**
- Modify: `apps/api/src/keys/scopes.ts`
- Modify: `apps/api/src/keys/keys.service.ts`
- Modify: `apps/api/test/assets-private.e2e-spec.ts`

**Interfaces:**
- Produces: `'assets:private'` as a member of `SCOPES`, `SCOPE_MIN_ROLE` and `DELIVERY_SCOPES`.

- [ ] **Step 1: Write the failing test**

Append to `apps/api/test/assets-private.e2e-spec.ts`. Add `createKey` to the factory import.

```ts
  describe('the assets:private scope', () => {
    it('may be minted on a delivery key', async () => {
      const key = await createKey(ctx.app, cookie, slug, {
        kind: 'delivery',
        scopes: ['content:read', 'assets:private'],
        env: 'prod',
      })
      expect(key.scopes).toEqual(['content:read', 'assets:private'])
    })

    it('is not granted by default', async () => {
      const key = await createKey(ctx.app, cookie, slug, { kind: 'delivery', env: 'prod' })
      expect(key.scopes).toEqual(['content:read'])
    })

    it('still refuses a write scope on a delivery key, in a sentence that reads', async () => {
      const refused = await request(ctx.app.getHttpServer())
        .post(`/api/v1/projects/${slug}/keys`)
        .set('Cookie', cookie)
        .send({ name: 'Bad', kind: 'delivery', scopes: ['content:write'], env: 'prod' })
        .expect(422)
      expect(refused.body.fields.scopes).toBe(
        'A delivery key may only have the content:read and assets:private scopes.',
      )
    })
  })
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -w apps/api -- assets-private`
Expected: FAIL — `assets:private` is not a scope.

- [ ] **Step 3: Add the scope**

In `apps/api/src/keys/scopes.ts`:

```ts
export const SCOPES = ['content:read', 'content:write', 'content:publish', 'assets:private'] as const
```

Add to `SCOPE_MIN_ROLE` (TypeScript's `Record<Scope, Role>` makes this mandatory):

```ts
  // A project member can already see private files on the Media page, so a
  // signed-in viewer satisfies it — consistent with every other scope, which
  // reconciles with roles rather than shutting the dashboard out.
  'assets:private': 'viewer',
```

Change `DELIVERY_SCOPES` and its docblock:

```ts
/**
 * The scopes a delivery key may hold.
 *
 * A delivery key is embedded in a website or an app, where anyone can read it
 * out of a bundle. It is bound to one environment and can only read published
 * content; anything else would make a public string into a way to change the
 * project.
 *
 * `assets:private` is the one relaxation, and it is never granted by default:
 * with it, delivery signs the private assets a document points at, and without
 * it the same answer carries their metadata and a null url. Off by default is
 * what makes `private` mean something — a scope every bundle key held would be
 * worth little more than the 128 random bits of an asset id already are.
 */
export const DELIVERY_SCOPES: readonly Scope[] = ['content:read', 'assets:private']
```

- [ ] **Step 4: Fix the refusal's grammar**

In `apps/api/src/keys/keys.service.ts`, the sentence says "scope" and joins with a comma, which reads wrongly now there are two:

```ts
          { scopes: `A delivery key may only have the ${DELIVERY_SCOPES.join(' and ')} scopes.` },
```

- [ ] **Step 5: Run the tests**

Run: `npm test -w apps/api -- assets-private`
Expected: PASS

Run: `npm test -w apps/api`
Expected: PASS. A keys suite may assert the old singular sentence; update it to the new one rather than loosening the assertion.

- [ ] **Step 6: Regenerate and commit**

```bash
npm run openapi
git add apps/api openapi.json
git commit -F - <<'MSG'
feat(keys): add the opt-in assets:private scope

Never granted by default. With it, delivery signs the private assets a
document points at; without it the same answer carries their metadata
and a null url. Off by default is what makes "private" mean anything: a
delivery key ships inside a public bundle, so a scope every bundle key
held would be worth little more than the 128 random bits of an asset id
already are.

The delivery-key refusal now reads as a plural sentence, since there are
two scopes to name.

Co-Authored-By: <the model writing this commit, per your session’s system reminder> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

### Task 8: Delivery signs, or withholds, the inlined url

**Files:**
- Modify: `apps/api/src/delivery/guards/delivery-key.guard.ts`
- Modify: `apps/api/src/documents/resolver.service.ts`
- Modify: `apps/api/src/delivery/delivery.controller.ts`
- Modify: `apps/api/src/delivery/delivery-query.service.ts`
- Modify: `apps/api/test/assets-private.e2e-spec.ts`

**Interfaces:**
- Consumes: `'assets:private'` (Task 7), `AssetUrls.signedUrlOf` (Task 5), `toInlinedAsset` with a nullable url (Task 1).
- Produces: `DeliveryContext.scopes: Scope[]`. `ResolveContext.signPrivateAssets: boolean`.

**Every `describe` block you add from here on creates its own project.** `assets-private.e2e-spec.ts` shares one project across the whole file, and dedup is scoped to `(projectId, sha256)` — so re-uploading a fixture an earlier block already stored answers **200 with that block's asset and its original visibility**, not 201 with yours. Open each new block with its own:

```ts
  let blockSlug: string
  beforeAll(async () => {
    blockSlug = (await createProject(ctx.app, cookie)).slug
  })
```

and address it with `assets(ctx.app, cookie, blockSlug)`. `createProject` mints a unique slug per call, so this is free. Within one block, keep every upload on a distinct fixture unless the test is deliberately exercising dedup.

- [ ] **Step 1: Write the failing test**

Append to `apps/api/test/assets-private.e2e-spec.ts`. Add `basicAuth`, `delivery`, `putDocument`/`docs` and whatever the existing delivery suites use to publish a document to the factory import; mirror `assets-delivery.e2e-spec.ts`'s setup for seeding a published document whose body is `{ hero: { $asset: id } }`.

```ts
  describe('what delivery inlines', () => {
    it('signs for a key that holds the scope and withholds for one that does not', async () => {
      const client = assets(ctx.app, cookie, slug)
      const asset = await client.upload('wide.png', { visibility: 'private' }).expect(201)
      await publishDocumentPointingAt(asset.body.id as string)

      const scoped = await createKey(ctx.app, cookie, slug, {
        kind: 'delivery',
        scopes: ['content:read', 'assets:private'],
        env: 'prod',
      })
      const plain = await createKey(ctx.app, cookie, slug, {
        kind: 'delivery',
        scopes: ['content:read'],
        env: 'prod',
      })

      const withScope = await delivery(
        ctx.app,
        slug,
        'prod',
        basicAuth(scoped.keyId, scoped.secret),
      )
        .content('hero-page')
        .expect(200)
      const signed = withScope.body.content.hero
      expect(signed.url).toMatch(/[?&]sig=/)
      expect(signed.visibility).toBe('private')
      expect(signed.width).toBe(2400)

      const withoutScope = await delivery(
        ctx.app,
        slug,
        'prod',
        basicAuth(plain.keyId, plain.secret),
      )
        .content('hero-page')
        .expect(200)
      const withheld = withoutScope.body.content.hero
      expect(withheld.url).toBeNull()
      // Everything else is still there, so a page draws a placeholder at the
      // right size with the right words rather than reporting a broken image.
      expect(withheld.visibility).toBe('private')
      expect(withheld.id).toBe(asset.body.id)
      expect(withheld.width).toBe(2400)
      expect(withheld.height).toBe(asset.body.height)
      expect(withheld.variants).not.toBeNull()
    })

    it('inlines a public asset identically for both keys', async () => {
      const asset = await assets(ctx.app, cookie, slug).upload('pixel.png').expect(201)
      await publishDocumentPointingAt(asset.body.id as string, 'public-page')

      const plain = await createKey(ctx.app, cookie, slug, {
        kind: 'delivery',
        scopes: ['content:read'],
        env: 'prod',
      })
      const answer = await delivery(ctx.app, slug, 'prod', basicAuth(plain.keyId, plain.secret))
        .content('public-page')
        .expect(200)
      expect(answer.body.content.hero.url).not.toContain('sig=')
      expect(answer.body.content.hero.visibility).toBe('public')
    })
  })
```

Write `publishDocumentPointingAt(id, key = 'hero-page')` as a local helper in this file, copying the seed-and-publish sequence from `assets-delivery.e2e-spec.ts` verbatim so the two suites cannot disagree about what a published document is.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -w apps/api -- assets-private`
Expected: FAIL — both keys receive a plain, unsigned URL.

- [ ] **Step 3: Carry the scopes off the key**

In `apps/api/src/delivery/guards/delivery-key.guard.ts`, add `type Scope` to the import from `../../keys/scopes`, and widen `DeliveryContext`:

```ts
export type DeliveryContext = {
  project: ProjectDocument
  environment: EnvironmentDocument
  /** The public half of the credential — what the rate limit counts against. */
  keyId: string
  /** What this key may do. `assets:private` is what makes delivery sign a private asset. */
  scopes: Scope[]
}
```

and the assignment:

```ts
    req.delivery = { project, environment, keyId: key.keyId, scopes: key.scopes }
```

The guard already loads the whole key document; only `keyId` was being kept.

- [ ] **Step 4: Give the resolver the capability**

In `apps/api/src/documents/resolver.service.ts`:

```ts
/**
 * `signPrivateAssets` is a capability rather than the caller's scope list: the
 * resolver has no business knowing the scope vocabulary, only whether this
 * answer may carry a private asset's URL.
 */
export type ResolveContext = ContentScope & {
  projectSlug: string
  signPrivateAssets: boolean
}
```

In `inlineAssets`, replace the `byId` map:

```ts
    const byId = new Map(
      rows.map((row) => [
        row._id,
        toInlinedAsset(row, this.urlFor(ctx, row), widths),
      ]),
    )
```

and add the private method beside it:

```ts
  /**
   * The URL an inlined asset carries, or `null`.
   *
   * A private asset the caller may not read keeps every other field — the id,
   * the dimensions, the alt text, the variants and the visibility — so a page
   * can draw a deliberate placeholder. Dropping it from the payload instead was
   * rejected: `missing` on this route already means a pointer to an asset that
   * is not there at all, which is a different thing.
   */
  private urlFor(ctx: ResolveContext, row: AssetRow): string | null {
    if (row.visibility === 'public') return this.urls.urlOf(ctx.projectSlug, row._id)
    if (!ctx.signPrivateAssets) return null
    return this.urls.signedUrlOf(ctx.projectSlug, String(ctx.projectId), row._id)
  }
```

Add `type AssetRow` to the existing import from `../assets/views`.

- [ ] **Step 5: Supply it at the two call sites**

In `apps/api/src/delivery/delivery.controller.ts`, wherever a `ResolveContext` (or the `DeliveryReadContext` that extends it) is built from the delivery context, add:

```ts
      signPrivateAssets: deliveryOf(req).scopes.includes('assets:private'),
```

In `apps/api/src/delivery/delivery-query.service.ts`, the type is shared but a listing inlines nothing, so its callers pass whatever the controller already computed — do not invent a second source of truth. Follow the compiler: it will name every construction site that now lacks the field.

- [ ] **Step 6: Run the tests**

Run: `npm test -w apps/api -- assets-private`
Expected: PASS

Run: `npm test -w apps/api -- delivery`
Expected: PASS

Run: `npm test -w apps/api`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add apps/api
git commit -F - <<'MSG'
feat(delivery): sign an inlined private asset, or withhold its url

The key guard was loading the whole key document and keeping only its
id; it now carries the scopes, and the resolver takes a capability
rather than the scope list — it has no business knowing the vocabulary,
only whether this answer may carry a private URL.

A caller without the scope keeps every other field: the id, the
dimensions, the alt text, the variants and the visibility. It reads
visibility "private" beside a null url and can draw a deliberate
placeholder at the right size, instead of inferring a failure from an
absence.

Co-Authored-By: <the model writing this commit, per your session’s system reminder> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

### Task 9: Keep the two answers out of one cache entry

**Files:**
- Modify: `apps/api/src/delivery/delivery-cache.service.ts`
- Modify: `apps/api/test/assets-private.e2e-spec.ts`
- Modify: `apps/api/test/delivery-cache.spec.ts`

**Interfaces:**
- Consumes: `ResolveContext.signPrivateAssets` (Task 8).
- Produces: `contentKey(projectId, envId, key, locale, depth, signPrivateAssets)` — a sixth parameter, and a trailing `:0` or `:1` on the key.

- [ ] **Step 1: Write the failing test**

Append to `apps/api/test/assets-private.e2e-spec.ts`, inside the `what delivery inlines` describe:

```ts
    it('never serves one key the other key’s cached answer', async () => {
      const client = assets(ctx.app, cookie, slug)
      const asset = await client.upload('rotated.jpg', { visibility: 'private' }).expect(201)
      await publishDocumentPointingAt(asset.body.id as string, 'cached-page')

      const scoped = await createKey(ctx.app, cookie, slug, {
        kind: 'delivery',
        scopes: ['content:read', 'assets:private'],
        env: 'prod',
      })
      const plain = await createKey(ctx.app, cookie, slug, {
        kind: 'delivery',
        scopes: ['content:read'],
        env: 'prod',
      })
      const asScoped = delivery(ctx.app, slug, 'prod', basicAuth(scoped.keyId, scoped.secret))
      const asPlain = delivery(ctx.app, slug, 'prod', basicAuth(plain.keyId, plain.secret))

      // The scoped key populates the entry first.
      await asScoped.content('cached-page').expect(200)
      const plainAnswer = await asPlain.content('cached-page').expect(200)
      expect(plainAnswer.body.content.hero.url).toBeNull()

      // And the other order, on a second document, so neither direction leaks.
      await publishDocumentPointingAt(asset.body.id as string, 'cached-page-2')
      await asPlain.content('cached-page-2').expect(200)
      const scopedAnswer = await asScoped.content('cached-page-2').expect(200)
      expect(scopedAnswer.body.content.hero.url).toMatch(/[?&]sig=/)
    })
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -w apps/api -- assets-private`
Expected: FAIL — the second caller is served the first caller's cached payload.

- [ ] **Step 3: Separate the entries**

In `apps/api/src/delivery/delivery-cache.service.ts`, change `contentKey`:

```ts
  /**
   * Where one resolved document lives.
   *
   * The trailing flag is not decoration. A signed URL is baked into the payload,
   * so two delivery keys of one environment — one holding `assets:private`, one
   * not — would otherwise share an entry, and whichever missed first would
   * populate it for both: an unscoped key served signed URLs. It is *appended*
   * rather than inserted, so `q:c:{projectId}:*`, `q:c:{projectId}:{envId}:*`
   * and `q:c:{projectId}:{envId}:{key}:*` all still match by prefix and
   * invalidation is untouched.
   */
  contentKey(
    projectId: string,
    envId: string,
    key: string,
    locale: string,
    depth: number,
    signPrivateAssets: boolean,
  ): string {
    return `q:c:${projectId}:${envId}:${key}:${locale}:${depth}:${signPrivateAssets ? 1 : 0}`
  }
```

In `invalidateReferrers`, which names keys rather than scanning for them, push both spellings:

```ts
          // Both spellings, because a referrer is cached once per caller kind.
          keys.push(this.contentKey(projectId, envId, referrer, locale, depth, false))
          keys.push(this.contentKey(projectId, envId, referrer, locale, depth, true))
```

Follow the compiler to every other `contentKey` call and pass the flag the caller already has.

- [ ] **Step 4: Update the cache unit test**

`apps/api/test/delivery-cache.spec.ts` asserts the key shape. Update the expected strings to carry the trailing segment, and add one case:

```ts
  it('keys a scoped answer apart from an unscoped one', () => {
    expect(service.contentKey('p', 'e', 'k', 'en', 0, true)).not.toBe(
      service.contentKey('p', 'e', 'k', 'en', 0, false),
    )
  })

  it('leaves every purge pattern matching by prefix', () => {
    expect(service.contentKey('p', 'e', 'k', 'en', 0, true)).toMatch(/^q:c:p:e:k:/)
    expect(service.contentKey('p', 'e', 'k', 'en', 0, false)).toMatch(/^q:c:p:e:k:/)
  })
```

- [ ] **Step 5: Run the tests**

Run: `npm test -w apps/api -- delivery-cache assets-private`
Expected: PASS

Run: `npm test -w apps/api`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add apps/api
git commit -F - <<'MSG'
feat(delivery): key a cached answer by whether it carries private urls

Until now nothing about a content answer depended on the caller, so the
cache key described only the document. A signed URL baked into the
payload does depend on it: two delivery keys of one environment, one
holding assets:private and one not, shared an entry, and whichever
missed first populated it for both.

The flag is appended rather than inserted, so all three purge patterns
still match by prefix and invalidation is untouched; invalidateReferrers
names both spellings, since it addresses keys rather than scanning for
them. Listings need nothing — a listing carries no bodies and so carries
no assets.

Co-Authored-By: <the model writing this commit, per your session’s system reminder> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

### Task 10: Documentation, the superseded section, and the generated types

**Files:**
- Modify: `docs/superpowers/specs/2026-09-12-quillet-file-storage-design.md` (§10 and the two lines that quote the old empty-state sentence)
- Modify: `README.md` (deployment notes, beside `ASSET_PUBLIC_URL`)
- Modify: `apps/dashboard/src/api/schema.d.ts` (generated)

- [ ] **Step 1: Mark the superseded section**

At the head of §10's "Nothing is private in v1" bullet in `docs/superpowers/specs/2026-09-12-quillet-file-storage-design.md`, insert:

```markdown
> **Superseded on 2026-09-14** by `2026-09-14-quillet-private-assets-design.md`, which adds a per-asset `visibility` and serves a private asset against a signed, expiring URL. The paragraph below describes v1 and is kept for the reasoning that led to the later slice.
```

Do the same at the §2 sentence that reads "The bytes are served publicly at `GET /d/v1/{project}/assets/{id}`", adding "— for a `public` asset; see the private-assets design for the other case."

- [ ] **Step 2: Write the deployment note**

In `README.md`, beside the `ASSET_PUBLIC_URL` entry:

```markdown
`ASSET_SIGNING_SECRET` (optional) overrides the key that signs private files'
URLs, which is otherwise derived from `SESSION_SECRET`. Rotating either
invalidates every outstanding signed URL at once; setting this one lets you do
that without logging anybody out.

**A CDN in front of `/d/v1/*/assets/*` will not serve private files.** Their
bytes go out as `private, max-age=<seconds left on the token>`, so every request
for one reaches the API. That is deliberate — an edge is the one copy this API
cannot reach, and bytes cached there could outlive the permission to read them —
but it is a capacity note for any deployment where private files are hot.
```

- [ ] **Step 3: Regenerate the dashboard's types**

Run: `npm run openapi && npm run api:types`
Expected: `apps/dashboard/src/api/schema.d.ts` gains `visibility` on `AssetView` and `InlinedAsset`, `url: string | null` on `InlinedAsset`, `assets:private` in the key-scope enum, and the `visibility` upload part and list parameter.

- [ ] **Step 4: Give the dashboard's fixture a visibility**

Regenerating the types makes `AssetView.visibility` **required**, and `fx.assetView` does not supply one — so the tree now carries a type error until it does. Vitest transpiles without typechecking, so the suite may well pass while `tsc` does not; the fixture is fixed here, in the same commit that makes it necessary, rather than in the next task.

In `apps/dashboard/test/msw/fixtures.ts`, add to the object `assetView` returns, after `alt`:

```ts
      visibility: 'public',
```

`public` is what a seeded file is, and what every existing test that reads a fixture already assumes.

- [ ] **Step 5: Verify everything still builds**

Run: `npm run lint`
Expected: PASS

Run: `npm test -w apps/api`
Expected: PASS

Run: `npm test -w apps/dashboard`
Expected: PASS

Run: `npm run build`
Expected: PASS — this is the step that actually typechecks the dashboard (`tsc -p tsconfig.json`), and the reason the fixture was fixed above rather than left to the next task.

- [ ] **Step 6: Commit**

```bash
git add docs README.md openapi.json apps/dashboard/src/api/schema.d.ts apps/dashboard/test/msw/fixtures.ts
git commit -F - <<'MSG'
docs(assets): supersede the v1 "nothing is private" section

Marks §10 of the file-storage design as superseded rather than deleting
it: the reasoning it records is what led to this slice, and a reader who
finds the old sentence deserves to be told where the story continues.

Adds the deployment note that a CDN in front of the bytes route will not
serve private files, which is the visible cost of caching them private
rather than letting an edge hold bytes whose permission to read may
already have been withdrawn.

Co-Authored-By: <the model writing this commit, per your session’s system reminder> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

### Task 11: Teach the API double about visibility

**Files:**
- Modify: `apps/dashboard/test/msw/handlers.ts`
- Modify: `apps/dashboard/src/api/hooks/assets.ts`
- Modify: `apps/dashboard/test/media/upload-queue.test.tsx`

**Interfaces:**
- Consumes: the regenerated `schema.d.ts` and the `fx.assetView` default `visibility: 'public'`, both from Task 10.
- Produces: `UploadArgs.visibility?: 'public' | 'private'` on `useUploadAsset`; the double honours the `visibility` upload part, the `visibility` patch field and the `visibility` list parameter.

**Note on where dashboard tests live.** Vitest is configured with `include: ['test/**/*.test.{ts,tsx}']` (`apps/dashboard/vitest.config.ts`). A test placed beside its component under `src/` is never run. Every dashboard test in this plan goes under `apps/dashboard/test/media/`, and imports `renderWithProviders` / `renderRoute` from `../render`, `fx` from `../msw/fixtures` and `state` from `../msw/state`, exactly as `test/media/asset-sheet.test.tsx` already does.

- [ ] **Step 1: Write the failing test**

Append to `apps/dashboard/test/media/upload-queue.test.tsx`, following that file's existing imports and its way of driving the queue:

```tsx
it('sends the chosen visibility with every file in the batch', async () => {
  const seen: string[] = []
  server.use(
    http.post('/api/v1/projects/:project/assets', async ({ request }) => {
      const form = await request.formData()
      seen.push(String(form.get('visibility')))
      return HttpResponse.json(fx.assetView({ visibility: 'private' }), { status: 201 })
    }),
  )

  const { result } = renderHookWithProviders(() =>
    useUploadQueue({ slug: 'acme', visibility: 'private' }),
  )
  act(() => {
    result.current.add([new File([pngBytes], 'one.png', { type: 'image/png' })])
  })
  await waitFor(() => expect(seen).toEqual(['private']))
})

it('sends nothing when the caller names no visibility, so the API default stands', async () => {
  const seen: unknown[] = []
  server.use(
    http.post('/api/v1/projects/:project/assets', async ({ request }) => {
      const form = await request.formData()
      seen.push(form.get('visibility'))
      return HttpResponse.json(fx.assetView(), { status: 201 })
    }),
  )

  const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))
  act(() => {
    result.current.add([new File([pngBytes], 'two.png', { type: 'image/png' })])
  })
  await waitFor(() => expect(seen).toEqual([null]))
})
```

Read the top of `upload-queue.test.tsx` and reuse whatever it already imports for `pngBytes`, `act`, `waitFor`, `server`, `http` and `HttpResponse` rather than adding second copies.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -w apps/dashboard -- upload-queue`
Expected: FAIL — `useUploadQueue` takes no `visibility` option, so nothing is ever appended to the form and `seen` stays empty.

- [ ] **Step 3: Honour the part, the field and the parameter in the double**

In `apps/dashboard/test/msw/handlers.ts`:

In the `POST /api/v1/projects/:project/assets` handler, beside the `alt` part (step 6, "Store"):

```ts
    const visibilityPart = parts.find(
      (part) => part.name === 'visibility' && part.filename === null,
    )
    const visibility = visibilityPart ? new TextDecoder().decode(visibilityPart.bytes) : 'public'
    if (visibility !== 'public' && visibility !== 'private') {
      return invalid({ visibility: 'Choose public or private.' }, COULD_NOT_UPLOAD_ASSET)
    }
```

(use whatever constant this file already has for the upload's message — read the `invalid(...)` calls above it) and add to the `fx.storedAsset({ … })` call:

```ts
      visibility,
```

Leave the dedup branch above untouched: it returns the existing asset, which is the API's own promise.

In the `PATCH` handler, add `visibility` to the accepted keys and validate it:

```ts
    const body = (await request.json()) as {
      name?: unknown
      alt?: unknown
      visibility?: unknown
    }
    const fields: Record<string, string> = {}
    for (const key of Object.keys(body)) {
      if (key !== 'name' && key !== 'alt' && key !== 'visibility') {
        fields[key] = `Unknown field \`${key}\`.`
      }
    }
```

```ts
    if (
      body.visibility !== undefined &&
      body.visibility !== 'public' &&
      body.visibility !== 'private'
    ) {
      fields.visibility = 'Choose public or private.'
    }
```

and apply it beside the `alt` assignment:

```ts
    if (body.visibility !== undefined) asset.visibility = body.visibility as 'public' | 'private'
```

In the `GET /api/v1/projects/:project/assets` handler, read and apply the parameter. Put the validation with the others, above the `rows` chain:

```ts
    const visibility = query.get('visibility')
    if (visibility !== null && visibility !== 'public' && visibility !== 'private') {
      return invalid({ visibility: 'Choose public or private.' }, COULD_NOT_LIST_ASSETS)
    }
```

and add one link to the filter chain, after the `mime` filter:

```ts
      .filter((asset) => visibility === null || asset.visibility === visibility)
```

- [ ] **Step 4: Send it from the hook**

In `apps/dashboard/src/api/hooks/assets.ts`, add `visibility` to `UploadArgs`:

```ts
  /** Omitted rather than defaulted, so the API's own default is the only one. */
  visibility?: 'public' | 'private'
```

and destructure and append it in `useUploadAsset`'s `mutationFn`:

```ts
    mutationFn: async ({ file, alt, visibility, onProgress, signal }: UploadArgs): Promise<Uploaded> => {
      const form = new FormData()
      form.append('file', file, file.name)
      if (alt !== undefined) form.append('alt', alt)
      if (visibility !== undefined) form.append('visibility', visibility)
```

- [ ] **Step 5: Carry it through the queue**

In `apps/dashboard/src/components/media/use-upload-queue.ts`, add to `Options`:

```ts
  /** The privacy every file in this batch goes up with. Unset lets the API default. */
  visibility?: 'public' | 'private'
```

Add it to the destructured parameter list, then hold the latest value in a ref beside `onUploadedRef` — for the same reason that ref exists, which is that a row queued under one choice must be sent under the choice in force when its turn comes:

```ts
  const visibilityRef = useRef(visibility)
  useEffect(() => {
    visibilityRef.current = visibility
  })
```

and pass it in `send`:

```ts
    mutateAsync({
      file: row.file,
      visibility: visibilityRef.current,
      signal: controller.signal,
```

- [ ] **Step 6: Run the tests**

Run: `npm test -w apps/dashboard -- upload-queue`
Expected: PASS

Run: `npm test -w apps/dashboard`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add apps/dashboard
git commit -F - <<'MSG'
feat(dashboard): send a visibility with an upload

The API double learns the part, the patch field and the list parameter
in the same commit, because a double that does not know about a field is
a suite that proves the wrong thing about it.

The queue holds the choice in a ref the way it already holds the
onUploaded callback: a row queued under one choice must be sent under
the choice in force when its turn actually comes.

Unset is sent as nothing rather than as "public", so the API's own
default is the only default and the two cannot drift apart.

Co-Authored-By: <the model writing this commit, per your session’s system reminder> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

### Task 12: The visibility control, and the Media page's upload choice

**Files:**
- Create: `apps/dashboard/src/components/media/visibility-toggle.tsx`
- Create: `apps/dashboard/test/media/visibility-toggle.test.tsx`
- Modify: `apps/dashboard/src/routes/_app/p.$project/media.tsx`

**Interfaces:**
- Consumes: `useUploadQueue`'s `visibility` option (Task 11).
- Produces: `type AssetVisibility = 'public' | 'private'` and `VisibilityToggle({ value, onChange, id }: { value: AssetVisibility; onChange: (next: AssetVisibility) => void; id?: string })`, both exported from `src/components/media/visibility-toggle.tsx`. Every later dashboard task imports `AssetVisibility` from there.

- [ ] **Step 1: Write the failing test**

Create `apps/dashboard/test/media/visibility-toggle.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { VisibilityToggle, type AssetVisibility } from '@/components/media/visibility-toggle'

function Harness({ initial = 'public' as AssetVisibility }) {
  const [value, setValue] = useState<AssetVisibility>(initial)
  return <VisibilityToggle value={value} onChange={setValue} id="v" />
}

describe('VisibilityToggle', () => {
  it('reports the chosen visibility', async () => {
    render(<Harness />)
    const select = screen.getByLabelText('Visibility')
    expect(select).toHaveValue('public')
    await userEvent.selectOptions(select, 'private')
    expect(select).toHaveValue('private')
  })

  it('says what each choice means, where it is chosen', async () => {
    render(<Harness />)
    expect(screen.getByRole('status')).toHaveTextContent('Anyone with the link can open this file.')
    await userEvent.selectOptions(screen.getByLabelText('Visibility'), 'private')
    expect(screen.getByRole('status')).toHaveTextContent(
      'This file can only be opened through a link that expires.',
    )
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -w apps/dashboard -- visibility-toggle`
Expected: FAIL — the module does not exist.

- [ ] **Step 3: Write the control**

Create `apps/dashboard/src/components/media/visibility-toggle.tsx`:

```tsx
import { NativeSelect } from '@/components/ui/native-select'

export type AssetVisibility = 'public' | 'private'

/**
 * What each choice means, said where it is made.
 *
 * The private sentence is careful about what it claims. A signed link is a
 * bearer token for as long as it lives, so "only people you share it with" —
 * the sentence a product would like to write here — would promise a per-reader
 * check this system does not make. What is true is that the link expires.
 */
const HELP: Record<AssetVisibility, string> = {
  public: 'Anyone with the link can open this file.',
  private: 'This file can only be opened through a link that expires.',
}

/**
 * Public or private, wherever a file's privacy is chosen: above the grid for a
 * batch about to be uploaded, and on the sheet for one file already here.
 *
 * One control, so the two screens cannot come to describe the same choice in
 * two different sentences — which is what happened to the empty state's
 * "every uploaded file is public" between slice 3 and this one.
 */
export function VisibilityToggle({
  value,
  onChange,
  id = 'visibility',
}: {
  value: AssetVisibility
  onChange: (next: AssetVisibility) => void
  id?: string
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        Visibility
      </label>
      <NativeSelect
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value as AssetVisibility)}
      >
        <option value="public">Public</option>
        <option value="private">Private</option>
      </NativeSelect>
      {/* `status` rather than plain text: switching the select changes what the
          control means, and a sighted reader sees that instantly while a screen
          reader would otherwise be told only that the value changed. */}
      <p role="status" className="text-xs text-muted-foreground">
        {HELP[value]}
      </p>
    </div>
  )
}
```

- [ ] **Step 4: Put it on the Media page**

In `apps/dashboard/src/routes/_app/p.$project/media.tsx`, import it:

```ts
import { VisibilityToggle, type AssetVisibility } from '@/components/media/visibility-toggle'
```

Add the state beside the other filter state:

```ts
  // What the *next* upload goes up as. Not a filter: it describes files that do
  // not exist yet, which is why it sits with the upload button rather than with
  // the search box.
  const [uploadVisibility, setUploadVisibility] = useState<AssetVisibility>('public')
```

Pass it to the queue:

```ts
  const queue = useUploadQueue({ slug: project.slug, visibility: uploadVisibility })
```

Render it in the filter row after `<LayoutToggle …/>`:

```tsx
          <VisibilityToggle
            id="media-upload-visibility"
            value={uploadVisibility}
            onChange={setUploadVisibility}
          />
```

- [ ] **Step 5: Assert it end to end**

Append to `apps/dashboard/test/media/media-page.test.tsx`, following that file's existing imports:

```tsx
it('uploads at the visibility chosen on the page', async () => {
  const seen: string[] = []
  server.use(
    http.post('/api/v1/projects/:project/assets', async ({ request }) => {
      const form = await request.formData()
      seen.push(String(form.get('visibility')))
      return HttpResponse.json(fx.assetView({ visibility: 'private' }), { status: 201 })
    }),
  )

  await renderRoute('/p/acme/media')
  await userEvent.selectOptions(await screen.findByLabelText('Visibility'), 'private')
  await userEvent.upload(
    document.querySelector('input[type="file"]')!,
    new File([pngBytes], 'secret.png', { type: 'image/png' }),
  )
  await waitFor(() => expect(seen).toEqual(['private']))
})
```

If `media-page.test.tsx` already has a helper for driving the hidden file input, use that instead of the `querySelector` above.

- [ ] **Step 6: Run the tests**

Run: `npm test -w apps/dashboard -- visibility-toggle media-page`
Expected: PASS

Run: `npm test -w apps/dashboard`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add apps/dashboard
git commit -F - <<'MSG'
feat(dashboard): choose the visibility a batch uploads at

One control, shared by the page and — next — the sheet, so the two
screens cannot come to describe the same choice in two different
sentences. That is exactly what happened to the empty state's "every
uploaded file is public" between slice 3 and this one.

The private help text claims only what the system delivers: a signed
link is a bearer token for as long as it lives, so "only people you
share it with" would promise a per-reader check that is not made. What
is true is that the link expires.

Co-Authored-By: <the model writing this commit, per your session’s system reminder> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

### Task 13: The sheet edits visibility, and warns before a retraction

**Files:**
- Modify: `apps/dashboard/src/components/media/asset-details-form.tsx`
- Modify: `apps/dashboard/test/media/asset-sheet.test.tsx`

**Interfaces:**
- Consumes: `VisibilityToggle`, `AssetVisibility` (Task 12); the double's `visibility` patch field (Task 11).

- [ ] **Step 1: Write the failing test**

Append to `apps/dashboard/test/media/asset-sheet.test.tsx`, reusing its `openSheet` helper:

```tsx
describe('visibility', () => {
  it('warns before making a public file private, naming what cannot be recalled', async () => {
    await openSheet()
    await userEvent.selectOptions(screen.getByLabelText('Visibility'), 'private')
    expect(screen.getByRole('alert')).toHaveTextContent(
      /link stops working straight away.*cached copies.*up to a year/i,
    )
  })

  it('does not warn going the other way, where nothing is lost', async () => {
    state.assets[0].visibility = 'private'
    await openSheet()
    await userEvent.selectOptions(screen.getByLabelText('Visibility'), 'public')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('does not warn until the choice actually moves', async () => {
    await openSheet()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('saves the new visibility', async () => {
    await openSheet()
    await userEvent.selectOptions(screen.getByLabelText('Visibility'), 'private')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(state.assets[0].visibility).toBe('private'))
  })
})
```

`state` is reset between tests by `resetFixtures()` in `test/setup.ts`, so mutating `state.assets[0]` in the second case does not leak.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -w apps/dashboard -- asset-sheet`
Expected: FAIL — there is no Visibility control on the sheet.

- [ ] **Step 3: Add the field and the warning**

In `apps/dashboard/src/components/media/asset-details-form.tsx`:

Add the imports:

```ts
import { Alert } from '@/components/ui/alert'
import { VisibilityToggle } from './visibility-toggle'
```

Read `apps/dashboard/src/components/ui/alert.tsx` first and use a `variant` it actually defines; if it defines none, drop the prop.

Add the constant above the component:

```tsx
/**
 * What a flip to private cannot undo, said before it is saved rather than
 * discovered afterwards.
 *
 * A public file has been served for a year with `immutable`, so a CDN edge or a
 * browser already holding those bytes may go on serving them for months, and
 * nothing this API does can recall them. The origin does stop answering at
 * once, which is the half that is true — and saying only that half would be the
 * screen making a promise the system does not keep.
 */
const RETRACTION_WARNING =
  'The link stops working straight away, but cached copies — in a CDN, or in ' +
  'someone’s browser — may stay readable for up to a year. Upload a file as ' +
  'private from the start if that matters.'
```

Add `visibility` to the zod schema:

```ts
const schema = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(200, 'Use at most 200 characters.'),
  alt: z.string().max(500, 'Use at most 500 characters.'),
  visibility: z.enum(['public', 'private']),
})
```

Add it to `defaultValues`, to the mutation body and to the success reset:

```ts
    defaultValues: { name: asset.name, alt: asset.alt ?? '', visibility: asset.visibility },
    mutate: (values) =>
      update.mutateAsync({
        id: asset.id,
        body: {
          name: values.name,
          alt: values.alt.trim() === '' ? null : values.alt,
          visibility: values.visibility,
        },
      }),
    onSuccess: (saved) => {
      form.reset({ name: saved.name, alt: saved.alt ?? '', visibility: saved.visibility })
    },
```

Render the field and the warning after the alt field and before the Save button. `VisibilityToggle` renders its own `<label>`, so this `Field` is given no `label` — two labels for one control is worse than none:

```tsx
      <Field control={form.control} name="visibility">
        {(field) => (
          <VisibilityToggle id={field.name} value={field.value} onChange={field.onChange} />
        )}
      </Field>
      {asset.visibility === 'public' && form.watch('visibility') === 'private' ? (
        <Alert role="alert">{RETRACTION_WARNING}</Alert>
      ) : null}
```

If `Field` requires a `label` prop, pass the empty string and let the toggle own the labelling, or render the toggle outside `Field` and wire it with `form.watch`/`form.setValue` — whichever the surrounding forms already do for a control that labels itself.

- [ ] **Step 4: Run the tests**

Run: `npm test -w apps/dashboard -- asset-sheet`
Expected: PASS

Run: `npm test -w apps/dashboard`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add apps/dashboard
git commit -F - <<'MSG'
feat(dashboard): edit a file's visibility, and warn before retracting one

The warning appears only going public to private, because that is the
only direction with something that cannot be undone: a public file has
been served for a year with immutable, so an edge or a browser already
holding those bytes may go on serving them for months.

It says both halves — the link stops working straight away, and cached
copies may not — because saying only the first would be the screen
making a promise the system does not keep.

Co-Authored-By: <the model writing this commit, per your session’s system reminder> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

### Task 14: The badge, the filter, and the sentence that is now false

**Files:**
- Modify: `apps/dashboard/src/components/media/asset-meta.ts`
- Modify: `apps/dashboard/src/components/media/asset-tile.tsx`
- Modify: `apps/dashboard/src/components/media/asset-table.tsx`
- Modify: `apps/dashboard/src/components/media/asset-picker.tsx`
- Modify: `apps/dashboard/src/routes/_app/p.$project/media.tsx`
- Modify: `apps/dashboard/test/media/media-page.test.tsx`
- Modify: `apps/dashboard/test/media/asset-picker.test.tsx`

**Interfaces:**
- Consumes: `AssetVisibility` (Task 12); the double's `visibility` list parameter (Task 11).
- Produces: `PrivateBadge({ asset }: { asset: AssetView })` exported from `asset-tile.tsx`; `isPrivate(asset)` from `asset-meta.ts`; `assetMeta` names a private file; `noMatchDescription(q, type, visibility?)` takes a third argument.

**Three places draw a file, not one.** `AssetTile` is the grid's button; `asset-picker.tsx:430` builds its own option out of `TILE_FRAME` + `AssetThumb` + `assetMeta` rather than reusing `AssetTile`; `asset-table.tsx` is a row of cells. The badge is written once and rendered in the first two; the table shows it beside the name in its own cell. All three get the word through `assetMeta` or through a cell, so none of them is silent to a screen reader.

- [ ] **Step 1: Write the failing test**

Append to `apps/dashboard/test/media/media-page.test.tsx`:

```tsx
describe('visibility', () => {
  it('badges a private file and leaves a public one unbadged', async () => {
    state.assets[0].visibility = 'private'
    await renderRoute('/p/acme/media')
    const tile = await screen.findByRole('button', { name: 'dot.png' })
    expect(within(tile).getByText('Private')).toBeInTheDocument()
    // And in the description, or a screen reader hears every file the same.
    expect(tile).toHaveAccessibleDescription(/Private/)
  })

  it('filters the listing by visibility', async () => {
    state.assets[0].visibility = 'private'
    await renderRoute('/p/acme/media')
    await userEvent.selectOptions(await screen.findByLabelText('Show'), 'private')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'dot.png' })).toBeInTheDocument(),
    )
    await userEvent.selectOptions(screen.getByLabelText('Show'), 'public')
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'dot.png' })).not.toBeInTheDocument(),
    )
  })

  it('no longer claims every file is public', async () => {
    state.assets = []
    state.assetBytes = 0
    await renderRoute('/p/acme/media')
    expect(
      await screen.findByText(/Files are public by default/),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Every uploaded file is public/)).not.toBeInTheDocument()
  })
})
```

The filter's label is **`Show`**, not `Visibility`: the page already carries a `Visibility` label for the upload choice added in Task 12, and two controls with one label is an ambiguous `getByLabelText` and a worse screen for the same reason.

Then append to `apps/dashboard/test/media/asset-picker.test.tsx`, reusing whatever helper that file already has for opening the dialog:

```tsx
it('badges a private file in the picker too', async () => {
  state.assets[0].visibility = 'private'
  await openPicker()
  const option = await screen.findByRole('option', { name: /dot\.png/ })
  expect(within(option).getByText('Private')).toBeInTheDocument()
})
```

If the picker's options are not exposed with `role="option"`, use the query that file already uses to reach one rather than changing the component's semantics for a test.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -w apps/dashboard -- media-page asset-picker`
Expected: FAIL — no badge anywhere, no `Show` control, and the old sentence is still there.

- [ ] **Step 3: Name a private file in the meta line**

In `apps/dashboard/src/components/media/asset-meta.ts`:

```ts
/**
 * `471 KB · 2400 × 1350`, or the size alone for a file with no dimensions —
 * and `· Private` where it applies.
 *
 * The badge on the tile is a picture, and the tile is described by this string:
 * without the word here a screen reader hears every file the same.
 */
export function assetMeta(asset: AssetView): string {
  const size = formatBytes(asset.size)
  const measured =
    asset.width !== null && asset.height !== null
      ? `${size} · ${asset.width} × ${asset.height}`
      : size
  return asset.visibility === 'private' ? `${measured} · Private` : measured
}

/**
 * Whether a file wears a badge. Only private does: public is the norm, and a
 * badge on every row is a badge that says nothing.
 */
export function isPrivate(asset: AssetView): boolean {
  return asset.visibility === 'private'
}
```

Extend `noMatchDescription` so the "nothing matches" sentence stays true when this filter is the one that emptied the page:

```ts
export function noMatchDescription(
  q: string,
  type: TypeFilter,
  visibility: 'all' | 'public' | 'private' = 'all',
): string {
  const called = q ? ` called “${q}”` : ''
  const ofType = type === 'all' ? '' : ' of that type'
  const privacy = visibility === 'all' ? '' : ` that is ${visibility}`
  return `Nothing here is${called}${ofType}${privacy}.`
}
```

- [ ] **Step 4: Draw the badge, once, in all three places that draw a file**

In `apps/dashboard/src/components/media/asset-tile.tsx`, import `Badge` from `@/components/ui/badge` and `isPrivate` from `./asset-meta`, and export the badge beside `AssetThumb` and `TILE_FRAME` — this module is already where the picker takes its tile chrome from, so putting it anywhere else would be a second import path for one piece of chrome:

```tsx
/**
 * The corner mark on a private file, for the two surfaces that draw a file as
 * a picture card. Nothing marks a public one: public is the norm, and a badge
 * on every card is a badge that says nothing.
 *
 * Positioned absolutely, so whatever renders it owns a `relative` box — and it
 * is never the accessible name of anything: the word reaches assistive
 * technology through `assetMeta`, and a second copy here would announce every
 * private file twice.
 */
export function PrivateBadge({ asset }: { asset: AssetView }) {
  if (!isPrivate(asset)) return null
  return (
    <Badge variant="secondary" className="absolute right-1.5 top-1.5">
      Private
    </Badge>
  )
}
```

Read `apps/dashboard/src/components/ui/badge.tsx` and use a `variant` it actually defines; if it defines none, drop the prop.

In `AssetTile`, make the thumbnail box `relative` and render it:

```tsx
      <div className="relative aspect-[4/3] w-full overflow-hidden rounded-lg bg-muted">
        <AssetThumb asset={asset} />
        <PrivateBadge asset={asset} />
      </div>
```

In `apps/dashboard/src/components/media/asset-picker.tsx`, add `PrivateBadge` to the existing import from `./asset-tile` and do the same to the box that wraps `AssetThumb` at line 441 — add `relative` to its class list and render `<PrivateBadge asset={asset} />` after the thumb. The picker already calls `assetMeta(asset)` at line 447, so the word is in its description with no further change.

In `apps/dashboard/src/components/media/asset-table.tsx`, the row is cells rather than a card, so there is nothing absolute to position against and nothing describes a row as a whole. Render the badge inline in the name cell, immediately after `{asset.name}`, with the absolute positioning dropped:

```tsx
                    {asset.name}
                    {isPrivate(asset) ? (
                      <Badge variant="secondary" className="ml-2">
                        Private
                      </Badge>
                    ) : null}
```

Here the badge *is* the only place the word appears, which is right: a table row is read cell by cell, so the text in the cell is what a screen reader reaches.

- [ ] **Step 5: Add the filter**

In `media.tsx`, add the state:

```ts
  // A filter over what is already here, unlike `uploadVisibility` above, which
  // describes files that do not exist yet. Labelled "Show" for that reason:
  // one screen, two different questions about the same word.
  const [shown, setShown] = useState<'all' | AssetVisibility>('all')
```

Pass it to the query:

```ts
  const assets = useAssets(project.slug, {
    ...(deferredQ ? { q: deferredQ } : {}),
    ...(mime ? { mime: [mime] } : {}),
    ...(shown === 'all' ? {} : { visibility: shown }),
  })
```

Count it as a filter, so the "no matches" state and the Clear-filters button account for it:

```ts
  const filtered = deferredQ !== '' || type !== 'all' || shown !== 'all'
```

and reset it wherever that button resets `q` and `type`.

Render it beside the Type select, copying that block's shape exactly:

```tsx
          <div className="flex flex-col gap-1">
            <label htmlFor="media-shown" className="text-xs font-medium text-muted-foreground">
              Show
            </label>
            <NativeSelect
              id="media-shown"
              value={shown}
              onChange={(event) => setShown(event.target.value as 'all' | AssetVisibility)}
            >
              <option value="all">All files</option>
              <option value="public">Public</option>
              <option value="private">Private</option>
            </NativeSelect>
          </div>
```

Pass the third argument at both `noMatchDescription` call sites — the Media page (`shown`) and the picker (which has no such filter, so `'all'`, or simply leave the call as it is since the parameter defaults).

- [ ] **Step 6: Replace the sentence that is now false**

Two places in shipped source say *"Every uploaded file is public to anyone with its link."* Both become:

```
Files are public by default — anyone with the link can open one. Make a file private to serve it only through a link that expires.
```

- `apps/dashboard/src/routes/_app/p.$project/media.tsx:238`, the empty state's `description`, replacing that final sentence and keeping "Upload images, PDFs and other files here, then place them in documents from the editor." in front of it.
- `apps/dashboard/src/components/media/asset-picker.tsx:375`.

Then run:

```bash
grep -rn "public to anyone with its link" apps/dashboard/src apps/dashboard/test apps/dashboard/e2e
```

and fix anything left, including a Playwright spec that asserts it. **Do not** touch the two files under `docs/superpowers/plans/` that quote it: those are a record of what was built in slice 3, not live copy.

- [ ] **Step 7: Run the tests**

Run: `npm test -w apps/dashboard -- media-page asset-picker`
Expected: PASS

Run: `npm test -w apps/dashboard`
Expected: PASS

Run: `npm run lint`
Expected: PASS

- [ ] **Step 8: Commit**

```bash
git add apps/dashboard
git commit -F - <<'MSG'
feat(dashboard): badge, filter and describe a private file

Only private wears a badge: public is the norm, and a badge on every row
is a badge that says nothing. The word also goes into the tile's
description, because the tile is labelled by its name and described by
its meta line — without it a screen reader hears every file the same.

The filter is labelled "Show" rather than "Visibility": the page already
has a Visibility control for what the next upload goes up as, and one
word for two different questions is an ambiguous label and a worse
screen.

The empty state has claimed since slice 3 that every uploaded file is
public to anyone with its link. That is no longer true, so it is replaced
everywhere it appears in shipped source — but not in the plan documents
that quote it, which record what was built then.

Co-Authored-By: <the model writing this commit, per your session’s system reminder> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---


---

### Task 15: The dashboard can grant `assets:private` on a delivery key

**Added mid-execution (ruling T7-A), because the plan had no task for it.** Task 7 put `assets:private` in the API, but the dashboard keeps its *own* hand-maintained scope list and **hardcodes** a delivery key's scopes to `['content:read']` in three places. Without this task the scope is ungrantable from the only UI that mints keys, and the branch's headline capability — a gated site opting one key in — is reachable only by calling the API by hand.

**Files:**
- Modify: `apps/dashboard/src/api/hooks/keys.ts`
- Modify: `apps/dashboard/src/components/settings/new-key-form.tsx`
- Modify: `apps/dashboard/test/settings/keys.test.tsx`

**Interfaces:**
- Consumes: `assets:private` in the regenerated `schema.d.ts` (Task 10), and the API rule from Task 7 that a delivery key may hold `content:read` and `assets:private` and nothing else.
- Produces: `CLI_SCOPES` exported from `api/hooks/keys.ts` — the scopes a CLI key's checkbox list offers.

- [ ] **Step 1: Write the failing test**

Append to `apps/dashboard/test/settings/keys.test.tsx`, following that file's existing helpers for opening the new-key form:

```tsx
describe('assets:private', () => {
  it('is offered on a delivery key, unticked, and is sent only when ticked', async () => {
    const bodies: unknown[] = []
    server.use(
      http.post('/api/v1/projects/:project/keys', async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json(fx.mintedKey(), { status: 201 })
      }),
    )

    await openNewKeyForm()
    await userEvent.selectOptions(screen.getByLabelText('Kind'), 'delivery')

    const optIn = screen.getByRole('checkbox', { name: /assets:private/ })
    expect(optIn).not.toBeChecked()

    await userEvent.type(screen.getByLabelText('Name'), 'Gated site')
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }))
    await waitFor(() => expect(bodies).toHaveLength(1))
    expect((bodies[0] as { scopes: string[] }).scopes).toEqual(['content:read'])

    await openNewKeyForm()
    await userEvent.selectOptions(screen.getByLabelText('Kind'), 'delivery')
    await userEvent.type(screen.getByLabelText('Name'), 'Gated site 2')
    await userEvent.click(screen.getByRole('checkbox', { name: /assets:private/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }))
    await waitFor(() => expect(bodies).toHaveLength(2))
    expect((bodies[1] as { scopes: string[] }).scopes).toEqual(['content:read', 'assets:private'])
  })

  it('is not offered on a CLI key, where it grants nothing', async () => {
    await openNewKeyForm()
    expect(screen.getByLabelText('Kind')).toHaveValue('cli')
    expect(screen.queryByRole('checkbox', { name: /assets:private/ })).not.toBeInTheDocument()
  })

  it('does not survive switching a delivery key back to CLI', async () => {
    await openNewKeyForm()
    await userEvent.selectOptions(screen.getByLabelText('Kind'), 'delivery')
    await userEvent.click(screen.getByRole('checkbox', { name: /assets:private/ }))
    await userEvent.selectOptions(screen.getByLabelText('Kind'), 'cli')
    await userEvent.selectOptions(screen.getByLabelText('Kind'), 'delivery')
    expect(screen.getByRole('checkbox', { name: /assets:private/ })).not.toBeChecked()
  })
})
```

Use the field labels, the submit button's name and the form-opening helper that this suite already uses — read the top of the file first and match them rather than the guesses above.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -w apps/dashboard -- keys`
Expected: FAIL — there is no `assets:private` checkbox.

- [ ] **Step 3: Split the scope lists**

In `apps/dashboard/src/api/hooks/keys.ts`, the hand-maintained list currently serves two different questions. Separate them:

```ts
/** Every scope the API knows. Mirrors `SCOPES` in the API's `keys/scopes.ts`. */
export const SCOPES = ['content:read', 'content:write', 'content:publish', 'assets:private'] as const

/**
 * The scopes a CLI key's checkbox list offers.
 *
 * `assets:private` is deliberately absent: it decides whether *delivery* hands
 * back signed URLs for private assets, and grants a CLI key nothing at all. A
 * checkbox that does nothing is worse than no checkbox.
 */
export const CLI_SCOPES = ['content:read', 'content:write', 'content:publish'] as const
```

- [ ] **Step 4: Offer it on a delivery key, and send it only when ticked**

In `apps/dashboard/src/components/settings/new-key-form.tsx`:

Change the CLI checkbox list to map `CLI_SCOPES` instead of `SCOPES` (both the `.map` and the `SCOPES.filter(...)` rebuild inside `onChange`), importing `CLI_SCOPES` alongside `SCOPES`. The zod schema stays `z.array(z.enum(SCOPES))`, so the field can still carry `assets:private`.

In the transform, stop hardcoding and let the opt-in through — `content:read` is still always present, so the payload cannot lose it:

```ts
    // A delivery key always reads, and reads nothing else unless somebody
    // deliberately ticks `assets:private` — the one scope that decides whether
    // delivery hands this key signed URLs for private files.
    scopes:
      values.kind === 'delivery'
        ? values.scopes.includes('assets:private')
          ? ['content:read', 'assets:private']
          : ['content:read']
        : values.scopes,
```

In the `kind === 'delivery'` branch of the markup, add the opt-in below the locked `content:read` row, inside the same `FieldSet`:

```tsx
          <Controller
            control={form.control}
            name="scopes"
            render={({ field }) => (
              <label className="flex items-center gap-2 font-mono text-sm">
                <input
                  type="checkbox"
                  checked={field.value.includes('assets:private')}
                  onChange={(event) =>
                    field.onChange(
                      event.target.checked ? ['content:read', 'assets:private'] : ['content:read'],
                    )
                  }
                  onBlur={field.onBlur}
                />
                assets:private
              </label>
            )}
          />
```

and a sentence under the fieldset saying what ticking it means, in the file's own voice — something that carries the real trade: with it, this key can read the project's private files; a delivery key ships inside a website where anyone can read it out of the bundle, so tick it only for a key whose reach you are content with.

The existing reset to `['content:read']` when the kind changes (already in the file) is what makes the third test pass; confirm it still runs rather than adding a second reset.

- [ ] **Step 5: Run the tests**

Run: `npm test -w apps/dashboard -- keys`
Expected: PASS

Run: `npm test -w apps/dashboard`
Expected: PASS

Run: `npm run lint`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add apps/dashboard
git commit -F - <<'MSG'
feat(dashboard): let a delivery key opt in to assets:private

The scope existed in the API but not in the only UI that mints keys: the
dashboard kept its own scope list and hardcoded a delivery key's scopes
to content:read in three places, so the branch's headline capability — a
gated site opting one key in — was reachable only by calling the API by
hand.

Unticked by default, and offered only on a delivery key: the scope
decides whether delivery hands back signed URLs for private files and
grants a CLI key nothing, and a checkbox that does nothing is worse than
no checkbox.

Co-Authored-By: <the model writing this commit, per your session's system reminder> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

## Final verification

Run these in order from the repo root, after Task 13. Every one must pass before the branch is offered for merge.

- [ ] `docker compose up -d` — Mongo, Redis, MinIO
- [ ] `npm run lint`
- [ ] `npm test -w apps/api`
- [ ] `npm test -w apps/dashboard`
- [ ] `npm run openapi && git diff --exit-code openapi.json` — proves the committed document is current
- [ ] `npm run api:types && git diff --exit-code apps/dashboard/src/api/schema.d.ts`
- [ ] `npm run build`

Then walk the spec's §14 by hand against a dev server with `ASSET_BACKEND=s3` pointed at the compose MinIO:

- [ ] Upload a file with `visibility=private`; its plain URL is 404 with `Cache-Control: no-store`, and the `url` from the response is 200 with `private, max-age=…`
- [ ] That URL with `?w=640&f=webp` is a 640-pixel WebP
- [ ] A token signed for a past window is 404
- [ ] A delivery key without `assets:private` resolving a document that points at the file gets `url: null` with `alt`, `width`, `height`, `variants` and `visibility` intact; the same key granted the scope gets a signed URL; neither is served the other's cached payload
- [ ] The Media page shows the file with a `Private` badge and renders its thumbnail; flipping it to public shows no warning, flipping back shows the caveat
- [ ] Every asset uploaded before this branch is still `public` and still served at its unsigned URL
- [ ] A delivery key can be minted from the dashboard with `assets:private` ticked, and one minted without it does not carry the scope
