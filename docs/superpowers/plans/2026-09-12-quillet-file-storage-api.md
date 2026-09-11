# Quillet File Storage — API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything server-side in the file storage design: project-scoped immutable assets in Mongo behind one `AssetStore` interface with a `disk` and an `s3` adapter, a streaming multipart upload that sniffs, caps, dedups, quotas and strips raster metadata, the management routes under `/projects/:project/assets`, `{ "$asset": id }` extracted on save into `documents.assets[]` with `in_use` guards and schema target checks, `Asset`/`ResolvedAsset` in the generated types, the keyless public bytes route `GET /d/v1/{project}/assets/{id}` with immutable caching, ranges and on-demand `sharp` variants, `$asset` inlined on delivery with `_meta.assets` and invalidated through `ASSET_CHANGED`, and the compose, chart, image and docs that carry it — all in `apps/api` (plus `docker-compose.yml`, `charts/quillet`, `scripts/`, `README.md`). The dashboard half (spec §9) is a separate plan; this one hands it `AssetView`, `ProjectView.limits`, the multipart contract, the 422/413/409/429 shapes and the regenerated `schema.d.ts`.

**Architecture:** A new `assets` module owns the `Asset` model, the store adapter (chosen once at boot by `ASSET_BACKEND`, injected as `ASSET_STORE`, `check()`ed before the process listens), the upload pipeline (busboy → temp file → `file-type` sniff / SVG scan → `sharp` probe and strip → sha256 dedup → atomic quota reservation on `projects.assetBytes` → `put` → `insertOne`), the metadata routes and the variant generator (allow-listed widths and formats, a Redis `SET NX` transform lock, cached under variant keys). `documents` gains `assets: string[]` filled by a pure walker (`asset-references.ts`, the twin of `references.ts`) on every save; the delete guard and the references route read it project-wide. Delivery gets a second controller under `d/v1/:project/assets` with no key guard, and the resolver runs one asset pass over the fully inlined root body so every `{ "$asset" }` at every depth becomes an `InlinedAsset` and `_meta.assets` names it. Bytes are the API's alone: a CDN fronts the API (`ASSET_PUBLIC_URL`), never the bucket.

**Tech Stack:** NestJS 12 (Express 5), Mongoose 9, ioredis 6, zod 4, ajv 8, Jest 30 + supertest (existing harness: `test/helpers/factory.ts`, `withTestApp`, one shared mongod, Redis db per worker on 6381), Node 26, TypeScript 6.0.3. New: `sharp` 0.35.4, `@aws-sdk/client-s3` 3.1131.0, `file-type` 22.1.0, `busboy` 1.6.0 + `@types/busboy` 1.5.4 (each re-checked with `npm view <pkg> version` at install). MinIO from `docker-compose.yml` for the S3 contract run.

**Spec:** `docs/superpowers/specs/2026-09-12-quillet-file-storage-design.md` (binding) over `2026-09-11-quillet-components-design.md` (slice 2) and `2026-09-09-quillet-cms-design.md` (v1). Rulings from earlier plans in `docs/superpowers/plans/*-rulings.md` apply where they touch this work — in particular: `documentFilter`/`identityOf`/`SLUG_PATTERN`/`CONTENT_HASH_PATTERN` have single homes; 422 `fields` use dotted request paths and `_form` for the body as a whole; `If-Match` is the only conditional on writes; `SCHEMA_CHANGED`/`PUBLISH_CHANGED`/`FOLDER_SETTINGS_CHANGED` are raised post-commit with `emitAsync`; `in_use` is one code, one shape per surface; every response carries `x-request-id`.

## Global Constraints

- **Repo/branch:** `~/projects/Quillet/quillet-cms`, branch `feat/file-storage-api` from `main`. Never push. Merge locally when the final review is clean (standing authorisation).
- **Node 26** (`source ~/.nvm/nvm.sh && nvm use 26`); **TypeScript 6.0.3**; `docker compose up -d` (Mongo replica set on 27017, Redis on **6381**, and from Task 2 MinIO on 9000/9001).
- **Dependencies, at the versions the spec verified and re-checked at install:** `sharp` 0.35.4 (Node ≥ 20.9), `@aws-sdk/client-s3` 3.1131.0, `file-type` 22.1.0 (Node ≥ 22, ESM-only), `busboy` 1.6.0 + `@types/busboy` 1.5.4 — `npm view <pkg> version` before `npm i`, never recalled. **Nothing else is added**: no `multer`, no `@aws-sdk/lib-storage`, no `bytes`, no `@testcontainers/minio`, no SVG sanitiser.
- **Suites:** `npm test -w apps/api` (Jest; 751+ tests at base and it stays green), `npm run lint`, `npm run openapi` regenerating `openapi.json` **committed with every contract change** (the drift test is byte-for-byte), `npm run api:types` for `apps/dashboard/src/api/schema.d.ts` in the last task. **Never two Jest runs at once** — each worker owns a Redis database and a parallel run would flush another's.
- **MinIO only, never a real bucket:** the S3 adapter's e2e runs against the compose `minio` service behind `TEST_S3_ENDPOINT`, and skips with one visible log line when it is unset.
- **Error envelopes:** 422 `validation_failed` with `fields` keyed by dotted request path (`file`, `alt`, `name`, `mime`, `cursor`, `w`, `f`, `content.<path>`, `_form`); 413 `payload_too_large`; 409 `quota_exceeded { usedBytes, quotaBytes }`; 409 `in_use { usedBy: [{ env, key, locale }] }`; 429 `rate_limited` with `Retry-After`; 503 `unavailable` for a store that has gone away; 404 `not_found` `No such asset.` on the management API and `Not found.` with `Cache-Control: no-store` on delivery. Messages are sentences a person reads; every sentence quoted in the spec is the copy.
- **Grammar and copy pinned by the spec:** asset id `^[a-z2-7]{26}$`; key layout `{projectId}/{assetId}/original` and `{projectId}/{assetId}/w{width}.{format}`; names NFC, basename over `/` and `\`, no control characters, whitespace collapsed, ≤ 200, `upload<ext>` when empty; `alt` ≤ 500; default allow-list `image/jpeg, image/png, image/gif, image/webp, image/avif, image/svg+xml, application/pdf, video/mp4, video/webm, audio/mpeg, font/woff2`; 50 megapixels; formats `webp, avif, jpeg, png`; widths `320,640,960,1280,1920,2560`; 500 assets per delivery answer; 50 referrers in a 409, 200 on the references route; `assets` reserved as an environment key; `asset` and `resolved-asset` reserved as schema names.
- **Fixtures** live under `apps/api/test/fixtures/assets/` — `wide.png`, `pixel.png`, `noise.jpg`, `photo.jpg`, `rotated.jpg`, `still.gif`, `animated.gif`, `sample.pdf`, `renamed.png`, `unknown.bin`, `clean.svg`, `scripted.svg` — generated by the committed `generate.mjs` (Task 3) and committed as bytes: nothing in a test draws an image at run time.
- **Prettier** `{ semi: false, singleQuote: true, printWidth: 100, trailingComma: 'all' }`; comment voice matches the surrounding code (short "why" docblocks).
- **Commits:** conventional prefix, imperative subject, a why-body; **no AI/Claude attribution or session trailers — ever.** Spec paragraphs amended in the same commit as the code they describe.

---

## File Structure

```
apps/api/src/assets/
  assets.module.ts              Asset model + Document/Project/Environment models (forFeature), ASSET_STORE, AssetsService,
                                VariantsService, AssetUrls, AssetsController; boot check in onApplicationBootstrap
  schemas/asset.schema.ts       Asset (string _id), indexes (projectId,sha256) unique, (projectId,createdAt,_id), (projectId,mime,createdAt,_id)
  asset-id.ts                   ASSET_ID_PATTERN, newAssetId(), isAssetId()
  asset-name.ts                 normaliseAssetName(raw, mime), extensionFor(mime), MAX_NAME_LENGTH, MAX_ALT_LENGTH
  store/asset-store.ts          AssetStore, StoredObject, ASSET_STORE token, originalKey/variantKey/assetPrefix
  store/disk.store.ts           DiskAssetStore (root check, tmp+rename, check() probe)
  store/s3.store.ts             S3AssetStore (PutObject/GetObject+Range/HeadObject/ListObjectsV2+DeleteObjects/HeadBucket)
  store/store.provider.ts       assetStoreProvider: ASSET_BACKEND → adapter
  assets.events.ts              ASSET_CHANGED, AssetChangedEvent { projectId, assetId }
  upload-reader.ts              readUpload(req, maxBytes): busboy → temp file + sha256 in flight; 413/422 outcomes
  sniff.ts                      sniffMime(path) via file-type; looksLikeSvg(text)
  svg-scanner.ts                scanSvg(text): rule | null; UNSAFE_SVG
  image-probe.ts                probeImage(path), stripRaster(path, mime), MAX_PIXELS, RASTER_MIMES, isRaster()
  assets.service.ts             upload / list / byId / byIds / patch / remove / references (+ quota counter, dedup race)
  asset-urls.ts                 AssetUrls.urlOf(projectSlug, id) from ASSET_PUBLIC_URL || BASE_URL
  views.ts / views.schema.ts    AssetView, AssetPage, AssetUsage, InlinedAsset, AssetReferenceUse, AssetReferencesView, variantsOf()
  inputs.ts                     list query (q, mime[], limit, cursor), patch body, cursor codec, MIME_FILTER_PATTERN
  assets.controller.ts          POST/GET/GET:id/PATCH:id/DELETE:id/GET:id/references under api/v1/projects/:project/assets
  upload-rate-limit.guard.ts    AssetUploadRateLimitGuard = RateLimitGuard.with(per actor)
  asset-references.ts           isAssetReference, collectAssetReferences, assetIdsOf, assetPropertiesOf, AssetProperty, messages
  variants.service.ts           VariantsService: effective width, store lookup, Redis lock, sharp transform, bounded queue
apps/api/src/delivery/
  asset-delivery.controller.ts  GET/HEAD d/v1/:project/assets/:id (no guards), registered before DeliveryController
  asset-headers.ts              parseRange(), dispositionFor(), ASSET_CACHE_CONTROL, SVG_CSP
  delivery-cache.service.ts     + invalidateAssetReferrers(projectId, assetId); purgeKeys() extracted from invalidateReferrers
  delivery-invalidation.listener.ts + @OnEvent(ASSET_CHANGED)
  views.schema.ts               ResolvedMeta + assets[], assetsTruncated; ResolvedAssetReference; InlinedAsset registered
apps/api/src/documents/
  schemas/document.schema.ts    + assets: string[]; index { projectId: 1, assets: 1 }
  documents.service.ts          writeInSession: assertAssets() → document.assets
  resolver.service.ts           resolve(): one asset pass over the root body; ResolveContext + projectSlug; _meta.assets
  resolved.ts                   ResolvedAssetReference, MAX_INLINED_ASSETS = 500, ResolvedMeta.assets/assetsTruncated
apps/api/src/schemas/
  x-quillet.ts                  widget image|file, accept[], maxBytes; ACCEPT_PATTERN; new messages
  meta-validation.ts            widget image|file needs type object; accept/maxBytes need the widget; ref xor widget
  references.ts                 markedPropertiesOf() generalised from referencePropertiesOf()
  schemas.service.ts            assetProperties(ctx, name, mode, options); SchemaBatchCache.assets
  schema-key.ts                 RESERVED_SCHEMA_NAMES + 'asset', 'resolved-asset'
  types.generator.ts            ResolvedAsset/Asset declarations; widget image|file → tsType 'Asset'
apps/api/src/projects/
  schemas/project.schema.ts     + assetBytes: number
  views.ts / views.schema.ts    + limits: { assetMaxBytes }; toProjectView(project, role, limits)
  projects.controller.ts        passes limits from ConfigService
apps/api/src/environments/environments.controller.ts   RESERVED_ENVIRONMENT_KEYS = ['assets']
apps/api/src/common/bytes.ts    parseByteSize(), formatBytes()
apps/api/src/common/errors/{asset-in-use.ts, quota-exceeded.ts, storage-unavailable.ts}
apps/api/src/common/errors/field-error.ts   zodToFields: unrecognized_keys → one entry per key
apps/api/src/auth/guards/rate-limit.guard.ts   Retry-After on the 429
apps/api/src/config/config.schema.ts   ASSET_* variables, AssetConfig, superRefine for the s3 group
apps/api/src/openapi/{components.ts, errors.ts, parameters.ts, tags.ts, api-route.decorator.ts}   assets views, envelopes, `id` param, `assets` tag, `consumes`
apps/api/src/app.module.ts      AssetsModule before DeliveryModule
apps/api/scripts/migrate.ts     warnReservedEnvironments()
apps/api/test/                  assets.e2e-spec.ts, assets-delivery.e2e-spec.ts, assets-references.e2e-spec.ts, store.contract.spec.ts,
                                asset-id.spec.ts, asset-name.spec.ts, bytes.spec.ts, svg-scanner.spec.ts, asset-references.spec.ts,
                                disk-store.spec.ts, variants.spec.ts, fixtures/assets/{generate.mjs, …}; setup.ts (ASSET_* harness env,
                                temp root per boot); config.spec.ts, env-example.spec.ts, migrate.spec.ts, openapi.spec.ts, views.e2e-spec.ts,
                                types.spec.ts, meta-validation.spec.ts, field-error.spec.ts, dashboard-static.e2e-spec.ts, projects.e2e-spec.ts (cases)
docker-compose.yml              minio + minio-init
charts/quillet/                 values.yaml, values.schema.json, templates/{_helpers.tpl, deployment.yaml, pvc.yaml, ingress.yaml, NOTES.txt}, README.md
scripts/image-smoke.sh          upload a PNG, fetch a webp variant
scripts/chart-check.sh          assets assertions
.env.example, turbo.json, README.md, docs/superpowers/specs/2026-09-12-quillet-file-storage-design.md
```

---

### Task 1: Data model, configuration, the store interface and the `disk` adapter

**Files:**
- Create: `apps/api/src/assets/{assets.module.ts, asset-id.ts, assets.events.ts}`, `apps/api/src/assets/schemas/asset.schema.ts`, `apps/api/src/assets/store/{asset-store.ts, disk.store.ts, store.provider.ts}`, `apps/api/src/common/bytes.ts`
- Modify: `apps/api/package.json` (deps), `apps/api/src/config/config.schema.ts`, `apps/api/src/projects/schemas/project.schema.ts` (`assetBytes`), `apps/api/src/documents/schemas/document.schema.ts` (`assets[]` + index), `apps/api/src/app.module.ts`, `.env.example`, `turbo.json`, `apps/api/test/setup.ts` (harness env + temp root)
- Test: `apps/api/test/{asset-id.spec.ts, bytes.spec.ts, disk-store.spec.ts, config.spec.ts, env-example.spec.ts, migrate.spec.ts}`

**Interfaces:**
- Produces: `ASSET_ID_PATTERN = /^[a-z2-7]{26}$/`, `newAssetId(): string`, `isAssetId(value: unknown): value is string`; `parseByteSize(text: string): number | null` (`25mb` → 26214400; `b/kb/mb/gb/tb`, 1024-based, a bare integer is bytes), `formatBytes(n: number): string` (`26214400` → `25 MB`, `5261334938` → `4.9 GB`); `AssetStore`, `StoredObject`, `ASSET_STORE` (a `Symbol`), `originalKey(projectId, assetId)`, `variantKey(projectId, assetId, width, format)`, `assetPrefix(projectId, assetId)`; `DiskAssetStore`; `AssetConfig` on `AppConfig.assets` with `backend, diskRoot, s3: { endpoint, region, bucket, accessKeyId, secretAccessKey, forcePathStyle, prefix } | null, publicUrl: string | null, maxBytes, projectQuotaBytes, mimeAllowlist: string[], imageWidths: number[], uploadRateLimit, uploadRateLimitWindowMs`; `Asset` model (`_id: string`); `Document.assets: string[]`; `Project.assetBytes: number`; `ASSET_CHANGED = 'asset.changed'`, `AssetChangedEvent { projectId: string; assetId: string }`.

- [ ] **Step 1: Install the dependencies at their verified versions**

```bash
cd ~/projects/Quillet/quillet-cms && git checkout -b feat/file-storage-api
source ~/.nvm/nvm.sh && nvm use 26
for p in sharp @aws-sdk/client-s3 file-type busboy @types/busboy; do echo "$p $(npm view $p version)"; done
# Expected: sharp 0.35.4, @aws-sdk/client-s3 3.1131.0, file-type 22.1.0, busboy 1.6.0, @types/busboy 1.5.4.
# If the registry has moved past one of them, record the new number in this plan's header and the spec's version line.
npm i -w apps/api sharp@0.35.4 @aws-sdk/client-s3@3.1131.0 file-type@22.1.0 busboy@1.6.0
npm i -w apps/api -D @types/busboy@1.5.4
```

`file-type` is ESM-only. The API compiles to CommonJS under `module: nodenext`, which TypeScript 6 accepts for an ESM target (Node's `require(esm)`), and Jest 30.5's runtime has `requireEsmModule`, so a static `import { fileTypeFromBuffer } from 'file-type'` is expected to work in `src` and under the suite. Confirm with a one-line spike (`node -e "require('file-type')"` from `apps/api`, then the first test in Task 3 that imports `sniff.ts`); if either refuses (`ERR_REQUIRE_ASYNC_MODULE`), switch `sniff.ts` to a memoised `await import('file-type')` and record the ruling — the same shape as components R3 for ajv.

- [ ] **Step 2: Failing unit tests**

`apps/api/test/asset-id.spec.ts`:
```ts
import { ASSET_ID_PATTERN, isAssetId, newAssetId } from '../src/assets/asset-id'

describe('asset ids', () => {
  it('are 26 lowercase base32 characters, and never look like anything else', () => {
    for (let n = 0; n < 200; n++) {
      const id = newAssetId()
      expect(id).toMatch(ASSET_ID_PATTERN)
      expect(id).toHaveLength(26)
      // Neither reserved delivery segment nor an ObjectId can be spelled in this alphabet at this length.
      expect(['list', 'content']).not.toContain(id)
      expect(/^[0-9a-f]{24}$/.test(id)).toBe(false)
    }
  })

  it('are random: two ids never collide across a thousand draws', () => {
    expect(new Set(Array.from({ length: 1000 }, newAssetId)).size).toBe(1000)
  })

  it.each([
    ['b7k2m9x4q1w8e5r3t6y2u1i8o4', true],
    ['B7K2M9X4Q1W8E5R3T6Y2U1I8O4', false],
    ['b7k2m9x4q1w8e5r3t6y2u1i8o', false],
    ['b7k2m9x4q1w8e5r3t6y2u1i8o41', false],
    ['b7k2m9x4q1w8e5r3t6y2u1i8o0', false],
    ['66f1c0b8a1b2c3d4e5f60718', false],
    [42, false],
    [null, false],
  ])('isAssetId(%p) is %s', (value, expected) => {
    expect(isAssetId(value)).toBe(expected)
  })
})
```

`apps/api/test/bytes.spec.ts`:
```ts
import { formatBytes, parseByteSize } from '../src/common/bytes'

describe('byte sizes', () => {
  it.each([
    ['25mb', 25 * 1024 * 1024],
    ['512kb', 512 * 1024],
    ['5gb', 5 * 1024 * 1024 * 1024],
    ['1.5mb', Math.floor(1.5 * 1024 * 1024)],
    ['1024', 1024],
    ['0', 0],
    [' 10 MB ', 10 * 1024 * 1024],
  ])('parses %p as %d', (text, expected) => {
    expect(parseByteSize(text)).toBe(expected)
  })

  it.each(['', 'mb', '-1', '10 megs', '1e3', 'ten'])('refuses %p', (text) => {
    expect(parseByteSize(text)).toBeNull()
  })

  it.each([
    [0, '0 B'],
    [999, '999 B'],
    [1024, '1 KB'],
    [26214400, '25 MB'],
    [10 * 1024 * 1024, '10 MB'],
    [31457280, '30 MB'],
    [5 * 1024 * 1024 * 1024, '5 GB'],
    [Math.round(4.9 * 1024 * 1024 * 1024), '4.9 GB'],
  ])('formats %d as %p', (bytes, expected) => {
    expect(formatBytes(bytes)).toBe(expected)
  })
})
```

`apps/api/test/disk-store.spec.ts`:
```ts
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DiskAssetStore } from '../src/assets/store/disk.store'
import { ConfigError } from '../src/config/config.schema'

describe('the disk store', () => {
  let root: string
  let store: DiskAssetStore

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'quillet-disk-store-'))
    store = new DiskAssetStore(root)
    await store.check()
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  it.each([
    '../escape',
    'p/../../escape',
    '/etc/passwd',
    'p/a/..%2F..%2Fescape',
    'p\\..\\escape',
    '',
  ])('refuses the key %p before touching the filesystem', async (key) => {
    await expect(store.head(key)).rejects.toThrow(/outside the asset root/)
    await expect(store.deletePrefix(key)).rejects.toThrow(/outside the asset root/)
  })

  it('writes through a temporary file and renames it into place', async () => {
    const source = join(root, 'incoming.bin')
    await writeFile(source, Buffer.from('hello'))
    await store.put('p1/a1/original', { path: source, size: 5, mime: 'application/octet-stream' })
    expect(await readFile(join(root, 'p1', 'a1', 'original'), 'utf8')).toBe('hello')
    // No `.tmp-*` left behind next to it.
    const { readdir } = await import('node:fs/promises')
    expect(await readdir(join(root, 'p1', 'a1'))).toEqual(['original'])
  })

  it('fails boot when the root cannot be used', async () => {
    const file = join(root, 'not-a-directory')
    await writeFile(file, 'x')
    await expect(new DiskAssetStore(file).check()).rejects.toBeInstanceOf(ConfigError)
    await expect(new DiskAssetStore(file).check()).rejects.toThrow(/ASSET_DISK_ROOT/)
  })
})
```

`apps/api/test/config.spec.ts` — add:
```ts
  it('defaults the asset settings to the disk backend and the documented limits', () => {
    const { assets } = parseConfig(valid)
    expect(assets.backend).toBe('disk')
    expect(assets.diskRoot).toBe(resolve(apiDirectory(), 'data/assets'))
    expect(assets.s3).toBeNull()
    expect(assets.publicUrl).toBeNull()
    expect(assets.maxBytes).toBe(25 * 1024 * 1024)
    expect(assets.projectQuotaBytes).toBe(5 * 1024 * 1024 * 1024)
    expect(assets.mimeAllowlist).toEqual([
      'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/svg+xml',
      'application/pdf', 'video/mp4', 'video/webm', 'audio/mpeg', 'font/woff2',
    ])
    expect(assets.imageWidths).toEqual([320, 640, 960, 1280, 1920, 2560])
    expect(assets.uploadRateLimit).toBe(60)
    expect(assets.uploadRateLimitWindowMs).toBe(60_000)
  })

  it('requires the whole s3 group together, one issue per variable, and ignores it under disk', () => {
    expect(() => parseConfig({ ...valid, ASSET_BACKEND: 's3' })).toThrow(
      /ASSET_S3_ENDPOINT[\s\S]*ASSET_S3_BUCKET[\s\S]*ASSET_S3_ACCESS_KEY_ID[\s\S]*ASSET_S3_SECRET_ACCESS_KEY/,
    )
    // `.env.example` ships the S3 lines filled in beside `ASSET_BACKEND=disk`,
    // so a set S3 variable under `disk` is not a misconfiguration.
    expect(parseConfig({ ...valid, ASSET_S3_BUCKET: 'b' }).assets.s3).toBeNull()
    const s3 = parseConfig({
      ...valid,
      ASSET_BACKEND: 's3',
      ASSET_S3_ENDPOINT: 'http://localhost:9000',
      ASSET_S3_BUCKET: 'quillet-test',
      ASSET_S3_ACCESS_KEY_ID: 'quillet',
      ASSET_S3_SECRET_ACCESS_KEY: 'quillet-local',
      ASSET_S3_FORCE_PATH_STYLE: 'true',
      ASSET_S3_PREFIX: 'cms',
    }).assets
    expect(s3.s3).toEqual({
      endpoint: 'http://localhost:9000', region: 'us-east-1', bucket: 'quillet-test',
      accessKeyId: 'quillet', secretAccessKey: 'quillet-local', forcePathStyle: true, prefix: 'cms',
    })
  })

  it('parses byte sizes, widths and the allow-list, and refuses what it cannot read', () => {
    const parsed = parseConfig({
      ...valid,
      ASSET_MAX_BYTES: '512kb',
      ASSET_PROJECT_QUOTA_BYTES: '0',
      ASSET_IMAGE_WIDTHS: '640, 320,640',
      ASSET_MIME_ALLOWLIST: 'image/png, application/pdf',
      ASSET_PUBLIC_URL: 'https://cdn.example.com',
    }).assets
    expect(parsed.maxBytes).toBe(512 * 1024)
    expect(parsed.projectQuotaBytes).toBe(0)
    expect(parsed.imageWidths).toEqual([320, 640])
    expect(parsed.mimeAllowlist).toEqual(['image/png', 'application/pdf'])
    expect(parsed.publicUrl).toBe('https://cdn.example.com')
    expect(() => parseConfig({ ...valid, ASSET_MAX_BYTES: 'big' })).toThrow(/ASSET_MAX_BYTES/)
    expect(() => parseConfig({ ...valid, ASSET_IMAGE_WIDTHS: '320,abc' })).toThrow(/ASSET_IMAGE_WIDTHS/)
    expect(() => parseConfig({ ...valid, ASSET_PUBLIC_URL: 'https://cdn.example.com/' })).toThrow(/ASSET_PUBLIC_URL/)
    expect(() => parseConfig({ ...valid, ASSET_MIME_ALLOWLIST: 'png' })).toThrow(/ASSET_MIME_ALLOWLIST/)
  })
```

`apps/api/test/migrate.spec.ts` — extend `EXPECTED` with the four new indexes:
```ts
  documents: [
    { projectId: 1, envId: 1, key: 1, locale: 1 },
    { projectId: 1, envId: 1, key: 1 },
    { projectId: 1, envId: 1, tags: 1 },
    { projectId: 1, assets: 1 },
  ],
  assets: [
    { projectId: 1, sha256: 1 },
    { projectId: 1, createdAt: 1, _id: 1 },
    { projectId: 1, mime: 1, createdAt: 1, _id: 1 },
  ],
```
and `{ projectId: 1, sha256: 1 }` to `UNIQUE`.

`env-example.spec.ts` needs no new case: it already fails until `.env.example` and `turbo.json` list every `ASSET_*` variable.

- [ ] **Step 3: Run to verify failure** — `npm test -w apps/api -- asset-id bytes disk-store config env-example migrate`. Expected: module-not-found for the three new files, `assets` undefined on the config, `.env.example` mismatch, missing indexes.

- [ ] **Step 4: Implement**

`apps/api/src/assets/asset-id.ts`:
```ts
import { randomBytes } from 'node:crypto'

/** RFC 4648 base32, lower-cased: 26 of these hold 128 bits with no padding. */
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567'

/**
 * The grammar of an asset id, and the only thing the delivery route reads
 * before it looks anything up: a segment that does not match is a 404 rather
 * than a query. Twenty-six characters of this alphabet can never spell `list`
 * or `content`, and cannot be mistaken for a 24-hex ObjectId.
 */
export const ASSET_ID_PATTERN = /^[a-z2-7]{26}$/

/** 16 random bytes, so a URL says nothing about the file it names. */
export function newAssetId(): string {
  const bytes = randomBytes(16)
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31]
  return out
}

export function isAssetId(value: unknown): value is string {
  return typeof value === 'string' && ASSET_ID_PATTERN.test(value)
}
```

`apps/api/src/common/bytes.ts`:
```ts
/** `bytes`-package spellings, written here rather than adding the package. */
const UNITS: Record<string, number> = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4 }

/** `25mb` → 26214400; a bare integer is bytes; anything else is `null`. */
export function parseByteSize(text: string): number | null {
  const match = /^\s*(\d+(?:\.\d+)?)\s*([kmgt]?b)?\s*$/i.exec(text)
  if (!match) return null
  const unit = UNITS[(match[2] ?? 'b').toLowerCase()]
  return Math.floor(Number(match[1]) * unit)
}

/** `26214400` → `25 MB`; one decimal when it is not whole, so `4.9 GB` reads as it should. */
export function formatBytes(bytes: number): string {
  const steps: [string, number][] = [['GB', UNITS.gb], ['MB', UNITS.mb], ['KB', UNITS.kb]]
  for (const [label, size] of steps) {
    if (bytes >= size) {
      const value = bytes / size
      const rounded = Math.round(value * 10) / 10
      return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)} ${label}`
    }
  }
  return `${bytes} B`
}
```

`apps/api/src/assets/schemas/asset.schema.ts`:
```ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { Types, type HydratedDocument } from 'mongoose'

/**
 * One immutable binary of a project, and the words around it.
 *
 * Project-scoped, not environment-scoped (§2): a logo is the same file on
 * `main` and `staging`, and a promotion must not copy binaries. The bytes never
 * change; `name` and `alt` are the only mutable fields and are not versioned.
 */
@Schema({ collection: 'assets', timestamps: true })
export class Asset {
  /** The asset id — `newAssetId()` — which is also `id` on the wire. */
  @Prop({ type: String, required: true })
  _id!: string

  @Prop({ type: Types.ObjectId, required: true })
  projectId!: Types.ObjectId

  @Prop({ required: true })
  name!: string

  /** What the bytes *are*, as sniffed — never what the client declared. */
  @Prop({ required: true })
  mime!: string

  @Prop({ required: true })
  size!: number

  /** Lower-case hex of the stored bytes; the dedup key within a project. */
  @Prop({ required: true })
  sha256!: string

  /** Pixels, orientation applied, for `image/*` only. */
  @Prop({ type: Number, default: null })
  width!: number | null

  @Prop({ type: Number, default: null })
  height!: number | null

  /** A GIF with more than one frame. Served as uploaded, never resized. */
  @Prop({ default: false })
  animated!: boolean

  @Prop({ type: String, default: null })
  alt!: string | null

  /** Where the adapter keeps the original. Stored so the layout may change under future assets. */
  @Prop({ required: true })
  storageKey!: string

  /** `user:<userId>` or `key:<keyId>`, as `Document.createdBy`. */
  @Prop({ required: true })
  createdBy!: string

  createdAt!: Date
  updatedAt!: Date
}

