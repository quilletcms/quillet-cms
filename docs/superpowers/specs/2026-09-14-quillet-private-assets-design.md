# Quillet — Private assets, and the signed URL that serves them

Status: drafted 2026-09-14 from the recommended options, every one of which is taken below as decided; the user asked for recommended options to be taken during development. Extends `2026-09-12-quillet-file-storage-design.md` (slice 3) and **supersedes its §10** — the section that says nothing is private. Where this document is silent, that one applies.

The Notion ticket is three sentences: *"We should support s3 type storage. We will use DigitalOcean space object storage for that. Some files that we upload to the storage will be marked as public, some files are not. That mean that during upload the file we need to add alt text to the file, store dimensions of the images, privacy settings and so on."*

Three of the four things it asks for already exist and shipped with slice 3. This document is the fourth.

## 1. What this adds

A per-asset `visibility`. A `public` asset is served exactly as every asset is served today: keyless, at `GET /d/v1/{project}/assets/{id}`, with a year of `immutable` caching. A `private` one is served only to a caller presenting a signed, expiring token in the query string, which the API itself mints — when delivery inlines the asset into a resolved document for a key that holds the new `assets:private` scope, and when the management API returns an `AssetView` to a caller who already holds a project role.

The bucket does not change. It was already private with no ACL on any object, and the API was already the only reader; bytes have always been proxied and no presigned store URL has ever reached a client. That is the same posture SavingStat's `core-v2` arrived at in its own `2026-02-25-proxy-file-serving-design.md`, and it is the status quo here rather than part of this change. What `core-v2` never had to solve is the question this document exists for: its every reader is an authenticated user with a session, while Quillet's delivery surface exists to be hit by anonymous browsers rendering an `<img>` tag that sends no session, no cookie and no key.

### 1.1 What already exists and is not touched

- **The S3 backend.** `apps/api/src/assets/store/s3.store.ts`, selected by `ASSET_BACKEND=s3`, configured by the `ASSET_S3_*` group, written against DigitalOcean Spaces (virtual-hosted style, `requestChecksumCalculation: 'WHEN_REQUIRED'` so a non-AWS store is sent the file rather than `aws-chunked` framing) and contract-tested against MinIO in `apps/api/test/store.contract.spec.ts`.
- **Alt text.** `Asset.alt`, settable as a multipart `alt` part at upload and through `PATCH`, capped at `MAX_ALT_LENGTH`.
- **Image dimensions.** `Asset.width`, `Asset.height` and `Asset.animated`, probed by `sharp` in the same pass that applies EXIF orientation and strips metadata.

## 2. Vocabulary

- **Visibility** — a property of the asset row, `public` or `private`. Not a property of the bytes, which are identical either way, and not a property of the storage key, which does not change. It travels on the delivered payload (§6.1.1) as well as on `AssetView`.
- **Token** — the `exp` and `sig` query parameters that together open a private asset.
- **Window** — the six-hour bucket an `exp` is rounded into, and the reason two mints a minute apart produce the same URL.
- **`assets:private`** — the new scope. A delivery key that holds it receives signed URLs for private assets; one that does not receives the asset's metadata with a null `url`.

## 3. Data model

One additive field on `assets`:

```ts
/**
 * Who may read the bytes. `public` is the keyless, immutable URL every asset
 * has had; `private` requires a token this API minted (§4).
 *
 * Mutable like `name` and `alt`, and like them not versioned — the bytes are
 * immutable, and this describes who may see them rather than what they are.
 */
@Prop({ type: String, required: true, enum: ['public', 'private'], default: 'public' })
visibility!: 'public' | 'private'
```

**No migration runs.** Every existing row is missing the field, Mongoose's default reads it as `public`, and that is precisely what those rows are today: their URLs are embedded in published content on live sites, served for a year with `immutable`, and any other reading would break them.

A string enum rather than an `isPublic` boolean. A boolean is the cheaper field and the more expensive wire contract: a third state is plausible — link-only, key-only, expiring-on-a-date — and widening a published boolean to an enum is a breaking change where adding a member to an enum is not.

One new index, to back the Media page's filter (§9):

