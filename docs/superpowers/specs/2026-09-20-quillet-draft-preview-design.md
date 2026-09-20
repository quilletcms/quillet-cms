# Quillet — Draft preview on the website (slice 7) design

Status: drafted 2026-09-20 from the options the user chose (one document and locale per token, fifteen minutes; a new tab on the real site). Extends `2026-09-09-quillet-cms-design.md` (v1), `2026-09-14-quillet-pages-design.md` (§9 named this slice as future work) and `2026-09-12-quillet-webhooks-design.md` (§7.2's URL rules are reused). The feature review's F2 (`docs/reviews/2026-09-15-feature-review.md`) is the brief: a preview URL per environment, short-lived scoped access to drafts without a management credential, the right document and locale opened automatically, "Content preview" and "Website preview" told apart.

## 1. What this adds

An editor presses **Preview on website** in the document editor and a new tab opens on the customer's own site showing the current draft of that document, in that locale, rendered by the site's real code. The tab is a normal page served by the site's delivery key; what makes it a draft is a **preview token** the CMS minted for that one document and locale, valid for fifteen minutes, which delivery accepts on `content` and `list` and answers with the draft instead of the published version. The site keeps the token in a cookie for the length of the preview and tells the reader they are looking at a draft.

Out of scope: an iframe beside the editor; previewing a version other than the current draft; a token for a whole environment; anything in the SDK beyond passing the token; sharing a preview with someone who is not signed in to Quillet (the URL works for fifteen minutes for whoever holds it, and that is the whole feature).

## 2. Concepts

- **Website preview URL** — an address on the customer's site, per environment, that knows how to turn a token into a preview: `https://www.example.com/api/preview`. Set by an owner. The CMS appends `?token=…&key=…&locale=…` and opens it.
- **Preview token** — stateless, signed by the server, scoped to `(project, environment, key, locale, exp)`. It is not a credential for the management API and it does not replace the delivery key: a request needs both the site's delivery key and the token.
- **Draft** — the document's `currentVersionId`, merged with the default locale's current version by the same per-field fallback published reads use. References inline from their drafts; assets resolve as usual.
- **Never cached, never stored** — a preview read bypasses the delivery cache in both directions and answers `Cache-Control: no-store`, exactly as an `at=` read does today.

## 3. Data model

`Environment` gains one field: `previewUrl: string | null` (default `null`). No other collection changes. `EnvironmentView` carries `previewUrl`.

## 4. The token

Format: `qp_<base64url(payload)>.<base64url(signature)>`. Payload is the canonical string `<projectId>.<envId>.<key>.<locale>.<exp>` (ObjectIds as hex, `exp` unix seconds), signature `HMAC-SHA256(k, payload)` with `k = HKDF-SHA256(SESSION_SECRET, info "quillet.preview-token.v1", 32 bytes)` — the asset signer's derivation with its own `info`, so the two keys differ. Lifetime 900 seconds from the mint, not rounded (the asset signer rounds for cache stability; a preview must not be cache-stable). Verification parses strictly, recomputes, compares with `timingSafeEqual`, checks expiry, and computes everything before any short-circuit (no timing oracle). A token is never logged, never stored, and appears in no error message. Verification takes the key from the *middle* of the canonical string rather than splitting it into five fields: a document key may hold a dot (`key.util.ts`'s `SEGMENT`), while the two ObjectIds, the locale and the expiry may not — so two fields from the left and two from the right are unambiguous.

## 5. Management API

```
PATCH /projects/:project/environments/:env            → EnvironmentView   (owner)
POST  /projects/:project/envs/:env/preview-tokens      → 201 PreviewTokenView (editor or owner; users only)
```