export type AssetDocument = HydratedDocument<Asset>
export const AssetSchema = SchemaFactory.createForClass(Asset)

// The dedup rule, and what settles two simultaneous uploads of one file.
AssetSchema.index({ projectId: 1, sha256: 1 }, { unique: true })
// The listing's keyset, plain and filtered by type.
AssetSchema.index({ projectId: 1, createdAt: 1, _id: 1 })
AssetSchema.index({ projectId: 1, mime: 1, createdAt: 1, _id: 1 })
```

`apps/api/src/documents/schemas/document.schema.ts` — after `refs`:
```ts
  /**
   * The distinct, sorted asset ids the *current* version points at with
   * `{ "$asset": … }`. Derived on every save exactly as `refs` is; never
   * settable; empty for a schema document. The index below carries no `envId`
   * on purpose: "may this asset be deleted" is asked across every environment.
   */
  @Prop({ type: [String], default: [] })
  assets!: string[]
```
and `DocumentSchema.index({ projectId: 1, assets: 1 })`.

`apps/api/src/projects/schemas/project.schema.ts` — after `membersVersion`:
```ts
  /**
   * The sum of `size` over the project's assets, kept by upload and delete in
   * one `findOneAndUpdate` each — which is what lets the quota be checked and
   * reserved atomically rather than aggregated on every listing.
   */
  @Prop({ type: Number, default: 0 })
  assetBytes!: number
```

`apps/api/src/assets/store/asset-store.ts`:
```ts
import type { Readable } from 'node:stream'

export type StoredObject = {
  stream: Readable
  /** The whole object's size, whatever range was asked for. */
  size: number
  range: { start: number; end: number } | null
}

/**
 * Where bytes live, behind one shape (§4.1). `put` takes a *path*: an upload
 * is spooled to a temporary file while it is hashed and sniffed, so by the time
 * it is stored its size is known — one `PutObject` with a `ContentLength`,
 * no multipart machinery.
 */
export interface AssetStore {
  /** Writes a whole file from a local path. Overwriting is allowed and idempotent. */
  put(key: string, file: { path: string; size: number; mime: string }): Promise<void>
  /** A readable stream of a key, or `null` when there is nothing at it. `range` is inclusive bytes. */
  get(key: string, range?: { start: number; end: number }): Promise<StoredObject | null>
  head(key: string): Promise<{ size: number } | null>
  /** Removes every key under a prefix. Missing keys are not an error. */
  deletePrefix(prefix: string): Promise<void>
  /** Once at boot; throws a `ConfigError` when the store cannot be used. */
  check(): Promise<void>
}

export const ASSET_STORE = Symbol('ASSET_STORE')

/** `{projectId}/{assetId}/` — one prefix per asset, the project first (§4.2). */
export const assetPrefix = (projectId: string, assetId: string): string => `${projectId}/${assetId}/`
export const originalKey = (projectId: string, assetId: string): string =>
  `${assetPrefix(projectId, assetId)}original`
export const variantKey = (projectId: string, assetId: string, width: number, format: string): string =>
  `${assetPrefix(projectId, assetId)}w${width}.${format}`