```ts
AssetSchema.index({ projectId: 1, visibility: 1, createdAt: 1, _id: 1 })
```

That is a fourth index on `assets`, carried for a filter rather than for correctness. It is worth naming as the one piece of this design bought purely for a UI affordance: without it the filter is a collection scan within a project, which for a project at the 5 GB default quota is small but unbounded in row count.

## 4. Signing

### 4.1 The token

Stateless HMAC. No Redis round-trip on the bytes path, and nothing to store, replicate or expire:

```
exp = ceil(now / WINDOW) * WINDOW + WINDOW      // unix seconds
sig = base64url(HMAC-SHA256(k, `${projectId}.${assetId}.${exp}`))
```

The URL is the existing one with two parameters appended:

```
https://cms.example.com/d/v1/acme/assets/a7x2k9.../?exp=1757692800&sig=Yk9...
```

Verification recomputes the HMAC over the same three fields and compares with `timingSafeEqual`, then checks `exp` against the clock. Both halves must pass; neither is checked first as a shortcut, because a fast path on expiry would leak whether a signature was valid for an id the caller guessed.

An opaque token stored in Redis was considered and rejected. It buys instant revocation, and it costs a Redis command on every byte and every variant request on a public, keyless, high-volume route — against a Redis instance the file-storage design already identifies as the single dependency every route in the system shares, and whose load under the variant lock it spends a paragraph bounding. Revocation here is `visibility: 'private'` → the asset stops being served at the unsigned URL immediately, and outstanding tokens die within a window.

### 4.2 The window, and why it exists

`WINDOW` is six hours, so a token is valid for between six and twelve hours depending on where in the window it was minted.

The rounding is not a rate limit or a convenience — it is what keeps delivery's caching intact. A resolved document's `ETag` is a hash of the resolved payload (`http-cache.ts`), and the payload is what Redis stores (`DeliveryCacheService`, one-hour TTL backstop). A signed URL minted fresh per request changes the payload on every request, which changes the hash, which means the `ETag` churns, `If-None-Match` never matches, no 304 is ever answered and the Redis entry buys nothing at all. Rounding `exp` to a window boundary makes every mint inside that window produce a byte-identical URL, so the payload, the hash and the `ETag` are all stable and nothing about delivery's caching changes.

The floor of six hours is chosen against the cache horizon it has to outlive: a signed URL can reach a reader up to about one hour and six minutes after it was minted — the Redis TTL backstop of one hour, plus `s-maxage=300` at the edge, plus `stale-while-revalidate=60`. Six hours is comfortably clear of that with room for an operator to raise `s-maxage` without silently handing out dead links.

`WINDOW` is a constant in the source, not configuration. An operator who lowers it below the cache horizon produces exactly the dead-link failure the rounding exists to prevent, and the failure is invisible until a reader reports a broken image.

### 4.3 The key

`k` is HKDF-SHA256 over `SESSION_SECRET` with the info string `quillet.asset-signature.v1` and no salt, computed once at boot.

Derived rather than required so that no deployment can run without it and no deployment has to be reconfigured to get it; `SESSION_SECRET` is already mandatory and already at least 32 characters. Derived rather than *used directly* so that the session cookie's key and the asset key are different bytes: a flaw that leaks one must not hand over the other, and the `v1` in the info string is how a future scheme rotates without touching either.

`ASSET_SIGNING_SECRET` overrides the derivation when set, for an operator who wants to rotate asset links without logging every user out. It is optional, minimum 32 characters, and absent by default.

Rotating either invalidates every outstanding token at once. That is the intended emergency control and the reason the override exists.

### 4.4 What the signature covers, and what it deliberately does not

It covers the project id, the asset id and the expiry. It does **not** cover `?w=` or `?f=`.

This is a decision rather than an omission. A consumer builds a `srcset` by taking the `url` it was handed and appending widths to it — that is what the `variants` object on an inlined asset is for, and it is the whole reason the delivery response reports the widths rather than pre-rendering URLs. If the signature covered the query, the consumer could not append anything, and the API would have to mint `(widths + 1) × 4` separate tokens per private asset and ship them in the payload. Nothing is protected by covering it: a variant is the same image, scaled, and a caller who may read the original may read every scaling of it.

