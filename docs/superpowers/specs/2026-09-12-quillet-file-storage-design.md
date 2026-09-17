# Quillet — File storage (slice 3) design

Status: drafted 2026-09-12 from the recommended options, every one of which is taken below as decided; the user asked for recommended options to be taken during development. Extends `2026-09-09-quillet-cms-design.md` (the v1 spec) and `2026-09-11-quillet-components-design.md` (slice 2); where this document is silent, those apply. The epic's brief is one line — "File storage — disk and S3 (DigitalOcean Spaces), image scale/optimise" — and this is that line written out.

Versions verified against the registry on 2026-09-12 (`npm view <pkg> version`) and, as of implementation, **installed**: `sharp` 0.35.4 (Node ≥ 20.9), `@aws-sdk/client-s3` 3.1131.0, `file-type` 22.1.0 (Node ≥ 22, ESM-only — fine, the API is ESM; the workspace root carries a second, older copy at 22.0.2 for an unrelated dependency, and `apps/api` resolves its own 22.1.0), `busboy` 1.6.0 with `@types/busboy` 1.5.4, `msw` 2.15.0 (already in the dashboard), `@testcontainers/minio` 12.1.0 (considered and not used — §11 runs MinIO from `docker-compose.yml` instead). Nothing else was added: `multer` 2.3.0 and `@aws-sdk/lib-storage` were considered and are not needed (§4.1, §5.2).

## 1. What this adds

An **asset** is an immutable binary — an image, a PDF, a video — uploaded once into a **project**, shared by every environment of it, identified by a random id and described by a small metadata record in Mongo (name, type, size, hash, dimensions, alt text). Content points at one with `{ "$asset": "<id>" }`, the way it points at a document with `{ "$ref": "<key>" }`; a schema says which properties hold one (`x-quillet.widget: "image" | "file"`); the delivery API replaces the pointer with `{ id, url, mime, size, width, height, alt, … }` and lists what it resolved in `_meta.assets`. The bytes are served publicly at `GET /d/v1/{project}/assets/{id}` — for a `public` asset; see the private-assets design for the other case — with immutable cache headers, and raster images are served scaled and re-encoded on demand (`?w=640&f=webp`) by `sharp`. Where the bytes live is a deployment choice: a mounted volume (`disk`) or an S3-compatible bucket (`s3`, tested against DigitalOcean Spaces) behind one interface. The dashboard gains a **Media** section per project and an **asset picker** in the form view.

Out of scope here: private assets (every asset is public in v1 — §10); an asset's own version history (bytes are immutable and metadata is not versioned); folders or tags for assets (search by name and filter by type are enough for a first Media page); video transcoding; the CLI (deferred by the user; §13 records the shape); per-project quota overrides in the dashboard (the quota is a deployment setting).

> **Narrowed on 2026-09-15** by `2026-09-15-quillet-asset-folders-design.md`, which gives a project a folder tree — every asset sits in exactly one folder, or at the root. Tags and video transcoding stay deferred; the reasoning above is kept because it is what led here, and it stopped covering folders once a Media page's type filter, visibility filter and name search turned out to be ways of finding a file already known about, never a way of putting one somewhere.

## 2. Concepts

- **Project-scoped, not environment-scoped.** A logo is the same file on `main` and on `staging`, and a promotion between environments (slice 6) must not copy binaries. So an asset belongs to a project; only the *documents* that point at it belong to an environment. Everything else in Quillet is `(project, env, key, locale)`; an asset is `(project, id)`.
- **Immutable bytes, editable words.** Once uploaded, an asset's bytes never change — that is what lets the delivery URL be cached for a year and what lets two uploads of the same file be one asset. `name` and `alt` are the only mutable fields, and they are not versioned: a caption fix is not a publish.
- **Dedup by content.** An upload whose `sha256` already exists in the project *is* that asset. The response is the existing record, not a copy.
- **A pointer, not an embed.** Content holds `{ "$asset": id }` and nothing else about the file. What delivery inlines is read from the asset record at request time, so an `alt` fix reaches every page without a save.
- **Serving is public and keyless.** A page embeds `<img src="https://cms.example.com/d/v1/acme/assets/…">`, and a browser fetching an image sends no delivery key. The id (128 random bits) is the only thing standing between an asset and a reader who does not know it, and that is not privacy — §10 says so plainly.
- **One URL shape, whatever the backend.** The API is the origin for every asset byte, on disk or in a bucket. A CDN may sit in front of the API (`ASSET_PUBLIC_URL`), never in front of the bucket: variants, SVG headers and the id-based URL are all the API's, and a bucket served directly would have none of them.

## 3. Data model

### 3.1 `assets`

```
_id: string (the asset id), projectId, name, mime, size, sha256,
width, height, animated, alt,
storageKey, createdBy, createdAt, updatedAt
```

- `_id` is the **asset id**: 16 random bytes, base32-encoded lower-case without padding — `^[a-z2-7]{26}$`. Random rather than derived from the hash so that a URL says nothing about the file, and 26 characters of that alphabet so it can never spell `list` or `content` (§6.1) or look like an ObjectId. The same string is `id` on the wire.
- `name` — the display name, normalised on upload (§10): NFC, path components stripped (`basename` over both `/` and `\`), control characters removed, whitespace collapsed, at most 200 characters, and `upload` plus the type's extension when nothing is left. Mutable (§5.4); it is the dashboard's label, and it is *not* what the bytes are delivered under.
- `filename` — the filename the upload arrived under, normalised by the same rule and then **never changed**. This is what `Content-Disposition` serves (§6.1). It is a field of its own because the bytes URL is `immutable` for a year under an `ETag` that is the sha256 of the bytes: a rename cannot move that tag, so a mutable filename inside that answer is one no cache and no revalidation could ever correct. `null` on a row written before the field existed, and delivery falls back to `name` for those.
- `mime` — what the bytes *are*, as sniffed (§5.2), never what the client declared.
- `size` in bytes; `sha256` lower-case hex of the bytes.
- `width`, `height` — pixels, for `image/*` only, `null` otherwise. Orientation-corrected: a portrait photo whose EXIF says "rotate 90°" records the dimensions a viewer sees.
- `animated` — `true` for a GIF with more than one frame, `false` otherwise (§7.4).
- `alt` — `string | null`, at most 500 characters. Used by the dashboard as the preview's alternative text and delivered to consumers as the `alt` of the inlined object.
- `storageKey` — where the adapter keeps the original (§4.2). Stored rather than recomputed so the layout can change under future assets without moving old ones.
- `createdBy` — `user:<userId>` or `key:<keyId>`, as `Document.createdBy`.

Indexes: `(projectId, sha256)` unique — the dedup rule and the race that settles two simultaneous uploads of one file (§5.2); `(projectId, createdAt, _id)` — the listing's keyset; `(projectId, mime, createdAt, _id)` — the filtered listing.

Deletion is a hard delete: the row and every byte under `storageKey`. There is no `deletedAt` because there is nothing to restore an asset *to* — no versions, no publish state — and a soft-deleted row would hold its `sha256` against the next upload of the same file.

### 3.2 `documents.assets[]`

`documents` gains `assets: string[]` — the distinct, sorted asset ids the **current** version points at with `{ "$asset": "<id>" }`, extracted on every save exactly as `refs[]` is (v1 §4.5, slice 2 §2.2), never settable, not in the sync file format, and excluded for a schema document. Index `(projectId, assets)` — **without** `envId`, because the question it answers is project-wide: may this asset be deleted, and where is it used, across every environment at once.

The same known bound as `refs[]` applies: it follows the current version, so a draft that drops an image leaves the still-published page unreachable from the asset until its cache TTL (v1 §6).

### 3.3 `projects.assetBytes`

`projects` gains `assetBytes: number` (default 0) — the sum of `size` over the project's assets, maintained atomically by upload and delete. A counter rather than an aggregate on every list, and the thing the quota (§5.2) is checked against in one `findOneAndUpdate`.

### 3.4 Reserved environment key

`assets` joins the reserved environment keys: `POST /projects/:project/environments` refuses it with 422 `key`: `"assets" is reserved.` The delivery controller is mounted at `d/v1/:project/:env/…` and the asset route at `d/v1/:project/assets/:id`; an environment called `assets` would put `GET /d/v1/acme/assets/list` in two controllers at once. The reservation lives beside `SLUG_PATTERN` in `environments.controller.ts`, where the key is already parsed. No deployment holds an environment of that name yet; should one exist, the migrate script logs it as a warning naming the project **and the one route it loses** — `/d/v1/{project}/assets/list`, and only that one, because `@Get(':id')` on the bytes route matches a single segment and `/d/v1/{project}/assets/content/{key}` at any depth still reaches the environment. Its content is *not* unreachable. The API has no rename either, so the warning reports rather than instructs: an operator who wants the key back can only delete the environment, losing its documents, and recreate it under another name.

## 4. Storage adapters and configuration

### 4.1 One interface

```ts
interface AssetStore {
  /** Writes a whole file from a local path. Overwriting an existing key is allowed and idempotent. */
  put(key: string, file: { path: string; size: number; mime: string }): Promise<void>
  /** A readable stream of a key, or `null` when there is nothing at it. `range` is inclusive bytes. */
  get(key: string, range?: { start: number; end: number }): Promise<StoredObject | null>
  /** Size and existence without the bytes. */
  head(key: string): Promise<{ size: number } | null>
  /** Removes every key under a prefix. Missing keys are not an error. */
  deletePrefix(prefix: string): Promise<void>
  /** Called once at boot; throws a `ConfigError` when the store cannot be used. */
  check(): Promise<void>
}
type StoredObject = { stream: Readable; size: number; range: { start: number; end: number } | null }
```

`put` takes a *path* rather than a stream on purpose: an upload is spooled to a temporary file while it is hashed and sniffed (§5.2), so by the time it is stored its size is known — which is what lets the S3 adapter use a single `PutObject` with `ContentLength` rather than the multipart machinery of `@aws-sdk/lib-storage`. A variant (§7) is written the same way from `sharp`'s output file.

The adapter is chosen once at boot by `ASSET_BACKEND` and injected as `ASSET_STORE`; nothing outside `assets/store/` knows which one is running.

### 4.2 Key layout

```
{projectId}/{assetId}/original
{projectId}/{assetId}/w{width}.{format}      a cached variant, e.g. w640.webp
```

One prefix per asset, so a delete is one `deletePrefix`; the project first, so a project's assets are one prefix of the bucket. `ASSET_S3_PREFIX` is prepended on S3 for a bucket shared with something else.

### 4.3 `disk`

Root `ASSET_DISK_ROOT`. Every key is resolved with `path.resolve(root, key)` and then checked to start with `root + path.sep`; a key that escapes is an `Error` thrown before any filesystem call — a defence in depth, since keys are built from a project ObjectId, an asset id matching `^[a-z2-7]{26}$`, and an allow-listed variant name, none of which a caller supplies. Writes go to `<key>.tmp-<random>` in the target directory and `rename` into place, so a reader never sees a half-written file. `check()` creates the root (`mkdir -p`), writes and removes a probe file, and fails boot otherwise.

Several replicas need one filesystem: the chart requires a `ReadWriteMany` volume or `replicaCount: 1` (§12).

### 4.4 `s3`

`@aws-sdk/client-s3` with `endpoint`, `region`, `forcePathStyle` and static credentials from configuration. `put` is `PutObject` with `ContentType` and `ContentLength`; `get` is `GetObject` with a `Range` header when asked; `deletePrefix` is `ListObjectsV2` + `DeleteObjects` in pages of 1000. `check()` is `HeadBucket`. Objects are written with no ACL: the bucket stays private and the API is the only reader. Tested against DigitalOcean Spaces (`https://<region>.digitaloceanspaces.com`, virtual-hosted style) and, in the suite, against MinIO (`forcePathStyle: true`).