- `PATCH` body `{ name?, previewUrl? }`. `previewUrl` is validated as webhooks §7.2 validates a webhook URL (https unless `WEBHOOK_ALLOW_HTTP=1`; no credentials; ≤ 2048; a host that resolves to a private address is refused unless `WEBHOOK_ALLOW_PRIVATE_NETWORKS=1`), with the same sentences, or `null` to clear. 422 `validation_failed`, message `Could not save the environment.` The sentences are `egress-guard.ts`'s own strings, `This host resolves to a private address, which webhooks cannot reach.` included — the word `webhooks` is kept rather than reworded, because one wording of an address rule is what makes it one rule.
- `POST` body `{ key, locale }`; `key` must exist in the environment (draft or published; 404 `No such document.` otherwise), `locale` must be one of the project's. Refused 403 for an API key (`This needs a person: sign in or use a personal token.`) and for a viewer. 422 `_form` `Set a website preview URL for this environment first.` when `previewUrl` is null (message `Could not open the preview.`). Rate limit: 30 a minute per user. Answers `{ token, expiresAt, url }` where `url` is `previewUrl` + `?token=<token>&key=<key>&locale=<locale>` (existing query on the preview URL is kept and appended to). The `PreviewTokenView` is the only view carrying a token; its OpenAPI description says so. The three refusals are ordered preview-URL, locale, key: the `_form` sentence is the one with an instruction attached and is true of the environment whatever document was asked for, while the 404 is about the document. A soft-deleted row is not “in the environment” and gets the 404.

## 6. Delivery

`GET /d/v1/:project/:env/content/:key?preview=<token>` and `GET …/list?preview=<token>`, still behind the delivery key guard.

- The token must verify and name this project and environment; `content` additionally requires its `key` and `locale` to equal the request's (the request's locale after defaulting to the project's default). Otherwise 401 `unauthorized` `The preview token is not valid for this request.` — one sentence for expired, wrong scope and malformed alike. A request with `preview` and `at` together is 422 (`Choose a preview or an instant, not both.`), keyed on `preview`: `at` is the parameter that has always been there, and the one a caller removes is the one they just added. An empty `preview=` is read as no preview at all, exactly as an empty `at=` is — a client assembling a query string from optional values writes it for a value it does not have.
- `list` checks the project and the environment only: a listing is not one document, and a token's key and locale have nothing to compare against. `content` still checks all four, so a token cannot be widened into a reader of the whole environment's bodies.
- `content` answers the draft as §2 defines it, `_meta.preview: true`, `_meta.version` the current version's number, `_meta.publishedAt: null` when the document has never been published. `publishedAt` is that *version*'s instant on both surfaces, as it is on a published read, so a page with unpublished changes previews as `null` too: the version in `_meta.version` is the one that has not gone live, and `_meta.preview` is the flag a client branches on. `refs` inline from the referenced documents' drafts; a referenced key that has no draft resolves as it would today (a broken reference).
- `list` answers every document under the prefix that has a current version, drafts included, with `publishedAt: null` for the unpublished, and `folder`/`folders` from the current `_index` drafts. Bodies are never in a listing.
- Both bypass `DeliveryCacheService` (no read, no write), answer `Cache-Control: no-store` and no `ETag`, and are excluded from the delivery cache's invalidation bookkeeping. The rate limit applies as usual. A preview answers no `ETag` at all, where an `at=` read still answers one: an instant is immutable and worth revalidating, a draft is not — and no tag is also what makes "never a 304" true, including for the `If-None-Match: *` Express would otherwise call fresh.
- A delivery key holding `assets:private` signs private assets in a preview exactly as in a published read.

## 7. Dashboard

- **Settings › Environments**: each row gains **Edit** (owner) opening a dialog with `Name` and `Website preview URL` (Help: `Where the site turns a preview token into a page, such as https://www.example.com/api/preview.`), 422 sentences under the field.
- **Document editor**: a **Preview on website** button beside the publish controls. Enabled when the environment has a preview URL; otherwise disabled with the tooltip `Set a website preview URL in Settings › Environments.` On press the dashboard opens a tab synchronously, mints the token, then navigates the tab to the answered `url`; on failure the tab is closed and the sentence is shown inline. The existing preview pane is labelled **Content preview** wherever it is named, so the two are distinct.
- The msw double implements both routes with the same envelopes.

## 8. Security

The token grants, for fifteen minutes, a read of one draft and the drafts it references, plus draft metadata in listings of that environment — to anyone holding both the site's delivery key and the token, which in practice is the site's server. Sharing the preview URL shares that much and no more. The token is not accepted by any management route. Minting is limited to editors and owners, never keys, and rate limited. The preview URL is checked like a webhook URL so an owner cannot point the CMS at a private address; the CMS never requests it itself (the browser does), so the check is defence in depth.

## 9. Testing