`parseVariantQuery` reads `w` and `f` off the raw query individually rather than through a strict schema — deliberately, so that one unreadable field does not discard a valid one beside it — so the extra `exp` and `sig` parameters pass through it untouched and need no allow-listing.

The project id is in the signed material even though the asset id alone is unique, because the route is addressed by project slug and the lookup is scoped by project. Signing the pair means a token cannot be replayed against a different project's route in any future where ids stop being globally unique.

### 4.5 `AssetSigner`

A small injectable in `apps/api/src/assets/asset-signer.ts`, with the key derived once in the constructor:

```ts
sign(projectId: string, assetId: string, now?: Date): { exp: number; sig: string }
verify(projectId: string, assetId: string, exp: unknown, sig: unknown, now?: Date): number | null
```

`now` is injectable for the tests and defaults to the clock. `verify` takes `unknown` because its inputs come off a query string, and coercing them is its job rather than its caller's.

`verify` answers with the expiry rather than a boolean: §5.3's `max-age` is measured against it, and reading it off the query a second time is how the header and the check come to disagree.

`AssetUrls` gains the URL shape beside the one it already owns, so the two never drift:

```ts
urlOf(projectSlug: string, id: string): string
signedUrlOf(projectSlug: string, projectId: string, id: string): string
```

## 5. The bytes route

### 5.1 Verification

In `AssetDeliveryController.serve`, immediately after the asset is looked up and **before a single serving header is set**:

```
if (asset.visibility === 'private' && !signer.verify(projectId, id, req.query.exp, req.query.sig)) {
  res.setHeader('Cache-Control', 'no-store')
  throw new NotFoundException(NOT_FOUND)
}
```

Before the headers because the route already has this discipline and it exists for a reason: an answer that is going to be a JSON failure envelope must never inherit the asset's `ETag`, its `Content-Disposition`, its `Content-Type` or a year of immutable caching. The existing `retract()` helper is what undoes those when a failure is discovered later; discovering this one early means it is never needed here.

`HEAD` verifies identically — it shares `serve()` — so it cannot be used to confirm that a private asset exists.

### 5.2 Why the refusal is a 404

Not a 403, and not a distinct `unauthorized` envelope. A 403 would tell a caller who guessed a 128-bit id that the id is real, which turns a refusal into an oracle for enumerating a project's private files. The route's whole posture is already that a caller gets a status, a two-field envelope and nothing about storage, with the reasons going to the log — a missing asset, a missing project and a bad segment are all the same 404 today, and a refused token joins them.

Nothing is logged for a refused token at `error` level. An expired link is the ordinary case, not an incident: a page cached by a reader's browser for a day will produce them routinely.

### 5.3 Caching

A valid private hit is served:

```
Cache-Control: private, max-age=<seconds remaining until exp>
```

Three deliberate departures from the public answer. `private` rather than `public`, so no shared cache stores it — the token is in the URL, so a URL-keyed cache would in fact be safe, but a badly-behaved or misconfigured one that ignores the expiry and serves past it would be serving bytes nobody may read any more, and an edge is the copy we cannot reach. No `immutable`, because the URL demonstrably does change. And `max-age` bounded by the token rather than by the year, so a browser's own copy dies with the link that fetched it.

The consequence is stated plainly in the deployment notes: **a CDN pull zone in front of `/d/v1/*/assets/*` will not serve private bytes.** Every private request reaches the API. That is the correct trade — the alternative is an edge holding bytes whose access we can no longer revoke — and it is a capacity note for any deployment that expects private assets to be hot.

`ETag` is unchanged: the strong sha256 of the bytes, with the `-w{width}-{format}` suffix on a variant. It describes the bytes, and the bytes do not depend on who asked. `If-None-Match` answers 304 as it does today, after verification, so an expired token cannot be revalidated into a 304.

The 416 and the 503s are unchanged, and both remain reachable only after verification passes.

## 6. Delivery

### 6.1 Inlining

`ResolverService.inlineAssets` (`documents/resolver.service.ts:248`) is the single place a delivered asset URL is built. Two small things have to reach it, and neither exists today:

- **`DeliveryContext` gains `scopes: Scope[]`.** `DeliveryKeyGuard` has the whole key document in hand and keeps only `keyId` from it, so the scopes are already loaded and simply discarded; the guard writes them onto the context beside the project, the environment and the key id.
- **`ResolveContext` gains `signPrivateAssets: boolean`.** A capability, not the scope list. `ResolveContext` is `ContentScope & { projectSlug }` and is consumed only by `DeliveryController` and `DeliveryQueryService`, so this is a contained change — and the resolver has no business knowing the scope vocabulary, only whether this answer may carry private URLs. The two delivery call sites compute it once from `deliveryOf(req).scopes`.

With those, `inlineAssets` chooses per row:

| Asset | Caller holds `assets:private` | `url` |
|---|---|---|
| public | either | the plain URL, as today |
| private | yes | a signed URL |
| private | no | `null` |

A private asset the caller may not read keeps everything else — `id`, `name`, `mime`, `size`, `width`, `height`, `alt`, `variants`, `visibility` — and loses only the URL. The alternative, dropping it from the payload and reporting it in `_meta.assets` as missing, was rejected: a page that can still render alt text, reserve the right box with the known dimensions and show a placeholder degrades better than one handed a hole, and `missing` already means something else on that route — a pointer to an asset that is not there at all.

### 6.1.1 The delivered payload says what the file is

`InlinedAsset` — the object delivery writes where a `{ "$asset": … }` pointer stood — carries three things about a file, and only one of them is new:

- **A reference to the file.** `id`, as it always has. Unchanged, and stored on the document besides: `documents.assets[]` holds the distinct ids of every pointer in the body, written on each save by `assetIdsOf()` and indexed as `{ projectId, assets }`. Nothing here changes it.
- **Image dimensions, when it is an image.** `width`, `height` and `animated`, as they always have. Probed by `sharp` at upload in the pass that applies EXIF orientation, and `null` for anything that is not a raster image — so "when it is an image" is already the behaviour rather than a condition to add.
- **The privacy level.** `visibility: 'public' | 'private'`, **new**. This is the gap: the field was on `AssetView` (§7.3), which only the management API returns, so a consuming site had no way to be told what it was rendering.

It is present whatever the caller's scopes are. A caller without `assets:private` therefore reads `visibility: "private"` beside `url: null` and knows exactly why the URL is missing, instead of inferring it from an absence — which is the difference between a site that renders a deliberate placeholder and one that reports a broken image.

Two wire contract changes, both on `inlinedAssetSchema`: `url` widens to nullable, and `visibility` is added. The first is the smallest change available — the field stays and its type widens, and a consumer that never uses private assets never sees a null. The second is purely additive.

`_meta.assets` gains nothing. It reports *where* each pointer was resolved, not what the file is, and that is unchanged.

### 6.2 The scope

`assets:private` joins `SCOPES` in `keys/scopes.ts` and joins `DELIVERY_SCOPES` as the second scope a delivery key may hold. It is never granted by default; a key gets it only when someone ticks it.

`SCOPE_MIN_ROLE` maps it to `viewer`, so a signed-in dashboard user satisfies it on any `@RequireScope` route — consistent with how every other scope reconciles with roles, and with the fact that a project member can already see private assets on the Media page.

The default matters more than the mechanism. The codebase is explicit that a delivery key is public — *"embedded in a website or an app, where anyone can read it out of a bundle"* — so a design where any delivery key resolves private assets would make `private` mean little more than the 128 random bits of the id already mean. Off by default means the guarantee is real, and a gated site that genuinely needs private images opts one key in deliberately.

### 6.3 The cache key

`DeliveryCacheService.contentKey` is today:

```
q:c:{projectId}:{envId}:{key}:{locale}:{depth}
```

Nothing in it describes the caller, because until now nothing about a content answer depended on the caller. A signed URL baked into a cached payload does: two delivery keys for the same environment, one with `assets:private` and one without, would share an entry, and whichever missed first would populate it for both. An unscoped key would be handed signed URLs.