### 4.5 Configuration

Every variable is validated in `config.schema.ts` like the rest; the S3 group is required together when `ASSET_BACKEND=s3` and **ignored** when it is `disk` (a `superRefine`, one issue per missing variable, so a misconfiguration is fixed in one pass). Ignored rather than refused, which is the ruling made at implementation: an S3 group left filled in beside `ASSET_BACKEND=disk` is how an operator switches a deployment over and back with one word, and how `.env.example` can ship a working MinIO configuration next to a `disk` default. Refusing it would have made the safe, reversible edit the one the process crashes on. All of them are added to `.env.example`, to `turbo.json`'s `globalPassThroughEnv`, and to the README's Configuration table; `env-example.spec.ts` keeps the first two in step.

| Variable | Default | What it does |
|---|---|---|
| `ASSET_BACKEND` | `disk` | `disk` or `s3`. |
| `ASSET_DISK_ROOT` | `data/assets` | The `disk` root. Relative paths resolve against `apps/api` (as `DASHBOARD_DIST`); the Docker image sets none, so a container without a volume fails at boot rather than writing into a read-only layer. Gitignored. |
| `ASSET_S3_ENDPOINT` | — | e.g. `https://fra1.digitaloceanspaces.com`, `http://localhost:9000` for MinIO. |
| `ASSET_S3_REGION` | `us-east-1` | Spaces ignores it; the SDK requires one. |
| `ASSET_S3_BUCKET` | — | The bucket. |
| `ASSET_S3_ACCESS_KEY_ID` | — | Secret. |
| `ASSET_S3_SECRET_ACCESS_KEY` | — | Secret. |
| `ASSET_S3_FORCE_PATH_STYLE` | `false` | `true` for MinIO and most self-hosted stores. |
| `ASSET_S3_PREFIX` | `` | Key prefix inside the bucket, no leading slash. |
| `ASSET_PUBLIC_URL` | `` | A CDN in front of the API's `/d/v1/*/assets/*`, e.g. `https://cdn.example.com`. When set, every `url` this API hands out is built on it instead of `BASE_URL`. Must not end in a slash. |
| `ASSET_MAX_BYTES` | `25mb` | The largest single upload, in `bytes` spellings. Over it is a 413. |
| `ASSET_PROJECT_QUOTA_BYTES` | `5gb` | How much one project may hold; `0` is unlimited. |
| `ASSET_MIME_ALLOWLIST` | see §5.2 | Comma-separated types an upload may sniff as. |
| `ASSET_IMAGE_WIDTHS` | `320,640,960,1280,1920,2560` | The `w=` values a variant may be asked at, ascending. |
| `ASSET_UPLOAD_RATE_LIMIT` | `60` | Uploads per actor per window. |
| `ASSET_UPLOAD_RATE_LIMIT_WINDOW_MS` | `60000` | Length of that window. |

Boot runs `check()` after Mongo and Redis connect and before `listen`; a failure is a `ConfigError` with the adapter's reason and the process exits, which is the v1 §12.3 rule that misconfiguration fails loudly and immediately. `/readyz` is unchanged (Mongo and Redis): a bucket that goes away after boot answers requests with 503 `unavailable` from the assets routes and nothing else, rather than taking the whole pod out of rotation for a surface most requests never touch.

### 4.6 Chart values

```yaml
assets:
  # disk or s3.
  backend: disk
  disk:
    # Mounted at /data/assets; ASSET_DISK_ROOT is set to match.
    mountPath: /data/assets
    # An existing PersistentVolumeClaim. When empty the chart creates one.
    existingClaim: ''
    size: 20Gi
    storageClass: ''
    # ReadWriteMany is required when replicaCount > 1 or autoscaling is on;
    # the chart refuses to render otherwise. DOKS block storage is
    # ReadWriteOnce, which is why s3 is the production backend there.
    accessMode: ReadWriteOnce
  s3:
    endpoint: ''
    region: us-east-1
    bucket: ''
    forcePathStyle: false
    prefix: ''
config:
  # Optional CDN origin in front of /d/v1/*/assets/*.
  assetPublicUrl: ''
  assetMaxBytes: 25mb
  assetProjectQuotaBytes: 5gb
  assetImageWidths: '320,640,960,1280,1920,2560'
  assetUploadRateLimit: 60
  assetUploadRateLimitWindowMs: 60000
secret:
  # Required when assets.backend is s3 and existingSecret is empty.
  s3AccessKeyId: ''
  s3SecretAccessKey: ''
```