- Unit: token sign/verify vectors, expiry, tamper, wrong `info` (an asset signature does not verify as a preview token); URL rules on `previewUrl`.
- API e2e: mint as editor (201) and owner; viewer 403; API key 403; no preview URL 422; unknown key 404; delivery `content` with a token serves the draft and `_meta.preview`; the same token on another key 401; expired 401; `list` includes the draft and hides it without a token; cache untouched (a published read before and after a preview read answers the same `ETag`); `no-store` header; `preview` with `at` 422; refs inlined from drafts.
- Dashboard: the environment edit dialog, the button's enabled/disabled states, the mint-and-navigate flow with the double; an e2e that mints against the real API and asserts the opened URL's shape.
- Consumer: the documentation site's smoke (its own repository) mints a token, follows the site's redirect and sees an unpublished marker — the README's `## Previewing drafts on your site` section is the reference that smoke is written against.

## 10. Configuration

Nothing new. `SESSION_SECRET` derives the key; `WEBHOOK_ALLOW_HTTP` and `WEBHOOK_ALLOW_PRIVATE_NETWORKS` govern the preview URL as they govern webhook URLs.

## 11. Success criteria

1. An editor opens a draft on the real site with one press and no key copying.
2. A visitor without the token sees only published content; a preview read leaves no trace in the delivery cache.
3. The token stops working after fifteen minutes and never works for another document, locale, environment or project.
4. `feature-status.md` gains a "Website preview" row, `implemented` for API and dashboard, and the pages design's §9 bullet points here.

## 12. Confirmed at implementation

Built to `docs/superpowers/plans/2026-09-20-quillet-draft-preview.md`, with the rulings made on the way:

- The URL sentences are `egress-guard.ts`'s own strings, `This host resolves to a private address, which webhooks cannot reach.` included: one wording of an address rule is what makes it one rule (§5).
- Verification takes the key from the *middle* of the canonical string rather than splitting it into five fields, because a document key may hold a dot (§4).
- `PreviewCoreModule` holds the signer alone, so `DeliveryModule` can check a token without gaining `AuthModule` — the property `delivery.module.ts` exists to protect (§6).
- The mint route's refusals are ordered preview-URL, locale, key: the `_form` sentence is the one with an instruction attached and is true of the environment whatever document was asked for (§5). A soft-deleted row is not in the environment and gets the 404.
- "People only" is a check in the handler, not a guard: `ProjectRoleGuard` answers whether a caller may work on the project, and a CLI key with `content:write` may (§5, §8).
- The budget is per *credential* (`actorBudget`), so a personal access token spends its own thirty rather than its owner's (§5).
- `list` checks the project and the environment only; `content` checks all four. A listing has no single key to compare a scope against, and the token still cannot be widened into a reader of another environment (§6).
- A preview answers **no `ETag`** where an `at=` read still answers one, and therefore never a 304: an instant is immutable and worth revalidating, a draft is not (§2, §6).
- `_meta.preview` is an optional `true` rather than a `boolean`, and `_meta.publishedAt` became nullable: a published answer's shape, hash and ETag did not move, which is what makes "the cache is untouched" checkable (§6, §9).
- `DeliveryItemView.publishedAt` became nullable for the same reason, and `toItemView`'s `createdAt` fallback went with it — it existed only to keep a type honest that is now honest (§6).
- The 422 for `preview` and `at` together is keyed on `preview`: `at` is the parameter that was always there, and the one a caller removes is the one they just added (§6).
- The dashboard opens the tab inside the click and navigates it when the mint lands; a tab opened after an `await` is a pop-up and is blocked (§7).
- The built-in pane is renamed in three places — the editor toggle, the editor's narrow-layout tab and the builder's tab. `markdown-editor.tsx`'s own Preview tab is left alone: it is one field's rendered Markdown, not a page (§7).
- Below 1025 px the button's words are `sr-only` and its tooltip carries them: a sixth worded control overflowed the editor's fixed top bar at that width, and the accessible name stays **Preview on website** because that is what the spec names and what every test looks it up by (§7).
- The msw double checks the scheme, the userinfo, the length and the literal private hosts of a preview URL and not the DNS half, because a guess there would refuse URLs the real API accepts; the address rule is proved against the real API in `environments.e2e-spec.ts` (§9).
- The schema a preview is merged under is the **published** one: the body is the draft, but `sharedPaths` is read in `published` mode as it is on every delivery read, so a schema change still in draft is not reflected in a preview's per-field locale merge (§6). Naming it here rather than fixing it: previewing a drafted schema is a slice of its own, and the README's "Not in this slice" says so to the customer.