A trailing segment separates them:

```
q:c:{projectId}:{envId}:{key}:{locale}:{depth}:{0|1}
```

`1` when the answer was resolved with `signPrivateAssets` set — the same flag §6.1 puts on `ResolveContext`, so the cache key and the payload can never disagree about which answer was built. Appended at the end rather than inserted, so all three purge patterns — `q:c:{projectId}:*`, `q:c:{projectId}:{envId}:*` and `q:c:{projectId}:{envId}:{key}:*` — still match by prefix and invalidation is untouched. `invalidateReferrers`, which names keys rather than scanning for them, gains the two spellings per key it would otherwise miss.

The HTTP layer already handles its half: content answers carry `Vary: Authorization`, so a shared cache will not hand one key's answer to another's reader.

**Listing entries need nothing.** They are keyed by the environment's generation rather than by pattern, and `DeliveryCacheService` already records why that is safe here: *"a listing carries no bodies and so carries no assets"*. Only content entries inline anything.

This doubles the worst-case entry count for an environment that has keys of both kinds. An environment with no `assets:private` key writes only `:0` entries and is unaffected.

## 7. Management API

### 7.1 Upload

The multipart body gains an optional text part:

```
visibility: "public" | "private"     // absent is "public"
```

`public` by default because that is exactly today's behaviour, and any other default silently changes what existing API and CLI callers get without their asking for it. A file that must be private is an explicit act.

Documented on the route alongside `alt`, and read by `readUpload` the same way.

### 7.2 Patch

`patchAssetSchema` gains `visibility: z.enum(['public', 'private']).optional()`. Both directions are allowed.

Flipping public → private takes effect at the origin immediately: the unsigned URL stops working on the next request. It cannot reach copies already cached. A public asset has been served for a year with `immutable`, so a CDN edge or a browser that already holds those bytes may go on serving them for up to twelve months, and nothing this API does can recall them.

That is stated rather than engineered around. The alternative — dropping public assets from a year of immutable caching to something retractable — would make every public image on every site pay a permanent bandwidth and latency cost for a rare corrective action, and the delivery design is built around that year. The dashboard says so at the moment of the flip (§9), and truly sensitive files are uploaded private from the start.

Flipping private → public is immediate and complete: the plain URL begins working, and outstanding signed URLs keep working, because a signed URL for a public asset is just a public URL with two ignored parameters.

### 7.3 Views and listing

`AssetView` and `assetViewSchema` gain `visibility: 'public' | 'private'`. `AssetRow` gains it so the view functions can read it.

The listing gains `?visibility=public|private`, validated in `listAssetsQuerySchema`, absent meaning both. It composes with `q` and `mime` as those compose with each other, and is backed by the index from §3.

### 7.4 Dedup keeps its promise

Uploading bytes already present in the project answers 200 with the existing asset and, in the route's own words, *"nothing about it changes"*. Uploading a file as `private` whose bytes are already in the project as a public asset therefore returns that public asset, unchanged and public.

This is the documented behaviour, not a special case. The dedup key is `(projectId, sha256)` and the bytes are the identity; making the upload's `visibility` win would let any editor silently retract a file another editor published, by uploading a copy of it. The 200 response carries `visibility: "public"`, so a caller that cares is told the truth and can `PATCH` if that is what it meant.

> **Superseded in part, 2026-09-18** (`docs/reviews/2026-09-17-cms-next-iteration.md` §1). The half of the argument that stands is the one that matters: the existing asset is **never** flipped, and a `private` upload of public bytes creates no second row. What does not stand is the last sentence. "The caller is told the truth in the body" is a promise kept to nobody: a 200 is a success, the dashboard's upload queue read it as one, and the file went on being public while the person who asked for private believed otherwise. An upload that *names* a visibility and meets the other one is now **409 `visibility_mismatch`**, carrying `requestedVisibility` and the existing `AssetView`, so the caller chooses: take the file as it is, or open it and change its visibility deliberately. An upload that names no visibility still gets the 200 described above, for the compatibility reason this section gives.

### 7.5 The dashboard's own previews

`AssetsService` builds `AssetView.url` through `AssetUrls`. For a private asset it builds a **signed** one.