```

`apps/api/src/assets/store/disk.store.ts`:
```ts
import { randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { ConfigError } from '../../config/config.schema'
import type { AssetStore, StoredObject } from './asset-store'

/**
 * A mounted volume. Every key is resolved against the root and checked to stay
 * under it before any filesystem call — defence in depth, since no part of a
 * key comes from a request (§4.3, §10).
 */
export class DiskAssetStore implements AssetStore {
  constructor(private readonly root: string) {}

  private pathOf(key: string): string {
    const full = resolve(this.root, key)
    // No key this API builds holds a backslash or a percent escape, so either is a caller that is not this API.
    if (key === '' || /[\\%]/.test(key) || !full.startsWith(this.root + sep)) {
      throw new Error(`Asset key "${key}" resolves outside the asset root`)
    }
    return full
  }

  async put(key: string, file: { path: string; size: number; mime: string }): Promise<void> {
    const target = this.pathOf(key)
    await mkdir(dirname(target), { recursive: true })
    // A temporary name in the target directory, then one `rename`: a reader
    // never sees a half-written file.
    const temp = `${target}.tmp-${randomBytes(6).toString('hex')}`
    try {
      await copyFile(file.path, temp)
      await rename(temp, target)
    } catch (err) {
      await rm(temp, { force: true })
      throw err
    }
  }

  async get(key: string, range?: { start: number; end: number }): Promise<StoredObject | null> {
    const found = await this.head(key)
    if (!found) return null
    const path = this.pathOf(key)
    const stream = range ? createReadStream(path, { start: range.start, end: range.end }) : createReadStream(path)
    return { stream, size: found.size, range: range ?? null }
  }

  async head(key: string): Promise<{ size: number } | null> {
    try {
      const info = await stat(this.pathOf(key))
      return info.isFile() ? { size: info.size } : null
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    }
  }

  async deletePrefix(prefix: string): Promise<void> {
    await rm(this.pathOf(prefix), { recursive: true, force: true })
  }

  async check(): Promise<void> {
    const probe = resolve(this.root, `.probe-${randomBytes(4).toString('hex')}`)
    try {
      await mkdir(this.root, { recursive: true })
      await writeFile(probe, 'ok')
      await unlink(probe)
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      throw new ConfigError(`ASSET_DISK_ROOT: ${this.root} is not a writable directory (${reason})`)
    }
  }
}
```

`apps/api/src/assets/store/store.provider.ts`:
```ts
import type { Provider } from '@nestjs/common'
import { ConfigService } from '../../config/config.module'
import { ASSET_STORE, type AssetStore } from './asset-store'
import { DiskAssetStore } from './disk.store'
import { S3AssetStore } from './s3.store'

/** Chosen once at boot by `ASSET_BACKEND`; nothing outside `assets/store/` knows which one runs. */
export const assetStoreProvider: Provider = {
  provide: ASSET_STORE,
  inject: [ConfigService],
  useFactory: (config: ConfigService): AssetStore => {
    const { assets } = config.get()
    if (assets.backend === 's3' && assets.s3) return new S3AssetStore(assets.s3)
    return new DiskAssetStore(assets.diskRoot)
  },
}
```
(`S3AssetStore` is a stub in this task — `class S3AssetStore implements AssetStore` whose every method throws `new Error('s3 backend arrives in Task 2')` — so the provider compiles; Task 2 replaces it.)

`apps/api/src/assets/assets.events.ts`:
```ts
/** Raised after a `PATCH` of name/alt and after a delete (§6.4). */
export const ASSET_CHANGED = 'asset.changed'
export type AssetChangedEvent = { projectId: string; assetId: string }
```

`apps/api/src/assets/assets.module.ts` (this task's shape; Tasks 3, 5 and 6 add providers and the controller):
```ts
import { Inject, Module, type OnApplicationBootstrap } from '@nestjs/common'
import { InjectModel, MongooseModule } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { AuthModule } from '../auth/auth.module'
import { KeysModule } from '../keys/keys.module'
import { ProjectsModule } from '../projects/projects.module'
import { Asset, AssetSchema, type AssetDocument } from './schemas/asset.schema'
import { ASSET_STORE, type AssetStore } from './store/asset-store'
import { assetStoreProvider } from './store/store.provider'

/**
 * Assets: the model, the store adapter behind `ASSET_STORE`, and (from Task 3)
 * the routes and the variant generator. It never imports `DocumentsModule` —
 * `DocumentsModule` imports *it* for the target checks and the resolver's
 * inlining — so the `Document` model it needs for the `in_use` guard is
 * registered here with its own `forFeature`.
 */
@Module({
  imports: [
    AuthModule,
    KeysModule,
    ProjectsModule,
    MongooseModule.forFeature([{ name: Asset.name, schema: AssetSchema }]),
  ],
  providers: [assetStoreProvider],
  exports: [ASSET_STORE, MongooseModule],
})
export class AssetsModule implements OnApplicationBootstrap {
  constructor(
    @InjectModel(Asset.name) private readonly assets: Model<AssetDocument>,
    @Inject(ASSET_STORE) private readonly store: AssetStore,
  ) {}

  async onApplicationBootstrap() {
    // The unique `(projectId, sha256)` index is the dedup rule: a write before
    // it exists could store the same file twice.
    await this.assets.init()
    // After Mongo and Redis have connected and before `listen`: a store that
    // cannot be used fails boot with the adapter's reason (§4.5).
    await this.store.check()
  }
}
```
Register `AssetsModule` in `app.module.ts` between `DocumentsModule` and `DeliveryModule`.

`apps/api/src/config/config.schema.ts` — add, above `schema`:
```ts
export const ASSET_MIME_ALLOWLIST_DEFAULT = [
  'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/svg+xml',
  'application/pdf', 'video/mp4', 'video/webm', 'audio/mpeg', 'font/woff2',
]
export const ASSET_IMAGE_WIDTHS_DEFAULT = [320, 640, 960, 1280, 1920, 2560]
export const ASSET_DISK_ROOT_DEFAULT = 'data/assets'
const MIME_TYPE = /^[a-z]+\/[a-z0-9.+-]+$/

const byteSize = (fallback: string) =>
  z
    .string()
    .default(fallback)
    .transform((text, ctx) => {
      const bytes = parseByteSize(text)
      if (bytes === null) ctx.addIssue({ code: 'custom', message: 'use a byte size such as 25mb' })
      return bytes ?? 0
    })
```
and these keys in the object (after `DASHBOARD_DIST`):
```ts
  ASSET_BACKEND: z.enum(['disk', 's3']).default('disk'),
  ASSET_DISK_ROOT: z.string().min(1).default(ASSET_DISK_ROOT_DEFAULT),
  ASSET_S3_ENDPOINT: z.url().optional(),
  ASSET_S3_REGION: z.string().min(1).default('us-east-1'),
  ASSET_S3_BUCKET: z.string().min(1).optional(),
  ASSET_S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  ASSET_S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  ASSET_S3_FORCE_PATH_STYLE: z.enum(['true', 'false']).default('false'),
  ASSET_S3_PREFIX: z.string().regex(/^(?!\/)[^\s]*$/, 'no leading slash').default(''),
  ASSET_PUBLIC_URL: z.union([z.literal(''), z.url().refine((u) => !u.endsWith('/'), 'must not end in a slash')]).default(''),
  ASSET_MAX_BYTES: byteSize('25mb'),
  ASSET_PROJECT_QUOTA_BYTES: byteSize('5gb'),
  ASSET_MIME_ALLOWLIST: z
    .string()
    .default(ASSET_MIME_ALLOWLIST_DEFAULT.join(','))
    .transform((text) => text.split(',').map((t) => t.trim()).filter(Boolean))
    .refine((list) => list.length > 0 && list.every((t) => MIME_TYPE.test(t)), 'comma-separated media types'),
  ASSET_IMAGE_WIDTHS: z
    .string()
    .default(ASSET_IMAGE_WIDTHS_DEFAULT.join(','))
    .transform((text) => [...new Set(text.split(',').map((t) => Number(t.trim())))].sort((a, b) => a - b))
    .refine((list) => list.length > 0 && list.every((w) => Number.isInteger(w) && w > 0), 'comma-separated positive integers'),
  ASSET_UPLOAD_RATE_LIMIT: z.coerce.number().int().positive().default(60),
  ASSET_UPLOAD_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
```
then `.superRefine` on the object — one issue per missing variable, so a misconfiguration is fixed in one pass:
```ts
const S3_REQUIRED = ['ASSET_S3_ENDPOINT', 'ASSET_S3_BUCKET', 'ASSET_S3_ACCESS_KEY_ID', 'ASSET_S3_SECRET_ACCESS_KEY'] as const

const schema = shape.superRefine((v, ctx) => {
  if (v.ASSET_BACKEND !== 's3') return
  for (const name of S3_REQUIRED) {
    if (!v[name]) ctx.addIssue({ code: 'custom', path: [name], message: 'required when ASSET_BACKEND=s3' })
  }
})
```
`CONFIG_VARIABLES` still reads the inner object's keys: `const shape = z.object({ … })`, `const schema = shape.superRefine(…)`, `CONFIG_VARIABLES = Object.keys(shape.shape)`.

**Ruling (amends spec §4.5 in this commit):** the S3 group is *required together* when `ASSET_BACKEND=s3` and *ignored* when it is `disk` — not refused. `env-example.spec.ts` requires every variable the schema reads to appear in `.env.example` with a non-empty value, so the template ships `ASSET_BACKEND=disk` beside filled-in S3 lines pointing at the compose MinIO (`ASSET_S3_ENDPOINT=http://localhost:9000`, bucket `quillet-test`, the `quillet`/`quillet-local` credentials, `ASSET_S3_FORCE_PATH_STYLE=true`, `ASSET_S3_PREFIX=quillet`), and a refusal would make the committed template fail to boot. The README's Configuration table says the S3 variables are read only under `s3`.

`AppConfig` gains `assets: AssetConfig`:
```ts
export type S3Config = {
  endpoint: string; region: string; bucket: string; accessKeyId: string
  secretAccessKey: string; forcePathStyle: boolean; prefix: string
}
export type AssetConfig = {
  backend: 'disk' | 's3'
  /** Absolute, resolved against `apps/api` like `dashboardDist`. */
  diskRoot: string
  s3: S3Config | null
  publicUrl: string | null
  maxBytes: number
  /** `0` is unlimited. */
  projectQuotaBytes: number
  mimeAllowlist: string[]
  imageWidths: number[]
  uploadRateLimit: number
  uploadRateLimitWindowMs: number
}
```
built in `parseConfig` (`diskRoot: resolveDashboardDist(v.ASSET_DISK_ROOT)` — rename that helper to `resolveAgainstApi` in `dashboard.config.ts` and keep `resolveDashboardDist` as an alias, so one function resolves both; `s3` is the object when `backend === 's3'`, else `null`; `publicUrl: v.ASSET_PUBLIC_URL || null`).

`.env.example` — one commented entry per variable, in schema order, every one with a value, in the §4.5 table's wording: `ASSET_BACKEND=disk`, `ASSET_DISK_ROOT=data/assets` ("relative to `apps/api`, gitignored"), the S3 lines filled in for the compose MinIO as the ruling above says ("read only when `ASSET_BACKEND=s3`"), `ASSET_PUBLIC_URL=http://localhost:3000` ("a CDN in front of `/d/v1/*/assets/*`; the API's own origin when there is none — must not end in a slash"), `ASSET_MAX_BYTES=25mb`, `ASSET_PROJECT_QUOTA_BYTES=5gb` ("`0` is unlimited"), `ASSET_MIME_ALLOWLIST=<the default list>`, `ASSET_IMAGE_WIDTHS=320,640,960,1280,1920,2560`, `ASSET_UPLOAD_RATE_LIMIT=60`, `ASSET_UPLOAD_RATE_LIMIT_WINDOW_MS=60000`. Add `apps/api/data/` to `.gitignore` with the comment "the default ASSET_DISK_ROOT".

`turbo.json` — every `ASSET_*` name in `globalPassThroughEnv`, plus `TEST_S3_ENDPOINT` (Task 2 reads it).

`apps/api/test/setup.ts` — `HARNESS_ENV` gains every `ASSET_*` name; the defaults object gains a fresh root per boot, removed on close:
```ts
    const assetRoot = mkdtempSync(join(tmpdir(), 'quillet-assets-'))
    Object.assign(process.env, { /* … */ ASSET_DISK_ROOT: assetRoot }, options.env ?? {})
    // … in close(): rmSync(assetRoot, { recursive: true, force: true }) after booted.close()
```

- [ ] **Step 5: Run to verify it passes** — `npm test -w apps/api -- asset-id bytes disk-store config env-example migrate`, then the whole suite and lint: `npm test -w apps/api && npm run lint`. Expected: green, 751 + the new cases.

- [ ] **Step 6: Commit**

```bash
git add apps/api package-lock.json .env.example turbo.json docs/superpowers/specs/2026-09-12-quillet-file-storage-design.md
git commit -m "feat(api): asset model, storage interface and the disk adapter

An asset is a project-scoped immutable binary described by a small row;
where its bytes live is a deployment choice behind one interface, chosen
at boot by ASSET_BACKEND and checked before the process listens so a
container without a writable volume fails loudly rather than on its first
upload. The disk adapter never writes outside its root and never lets a
reader see a half-written file."
```

---

### Task 2: The `s3` adapter against MinIO, the contract suite, and the chart

**Files:**
- Create: `apps/api/src/assets/store/s3.store.ts` (replacing the stub), `apps/api/test/store.contract.spec.ts`, `charts/quillet/templates/pvc.yaml`
- Modify: `docker-compose.yml`, `charts/quillet/{values.yaml, values.schema.json}`, `charts/quillet/templates/{_helpers.tpl, deployment.yaml, ingress.yaml, NOTES.txt}`, `charts/quillet/README.md`, `scripts/chart-check.sh`
- Test: `store.contract.spec.ts` (disk run always; s3 run behind `TEST_S3_ENDPOINT`), `./scripts/chart-check.sh`

**Interfaces:**
- Consumes: `AssetStore`, `ConfigError`, `S3Config` (Task 1).
- Produces: `S3AssetStore(config: S3Config)`; compose services `minio` (9000 API, 9001 console, `quillet` / `quillet-local`) and `minio-init` (creates `quillet-test`); chart values `assets.*`, `config.asset*`, `secret.s3AccessKeyId/s3SecretAccessKey`; helpers `quillet.assertAssets`, `quillet.assetEnv`.

- [ ] **Step 1: The compose services**

`docker-compose.yml` — after `redis`:
```yaml
  # S3-compatible storage for the asset adapter's contract suite and for
  # running the API locally with ASSET_BACKEND=s3. Fixed credentials: nothing
  # here is a secret, and the suite has to run from a fresh checkout.
  minio:
    image: minio/minio
    command: ['server', '/data', '--console-address', ':9001']
    ports: ['9000:9000', '9001:9001']
    environment:
      MINIO_ROOT_USER: quillet
      MINIO_ROOT_PASSWORD: quillet-local
    healthcheck:
      test: ['CMD', 'mc', 'ready', 'local']
      interval: 5s
      retries: 20
    volumes:
      - minio-data:/data

  # One-shot sidecar, the way mongo-init initialises the replica set: creates
  # the bucket the contract suite writes to.
  minio-init:
    image: minio/mc
    depends_on:
      minio:
        condition: service_healthy
    restart: on-failure
    entrypoint: >
      /bin/sh -c "mc alias set local http://minio:9000 quillet quillet-local
      && mc mb --ignore-existing local/quillet-test"

volumes:
  mongo-data:
  minio-data:
```
Run `docker compose up -d` and confirm `curl -sf http://localhost:9000/minio/health/live`.

- [ ] **Step 2: The failing contract suite**

`apps/api/test/store.contract.spec.ts`:
```ts
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AssetStore } from '../src/assets/store/asset-store'
import { DiskAssetStore } from '../src/assets/store/disk.store'
import { S3AssetStore } from '../src/assets/store/s3.store'
import { ConfigError } from '../src/config/config.schema'

/** The whole stream, so a range can be compared byte for byte. */
async function drain(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

/** The S3 run is proved wherever MinIO is up, and skipped — visibly — where it is not. */
const S3_ENDPOINT = process.env.TEST_S3_ENDPOINT
if (!S3_ENDPOINT) console.log('store.contract: TEST_S3_ENDPOINT is unset, skipping the s3 run')

const s3Config = (prefix: string) => ({
  endpoint: S3_ENDPOINT ?? 'http://localhost:9000',
  region: 'us-east-1',
  bucket: 'quillet-test',
  accessKeyId: 'quillet',
  secretAccessKey: 'quillet-local',
  forcePathStyle: true,
  prefix,
})

type Adapter = { name: string; make: () => Promise<{ store: AssetStore; cleanup: () => Promise<void> }> }

const ADAPTERS: Adapter[] = [
  {
    name: 'disk',
    make: async () => {
      const root = await mkdtemp(join(tmpdir(), 'quillet-store-'))
      return { store: new DiskAssetStore(root), cleanup: () => rm(root, { recursive: true, force: true }) }
    },
  },
  ...(S3_ENDPOINT
    ? [
        {
          name: 's3 (MinIO)',
          make: async () => {
            const prefix = `contract-${randomBytes(4).toString('hex')}`
            const store = new S3AssetStore(s3Config(prefix))
            return { store, cleanup: () => store.deletePrefix('') }
          },
        },
      ]
    : []),
]

describe.each(ADAPTERS)('the $name store honours the contract', ({ make }) => {
  let store: AssetStore
  let cleanup: () => Promise<void>
  let scratch: string

  beforeAll(async () => {
    ;({ store, cleanup } = await make())
    await store.check()
    scratch = await mkdtemp(join(tmpdir(), 'quillet-store-src-'))
  })
  afterAll(async () => {
    await cleanup()
    await rm(scratch, { recursive: true, force: true })
  })

  async function file(name: string, bytes: Buffer) {
    const path = join(scratch, name)
    await writeFile(path, bytes)
    return { path, size: bytes.length, mime: 'application/octet-stream' }
  }

  it('answers null for a key that holds nothing', async () => {
    expect(await store.head('p/missing/original')).toBeNull()
    expect(await store.get('p/missing/original')).toBeNull()
  })

  it('puts, heads and gets whole objects and inclusive ranges', async () => {
    const bytes = Buffer.from('0123456789abcdef')
    await store.put('p/a1/original', await file('a1', bytes))
    expect(await store.head('p/a1/original')).toEqual({ size: 16 })

    const whole = await store.get('p/a1/original')
    expect(whole?.size).toBe(16)
    expect(whole?.range).toBeNull()
    expect(await drain(whole!.stream)).toEqual(bytes)

    const part = await store.get('p/a1/original', { start: 2, end: 5 })
    expect(part?.range).toEqual({ start: 2, end: 5 })
    expect(part?.size).toBe(16)
    expect((await drain(part!.stream)).toString()).toBe('2345')
  })

  it('overwrites idempotently', async () => {
    await store.put('p/a2/original', await file('a2-first', Buffer.from('first')))
    await store.put('p/a2/original', await file('a2-second', Buffer.from('second')))
    await store.put('p/a2/original', await file('a2-third', Buffer.from('second')))
    expect((await drain((await store.get('p/a2/original'))!.stream)).toString()).toBe('second')
  })

  it('deletes everything under a prefix, and nothing beside it', async () => {
    await store.put('p/a3/original', await file('a3', Buffer.from('x')))
    await store.put('p/a3/w640.webp', await file('a3v', Buffer.from('y')))
    await store.put('p/a30/original', await file('a30', Buffer.from('z')))
    await store.deletePrefix('p/a3/')
    expect(await store.head('p/a3/original')).toBeNull()
    expect(await store.head('p/a3/w640.webp')).toBeNull()
    expect(await store.head('p/a30/original')).toEqual({ size: 1 })
    // Missing keys are not an error.
    await expect(store.deletePrefix('p/never/')).resolves.toBeUndefined()
  })
})

const describeS3 = S3_ENDPOINT ? describe : describe.skip
describeS3('the s3 store at boot', () => {
  it('fails check() against a bucket that does not exist', async () => {
    const store = new S3AssetStore({ ...s3Config('x'), bucket: 'quillet-no-such-bucket' })
    await expect(store.check()).rejects.toBeInstanceOf(ConfigError)
    await expect(store.check()).rejects.toThrow(/ASSET_S3_BUCKET/)
  })
})
```

- [ ] **Step 3: Run to verify failure** — `TEST_S3_ENDPOINT=http://localhost:9000 npm test -w apps/api -- store.contract`. Expected: the disk run passes, the s3 run fails on the stub's `Error('s3 backend arrives in Task 2')`.

- [ ] **Step 4: Implement the adapter**

`apps/api/src/assets/store/s3.store.ts`:
```ts
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type S3ServiceException,
} from '@aws-sdk/client-s3'
import { createReadStream } from 'node:fs'
import type { Readable } from 'node:stream'
import { ConfigError, type S3Config } from '../../config/config.schema'
import type { AssetStore, StoredObject } from './asset-store'

/** How many keys one `DeleteObjects` takes — the API's own ceiling. */
const DELETE_PAGE = 1000

function isNotFound(err: unknown): boolean {
  const e = err as Partial<S3ServiceException> & { $metadata?: { httpStatusCode?: number } }
  return e?.name === 'NotFound' || e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404
}

/**
 * An S3-compatible bucket: DigitalOcean Spaces in production, MinIO in the
 * suite. Objects are written with no ACL — the bucket stays private and the
 * API is the only reader (§4.4).
 */
export class S3AssetStore implements AssetStore {
  private readonly client: S3Client

  constructor(private readonly config: S3Config) {
    this.client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: config.forcePathStyle,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    })
  }

  /** `ASSET_S3_PREFIX` in front, for a bucket shared with something else. */
  private keyOf(key: string): string {
    return this.config.prefix ? `${this.config.prefix}/${key}` : key
  }

  async put(key: string, file: { path: string; size: number; mime: string }): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: this.keyOf(key),
        Body: createReadStream(file.path),
        ContentLength: file.size,
        ContentType: file.mime,
      }),
    )
  }

  async get(key: string, range?: { start: number; end: number }): Promise<StoredObject | null> {
    try {
      const out = await this.client.send(
        new GetObjectCommand({
          Bucket: this.config.bucket,
          Key: this.keyOf(key),
          ...(range ? { Range: `bytes=${range.start}-${range.end}` } : {}),
        }),
      )
      // `ContentRange` is `bytes 2-5/16`; the whole size sits after the slash.
      const size = range
        ? Number(out.ContentRange?.split('/')[1] ?? out.ContentLength ?? 0)
        : Number(out.ContentLength ?? 0)
      return { stream: out.Body as Readable, size, range: range ?? null }
    } catch (err) {
      if (isNotFound(err)) return null
      throw err
    }
  }

  async head(key: string): Promise<{ size: number } | null> {
    try {
      const out = await this.client.send(
        new HeadObjectCommand({ Bucket: this.config.bucket, Key: this.keyOf(key) }),
      )
      return { size: Number(out.ContentLength ?? 0) }
    } catch (err) {
      if (isNotFound(err)) return null
      throw err
    }
  }

  async deletePrefix(prefix: string): Promise<void> {
    let token: string | undefined
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.config.bucket,
          Prefix: this.keyOf(prefix),
          ContinuationToken: token,
          MaxKeys: DELETE_PAGE,
        }),
      )
      const keys = (page.Contents ?? []).map((o) => ({ Key: o.Key as string }))
      if (keys.length > 0) {
        await this.client.send(
          new DeleteObjectsCommand({ Bucket: this.config.bucket, Delete: { Objects: keys, Quiet: true } }),
        )
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined
    } while (token)
  }

  async check(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.config.bucket }))
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      throw new ConfigError(
        `ASSET_S3_BUCKET: cannot reach bucket "${this.config.bucket}" at ${this.config.endpoint} (${reason})`,
      )
    }
  }
}
```
Note on `deletePrefix('')` in the suite's cleanup: with a per-run `prefix`, `keyOf('')` is `contract-xxxx/` … `keyOf` joins with `/`, so `keyOf('')` is `contract-xxxx/` only if the join is `${prefix}/${key}` — it is, and the trailing slash keeps `contract-1` from taking `contract-10`.

- [ ] **Step 5: Run** — `TEST_S3_ENDPOINT=http://localhost:9000 npm test -w apps/api -- store.contract` (both runs green), then `npm test -w apps/api -- store.contract` without the variable and confirm the one log line and the skip.

- [ ] **Step 6: The chart**

`charts/quillet/values.yaml` — add the `assets:` block, the `config.asset*` keys and the two `secret.*` keys exactly as spec §4.6 lists them (comments included); `resources.limits.memory: 768Mi` with the comment "a transform of a 50-megapixel image holds about 200 MB"; the `/tmp` `emptyDir` comment rewritten: "Uploads and image transforms spool through /tmp: it is load-bearing, not insurance. Each in-flight upload holds at most one file of ASSET_MAX_BYTES and removes it when it finishes; an operator setting `sizeLimit` should allow a few dozen times the cap."; `ingress.annotations` comment now names `config.assetMaxBytes`.

`charts/quillet/templates/_helpers.tpl`:
- `quillet.configData` gains:
```
ASSET_BACKEND: {{ .Values.assets.backend | quote }}
{{- if eq .Values.assets.backend "disk" }}
ASSET_DISK_ROOT: {{ .Values.assets.disk.mountPath | quote }}
{{- else }}
ASSET_S3_ENDPOINT: {{ required "quillet: set assets.s3.endpoint" .Values.assets.s3.endpoint | quote }}
ASSET_S3_REGION: {{ .Values.assets.s3.region | quote }}
ASSET_S3_BUCKET: {{ required "quillet: set assets.s3.bucket" .Values.assets.s3.bucket | quote }}
ASSET_S3_FORCE_PATH_STYLE: {{ .Values.assets.s3.forcePathStyle | quote }}
ASSET_S3_PREFIX: {{ .Values.assets.s3.prefix | quote }}
{{- end }}
ASSET_PUBLIC_URL: {{ .Values.config.assetPublicUrl | quote }}
ASSET_MAX_BYTES: {{ .Values.config.assetMaxBytes | quote }}
ASSET_PROJECT_QUOTA_BYTES: {{ .Values.config.assetProjectQuotaBytes | quote }}
ASSET_IMAGE_WIDTHS: {{ .Values.config.assetImageWidths | quote }}
ASSET_UPLOAD_RATE_LIMIT: {{ .Values.config.assetUploadRateLimit | quote }}
ASSET_UPLOAD_RATE_LIMIT_WINDOW_MS: {{ .Values.config.assetUploadRateLimitWindowMs | quote }}
```
- `quillet.secretData` gains, under `{{- if eq .Values.assets.backend "s3" }}`: `ASSET_S3_ACCESS_KEY_ID: {{ .Values.secret.s3AccessKeyId | required "quillet: set existingSecret or secret.s3AccessKeyId" | quote }}` and the secret key likewise.
- `quillet.env` mounts `ASSET_S3_ACCESS_KEY_ID` and `ASSET_S3_SECRET_ACCESS_KEY` from the Secret when the backend is `s3` (the `range` list becomes conditional on `.root.Values.assets.backend`).
- New helper:
```
{{/*
Disk storage is one filesystem shared by every replica. A ReadWriteOnce claim
cannot be mounted by two pods on two nodes, so the chart refuses the
combination rather than rendering a rollout that half the pods fail.
*/}}
{{- define "quillet.assertAssets" -}}
{{- if and (eq .Values.assets.backend "disk") (ne .Values.assets.disk.accessMode "ReadWriteMany") (or (gt (int .Values.replicaCount) 1) .Values.autoscaling.enabled) -}}
{{- fail "quillet: assets.backend=disk needs assets.disk.accessMode=ReadWriteMany when replicaCount > 1 or autoscaling is enabled" -}}
{{- end -}}
{{- end }}
```
- The migrate hook's `quillet.env` copy mounts nothing for assets: `job-migrate.yaml` keeps the same `include`, and the S3 secret keys are harmless there; **no volume** is mounted on the Job.

`charts/quillet/templates/pvc.yaml`:
```
{{- if and (eq .Values.assets.backend "disk") (not .Values.assets.disk.existingClaim) }}
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: {{ include "quillet.fullname" . }}-assets
  labels:
    {{- include "quillet.labels" . | nindent 4 }}
spec:
  accessModes: [{{ .Values.assets.disk.accessMode }}]
  resources:
    requests:
      storage: {{ .Values.assets.disk.size }}
  {{- with .Values.assets.disk.storageClass }}
  storageClassName: {{ . }}
  {{- end }}
{{- end }}
```

`deployment.yaml` — first line `{{- include "quillet.assertAssets" . -}}` beside `assertGrace`; under `disk`, a `volumeMounts` entry `{ name: assets, mountPath: {{ .Values.assets.disk.mountPath }} }` and a `volumes` entry `{ name: assets, persistentVolumeClaim: { claimName: {{ default (printf "%s-assets" (include "quillet.fullname" .)) .Values.assets.disk.existingClaim }} } }`. `readOnlyRootFilesystem` stays on.

`ingress.yaml` — `proxy-body-size` from `.Values.config.assetMaxBytes`.

`values.schema.json` — `assets.backend` enum `["disk","s3"]`; when `s3`, `assets.s3.endpoint` and `assets.s3.bucket` required with `minLength: 1`.

`NOTES.txt` — a third check: "3. ASSET_BACKEND is {{ .Values.assets.backend }}. {{ if s3 }}The Secret must hold ASSET_S3_ACCESS_KEY_ID and ASSET_S3_SECRET_ACCESS_KEY — an existingSecret's contents cannot be checked at render time.{{ else }}Assets are on the claim mounted at {{ mountPath }}; with more than one replica the claim must be ReadWriteMany.{{ end }}"

`charts/quillet/README.md` — the values table gains every new key; the operational note "Statelessness … Nothing is written to disk" becomes "Nothing is written to the root filesystem; assets go to the claim at `assets.disk.mountPath` or to the bucket"; a paragraph "Disk on DOKS is single-replica" and "Body size at the edge follows `config.assetMaxBytes`"; the Upgrade section notes the memory limit change (`512Mi` → `768Mi`) and that a `disk` install creates a claim on upgrade.

`scripts/chart-check.sh` — add:
```bash
# Assets: disk by default, with a claim, mounted, and refused on RWO with two replicas.
OUT=$(render --set existingSecret=s)
has 'kind: PersistentVolumeClaim' "$OUT"; has 'mountPath: /data/assets' "$OUT"; has 'ASSET_BACKEND: "disk"' "$OUT"
has 'proxy-body-size: 25m' "$(render --set existingSecret=s --set ingress.enabled=true --set ingress.host=h)"
has 'memory: 768Mi' "$OUT"
OUT=$(mustfail --set existingSecret=s --set replicaCount=2)
has 'ReadWriteMany' "$OUT"
OUT=$(render --set existingSecret=s --set replicaCount=2 --set assets.disk.accessMode=ReadWriteMany); has 'ReadWriteMany' "$OUT"
OUT=$(render --set existingSecret=s --set replicaCount=1); lacks 'ReadWriteMany' "$OUT"
# s3: no claim, the two secret keys mounted, the endpoint in the ConfigMap.
OUT=$(render --set existingSecret=s --set assets.backend=s3 --set assets.s3.endpoint=https://fra1.digitaloceanspaces.com --set assets.s3.bucket=b)
lacks 'kind: PersistentVolumeClaim' "$OUT"; has 'ASSET_S3_ENDPOINT' "$OUT"; has 'key: ASSET_S3_SECRET_ACCESS_KEY' "$OUT"; lacks 'ASSET_S3_SECRET_ACCESS_KEY: ' "$OUT"
mustfail --set existingSecret=s --set assets.backend=s3 >/dev/null   # endpoint and bucket are required
```
**Ruling (amends spec §4.6 in this commit):** the spec's defaults — `replicaCount: 2`, `assets.backend: disk`, `assets.disk.accessMode: ReadWriteOnce` — are exactly the combination `quillet.assertAssets` refuses, so a bare `helm install` with the minimal values file would fail to render. `values.yaml` therefore sets `replicaCount: 1` with the comment "1 because the default asset backend is disk on a ReadWriteOnce claim; raise it with `assets.backend: s3` or a ReadWriteMany claim", `autoscaling.minReplicas` stays `2` (autoscaling is off by default and the assertion covers it when on), and the chart README's Install section says so. The existing `chart-check.sh` renders that asserted two replicas add `--set assets.backend=s3 --set assets.s3.endpoint=… --set assets.s3.bucket=…` where they need more than one pod.

- [ ] **Step 7: Run** — `./scripts/chart-check.sh` (wants `helm`), `npm test -w apps/api`, `npm run lint`.

- [ ] **Step 8: Commit**

```bash
git add apps/api docker-compose.yml charts scripts/chart-check.sh
git commit -m "feat(api): s3 asset adapter proved against MinIO, and the chart to run it

One contract suite runs against the disk adapter always and against the
compose MinIO when TEST_S3_ENDPOINT is set, so CI proves the adapter and a
checkout without Docker still passes. The chart carries the volume, the
secret keys and the ReadWriteMany refusal that disk storage needs on more
than one replica."
```

---
### Task 3: The management API — upload pipeline, list, get, patch, delete, references

**Files:**
- Create: `apps/api/src/assets/{asset-name.ts, upload-reader.ts, sniff.ts, svg-scanner.ts, image-probe.ts, assets.service.ts, asset-urls.ts, views.ts, views.schema.ts, inputs.ts, assets.controller.ts, upload-rate-limit.guard.ts}`, `apps/api/src/common/errors/{asset-in-use.ts, quota-exceeded.ts, storage-unavailable.ts}`, `apps/api/test/fixtures/assets/generate.mjs` (+ the files it writes), `apps/api/test/{asset-name.spec.ts, svg-scanner.spec.ts, assets.e2e-spec.ts}`
- Modify: `apps/api/src/assets/assets.module.ts`, `apps/api/src/auth/guards/rate-limit.guard.ts` (`Retry-After`), `apps/api/src/common/errors/field-error.ts` (`unrecognized_keys`), `apps/api/src/projects/{views.ts, views.schema.ts, projects.controller.ts}` (`limits`), `apps/api/src/openapi/{components.ts, errors.ts, parameters.ts, tags.ts, api-route.decorator.ts}`, `apps/api/test/helpers/factory.ts` (`TestProject.limits`, `assets()` client), `apps/api/test/{setup.ts, openapi.spec.ts, views.e2e-spec.ts, field-error.spec.ts, projects.e2e-spec.ts}`, `openapi.json`

**Interfaces:**
- Consumes: `ASSET_STORE`/`AssetStore`, `originalKey`, `assetPrefix`, `newAssetId`, `isAssetId`, `formatBytes`, `AppConfig.assets`, `ASSET_CHANGED` (Task 1); `RateLimitGuard.with`, `actorRef`, `projectOf`, `FieldValidationException`, `zodToFields`.
- Produces: `normaliseAssetName(raw: string | undefined, mime: string): string`; `extensionFor(mime): string` (`.jpg`, `.png`, `.gif`, `.webp`, `.avif`, `.svg`, `.pdf`, `.mp4`, `.webm`, `.mp3`, `.woff2`, else `''`); `readUpload(req: Request, maxBytes: number): Promise<UploadRead>`; `sniffMime(path): Promise<string | null>`; `scanSvg(text): string | null` + `UNSAFE_SVG`; `probeImage(path)`, `stripRaster(path, mime): Promise<string>`, `MAX_PIXELS = 50_000_000`, `isStrippable(mime)`, `isVariantSource(mime)`; `AssetContext = { project: ProjectDocument; actor: Actor }`; `AssetsService.{upload, list, byId, byIds, patch, remove, references}`; `AssetUrls.urlOf(projectSlug, id)`; `AssetView`, `InlinedAsset`, `toAssetView(asset, url, widths)`, `toInlinedAsset(asset, url, widths)`, `variantsOf(asset, widths)`, `VARIANT_FORMATS = ['webp', 'avif', 'jpeg', 'png']`; `AssetInUseException(usedBy: { env; key; locale }[])`, `QuotaExceededException(usedBytes, quotaBytes)`, `StorageUnavailableException`; `ProjectView.limits: { assetMaxBytes: number }`; factory `assets(app, auth, slug)` client `{ upload(file, alt?), list(params), get(id), patch(id, body), del(id), references(id) }`.

- [ ] **Step 1: Generate and commit the fixtures**

`apps/api/test/fixtures/assets/generate.mjs` (run once with `node apps/api/test/fixtures/assets/generate.mjs` from the repo root; the outputs are committed, the script stays so they can be re-made):
```js
// Writes every binary fixture the asset suites read. Committed outputs, so a
// test never draws an image at run time; re-run this when one has to change.
import { randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const here = dirname(fileURLToPath(import.meta.url))
const out = (name, bytes) => writeFileSync(join(here, name), bytes)

const solid = (width, height, background) =>
  sharp({ create: { width, height, channels: 3, background } })

// A 2400×1350 PNG: the "2560 is above the image's width" case.
out('wide.png', await solid(2400, 1350, '#3366cc').png().toBuffer())
// A 1×1 PNG for anything that only needs a valid image.
out('pixel.png', await solid(1, 1, '#000000').png().toBuffer())
// 800×600 of noise: the one fixture guaranteed to be large (hundreds of KB), for the cap and quota suites.
out(
  'noise.jpg',
  await sharp(randomBytes(800 * 600 * 3), { raw: { width: 800, height: 600, channels: 3 } }).jpeg({ quality: 90 }).toBuffer(),
)
// 800×600 JPEG carrying EXIF that must not survive the upload.
out(
  'photo.jpg',
  await solid(800, 600, '#cc6633')
    .jpeg({ quality: 90 })
    .withExif({ IFD0: { Make: 'Quillet Test Camera', Copyright: 'strip me' } })
    .toBuffer(),
)
// Stored 400×300, EXIF says "rotate 90°": a viewer sees 300×400, and so must the record.
out(
  'rotated.jpg',
  await solid(400, 300, '#33cc66')
    .jpeg({ quality: 90 })
    .withExif({ IFD0: { Orientation: '6' } })
    .toBuffer(),
)

// GIFs by hand: the smallest well-formed frames there are, one and two of them.
const gif = (frames, loop) =>
  Buffer.from([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00,
    0x00, 0x00, 0x00, 0xff, 0xff, 0xff,
    ...(loop ? [0x21, 0xff, 0x0b, 0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30, 0x03, 0x01, 0x00, 0x00, 0x00] : []),
    ...frames.flatMap((index) => [
      0x21, 0xf9, 0x04, 0x00, 0x0a, 0x00, 0x00, 0x00,
      0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
      0x02, 0x02, index === 0 ? 0x44 : 0x4c, 0x01, 0x00,
    ]),
    0x3b,
  ])
out('still.gif', gif([0], false))
out('animated.gif', gif([0, 1], true))

out('sample.pdf', Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'))
// An executable renamed as an image: `MZ` is what the sniffer sees.
out('renamed.png', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(126, 0)]))
// No signature at all.
out('unknown.bin', Buffer.alloc(64, 0x7a))
out('clean.svg', Buffer.from('<?xml version="1.0"?>\n<!-- a logo -->\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#36c"/></svg>\n'))
out('scripted.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>\n'))
```
Verify with `node -e` that `sharp('apps/api/test/fixtures/assets/rotated.jpg').metadata()` reports `orientation: 6` and `animated.gif` reports `pages: 2`; if `withExif` refuses `Orientation` as a string on the installed sharp, write it with `withExifMerge({ IFD0: { Orientation: '6' } })` and record which spelling the fixture used.

- [ ] **Step 2: Failing unit tests**

`apps/api/test/asset-name.spec.ts`:
```ts
import { extensionFor, normaliseAssetName } from '../src/assets/asset-name'

describe('asset names', () => {
  it.each([
    ['hero.jpg', 'image/jpeg', 'hero.jpg'],
    ['/tmp/uploads/hero.jpg', 'image/jpeg', 'hero.jpg'],
    ['C:\\Users\\ada\\hero.jpg', 'image/jpeg', 'hero.jpg'],
    ['  spring   sale.png ', 'image/png', 'spring sale.png'],
    ['bad\u0000name\u001f.pdf', 'application/pdf', 'badname.pdf'],
    ['Cafe\u0301.png', 'image/png', 'Café.png'],
    ['', 'image/png', 'upload.png'],
    [undefined, 'application/pdf', 'upload.pdf'],
    ['\u0000\u0001', 'video/mp4', 'upload.mp4'],
    ['x', 'application/x-thing', 'x'],
    [undefined, 'application/x-thing', 'upload'],
  ])('normalises %p (%s) to %p', (raw, mime, expected) => {
    expect(normaliseAssetName(raw, mime)).toBe(expected)
  })

  it('cuts at 200 characters, counting characters rather than bytes', () => {
    expect(normaliseAssetName('é'.repeat(250) + '.png', 'image/png')).toHaveLength(200)
  })

  it.each([
    ['image/jpeg', '.jpg'], ['image/svg+xml', '.svg'], ['audio/mpeg', '.mp3'], ['font/woff2', '.woff2'], ['application/x-thing', ''],
  ])('extensionFor(%s) is %p', (mime, ext) => {
    expect(extensionFor(mime)).toBe(ext)
  })
})
```

`apps/api/test/svg-scanner.spec.ts`:
```ts
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { looksLikeSvg } from '../src/assets/sniff'
import { scanSvg } from '../src/assets/svg-scanner'

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures/assets', name), 'utf8')

describe('the SVG scanner', () => {
  it.each([
    ['clean.svg', fixture('clean.svg')],
    ['a local use', '<svg xmlns="http://www.w3.org/2000/svg"><defs><g id="a"/></defs><use href="#a"/></svg>'],
    ['an inline data image', '<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png;base64,iVBORw0KGgo="/></svg>'],
    ['an xlink to a fragment', '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="#a"/></svg>'],
    ['inline styles', '<svg xmlns="http://www.w3.org/2000/svg"><style>.a{fill:red}</style><rect class="a"/></svg>'],
  ])('accepts %s', (_, text) => {
    expect(scanSvg(text)).toBeNull()
  })

  it.each([
    ['a script element', fixture('scripted.svg'), 'script'],
    ['SCRIPT in any case', '<svg><SCRIPT>1</SCRIPT></svg>', 'script'],
    ['an event handler', '<svg onload="x()"></svg>', 'event handler'],
    ['a javascript: url', '<svg><a href="javascript:alert(1)"/></svg>', 'javascript: url'],
    ['a foreignObject', '<svg><foreignObject><div/></foreignObject></svg>', 'foreignObject'],
    ['an external image', '<svg><image href="https://evil.example/x.png"/></svg>', 'external reference'],
    ['an external use', '<svg><use xlink:href="https://evil.example/x.svg#a"/></svg>', 'external reference'],
    ['a relative href', '<svg><a href="/api/v1/auth/me"/></svg>', 'external reference'],
    ['a data: that is not an image', '<svg><image href="data:text/html,hi"/></svg>', 'external reference'],
    ['an entity declaration', '<!DOCTYPE svg [<!ENTITY a "aaaa">]><svg>&a;</svg>', 'entity declaration'],
  ])('refuses %s', (_, text, rule) => {
    expect(scanSvg(text)).toBe(rule)
  })

  it('finishes quickly on a large body: every rule is anchored on a literal', () => {
    const big = '<svg>' + '<rect x="1"/>'.repeat(400_000) + '</svg>'
    const started = Date.now()
    expect(scanSvg(big)).toBeNull()
    expect(Date.now() - started).toBeLessThan(2000)
  })
})

describe('recognising an SVG', () => {
  it.each([
    ['<svg xmlns="http://www.w3.org/2000/svg"/>', true],
    ['\uFEFF<?xml version="1.0"?><svg/>', true],
    ['<?xml version="1.0"?>\n<!-- c --><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd">\n<svg>', true],
    ['<svgs>', false],
    ['<html><svg/></html>', false],
    ['<?xml version="1.0"?><note/>', false],
    ['hello', false],
  ])('%p → %s', (text, expected) => {
    expect(looksLikeSvg(text)).toBe(expected)
  })
})
```

`apps/api/test/field-error.spec.ts` — add:
```ts
  it('files an unknown key of a strict object under that key', () => {
    const parsed = z.strictObject({ name: z.string() }).safeParse({ name: 'x', colour: 'red', size: 1 })
    expect(zodToFields(parsed.error!)).toEqual({ colour: 'Unknown field.', size: 'Unknown field.' })
  })
```

- [ ] **Step 3: The failing e2e suite**

`apps/api/test/helpers/factory.ts` — `TestProject` gains `limits: { assetMaxBytes: number }`, and a client:
```ts
/** The parameters `GET /assets` understands. `mime` may repeat. */
export type ListAssetsQuery = { q?: string; mime?: string | string[]; limit?: number | string; cursor?: string }

export type AssetsClient = {
  /** `file` is a fixture name under `test/fixtures/assets/`, or a `[Buffer, filename]` pair. */
  upload: (file: string | [Buffer, string], alt?: string) => request.Test
  list: (params?: ListAssetsQuery) => request.Test
  get: (id: string) => request.Test
  patch: (id: string, body: unknown) => request.Test
  del: (id: string) => request.Test
  references: (id: string) => request.Test
}

export const FIXTURES = join(__dirname, '..', 'fixtures', 'assets')

/** The project-level asset routes, as one actor. */
export function assets(app: INestApplication, auth: TestAuth, projectSlug: string): AssetsClient {
  const base = `/api/v1/projects/${projectSlug}/assets`
  const send = (method: 'get' | 'delete' | 'patch', path: string) =>
    authorize(request(app.getHttpServer())[method](path), auth)
  return {
    upload: (file, alt) => {
      let req = authorize(request(app.getHttpServer()).post(base), auth)
      if (alt !== undefined) req = req.field('alt', alt)
      return typeof file === 'string'
        ? req.attach('file', join(FIXTURES, file))
        : req.attach('file', file[0], file[1])
    },
    list: (params = {}) => {
      const search = new URLSearchParams()
      for (const [name, value] of Object.entries(params)) {
        if (value === undefined) continue
        for (const one of Array.isArray(value) ? value : [value]) search.append(name, String(one))
      }
      const rendered = search.toString()
      return send('get', `${base}${rendered ? `?${rendered}` : ''}`)
    },
    get: (id) => send('get', `${base}/${id}`),
    patch: (id, body) => send('patch', `${base}/${id}`).send(body),
    del: (id) => send('delete', `${base}/${id}`),
    references: (id) => send('get', `${base}/${id}/references`),
  }
}
```

`apps/api/test/setup.ts` — the defaults gain `ASSET_UPLOAD_RATE_LIMIT: '1000'` (the suite that tests the limit asks for a real one).

`apps/api/test/assets.e2e-spec.ts`:
```ts
import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import request from 'supertest'
import { ASSET_ID_PATTERN } from '../src/assets/asset-id'
import { Asset, type AssetDocument } from '../src/assets/schemas/asset.schema'
import { ASSET_STORE, type AssetStore } from '../src/assets/store/asset-store'
import { UNSAFE_SVG } from '../src/assets/svg-scanner'
import { Project, type ProjectDocument } from '../src/projects/schemas/project.schema'
import {
  assets, basicAuth, createKey, createProject, FIXTURES, registerAndLogin, type AssetsClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

type Fixture = { api: AssetsClient; cookie: string[]; slug: string; projectId: string }

describe('the asset management api', () => {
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
    const project = await createProject(app, cookie)
    return { api: assets(app, cookie, project.slug), cookie, slug: project.slug, projectId: project.id }
  }

  const drain = async (stream: NodeJS.ReadableStream) => {
    const chunks: Buffer[] = []
    for await (const chunk of stream) chunks.push(Buffer.from(chunk))
    return Buffer.concat(chunks)
  }

  describe('upload', () => {
    it('stores a PNG with its dimensions and answers the view', async () => {
      const { api, slug } = await fixture()
      const res = await api.upload('wide.png', 'A wide blue field').expect(201)
      expect(res.body).toMatchObject({
        name: 'wide.png', mime: 'image/png', width: 2400, height: 1350, animated: false,
        alt: 'A wide blue field',
        variants: { widths: [320, 640, 960, 1280, 1920], formats: ['webp', 'avif', 'jpeg', 'png'] },
        createdBy: expect.stringMatching(/^user:/),
      })
      expect(res.body.id).toMatch(ASSET_ID_PATTERN)
      expect(res.body.sha256).toMatch(/^[0-9a-f]{64}$/)
      expect(res.body.size).toBeGreaterThan(0)
      expect(res.body.url).toBe(`http://localhost:3000/d/v1/${slug}/assets/${res.body.id}`)
      expect(res.headers['x-request-id']).toBeDefined()
    })

    it('answers the same bytes with 200 and the existing record, and stores one row', async () => {
      const { api, projectId } = await fixture()
      const first = await api.upload('pixel.png', 'first').expect(201)
      const second = await api.upload('pixel.png', 'ignored').expect(200)
      expect(second.body).toEqual(first.body)
      const rows = app.get<Model<AssetDocument>>(getModelToken(Asset.name))
      expect(await rows.countDocuments({ projectId })).toBe(1)
    })

    it('records the orientation a viewer sees and strips EXIF from the stored bytes', async () => {
      const { api } = await fixture()
      const res = await api.upload('rotated.jpg').expect(201)
      expect(res.body).toMatchObject({ mime: 'image/jpeg', width: 300, height: 400 })
      const rows = app.get<Model<AssetDocument>>(getModelToken(Asset.name))
      const row = await rows.findById(res.body.id).lean().exec()
      const stored = await app.get<AssetStore>(ASSET_STORE).get(row!.storageKey)
      const meta = await sharp(await drain(stored!.stream)).metadata()
      expect(meta.width).toBe(300)
      expect(meta.orientation).toBeUndefined()
      expect(meta.exif).toBeUndefined()
      // And the record describes *those* bytes.
      expect(res.body.size).toBe(stored!.size)
    })

    it('strips a photo’s EXIF and dedups on the stripped bytes', async () => {
      const { api } = await fixture()
      const res = await api.upload('photo.jpg').expect(201)
      const bytes = readFileSync(join(FIXTURES, 'photo.jpg'))
      expect(res.body.size).not.toBe(bytes.length)
      await api.upload('photo.jpg').expect(200)
    })

    it('sniffs the type and ignores the name: a renamed executable is refused', async () => {
      const { api } = await fixture()
      const res = await api.upload('renamed.png').expect(422)
      expect(res.body.fields).toEqual({ file: 'Files of type "application/x-msdownload" are not allowed.' })
      const unknown = await api.upload('unknown.bin').expect(422)
      expect(unknown.body.fields).toEqual({ file: 'This file type is not recognised.' })
      const text = await api.upload([Buffer.from('just text'), 'notes.txt']).expect(422)
      expect(text.body.fields).toEqual({ file: 'This file type is not recognised.' })
    })

    it('accepts a clean SVG as-is and refuses a scripted one', async () => {
      const { api } = await fixture()
      const ok = await api.upload('clean.svg').expect(201)
      expect(ok.body).toMatchObject({ mime: 'image/svg+xml', width: null, height: null, variants: null })
      expect(ok.body.size).toBe(readFileSync(join(FIXTURES, 'clean.svg')).length)
      const bad = await api.upload('scripted.svg').expect(422)
      expect(bad.body.fields).toEqual({ file: UNSAFE_SVG })
    })

    it('marks an animated GIF and stores both GIFs byte for byte', async () => {
      const { api } = await fixture()
      const animated = await api.upload('animated.gif').expect(201)
      expect(animated.body).toMatchObject({ mime: 'image/gif', animated: true, variants: null, width: 1, height: 1 })
      const still = await api.upload('still.gif').expect(201)
      expect(still.body).toMatchObject({ mime: 'image/gif', animated: false, variants: { widths: [], formats: ['webp', 'avif', 'jpeg', 'png'] } })
      expect(still.body.size).toBe(readFileSync(join(FIXTURES, 'still.gif')).length)
    })

    it('takes a PDF with no dimensions', async () => {
      const { api } = await fixture()
      const res = await api.upload('sample.pdf').expect(201)
      expect(res.body).toMatchObject({ mime: 'application/pdf', width: null, height: null, animated: false, variants: null })
    })

    it('refuses no file, two files, a long alt and a non-multipart body', async () => {
      const { api, cookie, slug } = await fixture()
      let res = await request(app.getHttpServer()).post(`/api/v1/projects/${slug}/assets`).set('Cookie', cookie).field('alt', 'x').expect(422)
      expect(res.body.fields).toEqual({ file: 'Choose a file.' })
      res = await request(app.getHttpServer()).post(`/api/v1/projects/${slug}/assets`).set('Cookie', cookie)
        .attach('file', join(FIXTURES, 'pixel.png')).attach('file', join(FIXTURES, 'sample.pdf')).expect(422)
      expect(res.body.fields).toEqual({ _form: 'Upload one file per request.' })
      res = await api.upload('pixel.png', 'x'.repeat(501)).expect(422)
      expect(res.body.fields).toEqual({ alt: 'Use at most 500 characters.' })
      res = await request(app.getHttpServer()).post(`/api/v1/projects/${slug}/assets`).set('Cookie', cookie).send({ file: 'x' }).expect(422)
      expect(res.body.fields).toEqual({ file: 'Choose a file.' })
    })

    it('normalises the filename and falls back to upload<ext>', async () => {
      const { api } = await fixture()
      const bytes = readFileSync(join(FIXTURES, 'pixel.png'))
      let res = await api.upload([bytes, '../../etc/  My  Logo.png']).expect(201)
      expect(res.body.name).toBe('My Logo.png')
      // Different bytes, so no dedup; a name of nothing but a control character falls back to the type's extension.
      res = await api.upload([readFileSync(join(FIXTURES, 'still.gif')), '\u0000']).expect(201)
      expect(res.body.name).toBe('upload.gif')
    })

    it('is for editors and content:write keys, environment-bound ones included', async () => {
      const it = await fixture()
      const viewer = await registerAndLogin(app)
      await request(app.getHttpServer()).post(`/api/v1/projects/${it.slug}/members`).set('Cookie', it.cookie)
        .send({ email: viewer.user.email, role: 'viewer' }).expect(201)
      await assets(app, viewer.cookie, it.slug).upload('pixel.png').expect(403)
      await assets(app, viewer.cookie, it.slug).list().expect(200)
      const bound = await createKey(app, it.cookie, it.slug, { kind: 'cli', scopes: ['content:read', 'content:write'], env: 'main' })
      await assets(app, basicAuth(bound.keyId, bound.secret), it.slug).upload('pixel.png').expect(201)
      const reader = await createKey(app, it.cookie, it.slug, { kind: 'cli', scopes: ['content:read'] })
      await assets(app, basicAuth(reader.keyId, reader.secret), it.slug).upload('sample.pdf').expect(403)
      const deliveryKey = await createKey(app, it.cookie, it.slug, { kind: 'delivery', env: 'main' })
      await assets(app, basicAuth(deliveryKey.keyId, deliveryKey.secret), it.slug).list().expect(403)
    })
  })

  describe('list', () => {
    it('pages newest first, searches names and filters by type or family', async () => {
      const { api } = await fixture()
      const png = await api.upload('pixel.png').expect(201)
      const pdf = await api.upload('sample.pdf').expect(201)
      const svg = await api.upload('clean.svg').expect(201)

      let res = await api.list({ limit: 2 }).expect(200)
      expect(res.body.items.map((a: { id: string }) => a.id)).toEqual([svg.body.id, pdf.body.id])
      expect(res.body.usage).toEqual({ bytes: png.body.size + pdf.body.size + svg.body.size, quotaBytes: 5 * 1024 * 1024 * 1024 })
      res = await api.list({ limit: 2, cursor: res.body.nextCursor }).expect(200)
      expect(res.body.items.map((a: { id: string }) => a.id)).toEqual([png.body.id])
      expect(res.body.nextCursor).toBeNull()

      res = await api.list({ q: 'SAMPLE' }).expect(200)
      expect(res.body.items.map((a: { id: string }) => a.id)).toEqual([pdf.body.id])
      res = await api.list({ mime: 'image/*' }).expect(200)
      expect(res.body.items.map((a: { id: string }) => a.id)).toEqual([svg.body.id, png.body.id])
      res = await api.list({ mime: ['image/png', 'application/pdf'] }).expect(200)
      expect(res.body.items.map((a: { id: string }) => a.id)).toEqual([pdf.body.id, png.body.id])
      res = await api.list({ q: 'a(b' }).expect(200)
      expect(res.body.items).toEqual([])
    })

    it('refuses what it cannot answer, on the field', async () => {
      const { api } = await fixture()
      let res = await api.list({ mime: 'png' }).expect(422)
      expect(res.body.fields).toEqual({ mime: 'Use a type like image/png, or a family like image/*.' })
      res = await api.list({ limit: 0 }).expect(422)
      expect(res.body.fields).toEqual({ limit: 'Ask for between 1 and 100 assets.' })
      res = await api.list({ cursor: 'nope' }).expect(422)
      expect(res.body.fields).toEqual({ cursor: 'Use the cursor from the previous page, or leave it out to start again.' })
      res = await api.list({ q: 'x'.repeat(101) }).expect(422)
      expect(res.body.fields).toEqual({ q: 'Use at most 100 characters.' })
      res = await api.list({ mime: Array.from({ length: 21 }, () => 'image/png') }).expect(422)
      expect(res.body.fields).toEqual({ mime: 'Filter by at most 20 types.' })
    })
  })

  describe('get, patch, delete', () => {
    it('reads one asset, and 404s an unparseable id or another project’s', async () => {
      const a = await fixture()
      const b = await fixture()
      const created = await a.api.upload('pixel.png').expect(201)
      const res = await a.api.get(created.body.id).expect(200)
      expect(res.body).toEqual(created.body)
      for (const id of ['not-an-id', '66f1c0b8a1b2c3d4e5f60718', created.body.id.toUpperCase()]) {
        const missing = await a.api.get(id).expect(404)
        expect(missing.body).toEqual({ error: 'not_found', message: 'No such asset.' })
      }
      await b.api.get(created.body.id).expect(404)
      await b.api.patch(created.body.id, { alt: 'x' }).expect(404)
      await b.api.del(created.body.id).expect(404)
    })

    it('renames, sets and clears alt, and refuses what it cannot take', async () => {
      const { api } = await fixture()
      const created = await api.upload('pixel.png').expect(201)
      let res = await api.patch(created.body.id, { name: ' logo v2.png ', alt: 'The logo' }).expect(200)
      expect(res.body).toMatchObject({ name: 'logo v2.png', alt: 'The logo' })
      res = await api.patch(created.body.id, { alt: null }).expect(200)
      expect(res.body.alt).toBeNull()
      res = await api.patch(created.body.id, { name: '  ' }).expect(422)
      expect(res.body.fields).toEqual({ name: 'Enter a name.' })
      res = await api.patch(created.body.id, { name: 'x'.repeat(201) }).expect(422)
      expect(res.body.fields).toEqual({ name: 'Use at most 200 characters.' })
      res = await api.patch(created.body.id, { alt: 'x'.repeat(501) }).expect(422)
      expect(res.body.fields).toEqual({ alt: 'Use at most 500 characters.' })
      res = await api.patch(created.body.id, { mime: 'image/png' }).expect(422)
      expect(res.body.fields).toEqual({ mime: 'Unknown field.' })
    })

    it('deletes the row and the bytes, and lowers the counter', async () => {
      const { api, projectId } = await fixture()
      const created = await api.upload('wide.png').expect(201)
      const rows = app.get<Model<AssetDocument>>(getModelToken(Asset.name))
      const key = (await rows.findById(created.body.id).lean().exec())!.storageKey
      const store = app.get<AssetStore>(ASSET_STORE)
      expect(await store.head(key)).not.toBeNull()

      await api.del(created.body.id).expect(204)
      await api.get(created.body.id).expect(404)
      expect(await store.head(key)).toBeNull()
      const projects = app.get<Model<ProjectDocument>>(getModelToken(Project.name))
      expect((await projects.findById(projectId).lean().exec())!.assetBytes).toBe(0)
      // The bytes are free to come back as a new asset.
      const again = await api.upload('wide.png').expect(201)
      expect(again.body.id).not.toBe(created.body.id)
    })

    it('answers an empty references list for an unused asset', async () => {
      const { api } = await fixture()
      const created = await api.upload('pixel.png').expect(201)
      const res = await api.references(created.body.id).expect(200)
      expect(res.body).toEqual({ usedBy: [] })
    })
  })

  it('tells the dashboard the cap on the project view', async () => {
    const { cookie, slug } = await fixture()
    const res = await request(app.getHttpServer()).get(`/api/v1/projects/${slug}`).set('Cookie', cookie).expect(200)
    expect(res.body.limits).toEqual({ assetMaxBytes: 25 * 1024 * 1024 })
  })
})