`quillet.configData` gains the non-secret `ASSET_*` variables; `quillet.env` mounts `ASSET_S3_ACCESS_KEY_ID` and `ASSET_S3_SECRET_ACCESS_KEY` from the Secret when the backend is `s3` (an `existingSecret` must then hold both keys — `values.schema.json` cannot check a Secret's contents, so `NOTES.txt` says so); a new `pvc.yaml` renders when `assets.backend` is `disk` and `existingClaim` is empty; `deployment.yaml` mounts the claim at `assets.disk.mountPath` and leaves `readOnlyRootFilesystem` on. The ingress `proxy-body-size` annotation is now derived from `config.assetMaxBytes` rather than `config.jsonBodyLimit`, and `values.yaml` says the former must not be set below the latter (Helm has no bytes parser to compare them; `ingress.annotations` overrides). `quillet.assertAssets` fails the render when `assets.backend` is `disk`, `assets.disk.accessMode` is not `ReadWriteMany`, and `replicaCount > 1` or `autoscaling.enabled`. `values.schema.json` checks `assets.backend` against `["disk", "s3"]` and requires `assets.s3.endpoint` and `assets.s3.bucket` when it is `s3`. The migrate hook mounts nothing: it never touches storage.

## 5. Management API

All under `/api/v1/projects/:project/assets`. Project-level, not environment-addressed, so an environment-bound CLI key reaches every route here (v1 §4.7): an asset is inert until a document names it, and writing that document in another environment is already refused. Session or CLI key; roles and scopes per route below. Every response carries `x-request-id`, as every response already does.

```
POST   /projects/:project/assets                     multipart upload           editor · content:write
GET    /projects/:project/assets?q=&mime=&limit=&cursor=   paged listing        viewer · content:read
GET    /projects/:project/assets/:id                 one asset                  viewer · content:read
PATCH  /projects/:project/assets/:id                 { name?, alt? }            editor · content:write
DELETE /projects/:project/assets/:id                 204, or 409 in_use         editor · content:write
GET    /projects/:project/assets/:id/references      { usedBy }                 viewer · content:read
```

A `/references` *suffix* is fine here where it was not for documents: `:id` is one segment matching `^[a-z2-7]{26}$`, not a wildcard key, so nothing is ambiguous.

### 5.1 `AssetView`

```json
{
  "id": "b7k2m9x4q1w8e5r3t6y2u1i8o4",
  "name": "hero.jpg",
  "mime": "image/jpeg",
  "size": 482113,
  "sha256": "9f2c…",
  "width": 2400, "height": 1350, "animated": false,
  "alt": "A workbench under morning light",
  "url": "https://cms.example.com/d/v1/acme/assets/b7k2m9x4q1w8e5r3t6y2u1i8o4",
  "variants": { "widths": [320, 640, 960, 1280, 1920], "formats": ["webp", "avif", "jpeg", "png"] },
  "createdBy": "user:66f1…",
  "createdAt": "2026-09-12T09:14:05.000Z",
  "updatedAt": "2026-09-12T09:14:05.000Z"
}
```

`url` is `${ASSET_PUBLIC_URL || BASE_URL}/d/v1/{project}/assets/{id}`. `variants` is present for a raster image that variants can be made of (§7.1) — its `widths` are the configured widths **not above the image's own width**, so a consumer can build a `srcset` without knowing the configuration and without asking for an upscale that would be refused — and `null` for everything else (SVG, animated GIF, non-images).

### 5.2 Upload

`POST …/assets`, `Content-Type: multipart/form-data`, exactly one file part named `file`; an optional text part `alt`. The JSON body middleware ignores multipart, so `JSON_BODY_LIMIT` does not apply here; the part is read with `busboy` directly rather than through `FileInterceptor`, because the whole point is to act *while* the bytes arrive rather than after multer has buffered them.

Order of operations, and what each refuses:

1. **Rate limit** — per actor (`user:<id>` or `key:<keyId>`), `ASSET_UPLOAD_RATE_LIMIT` per window, counted in Redis like the auth limiter; over it is 429 `rate_limited` with `Retry-After`. Before the body is read, so a refused upload costs nothing.
2. **Stream and cap** — the part is streamed to `os.tmpdir()` (the chart's `/tmp` `emptyDir`) while a `sha256` is computed. `busboy`'s `limits.fileSize = ASSET_MAX_BYTES`: the moment the limit trips the response is 413 `{ "error": "payload_too_large", "message": "Files may be at most 25 MB." }` and the temp file is removed. No file part: 422 `file`: `Choose a file.` A second file part: 422 `_form`: `Upload one file per request.` A body that claims to be multipart and is not one the parser can read — a control character in a part's filename is enough — is 422 `_form`: `This upload could not be read; send it again.`, because that is the caller's mistake and not ours.
3. **Sniff** — `file-type` over the first 4100 bytes decides `mime`. The part's declared `Content-Type` and the filename's extension are ignored — a `.png` that is an executable is an executable. No signature: 422 `file`: `This file type is not recognised.` A type outside `ASSET_MIME_ALLOWLIST`: 422 `file`: `Files of type "application/x-msdownload" are not allowed.` The default allow-list is `image/jpeg, image/png, image/gif, image/webp, image/avif, image/svg+xml, application/pdf, video/mp4, video/webm, audio/mpeg, font/woff2`. Plain-text types are deliberately absent: they have no signature to sniff, and a text file is a document, not an asset. SVG has no magic number either, so it is recognised separately — when `file-type` found nothing, and also when it answered an XML type, because a file that opens with an XML declaration is reported as `application/xml` and an SVG behind a prolog is still an SVG: the decoded bytes, after any XML declaration, comments and a `DOCTYPE`, must open with an `<svg` element — then the type is `image/svg+xml`, the scanner in §7.5 runs, and a hit is 422 `file` with its sentence. A file that is neither sniffable nor an SVG is the "not recognised" refusal above.
4. **Probe** — for `image/*` other than SVG, `sharp(tmp).metadata()` records `width`, `height` (orientation applied) and `animated` (`pages > 1`). An image over **50 megapixels** is refused: 422 `file`: `Images may be at most 50 megapixels.` — a bound on what a variant will ever have to decode, and `sharp`'s `limitInputPixels` is set to the same number so the variant route can never be handed more than the upload accepted. A raster image that `sharp` cannot open despite its signature is 422 `file`: `This image could not be read.`
5. **Dedup** — `findOne({ projectId, sha256 })`: a hit answers **200** with the existing `AssetView`, the temp file is discarded, and nothing about the existing asset changes (its `name` and `alt` stay; the caller's `alt` is ignored). *Amended 2026-09-18 (`docs/reviews/2026-09-17-cms-next-iteration.md` §1):* one exception — when the upload **sent** a `visibility` part and it differs from the existing asset's, the answer is **409** `{ error: "visibility_mismatch", message: "This file already exists as Public. You requested Private.", requestedVisibility, asset }` and nothing is stored. An upload that sent no part expressed no preference and keeps the 200 above.
6. **Quota** — `findOneAndUpdate({ _id: project, assetBytes: { $lte: quota − size } }, { $inc: { assetBytes: size } })`; no match is 409 `{ "error": "quota_exceeded", "message": "This project has used 4.9 GB of its 5 GB; delete something first.", "usedBytes": …, "quotaBytes": … }`. Skipped when the quota is `0`.
7. **Store and record** — `put(storageKey, tmp)`, then `insertOne`. A duplicate-key on `(projectId, sha256)` here is the other uploader winning a race: the reservation is reversed (`$inc: −size`), the bytes just written are removed, and the answer is the winner's record with 200 — the same shape as step 5, *including its 2026-09-18 amendment*: the mismatch is answered on this path too, after the reversal, so a lost race is refused exactly as a plain hit is. Any other failure reverses the reservation and removes what was written before it is reported.

Success is **201** with the `AssetView`. `name` is the part's filename, normalised (§3.1). `sharp` is never handed the bytes before `file-type` has said they are an image, so the decoder only ever sees the types it was asked to support.

### 5.3 List

`GET …/assets?q=&mime=&limit=&cursor=` → `{ items: AssetView[], nextCursor: string | null, usage: { bytes, quotaBytes } }`.

- Keyset on `(createdAt desc, _id desc)`; `limit` 1–100, default 50; a cursor this API did not issue is 422 `cursor` with the sentence the documents listing uses.
- `q` — case-insensitive substring of `name`, the pattern regex-escaped, at most 100 characters. Bounded by the project index and acceptable at a media library's size; the search slice will index names properly.
- `mime` — a full type (`image/png`) or a family (`image/*`), repeatable (`mime=image/png&mime=image/svg+xml`, OR-ed, at most 20) so the picker can hand a schema's `accept` list over as it is; anything else is 422 `mime`: `Use a type like image/png, or a family like image/*.`
- `usage.quotaBytes` is `null` when the quota is unlimited. On every page rather than on a route of its own, because the Media page shows both together and one request is one loading state.

### 5.4 Get, patch, delete, references

- `GET …/assets/:id` → `AssetView`; an id that does not parse or is not in this project is 404 `{ "error": "not_found", "message": "No such asset." }`.
- `PATCH …/assets/:id` with `{ name?: string, alt?: string | null }` → `AssetView`. `name` is normalised as on upload and then refused when nothing of it is left: 422 `name`: `Enter a name.` — the test is on the *normalised* value, so `a/` is refused rather than quietly stored as the `upload<ext>` fallback, which exists for a filename the client never sent and not for a form somebody filled in; over 200 characters: `Use at most 200 characters.` `alt` over 500: 422 `alt`: `Use at most 500 characters.`; `null` clears it. An unknown field is 422 on that field. A change raises `ASSET_CHANGED { projectId, assetId }` after the write (§6.4).
- `DELETE …/assets/:id` → 204. While any live document in any environment of the project has the id in `assets[]`: 409 `{ "error": "in_use", "message": "This file is used by documents; remove it from them first.", "usedBy": [{ "env": "main", "key": "landing/spring", "locale": "en" }] }`, first 50 sorted by `env` then `key`. The `env` field is the one difference from a document's `in_use` body, and it is there because the referrers of an asset live in more than one environment. On success: `deletePrefix`, then the row removed and `assetBytes` decremented **in one transaction**, then `ASSET_CHANGED` raised. The bytes go first: a row without bytes is a 404 the next request will notice and a delete that can simply be retried, while bytes without a row are an orphan nothing would ever find. The two Mongo writes are one transaction because they are one fact — the row going and the project's usage coming down — and a failure between them left a project permanently billed for an asset it no longer has, with no route that could notice or repair it. The guard reads `assets[]`, so it is a guard and not an invariant, with the same bounded race slice 2 §4.3 records for `refs[]`: a document that starts naming the asset between the guard's read and the commit conflicts with nothing, two stores having no two-phase commit between them. What makes that survivable is the layer downstream — delivery answers such a pointer `null` with `missing: true` and the bytes route answers 404 — so the outcome is lost data and never a wrong answer.
- `GET …/assets/:id/references` → `{ usedBy: [{ env, key, locale, path }] }`, once per place, capped at 200, sorted by `env`, `key`, `locale`, `path`. What the Media page's "Used by" reads.

### 5.5 Field-scoped errors

Every 422 is `{ error: "validation_failed", message, fields }` (v1 §9.3). The `file` field is how the dashboard places an upload's refusal under the file it is about; 413 and 409 `quota_exceeded` carry no `fields` and the dashboard places them the same way, because on the upload form there is only one thing they can be about.

### 5.6 One additive field elsewhere

`ProjectView` gains `limits: { assetMaxBytes: number }` — the configured cap, so the dashboard can refuse an oversized file before sending it (§9.2) without hard-coding a number the operator may have changed. Additive, and the only change to an existing view.

## 6. Delivery

### 6.1 Serving bytes

```
GET  /d/v1/{project}/assets/{id}                  the original
GET  /d/v1/{project}/assets/{id}?w=640&f=webp     a variant (§7)
HEAD the same
```

Both 503s this route can answer — the store being unreachable and the transform queue being full — carry `Retry-After: 2`, because a caller told to come back shortly and given no number invents one. Its own controller, `AssetDeliveryController`, mounted at `d/v1/:project/assets` and registered **before** `DeliveryController` in the module, with no key guard and no delivery rate limit: an image tag sends no `Authorization`, and a public, immutable URL is what a CDN in front is for. `{project}` is the slug; an unknown project or asset is 404 `not_found` with `Cache-Control: no-store`. Under `/d/v1`, so the wildcard CORS policy already applies — a `<canvas>` or a `fetch` from any origin may read it, and that policy exposes `Accept-Ranges`, `Content-Range` and `Content-Disposition` alongside `ETag`: none of them is CORS-safelisted, while `Range` is (for a single range), so a cross-origin `fetch` could send a range and then not be allowed to read the header describing what came back.

Headers on a 200:

```
Content-Type: image/jpeg                          the sniffed type; image/svg+xml; charset=utf-8 for SVG
Content-Length: 482113
Content-Disposition: inline; filename="hero.jpg"; filename*=UTF-8''hero.jpg   the UPLOAD's filename, never the editable name
ETag: "9f2c…"                                     strong; the sha256 of the bytes served (§6.5)
Cache-Control: public, max-age=31536000, immutable
Accept-Ranges: bytes
X-Content-Type-Options: nosniff
Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox     SVG only
```

`inline` for `image/*`, `application/pdf`, `video/*` and `audio/*`; `attachment` for everything else, so a font or an unknown future type is downloaded rather than rendered. The filename in it is `filename` (§3.1) — the name the upload arrived under — and **not** `name`, which is editable: this answer is `immutable` for a year and its `ETag` is the sha256 of the bytes, so a rename can move neither, and a cache that already holds the URL would go on handing out the old filename for twelve months while a client that revalidated was told 304. A variant downloads under the same filename with the format's extension (`hero.webp`). `name` stays the dashboard's label; a renamed asset downloads under its original filename, which is what every object store does anyway. Both spellings go out together: an ASCII `filename="…"` with the quote and the backslash stripped rather than escaped, and an RFC 8187 `filename*=UTF-8''…` percent-encoded down to `attr-char` — `'`, `(`, `)` and `*` included, because `encodeURIComponent` leaves those four alone and a literal `'` ends the ext-value for a strict parser. No `Vary`: nothing about the answer depends on a header, and that is deliberate — the `Vary: Authorization` of content responses exists because a key selects an environment, and here nothing selects anything. `If-None-Match` answers 304 with the same `ETag` and `Cache-Control`. A single `Range` is honoured on the original with 206 and `Content-Range` (video seeks on it); an unsatisfiable one is 416, and like every other failure on this route it carries none of the headers above — no `ETag`, no `Content-Type`, no `Content-Disposition`, and `Cache-Control: no-store` in place of the year, because a 416 is storable once an explicit `public, max-age` says so and there is no `Vary` to keep a shared cache from answering it to everyone; variants are small and ignore `Range`.

`Content-Length` and `Content-Range` are measured from the *object's* own size rather than the row's `size`, and a range is clamped against it: in §12's restore-from-two-moments case a row whose bytes are present but a different length would otherwise promise bytes it does not have. `HEAD` answers everything `GET` does — the 404 for a row whose bytes are gone included — by asking the store for a header (`head`), which opens no body. The variant path asks the same question first, so a `HEAD` of a variant some replica has already made also opens nothing; a variant that does not exist yet is the one case that still transforms, because its `Content-Length` cannot be known without encoding it, and the transform warms it for the `GET` behind.

The `id` is parsed before anything is looked up: a segment that does not match `^[a-z2-7]{26}$` is a 404, never a query. The reserved environment key (§3.4) is the other half of what keeps this route and `d/v1/:project/:env` apart.

### 6.2 Resolution in content

After locale fallback and reference inlining, every `{ "$asset": "<id>" }` object — exactly one key, a string value, the same "nothing else" rule as `$ref` — in the resolved body, at every inline depth, is replaced by an **`InlinedAsset`**:

```json
{ "id": "b7k2…", "url": "https://…/d/v1/acme/assets/b7k2…", "name": "hero.jpg",
  "mime": "image/jpeg", "size": 482113, "width": 2400, "height": 1350,
  "alt": "A workbench under morning light",
  "variants": { "widths": [320, 640, 960, 1280, 1920], "formats": ["webp", "avif", "jpeg", "png"] } }
```

`AssetView` minus `sha256`, `createdBy`, `createdAt`, `updatedAt`, `animated` — what a page needs to draw an `<img>` and nothing that describes the upload. An id with no asset in the project becomes `null`. Assets are resolved **whatever `refs=` says**, `refs=0` included: an asset is a leaf, there is no depth to bound, and a reader who asked for references left alone still cannot draw an image from an id. The ids of the whole answer are collected first and read in one `find({ _id: { $in } })`; at most **500** distinct assets are resolved per answer, and past that the pointers are left as written and `_meta.assetsTruncated: true` is set on the root — the same shape as `refsTruncated`, for the same reason.

### 6.3 `_meta.assets`

`[{ path, id } | { path, id, missing: true }]`, one entry per place, in the order a walk of the body meets them, paths dotted and re-based onto the root as `_meta.refs` are (`hero.image`). Empty when the body holds none. `_meta.refs` is unchanged.

The dotted path is what a *reader* is given, and it is ambiguous by construction: a body key may itself hold a dot. So the resolved value is written back into the body by the **segments the walk descended**, never by splitting the dotted form — `{"a":{"b":…},"a.b":{"$asset":…}}` otherwise had the asset written over `a.b`'s neighbour, the real pointer left exactly as the author wrote it, and `_meta.assets` reporting it resolved, with `contentHash` taken over the corrupted body so the wrong answer was cacheable. `ContentReference` and `AssetReference` both carry `segments` beside `path` for that reason, and the `$ref` inliner addresses the body the same way.

`list` is unchanged: items carry no bodies and no assets.

### 6.4 Caching and invalidation

The resolved answer is cached in Redis under the existing content key, inlined assets included. Two events touch it:

- `ASSET_CHANGED { projectId, assetId }` — raised after a `PATCH` (alt or name) and after a delete. The listener finds every live document in the project whose `assets[]` holds the id — `distinct` over `(projectId, assets)`, every environment — and purges their content entries by *name*, one per locale per depth, in chunked `UNLINK`s exactly as `invalidateReferrers` does; then the documents that inline *those*, through the same `referrerClosure` a publish climbs and for the same `REFERRER_HOPS` — a page holding a component holding a component holding the image. Two hops **from every holder**, then the TTL, as v1 §6: an asset change and a publish climb the same ladder because they call the same function, rather than two readers of one rule agreeing only in a docblock. No generation bump: listings carry no assets.
- Publishing is unchanged: a page that gains an image is republished, and the existing `PUBLISH_CHANGED` path retires it.

Time-travel reads (`?at=`) bypass the cache and inline the asset's **current** metadata: alt text is not versioned, and an asset deleted since is `null` with `missing: true`, exactly as a document deleted since is. The answer is honest about that in the only way it can be — an image a reader cannot fetch is reported missing, not served as a URL that 404s.

### 6.5 ETags

- **Content**: `_meta.contentHash` is computed over the resolved body, inlined assets included, so an `alt` fix moves the page's weak `ETag` on the next read — the same rule that makes a republished component move it.
- **Bytes**: a strong `ETag` — `"<sha256>"` for the original, `"<sha256>-w640-webp"` for a variant. Strong because the bytes are byte-for-byte identical on every replica and every backend, and a CDN may combine ranges on a strong tag. Immutable, so the tag is a courtesy: a client that holds the URL holds the bytes for a year.
- **Failures carry no validator at all.** `retract()` strips the asset's tag from an answer that turned into a failure envelope, and Express's own weak `ETag` is turned off application-wide (`app.setup.ts`) so it cannot put one back: a refused `?w=` answered `422` with `Cache-Control: no-store` *and* `ETag: W/"83-…"` beside it. Harmless — a `no-store` answer is not stored — and still wrong, because a validator is a promise that an answer can be revalidated and a failure envelope cannot be. Every ETag this API serves is one it chose.

## 7. Images

### 7.1 Variants on demand

`?w=<width>&f=<format>` on a raster image — `image/jpeg`, `image/png`, `image/webp`, `image/avif`, and a *non-animated* `image/gif` — produces a scaled, re-encoded copy:

- `w` must be one of `ASSET_IMAGE_WIDTHS`; anything else is 422 `w`: `Use one of: 320, 640, 960, 1280, 1920, 2560.` A `w` at or above the image's own width is served at the image's width — never upscaled (`withoutEnlargement`) — and cached under the *effective* width, so `?w=2560` on a 2400-pixel image and `?w=2400` are one variant, and `variants.widths` in §5.1 already leaves 2560 out.
- `f` is one of `webp`, `avif`, `jpeg`, `png`; anything else is 422 `f`: `Use one of: webp, avif, jpeg, png.` Formats are fixed rather than configurable: they are what browsers decode, and a deployment has no reason to differ. Absent, the original's format is kept (a GIF becomes PNG — GIF is not an output format).
- `w` alone or `f` alone is fine; both absent is the original.
- A field the query cannot express as a single value — a repeated `?w=320&w=640`, which Express parses to an array — is that field, given twice, and is refused 422 on it like any other value off the allow-list. It is never treated as unset: answering the original would put the full-size bytes out under the *original's* strong `ETag` with a year of `immutable` caching, which no purge can take back. An unknown parameter *name* (`?w[]=`, `?W=`) is left alone — that is a query this route does not read.
- Height follows the aspect ratio; there is no crop. Encoding: `webp` quality 80, `avif` quality 50 effort 4, `jpeg` quality 82 with `mozjpeg`, `png` default compression. `.rotate()` runs first so EXIF orientation is applied and then stripped with everything else — `sharp` keeps no metadata unless asked, so a variant carries no EXIF, no GPS, no colour profile beyond what the encoder needs (`sRGB`).
- Output goes to a temporary file, then `put(key)`; the response streams from the file it just wrote, and every later request finds the variant in the store — one `get`, which already answers `null` for a key that is not there — before considering `sharp` at all. Redis being unreachable is answered 503 `unavailable`, like any other dependency being down.

Content negotiation on `Accept` is deliberately not done: an explicit `f=` gives a URL one body, which is what a CDN cache and a `srcset` both want.

### 7.2 Concurrency

One transform at a time per variant across every replica, and that is a correctness rule rather than an optimisation: `SET q:av:{id}:{w}.{f} NX EX 30` in Redis with a random token, released by a compare-and-delete so a transform that outran the TTL cannot hand its successor's lock away; the loser polls `head` every 250 ms for the winner's file and **re-attempts the lock on every turn**, so a winner that died, failed or let its lock expire is replaced by exactly one waiter and never by all of them at once. It keeps trying for up to 20 s — above the ~7.5 s a 50-megapixel AVIF encode takes, and below the lock's own TTL — and a waiter that runs out of that budget is refused 503 `unavailable` with `Retry-After: 2`. **The shutdown drain governs that budget, not the other way round**: a waiter may not hold a connection open longer than `SHUTDOWN_GRACE_MS` will wait for it, because a pod that closes mid-wait hands the reader a dropped connection rather than the deliberate 503, so the wait is clamped to the grace period less a two-second margin for the refusal to go out — 8 s at the 10 s default, and the full 20 s only where an operator has raised `SHUTDOWN_GRACE_MS` to 22 s or more. **What a waiter costs**, per turn: one store `head` and one Redis `SET NX`, because re-attempting the lock is what keeps a dead winner from being replaced by every reader at once. Over a whole 20 s budget that is ~80 of each — measured at 83 `head`, 84 `SET` — so thirty-nine waiters on one cold URL are ~3.1k store `HEAD`s *and ~3.1k Redis commands* inside those 20 s. The Redis half is the one worth watching: the object store is per-deployment, while Redis is the single dependency every route here shares. The lock's own 30 s TTL outlives the pod that took it, so after a replica is replaced mid-transform its successors wait out their budget against a lock nobody holds and take 503s until the TTL expires. It never transforms beside the winner: on a public, keyless, CPU-heavy route a loser that gives up and decodes anyway turns one transform into as many as there are readers, which is the amplification the lock exists to prevent. **The bytes route itself carries no guard**, and that is the trade rather than an oversight: eight concurrent keyless requests for one cold 2560-wide AVIF were measured at 29 Redis `SET`s, 44 store `HEAD`s and 1.03 s, all 200, with twelve concurrent callers producing exactly **one** `store.put` — the control holding. The residual is bounded because the variant set is `(widths + 1) × 4` per asset and warms itself on first use, so an attacker cannot keep one cold; what it costs is disclosed in the deployment notes rather than guarded.

Per process, at most `ASSET_TRANSFORM_CONCURRENCY` transforms are in flight at once — **4** by default — and past that the request is 503 `unavailable` with `Retry-After: 2` rather than a pod that has run out of memory. That number is the memory bound, and `sharp.concurrency(2)` is not: it caps libvips' worker threads *inside* one pipeline, not the number of pipelines, so six concurrent 23.5-megapixel transforms measured 396 MB peak RSS against 172 MB for the same six in sequence. At §7.6's ~200 MB for a 50-megapixel decode, four is what the container's memory limit holds; it is configurable because it has to move with that limit rather than be frozen into the image.

The allow-listed widths and formats bound the total: at most `(widths + 1) × 4` variants per asset can ever exist — the configured widths plus the image's own width, in each of the four output formats.

### 7.3 What the original is

A raster original (`jpeg`, `png`, `webp`, `tiff`, `avif`) is stored **after** one
`sharp` pass at upload: EXIF orientation applied, every metadata block stripped (EXIF, GPS,
XMP, IPTC), the colour profile reduced to what the encoder needs. "Pixels untouched" holds
for PNG, which is lossless; JPEG (quality 92, `mozjpeg`), WebP (90) and AVIF (60) are
re-encoded, because applying an orientation *is* a decode and there is no way to write the
pixels back without one. `heic` is **not** in the stripped set — the prebuilt `sharp` cannot decode it — and it is
**not** on the default allow-list either. An operator who adds `image/heic` to
`ASSET_MIME_ALLOWLIST` does *not* get it stored byte for byte: everything sniffing as
`image/*` other than SVG is probed for its dimensions, the probe cannot read a HEIC, and the
upload is **refused** 422 under the `file` field with "This image could not be read." Storing
it unprobed would mean an image row with no width, no height and no variants, which is the
one shape §5.1 promises never to hand a consumer. The
`sha256`, the size and the dimensions in §3.1 describe *those* bytes, so dedup is on the
stored bytes and a photo uploaded twice is one row. The reason is privacy: assets are served
publicly (§6.1), and a phone photo's EXIF carries where and when it was taken. Animated
GIFs, SVGs and every non-image file are stored byte-for-byte — there is nothing to strip
that a viewer does not already see.

**The one honest exception to "orientation is applied":** an animated image — a multi-page
WebP or AVIF — that declares an axis-swapping EXIF orientation (5–8) keeps its **original
bytes**, metadata block and all. `sharp` refuses `.rotate()` on a multi-page pipeline outright,
and the whole pass is one rotate-and-re-encode, so there is nothing to fall back to but the
original: the frames matter more than the metadata block. The alternative was a 422 on an
image that uploaded fine before this slice existed. The cost, stated plainly: an animated
WebP shot sideways is served sideways, and its EXIF survives. The same fallback covers the
encoder that cannot write back what it was given — this build's AVIF encoder writes a single
page whatever it reads, and a flattened animation is a worse asset than one carrying an EXIF
block. A consumer who wants a different encoding at full size
asks for `?f=webp` (or `jpeg`) with no `w`.

### 7.4 Animated GIF

Recorded as `animated: true` at upload, served as uploaded, `variants: null`; a `?w=` or `?f=` on it is ignored and the original answered. A frame-by-frame resize is possible with `sharp` and is not worth a slot in v1.

### 7.5 SVG

Served as-is with `Content-Type: image/svg+xml; charset=utf-8`, `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`, so even an SVG that slipped past the scanner cannot run script, load a remote resource, or reach the API's origin when opened directly. `?w=`/`?f=` are ignored (a vector needs no widths); `variants: null`.

At upload a conservative scanner refuses rather than rewrites — a sanitiser would change the bytes, and the bytes are the asset. Case-insensitively, over the decoded text: a `<script` element; an attribute matching `\son[a-z]+\s*=`; `javascript:` anywhere; a `<foreignObject`; a `<use`, `<image`, `<a` or any `href`/`xlink:href` whose value is not `#…` or `data:image/…`; an `<!ENTITY` declaration (billion laughs). Any hit is 422 `file`: `This SVG contains scripts, event handlers or external references; remove them first.` — one sentence, because the person holding the file is the one who can fix it, and a `<text>` that happens to say "onload=" is a false positive worth a re-export. No XML parser and no new dependency: the scanner is a dozen regular expressions over at most 25 MB, and every one of them is anchored on a literal so none can backtrack.

### 7.6 Limits

Uploads over 50 megapixels are refused (§5.2), `limitInputPixels` matches, and `ASSET_MAX_BYTES` caps the bytes. A transform of a 50-megapixel image needs roughly 200 MB of working memory in `sharp`; §12 raises the chart's default memory limit accordingly.

## 8. References, schemas and types

### 8.1 Extraction

`assets/asset-references.ts` mirrors `schemas/references.ts`: `isAssetReference` (one key, `$asset`, string), `collectAssetReferences(content) → [{ path, segments, id }]`, `assetIdsOf`.

> *Amended 2026-09-18 (`docs/reviews/2026-09-17-cms-next-iteration.md` §1):* the "exactly one key" rule is now "no key outside these four". A pointer is `{ "$asset": id }` optionally with `alt`, `caption` and `decorative` — what *this* use says about the file — and any other key still means the object is not a pointer. `collectAssetReferences` answers `[{ path, segments, id, use, raw }]`, and the save refuses a key of the wrong kind at its own path (`content.<path>.alt`).
 Run on every save alongside `collectReferences`; the ids go to `assets[]` (§3.2). An id that does not match the grammar is 422 `content.<path>`: `Not an asset id.` — whatever the schema says, because it can never resolve. A `$asset` inside a `_schemas/` document is 422 `content.<path>`: `A schema cannot hold an asset.`

Extraction is **wider than the target checks**: a pointer in a slot the schema never marked is accepted as written (§8.3 is deliberately permissive there) and its id still goes into `assets[]`. So `assets[]` can hold ids that name no asset in the project, and both readers of it carry that: the references route lists the place, and the delete guard has nothing to refuse for an id nothing holds. Delivery answers such a pointer `null` with `missing: true`, which is the honest shape — `assets[]` is the list of ids a body *names*, not a list of files that exist.

### 8.2 `x-quillet` gains three keys

| Key | On | Meaning |
|---|---|---|
| `widget: "image"` | an object property | The property holds `{ "$asset": id }` pointing at an `image/*` asset. The property's `type` must be `object` (the `REF_NEEDS_OBJECT` rule, reworded: `An image or file property must have type "object".`). |
| `widget: "file"` | an object property | The same, for any allowed type. |
| `accept: string[]` | with `widget: image \| file` | Types the asset may have: full types or families (`image/*`), 1–20 entries, each matching `^[a-z]+/(\*\|[a-z0-9.+-]+)$`. Refused without a widget of those two: 422 `content.<path>.x-quillet.accept`: `accept needs widget "image" or "file".` |
| `maxBytes: integer ≥ 1` | with `widget: image \| file` | The largest asset the property takes. Same refusal without the widget. |

`widget` on a string property still takes `textarea` or `markdown` only; `image`/`file` on a non-object is the reworded `REF_NEEDS_OBJECT`. `ref` and `widget: image|file` on one property is 422: `A property is a reference or a file, not both.` The keyword meta-schema, the zod shape and `simple-schema.ts` all change together.

> **Superseded, 2026-09-13 — there are three file widgets, not two.** The component builder's design (`2026-09-12-quillet-component-builder-design.md` §8.1, §3.5) adds **`video`** to the two named above, and that is what shipped: the API's `FILE_WIDGETS` is `['image', 'video', 'file']`, `accept` and `maxBytes` are refused with `accept needs widget "image", "video" or "file".`, the object rule reads `An image, video, file or link property must have type "object".`, and the family sentence of §8.3 has a second arm, `"clip.pdf" is not a video.` The rows above are this design as it was written and are kept for the history; **the component builder's design is the current one**, and every §9 screen below reads three widgets. The file-storage dashboard slice implemented only two, which disabled the entire Form view for any document whose schema used the third — fixed in the file-storage dashboard branch's fix wave.


### 8.3 Target checks

For properties the schema marks `image` or `file`, after ajv and beside the reference checks, one message per way the target can be wrong, on save through `PUT` and `sync/bulk` alike:

- `No asset "b7k2…".` — not in this project.
- `"logo.pdf" is not an image.` — `image` widget, non-`image/*` asset.
- `"logo.pdf" is not one of: image/png, image/svg+xml.` — `accept`.
- `"hero.png" is 30 MB; this field allows at most 10 MB.` — `maxBytes`.

Publishing adds no check of its own: an asset has no draft and no published state, and the save already proved it exists. A `{ "$asset" }` anywhere the schema does not mark — or in a document with no schema — is extracted, guarded and inlined but not checked, the permissive rule slice 2 gives unmarked `$ref`s.

### 8.4 Types

The generated module gains two names and marks the new properties:

```ts
export interface ResolvedAsset {
  id: string; url: string; name: string; mime: string; size: number
  width: number | null; height: number | null; alt: string | null
  variants: { widths: number[]; formats: string[] } | null
}
export type Asset = { $asset: string } | ResolvedAsset
export interface Hero { title: string; image?: Asset }
```

`asset` and `resolved-asset` join `ref` and `schemas` as reserved schema names (422 `key`: `"asset" is reserved for the generated types.`), and the case-insensitive collision rule already refuses `resolvedasset`. Reserved now, before any project has needed either name, for the reason `ref` was.

## 9. Dashboard

Project-scoped, so the Media section ignores the environment switcher; the sidebar link still carries `?env=` like every other section link so a click never moves somebody between environments. Every screen below has its four states, is keyboard-reachable and is axe-clean (`wcag2a`, `wcag2aa`), and every sentence in quotation marks is the copy.

### 9.1 Media page — `/p/:project/media`

- **Header.** Heading "Media", under it "Files shared by every environment of this project." and the usage line "1.2 GB of 5 GB used" (or "1.2 GB used" when unlimited). Actions: "Upload files" (a button opening the file dialog; `multiple`), a search box labelled "Search by name", a "Type" select — "All types", "Images", "Documents" (`application/*`), "Video", "Audio", "Fonts" — and a grid/list toggle (`role="radiogroup"`, remembered in `localStorage` per project, every read guarded).
- **Populated.** A grid of tiles: a preview (`?w=320&f=webp` for an image; a type icon and the extension for anything else, `aria-hidden`), the name, and "482 KB · 2400 × 1350" under it. The grid is a `list` of `listitem`s; each tile is one button named by the asset's `name` that opens the detail sheet; a `Load more` button at the end while `nextCursor` is set. The list view is a table — Name, Type, Size, Dimensions, Uploaded — with the same row action. The whole page is also a drop target: dragging files over it shows "Drop to upload" over the grid, and dropping starts §9.2.
- **Loading.** A skeleton grid of twelve tiles under the real header, `aria-busy`.
- **Empty (no assets).** `EmptyState`: "No files yet" / "Upload images, PDFs and other files here, then place them in documents from the editor. Every uploaded file is public to anyone with its link." / "Upload files". Empty *after a filter*: "No files match" / "Nothing here is called “logo” of that type." with a "Clear filters" button — the search box keeps focus.
- **Error.** `ErrorState` with the API's sentence and "Retry".

### 9.2 Upload

Both routes — the button and a drop — feed one queue, shown as a panel pinned above the grid: one row per file with the name, a progress bar (`role="progressbar"`, `aria-valuenow`), and its state. Two uploads run at a time so a folder of forty files never trips the rate limit. `XMLHttpRequest` rather than `fetch`, because only it reports upload progress; the response is parsed by the same `ApiError` reader as everything else.

- A file over the cap is refused **before** the request with "Files may be at most 25 MB." (the cap arrives on `ProjectView.limits.assetMaxBytes`, added for this — one number, so the dashboard never hard-codes it).
- A server refusal lands under the file, from `fields.file`, from a 413's `message`, or from a 409 `quota_exceeded`'s `message`; a 429 says "Too many uploads at once; try again in a minute." with a "Retry" on the row — the delay read from the answer's `Retry-After`, which the limiter writes as `ceil(window / 1000)`, so "in a minute" is the sentence at the default `ASSET_UPLOAD_RATE_LIMIT_WINDOW_MS=60000` and "in 2 minutes" is the sentence at twice it; a 429 that carried no header keeps the general one. Rows are removed with "Dismiss"; a finished row says "Uploaded" and, for a dedup, "Already in this project" — and either way the grid refreshes with the asset on top.
- The panel is a polite live region announcing "3 of 5 uploaded" as rows finish — with ", 2 failed" after it while any row has been refused, because a refusal never reaches the numerator and a count of successes alone reads as a count of files still going up; a refusal is `role="alert"` on the row.

### 9.3 Detail sheet

A `Sheet` opened from a tile, titled with the asset's name.

- **Preview.** An image at `?w=960&f=webp` with the `alt` as its alternative text (or "Preview of hero.jpg" while `alt` is empty); a PDF, video or audio in its native element; anything else, the type icon and "No preview for this type."
- **Details form.** "Name" (text, required) and "Alt text" (textarea, "Describes the image to someone who cannot see it. Leave it empty for a decorative image." — "the file" rather than "the image" for an asset outside `image/*`, since the API takes an `alt` on any asset and a `font/woff2` asked to describe the image is being asked for something meaningless), label → help → control → error (v1 §9.2), 422s placed under their field, "Save" enabled while dirty. Below, read-only: type, size, dimensions, uploaded by/at, and the URL with a "Copy URL" button that announces "Copied" in the live region. A "Copy as JSON" beside it copies `{ "$asset": "<id>" }` for a JSON view.
- **Used by.** From `…/references`, in four states: "Checking where this file is used…"; "Not used by any document."; "Could not check where this file is used." with Retry; or one row per document — "main · landing/spring · en" as a link into that document's editor (`/p/:project/docs/<key>?env=&locale=`) — with its paths in mono under it, capped at 50 places and "and N more" past it.
- **Delete.** "Delete file" opens the `ConfirmDialog` naming the file: "Delete “hero.jpg”? Its URL will stop working everywhere it is embedded." While Used by is non-empty the button is `aria-disabled` with the reason "Used by N documents" and the dialog's notice names them — a courtesy, as for documents (`useReferrers`): the 409 is what refuses, and a count still loading leaves the button as it was. A 409 that comes back anyway is shown in the dialog as the API's sentence with the documents named.

### 9.4 Asset picker

One dialog, used by the form field (§9.5) and the JSON view (§9.6). Title "Choose a file" (or "Choose an image" / "Choose a video" for the widget that pins a family), a search box, and — unless `accept` pins it — the same Type select as the page. The grid is a `listbox` of tiles (`option`, arrow keys move, Enter chooses, Escape closes), each tile named by the asset's `name`; a "Choose" button confirms the highlighted option for pointer users. `accept` is sent as the listing's repeated `mime` filter (`image/*` for an `image` widget without one, `video/*` for a `video`), so tiles of another type are never fetched; `maxBytes` is applied client-side to each page, so a too-large file is not drawn — a page may come back shorter for it, which "Load more" covers. The dialog says what it is showing under the search: "Showing PNG and SVG files up to 10 MB." The dialog is also a drop target and has an "Upload" button; a finished upload is selected and highlighted, a refused one shows its sentence under the queue row as in §9.2. Four states: a skeleton, "No files match", "No files in this project yet — upload one." with the Upload button focused, and the error state with Retry. The schema's own `accept` and `maxBytes` count as filters for the purpose of choosing between the first two: a listing they emptied is not an empty project, so the dialog says "No files match", names which limit excluded them, and keeps the search box. Which of the two it is comes from `usage.bytes` on the page it just read — the project's own total, carried by every listing whatever filter asked for it — so an empty project still reaches "No files in this project yet" through a field that pins `image/*`, and a project holding five files never claims to be empty.

### 9.5 Form field for `image` / `video` / `file`

`simple-schema.ts` gains `kind: 'asset'` for an object property with `x-quillet.widget: image | video | file` — all three the API accepts, because a widget it does not recognise is not a field left undrawn but a `NotSimple` thrown for the whole schema — carrying `accept` and `maxBytes`. The control shows the chosen asset as a thumbnail (`?w=320&f=webp`), its name and size, with "Change" and "Clear" beside it, or "Choose a file" when empty; the whole thing is one `group` labelled by the field's label. A value that is not a resolvable asset — deleted, wrong type — keeps its place with "This file was not found or is not an image." ("…is not a video." for a `video` widget, "This file was not found." for a `file`, which insists on no family) under it rather than being cleared, drawn as a problem rather than as help text (v1 §9.2) — it is the same refusal the API's 422 makes a moment later, and that 422 replaces it word for word after a save. While the file has no name to show — a 404, or a fetch still in flight — the id is drawn wrapped rather than truncated, because 26 characters cut to nine name nothing. `Clear` removes the property from the body, as the reference picker's Clear does.

### 9.6 JSON view affordance

The editor toolbar of any `json` document gains "Insert file…", opening the picker with no `accept`; choosing inserts `{ "$asset": "<id>" }` at the cursor (replacing a selection). Nothing else about the JSON view changes: the schema problems list already places a 422 on `content.<path>`.

### 9.7 Tree and document page

A document's Used by panel is unchanged. The Media link in `ProjectNav` sits between Documents and Schemas with an `Image` icon; `aria-current` follows the existing prefix rule.

## 10. Security

> **Superseded on 2026-09-14** by `2026-09-14-quillet-private-assets-design.md`, which adds a per-asset `visibility` and serves a private asset against a signed, expiring URL. The paragraph below describes v1 and is kept for the reasoning that led to the later slice.

- **Nothing is private in v1.** Every asset is readable by anyone who has its URL, and an id is 128 random bits, so an asset is *undiscoverable* — nothing lists them without a session or key — but not *protected*. A project that needs private files needs a later slice (signed URLs or a key on the route), and the data model's `storageKey` is what keeps that from being a migration. The dashboard says so once, in the Media page's empty state description's second sentence: "Every uploaded file is public to anyone with its link."
- **Never trust the client about type.** The sniffed type is the only type; the declared `Content-Type` and the extension are ignored (§5.2). `X-Content-Type-Options: nosniff` on every byte served, so a browser does not undo that.
- **SVG** is refused when it carries script, handlers, external references or entities, and served under a CSP that sandboxes it anyway (§7.5). Two layers because the scanner is a heuristic.
- **Names** are normalised so no path component, control character or over-long string reaches a `Content-Disposition` header or a filesystem; the storage key never contains the name at all.
- **The `disk` adapter never writes outside its root** — the resolved path is checked against the root before every call — and no part of a storage key comes from a request: project ObjectId, generated id, allow-listed variant name.
- **Bounds:** `ASSET_MAX_BYTES` on the wire, 50 megapixels on images, the quota on the project, allow-listed widths and formats, one transform per variant across replicas and a bounded queue per process, a 500-asset budget per delivery answer, and a per-actor upload rate limit. `sharp` only ever opens bytes `file-type` has already called an image.
- **Authorisation** is the existing model: editor or `content:write` to upload, change and delete; viewer or `content:read` to list and read metadata; an environment-bound key reaches project-level asset routes as v1 §4.7 lets it reach `GET /projects/:project`. A delete is refused while any environment uses the asset, and the refusal names them.
- **Nothing new on the management surface is cacheable**, and nothing on the delivery surface can reach a draft: an asset has no draft, and the inlined object is the same record the management API shows.

## 11. Testing

- **API unit.** Asset id grammar; name normalisation (path components, control characters, NFC, the empty case); the `$asset` walk and `assets[]` extraction; the SVG scanner (a corpus of accepted and refused files, each refusal naming its rule); variant parameter parsing and the effective-width rule; `InlinedAsset` shaping and `variants.widths` filtering; the `x-quillet` meta-validation of `accept`/`maxBytes`; the types generator golden file with an `Asset` property; the disk adapter's root check on `..`, absolute and encoded paths.
- **Adapter contract.** One suite, `store.contract.spec.ts`, run against the disk adapter on a `mkdtemp` root and against MinIO from `docker-compose.yml` (a `minio` service on 9000/9001 with fixed local credentials and a `mc` one-shot that creates `quillet-test`, the way `mongo-init` initialises the replica set). The S3 run reads `TEST_S3_ENDPOINT` — added to `turbo.json`'s pass-through — and **skips with one visible log line** when it is unset, so a checkout without MinIO still passes and CI, which sets it, still proves the adapter. `put`/`get`/`head`/`deletePrefix`, ranges, a missing key, overwrite idempotence, and `check()` against a missing bucket.
- **API e2e** (`assets.e2e-spec.ts`, `assets-delivery.e2e-spec.ts`, `assets-references.e2e-spec.ts`) on the disk adapter with a temp root per suite, fixtures under `test/fixtures/assets/` (a PNG with EXIF orientation, a JPEG, an animated and a still GIF, an SVG with and without a script, a PDF, a renamed executable): upload → 201 with dimensions; the same bytes → 200 and one row; the renamed executable → 422 `file`; over the cap → 413; quota → 409 with the counter reversed; rate limit → 429; list paging, `q` and `mime` and the 422s; patch and its 422s; delete, 409 `in_use` naming `env`, references; delivery bytes with every header of §6.1, 304, 206 and 416; variants — dimensions of the output, `webp` and `avif` types, no EXIF in the stored original or in any variant, orientation applied, never upscaled, 422 on a bad `w`, the animated GIF and the SVG served as-is; the Redis transform lock; `$asset` inlined at depth, inside a referenced component, under `refs=0`, `null` and `missing` for an unknown id, `_meta.assets` paths, the 500 budget; a `PATCH` of `alt` moving the page's `ETag` without a publish; schema target checks with each sentence of §8.3; the reserved environment key; boot refusal on an unwritable root.
- **OpenAPI** regenerated and drift-tested as today; the multipart upload is documented with a `requestBody` of `multipart/form-data`, and the delivery bytes route with its headers.
- **Dashboard unit** (Vitest + Testing Library, `msw` double): `test/msw/handlers.ts` gains an in-memory asset store seeded with a 1×1 PNG and a PDF, the upload handler honouring the same refusals as the API (`fields.file`, 413, 409, 429), references, and the delivery bytes route answering the fixture; tests for the Media page's four states and filter-empty copy, the upload queue (progress, per-file errors under the row, the pre-flight cap, dedup wording), the detail sheet form's error placement (`aria-describedby`), Used by gating, the picker's `listbox` keyboard path and `accept` filtering, the form field (chosen, empty, not-found), and the JSON insert.
- **Dashboard e2e** (Playwright against the real stack): `e2e/api.env` gains `ASSET_DISK_ROOT=../../.e2e-assets` (gitignored), emptied by `global-setup.ts` beside the database drop and guarded the same way — only a path named for the suite is ever removed. `media.spec.ts` — upload a real PNG through the file chooser and by drop, see it in the grid, open it, set alt text, copy its URL, fetch that URL with `?w=320&f=webp` and assert `image/webp`, place it in a document through the form view, see the document under Used by, be refused a delete, remove it from the document, delete it; `component-states.spec.ts` gains the Media page, the sheet, the picker and the field in each state at both widths, screenshots named as today, no horizontal scrollbar at 1024 px, axe-clean in every state but the wait; `a11y.spec.ts` gains the Media page and the picker.
- **Image smoke.** `scripts/image-smoke.sh` uploads a PNG and requests a variant, which is what proves `sharp`'s `linuxmusl-x64` prebuilt loads in the alpine image — the argon2 lesson applied to the second native dependency.
- **One Redis per concurrent run.** The suite is not isolated from another copy of itself: sessions, rate-limit counters and the delivery and transform locks all live in Redis under fixed key prefixes, and the harness flushes the database it is given. Two runs sharing one Redis therefore wipe each other's data mid-flight, and what comes back is not a clear collision but **spurious 401s and 429s** — a session flushed out from under a request, a rate-limit counter reset or inflated by the other run — scattered across suites that have nothing to do with either. Every concurrent run needs a Redis of its own, pointed at with `TEST_REDIS_URL` (a second published port, or a second database number); the same goes for two worktrees running the suite side by side.

## 12. Deployment notes

- **`sharp` in the image.** It ships prebuilt binaries as optional platform packages (`@img/sharp-linuxmusl-x64`); `npm ci` on `node:26-alpine` selects the musl one, and the `--platform linux/amd64` rule in the README applies to it exactly as to argon2. The `deps` stage's `python3 make g++` remain the fallback. Nothing is baked in: `sharp` reads no configuration.
- **Memory.** A transform of a 50-megapixel image holds about 200 MB, and what keeps several of them from running at once per pod is `ASSET_TRANSFORM_CONCURRENCY` (default 4) — *not* `sharp.concurrency(2)`, which bounds libvips' threads inside a single pipeline and says nothing about how many pipelines there are. The chart's default `resources.limits.memory` moves from `512Mi` to `768Mi`; an operator raising the transform ceiling has to raise the limit with it, and the two belong in the same change.
- **`/tmp`.** Uploads and transforms spool through `os.tmpdir()`; the chart's `emptyDir` at `/tmp` is now load-bearing and its comment says so. Each in-flight upload or transform holds at most one file of `ASSET_MAX_BYTES` there and removes it when it finishes, so an `emptyDir` with no `sizeLimit` — the default — is enough; an operator who sets one should allow a few dozen times the cap.
- **Disk on DOKS is single-replica.** DigitalOcean block storage is `ReadWriteOnce`, so `assets.backend: disk` there means `replicaCount: 1` and no autoscaling; the chart refuses any other combination. Production on DOKS is `s3` against a Space in the cluster's region, with a private bucket and, optionally, a CDN pull zone whose origin is the *API*, set as `config.assetPublicUrl`.
- **Body size at the edge.** `proxy-body-size` now follows `config.assetMaxBytes` (25m) rather than `jsonBodyLimit` (10m); an operator raising `jsonBodyLimit` above `assetMaxBytes` has to raise both or override the annotation.
- **Backups.** Mongo holds the metadata and the bucket or volume holds the bytes; a restore needs both from the same moment, or a row whose bytes are missing (a 404 on that asset) — never the reverse, because an orphaned object is never listed.
- **Migration.** `npm run migrate` builds the four new indexes (`syncIndexes`) before new pods take traffic, as every index. Existing documents have no `assets[]` and gain one on their next save; none of them can hold a `$asset` yet, so an empty array is correct, and no backfill runs.

## 13. Sync and the CLI

Out of scope: the user deferred the CLI. The shape it will take, so nothing here forecloses it: a repository keeps files under `content/_assets/` and writes references as `{ "$asset": "./_assets/logo.png" }`; `quillet push` hashes each file, resolves it to an id through an upload that dedups by `sha256` (§5.2 — the same bytes are the same asset, so a push is idempotent), rewrites the pointer to the id on the wire, and `quillet pull` does the reverse by `sha256` into `quillet.lock`. That needs one addition this design does not make: a `sha256=` filter on the listing, so a pull can find an asset without uploading it. Nothing in the model or the routes has to change for it.

## 14. Open questions resolved

| Question | Taken |
|---|---|
| Scope of an asset | Project-wide (§2); the alternative, per environment, would copy binaries on every promotion. |
| Identity | Random 26-character base32 id, not the hash; dedup by `sha256` within a project answers the existing record with 200 (§5.2). |
| Soft or hard delete | Hard; there is nothing to restore to and a soft row would block re-upload (§3.1). |
| Where "in use" is counted | Across every environment, indexed on `(projectId, assets)`; the refusal and the references list carry `env` (§5.4). |
| Who may reach asset routes | Viewer/`content:read` to read, editor/`content:write` to change; environment-bound keys included (§5). |
| Upload plumbing | `busboy` streamed to a temp file with hashing and sniffing in flight; no multer, no `lib-storage` (§5.2, §4.1). |
| Type detection | `file-type` sniff plus an SVG opening-tag check; declared type and extension ignored; plain-text types not accepted (§5.2). |
| Quota | Deployment-wide per project, `ASSET_PROJECT_QUOTA_BYTES`, atomic counter on the project, 409 `quota_exceeded`; usage on the list answer (§5.2, §5.3). |
| Size refusal | 413 `payload_too_large` from the stream cap, matching the JSON body's 413 (§5.2). |
| Serving origin | Always the API; a CDN may front it via `ASSET_PUBLIC_URL`; buckets stay private (§2, §6.1). |
| What is private | Nothing, in v1; stated in the product and in the UI (§10). |
| Route collision under `/d/v1` | `assets` reserved as an environment key; asset controller registered first; ids cannot spell `list`/`content` (§3.4, §6.1). |
| Keyless delivery and CORS | No key, no rate limit, no `Vary`; existing `/d/v1` wildcard CORS applies (§6.1). |
| Resolution under `refs=0` | Assets are always resolved; they are leaves (§6.2). |
| Budget | 500 distinct assets per answer, `_meta.assetsTruncated` (§6.2). |
| Invalidation on `alt`/`name` change | `ASSET_CHANGED`, referrers named across environments, two hops (§6.4). |
| Versioning of metadata | Not versioned; `?at=` shows current alt (§6.4). |
| ETag on bytes | Strong, the sha256 (plus variant suffix) (§6.5). |
| Variant formats | Fixed `webp`/`avif`/`jpeg`/`png`; widths configurable (§7.1). |
| Upscaling | Never; served at the image's width and cached under the effective width (§7.1). |
| `Accept` negotiation | No; explicit `f=` only (§7.1). |
| EXIF on originals | Stripped from raster originals at upload (orientation applied first); GIF, SVG and non-images stored byte-for-byte; every variant stripped (§7.3). |
| Animated GIF, SVG | Served as-is, `variants: null`, size parameters ignored (§7.4, §7.5). |
| SVG safety | Refuse on a conservative scan and serve under a sandboxing CSP; no sanitiser dependency (§7.5). |
| Pixel bound | 50 megapixels at upload and in `sharp` (§5.2, §7.6). |
| Cross-replica transforms | Redis `SET NX` lock with a 5 s wait, then generate anyway (§7.2). |
| `x-quillet` shape | `widget: image \| file`, `accept`, `maxBytes` on object properties (§8.2). |
| Generated type names | `Asset` and `ResolvedAsset`; `asset`, `resolved-asset` reserved (§8.4). |
| S3 testing | MinIO from compose behind `TEST_S3_ENDPOINT`, skipping visibly when absent, plus the disk run of the same contract suite (§11). |
| Dashboard scope | Media page, upload queue, detail sheet, picker, form field, JSON insert; no tags, no quota editing (§9). |
| Cap in the dashboard | `ProjectView.limits.assetMaxBytes`, one additive field (§9.2). |
| Readiness | Unchanged; storage checked at boot only (§4.5). |
| Ingress body size | Follows `assetMaxBytes` (§4.6, §12). |

Confirmed at implementation, with the rulings made on the way:

- The S3 group is **ignored** under `ASSET_BACKEND=disk`, not refused, so switching a deployment over and back is one word (§4.5).
- The SVG check runs on an **XML sniff** as well as an opening-tag match, and scans the bytes as written *and* a copy with character references and CSS escapes decoded, so a literal spelled `&#92;` or `@\69 mport` is seen (§5.2, §7.5).
- JPEG, WebP and AVIF originals are **re-encoded** at fixed qualities (92 `mozjpeg`, 90, 60) because applying an orientation is a decode; PNG is lossless and comes back unchanged (§7.3).
- **HEIC is refused**, not stored byte for byte: it is off the default allow-list, and an operator who adds it gets a 422, because the probe cannot read one and an image row with no dimensions is the shape §5.1 promises never to hand back (§7.3).
- An **animated image whose rotation cannot be applied keeps its original bytes** — `sharp` will not rotate a multi-page pipeline — rather than being refused (§7.3).
- **`Retry-After` on every 429**, and on both 503s the bytes route can answer: a caller told to come back shortly and given no number invents one (§5.2, §6.1).
- A variant's **`Content-Disposition` carries the upload's filename re-extensioned** for the format it was encoded to — `hero.png` asked for as WebP downloads as `hero.webp` (§6.1).
- The **delivered filename is the upload's own**, captured at upload and never changed, not the editable `name`, which could not move inside a year of `immutable` (§3.1, §6.1).
- Its RFC 8187 half is percent-encoded down to `attr-char`, `'`, `(`, `)` and `*` included — `encodeURIComponent` leaves those four alone and a literal `'` ends the ext-value (§6.1).
- **`variants.widths` is filtered to `<=` the image's own width**, so a consumer builds a `srcset` off the view alone and never asks for an upscale (§5.1).
- A **variant query that cannot be read is 422**, per field and under `no-store` — never the original served under the original's tag with a year of caching (§7.1).
- A **missing original is a 404 on the variant path** as it is on the original path, not a 503: it is not a transient outage (§6.1, §7.1).
- `@Head` is declared **before** `@Get(':id')`, and that order is load-bearing and tested: Express answers a HEAD with the path's GET route when there is no HEAD handler, and every HEAD used to stream the whole object for Node to discard. HEAD on a **warm variant** asks the store for a header too; a cold one still transforms, because its length cannot be known otherwise (§6.1).
- The per-process transform ceiling is **`ASSET_TRANSFORM_CONCURRENCY`** (default 4), a memory bound in configuration rather than a constant — `sharp.concurrency(2)` bounds libvips' threads inside one pipeline and not the number of pipelines (§7.2).
- The cross-replica wait **re-attempts the lock on every turn** and refuses with the busy 503 when its budget runs out; it never transforms beside the winner. It costs one store `head` and one Redis `SET NX` per turn, and it is **clamped by `SHUTDOWN_GRACE_MS`**, because a pod that closes mid-wait hands the reader a dropped connection where the 503 was something it could act on (§7.2).
- The lock is released by a **compare-and-delete**, so a transform that outran the TTL cannot hand its successor's lock away (§7.2).
- A failure raised *after* the serving headers went out **retracts** them — every one, plus `Cache-Control: no-store` — or a 404 or 500 goes out as a JSON body labelled `image/png` under the asset's strong ETag and a year of `immutable` (§6.1).

Two things §14 deliberately does **not** record: the chart's own values, which are parked with the deployment work and will be confirmed when it resumes; and §8, §9 and §6.2–§6.4 — the `x-quillet` asset keys, the dashboard, and delivery's inlining of `$asset` — which are the next slice and are not implemented here.

## 15. Success criteria

1. A PNG uploaded in the dashboard is listed with its dimensions, uploaded again is the same asset, and an executable renamed `.png` is refused under the file with the API's sentence.
2. `GET /d/v1/{project}/assets/{id}` serves the bytes with no key, `Cache-Control: public, max-age=31536000, immutable` and a strong `ETag`; `?w=640&f=webp` answers a 640-pixel-wide WebP with no EXIF, and `?w=2560` on a 2400-pixel image is the 2400-pixel variant.
3. A document whose schema marks `image` refuses a PDF at `content.<path>` on save; a page with a `$asset` is delivered with the asset inlined as `{ id, url, mime, size, width, height, alt, variants }`, listed in `_meta.assets`, and a change to its alt text moves the page's `ETag` on the next read without a publish.
4. Deleting an asset used by a document in any environment is refused with the referrers named, in the dashboard before the attempt and by the API at it; removing the reference lets the delete through and the URL then 404s.
5. `helm install` with `assets.backend: s3` against a Space, or `disk` with one replica, serves an uploaded image; with `disk` and two replicas on a `ReadWriteOnce` claim the chart refuses to render.
6. Every new screen — Media, the sheet, the picker, the field — renders its four states at 1280 and 1024 px with no horizontal scrollbar and zero axe violations, and every upload refusal sits under the file it is about.