The management caller has already passed `ActorGuard` and `ProjectRoleGuard` — a session with a project role, or a key with one — so it may see the asset; the signed URL is what lets the browser's `<img>`, which carries no such proof, actually fetch it. Without this the Media grid would show broken images for exactly the files this feature adds.

The same applies to `assets.upload`'s 201, `assets.get`, and every item of `assets.list`.

## 8. Configuration

One new variable, optional:

```
# Overrides the key derived from SESSION_SECRET for signing private asset URLs.
# Rotating it invalidates every outstanding signed URL at once, without
# logging anyone out. Leave unset to derive.
ASSET_SIGNING_SECRET=
```

`z.string().min(32, 'must be at least 32 characters').optional()`, mirroring `SESSION_SECRET`'s own bound. Added to `.env.example` — which `env-example.spec.ts` requires to name every variable — and to the Helm chart's values and secret template beside `SESSION_SECRET`.

`AssetConfig` gains `signingSecret: string | null`.

No other variable changes. `ASSET_PUBLIC_URL` keeps its meaning; §5.3's note about private bytes bypassing the CDN goes in the deployment notes beside it.

## 9. Dashboard

- **Upload panel.** A public/private toggle above the drop zone, defaulting to public, applied to every file in the batch. The queue (`use-upload-queue.ts`) carries the choice through to each request. Per-file override was considered and dropped as YAGNI: a batch is almost always one kind of thing, and the details form can correct any file afterwards.
- **Asset details form** (`asset-details-form.tsx`). A visibility control beside name and alt. Switching a public asset to private shows the §7.2 caveat inline before it is saved, in plain words: the link stops working now, but copies already cached by a CDN or a browser may stay readable for up to a year — upload a file private from the start if that matters.
- **Tile and table** (`asset-tile.tsx`, `asset-table.tsx`). A small `Private` badge. Nothing on a public asset: public is the norm and a badge on every row is noise.
- **Media page.** A visibility filter beside the type filter, backed by §7.3.
- **Asset picker and the editor's insert button.** A private asset is pickable and shows its badge — an author choosing an image for a gated page is the case this feature exists for.
- **The empty state.** It currently reads *"Every uploaded file is public to anyone with its link."* That sentence is now false and is replaced by one that says files are public by default and can be made private.
- **Previews work throughout**, because `AssetView.url` is signed for private assets (§7.5); nothing in the dashboard builds an asset URL itself.

## 10. What `private` means, and what it does not

Stated once, plainly, because the v1 design's §10 was careful to do the same about the opposite claim.

**It does mean:** the bytes are not readable from the open internet by anyone holding only the URL's path. An unsigned request is a 404. A delivery key embedded in a website's bundle resolves nothing private unless someone deliberately granted it `assets:private`. The bucket is private, no presigned store URL is ever issued, and every byte is proxied by the API.

**It does not mean:** a signed URL is a bearer credential for the window it names. Anyone who obtains one — from a shared screenshot, a referrer header, a proxy log, a browser history — may read that asset until it expires, up to twelve hours later. There is no per-reader identity in the token and no revocation short of flipping the asset or rotating the key.

**It does not mean** a public asset can be recalled. §7.2 is the whole of that story.

**It does not mean** per-user authorisation. Quillet has no notion of a site's end users; a consuming application that needs "this reader may see this file and that one may not" must resolve the asset server-side with a scoped key and proxy the bytes itself, which is the `core-v2` pattern and is the right place for a decision only that application can make.

## 11. Testing

**Unit.**
- `asset-signer.spec.ts`: two mints inside one window are byte-identical; mints either side of a boundary differ; a token's life is always between six and twelve hours; a tampered `sig`, a tampered `exp`, a token for another asset and a token for another project all fail; an expired token fails; verification is `timingSafeEqual`; the derived key differs from `SESSION_SECRET` itself; `ASSET_SIGNING_SECRET` overrides it.
- `asset-views.spec.ts` (new; `views.e2e-spec.ts` is unrelated): `toInlinedAsset` nulls the URL when told to and keeps every other field.
- `config.spec.ts`: the new variable's bound; `env-example.spec.ts` picks it up.