describe('an upload over the cap', () => {
  let harness: TestApp
  let api: AssetsClient
  beforeAll(async () => {
    harness = await withTestApp({ env: { ASSET_MAX_BYTES: '64kb' } })
    const { cookie } = await registerAndLogin(harness.app)
    const project = await createProject(harness.app, cookie)
    api = assets(harness.app, cookie, project.slug)
  })
  afterAll(() => harness?.close())

  it('is a 413 with the configured cap in its sentence, and leaves nothing behind', async () => {
    const res = await api.upload('noise.jpg').expect(413)
    expect(res.body).toEqual({ error: 'payload_too_large', message: 'Files may be at most 64 KB.' })
    const list = await api.list().expect(200)
    expect(list.body.items).toEqual([])
    expect(list.body.usage.bytes).toBe(0)
  })

  it('still takes a file under it', async () => {
    await api.upload('pixel.png').expect(201)
  })
})

describe('a project at its quota', () => {
  let harness: TestApp
  let api: AssetsClient
  beforeAll(async () => {
    harness = await withTestApp({ env: { ASSET_PROJECT_QUOTA_BYTES: '64kb' } })
    const { cookie } = await registerAndLogin(harness.app)
    const project = await createProject(harness.app, cookie)
    api = assets(harness.app, cookie, project.slug)
  })
  afterAll(() => harness?.close())

  it('refuses with 409 quota_exceeded, names the numbers, and reverses the reservation', async () => {
    const small = await api.upload('pixel.png').expect(201)
    const res = await api.upload('noise.jpg').expect(409)
    expect(res.body).toEqual({
      error: 'quota_exceeded',
      message: expect.stringMatching(/^This project has used .* of its 64 KB; delete something first\.$/),
      usedBytes: small.body.size,
      quotaBytes: 64 * 1024,
    })
    const list = await api.list().expect(200)
    expect(list.body.usage).toEqual({ bytes: small.body.size, quotaBytes: 65536 })
    await api.del(small.body.id).expect(204)
    await api.upload('still.gif').expect(201)
  })
})

describe('the upload rate limit', () => {
  let harness: TestApp
  let api: AssetsClient
  beforeAll(async () => {
    harness = await withTestApp({ env: { ASSET_UPLOAD_RATE_LIMIT: '2', ASSET_UPLOAD_RATE_LIMIT_WINDOW_MS: '60000' } })
    const { cookie } = await registerAndLogin(harness.app)
    const project = await createProject(harness.app, cookie)
    api = assets(harness.app, cookie, project.slug)
  })
  afterAll(() => harness?.close())

  it('counts per actor and answers 429 with Retry-After before reading the body', async () => {
    await api.upload('pixel.png').expect(201)
    await api.upload('pixel.png').expect(200)
    const res = await api.upload('sample.pdf').expect(429)
    expect(res.body).toEqual({ error: 'rate_limited', message: expect.any(String) })
    expect(res.headers['retry-after']).toBe('60')
    const list = await api.list().expect(200)
    expect(list.body.items).toHaveLength(1)
  })
})
```
Also in `projects.e2e-spec.ts`: wherever a whole `ProjectView` is compared with `toEqual`, add `limits: { assetMaxBytes: 26214400 }`; in `views.e2e-spec.ts` the `ProjectView` schema check already runs against a real response and `projectViewSchema` gains `limits`, and an `AssetView`/`AssetPage` check is added: upload `pixel.png` through `assets()` and `expectMatches(assetViewSchema, res.body)`, `expectMatches(assetPageSchema, list.body)`.

`openapi.spec.ts` `ROUTES` gains, in sort order:
```
  '/api/v1/projects/{project}/assets',
  '/api/v1/projects/{project}/assets/{id}',
  '/api/v1/projects/{project}/assets/{id}/references',
```

- [ ] **Step 4: Run to verify failure** — `npm test -w apps/api -- asset-name svg-scanner field-error assets.e2e openapi views.e2e`. Expected: module-not-found and 404s.

- [ ] **Step 5: Implement**

`apps/api/src/assets/asset-name.ts`:
```ts
export const MAX_NAME_LENGTH = 200
export const MAX_ALT_LENGTH = 500

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp', 'image/avif': '.avif',
  'image/svg+xml': '.svg', 'application/pdf': '.pdf', 'video/mp4': '.mp4', 'video/webm': '.webm',
  'audio/mpeg': '.mp3', 'font/woff2': '.woff2',
}

export const extensionFor = (mime: string): string => EXTENSIONS[mime] ?? ''

/**
 * A display name a header and a filesystem can both hold (§3.1, §10): NFC, no
 * path, no control characters, one space between words, at most 200
 * characters, and `upload<ext>` when nothing is left.
 */
export function normaliseAssetName(raw: string | undefined, mime: string): string {
  const base = (raw ?? '').normalize('NFC').split(/[/\\]/).pop() ?? ''
  const cleaned = Array.from(base.replace(/\p{Cc}/gu, '').replace(/\s+/g, ' ').trim())
    .slice(0, MAX_NAME_LENGTH)
    .join('')
    .trim()
  return cleaned === '' ? `upload${extensionFor(mime)}` : cleaned
}
```

`apps/api/src/assets/upload-reader.ts`:
```ts
import busboy from 'busboy'
import type { Request } from 'express'
import { createHash, randomBytes } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'

export type UploadFile = { path: string; size: number; sha256: string; filename: string | undefined }

export type UploadRead =
  | { kind: 'file'; file: UploadFile; alt: string | undefined }
  | { kind: 'no-file'; alt: string | undefined }
  | { kind: 'too-large' }
  | { kind: 'extra-file' }

/**
 * The one file part of a multipart upload, spooled to `os.tmpdir()` while its
 * sha256 is computed (§5.2). busboy rather than an interceptor so the cap
 * trips *while* the bytes arrive: the moment `fileSize` is hit the part is
 * discarded, and the rest of the body is drained so the 413 can be written on
 * an intact connection. The caller removes the temp file when it is done.
 */
export function readUpload(req: Request, maxBytes: number): Promise<UploadRead> {
  return new Promise((resolve, reject) => {
    let parser: busboy.Busboy
    try {
      parser = busboy({ headers: req.headers, limits: { fileSize: maxBytes, fields: 8, fieldSize: 4096 } })
    } catch {
      // Not multipart at all: the same answer as a multipart with no file part.
      resolve({ kind: 'no-file', alt: undefined })
      req.resume()
      return
    }

    let alt: string | undefined
    let file: UploadFile | null = null
    let outcome: 'too-large' | 'extra-file' | null = null
    const temps: string[] = []
    let writes: Promise<void> = Promise.resolve()

    parser.on('field', (name, value) => {
      if (name === 'alt') alt = value
    })
    parser.on('file', (name, stream, info) => {
      if (name !== 'file' || file !== null || outcome !== null) {
        if (name === 'file' && outcome === null) outcome = 'extra-file'
        stream.resume()
        return
      }
      const path = join(tmpdir(), `quillet-upload-${randomBytes(8).toString('hex')}`)
      temps.push(path)
      const hash = createHash('sha256')
      let size = 0
      stream.on('data', (chunk: Buffer) => {
        hash.update(chunk)
        size += chunk.length
      })
      stream.on('limit', () => {
        outcome = 'too-large'
      })
      writes = writes.then(() =>
        pipeline(stream, createWriteStream(path)).then(() => {
          if (outcome === null) file = { path, size, sha256: hash.digest('hex'), filename: info.filename }
        }),
      )
    })
    parser.on('error', reject)
    parser.on('close', () => {
      void writes
        .then(async () => {
          if (outcome !== null) {
            await Promise.all(temps.map((t) => rm(t, { force: true })))
            resolve({ kind: outcome })
          } else if (file === null) {
            resolve({ kind: 'no-file', alt })
          } else {
            resolve({ kind: 'file', file, alt })
          }
        })
        .catch(reject)
    })
    req.pipe(parser)
  })
}
```

`apps/api/src/assets/sniff.ts`:
```ts
import { fileTypeFromBuffer } from 'file-type'
import { open } from 'node:fs/promises'

/** What `file-type` reads to decide; the rest of the file is never consulted. */
const SNIFF_BYTES = 4100
/** How much of a would-be SVG the opener check reads. */
const SVG_HEAD_BYTES = 64 * 1024

/** `file-type` labels an XML prolog as XML; an SVG behind one is still an SVG. */
const XML_TYPES = new Set(['application/xml', 'text/xml'])

async function head(path: string, bytes: number): Promise<Buffer> {
  const handle = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(bytes)
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

/**
 * Whether decoded text opens with an `<svg` element, after any BOM, XML
 * declaration, comments and DOCTYPE — the only signature an SVG has.
 */
export function looksLikeSvg(text: string): boolean {
  const body = text.replace(/^\uFEFF/, '')
  return /^\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>/]/i.test(body)
}

/**
 * What the bytes are, or `null` when nothing recognises them (§5.2). The
 * declared `Content-Type` and the filename's extension are never consulted.
 */
export async function sniffMime(path: string): Promise<string | null> {
  const found = await fileTypeFromBuffer(await head(path, SNIFF_BYTES))
  if (found && !XML_TYPES.has(found.mime)) return found.mime
  const text = (await head(path, SVG_HEAD_BYTES)).toString('utf8')
  return looksLikeSvg(text) ? 'image/svg+xml' : null
}
```
**Ruling (amend spec §5.2 in this commit):** `file-type` reports `application/xml` for a file that opens with an XML declaration, so the SVG check also runs when the sniff answered an XML type, not only when it answered nothing.

`apps/api/src/assets/svg-scanner.ts`:
```ts
/** What a refused SVG is told: one sentence, because the uploader is the one who can fix it. */
export const UNSAFE_SVG =
  'This SVG contains scripts, event handlers or external references; remove them first.'

/**
 * A refusal rather than a rewrite (§7.5): a sanitiser would change the bytes,
 * and the bytes are the asset. Every expression is anchored on a literal so
 * none can backtrack; `[^>]*` runs are bounded by the next `>`.
 */
const RULES: [name: string, pattern: RegExp][] = [
  ['script', /<script/i],
  ['event handler', /\son[a-z]+\s*=/i],
  ['javascript: url', /javascript:/i],
  ['foreignObject', /<foreignobject/i],
  ['entity declaration', /<!entity/i],
  // Any `href`/`xlink:href` — on `<use>`, `<image>`, `<a>` or anything else —
  // whose value is not a fragment or an inline image.
  ['external reference', /\s(?:xlink:)?href\s*=\s*["']?\s*(?!#|data:image\/)/i],
]

/** The name of the first rule the text trips, or `null` when it trips none. */
export function scanSvg(text: string): string | null {
  for (const [name, pattern] of RULES) if (pattern.test(text)) return name
  return null
}
```

`apps/api/src/assets/image-probe.ts`:
```ts
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'

/** The most pixels an upload may hold, and the most a variant will ever decode (§5.2, §7.6). */
export const MAX_PIXELS = 50_000_000

/** Two transforms per process at once; the queue in `VariantsService` bounds the rest. */
sharp.concurrency(2)

/** Raster types stored after one orientation-and-strip pass (§7.3). */
const STRIPPED = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/tiff'])
/** Raster types a variant can be made of (§7.1); an animated GIF is excluded by the row. */
const VARIANT_SOURCES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif'])

export const isStrippable = (mime: string): boolean => STRIPPED.has(mime)
export const isVariantSource = (mime: string): boolean => VARIANT_SOURCES.has(mime)
export const isProbed = (mime: string): boolean => mime.startsWith('image/') && mime !== 'image/svg+xml'

export type Probe =
  | { outcome: 'ok'; width: number; height: number; animated: boolean }
  | { outcome: 'unreadable' }
  | { outcome: 'too-large' }

/** Dimensions as a viewer sees them: EXIF orientation 5–8 swaps the axes. */
export async function probeImage(path: string): Promise<Probe> {
  let meta: sharp.Metadata
  try {
    meta = await sharp(path, { limitInputPixels: MAX_PIXELS }).metadata()
  } catch {
    return { outcome: 'unreadable' }
  }
  if (!meta.width || !meta.height) return { outcome: 'unreadable' }
  if (meta.width * meta.height > MAX_PIXELS) return { outcome: 'too-large' }
  const swap = (meta.orientation ?? 1) >= 5
  return {
    outcome: 'ok',
    width: swap ? meta.height : meta.width,
    height: swap ? meta.width : meta.height,
    animated: (meta.pages ?? 1) > 1,
  }
}

/**
 * One pass: orientation applied, every metadata block gone, the same format
 * back (§7.3). Writes beside the input and returns the new path; the caller
 * owns both files.
 */
export async function stripRaster(path: string, mime: string): Promise<string> {
  const out = join(tmpdir(), `quillet-strip-${randomBytes(8).toString('hex')}`)
  const image = sharp(path, { limitInputPixels: MAX_PIXELS }).rotate()
  switch (mime) {
    case 'image/jpeg':
      image.jpeg({ quality: 92, mozjpeg: true })
      break
    case 'image/png':
      image.png()
      break
    case 'image/webp':
      image.webp({ quality: 90 })
      break
    case 'image/avif':
      image.avif({ quality: 60 })
      break
    case 'image/tiff':
      image.tiff()
      break
  }
  await image.toFile(out)
  return out
}
```
**Ruling (amend spec §7.3 in this commit):** "pixels untouched" holds for PNG; JPEG, WebP and AVIF are re-encoded at the qualities above because applying orientation is a decode. HEIC is not in the stripped set — the prebuilt `sharp` cannot decode it — so an operator who allow-lists `image/heic` gets it stored byte for byte with `width`/`height` `null`.

`apps/api/src/common/errors/asset-in-use.ts`:
```ts
import { HttpException, HttpStatus } from '@nestjs/common'

/** One live document, in one environment, that names the asset. */
export type AssetReferrer = { env: string; key: string; locale: string }

export const ASSET_IN_USE = 'This file is used by documents; remove it from them first.'

/**
 * The document `in_use` with one more field: an asset's referrers live in more
 * than one environment, and the refusal has to say which (§5.4).
 */
export class AssetInUseException extends HttpException {
  constructor(usedBy: AssetReferrer[]) {
    super({ error: 'in_use', message: ASSET_IN_USE, usedBy }, HttpStatus.CONFLICT)
  }
}
```
`quota-exceeded.ts`:
```ts
import { HttpException, HttpStatus } from '@nestjs/common'
import { formatBytes } from '../bytes'

export class QuotaExceededException extends HttpException {
  constructor(usedBytes: number, quotaBytes: number) {
    super(
      {
        error: 'quota_exceeded',
        message: `This project has used ${formatBytes(usedBytes)} of its ${formatBytes(quotaBytes)}; delete something first.`,
        usedBytes,
        quotaBytes,
      },
      HttpStatus.CONFLICT,
    )
  }
}
```
`storage-unavailable.ts`:
```ts
import { HttpException, HttpStatus } from '@nestjs/common'

/** A store that was there at boot and is not now: the asset routes say so, `/readyz` does not (§4.5). */
export class StorageUnavailableException extends HttpException {
  constructor() {
    super({ error: 'unavailable', message: 'Storage is unavailable; try again shortly.' }, HttpStatus.SERVICE_UNAVAILABLE)
  }
}
```

`apps/api/src/common/errors/field-error.ts` — in `zodToFields`, before the generic branch:
```ts
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) {
        const path = [...issue.path, key].join('.')
        if (!(path in fields)) fields[path] = 'Unknown field.'
      }
      continue
    }
```

`apps/api/src/auth/guards/rate-limit.guard.ts` — in `canActivate`, before throwing the 429:
```ts
      // Seconds until the window can have rolled over: what a client that
      // honours the header waits, and what a dashboard shows in its sentence.
      context.switchToHttp().getResponse<Response>().setHeader('Retry-After', String(Math.ceil(this.options.windowMs(config) / 1000)))
```

`apps/api/src/assets/upload-rate-limit.guard.ts`:
```ts
import { UnauthorizedException } from '@nestjs/common'
import { actorRef } from '../auth/actor'
import { RateLimitGuard } from '../auth/guards/rate-limit.guard'
import { NOT_SIGNED_IN } from '../auth/guards/session.guard'

/**
 * Per actor — `user:<id>` or `key:<keyId>` — because an upload is an
 * authenticated act, and per address would pool every editor behind one
 * office NAT into one budget. Mounted on the handler, after `ActorGuard`, so
 * a refused upload costs nothing: the body is never read (§5.2 step 1).
 */
export const AssetUploadRateLimitGuard = RateLimitGuard.with({
  keyOf: (req) => {
    if (!req.actor) throw new UnauthorizedException(NOT_SIGNED_IN)
    return `assets.upload:${actorRef(req.actor)}`
  },
  limit: (config) => config.assets.uploadRateLimit,
  windowMs: (config) => config.assets.uploadRateLimitWindowMs,
})
```

`apps/api/src/assets/asset-urls.ts`:
```ts
import { Injectable } from '@nestjs/common'
import { ConfigService } from '../config/config.module'

/** `${ASSET_PUBLIC_URL || BASE_URL}/d/v1/{project}/assets/{id}` — the one place the shape is written. */
@Injectable()
export class AssetUrls {
  constructor(private readonly config: ConfigService) {}

  urlOf(projectSlug: string, id: string): string {
    const { baseUrl, assets } = this.config.get()
    return `${assets.publicUrl ?? baseUrl.replace(/\/$/, '')}/d/v1/${projectSlug}/assets/${id}`
  }
}
```

`apps/api/src/assets/views.ts`:
```ts
import { isVariantSource } from './image-probe'
import type { Asset } from './schemas/asset.schema'

export const VARIANT_FORMATS = ['webp', 'avif', 'jpeg', 'png'] as const
export type VariantFormat = (typeof VARIANT_FORMATS)[number]

export type AssetVariants = { widths: number[]; formats: string[] }

export type AssetView = {
  id: string
  name: string
  mime: string
  size: number
  sha256: string
  width: number | null
  height: number | null
  animated: boolean
  alt: string | null
  url: string
  /** Present for a raster image a variant can be made of; `null` for SVG, animated GIF and non-images. */
  variants: AssetVariants | null
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

/** `AssetView` minus what describes the upload: what a page needs to draw an `<img>` (§6.2). */
export type InlinedAsset = Pick<AssetView, 'id' | 'url' | 'name' | 'mime' | 'size' | 'width' | 'height' | 'alt' | 'variants'>

/** The row fields a view reads; structural so a lean row and a hydrated one both fit. */
export type AssetRow = Pick<Asset, '_id' | 'name' | 'mime' | 'size' | 'sha256' | 'width' | 'height' | 'animated' | 'alt' | 'createdBy' | 'createdAt' | 'updatedAt'>

/**
 * The configured widths not above the image's own, so a consumer builds a
 * `srcset` without knowing the configuration and never asks for an upscale.
 */
export function variantsOf(asset: Pick<AssetRow, 'mime' | 'animated' | 'width'>, widths: number[]): AssetVariants | null {
  if (!isVariantSource(asset.mime) || asset.animated || asset.width === null) return null
  const own = asset.width
  return { widths: widths.filter((w) => w <= own), formats: [...VARIANT_FORMATS] }
}

export function toInlinedAsset(asset: AssetRow, url: string, widths: number[]): InlinedAsset {
  return {
    id: asset._id, url, name: asset.name, mime: asset.mime, size: asset.size,
    width: asset.width, height: asset.height, alt: asset.alt, variants: variantsOf(asset, widths),
  }
}

export function toAssetView(asset: AssetRow, url: string, widths: number[]): AssetView {
  return {
    ...toInlinedAsset(asset, url, widths),
    sha256: asset.sha256, animated: asset.animated,
    createdBy: asset.createdBy, createdAt: asset.createdAt, updatedAt: asset.updatedAt,
  }
}

export type AssetPage = { items: AssetView[]; nextCursor: string | null; usage: { bytes: number; quotaBytes: number | null } }
export type AssetReferenceUse = { env: string; key: string; locale: string; path: string }
export type AssetReferencesView = { usedBy: AssetReferenceUse[] }
```

`apps/api/src/assets/views.schema.ts` — `strictObject`s mirroring the above (`assetVariantsSchema`, `assetViewSchema`, `assetPageSchema` with `usage: { bytes, quotaBytes: nullable }`, `inlinedAssetSchema`, `assetReferenceUseSchema`, `assetReferencesViewSchema`), each with a `.meta({ description })` in the voice of `documents/views.schema.ts`; `projects/views.schema.ts` gains `limits: projectLimitsSchema` where `projectLimitsSchema = z.strictObject({ assetMaxBytes: z.number() }).meta({ description: 'The configured caps a client should check before it sends: today the largest single upload, in bytes.' })`.

`apps/api/src/projects/views.ts` — `ProjectView.limits: { assetMaxBytes: number }`; `toProjectView(project, role, limits: ProjectLimits)`; `projects.controller.ts` injects `ConfigService` and passes `{ assetMaxBytes: this.config.get().assets.maxBytes }` at all four call sites.

`apps/api/src/assets/inputs.ts`:
```ts
import { z } from 'zod'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { MAX_ALT_LENGTH, MAX_NAME_LENGTH } from './asset-name'

export const COULD_NOT_LIST = 'Could not list the files.'
export const COULD_NOT_UPLOAD = 'Could not upload the file.'
export const COULD_NOT_SAVE = 'Could not save the file.'
export const NO_SUCH_ASSET = 'No such asset.'

export const MAX_LIST = 100
export const DEFAULT_LIST = 50
export const MAX_MIME_FILTERS = 20
export const MAX_QUERY = 100
export const MIME_FILTER_PATTERN = /^[a-z]+\/(\*|[a-z0-9.+-]+)$/
export const BAD_MIME_FILTER = 'Use a type like image/png, or a family like image/*.'
export const BAD_CURSOR = 'Use the cursor from the previous page, or leave it out to start again.'

/** A repeated query parameter arrives as an array; a single one as a string. */
const repeatable = z.union([z.string(), z.array(z.string())]).transform((v) => (Array.isArray(v) ? v : [v]))

export const listAssetsQuerySchema = z.object({
  q: z.string().max(MAX_QUERY, `Use at most ${MAX_QUERY} characters.`).optional()
    .meta({ description: 'A case-insensitive substring of the name.' }),
  mime: repeatable.optional()
    .refine((list) => !list || list.length <= MAX_MIME_FILTERS, `Filter by at most ${MAX_MIME_FILTERS} types.`)
    .refine((list) => !list || list.every((m) => MIME_FILTER_PATTERN.test(m)), BAD_MIME_FILTER)
    .meta({ description: 'A full type (`image/png`) or a family (`image/*`); repeat it to OR several.' }),
  limit: z.string().optional()
    .transform((v) => (v === undefined || v === '' ? DEFAULT_LIST : Number(v)))
    .refine((v) => Number.isInteger(v) && v >= 1 && v <= MAX_LIST, `Ask for between 1 and ${MAX_LIST} assets.`)
    .meta({ description: `1 to ${MAX_LIST}, ${DEFAULT_LIST} by default.` }),
  cursor: z.string().optional().meta({ description: 'The `nextCursor` of the previous page. Opaque.' }),
})

export type ListAssetsQuery = { q: string | null; mime: string[]; limit: number; cursor: AssetCursor | null }
export type AssetCursor = { createdAt: Date; id: string }

export function parseListAssetsQuery(raw: unknown): ListAssetsQuery {
  const parsed = listAssetsQuerySchema.safeParse(raw)
  if (!parsed.success) throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_LIST)
  return {
    q: parsed.data.q || null,
    mime: parsed.data.mime ?? [],
    limit: parsed.data.limit,
    cursor: decodeAssetCursor(parsed.data.cursor),
  }
}

/** `[createdAt ms, id]`, base64url — keyset on `(createdAt desc, _id desc)`. */
export function encodeAssetCursor(cursor: AssetCursor): string {
  return Buffer.from(JSON.stringify([cursor.createdAt.getTime(), cursor.id])).toString('base64url')
}

export function decodeAssetCursor(raw: string | undefined): AssetCursor | null {
  if (raw === undefined || raw === '') return null
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
    if (Array.isArray(parsed) && parsed.length === 2 && Number.isInteger(parsed[0]) && typeof parsed[1] === 'string') {
      return { createdAt: new Date(parsed[0]), id: parsed[1] }
    }
  } catch {
    // Falls through: a cursor is ours or it is nothing.
  }
  throw new FieldValidationException({ cursor: BAD_CURSOR }, COULD_NOT_LIST)
}

export const patchAssetSchema = z.strictObject({
  name: z.string('Enter a name.').max(MAX_NAME_LENGTH, `Use at most ${MAX_NAME_LENGTH} characters.`).optional(),
  alt: z.string().max(MAX_ALT_LENGTH, `Use at most ${MAX_ALT_LENGTH} characters.`).nullable().optional(),
})
export type PatchAssetInput = z.infer<typeof patchAssetSchema>

/** A regular expression that matches `text` literally, for the name search. */
export const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
```

`apps/api/src/assets/assets.service.ts`:
```ts
import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { rm, stat } from 'node:fs/promises'
import type { Actor } from '../auth/actor'
import { actorRef } from '../auth/actor'
import { AssetInUseException, type AssetReferrer } from '../common/errors/asset-in-use'
import { FieldValidationException } from '../common/errors/field-error'
import { QuotaExceededException } from '../common/errors/quota-exceeded'
import { StorageUnavailableException } from '../common/errors/storage-unavailable'
import { ConfigService } from '../config/config.module'
import { isDuplicateKeyOn } from '../db/duplicate-key'
import { DocumentVersion, type DocumentVersionDocument } from '../documents/schemas/document-version.schema'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import { Environment, type EnvironmentDocument } from '../environments/schemas/environment.schema'
import { Project, type ProjectDocument } from '../projects/schemas/project.schema'
import { newAssetId, isAssetId } from './asset-id'
import { MAX_ALT_LENGTH, normaliseAssetName } from './asset-name'
import { collectAssetReferences } from './asset-references'
import { AssetUrls } from './asset-urls'
import { ASSET_CHANGED, type AssetChangedEvent } from './assets.events'
import { isProbed, isStrippable, probeImage, stripRaster } from './image-probe'
import {
  COULD_NOT_SAVE, COULD_NOT_UPLOAD, NO_SUCH_ASSET, escapeRegExp, type ListAssetsQuery, type PatchAssetInput, encodeAssetCursor,
} from './inputs'
import { Asset, type AssetDocument } from './schemas/asset.schema'
import { sniffMime } from './sniff'
import { scanSvg, UNSAFE_SVG } from './svg-scanner'
import { ASSET_STORE, assetPrefix, originalKey, type AssetStore } from './store/asset-store'
import type { UploadFile } from './upload-reader'
import { toAssetView, type AssetPage, type AssetReferencesView, type AssetView } from './views'

/** Who is asking, for which project. Project-level: no environment (§5). */
export type AssetContext = { project: ProjectDocument; actor: Actor }

export const MAX_USED_BY = 50
export const MAX_REFERENCES = 200

const NOT_RECOGNISED = 'This file type is not recognised.'
const notAllowed = (mime: string) => `Files of type "${mime}" are not allowed.`
const TOO_MANY_PIXELS = 'Images may be at most 50 megapixels.'
const UNREADABLE_IMAGE = 'This image could not be read.'

