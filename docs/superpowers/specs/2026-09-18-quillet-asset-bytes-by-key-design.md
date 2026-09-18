# Quillet — A delivery key opens a private file's bytes

Status: designed 2026-09-18, bounded. Extends the private-assets design (`2026-09-14-quillet-private-assets-design.md`, §5) and changes nothing else in it. Requested by the JavaScript SDK design (`quillet-js/docs/superpowers/specs/2026-09-18-quillet-js-sdk-design.md`, §5.4), whose site-side proxy holds a delivery key and no token.

## 1. The gap

`GET /d/v1/:project/assets/:id` serves a `private` file only to a caller presenting the `exp` and `sig` this API mints, and it mints them in exactly one place: when delivery inlines the asset into a resolved document for a key that holds `assets:private`. A server that proxies private files to its readers — the SDK's `createAssetHandler`, so the browser never sees Quillet's host or a token — receives `/media/<id>` from the browser and has nothing to present but the key. A proxy URL that carried the token would expire with it, six to twelve hours after the page that embedded it was rendered, which is exactly the dead-link failure the private-assets design spends §4.2 avoiding.

## 2. The change

The bytes route gains one alternative way to open a private file: HTTP basic auth with a `delivery` key, of the same project, holding `assets:private`. Everything a valid token opens, the key opens, and nothing more.

```
if (asset.visibility !== 'public') {
  expiry = this.signer.verify(projectId, id, req.query.exp, req.query.sig)
  if (expiry === null) expiry = await this.keyOpens(req, asset)   // new
  if (expiry === null) { no-store; 404 }
}
```

`keyOpens` reads `Authorization` with the existing `basicCredentials`, verifies the pair with `KeysService.verify`, and answers an expiry — the same shape a token gives, so the rest of `serve` does not change — when all of these hold: the key is `kind: 'delivery'`, `key.projectId` equals the asset's, and `key.scopes` includes `assets:private`. Otherwise `null`. The environment binding of the key is not checked: assets are project-wide, the route is not environment-addressed, and the scope is the thing that says "this key may see private files".

The expiry a key answers is `now + KEY_WINDOW` with `KEY_WINDOW` = 300 seconds. It exists only to feed `privateCacheControl`, which the answer is served with unchanged: `Cache-Control: private, max-age=300`. A browser or a proxy's own cache may hold the bytes for five minutes, the same posture a token-opened answer has near the end of its window, and revocation of the key is felt within that.

Public files are untouched: keyless, immutable, a year. A key on a public file is ignored, as `exp` and `sig` are today.

## 3. What is refused, and how

Every refusal is the same `no-store` 404 an unknown id gets, for the reason §5.2 of the private-assets design gives: a distinct answer would tell a caller who guessed 128 random bits that the id is real. Specifically 404, not 401 or 403, for: no `Authorization`; a malformed header; a pair that does not verify; a `cli` key; a delivery key of another project; a delivery key without `assets:private`; a revoked or expired key (`verify` already answers `null` for those). Nothing is logged for a refused key above `debug`, as nothing is for a refused token.

`HEAD` verifies identically — it shares `serve` — so it cannot be used to confirm a private file exists.

## 4. Why the guards do not change

`AssetDeliveryController` is deliberately outside `DeliveryKeyGuard`: an `<img>` sends no key, so the route cannot require one, and the guard's answers (401, 403 with `NOT_FOR_THIS_SURFACE`) are the wrong answers here. Putting the check inside `serve`, beside the token check, keeps the route's one posture — a status and nothing about storage — and keeps the guard's contract ("the only way onto `/d/v1/:project/:env`") true.

`DeliveryRateLimitGuard` is not applied either: the route is not rate limited today, and a key-opened read is a proxy's server, not an anonymous browser. Left as it is.

## 5. Wire contract

The route's description gains one sentence: *"A `delivery` key of the project holding `assets:private`, sent as HTTP basic auth, opens a private file as a token does; the answer is `private, max-age=300`."* `auth` stays `[]` — the key is optional and the route is documented as keyless — and `openapi.json` is regenerated. No new status, header or schema.

## 6. Tests

In `apps/api/test/assets-delivery.e2e-spec.ts`, beside the existing private-file cases, with a private asset uploaded through the management API:

- A delivery key with `assets:private`, as basic auth and no `exp`/`sig`: 200 with the bytes, `Cache-Control: private, max-age=300`, the strong `ETag`, `Accept-Ranges`; `HEAD` answers the headers and no body; a `Range` is honoured with 206; `If-None-Match` answers 304.
- The same key on a public file: 200 with the public headers, unchanged.
- Each of these answers the uncached 404, byte for byte the one an unknown id gets: no header; garbage header; a wrong secret; a `cli` key with every scope; a delivery key of another project with `assets:private`; a delivery key of this project without it; the key after it is revoked.
- A valid token and an invalid key together: 200 (the token is checked first). An invalid token and a valid key: 200 (the key is the fallback).

`apps/api/src/delivery/asset-delivery.controller.ts` gains `keyOpens` and the constant; `KeysService` is injected. Nothing else changes.

## 7. Decisions

| Decision | Chosen | Rejected | Why |
|---|---|---|---|
| Where the check lives | Inside `serve`, beside the token | A guard on the controller | The route must stay keyless for `<img>`; the guard's 401/403 are the wrong answers on a route whose every failure is a 404 |
| What the key must hold | `delivery` kind, same project, `assets:private` | Any delivery key of the project | Off-by-default privacy is the whole point of the scope (§6.2 of the private-assets design) |
| Environment binding | Not checked | Required to match some environment | Assets are project-wide and the route names no environment |
| Cache answer | `private, max-age=300` via a synthetic expiry | `no-store` | `serve` already has one private posture; a proxy's own cache and a browser may hold five minutes, and revocation lands within that |
| Refusal | Same uncached 404 | 401 or 403 | An oracle for private ids is what §5.2 exists to prevent |