**API e2e** (`assets-private.e2e-spec.ts`, new, beside the existing `assets-delivery.e2e-spec.ts`).
- Upload private → the plain URL is 404 with `no-store` → the signed URL from the upload response is 200 → a tampered `sig` is 404 → an `exp` in the past is 404 → `HEAD` agrees with `GET` on all of them.
- A signed URL with `?w=640&f=webp` serves the variant; the signature is not invalidated by the query.
- The private answer carries `private, max-age=…`, no `immutable`, and a `max-age` that does not outlive `exp`.
- Delivery inlines a signed URL for a key with `assets:private` and `url: null` for one without, with every other field present in both.
- The inlined payload carries `visibility` on public and private assets alike, and carries it for the unscoped caller too — `visibility: "private"` beside `url: null`.
- The inlined payload carries `width`/`height` for an image and nulls for a PDF, and `id` matches the pointer, so §6.1.1's three guarantees are asserted together.
- **The cache separation:** a scoped key populates the cache, an unscoped key for the same document and locale gets `url: null` rather than the scoped key's payload, and the reverse order also holds.
- A public → private flip makes the plain URL 404 on the next request; private → public makes it 200; a signed URL survives the second flip.
- Dedup: uploading the bytes of a public asset as `private` returns 200 with the existing asset still `public`.
- Listing filters by visibility and composes with `q` and `mime`.

**Dashboard** (Vitest + Testing Library, MSW handlers extended).
- The upload toggle sends `visibility` for every file in a batch.
- The badge renders for private and not for public.
- The flip warning appears on public → private and not on private → public.
- The filter round-trips into the query.

## 12. Slices

One slice. The API and the dashboard are small enough here to land together, and splitting them would mean shipping an API that can make a file unreadable with no UI to see that it happened.

Order within it: schema and signer, then the bytes route, then delivery and the cache key, then the management API, then the dashboard, tests alongside each per the project's TDD practice.

## 13. Not in this design

- **Per-project default visibility.** The default is global and it is `public` (§7.1). A project-level override is the natural next step and needs a project setting, its UI and a second place the answer comes from; none of that is needed to answer the ticket.
- **Per-reader authorisation.** §10.
- **A schema-declared privacy level.** An `x-quillet.visibility` keyword letting a file property demand that its slot hold a private file (a gated PDF field) or a public one, gated on write beside `accept` and `maxBytes`. Considered and deferred: the ticket asks for files to *carry* a privacy level, which §6.1.1 does, and constraining the slots that may hold them is a separate feature with its own write-path gate, builder UI and failure messages.
- **Visibility in the stored reference.** `documents.assets[]` keeps bare ids rather than `{ id, visibility }`. Storing it would let a publish-time check ask whether a public page points at a private file without loading the asset rows; nothing asks for that check yet, and a denormalised copy of a mutable field is a second place for it to be wrong.
- **Folder- or tag-level visibility.** Assets have neither folders nor tags; slice 3 deferred both.
- **Revocation of an individual token.** §4.1 — the stateless design trades it away deliberately, and flipping the asset is the control.
- **Shortening public assets' cache lifetime.** §7.2.
- **A separate expiry per asset** (a file that becomes private on a date). Nothing asks for it.

## 14. Verification

1. `ASSET_BACKEND=s3` against MinIO, upload a file with `visibility=private`: `GET /d/v1/{project}/assets/{id}` is 404 with `Cache-Control: no-store`; the `url` from the upload response is 200 with `Cache-Control: private, max-age=…`.
2. That same URL with `?w=640&f=webp` is a 640-pixel WebP.
3. Wait past `exp` (or sign with a past window in a test): 404.
4. A delivery key without `assets:private` resolving a document that points at the file gets `url: null`, `alt` intact and `variants` intact; the same key granted the scope gets a signed URL; neither is served the other's cached payload.
5. The Media page shows the file with a `Private` badge and renders its thumbnail; flipping it to public shows no warning, flipping back shows the caveat.
6. Every existing asset in an upgraded database is still `public` and still served at its unsigned URL.