async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

async function readWholeText(path: string): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of createReadStream(path)) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}

@Injectable()
export class AssetsService {
  private readonly logger = new Logger(AssetsService.name)

  constructor(
    @InjectModel(Asset.name) private readonly assets: Model<AssetDocument>,
    @InjectModel(Project.name) private readonly projects: Model<ProjectDocument>,
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name) private readonly versions: Model<DocumentVersionDocument>,
    @InjectModel(Environment.name) private readonly environments: Model<EnvironmentDocument>,
    @Inject(ASSET_STORE) private readonly store: AssetStore,
    private readonly config: ConfigService,
    private readonly urls: AssetUrls,
    private readonly events: EventEmitter2,
  ) {}

  private view(ctx: AssetContext, asset: AssetDocument): AssetView {
    return toAssetView(asset, this.urls.urlOf(ctx.project.slug, asset._id), this.config.get().assets.imageWidths)
  }

  /**
   * Steps 3–7 of §5.2, in order; step 1 is the guard and step 2 is
   * `readUpload`. Every temp file is removed on the way out, whatever happened.
   */
  async upload(ctx: AssetContext, file: UploadFile, alt: string | undefined): Promise<{ view: AssetView; created: boolean }> {
    if (alt !== undefined && alt.length > MAX_ALT_LENGTH) {
      throw new FieldValidationException({ alt: `Use at most ${MAX_ALT_LENGTH} characters.` }, COULD_NOT_UPLOAD)
    }
    const temps = [file.path]
    try {
      const { assets: settings } = this.config.get()

      // 3. Sniff.
      const mime = await sniffMime(file.path)
      if (mime === null) throw new FieldValidationException({ file: NOT_RECOGNISED }, COULD_NOT_UPLOAD)
      if (!settings.mimeAllowlist.includes(mime)) throw new FieldValidationException({ file: notAllowed(mime) }, COULD_NOT_UPLOAD)
      if (mime === 'image/svg+xml' && scanSvg(await readWholeText(file.path)) !== null) {
        throw new FieldValidationException({ file: UNSAFE_SVG }, COULD_NOT_UPLOAD)
      }

      // 4. Probe, then the strip pass — `sharp` only ever sees what `file-type` called an image.
      let width: number | null = null
      let height: number | null = null
      let animated = false
      let stored = { path: file.path, size: file.size, sha256: file.sha256 }
      if (isProbed(mime)) {
        const probe = await probeImage(file.path)
        if (probe.outcome === 'too-large') throw new FieldValidationException({ file: TOO_MANY_PIXELS }, COULD_NOT_UPLOAD)
        if (probe.outcome === 'unreadable') throw new FieldValidationException({ file: UNREADABLE_IMAGE }, COULD_NOT_UPLOAD)
        ;({ width, height, animated } = probe)
        if (isStrippable(mime) && !animated) {
          const stripped = await stripRaster(file.path, mime)
          temps.push(stripped)
          stored = { path: stripped, size: (await stat(stripped)).size, sha256: await sha256Of(stripped) }
        }
      }

      // 5. Dedup: the same bytes are the same asset; the caller's alt is ignored.
      const projectId = ctx.project._id
      const existing = await this.assets.findOne({ projectId, sha256: stored.sha256 }).exec()
      if (existing) return { view: this.view(ctx, existing), created: false }

      // 6. Quota, reserved atomically. A row written before the counter existed has no field yet.
      const quota = settings.projectQuotaBytes
      if (quota > 0) {
        const reserved = await this.projects.findOneAndUpdate(
          { _id: projectId, $or: [{ assetBytes: { $lte: quota - stored.size } }, { assetBytes: { $exists: false } }] },
          { $inc: { assetBytes: stored.size } },
        ).exec()
        if (!reserved) {
          const now = await this.projects.findById(projectId).select({ assetBytes: 1 }).lean<{ assetBytes?: number }>().exec()
          throw new QuotaExceededException(now?.assetBytes ?? 0, quota)
        }
      } else {
        await this.projects.updateOne({ _id: projectId }, { $inc: { assetBytes: stored.size } }).exec()
      }

      // 7. Store, then record. Anything that fails from here reverses the reservation.
      const id = newAssetId()
      const key = originalKey(projectId.toString(), id)
      try {
        await this.put(key, { path: stored.path, size: stored.size, mime })
        const created = await this.assets.create({
          _id: id, projectId, name: normaliseAssetName(file.filename, mime), mime, size: stored.size, sha256: stored.sha256,
          width, height, animated, alt: alt ?? null, storageKey: key, createdBy: actorRef(ctx.actor),
        })
        return { view: this.view(ctx, created), created: true }
      } catch (err) {
        await this.projects.updateOne({ _id: projectId }, { $inc: { assetBytes: -stored.size } }).exec()
        await this.store.deletePrefix(assetPrefix(projectId.toString(), id)).catch((reason: unknown) => this.report(key, reason))
        // The other uploader won the race on `(projectId, sha256)`: theirs is the answer.
        if (isDuplicateKeyOn(err, 'sha256')) {
          const winner = await this.assets.findOne({ projectId, sha256: stored.sha256 }).exec()
          if (winner) return { view: this.view(ctx, winner), created: false }
        }
        throw err
      }
    } finally {
      await Promise.all(temps.map((t) => rm(t, { force: true })))
    }
  }

  async list(ctx: AssetContext, query: ListAssetsQuery): Promise<AssetPage> {
    const projectId = ctx.project._id
    const clauses: Record<string, unknown>[] = [{ projectId }]
    if (query.q) clauses.push({ name: { $regex: escapeRegExp(query.q), $options: 'i' } })
    if (query.mime.length > 0) {
      // A family is a prefix match on the type; a full type is an equality. OR-ed, as the picker hands them over.
      clauses.push({
        $or: query.mime.map((m) => (m.endsWith('/*') ? { mime: { $regex: `^${escapeRegExp(m.slice(0, -1))}` } } : { mime: m })),
      })
    }
    if (query.cursor) {
      const { createdAt, id } = query.cursor
      clauses.push({ $or: [{ createdAt: { $lt: createdAt } }, { createdAt, _id: { $lt: id } }] })
    }
    const filter = { $and: clauses }
    const rows = await this.assets.find(filter).sort({ createdAt: -1, _id: -1 }).limit(query.limit + 1).exec()
    const page = rows.slice(0, query.limit)
    const last = page.at(-1)
    const project = await this.projects.findById(projectId).select({ assetBytes: 1 }).lean<{ assetBytes?: number }>().exec()
    const quota = this.config.get().assets.projectQuotaBytes
    return {
      items: page.map((row) => this.view(ctx, row)),
      nextCursor: rows.length > query.limit && last ? encodeAssetCursor({ createdAt: last.createdAt, id: last._id }) : null,
      usage: { bytes: project?.assetBytes ?? 0, quotaBytes: quota > 0 ? quota : null },
    }
  }

  /** The row, or a 404 that says nothing about whether the id exists elsewhere. */
  async rowOf(ctx: AssetContext, id: string): Promise<AssetDocument> {
    const found = isAssetId(id) ? await this.assets.findOne({ _id: id, projectId: ctx.project._id }).exec() : null
    if (!found) throw new NotFoundException(NO_SUCH_ASSET)
    return found
  }

  async byId(ctx: AssetContext, id: string): Promise<AssetView> {
    return this.view(ctx, await this.rowOf(ctx, id))
  }

  /** The rows of `ids` in one project, in one query — what delivery inlines from. */
  async byIds(projectId: Types.ObjectId | string, ids: string[]): Promise<AssetDocument[]> {
    if (ids.length === 0) return []
    return this.assets.find({ projectId: new Types.ObjectId(projectId), _id: { $in: ids } }).exec()
  }

  async patch(ctx: AssetContext, id: string, input: PatchAssetInput): Promise<AssetView> {
    const asset = await this.rowOf(ctx, id)
    if (input.name !== undefined) {
      const name = normaliseAssetName(input.name, asset.mime)
      // Normalised then refused when nothing is left: `upload.png` is a fallback for a filename, not for a form.
      if (input.name.trim().replace(/\p{Cc}/gu, '') === '') throw new FieldValidationException({ name: 'Enter a name.' }, COULD_NOT_SAVE)
      asset.name = name
    }
    if (input.alt !== undefined) asset.alt = input.alt
    await asset.save()
    await this.announce(ctx, asset._id)
    return this.view(ctx, asset)
  }

  async remove(ctx: AssetContext, id: string): Promise<void> {
    const asset = await this.rowOf(ctx, id)
    await this.assertUnused(ctx, asset._id)
    // The bytes first: a row without bytes is a 404 the next request notices, while bytes without a row are an orphan nothing finds.
    try {
      await this.store.deletePrefix(assetPrefix(ctx.project._id.toString(), asset._id))
    } catch (err) {
      this.report(asset.storageKey, err)
      throw new StorageUnavailableException()
    }
    await this.assets.deleteOne({ _id: asset._id }).exec()
    await this.projects.updateOne({ _id: ctx.project._id }, { $inc: { assetBytes: -asset.size } }).exec()
    await this.announce(ctx, asset._id)
  }

  /** Every live document in every environment whose current version names the asset, at most 50, by env then key. */
  private async assertUnused(ctx: AssetContext, id: string): Promise<void> {
    const rows = await this.documents
      .find({ projectId: ctx.project._id, assets: id, deletedAt: null })
      .select({ envId: 1, key: 1, locale: 1 })
      .lean<{ envId: Types.ObjectId; key: string; locale: string }[]>()
      .exec()
    if (rows.length === 0) return
    const envs = await this.envKeys(ctx, rows.map((row) => row.envId))
    const usedBy: AssetReferrer[] = rows
      .map((row) => ({ env: envs.get(String(row.envId)) ?? String(row.envId), key: row.key, locale: row.locale }))
      .sort((a, b) => a.env.localeCompare(b.env) || a.key.localeCompare(b.key) || a.locale.localeCompare(b.locale))
      .slice(0, MAX_USED_BY)
    throw new AssetInUseException(usedBy)
  }

  async references(ctx: AssetContext, id: string): Promise<AssetReferencesView> {
    await this.rowOf(ctx, id)
    const rows = await this.documents
      .find({ projectId: ctx.project._id, assets: id, deletedAt: null })
      .select({ envId: 1, key: 1, locale: 1, currentVersionId: 1 })
      .limit(MAX_REFERENCES)
      .lean<{ envId: Types.ObjectId; key: string; locale: string; currentVersionId?: Types.ObjectId | null }[]>()
      .exec()
    const envs = await this.envKeys(ctx, rows.map((row) => row.envId))
    const versionIds = rows.map((r) => r.currentVersionId).filter((v): v is Types.ObjectId => !!v)
    const versions = versionIds.length
      ? await this.versions.find({ _id: { $in: versionIds } }).select({ content: 1 }).lean<{ _id: Types.ObjectId; content?: unknown }[]>().exec()
      : []
    const contentOf = new Map(versions.map((v) => [String(v._id), v.content]))
    const usedBy: AssetReferencesView['usedBy'] = []
    for (const row of rows) {
      const content = row.currentVersionId ? contentOf.get(String(row.currentVersionId)) : undefined
      for (const reference of collectAssetReferences(content)) {
        if (reference.id !== id) continue
        usedBy.push({ env: envs.get(String(row.envId)) ?? String(row.envId), key: row.key, locale: row.locale, path: reference.path })
      }
    }
    usedBy.sort((a, b) => a.env.localeCompare(b.env) || a.key.localeCompare(b.key) || a.locale.localeCompare(b.locale) || a.path.localeCompare(b.path))
    return { usedBy: usedBy.slice(0, MAX_REFERENCES) }
  }

  private async envKeys(ctx: AssetContext, ids: Types.ObjectId[]): Promise<Map<string, string>> {
    const rows = await this.environments
      .find({ projectId: ctx.project._id, _id: { $in: [...new Set(ids.map(String))].map((id) => new Types.ObjectId(id)) } })
      .select({ key: 1 })
      .lean<{ _id: Types.ObjectId; key: string }[]>()
      .exec()
    return new Map(rows.map((row) => [String(row._id), row.key]))
  }

  private async put(key: string, file: { path: string; size: number; mime: string }): Promise<void> {
    try {
      await this.store.put(key, file)
    } catch (err) {
      this.report(key, err)
      throw new StorageUnavailableException()
    }
  }

  private report(key: string, err: unknown): void {
    this.logger.error(`Asset store failed on ${key}: ${err instanceof Error ? err.message : String(err)}`)
  }

  /** After the write, awaited, as every other post-commit announcement is. */
  private async announce(ctx: AssetContext, assetId: string): Promise<void> {
    const event: AssetChangedEvent = { projectId: ctx.project._id.toString(), assetId }
    await this.events.emitAsync(ASSET_CHANGED, event)
  }
}
```
`collectAssetReferences` is defined in Task 4; for this task create `apps/api/src/assets/asset-references.ts` with only `isAssetReference` and `collectAssetReferences` (the code in Task 4 Step 4 — copy them here now, Task 4 adds the rest). Note `FORM_FIELD` is used by the controller for the two-files refusal.

`apps/api/src/assets/assets.controller.ts`:
```ts
import {
  Body, Controller, Delete, Get, HttpCode, Param, Patch, PayloadTooLargeException, Post, Query, Req, Res,
  UnauthorizedException, UseGuards,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { ActorGuard } from '../auth/guards/actor.guard'
import { NOT_SIGNED_IN } from '../auth/guards/session.guard'
import { formatBytes } from '../common/bytes'
import { FieldValidationException, FORM_FIELD, zodToFields } from '../common/errors/field-error'
import { ConfigService } from '../config/config.module'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard, projectOf } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { RequireScope } from '../projects/guards/require-scope.decorator'
import { AssetsService, type AssetContext } from './assets.service'
import { COULD_NOT_SAVE, COULD_NOT_UPLOAD, listAssetsQuerySchema, parseListAssetsQuery, patchAssetSchema } from './inputs'
import { readUpload } from './upload-reader'
import { AssetUploadRateLimitGuard } from './upload-rate-limit.guard'
import type { AssetPage, AssetReferencesView, AssetView } from './views'

/** Documented as multipart rather than JSON: the one route that takes bytes. */
const UPLOAD_BODY = {
  type: 'object',
  required: ['file'],
  properties: {
    file: { type: 'string', format: 'binary', description: 'Exactly one file part. Its type is sniffed; the declared one is ignored.' },
    alt: { type: 'string', maxLength: 500, description: 'Alternative text for an image. Optional.' },
  },
} as const

function contextOf(req: Request): AssetContext {
  if (!req.actor) throw new UnauthorizedException(NOT_SIGNED_IN)
  return { project: projectOf(req), actor: req.actor }
}

/**
 * Project-level, not environment-addressed (§5): an asset is inert until a
 * document names it, and writing that document is already guarded — so an
 * environment-bound CLI key reaches every route here.
 */
@Controller('api/v1/projects/:project/assets')
@UseGuards(ActorGuard, ProjectRoleGuard)
@ApiResource('assets')
export class AssetsController {
  constructor(private readonly assets: AssetsService, private readonly config: ConfigService) {}

  @Post()
  @HttpCode(201)
  @UseGuards(AssetUploadRateLimitGuard)
  @RequireRole('editor')
  @RequireScope('content:write')
  @ApiRoute({
    id: 'assets.upload',
    summary: 'Upload a file',
    description:
      'One multipart file part named `file`, an optional text part `alt`. The type is sniffed from the ' +
      'bytes and must be on the allow-list; a raster image is stored after one pass that applies EXIF ' +
      'orientation and strips every metadata block. The same bytes already in the project answer 200 with ' +
      'the existing asset — nothing about it changes. Over the cap is 413; over the project’s quota is ' +
      '409 `quota_exceeded`; too many uploads is 429 with `Retry-After`.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project'],
    consumes: 'multipart/form-data',
    multipart: UPLOAD_BODY,
    status: 201,
    response: view('AssetView'),
    responseDescription: 'The asset that was created — or, on 200, the one that already held these bytes.',
    extraResponses: [{ status: 200, description: 'These bytes were already in the project; this is that asset.', response: view('AssetView') }],
    errors: ['forbidden', 'notFound', 'quotaExceeded', 'payloadTooLarge', 'validation', 'rateLimited', 'storageUnavailable'],
  })
  async upload(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AssetView> {
    const max = this.config.get().assets.maxBytes
    const read = await readUpload(req, max)
    if (read.kind === 'too-large') {
      throw new PayloadTooLargeException({ error: 'payload_too_large', message: `Files may be at most ${formatBytes(max)}.` })
    }
    if (read.kind === 'extra-file') throw new FieldValidationException({ [FORM_FIELD]: 'Upload one file per request.' }, COULD_NOT_UPLOAD)
    if (read.kind === 'no-file') throw new FieldValidationException({ file: 'Choose a file.' }, COULD_NOT_UPLOAD)
    const { view: created, created: isNew } = await this.assets.upload(contextOf(req), read.file, read.alt)
    res.status(isNew ? 201 : 200)
    return created
  }

  @Get()
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({ id: 'assets.list', summary: 'List a project’s files', description: 'Newest first, paged with an opaque `cursor`; `q` searches names, `mime` filters by type or family and may repeat. Every page carries the project’s usage against its quota.', auth: [SESSION_AUTH, KEY_AUTH], params: ['project'], query: listAssetsQuerySchema, status: 200, response: view('AssetPage'), responseDescription: 'One page of assets, and the project’s usage.', errors: ['forbidden', 'notFound', 'validation'] })
  async list(@Req() req: Request, @Query() query: unknown): Promise<AssetPage> {
    return this.assets.list(contextOf(req), parseListAssetsQuery(query))
  }

  @Get(':id')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({ id: 'assets.get', summary: 'Read one file’s metadata', auth: [SESSION_AUTH, KEY_AUTH], params: ['project', 'id'], status: 200, response: view('AssetView'), responseDescription: 'The asset.', errors: ['forbidden', 'notFound'] })
  async get(@Req() req: Request, @Param('id') id: string): Promise<AssetView> {
    return this.assets.byId(contextOf(req), id)
  }

  @Patch(':id')
  @RequireRole('editor')
  @RequireScope('content:write')
  @ApiRoute({ id: 'assets.patch', summary: 'Rename a file or change its alt text', description: 'The only two mutable fields; neither is versioned, and a change reaches every page that embeds the asset on its next read without a publish. `alt: null` clears it.', auth: [SESSION_AUTH, KEY_AUTH], params: ['project', 'id'], body: patchAssetSchema, status: 200, response: view('AssetView'), responseDescription: 'The asset as it now stands.', errors: ['forbidden', 'notFound', 'validation'] })
  async patch(@Req() req: Request, @Param('id') id: string, @Body() body: unknown): Promise<AssetView> {
    const parsed = patchAssetSchema.safeParse(body)
    if (!parsed.success) throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_SAVE)
    return this.assets.patch(contextOf(req), id, parsed.data)
  }

  @Delete(':id')
  @HttpCode(204)
  @RequireRole('editor')
  @RequireScope('content:write')
  @ApiRoute({ id: 'assets.delete', summary: 'Delete a file', description: 'Hard: the bytes and the row. Refused with 409 `in_use` while any live document in any environment names the asset — the referrers, with their environment, are in the body, and the references route lists them in full.', auth: [SESSION_AUTH, KEY_AUTH], params: ['project', 'id'], status: 204, responseDescription: 'The asset and its bytes are gone.', errors: ['forbidden', 'notFound', 'assetInUse', 'storageUnavailable'] })
  async remove(@Req() req: Request, @Param('id') id: string): Promise<void> {
    await this.assets.remove(contextOf(req), id)
  }

  @Get(':id/references')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({ id: 'assets.references', summary: 'List the documents that use a file', description: 'Every live document in every environment whose current version points at the asset, once per place, capped at 200 and sorted by environment, key, locale and path.', auth: [SESSION_AUTH, KEY_AUTH], params: ['project', 'id'], status: 200, response: view('AssetReferencesView'), responseDescription: 'Where the file is used.', errors: ['forbidden', 'notFound'] })
  async references(@Req() req: Request, @Param('id') id: string): Promise<AssetReferencesView> {
    return this.assets.references(contextOf(req), id)
  }
}
```

OpenAPI plumbing:
- `api-route.decorator.ts`: `RouteDoc` gains `consumes?: string` and `multipart?: SchemaObject`; `ApiRoute` adds `ApiConsumes(doc.consumes)` when set and `ApiBody({ required: true, schema: doc.multipart })` when `multipart` is set (mutually exclusive with `body`).
- `parameters.ts`: `id: { name: 'id', required: true, description: 'The asset id: 26 lowercase base32 characters.', schema: { type: 'string', pattern: ASSET_ID_PATTERN.source, example: 'b7k2m9x4q1w8e5r3t6y2u1i8o4' } }`.
- `tags.ts`: `{ name: 'assets', description: 'Files shared by every environment of a project: uploading, describing and deleting them.' }` after `schemas`.
- `components.ts`: `AssetPage`, `AssetReferenceUse`, `AssetReferencesView`, `AssetUsage`, `AssetVariants`, `AssetView`, `InlinedAsset`, `ProjectLimits`.
- `errors.ts`: schemas `AssetInUse` (`usedBy: [{ env, key, locale }]`), `QuotaExceeded` (`usedBytes`, `quotaBytes`), `StorageUnavailable` (`error: 'unavailable'`); responses `assetInUse` (409), `quotaExceeded` (409), `storageUnavailable` (503, "The asset store cannot be reached. Retry shortly."); `payloadTooLarge`'s description gains "or `ASSET_MAX_BYTES` on an upload".

`assets.module.ts` — providers `[assetStoreProvider, AssetsService, AssetUrls, AssetUploadRateLimitGuard]`, controllers `[AssetsController]`, `forFeature` also registers `Document`, `DocumentVersion` (both schema classes imported from `documents/schemas`), exports `AssetsService`, `AssetUrls`.

- [ ] **Step 6: Regenerate, run, lint** — `npm run openapi && npm test -w apps/api && npm run lint`. Expected: green; the contract test passes against the regenerated `openapi.json`.

- [ ] **Step 7: Commit**

```bash
git add apps/api openapi.json docs/superpowers/specs/2026-09-12-quillet-file-storage-design.md
git commit -m "feat(api): upload, list, describe and delete a project's files

The upload is read while it arrives: busboy spools the one file part to a
temp file with its hash in flight, the type comes from the bytes and never
from the client, a raster image is stored after one pass that applies its
orientation and strips its metadata, the same bytes are the same asset,
and the quota is reserved on the project row in one atomic update so two
uploads cannot both squeeze past it."
```

---
### Task 4: `$asset` on save — extraction, `in_use` across environments, schema target checks, generated types

**Files:**
- Create: `apps/api/test/{asset-references.spec.ts, assets-references.e2e-spec.ts}`
- Modify: `apps/api/src/assets/asset-references.ts` (complete it), `apps/api/src/schemas/{references.ts, x-quillet.ts, meta-validation.ts, schemas.service.ts, schema-key.ts, types.generator.ts}`, `apps/api/src/documents/{documents.service.ts, documents.module.ts, inputs.ts}`, `apps/api/test/{references.spec.ts, meta-validation.spec.ts, types.spec.ts, schemas.e2e-spec.ts}`

**Interfaces:**
- Consumes: `isAssetId`, `AssetsService.byIds`, `AssetInUseException` (Task 3); `referenceField`, `matchesPattern`, `SchemaBatchCache`, `SchemaReadOptions`, `typeNameKeyOf`.
- Produces: `isAssetReference(v): v is { $asset: string }`; `collectAssetReferences(content): { path: string; id: string }[]`; `assetIdsOf(refs): string[]` (distinct, sorted); `AssetProperty = { path: string; widget: 'image' | 'file'; accept: string[] | null; maxBytes: number | null }`; `assetMarkOf(node)`, `assetPropertiesOf(schema, resolve)`, `assetPropertyAt(properties, path)`, `accepts(accept, mime)`; messages `NOT_AN_ASSET_ID`, `SCHEMA_HOLDS_NO_ASSET`, `noAsset(id)`, `notAnImage(name)`, `notAccepted(name, accept)`, `tooLargeFor(name, size, max)`; `markedPropertiesOf<T>(schema, resolve, mark)` in `references.ts`; `SchemasService.assetProperties(ctx, name, mode, options)`; `xQuilletSchema` with `widget: textarea | markdown | image | file`, `accept`, `maxBytes`; `ASSET_NEEDS_OBJECT`, `REF_OR_FILE`, `needsAssetWidget(key)`; `RESERVED_SCHEMA_NAMES = ['ref', 'schemas', 'asset', 'resolved-asset']` compared case-insensitively by type name; the generated module's `ResolvedAsset` and `Asset` declarations.

- [ ] **Step 1: Failing unit tests**

`apps/api/test/asset-references.spec.ts`:
```ts
import {
  assetIdsOf, assetPropertiesOf, assetPropertyAt, collectAssetReferences, isAssetReference, accepts,
} from '../src/assets/asset-references'

const ID_A = 'b7k2m9x4q1w8e5r3t6y2u1i8o4'
const ID_B = 'a2b3c4d5e6f7g2h3i4j5k6l7m2'

describe('asset references in a body', () => {
  it.each([
    [{ $asset: ID_A }, true],
    [{ $asset: 'anything' }, true],
    [{ $asset: ID_A, alt: 'x' }, false],
    [{ $asset: 5 }, false],
    [{ $ref: 'landing/hero' }, false],
    [[{ $asset: ID_A }], false],
    [null, false],
  ])('isAssetReference(%p) is %s', (value, expected) => {
    expect(isAssetReference(value)).toBe(expected)
  })

  it('walks objects and arrays depth-first, reports every path, and never descends into one', () => {
    const body = {
      hero: { image: { $asset: ID_A } },
      gallery: [{ $asset: ID_B }, { caption: 'x', image: { $asset: ID_A } }],
      link: { $ref: 'pages/other' },
    }
    expect(collectAssetReferences(body)).toEqual([
      { path: 'hero.image', id: ID_A },
      { path: 'gallery.0', id: ID_B },
      { path: 'gallery.1.image', id: ID_A },
    ])
    expect(assetIdsOf(collectAssetReferences(body))).toEqual([ID_B, ID_A].sort())
    expect(collectAssetReferences({ $asset: ID_A })).toEqual([{ path: '', id: ID_A }])
    expect(collectAssetReferences('text')).toEqual([])
  })
})

describe('asset properties of a schema', () => {
  const CARD = {
    type: 'object',
    properties: { thumb: { type: 'object', 'x-quillet': { widget: 'image', accept: ['image/png'] } } },
  }
  const PAGE = {
    type: 'object',
    properties: {
      hero: { type: 'object', 'x-quillet': { widget: 'image' } },
      brochure: { type: 'object', 'x-quillet': { widget: 'file', accept: ['application/pdf'], maxBytes: 1048576 } },
      cards: { type: 'array', items: { $ref: 'card' } },
      plain: { type: 'object', properties: { a: { type: 'string' } } },
    },
  }

  it('finds every marked property, through items and bare $refs', async () => {
    const found = await assetPropertiesOf(PAGE, async (name) => (name === 'card' ? CARD : null))
    expect(found).toEqual([
      { path: 'hero', widget: 'image', accept: null, maxBytes: null },
      { path: 'brochure', widget: 'file', accept: ['application/pdf'], maxBytes: 1048576 },
      { path: 'cards.*.thumb', widget: 'image', accept: ['image/png'], maxBytes: null },
    ])
    expect(assetPropertyAt(found, 'cards.3.thumb')?.accept).toEqual(['image/png'])
    expect(assetPropertyAt(found, 'plain.a')).toBeNull()
    expect(assetPropertyAt(found, 'hero.nested')).toBeNull()
  })

  it.each([
    [['image/*'], 'image/png', true],
    [['image/png', 'image/svg+xml'], 'image/jpeg', false],
    [['application/pdf'], 'application/pdf', true],
    [['image/*'], 'imagex/png', false],
  ])('accepts(%p, %s) is %s', (accept, mime, expected) => {
    expect(accepts(accept, mime)).toBe(expected)
  })
})
```

`apps/api/test/meta-validation.spec.ts` — add:
```ts
  it('takes image and file widgets on object properties, with accept and maxBytes', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          hero: { type: 'object', 'x-quillet': { widget: 'image', accept: ['image/*'], maxBytes: 10485760 } },
          doc: { type: 'object', 'x-quillet': { widget: 'file' } },
        },
      }),
    ).toBeNull()
  })

  it.each([
    [{ type: 'string', 'x-quillet': { widget: 'image' } }, 'content.properties.p.x-quillet', 'An image or file property must have type "object".'],
    [{ type: 'object', 'x-quillet': { widget: 'image', ref: 'hero' } }, 'content.properties.p.x-quillet', 'A property is a reference or a file, not both.'],
    [{ type: 'object', 'x-quillet': { accept: ['image/png'] } }, 'content.properties.p.x-quillet.accept', 'accept needs widget "image" or "file".'],
    [{ type: 'object', 'x-quillet': { maxBytes: 10 } }, 'content.properties.p.x-quillet.maxBytes', 'maxBytes needs widget "image" or "file".'],
    [{ type: 'object', 'x-quillet': { widget: 'file', accept: ['png'] } }, 'content.properties.p.x-quillet.accept.0', 'Use a type like image/png, or a family like image/*.'],
    [{ type: 'object', 'x-quillet': { widget: 'file', accept: [] } }, 'content.properties.p.x-quillet.accept', 'List at least one type.'],
    [{ type: 'object', 'x-quillet': { widget: 'file', maxBytes: 0 } }, 'content.properties.p.x-quillet.maxBytes', 'Use at least 1 byte.'],
    [{ type: 'string', 'x-quillet': { widget: 'wysiwyg' } }, 'content.properties.p.x-quillet.widget', 'Choose one of: textarea, markdown, image, file.'],
  ])('refuses %p at %s', (property, path, message) => {
    expect(validateSchemaDocument({ type: 'object', properties: { p: property } })).toEqual({ [path]: message })
  })
```

`apps/api/test/types.spec.ts` — a constant beside `REF`, and every golden string gains it:
```ts
/** The two declarations every file carries for asset properties. */
const ASSET = [
  'export interface ResolvedAsset {',
  '  id: string',
  '  url: string',
  '  name: string',
  '  mime: string',
  '  size: number',
  '  width: number | null',
  '  height: number | null',
  '  alt: string | null',
  '  variants: { widths: number[]; formats: string[] } | null',
  '}',
  '',
  'export type Asset = { $asset: string } | ResolvedAsset',
].join('\n')
// The empty-environment golden becomes:
expect(output).toBe(`${HEADER}\n\n${REF}\n\n${ASSET}\n\nexport interface Schemas {}\n`)
```
plus one case:
```ts
  it('types an image or file property as Asset', async () => {
    const output = await generateTypes(
      [{ name: 'hero', content: { type: 'object', properties: { title: { type: 'string' }, image: { type: 'object', 'x-quillet': { widget: 'image' } } }, required: ['title'], additionalProperties: false } }],
      ORIGIN,
    )
    expect(output).toContain('export interface Hero {\n  title: string\n  image?: Asset\n}')
    await expectCompiles(output)   // the suite's existing tsc helper
  })
```
`schemas.e2e-spec.ts` — the reserved-name case gains `asset`, `resolved-asset` and `resolvedasset`:
```ts
    for (const name of ['asset', 'resolved-asset', 'resolvedasset']) {
      const res = await api.put(`_schemas/${name}`, 'en', { type: 'json', content: HERO }).expect(422)
      expect(res.body.fields).toEqual({ key: `"${name}" is reserved for the generated types.` })
    }
```

- [ ] **Step 2: The failing e2e suite**

`apps/api/test/assets-references.e2e-spec.ts`:
```ts
import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import request from 'supertest'
import { Document, type DocumentDocument } from '../src/documents/schemas/document.schema'
import {
  assets, createProject, docs, registerAndLogin, sync, type AssetsClient, type DocumentsClient, type SyncClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

const PAGE = {
  type: 'object',
  properties: {
    hero: { type: 'object', 'x-quillet': { widget: 'image' } },
    icon: { type: 'object', 'x-quillet': { widget: 'image', accept: ['image/png', 'image/svg+xml'] } },
    brochure: { type: 'object', 'x-quillet': { widget: 'file', maxBytes: 16 } },
    gallery: { type: 'array', items: { type: 'object', 'x-quillet': { widget: 'image' } } },
  },
  additionalProperties: true,
}

type Fixture = {
  media: AssetsClient
  main: DocumentsClient
  staging: DocumentsClient
  cli: SyncClient
  cookie: string[]
  slug: string
  projectId: string
}

describe('assets in documents', () => {
  let harness: TestApp
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })
  afterAll(() => harness?.close())

  async function fixture(): Promise<Fixture> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, { locales: ['en', 'de'] })
    await request(app.getHttpServer()).post(`/api/v1/projects/${project.slug}/environments`).set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' }).expect(201)
    const main = docs(app, cookie, project.slug, 'main')
    await main.put('_schemas/page', 'en', { type: 'json', content: PAGE }).expect(200)
    return {
      media: assets(app, cookie, project.slug), main, staging: docs(app, cookie, project.slug, 'staging'),
      cli: sync(app, cookie, project.slug, 'main'), cookie, slug: project.slug, projectId: project.id,
    }
  }

  it('extracts assets[] on save and lists every place, with the environment', async () => {
    const it = await fixture()
    const png = (await it.media.upload('pixel.png').expect(201)).body
    await it.main.put('landing/spring', 'en', { type: 'json', content: { hero: { $asset: png.id }, gallery: [{ $asset: png.id }] }, schema: 'page' }).expect(200)
    await it.staging.put('landing/spring', 'de', { type: 'json', content: { hero: { $asset: png.id } } }).expect(200)

    const rows = app.get<Model<DocumentDocument>>(getModelToken(Document.name))
    const row = await rows.findOne({ projectId: it.projectId, key: 'landing/spring', locale: 'en' }).lean().exec()
    expect(row!.assets).toEqual([png.id])

    const res = await it.media.references(png.id).expect(200)
    expect(res.body).toEqual({
      usedBy: [
        { env: 'main', key: 'landing/spring', locale: 'en', path: 'gallery.0' },
        { env: 'main', key: 'landing/spring', locale: 'en', path: 'hero' },
        { env: 'staging', key: 'landing/spring', locale: 'de', path: 'hero' },
      ],
    })

    await it.main.put('landing/spring', 'en', { type: 'json', content: {}, schema: 'page' }).expect(200)
    expect((await it.media.references(png.id).expect(200)).body.usedBy).toHaveLength(1)
  })

  it('refuses a delete while any environment uses the asset, naming them', async () => {
    const it = await fixture()
    const png = (await it.media.upload('pixel.png').expect(201)).body
    await it.staging.put('about/team', 'en', { type: 'json', content: { photo: { $asset: png.id } } }).expect(200)
    await it.main.put('landing/home', 'en', { type: 'json', content: { hero: { $asset: png.id } }, schema: 'page' }).expect(200)

    const res = await it.media.del(png.id).expect(409)
    expect(res.body).toEqual({
      error: 'in_use',
      message: 'This file is used by documents; remove it from them first.',
      usedBy: [
        { env: 'main', key: 'landing/home', locale: 'en' },
        { env: 'staging', key: 'about/team', locale: 'en' },
      ],
    })

    await it.main.put('landing/home', 'en', { type: 'json', content: {}, schema: 'page' }).expect(200)
    await it.media.del(png.id).expect(409)
    await it.staging.del('about/team', 'en').expect(204)
    await it.media.del(png.id).expect(204)
  })

  it('checks a marked property’s target on save, one sentence per way it is wrong', async () => {
    const it = await fixture()
    const png = (await it.media.upload('pixel.png').expect(201)).body
    const pdf = (await it.media.upload('sample.pdf').expect(201)).body
    const jpg = (await it.media.upload('photo.jpg').expect(201)).body
    const missing = 'zzzzzzzzzzzzzzzzzzzzzzzzzz'

    const res = await it.main.put('landing/bad', 'en', {
      type: 'json', schema: 'page',
      content: { hero: { $asset: missing }, icon: { $asset: jpg.id }, brochure: { $asset: png.id }, gallery: [{ $asset: pdf.id }] },
    }).expect(422)
    expect(res.body.fields).toEqual({
      'content.hero': `No asset "${missing}".`,
      'content.icon': '"photo.jpg" is not one of: image/png, image/svg+xml.',
      'content.brochure': expect.stringMatching(/^"pixel\.png" is \d+ B; this field allows at most 16 B\.$/),
      'content.gallery.0': '"sample.pdf" is not an image.',
    })
    // An accepted body: the right types in the right slots.
    await it.main.put('landing/good', 'en', { type: 'json', schema: 'page', content: { hero: { $asset: jpg.id }, icon: { $asset: png.id }, gallery: [{ $asset: png.id }] } }).expect(200)
  })

  it('refuses an id the grammar rejects wherever it is, and an asset inside a schema', async () => {
    const it = await fixture()
    let res = await it.main.put('free/a', 'en', { type: 'json', content: { pic: { $asset: 'not-an-id' } } }).expect(422)
    expect(res.body.fields).toEqual({ 'content.pic': 'Not an asset id.' })
    const png = (await it.media.upload('pixel.png').expect(201)).body
    res = await it.main.put('_schemas/holder', 'en', { type: 'json', content: { type: 'object', properties: { a: { type: 'string' } }, default: { $asset: png.id } } }).expect(422)
    expect(res.body.fields).toEqual({ 'content.default': 'A schema cannot hold an asset.' })
  })

  it('extracts and guards an asset the schema never marked, without checking it', async () => {
    const it = await fixture()
    const pdf = (await it.media.upload('sample.pdf').expect(201)).body
    await it.main.put('landing/loose', 'en', { type: 'json', schema: 'page', content: { extra: { $asset: pdf.id }, other: { $asset: 'zzzzzzzzzzzzzzzzzzzzzzzzzz' } } }).expect(200)
    await it.media.del(pdf.id).expect(409)
  })

  it('applies the same checks to a sync/bulk push, keyed by entry', async () => {
    const it = await fixture()
    const pdf = (await it.media.upload('sample.pdf').expect(201)).body
    const res = await it.cli.bulk({ documents: [
      { key: 'landing/ok', locale: 'en', type: 'json', content: {} },
      { key: 'landing/bad', locale: 'en', type: 'json', schema: 'page', content: { hero: { $asset: pdf.id } } },
    ] }).expect(422)
    expect(res.body.fields).toEqual({ 'documents.1.content.hero': '"sample.pdf" is not an image.' })
    await it.main.get('landing/ok', 'en').expect(404)
  })
})
```

- [ ] **Step 3: Run to verify failure** — `npm test -w apps/api -- asset-references meta-validation types.spec schemas.e2e assets-references`. Expected: missing exports, `widget: 'image'` refused by the old enum, no `assets[]`, deletes answering 204 where 409 is expected.

- [ ] **Step 4: Implement**

`apps/api/src/schemas/references.ts` — generalise the walk. `descend`'s first check becomes `const mark = at.mark(schema); if (mark !== null) { at.found.push({ path: path.join('.'), mark }); return }`, `Descent` carries `mark: (node: Record<string, unknown>) => T | null` and `found: MarkedProperty<T>[]`, and:
```ts
/** One property a schema marks, and what the mark says. */
export type MarkedProperty<T> = { path: string; mark: T }

/**
 * Every property `mark` recognises, as a pattern into a body. The structural
 * walk — `properties`, `prefixItems`, `items`, `#/…` pointers and bare-name
 * `$ref`s through `resolve` — is the same for a reference property and an
 * asset property, and the two must not disagree about where a body can be
 * addressed; only what is looked for differs.
 */
export async function markedPropertiesOf<T>(
  schema: unknown,
  resolve: SchemaResolver,
  mark: (node: Record<string, unknown>) => T | null,
): Promise<MarkedProperty<T>[]> { /* the former referencePropertiesOf body, with `mark` in the Descent */ }

export async function referencePropertiesOf(schema: unknown, resolve: SchemaResolver): Promise<ReferenceProperty[]> {
  return (await markedPropertiesOf(schema, resolve, referenceNameOf)).map(({ path, mark }) => ({ path, ref: mark }))
}
```
`references.spec.ts` stays as it is and proves the refactor.

`apps/api/src/assets/asset-references.ts` (complete):
```ts
import { formatBytes } from '../common/bytes'
import { markedPropertiesOf, matchesPattern, type SchemaResolver } from '../schemas/references'

/** `{ "$asset": "<id>" }` and nothing else — the same "nothing else" rule as `$ref` (§6.2). */
export function isAssetReference(value: unknown): value is { $asset: string } {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const keys = Object.keys(value)
  return keys.length === 1 && keys[0] === '$asset' && typeof (value as { $asset: unknown }).$asset === 'string'
}

export type AssetReference = { path: string; id: string }

/** Every pointer in a body, in walk order — every path, so the references route can name each. */
export function collectAssetReferences(content: unknown): AssetReference[] {
  const found: AssetReference[] = []
  walk(content, [], found)
  return found
}

function walk(node: unknown, path: string[], found: AssetReference[]): void {
  if (isAssetReference(node)) {
    found.push({ path: path.join('.'), id: node.$asset })
    return
  }
  if (Array.isArray(node)) {
    node.forEach((item, index) => walk(item, [...path, String(index)], found))
    return
  }
  if (node === null || typeof node !== 'object') return
  for (const [name, value] of Object.entries(node as Record<string, unknown>)) walk(value, [...path, name], found)
}

/** The distinct ids, sorted — what `documents.assets[]` holds. */
export const assetIdsOf = (references: AssetReference[]): string[] =>
  [...new Set(references.map((reference) => reference.id))].sort()

export type AssetWidget = 'image' | 'file'
export type AssetProperty = { path: string; widget: AssetWidget; accept: string[] | null; maxBytes: number | null }
type AssetMark = Omit<AssetProperty, 'path'>

/** What a property's `x-quillet` says about the asset it holds, or `null` for any other property. */
export function assetMarkOf(schema: Record<string, unknown>): AssetMark | null {
  const keyword = schema['x-quillet']
  if (keyword === null || typeof keyword !== 'object' || Array.isArray(keyword)) return null
  const { widget, accept, maxBytes } = keyword as { widget?: unknown; accept?: unknown; maxBytes?: unknown }
  if (widget !== 'image' && widget !== 'file') return null
  return {
    widget,
    accept: Array.isArray(accept) && accept.every((a) => typeof a === 'string') ? (accept as string[]) : null,
    maxBytes: typeof maxBytes === 'number' ? maxBytes : null,
  }
}

export async function assetPropertiesOf(schema: unknown, resolve: SchemaResolver): Promise<AssetProperty[]> {
  return (await markedPropertiesOf(schema, resolve, assetMarkOf)).map(({ path, mark }) => ({ path, ...mark }))
}

/** The mark in force at `path`, or `null` where the schema says nothing — which stays permissive (§8.3). */
export function assetPropertyAt(properties: AssetProperty[], path: string): AssetProperty | null {
  return properties.find((property) => matchesPattern(path, property.path)) ?? null
}

/** A full type is an equality; a family (`image/*`) is a prefix. */
export function accepts(accept: string[], mime: string): boolean {
  return accept.some((a) => (a.endsWith('/*') ? mime.startsWith(a.slice(0, -1)) : a === mime))
}

export const NOT_AN_ASSET_ID = 'Not an asset id.'
export const SCHEMA_HOLDS_NO_ASSET = 'A schema cannot hold an asset.'
export const noAsset = (id: string): string => `No asset "${id}".`
export const notAnImage = (name: string): string => `"${name}" is not an image.`
export const notAccepted = (name: string, accept: string[]): string => `"${name}" is not one of: ${accept.join(', ')}.`
export const tooLargeFor = (name: string, size: number, max: number): string =>
  `"${name}" is ${formatBytes(size)}; this field allows at most ${formatBytes(max)}.`
```

`apps/api/src/schemas/x-quillet.ts`:
```ts
export const ACCEPT_PATTERN = /^[a-z]+\/(\*|[a-z0-9.+-]+)$/
export const WIDGETS = ['textarea', 'markdown', 'image', 'file'] as const

export const xQuilletSchema = z
  .object({
    ref: z.string().regex(/^(\*|[a-z0-9][a-z0-9-]*)$/, 'Name a schema, or "*" for any document.').optional(),
    widget: z.enum(WIDGETS, `Choose one of: ${WIDGETS.join(', ')}.`).optional(),
    accept: z
      .array(z.string().regex(ACCEPT_PATTERN, 'Use a type like image/png, or a family like image/*.'))
      .min(1, 'List at least one type.')
      .max(20, 'List at most 20 types.')
      .optional(),
    maxBytes: z.number('Use a whole number of bytes.').int('Use a whole number of bytes.').min(1, 'Use at least 1 byte.').optional(),
    label: z.string().max(80, 'Use at most 80 characters.').optional(),
    help: z.string().max(200, 'Use at most 200 characters.').optional(),
  })
  .strict()

export const REF_NEEDS_OBJECT = 'A reference property must have type "object".'
export const ASSET_NEEDS_OBJECT = 'An image or file property must have type "object".'
export const REF_OR_FILE = 'A property is a reference or a file, not both.'
export const needsAssetWidget = (key: 'accept' | 'maxBytes'): string => `${key} needs widget "image" or "file".`
```
and the ajv `metaSchema` gains `widget: { enum: [...WIDGETS] }`, `accept: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'string', pattern: ACCEPT_PATTERN.source } }`, `maxBytes: { type: 'integer', minimum: 1 }`.

`meta-validation.ts` — `checkXQuillet` becomes:
```ts
  const { ref, widget, accept, maxBytes } = parsed.data
  const holdsAsset = widget === 'image' || widget === 'file'
  if (ref !== undefined && holdsAsset) {
    at(fields, path, REF_OR_FILE)
    return
  }
  if (ref !== undefined && siblingType !== 'object') at(fields, path, REF_NEEDS_OBJECT)
  if (holdsAsset && siblingType !== 'object') at(fields, path, ASSET_NEEDS_OBJECT)
  if (!holdsAsset && accept !== undefined) at(fields, [...path, 'accept'], needsAssetWidget('accept'))
  if (!holdsAsset && maxBytes !== undefined) at(fields, [...path, 'maxBytes'], needsAssetWidget('maxBytes'))
```

`schema-key.ts` — `RESERVED_SCHEMA_NAMES = ['ref', 'schemas', 'asset', 'resolved-asset']`; `documents/inputs.ts`'s check becomes `RESERVED_SCHEMA_NAMES.some((reserved) => typeNameKeyOf(reserved) === typeNameKeyOf(name))` (case-insensitive by generated type name, so `resolvedasset` is refused too — the collision rule applied to the generator's own names).

`schemas.service.ts` — `SchemaBatchCache.assets: Map<string, AssetProperty[]>` (created and cleared beside `references`), and:
```ts
  /** Every image/file property of a schema, as patterns into a body — the twin of `referenceProperties`. */
  async assetProperties(ctx: ContentContext, name: string, mode: SchemaMode, options: SchemaReadOptions = {}): Promise<AssetProperty[]> {
    const batchKey = `${this.modeFor(name, mode, options)}:${name}`
    const known = options.cache?.assets.get(batchKey)
    if (known) return known
    const stored = await this.readSchema(ctx, name, mode, options)
    const properties = stored
      ? await assetPropertiesOf(stored.content, async (other) => (await this.readSchema(ctx, other, mode, options))?.content ?? null)
      : []
    options.cache?.assets.set(batchKey, properties)
    return properties
  }
```

`types.generator.ts` — `const ASSET = [...]` exactly as the test spells it; `sections = [header(origin), REF, ASSET, await interfaces(sorted, names), rootInterface(sorted)]`; `taken` seeded with `'Asset', 'ResolvedAsset'` beside `ROOT` and `'Ref'`; in `rewrite`, before the `$ref` handling:
```ts
  if (assetMarkOf(node) !== null) {
    // The property *is* the asset: a pointer on the wire, the inlined record after delivery.
    for (const keyword of Object.keys(node)) delete node[keyword]
    node.tsType = 'Asset'
    return
  }
```

`documents.service.ts` — after `assertReferences`:
```ts
    const assets = await this.assertAssets(session, ctx, parsed, input, { definesSchema, effectiveSchema, cache })
```
and `document.assets = assets` beside `document.refs = refs`; the method:
```ts
  /**
   * The asset pointers in a body: refused where they can never resolve,
   * checked where the schema says what they must hold, and returned for
   * `assets[]` (§8.1, §8.3). Every pointer is extracted whether or not the
   * schema marks its slot — an unmarked one is still what delivery inlines and
   * what a deletion is guarded by.
   */
  private async assertAssets(
    session: ClientSession,
    ctx: ContentContext,
    parsed: ParsedKey,
    input: UpsertInput,
    binding: WriteBinding,
  ): Promise<string[]> {
    if (input.type !== 'json') return []
    const references = collectAssetReferences(input.content)
    if (references.length === 0) return []

    const fields: FieldErrors = {}
    for (const reference of references) {
      if (binding.definesSchema !== null) fields[referenceField(reference.path)] ??= SCHEMA_HOLDS_NO_ASSET
      else if (!isAssetId(reference.id)) fields[referenceField(reference.path)] ??= NOT_AN_ASSET_ID
    }
    if (Object.keys(fields).length > 0) throw new FieldValidationException(fields, COULD_NOT_SAVE)

    if (binding.effectiveSchema !== null) {
      const properties = await this.schemas.assetProperties(ctx, binding.effectiveSchema, 'current', { session, cache: binding.cache })
      const typed = references
        .map((reference) => ({ ...reference, mark: assetPropertyAt(properties, reference.path) }))
        .filter((reference): reference is AssetReference & { mark: AssetProperty } => reference.mark !== null)
      if (typed.length > 0) {
        const rows = await this.assetsService.byIds(ctx.project._id, [...new Set(typed.map((t) => t.id))])
        const byId = new Map(rows.map((row) => [row._id, row]))
        for (const { path, id, mark } of typed) {
          const at = referenceField(path)
          const asset = byId.get(id)
          if (!asset) fields[at] ??= noAsset(id)
          else if (mark.widget === 'image' && !asset.mime.startsWith('image/')) fields[at] ??= notAnImage(asset.name)
          else if (mark.accept && !accepts(mark.accept, asset.mime)) fields[at] ??= notAccepted(asset.name, mark.accept)
          else if (mark.maxBytes !== null && asset.size > mark.maxBytes) fields[at] ??= tooLargeFor(asset.name, asset.size, mark.maxBytes)
        }
        if (Object.keys(fields).length > 0) throw new FieldValidationException(fields, COULD_NOT_SAVE)
      }
    }
    return assetIdsOf(references)
  }
```
`DocumentsService` gains `private readonly assetsService: AssetsService` and `DocumentsModule` imports `AssetsModule`. `AssetsModule` must not import `DocumentsModule` (it does not; it registers the `Document` model itself — Task 3).

- [ ] **Step 5: Run** — `npm test -w apps/api && npm run lint && npm run openapi` (the `x-quillet` request schema in `openapi.json` moves: commit the regenerated file).

- [ ] **Step 6: Commit**

```bash
git add apps/api openapi.json
git commit -m "feat(api): extract, check and guard asset pointers on save

A { \$asset } is extracted into documents.assets[] on every save exactly as
a \$ref is, so a delete is refused across every environment with the
referrers named, and a schema that marks a property image or file has its
target checked with one sentence per way it can be wrong. The generated
types gain Asset and ResolvedAsset, and reserve the two names."
```

---

### Task 5: Delivery bytes — the keyless route, headers, ETag, ranges, the reserved environment key

**Files:**
- Create: `apps/api/src/delivery/{asset-delivery.controller.ts, asset-headers.ts}`, `apps/api/test/{asset-headers.spec.ts, assets-delivery.e2e-spec.ts}`
- Modify: `apps/api/src/delivery/delivery.module.ts` (controller order, `AssetsModule` import), `apps/api/src/environments/environments.controller.ts` (reserved key), `apps/api/scripts/migrate.ts` (`warnReservedEnvironments`), `apps/api/src/openapi/errors.ts` (the delivery 404 description), `apps/api/test/{openapi.spec.ts, dashboard-static.e2e-spec.ts, projects.e2e-spec.ts, migrate.spec.ts}`, `openapi.json`

**Interfaces:**
- Consumes: `AssetsService.rowOf`-style lookup by project **slug** (a new `AssetsService.byIdInProject(projectId, id): Promise<AssetDocument | null>`), `ProjectsService.bySlug`, `ASSET_STORE`, `ifNoneMatches`, `isAssetId`, `NOT_FOUND`.
- Produces: `GET|HEAD /d/v1/{project}/assets/{id}` serving the original (variants in Task 6 hook in through `VariantsService`; this task answers the original for every query); `parseRange(header, size): { start; end } | 'unsatisfiable' | null`; `dispositionFor(mime, name): string`; `ASSET_CACHE_CONTROL = 'public, max-age=31536000, immutable'`; `SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox"`; `isInline(mime)`; `RESERVED_ENVIRONMENT_KEYS = ['assets']`; `warnReservedEnvironments(connection): Promise<{ project: string; key: string }[]>`.

- [ ] **Step 1: Failing unit tests**

`apps/api/test/asset-headers.spec.ts`:
```ts
import { dispositionFor, isInline, parseRange } from '../src/delivery/asset-headers'

describe('asset response headers', () => {
  it.each([
    ['bytes=0-99', 1000, { start: 0, end: 99 }],
    ['bytes=500-', 1000, { start: 500, end: 999 }],
    ['bytes=-100', 1000, { start: 900, end: 999 }],
    ['bytes=0-5000', 1000, { start: 0, end: 999 }],
    ['bytes=1000-', 1000, 'unsatisfiable'],
    ['bytes=5-2', 1000, 'unsatisfiable'],
    ['bytes=-0', 1000, 'unsatisfiable'],
    ['bytes=0-1,5-9', 1000, null],
    ['items=0-1', 1000, null],
    [undefined, 1000, null],
  ])('parseRange(%p, %d) is %p', (header, size, expected) => {
    expect(parseRange(header, size)).toEqual(expected)
  })

  it.each([
    ['image/jpeg', 'hero.jpg', `inline; filename="hero.jpg"; filename*=UTF-8''hero.jpg`],
    ['application/pdf', 'Prix été.pdf', `inline; filename="Prix t.pdf"; filename*=UTF-8''Prix%20%C3%A9t%C3%A9.pdf`],
    ['font/woff2', 'a"b.woff2', `attachment; filename="ab.woff2"; filename*=UTF-8''a%22b.woff2`],
    ['video/mp4', 'clip.mp4', `inline; filename="clip.mp4"; filename*=UTF-8''clip.mp4`],
  ])('dispositionFor(%s, %p)', (mime, name, expected) => {
    expect(dispositionFor(mime, name)).toBe(expected)
  })

  it.each([['image/svg+xml', true], ['application/pdf', true], ['audio/mpeg', true], ['font/woff2', false], ['application/zip', false]])(
    'isInline(%s) is %s', (mime, expected) => expect(isInline(mime)).toBe(expected),
  )
})
```

- [ ] **Step 2: The failing e2e suite**

`apps/api/test/assets-delivery.e2e-spec.ts` (this task's cases; Task 6 and 7 add `describe` blocks to it):
```ts
import type { INestApplication } from '@nestjs/common'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import request from 'supertest'
import { assets, createProject, FIXTURES, registerAndLogin, type AssetsClient } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

type Fixture = { media: AssetsClient; slug: string; cookie: string[] }

describe('delivering asset bytes', () => {
  let harness: TestApp
  let app: INestApplication
  let fx: Fixture

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie)
    fx = { media: assets(app, cookie, project.slug), slug: project.slug, cookie }
  })
  afterAll(() => harness?.close())

  const bytesOf = (slug: string, id: string, query = '') =>
    request(app.getHttpServer()).get(`/d/v1/${slug}/assets/${id}${query}`)

  it('serves the original with every header of §6.1, and no key', async () => {
    const pdf = (await fx.media.upload('sample.pdf').expect(201)).body
    const res = await bytesOf(fx.slug, pdf.id).expect(200)
    expect(res.headers['content-type']).toBe('application/pdf')
    expect(res.headers['content-length']).toBe(String(pdf.size))
    expect(res.headers['content-disposition']).toBe(`inline; filename="sample.pdf"; filename*=UTF-8''sample.pdf`)
    expect(res.headers.etag).toBe(`"${pdf.sha256}"`)
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable')
    expect(res.headers['accept-ranges']).toBe('bytes')
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.headers['content-security-policy']).toBeUndefined()
    expect(res.headers.vary).toBeUndefined()
    expect(res.headers['x-request-id']).toBeDefined()
    expect(res.headers['access-control-allow-origin']).toBe('*')
    expect(Buffer.from(res.body).equals(readFileSync(join(FIXTURES, 'sample.pdf')))).toBe(true)
  })

  it('answers HEAD with the headers and no body', async () => {
    const pdf = (await fx.media.upload('sample.pdf').expect(201)).body
    const res = await request(app.getHttpServer()).head(`/d/v1/${fx.slug}/assets/${pdf.id}`).expect(200)
    expect(res.headers['content-length']).toBe(String(pdf.size))
    expect(res.headers.etag).toBe(`"${pdf.sha256}"`)
    expect(res.text ?? '').toBe('')
  })

  it('answers 304 to a matching If-None-Match, keeping ETag and Cache-Control', async () => {
    const png = (await fx.media.upload('pixel.png').expect(201)).body
    const res = await bytesOf(fx.slug, png.id).set('If-None-Match', `"${png.sha256}"`).expect(304)
    expect(res.headers.etag).toBe(`"${png.sha256}"`)
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable')
    await bytesOf(fx.slug, png.id).set('If-None-Match', '"other"').expect(200)
    await bytesOf(fx.slug, png.id).set('If-None-Match', '*').expect(304)
  })

  it('honours one Range with 206 and Content-Range, and refuses an unsatisfiable one with 416', async () => {
    const pdf = (await fx.media.upload('sample.pdf').expect(201)).body
    const all = readFileSync(join(FIXTURES, 'sample.pdf'))
    let res = await bytesOf(fx.slug, pdf.id).set('Range', 'bytes=2-9').expect(206)
    expect(res.headers['content-range']).toBe(`bytes 2-9/${pdf.size}`)
    expect(res.headers['content-length']).toBe('8')
    expect(Buffer.from(res.body).equals(all.subarray(2, 10))).toBe(true)
    res = await bytesOf(fx.slug, pdf.id).set('Range', `bytes=${pdf.size}-`).expect(416)
    expect(res.headers['content-range']).toBe(`bytes */${pdf.size}`)
    // Two ranges are ignored: the whole body, 200.
    await bytesOf(fx.slug, pdf.id).set('Range', 'bytes=0-1,4-5').expect(200)
  })

  it('serves an SVG under its content type and a sandboxing CSP', async () => {
    const svg = (await fx.media.upload('clean.svg').expect(201)).body
    const res = await bytesOf(fx.slug, svg.id).expect(200)
    expect(res.headers['content-type']).toBe('image/svg+xml; charset=utf-8')
    expect(res.headers['content-security-policy']).toBe("default-src 'none'; style-src 'unsafe-inline'; sandbox")
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.text).toBe(readFileSync(join(FIXTURES, 'clean.svg'), 'utf8'))
  })

  it('downloads what it does not render inline', async () => {
    // A WOFF2 header: the sniffer calls it font/woff2, which is on the allow-list.
    const woff2 = Buffer.concat([Buffer.from('wOF2'), Buffer.from([0x00, 0x01, 0x00, 0x00]), Buffer.alloc(40, 0)])
    const font = (await fx.media.upload([woff2, 'brand.woff2']).expect(201)).body
    const res = await bytesOf(fx.slug, font.id).expect(200)
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="brand\.woff2"/)
  })

  it('404s an unparseable id, an unknown id, another project’s id and an unknown project, uncached', async () => {
    const png = (await fx.media.upload('pixel.png').expect(201)).body
    const other = await createProject(app, (await registerAndLogin(app)).cookie)
    for (const path of [
      `/d/v1/${fx.slug}/assets/not-an-id`,
      `/d/v1/${fx.slug}/assets/zzzzzzzzzzzzzzzzzzzzzzzzzz`,
      `/d/v1/${other.slug}/assets/${png.id}`,
      `/d/v1/no-such-project/assets/${png.id}`,
      `/d/v1/${fx.slug}/assets/list`,
    ]) {
      const res = await request(app.getHttpServer()).get(path).expect(404)
      expect(res.body).toEqual({ error: 'not_found', message: 'Not found.' })
      expect(res.headers['cache-control']).toBe('no-store')
    }
  })

  it('404s after the asset is deleted', async () => {
    const png = (await fx.media.upload('still.gif').expect(201)).body
    await bytesOf(fx.slug, png.id).expect(200)
    await fx.media.del(png.id).expect(204)
    await bytesOf(fx.slug, png.id).expect(404)
  })

  it('is not rate limited and needs no Authorization', async () => {
    const png = (await fx.media.upload('pixel.png').expect(201)).body
    for (let n = 0; n < 5; n++) await bytesOf(fx.slug, png.id).expect(200)
  })
})
```
`projects.e2e-spec.ts` (environments block):
```ts
  it('reserves "assets" as an environment key', async () => {
    const res = await request(app.getHttpServer()).post(`/api/v1/projects/${slug}/environments`).set('Cookie', cookie)
      .send({ key: 'assets', name: 'Assets' }).expect(422)
    expect(res.body.fields).toEqual({ key: '"assets" is reserved.' })
  })
```
`migrate.spec.ts`:
```ts
  it('warns about an environment named assets, per project', async () => {
    const { cookie } = await registerAndLogin(harness.app)
    const project = await createProject(harness.app, cookie)
    const environments = harness.app.get<Model<EnvironmentDocument>>(getModelToken(Environment.name))
    await environments.create({ projectId: new Types.ObjectId(project.id), key: 'assets', name: 'Old', isDefault: false })
    expect(await warnReservedEnvironments(connection)).toEqual([{ project: project.slug, key: 'assets' }])
  })
```
`dashboard-static.e2e-spec.ts` ("with a dashboard build"): one more path in the "does not answer an unknown api or delivery path with the dashboard" case — `/d/v1/acme/assets/b7k2m9x4q1w8e5r3t6y2u1i8o4` answers the API's JSON 404, never `index.html` (it is already under the excluded `/d` prefix; the case pins that).

`openapi.spec.ts` `ROUTES` gains `'/d/v1/{project}/assets/{id}'` (before `'/d/v1/{project}/{env}/content/{key}'` in sort order).

- [ ] **Step 3: Run to verify failure** — `npm test -w apps/api -- asset-headers assets-delivery projects.e2e migrate dashboard-static openapi`.

- [ ] **Step 4: Implement**

`apps/api/src/delivery/asset-headers.ts`:
```ts
export const ASSET_CACHE_CONTROL = 'public, max-age=31536000, immutable'
/** Even an SVG that slipped past the scanner cannot run script, load a remote resource, or reach this origin (§7.5). */
export const SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox"

const INLINE_FAMILIES = ['image/', 'video/', 'audio/']
export const isInline = (mime: string): boolean =>
  mime === 'application/pdf' || INLINE_FAMILIES.some((family) => mime.startsWith(family))

/** Both spellings of the filename: an ASCII fallback and the RFC 8187 form every current browser reads. */
export function dispositionFor(mime: string, name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, '').trim() || 'file'
  return `${isInline(mime) ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

/** One `bytes=` range, clamped to the size; two ranges are ignored (`null`); past the end is unsatisfiable. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  if (!header) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) return null
  const [, from, to] = match
  if (from === '' && to === '') return null
  if (from === '') {
    const suffix = Number(to)
    if (suffix === 0 || size === 0) return 'unsatisfiable'
    return { start: Math.max(0, size - suffix), end: size - 1 }
  }
  const start = Number(from)
  const end = to === '' ? size - 1 : Math.min(Number(to), size - 1)
  if (start >= size || start > end) return 'unsatisfiable'
  return { start, end }
}

export const contentTypeOf = (mime: string): string => (mime === 'image/svg+xml' ? 'image/svg+xml; charset=utf-8' : mime)
```

`apps/api/src/delivery/asset-delivery.controller.ts`:
```ts
import { Controller, Get, Head, Inject, NotFoundException, Param, Query, Req, Res } from '@nestjs/common'
import { ApiExcludeEndpoint } from '@nestjs/swagger'
import type { Request, Response } from 'express'
import { pipeline } from 'node:stream/promises'
import { isAssetId } from '../assets/asset-id'
import { AssetsService } from '../assets/assets.service'
import type { AssetDocument } from '../assets/schemas/asset.schema'
import { ASSET_STORE, type AssetStore, type StoredObject } from '../assets/store/asset-store'
import { ifNoneMatches } from '../common/http/if-none-match'
import { StorageUnavailableException } from '../common/errors/storage-unavailable'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { ProjectsService } from '../projects/projects.service'
import { ASSET_CACHE_CONTROL, contentTypeOf, dispositionFor, parseRange, SVG_CSP } from './asset-headers'
import { DELIVERY_BASE } from './delivery.path'
import { NOT_FOUND } from './inputs'

const BYTES_HEADERS = {
  ETag: { description: 'Strong: the sha256 of the bytes served, with a `-w{width}-{format}` suffix on a variant.', schema: { type: 'string' } },
  'Cache-Control': { description: '`public, max-age=31536000, immutable`: the bytes at this URL never change.', schema: { type: 'string' } },
  'Content-Disposition': { description: '`inline` for images, PDFs, video and audio; `attachment` for everything else. Carries the asset’s name.', schema: { type: 'string' } },
  'Accept-Ranges': { description: '`bytes`. One `Range` is honoured on an original; a variant ignores it.', schema: { type: 'string' } },
  'X-Content-Type-Options': { description: '`nosniff`: the sniffed type is the only type.', schema: { type: 'string' } },
}

/**
 * The public bytes route: no key, no rate limit, no `Vary` (§6.1). Its own
 * controller, mounted at `d/v1/:project/assets` and registered before
 * `DeliveryController`; the reserved environment key `assets` is the other
 * half of what keeps the two apart.
 */
@Controller(`${DELIVERY_BASE}/:project/assets`)
@ApiResource('delivery')
export class AssetDeliveryController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly assets: AssetsService,
    @Inject(ASSET_STORE) private readonly store: AssetStore,
  ) {}

  @Get(':id')
  @ApiRoute({
    id: 'delivery.asset',
    summary: 'Read a file’s bytes',
    description:
      'Public and immutable: an `<img>` sends no key, and the id is the only thing between the bytes and a ' +
      'reader who does not know it (§10). `?w=` and `?f=` ask for a scaled, re-encoded copy of a raster ' +
      'image; both are ignored on an SVG, an animated GIF or a non-image. `HEAD` answers the same headers.',
    auth: [],
    params: ['project', 'id'],
    query: variantQuerySchema,
    headers: [{ name: 'If-None-Match', description: 'The strong ETag this client holds, or `*`.' }, { name: 'Range', description: 'One `bytes=` range, honoured on an original.' }],
    status: 200,
    contentType: 'application/octet-stream',
    response: { type: 'string', format: 'binary' },
    responseDescription: 'The bytes, under the sniffed content type.',
    responseHeaders: BYTES_HEADERS,
    extraResponses: [
      { status: 206, description: 'The requested range, with `Content-Range`.', headers: BYTES_HEADERS },
      { status: 304, description: 'The copy the caller holds is the bytes. `ETag` and `Cache-Control` are repeated.', headers: BYTES_HEADERS },
      { status: 416, description: 'The range starts past the end. `Content-Range: bytes */<size>`.' },
    ],
    errors: ['notFound', 'validation', 'storageUnavailable'],
  })
  async get(@Req() req: Request, @Res() res: Response, @Param('project') slug: string, @Param('id') id: string, @Query() query: unknown): Promise<void> {
    await this.serve(req, res, slug, id, query, true)
  }

  /**
   * The same headers and no body. Excluded from the document rather than given
   * an operation of its own: the route is documented once, on `GET`, and the
   * contract test refuses an operation id it did not name.
   */
  @Head(':id')
  @ApiExcludeEndpoint()
  async head(@Req() req: Request, @Res() res: Response, @Param('project') slug: string, @Param('id') id: string, @Query() query: unknown): Promise<void> {
    await this.serve(req, res, slug, id, query, false)
  }

  private async serve(req: Request, res: Response, slug: string, id: string, query: unknown, withBody: boolean): Promise<void> {
    // Parsed before anything is looked up: a bad segment is a 404, never a query.
    const asset = isAssetId(id) ? await this.lookup(slug, id) : null
    if (!asset) {
      res.setHeader('Cache-Control', 'no-store')
      throw new NotFoundException(NOT_FOUND)
    }
    // Task 6 replaces this with the variant decision; until then the original is the whole answer.
    void query
    const etag = `"${asset.sha256}"`
    res.setHeader('ETag', etag)
    res.setHeader('Cache-Control', ASSET_CACHE_CONTROL)
    res.setHeader('Accept-Ranges', 'bytes')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Type', contentTypeOf(asset.mime))
    res.setHeader('Content-Disposition', dispositionFor(asset.mime, asset.name))
    if (asset.mime === 'image/svg+xml') res.setHeader('Content-Security-Policy', SVG_CSP)

    const header = req.headers['if-none-match']
    if (ifNoneMatches(typeof header === 'string' ? header : undefined, etag)) {
      res.status(304).end()
      return
    }
    const range = parseRange(typeof req.headers.range === 'string' ? req.headers.range : undefined, asset.size)
    if (range === 'unsatisfiable') {
      res.setHeader('Content-Range', `bytes */${asset.size}`)
      res.status(416).end()
      return
    }
    await this.stream(res, asset.storageKey, asset.size, range, withBody)
  }

  private async lookup(slug: string, id: string): Promise<AssetDocument | null> {
    const project = await this.projects.bySlug(slug)
    return project ? this.assets.byIdInProject(project._id, id) : null
  }

  /** The bytes from the store, whole or ranged; `HEAD` gets the headers alone. */
  private async stream(res: Response, key: string, size: number, range: { start: number; end: number } | null, withBody: boolean): Promise<void> {
    if (range) {
      res.status(206)
      res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${size}`)
      res.setHeader('Content-Length', String(range.end - range.start + 1))
    } else {
      res.setHeader('Content-Length', String(size))
    }
    if (!withBody) {
      res.end()
      return
    }
    let object: StoredObject | null
    try {
      object = await this.store.get(key, range ?? undefined)
    } catch {
      throw new StorageUnavailableException()
    }
    // A row whose bytes are missing — a restore from two different moments (§12) — is a 404 the next request notices.
    if (!object) {
      for (const name of ['Content-Range', 'Content-Length', 'ETag', 'Content-Disposition', 'Accept-Ranges', 'Content-Security-Policy']) res.removeHeader(name)
      res.setHeader('Cache-Control', 'no-store')
      throw new NotFoundException(NOT_FOUND)
    }
    await pipeline(object.stream, res)
  }
}
```
`variantQuerySchema` lives in `apps/api/src/assets/variant-query.ts`, created in this task with the code Task 6 Step 4 shows (`parseVariantQuery` is pure and documents the `w`/`f` parameters); `serve` parses nothing from it until Task 6 wires `VariantsService`. `AssetsService.byIdInProject(projectId, id)` is `rowOf` without the context: `isAssetId(id) ? this.assets.findOne({ _id: id, projectId }).exec() : null`.

`delivery.module.ts` — `imports: [DocumentsModule, ProjectsModule, KeysModule, AssetsModule]`, `controllers: [AssetDeliveryController, DeliveryController]` (in that order, and a comment saying why).

`environments.controller.ts`:
```ts
/**
 * `assets` would put `GET /d/v1/acme/assets/list` in two controllers at once:
 * the delivery controller is `d/v1/:project/:env/…` and the asset route is
 * `d/v1/:project/assets/:id` (§3.4). Beside `SLUG_PATTERN`, where the key is parsed.
 */
export const RESERVED_ENVIRONMENT_KEYS: readonly string[] = ['assets']
export const reservedEnvironmentKey = (key: string): string => `"${key}" is reserved.`
// in createEnvironmentSchema.key, after `.regex(...)`:
    .refine((key) => !RESERVED_ENVIRONMENT_KEYS.includes(key), (key) => ({ message: reservedEnvironmentKey(key) }))
```
(zod 4's `refine` takes a message or a function of the value; confirm the spelling against the installed zod and use `superRefine` with `ctx.addIssue` if `refine` cannot see the value.)

`scripts/migrate.ts`:
```ts
/**
 * Environments whose key the delivery API now reserves. Not renamed — that is
 * a decision for the project's owner — but named in the job's output, because
 * their delivery URLs are shadowed by the asset route until they are.
 */
export async function warnReservedEnvironments(connection: Connection): Promise<{ project: string; key: string }[]> {
  const environments = await connection.models.Environment.find({ key: { $in: RESERVED_ENVIRONMENT_KEYS } }).select({ projectId: 1, key: 1 }).lean<{ projectId: Types.ObjectId; key: string }[]>().exec()
  if (environments.length === 0) return []
  const projects = await connection.models.Project.find({ _id: { $in: environments.map((e) => e.projectId) } }).select({ slug: 1 }).lean<{ _id: Types.ObjectId; slug: string }[]>().exec()
  const slugOf = new Map(projects.map((p) => [String(p._id), p.slug]))
  return environments.map((e) => ({ project: slugOf.get(String(e.projectId)) ?? String(e.projectId), key: e.key }))
}
```
called from `migrate()` after the index sync, one `{ event: 'environment.reserved', project, key }` line each on stderr-free stdout.

- [ ] **Step 5: Regenerate, run** — `npm run openapi && npm test -w apps/api && npm run lint`.

- [ ] **Step 6: Commit**

```bash
git add apps/api openapi.json
git commit -m "feat(api): serve asset bytes publicly under /d/v1/{project}/assets

No key and no rate limit: an image tag sends no Authorization, and a
public, immutable URL is what a CDN in front is for. The id is parsed
before anything is looked up, the sniffed type is the only type, an SVG is
sandboxed by its CSP, one Range is honoured for video seeks, and the
environment key the route would shadow is reserved."
```

---
### Task 6: Variants on demand — allow-listed widths and formats, the transform lock, cached under variant keys

**Files:**
- Create: `apps/api/src/assets/variants.service.ts`, `apps/api/src/common/errors/transform-busy.ts`, `apps/api/test/variants.spec.ts`
- Modify: `apps/api/src/assets/variant-query.ts` (created in Task 5; complete it), `apps/api/src/assets/assets.module.ts` (provide + export `VariantsService`), `apps/api/src/delivery/asset-delivery.controller.ts`, `apps/api/src/delivery/asset-headers.ts` (`nameForVariant`), `apps/api/test/assets-delivery.e2e-spec.ts`, `openapi.json`

**Interfaces:**
- Consumes: `variantKey`, `originalKey`, `ASSET_STORE`, `REDIS`, `MAX_PIXELS`, `isVariantSource`, `VARIANT_FORMATS`, `variantsOf`, `COULD_NOT_READ`.
- Produces: `parseVariantQuery(raw, widths): VariantRequest` (`{ width: number | null; format: VariantFormat | null }`; 422 `w`: `Use one of: 320, 640, ….`, `f`: `Use one of: webp, avif, jpeg, png.`); `VariantsService.decide(asset, request): Variant | null` (`{ width: number; format: VariantFormat }`; the *effective* width, never above the image's); `VariantsService.serve(asset, variant): Promise<{ stream: Readable; size: number }>`; `VariantsService.MAX_PENDING = 32`; `TransformBusyException` (503 `unavailable`, `Retry-After: 2` set by the controller); `defaultFormatOf(mime)` (`gif` → `png`, else the original's); `ENCODINGS` (`webp` q80, `avif` q50 effort 4, `jpeg` q82 mozjpeg, `png` default).

- [ ] **Step 1: Failing unit tests**

`apps/api/test/variants.spec.ts`:
```ts
import { FieldValidationException } from '../src/common/errors/field-error'
import { parseVariantQuery } from '../src/assets/variant-query'
import { decideVariant, defaultFormatOf } from '../src/assets/variants.service'

const WIDTHS = [320, 640, 960, 1280, 1920, 2560]
const wide = { mime: 'image/png', animated: false, width: 2400 }

describe('variant parameters', () => {
  it('reads w and f, and treats absent or empty as unset', () => {
    expect(parseVariantQuery({ w: '640', f: 'webp' }, WIDTHS)).toEqual({ width: 640, format: 'webp' })
    expect(parseVariantQuery({}, WIDTHS)).toEqual({ width: null, format: null })
    expect(parseVariantQuery({ w: '', f: '' }, WIDTHS)).toEqual({ width: null, format: null })
  })

  it.each([
    [{ w: '999' }, 'w', 'Use one of: 320, 640, 960, 1280, 1920, 2560.'],
    [{ w: '640.5' }, 'w', 'Use one of: 320, 640, 960, 1280, 1920, 2560.'],
    [{ f: 'gif' }, 'f', 'Use one of: webp, avif, jpeg, png.'],
    [{ f: 'JPEG' }, 'f', 'Use one of: webp, avif, jpeg, png.'],
  ])('refuses %p on %s', (query, field, message) => {
    expect(() => parseVariantQuery(query, WIDTHS)).toThrow(FieldValidationException)
    try {
      parseVariantQuery(query, WIDTHS)
    } catch (err) {
      expect((err as FieldValidationException).getResponse()).toMatchObject({ fields: { [field]: message } })
    }
  })
})

describe('deciding a variant', () => {
  it('never upscales: a width at or above the image’s own is the image’s width', () => {
    expect(decideVariant(wide, { width: 640, format: 'webp' })).toEqual({ width: 640, format: 'webp' })
    expect(decideVariant(wide, { width: 2560, format: null })).toEqual({ width: 2400, format: 'png' })
    expect(decideVariant({ ...wide, width: 640 }, { width: 640, format: null })).toEqual({ width: 640, format: 'png' })
  })

  it('keeps the original format unless asked, and turns a GIF into PNG', () => {
    expect(decideVariant({ mime: 'image/jpeg', animated: false, width: 800 }, { width: null, format: 'avif' })).toEqual({ width: 800, format: 'avif' })
    expect(decideVariant({ mime: 'image/gif', animated: false, width: 8 }, { width: 320, format: null })).toEqual({ width: 8, format: 'png' })
    expect(defaultFormatOf('image/webp')).toBe('webp')
  })

  it('answers null where a variant cannot be made, or nothing was asked for', () => {
    expect(decideVariant(wide, { width: null, format: null })).toBeNull()
    expect(decideVariant({ mime: 'image/gif', animated: true, width: 1 }, { width: 320, format: 'webp' })).toBeNull()
    expect(decideVariant({ mime: 'image/svg+xml', animated: false, width: null }, { width: 320, format: null })).toBeNull()
    expect(decideVariant({ mime: 'application/pdf', animated: false, width: null }, { width: 320, format: 'webp' })).toBeNull()
  })
})
```

- [ ] **Step 2: Failing e2e cases** — a `describe('variants', …)` in `assets-delivery.e2e-spec.ts`:
```ts
  describe('variants', () => {
    it('scales and re-encodes a raster image, with no EXIF and the right headers', async () => {
      const png = (await fx.media.upload('wide.png').expect(201)).body
      const res = await bytesOf(fx.slug, png.id, '?w=640&f=webp').expect(200)
      expect(res.headers['content-type']).toBe('image/webp')
      expect(res.headers.etag).toBe(`"${png.sha256}-w640-webp"`)
      expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable')
      expect(res.headers['content-disposition']).toBe(`inline; filename="wide.webp"; filename*=UTF-8''wide.webp`)
      expect(res.headers['content-length']).toBe(String(res.body.length))
      const meta = await sharp(Buffer.from(res.body)).metadata()
      expect(meta).toMatchObject({ format: 'webp', width: 640, height: 360 })
      expect(meta.exif).toBeUndefined()
      // Cached under the variant key: the second read finds it in the store.
      const rows = app.get<Model<AssetDocument>>(getModelToken(Asset.name))
      const row = await rows.findById(png.id).lean().exec()
      expect(await app.get<AssetStore>(ASSET_STORE).head(variantKey(String(row!.projectId), png.id, 640, 'webp'))).not.toBeNull()
      const again = await bytesOf(fx.slug, png.id, '?w=640&f=webp').expect(200)
      expect(again.headers.etag).toBe(res.headers.etag)
    })

    it('never upscales and caches under the effective width', async () => {
      const png = (await fx.media.upload('wide.png').expect(201)).body
      const res = await bytesOf(fx.slug, png.id, '?w=2560').expect(200)
      expect(res.headers.etag).toBe(`"${png.sha256}-w2400-png"`)
      expect((await sharp(Buffer.from(res.body)).metadata()).width).toBe(2400)
      const avif = await bytesOf(fx.slug, png.id, '?f=avif').expect(200)
      expect(avif.headers['content-type']).toBe('image/avif')
      expect(avif.headers.etag).toBe(`"${png.sha256}-w2400-avif"`)
      const jpeg = await bytesOf(fx.slug, png.id, '?w=320&f=jpeg').expect(200)
      expect((await sharp(Buffer.from(jpeg.body)).metadata()).format).toBe('jpeg')
    })

    it('applies orientation before it scales', async () => {
      const jpg = (await fx.media.upload('rotated.jpg').expect(201)).body
      const res = await bytesOf(fx.slug, jpg.id, '?w=320&f=png').expect(200)
      const meta = await sharp(Buffer.from(res.body)).metadata()
      expect(meta.width).toBeLessThanOrEqual(300)
      expect(meta.height).toBeGreaterThan(meta.width!)
    })

    it('refuses a width or format off the list, on the field', async () => {
      const png = (await fx.media.upload('pixel.png').expect(201)).body
      let res = await bytesOf(fx.slug, png.id, '?w=999').expect(422)
      expect(res.body.fields).toEqual({ w: 'Use one of: 320, 640, 960, 1280, 1920, 2560.' })
      res = await bytesOf(fx.slug, png.id, '?f=gif').expect(422)
      expect(res.body.fields).toEqual({ f: 'Use one of: webp, avif, jpeg, png.' })
    })

    it('ignores w and f on an animated GIF, an SVG and a non-image, and ignores Range on a variant', async () => {
      const gif = (await fx.media.upload('animated.gif').expect(201)).body
      let res = await bytesOf(fx.slug, gif.id, '?w=320&f=webp').expect(200)
      expect(res.headers['content-type']).toBe('image/gif')
      expect(res.headers.etag).toBe(`"${gif.sha256}"`)
      const svg = (await fx.media.upload('clean.svg').expect(201)).body
      res = await bytesOf(fx.slug, svg.id, '?w=320').expect(200)
      expect(res.headers['content-type']).toBe('image/svg+xml; charset=utf-8')
      const pdf = (await fx.media.upload('sample.pdf').expect(201)).body
      res = await bytesOf(fx.slug, pdf.id, '?f=webp').expect(200)
      expect(res.headers['content-type']).toBe('application/pdf')
      const still = (await fx.media.upload('still.gif').expect(201)).body
      res = await bytesOf(fx.slug, still.id, '?w=320').set('Range', 'bytes=0-1').expect(200)
      expect(res.headers['content-type']).toBe('image/png')
      expect(res.headers['content-range']).toBeUndefined()
    })

    it('waits for the replica holding the transform lock, and serves what it wrote', async () => {
      const png = (await fx.media.upload('wide.png').expect(201)).body
      const rows = app.get<Model<AssetDocument>>(getModelToken(Asset.name))
      const row = await rows.findById(png.id).lean().exec()
      const key = variantKey(String(row!.projectId), png.id, 320, 'webp')
      await harness.redis.set(`q:av:${png.id}:320.webp`, '1', 'EX', 30, 'NX')
      // "The other replica" finishes 300 ms later with a 1×1 webp of its own.
      const theirs = await sharp({ create: { width: 1, height: 1, channels: 3, background: '#000' } }).webp().toBuffer()
      const path = join(tmpdir(), `quillet-test-variant-${Date.now()}`)
      await writeFile(path, theirs)
      setTimeout(() => void app.get<AssetStore>(ASSET_STORE).put(key, { path, size: theirs.length, mime: 'image/webp' }), 300)
      const res = await bytesOf(fx.slug, png.id, '?w=320&f=webp').expect(200)
      expect(Buffer.from(res.body).equals(theirs)).toBe(true)
      await harness.redis.del(`q:av:${png.id}:320.webp`)
    })

    it('generates anyway when the lock holder never delivers', async () => {
      const png = (await fx.media.upload('photo.jpg').expect(201)).body
      await harness.redis.set(`q:av:${png.id}:320.jpeg`, '1', 'EX', 30, 'NX')
      const res = await bytesOf(fx.slug, png.id, '?w=320&f=jpeg').expect(200)
      expect((await sharp(Buffer.from(res.body)).metadata()).width).toBe(320)
      await harness.redis.del(`q:av:${png.id}:320.jpeg`)
    }, 15_000)

    it('answers 503 with Retry-After when the transform queue is full', async () => {
      const png = (await fx.media.upload('pixel.png').expect(201)).body
      const variants = app.get(VariantsService) as unknown as { pending: number }
      const before = variants.pending
      variants.pending = VariantsService.MAX_PENDING
      try {
        const res = await bytesOf(fx.slug, png.id, '?f=webp').expect(503)
        expect(res.body).toEqual({ error: 'unavailable', message: 'Too many images are being processed; try again shortly.' })
        expect(res.headers['retry-after']).toBe('2')
      } finally {
        variants.pending = before
      }
    })
  })
```
(imports added at the top of the suite: `sharp`, `getModelToken`, `Model`, `Asset`, `AssetDocument`, `ASSET_STORE`, `AssetStore`, `variantKey`, `VariantsService`, `tmpdir`, `join`, `writeFile`.)

- [ ] **Step 3: Run to verify failure** — `npm test -w apps/api -- variants assets-delivery`.

- [ ] **Step 4: Implement**

`apps/api/src/assets/variant-query.ts`:
```ts
import { z } from 'zod'
import { FieldValidationException } from '../common/errors/field-error'
import { COULD_NOT_READ } from '../delivery/inputs'
import { VARIANT_FORMATS, type VariantFormat } from './views'

export const variantQuerySchema = z.object({
  w: z.string().optional().meta({ description: 'One of the configured widths (`ASSET_IMAGE_WIDTHS`). At or above the image’s own width serves the image’s width — never an upscale.' }),
  f: z.string().optional().meta({ description: 'One of `webp`, `avif`, `jpeg`, `png`. Absent keeps the original’s format; a GIF becomes `png`.' }),
})

export type VariantRequest = { width: number | null; format: VariantFormat | null }

/** `?w=&f=`, each against its allow-list; absent or empty is unset. */
export function parseVariantQuery(raw: unknown, widths: number[]): VariantRequest {
  const parsed = variantQuerySchema.safeParse(raw)
  const data = parsed.success ? parsed.data : {}
  const w = data.w === undefined || data.w === '' ? null : Number(data.w)
  if (w !== null && !widths.includes(w)) {
    throw new FieldValidationException({ w: `Use one of: ${widths.join(', ')}.` }, COULD_NOT_READ)
  }
  const f = data.f === undefined || data.f === '' ? null : data.f
  if (f !== null && !(VARIANT_FORMATS as readonly string[]).includes(f)) {
    throw new FieldValidationException({ f: `Use one of: ${VARIANT_FORMATS.join(', ')}.` }, COULD_NOT_READ)
  }
  return { width: w, format: f as VariantFormat | null }
}
```

`apps/api/src/common/errors/transform-busy.ts`:
```ts
import { HttpException, HttpStatus } from '@nestjs/common'

/** The per-process transform queue is full: a 503 rather than a pod that has run out of memory (§7.2). */
export class TransformBusyException extends HttpException {
  constructor() {
    super({ error: 'unavailable', message: 'Too many images are being processed; try again shortly.' }, HttpStatus.SERVICE_UNAVAILABLE)
  }
}
```

`apps/api/src/assets/variants.service.ts`:
```ts
import { Inject, Injectable, Logger } from '@nestjs/common'
import type Redis from 'ioredis'
import { randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import sharp from 'sharp'
import { StorageUnavailableException } from '../common/errors/storage-unavailable'
import { TransformBusyException } from '../common/errors/transform-busy'
import { REDIS } from '../db/redis.module'
import { isVariantSource, MAX_PIXELS } from './image-probe'
import type { Asset } from './schemas/asset.schema'
import { ASSET_STORE, originalKey, variantKey, type AssetStore } from './store/asset-store'
import type { VariantRequest } from './variant-query'
import type { VariantFormat } from './views'

export type Variant = { width: number; format: VariantFormat }
type Source = Pick<Asset, 'mime' | 'animated' | 'width'>

/** Fixed, because they are what browsers decode (§7.1). */
export const ENCODINGS: Record<VariantFormat, Record<string, unknown>> = {
  webp: { quality: 80 },
  avif: { quality: 50, effort: 4 },
  jpeg: { quality: 82, mozjpeg: true },
  png: {},
}

/** The original's own format is kept when `f` is absent; GIF is not an output format. */
export function defaultFormatOf(mime: string): VariantFormat {
  switch (mime) {
    case 'image/jpeg': return 'jpeg'
    case 'image/webp': return 'webp'
    case 'image/avif': return 'avif'
    default: return 'png'
  }
}

/**
 * Which variant a request gets, if any: the effective width is the smaller of
 * the asked-for and the image's own, so `?w=2560` on a 2400-pixel image and
 * `?w=2400` are one variant, and an SVG, an animated GIF or a non-image takes
 * none however it is asked (§7.1, §7.4, §7.5).
 */
export function decideVariant(asset: Source, request: VariantRequest): Variant | null {
  if (!isVariantSource(asset.mime) || asset.animated || asset.width === null) return null
  if (request.width === null && request.format === null) return null
  return {
    width: request.width === null ? asset.width : Math.min(request.width, asset.width),
    format: request.format ?? defaultFormatOf(asset.mime),
  }
}

/** How long a winner holds the lock, and how long a loser waits for its file. */
const LOCK_TTL_SECONDS = 30
const WAIT_MS = 5_000
const POLL_MS = 250

@Injectable()
export class VariantsService {
  /** More than this pending per process is a 503, not a pod out of memory. */
  static readonly MAX_PENDING = 32
  private readonly logger = new Logger(VariantsService.name)
  private pending = 0

  constructor(
    @Inject(ASSET_STORE) private readonly store: AssetStore,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  decide(asset: Source, request: VariantRequest): Variant | null {
    return decideVariant(asset, request)
  }

  /**
   * The variant's bytes: from the store if any replica has made it, else made
   * here under a cross-replica lock and stored before it is answered (§7.2).
   */
  async serve(asset: Pick<Asset, '_id' | 'projectId' | 'mime'> , variant: Variant): Promise<{ stream: Readable; size: number }> {
    const projectId = String(asset.projectId)
    const key = variantKey(projectId, asset._id, variant.width, variant.format)
    const found = await this.fromStore(key)
    if (found) return found

    const lock = `q:av:${asset._id}:${variant.width}.${variant.format}`
    const won = (await this.redis.set(lock, '1', 'EX', LOCK_TTL_SECONDS, 'NX')) === 'OK'
    if (!won) {
      // The loser polls for the winner's file, and makes it itself if it never appears: the write is idempotent.
      for (let waited = 0; waited < WAIT_MS; waited += POLL_MS) {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS))
        const ready = await this.fromStore(key)
        if (ready) return ready
      }
    }
    try {
      return await this.generate(projectId, asset, variant, key)
    } finally {
      if (won) await this.redis.del(lock).catch(() => undefined)
    }
  }

  private async fromStore(key: string): Promise<{ stream: Readable; size: number } | null> {
    try {
      if (!(await this.store.head(key))) return null
      const object = await this.store.get(key)
      return object ? { stream: object.stream, size: object.size } : null
    } catch (err) {
      this.report(key, err)
      throw new StorageUnavailableException()
    }
  }

  private async generate(projectId: string, asset: Pick<Asset, '_id' | 'mime'>, variant: Variant, key: string): Promise<{ stream: Readable; size: number }> {
    if (this.pending >= VariantsService.MAX_PENDING) throw new TransformBusyException()
    this.pending += 1
    const source = join(tmpdir(), `quillet-variant-src-${randomBytes(8).toString('hex')}`)
    const out = join(tmpdir(), `quillet-variant-${randomBytes(8).toString('hex')}`)
    try {
      const original = await this.store.get(originalKey(projectId, asset._id))
      if (!original) throw new StorageUnavailableException()
      await pipeline(original.stream, createWriteStream(source))
      // `.rotate()` first, so orientation is applied and then stripped with everything else;
      // `sharp` keeps no metadata unless asked. `withoutEnlargement` is the never-upscale rule.
      await sharp(source, { limitInputPixels: MAX_PIXELS })
        .rotate()
        .resize({ width: variant.width, withoutEnlargement: true })
        .toFormat(variant.format, ENCODINGS[variant.format])
        .toFile(out)
      const { size } = await stat(out)
      await this.store.put(key, { path: out, size, mime: `image/${variant.format}` })
      // Answered from the file just written, which is removed once the response has read it.
      const stream = createReadStream(out)
      stream.once('close', () => void rm(out, { force: true }))
      return { stream, size }
    } catch (err) {
      await rm(out, { force: true })
      if (err instanceof TransformBusyException || err instanceof StorageUnavailableException) throw err
      this.report(key, err)
      throw new StorageUnavailableException()
    } finally {
      this.pending -= 1
      await rm(source, { force: true })
    }
  }

  private report(key: string, err: unknown): void {
    this.logger.error(`Variant ${key} failed: ${err instanceof Error ? err.message : String(err)}`)
  }
}
```

`asset-headers.ts` — `export const nameForVariant = (name: string, format: VariantFormat): string => name.replace(/\.[^.]+$/, '') + { webp: '.webp', avif: '.avif', jpeg: '.jpg', png: '.png' }[format]`.

`asset-delivery.controller.ts` — `serve()` after the lookup:
```ts
    const request = parseVariantQuery(query, this.config.get().assets.imageWidths)
    const variant = this.variants.decide(asset, request)
    const etag = variant ? `"${asset.sha256}-w${variant.width}-${variant.format}"` : `"${asset.sha256}"`
    // … the shared headers as before, with:
    res.setHeader('Content-Type', variant ? `image/${variant.format}` : contentTypeOf(asset.mime))
    res.setHeader('Content-Disposition', dispositionFor(variant ? `image/${variant.format}` : asset.mime, variant ? nameForVariant(asset.name, variant.format) : asset.name))
    if (!variant) res.setHeader('Accept-Ranges', 'bytes')
    // 304 as before, then:
    if (variant) {
      // Small, and never ranged (§6.1).
      try {
        const made = await this.variants.serve(asset, variant)
        res.setHeader('Content-Length', String(made.size))
        if (!withBody) { made.stream.destroy(); res.end(); return }
        await pipeline(made.stream, res)
      } catch (err) {
        if (err instanceof TransformBusyException) res.setHeader('Retry-After', '2')
        throw err
      }
      return
    }
    // … the original path (Range, stream) as in Task 5.
```
`AssetDeliveryController` gains `VariantsService` and `ConfigService`; `AssetsModule` provides and exports `VariantsService`. The route's `errors` gain nothing new: `storageUnavailable` already covers the 503 (`TransformBusyException` shares the `unavailable` code); its description says "the store is unreachable or the transform queue is full".

- [ ] **Step 5: Regenerate, run** — `npm run openapi && npm test -w apps/api && npm run lint`.

- [ ] **Step 6: Commit**

```bash
git add apps/api openapi.json
git commit -m "feat(api): scaled and re-encoded image variants on demand

Allow-listed widths and four fixed formats bound what can ever exist per
asset; a variant is made once under a Redis lock shared by every replica,
stored under its own key and served from there for ever after, and a
width at or above the image's own is the image's width — never an
upscale, and one cache entry rather than two."
```

---

### Task 7: Delivery resolution — `$asset` inlined, `_meta.assets`, and invalidation on patch and delete

**Files:**
- Modify: `apps/api/src/documents/{resolved.ts, resolver.service.ts, documents.module.ts}`, `apps/api/src/delivery/{delivery.controller.ts, views.schema.ts, delivery-cache.service.ts, delivery-invalidation.listener.ts}`, `apps/api/test/{resolver.spec.ts, delivery-cache.spec.ts, assets-delivery.e2e-spec.ts, views.e2e-spec.ts}`, `openapi.json`

**Interfaces:**
- Consumes: `collectAssetReferences`, `AssetsService.byIds`, `toInlinedAsset`, `AssetUrls.urlOf`, `ASSET_CHANGED`, `contentHash`, `replaceAt` (already in `resolver.service.ts`).
- Produces: `ResolveContext.projectSlug: string`; `MAX_INLINED_ASSETS = 500`; `ResolvedAssetReference = { path: string; id: string; missing?: true }`; `ResolvedMeta.assets: ResolvedAssetReference[]`, `ResolvedMeta.assetsTruncated?: true`; `DeliveryCacheService.invalidateAssetReferrers(projectId: string, assetId: string)`; `DeliveryCacheService.purgeKeys(projectId, envId, keys)` (extracted from `invalidateReferrers`); the listener's `onAssetChanged`.

- [ ] **Step 1: Failing e2e cases** — a `describe('assets in content', …)` in `assets-delivery.e2e-spec.ts`, with its own project holding `en` and `de`, a `main` delivery key, `api` (the owner's `docs()` client for `main`), `media` (the owner's `assets()` client), `live(key, locale, content)` and `tick()` as `delivery.e2e-spec.ts` spells them, and `read(key, params?)` as `d.content(key, params)` through the `delivery()` client:
```ts
    it('inlines an asset at every depth, under refs=0 too, and lists it in _meta.assets', async () => {
      const png = (await media.upload('wide.png', 'A wide blue field').expect(201)).body
      await live('components/card', 'en', { image: { $asset: png.id } })
      await live('pages/home', 'en', { hero: { image: { $asset: png.id } }, card: { $ref: 'components/card' }, gallery: [{ $asset: png.id }] })

      const res = await read('pages/home').expect(200)
      const inlined = { id: png.id, url: png.url, name: 'wide.png', mime: 'image/png', size: png.size, width: 2400, height: 1350, alt: 'A wide blue field', variants: png.variants }
      expect(res.body.content).toEqual({ hero: { image: inlined }, card: { image: inlined }, gallery: [inlined] })
      expect(res.body._meta.assets).toEqual([
        { path: 'hero.image', id: png.id },
        { path: 'card.image', id: png.id },
        { path: 'gallery.0', id: png.id },
      ])
      expect(res.body._meta.refs).toEqual([{ path: 'card', key: 'components/card', resolvedLocale: 'en', version: 1 }])

      const shallow = await read('pages/home', { refs: 0 }).expect(200)
      expect(shallow.body.content.card).toEqual({ $ref: 'components/card' })
      expect(shallow.body.content.hero.image).toEqual(inlined)
      expect(shallow.body._meta.assets).toEqual([{ path: 'hero.image', id: png.id }, { path: 'gallery.0', id: png.id }])
    })

    it('answers null with missing: true for an id the project does not hold', async () => {
      await live('pages/missing', 'en', { image: { $asset: 'zzzzzzzzzzzzzzzzzzzzzzzzzz' } })
      const res = await read('pages/missing').expect(200)
      expect(res.body.content).toEqual({ image: null })
      expect(res.body._meta.assets).toEqual([{ path: 'image', id: 'zzzzzzzzzzzzzzzzzzzzzzzzzz', missing: true }])
    })

    it('moves the ETag and the alt when the asset is patched, without a publish', async () => {
      const png = (await media.upload('pixel.png', 'Before').expect(201)).body
      await live('components/logo', 'en', { image: { $asset: png.id } })
      await live('pages/about', 'en', { logo: { $ref: 'components/logo' } })
      const before = await read('pages/about').expect(200)
      expect(before.body.content.logo.image.alt).toBe('Before')

      await media.patch(png.id, { alt: 'After' }).expect(200)
      const after = await read('pages/about').expect(200)
      expect(after.headers.etag).not.toBe(before.headers.etag)
      expect(after.body.content.logo.image.alt).toBe('After')
      // The component itself, and a de reader falling back, both see it.
      expect((await read('components/logo').expect(200)).body.content.image.alt).toBe('After')
      expect((await read('pages/about', { locale: 'de' }).expect(200)).body.content.logo.image.alt).toBe('After')
    })

    it('reports a deleted asset as missing on the next read, cached or pinned', async () => {
      const gif = (await media.upload('still.gif').expect(201)).body
      await live('pages/gone', 'en', { image: { $asset: gif.id } })
      await read('pages/gone').expect(200)
      const at = new Date().toISOString()
      await tick()
      // The guard reads the current version: drop the pointer from the draft, and the delete goes through
      // while the version live at `at` still holds it.
      await api.put('pages/gone', 'en', { type: 'json', content: {} }).expect(200)
      await media.del(gif.id).expect(204)
      const pinned = await read('pages/gone', { at }).expect(200)
      expect(pinned.body.content).toEqual({ image: null })
      expect(pinned.body._meta.assets).toEqual([{ path: 'image', id: gif.id, missing: true }])
    })

    it('stops at 500 distinct assets and says so', async () => {
      const alphabet = 'abcdefghijklmnopqrstuvwxyz234567'
      const ids = Array.from({ length: 501 }, (_, n) => 'a'.repeat(24) + alphabet[Math.floor(n / 32)] + alphabet[n % 32])
      await live('pages/many', 'en', { items: ids.map((id) => ({ $asset: id })) })
      const res = await read('pages/many').expect(200)
      expect(res.body._meta.assets).toHaveLength(500)
      expect(res.body._meta.assetsTruncated).toBe(true)
      expect(res.body.content.items[500]).toEqual({ $asset: ids[500] })
      expect(res.body.content.items[0]).toBeNull()
    })
```
(`ids` above are 26 characters each and match the grammar, so they save; none exists, so every resolved one is `null` with `missing: true`.) `views.e2e-spec.ts` — the `ResolvedDocument` check already runs against a real response; `resolvedMetaSchema` gains `assets`. `resolver.spec.ts` and `delivery-cache.spec.ts` — every `ResolveContext` literal gains `projectSlug`.

- [ ] **Step 2: Run to verify failure** — `npm test -w apps/api -- assets-delivery resolver delivery-cache views.e2e`.

- [ ] **Step 3: Implement**

`resolved.ts`:
```ts
/** How many distinct assets one answer inlines; past it the pointers stay as written and the root says so (§6.2). */
export const MAX_INLINED_ASSETS = 500

/** One `{ "$asset" }` the answer met: inlined, or `missing: true` with `null` in its place. */
export type ResolvedAssetReference = { path: string; id: string; missing?: true }
// ResolvedMeta gains:
  /** Every asset pointer in the body, in walk order, paths re-based onto the root as `refs` are. */
  assets: ResolvedAssetReference[]
  /** Present, and `true`, when more than `MAX_INLINED_ASSETS` distinct ids were met. */
  assetsTruncated?: true
```
`ResolveContext` gains `projectSlug: string`; `delivery.controller.ts`'s `contextOf` sets it from `project.slug`.

`resolver.service.ts` — `read()` sets `assets: []` in `_meta` (nested documents are never asked about assets: the root pass sees their bodies); `resolve()` becomes:
```ts
    const resolved = await this.resolveIn(session, key, depth)
    if (resolved === null) return null
    const withAssets = await this.inlineAssets(ctx, resolved)
    if (!session.budget.truncated) return withAssets
    return { ...withAssets, _meta: { ...withAssets._meta, refsTruncated: true } }
```
and:
```ts
  /**
   * One pass over the fully inlined root body (§6.2): every `{ "$asset" }` at
   * every depth becomes an `InlinedAsset` or `null`, whatever `refs=` said —
   * an asset is a leaf. The ids are read in one query; past 500 distinct ids
   * the pointers are left as written and `assetsTruncated` is set. The hash is
   * recomputed over the result, which is what moves the page's ETag when an
   * alt text changes (§6.5). Cloned before anything is written: a body with no
   * references is still the version row's own `content`.
   */
  private async inlineAssets(ctx: ResolveContext, resolved: ResolvedDocument): Promise<ResolvedDocument> {
    const references = collectAssetReferences(resolved.content)
    if (references.length === 0) return { ...resolved, _meta: { ...resolved._meta, assets: [] } }

    const distinct: string[] = []
    for (const { id } of references) if (!distinct.includes(id)) distinct.push(id)
    const resolvedIds = new Set(distinct.slice(0, MAX_INLINED_ASSETS))
    const rows = await this.assets.byIds(ctx.projectId, [...resolvedIds])
    const widths = this.config.get().assets.imageWidths
    const byId = new Map(rows.map((row) => [row._id, toInlinedAsset(row, this.urls.urlOf(ctx.projectSlug, row._id), widths)]))

    let content = structuredClone(resolved.content)
    const assets: ResolvedAssetReference[] = []
    for (const { path, id } of references) {
      if (!resolvedIds.has(id)) continue
      const inlined = byId.get(id) ?? null
      assets.push(inlined ? { path, id } : { path, id, missing: true })
      content = replaceAt(content, path, inlined)
    }
    const payload = { key: resolved.key, locale: resolved.locale, type: resolved.type, content }
    return {
      ...payload,
      _meta: {
        ...resolved._meta,
        contentHash: contentHash(payload),
        assets,
        ...(distinct.length > MAX_INLINED_ASSETS ? { assetsTruncated: true as const } : {}),
      },
    }
  }
```
`ResolverService` gains `AssetsService`, `AssetUrls` and `ConfigService` in its constructor (`DocumentsModule` already imports `AssetsModule` since Task 4). `ContentContext`-free: `ctx.projectId` is an `IdLike`, which `byIds` takes.

`delivery/views.schema.ts`:
```ts
export const resolvedAssetReferenceSchema = z.strictObject({
  path: z.string(),
  id: z.string(),
  /** Present, and `true`, exactly when the slot holds `null`: no asset by this id in the project. */
  missing: z.literal(true).optional(),
}).meta({ description: 'One asset pointer the answer met, and whether it resolved.' })
// resolvedMetaSchema gains:
    assets: z.array(resolvedAssetReferenceSchema),
    assetsTruncated: z.literal(true).optional(),
```
registered as `ResolvedAssetReference` in `components.ts`. The `delivery.content` route description gains one sentence: "Every `{ "$asset": … }` — at any depth, whatever `refs=` says — becomes the asset's `InlinedAsset` (`{ id, url, name, mime, size, width, height, alt, variants }`) or `null`, and `_meta.assets` lists each."

`delivery-cache.service.ts`:
```ts
  /**
   * Forgets every page, in every environment of the project, that names the
   * asset — and every page that inlines one of those (§6.4). Named by key, one
   * `UNLINK` per chunk, as `invalidateReferrers` does. No generation bump:
   * listings carry no assets.
   */
  async invalidateAssetReferrers(projectId: string, assetId: string): Promise<void> {
    const rows = await this.documents
      .find({ projectId: new Types.ObjectId(projectId), assets: assetId, deletedAt: null })
      .select({ envId: 1, key: 1 })
      .lean<{ envId: Types.ObjectId; key: string }[]>()
      .exec()
    if (rows.length === 0) return
    const byEnv = new Map<string, Set<string>>()
    for (const row of rows) byEnv.set(String(row.envId), (byEnv.get(String(row.envId)) ?? new Set()).add(row.key))
    for (const [envId, keys] of byEnv) {
      const direct = [...keys]
      const oneHop = (await this.referrersOf(projectId, envId, direct)).filter((key) => !keys.has(key))
      await this.purgeKeys(projectId, envId, [...direct, ...oneHop])
    }
  }

  /** Every content entry of `keys` — locales × depths — in chunked `UNLINK`s. Shared by both referrer purges. */
  private async purgeKeys(projectId: string, envId: string, keys: string[]): Promise<void> { /* the loop lifted out of invalidateReferrers */ }
```
`invalidateReferrers` calls `purgeKeys(projectId, envId, referrers)`. The listener:
```ts
  @OnEvent(ASSET_CHANGED)
  async onAssetChanged(event: AssetChangedEvent): Promise<void> {
    try {
      // A name or alt change reaches every page that embeds the asset, in every environment, without a publish.
      await this.cache.invalidateAssetReferrers(event.projectId, event.assetId)
    } catch (err) {
      this.report(`asset ${event.assetId} in project ${event.projectId}`, err)
    }
  }
```
`DeliveryModule` already imports `AssetsModule` (Task 5).

- [ ] **Step 4: Regenerate, run** — `npm run openapi && npm test -w apps/api && npm run lint`.

- [ ] **Step 5: Commit**

```bash
git add apps/api openapi.json
git commit -m "feat(api): inline assets on delivery and retire pages when one changes

A page holds a pointer, and what delivery inlines is read from the asset
row at request time, so an alt fix reaches every page without a save.
The pass runs once over the fully inlined root, which is what makes every
depth and refs=0 alike one query and one budget; a patch or a delete
names the pages across every environment and forgets them, two hops
deep, the way a publish does."
```

---

### Task 8: Docs, image smoke, spec confirmations, the dashboard's generated types

**Files:**
- Modify: `README.md`, `Dockerfile` (comment), `scripts/image-smoke.sh`, `docs/superpowers/specs/2026-09-12-quillet-file-storage-design.md` (§14 confirmations), `docs/superpowers/specs/2026-09-09-quillet-cms-design.md` (§13 slice pointer), `apps/dashboard/src/api/schema.d.ts` (regenerated)
- Test: `npm test -w apps/api`, `npm run lint`, `npm run openapi` (no drift), `./scripts/image-smoke.sh`, `./scripts/chart-check.sh`

- [ ] **Step 1: README**

After "Schemas and references", a section **"Files and images"** in the transcript style of the sections above it (the same `handbook` project, `$CLI` and `$E`): (1) upload a PNG with `curl -F file=@hero.jpg -F alt='A workbench under morning light' "$API/projects/handbook/assets" -u "$CLI"` and show the `AssetView`; (2) upload it again and show the 200; (3) `curl -I` the bytes route with its headers; (4) `?w=640&f=webp` and `?w=2560`; (5) place it in a document with `{ "$asset": "<id>" }`, publish, read through delivery and show the inlined object and `_meta.assets`; (6) `PATCH` the alt and re-read to show the moved `ETag`; (7) `DELETE` refused with `in_use` naming `env`, then `…/references`; (8) the two schema keys, `widget: "image"` with `accept` and the 422 sentence for a PDF in an image slot. Then a short list of what is *not* there: private assets, folders, video transcoding.

The **Configuration** table gains one row per `ASSET_*` variable in the §4.5 wording (the S3 rows say "read only under `ASSET_BACKEND=s3`").

**Deployment notes** gains: "**Asset storage.** `disk` writes under `ASSET_DISK_ROOT`, which every replica must share (`ReadWriteMany`, or one replica); `s3` writes to a private bucket the API alone reads — the API is the origin for every byte, and a CDN goes in front of it as `ASSET_PUBLIC_URL`, never in front of the bucket. Boot checks the store and fails with the reason if it cannot be used; a store that goes away later answers 503 from the asset routes and nothing else." "**Memory and `/tmp`.** A transform of a 50-megapixel image holds about 200 MB in `sharp`, two run at once per process, and uploads and transforms spool through `os.tmpdir()` — one file of at most `ASSET_MAX_BYTES` each. The chart's memory limit is `768Mi` and its `/tmp` `emptyDir` is load-bearing." "**Body size at the edge** follows `ASSET_MAX_BYTES` (25m) rather than `JSON_BODY_LIMIT`; raise both or override the annotation." "**Backups.** Mongo holds the metadata and the volume or bucket the bytes: restore both from the same moment, or a row without bytes (a 404 on that asset) — never the reverse." The Docker section's argon2 sentence gains `sharp`: "which is also what proves `sharp`'s `linuxmusl` prebuilt loads — the smoke uploads a PNG and asks for a WebP variant". The migration paragraph gains: "It also lists any environment named `assets`, which the delivery API now reserves."

- [ ] **Step 2: Dockerfile and the image smoke**

`Dockerfile` — the `deps` stage comment: "argon2 and sharp ship prebuilt binaries for linux-musl (`@img/sharp-linuxmusl-x64`); the toolchain below is the fallback if npm decides to compile either."

`scripts/image-smoke.sh` — `-e ASSET_DISK_ROOT=/tmp/quillet-assets` on the `docker run`, and after the delivery read:
```bash
# sharp's musl prebuilt loads: upload a PNG and ask for a variant of it.
ASSET=$(curl -sf -X POST "http://localhost:$PORT/api/v1/projects/$SLUG/assets" -H "cookie: $COOKIE" \
  -F "file=@apps/api/test/fixtures/assets/wide.png")
ASSET_ID=$(printf '%s' "$ASSET" | sed -n 's/.*"id":"\([a-z2-7]\{26\}\)".*/\1/p')
[ -n "$ASSET_ID" ] || { echo "upload failed: $ASSET"; exit 1; }
curl -sfI "http://localhost:$PORT/d/v1/$SLUG/assets/$ASSET_ID?w=320&f=webp" | grep -qi '^content-type: image/webp' || { echo "variant not webp"; exit 1; }
curl -sfI "http://localhost:$PORT/d/v1/$SLUG/assets/$ASSET_ID" | grep -qi '^cache-control: public, max-age=31536000, immutable' || { echo "bytes not immutable"; exit 1; }
```
Run `./scripts/image-smoke.sh` (and, before a registry push, `PLATFORM=linux/amd64 ./scripts/image-smoke.sh`).

- [ ] **Step 3: Spec confirmations**

`docs/superpowers/specs/2026-09-12-quillet-file-storage-design.md` — §14 gains a closing paragraph "Confirmed at implementation, with the rulings made on the way:" listing, one line each: the S3 group ignored under `disk` (§4.5); `replicaCount: 1` as the chart default (§4.6); the SVG check also running on an XML sniff (§5.2); JPEG/WebP/AVIF re-encoded at fixed qualities and HEIC stored byte for byte (§7.3); `Retry-After` on every 429 (§5.2); `Content-Disposition` on a variant carrying the name with the variant's extension (§6.1); `variants.widths` filtered to `<=` the image's width (§5.1). The version line records the versions actually installed. `2026-09-09-quillet-cms-design.md` §13's file-storage slice gains "— done: see `2026-09-12-quillet-file-storage-design.md`".

- [ ] **Step 4: The dashboard's types**

```bash
npm run openapi && git diff --exit-code openapi.json   # no drift
npm run api:types                                        # apps/dashboard/src/api/schema.d.ts
npm test -w apps/api && npm run lint
```
`schema.d.ts` is committed in this task's commit; the dashboard's own suite (`npm test -w apps/dashboard`) still passes with the additive `limits` and the new paths — run it once to prove so.

- [ ] **Step 5: Commit**

```bash
git add README.md Dockerfile scripts/image-smoke.sh docs/superpowers/specs apps/dashboard/src/api/schema.d.ts openapi.json
git commit -m "docs: files and images — README walkthrough, deployment notes, spec confirmations

The README shows the whole loop as a transcript, the deployment notes say
what a replica set of pods needs from the volume, the memory limit and
/tmp, the image smoke proves sharp's musl prebuilt loads by asking for a
WebP variant, and the spec records the rulings the code made."
```

---

## Self-review

**Spec coverage.** §2 concepts → T1 (project scope, immutable bytes), T3 (dedup, name/alt mutable), T5 (keyless serving), T1/T3 (one URL shape via `AssetUrls`). §3.1 `assets` row and indexes → T1; name normalisation → T3; §3.2 `documents.assets[]` + index → T1 (field) and T4 (filled); §3.3 `projects.assetBytes` → T1 (field), T3 (counter); §3.4 reserved environment key + migrate warning → T5. §4.1 interface → T1; §4.2 key layout → T1; §4.3 disk → T1; §4.4 s3 → T2; §4.5 configuration, `.env.example`, `turbo.json`, boot check, 503 after boot → T1 (+ T3 `StorageUnavailableException`); §4.6 chart → T2. §5 routes, roles, env-bound keys → T3; §5.1 `AssetView`, `variants.widths` → T3; §5.2 steps 1–7 → T3 (rate limit, busboy cap, sniff + SVG, probe + 50 MP, dedup, quota, store/record/race); §5.3 list → T3; §5.4 get/patch/delete/references → T3 (routes) + T4 (`in_use` with `env`, references with `env`); §5.5 field-scoped errors → T3; §5.6 `ProjectView.limits` → T3. §6.1 bytes route, headers, 304/206/416, controller order → T5; §6.2 resolution, `refs=0`, 500 budget → T7; §6.3 `_meta.assets` → T7; §6.4 `ASSET_CHANGED`, two hops, `?at=` → T7 (event raised in T3); §6.5 ETags → T5 (bytes) + T7 (content). §7.1 variants, never upscale, encodings → T6; §7.2 lock, concurrency, queue → T6 (+ `sharp.concurrency(2)` in T3's `image-probe.ts`); §7.3 strip pass → T3; §7.4 animated GIF → T3 (record) + T6 (ignored params); §7.5 SVG → T3 (scanner) + T5 (CSP); §7.6 limits → T3/T2. §8.1 extraction, messages → T4; §8.2 `x-quillet` keys → T4; §8.3 target checks on PUT and bulk → T4; §8.4 types, reserved names → T4. §10 → T1 (root check), T3 (sniff, names, bounds, rate limit, authorisation), T5 (`nosniff`, CSP), T6 (queue), T7 (500 budget). §11 API unit/contract/e2e/OpenAPI → every task; image smoke → T8. §12 `sharp` in the image, memory, `/tmp`, DOKS single replica, body size, backups, migration → T2 (chart) + T8 (docs, smoke); indexes via `syncIndexes` → T1 (`migrate.spec`).

**Not in this plan (deliberate):**
- §9 Dashboard (Media page, upload queue, sheet, picker, form field, JSON insert) and §11's dashboard unit and e2e suites, `msw` handlers, `e2e/api.env`'s `ASSET_DISK_ROOT` and the `.e2e-assets` cleanup — the sibling dashboard plan; this plan hands it `AssetView`, `ProjectView.limits`, the multipart contract, the refusal shapes and the regenerated `schema.d.ts`.
- §13 the CLI's `content/_assets/` shape and the `sha256=` listing filter it would need — deferred by the user; nothing here forecloses them.
- HEIC/HEIF in the strip pass — the prebuilt `sharp` cannot decode it; recorded as a ruling, stored byte for byte if allow-listed.
- A CDN in front of the API — configuration (`ASSET_PUBLIC_URL`) only; no pull-zone setup.
- `@testcontainers/minio` — the compose service is the harness.
- Private assets, folders/tags, video transcoding, per-project quota overrides — out of scope by §1.
- A backfill of `documents.assets[]` — none is needed (§12); the migration builds indexes only.

**Placeholder scan.** Every step carries its code or its exact test; the two places a later task fills a shape defined earlier are named (`S3AssetStore` stub in T1 replaced in T2; `variant-query.ts` created in T5, completed in T6). Rulings that amend the spec are written where they are made (T1 S3-under-disk, T2 `replicaCount`, T3 XML sniff and re-encode qualities) and gathered in T8.

**Name and type consistency.** `ASSET_STORE`/`AssetStore`/`originalKey`/`variantKey`/`assetPrefix` (T1) are what T3's service, T5's controller and T6's variants read; `newAssetId`/`isAssetId`/`ASSET_ID_PATTERN` (T1) gate T3's `rowOf`, T4's grammar check, T5's route and the OpenAPI `id` parameter; `formatBytes` (T1) writes the 413, 409 and `maxBytes` sentences (T3, T4); `collectAssetReferences`/`assetIdsOf` (T3 stub, T4 full) fill `documents.assets[]` (T4), the references route (T3) and the delivery pass (T7); `toInlinedAsset`/`variantsOf`/`VARIANT_FORMATS` (T3) shape `AssetView`, `InlinedAsset` (T7) and `decideVariant` (T6); `AssetUrls.urlOf` (T3) is the one spelling of the bytes URL used by views and by the resolver; `ASSET_CHANGED` (T1) is raised by T3's patch/delete and consumed by T7's listener; `ResolveContext.projectSlug` (T7) is set by the delivery controller and is what `urlOf` needs; `COULD_NOT_READ` (delivery inputs) heads the `w`/`f` 422s (T6); `RESERVED_ENVIRONMENT_KEYS` (T5) is read by the environments route and by `warnReservedEnvironments`.

## Definition of done

- `npm test -w apps/api` green with every new suite (the S3 contract run proved once with `TEST_S3_ENDPOINT=http://localhost:9000` against the compose MinIO); `npm run lint`; `openapi.json` current; `schema.d.ts` regenerated; `./scripts/chart-check.sh` and `./scripts/image-smoke.sh` pass locally; README, chart README and both specs amended; branch `feat/file-storage-api` merged locally when the final review is clean. The dashboard plan follows.
