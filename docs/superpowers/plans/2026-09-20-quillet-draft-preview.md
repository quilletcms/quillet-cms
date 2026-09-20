# Quillet Draft Preview — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything in `docs/superpowers/specs/2026-09-20-quillet-draft-preview-design.md`, both halves: a `previewUrl` per environment with a `PATCH` that validates it by the webhook URL rules, a stateless `qp_…` preview token signed with a key derived from `SESSION_SECRET` under its own HKDF `info` and good for fifteen minutes, a mint route editors and owners may call but keys may not, `preview=<token>` on the two delivery reads answering the **draft** — the document's `currentVersionId` merged with the default locale's current version, references inlined from *their* drafts, `_meta.preview: true`, a listing that includes documents that have never been published — bypassing the delivery cache in both directions and answering `Cache-Control: no-store`; and in the dashboard an environment **Edit** dialog carrying the URL, a **Preview on website** button beside the publish controls that opens a tab, mints and navigates, and the existing pane relabelled **Content preview** so the two are told apart.

**Architecture:** One new API module pair, mirroring the webhooks split so nothing gains a cycle. `PreviewCoreModule` owns `PreviewTokenSigner` and imports nothing but `ConfigModule`; `DeliveryModule` and `PreviewModule` both import it, and `DeliveryModule` therefore stays free of `AuthModule` exactly as it is today. `PreviewModule` owns the mint route and imports `ProjectsModule` (for `ProjectRoleGuard`, `EnvironmentParamGuard`, `EnvironmentsService` and the re-exported `Document` model) and `AuthModule` (for `ActorGuard`). `previewUrl` is a field on the existing `Environment` row, so `EnvironmentsController` gains a `PATCH` beside its `GET`/`DELETE` and validates the URL through the webhooks module's own `checkWebhookUrl` + `WebhookHttpClient.resolveForSave` — `ProjectsModule` already imports `WebhooksCoreModule`, which already exports the client. Delivery reads a draft through the resolver it already has: `ResolverService.resolve` gains a `source: ReadSource` argument, `PublishingService` gains `currentVersionByKey` beside `versionAtByKey`, and `DeliveryQueryService.published` gains a current-version twin — the locale merge, the reference inlining, the asset inlining, the schema binding and the folder tree are untouched, which is what makes a preview the same page the reader will get.

**Tech Stack:** NestJS 12 (Express 5), Mongoose 9, zod 4, Jest 30 + supertest (existing harness: `test/helpers/factory.ts`, `withTestApp`, one shared mongod, Redis db per worker on 6381), Node 26, TypeScript 6.0.3. Dashboard: Vite 8 + React 19 + TanStack Router/Query 5 + Tailwind 4 + shadcn (Radix) + react-hook-form + zod 4; Vitest + Testing Library + msw 2; Playwright + `@axe-core/playwright`. **No new dependency in either app.** The signing is `node:crypto` (`hkdfSync`, `createHmac`, `timingSafeEqual`), the URL rules are `apps/api/src/webhooks/egress-guard.ts`, the tooltip is `src/components/ui/tooltip.tsx`, the dialog and the form machinery are `src/components/ui/dialog.tsx`, `components/form/{api-form,field,use-api-form}`.

**Spec:** `docs/superpowers/specs/2026-09-20-quillet-draft-preview-design.md` (binding, every section). It extends `2026-09-09-quillet-cms-design.md` (v1), `2026-09-14-quillet-pages-design.md` (§9 named this slice and is amended by Task 7) and `2026-09-12-quillet-webhooks-design.md` (§7.2's URL rules are *reused*, not restated). The feature review's F2 (`docs/reviews/2026-09-15-feature-review.md`) is the brief. Rulings from earlier plans apply — in particular: 422 `fields` use dotted request paths and `_form` for the body as a whole; every response carries `x-request-id`; one machine code per envelope; `ConfirmDialog` leaves error display to the caller and takes an `error` prop (dashboard rulings R13/R28); owner-only UI is hidden only on a *known* non-owner (R31); a hint that gates an action is also visible inside the open dialog (components-dashboard R18(c)). **This plan runs on `feat/draft-preview`, cut from `feat/webhooks`**, which holds the merged-in-local webhooks work: `apps/api/src/webhooks/**` including `egress-guard.ts`'s `checkWebhookUrl` and its sentences, and the dashboard's Settings › Webhooks.

## Global Constraints

- **Repo/branch:** `~/projects/Quillet/quillet-cms`, branch `feat/draft-preview` (already checked out), based on `feat/webhooks`. **Never push.** Merge locally when the final review is clean (standing authorisation).
- **Node 26.** Every command runs after `source ~/.nvm/nvm.sh && nvm use 26`. `docker compose up -d` for Mongo (replica set on 27017), Redis (**6381**) and MinIO (9002).
- **An API dev server is already running in this checkout on port 3000.** Do not stop it and do not start a second one. The Jest harness boots its own app in-process and needs no port; the Playwright suite starts its own servers and is the one command that needs :3000 free — the step that runs it says so and says what to do.
- **No new dependency.** If one were ever unavoidable, its version is checked with `npm view <pkg> version` in the same step and pinned as `^<that version>` — never a remembered number.
- **Suites:** `npm test -w apps/api`, `npm test -w apps/dashboard`, `npm run lint` (root; includes `format:check`). **Never two Jest runs at once** — each worker owns a Redis database and a parallel run would flush another's. `npm run openapi` regenerates `openapi.json`, which is **committed with every contract change** (the drift test is byte-for-byte); `npm run api:types` regenerates `apps/dashboard/src/api/schema.d.ts` in the task that first needs it.
- **The token format and lifetime, verbatim from spec §4:**
  > Format: `qp_<base64url(payload)>.<base64url(signature)>`. Payload is the canonical string `<projectId>.<envId>.<key>.<locale>.<exp>` (ObjectIds as hex, `exp` unix seconds), signature `HMAC-SHA256(k, payload)` with `k = HKDF-SHA256(SESSION_SECRET, info "quillet.preview-token.v1", 32 bytes)` — the asset signer's derivation with its own `info`, so the two keys differ. Lifetime 900 seconds from the mint, not rounded (the asset signer rounds for cache stability; a preview must not be cache-stable). Verification parses strictly, recomputes, compares with `timingSafeEqual`, checks expiry, and computes everything before any short-circuit (no timing oracle). A token is never logged, never stored, and appears in no error message.
- **The sentences of §5, verbatim** (these are the copy; not a paraphrase, not an improvement):
  - `PATCH` body `{ name?, previewUrl? }`. `previewUrl` is validated as webhooks §7.2 validates a webhook URL (https unless `WEBHOOK_ALLOW_HTTP=1`; no credentials; ≤ 2048; a host that resolves to a private address is refused unless `WEBHOOK_ALLOW_PRIVATE_NETWORKS=1`), **with the same sentences**, or `null` to clear. 422 `validation_failed`, message `Could not save the environment.`
  - `POST` body `{ key, locale }`; `key` must exist in the environment (draft or published; 404 `No such document.` otherwise), `locale` must be one of the project's. Refused 403 for an API key (`This needs a person: sign in or use a personal token.`) and for a viewer. 422 `_form` `Set a website preview URL for this environment first.` when `previewUrl` is null (message `Could not open the preview.`). Rate limit: 30 a minute per user. Answers `{ token, expiresAt, url }` where `url` is `previewUrl` + `?token=<token>&key=<key>&locale=<locale>` (existing query on the preview URL is kept and appended to). The `PreviewTokenView` is the only view carrying a token; its OpenAPI description says so.
- **The sentences of §6, verbatim:**
  - The token must verify and name this project and environment; `content` additionally requires its `key` and `locale` to equal the request's (the request's locale after defaulting to the project's default). Otherwise 401 `unauthorized` `The preview token is not valid for this request.` — **one sentence for expired, wrong scope and malformed alike**. A request with `preview` and `at` together is 422 (`Choose a preview or an instant, not both.`).
  - `content` answers the draft as §2 defines it, `_meta.preview: true`, `_meta.version` the current version's number, `_meta.publishedAt: null` when the document has never been published. `refs` inline from the referenced documents' drafts; a referenced key that has no draft resolves as it would today (a broken reference).
  - `list` answers every document under the prefix that has a current version, drafts included, with `publishedAt: null` for the unpublished, and `folder`/`folders` from the current `_index` drafts. Bodies are never in a listing.
  - Both bypass `DeliveryCacheService` (no read, no write), answer `Cache-Control: no-store` and no `ETag`, and are excluded from the delivery cache's invalidation bookkeeping. The rate limit applies as usual.
  - A delivery key holding `assets:private` signs private assets in a preview exactly as in a published read.
- **The cache-bypass rule.** A preview read takes the `at=` bypass exactly: `produce()` is called directly rather than through `this.cache.remember`, so nothing is read from Redis and nothing is written to it; no cache key is ever computed for a preview; the answer carries `Cache-Control: no-store` and **no `ETag`** (an `at=` read still carries one, a preview does not — a draft that changes twice a second has nothing stable to revalidate against); a preview never answers 304; and no preview read touches invalidation bookkeeping, because it never wrote an entry there is anything to retire. The proof is an e2e: a published read before and after a preview read answers the **same `ETag`**.
- **The "users only" mint rule.** The mint route is `@RequireRole('editor')` *and* refuses any actor that is not a person: `req.actor.kind !== 'user'` is 403 `This needs a person: sign in or use a personal token.` The check is written the way `projects.controller.ts:293`'s `userIdOf` is written — narrowing the actor rather than trusting a guard to have done it — and is in the handler rather than the guard, because `ProjectRoleGuard` answers "is this caller allowed near the project" and a CLI key with `content:write` genuinely is. A personal access token is a `user` actor and passes, which is why the sentence says "sign in **or use a personal token**".
- **Spec paragraphs are amended in the same commit as the code they describe.** A ruling made while implementing a task is written into `docs/superpowers/specs/2026-09-20-quillet-draft-preview-design.md` (and into `2026-09-14-quillet-pages-design.md` §9 where it is that spec's sentence) in that task's own commit; Task 7 gathers them into a closing "Confirmed at implementation" section rather than making them there.
- **Error envelopes:** 422 `{ error: 'validation_failed', message, fields }`, `fields` keyed by dotted request path (`name`, `previewUrl`, `key`, `locale`, `preview`, `_form`); 404 `{ error: 'not_found', message }`; 401 `{ error: 'unauthorized', message }`; 403 `{ error: 'forbidden', message }`; 429 `{ error: 'rate_limited', message: 'Too many attempts. Try again in a minute.' }` with `Retry-After`.
- **A token is never logged, never stored and appears in no error message.** No `Logger` call in this slice takes the token, the URL it was composed into, or any substring of either; no Mongo row holds one; the 401 sentence is the same for expired, wrong-scope and malformed, and carries no detail. A dashboard failure banner shows the API's sentence, never the token.
- **Reading the code in this plan:** a snippet that edits an existing file quotes the lines that change. Where `…` appears inside such a snippet it marks lines that are **unchanged and stay exactly as they are today** — it is never a gap to fill in and never an instruction to write something new. Every line this plan asks for is written out.
- **Prettier** `{ semi: false, singleQuote: true, printWidth: 100, trailingComma: 'all' }` as configured; comment voice matches the surrounding code (short "why" docblocks, not "what" restated). `npm run format:check` covers `**/*.md`, so this plan file is formatted too.
- **Commits:** conventional prefix, imperative subject, a why-body. **No AI/Claude attribution, no `Co-Authored-By`, no session trailers — ever.**

---

## File Structure

```
apps/api/src/preview/
  preview-core.module.ts        PreviewTokenSigner only; imports ConfigModule and nothing else, so
                                DeliveryModule can import it without gaining AuthModule
  preview-token.ts              PreviewTokenSigner: mint(), verify(), PreviewScope, PREVIEW_TOKEN_TTL_SECONDS,
                                PREVIEW_TOKEN_PREFIX, HKDF_INFO
  preview.module.ts             PreviewController, PreviewService, PreviewMintRateLimitGuard;
                                imports AuthModule, ProjectsModule, PreviewCoreModule
  preview.controller.ts         POST /api/v1/projects/:project/envs/:env/preview-tokens
  preview.service.ts            mint(): the previewUrl check, the key check, the token, the url
  inputs.ts                     mintPreviewTokenSchema, COULD_NOT_OPEN, NO_SUCH_DOCUMENT,
                                NEEDS_A_PERSON, NO_PREVIEW_URL
  preview-rate-limit.guard.ts   PreviewMintRateLimitGuard = RateLimitGuard.with(30/min per actor)
  views.ts / views.schema.ts    PreviewTokenView, previewTokenViewSchema
apps/api/src/environments/
  schemas/environment.schema.ts + previewUrl: string | null (default null)
  preview-url.ts                previewUrlInput (zod), COULD_NOT_SAVE_ENVIRONMENT
  environments.controller.ts    + PATCH :env (owner)
  environments.service.ts       + patch(); checkPreviewUrl() through checkWebhookUrl + resolveForSave
  views.ts / views.schema.ts    + previewUrl on EnvironmentView
apps/api/src/delivery/
  inputs.ts                     + preview on both query schemas; ContentQuery.preview / ListQuery.preview;
                                BOTH_PREVIEW_AND_AT
  http-cache.ts                 withCacheHeaders(req, res, hash, mode: CacheMode); CacheMode =
                                'live' | 'pinned' | 'preview'; PREVIEW = 'no-store', no ETag, never 304
  delivery.controller.ts        + previewScopeOf(): verifies the token, 401s; cache bypass; no-store
  delivery-query.service.ts     + source on list(); current() beside published()
  views.ts / views.schema.ts    DeliveryItemView.publishedAt nullable
apps/api/src/documents/
  publishing.service.ts         + currentVersionByKey()
  resolver.service.ts           + ReadSource; resolve(ctx, key, locale, at, depth, source);
                                InlineSession.source; _meta.preview; _meta.publishedAt nullable
  resolved.ts                   ResolvedMeta.publishedAt: string | null; preview?: true
apps/api/src/openapi/
  components.ts                 + PreviewTokenView
  tags.ts                       environments' description amended
apps/api/src/app.module.ts      + PreviewCoreModule, PreviewModule
apps/api/src/delivery/delivery.module.ts   + PreviewCoreModule
apps/api/test/
  preview-token.spec.ts         NEW — the §9 unit vectors
  preview-mint.e2e-spec.ts      NEW — the mint route, its roles, its 404/422/429
  delivery-preview.e2e-spec.ts  NEW — every §9 delivery case, including "cache untouched"
  environments.e2e-spec.ts      + PATCH cases and the URL rules
  helpers/factory.ts            + previewTokens() client, DeliveryContentQuery.preview, DeliveryListQuery.preview
  openapi.spec.ts               + the new path in ROUTES
  views.e2e-spec.ts             + PreviewTokenView, EnvironmentView with previewUrl
  resolver.spec.ts              the 6-argument resolve()
openapi.json                    regenerated
apps/dashboard/src/
  api/schema.d.ts               regenerated
  api/keys.ts                   (unchanged — previewUrl rides the existing environment keys)
  api/hooks/environments.ts     + useUpdateEnvironment
  api/hooks/preview.ts          NEW — useMintPreviewToken
  components/settings/environment-dialog.tsx   NEW — Edit: Name + Website preview URL
  components/settings/environments-panel.tsx   + the Edit button, owner-only
  components/versions/website-preview-button.tsx  NEW — the synchronous open/mint/navigate
  components/editor/document-editor.tsx        + the button; the narrow tab relabelled
  components/editor/editor-toolbar.tsx         PreviewToggle label → Content preview
  components/builder/use-builder-draft.ts      BUILDER_TABS preview label → Content preview
  lib/copy.ts                   + previewUrlHelp, setPreviewUrlFirst, contentPreview
apps/dashboard/test/
  msw/fixtures.ts               + previewUrl on the environment fixtures
  msw/handlers.ts               + PATCH environments/:env, POST envs/:env/preview-tokens
  settings/environments.test.tsx  + the Edit dialog cases
  versions/website-preview.test.tsx  NEW — enabled/disabled, mint-and-navigate, failure
apps/dashboard/e2e/
  website-preview.spec.ts       NEW — mints against the real API and asserts the opened URL's shape
README.md                       + the dashboard paragraph and the consumer paragraph
docs/feature-status.md          + the "Website preview" row
docs/superpowers/specs/2026-09-14-quillet-pages-design.md   §9 bullet amended
docs/superpowers/specs/2026-09-20-quillet-draft-preview-design.md  §12 confirmations
```

---

### Task 1: `previewUrl` on the environment, and `PATCH …/environments/:env`

**Files:**
- Create: `apps/api/src/environments/preview-url.ts`
- Modify: `apps/api/src/environments/schemas/environment.schema.ts`, `environments.service.ts`, `environments.controller.ts`, `views.ts`, `views.schema.ts`; `apps/api/src/openapi/tags.ts`; `apps/api/test/openapi.spec.ts`, `test/views.e2e-spec.ts`, `test/environments.e2e-spec.ts`; `openapi.json`
- Test: `apps/api/test/environments.e2e-spec.ts`, `test/views.e2e-spec.ts`, `test/openapi.spec.ts`

**Interfaces:**
- Consumes: `checkWebhookUrl`, `EgressOptions`, `MAX_URL_LENGTH`, `ENTER_URL`, `HTTPS_ONLY`, `HTTP_OR_HTTPS`, `NO_USERINFO`, `URL_TOO_LONG`, `PRIVATE_ADDRESS`, `UNRESOLVED_HOST` (`webhooks/egress-guard.ts`); `WebhookHttpClient.resolveForSave(host)` (`webhooks/http-client.ts`, already exported by `WebhooksCoreModule`, already imported by `ProjectsModule`); `FieldValidationException`, `zodToFields`; `environmentName` (`environment-key.ts`); `EnvironmentParamGuard`, `environmentOf`; `@RequireRole('owner')`.
- Produces: `Environment.previewUrl: string | null`; `previewUrlInput` (zod, `string | null`); `COULD_NOT_SAVE_ENVIRONMENT = 'Could not save the environment.'`; `EnvironmentsService.patch(environment, { name?, previewUrl? }): Promise<EnvironmentDocument>`; `EnvironmentView.previewUrl: string | null`; operation `environments.update` at `PATCH /api/v1/projects/{project}/environments/{env}`.

- [ ] **Step 1: The failing e2e**

```bash
cd ~/projects/Quillet/quillet-cms && git branch --show-current   # feat/draft-preview
source ~/.nvm/nvm.sh && nvm use 26 && docker compose up -d
```

Append to `apps/api/test/environments.e2e-spec.ts`, inside the existing top-level `describe`:

```ts
  describe('the preview URL', () => {
    it('is null until an owner sets one, and comes back on the view', async () => {
      const before = await request(app.getHttpServer())
        .get(`/api/v1/projects/${slug}/environments`)
        .set('Cookie', cookie)
        .expect(200)
      expect(before.body).toEqual(
        expect.arrayContaining([expect.objectContaining({ key: 'prod', previewUrl: null })]),
      )

      const patched = await request(app.getHttpServer())
        .patch(`/api/v1/projects/${slug}/environments/prod`)
        .set('Cookie', cookie)
        .send({ previewUrl: 'https://www.example.com/api/preview' })
        .expect(200)
      expect(patched.body).toMatchObject({
        key: 'prod',
        previewUrl: 'https://www.example.com/api/preview',
      })

      // And it is readable through the detail route the dialog opens on.
      const detail = await request(app.getHttpServer())
        .get(`/api/v1/projects/${slug}/environments/prod`)
        .set('Cookie', cookie)
        .expect(200)
      expect(detail.body.previewUrl).toBe('https://www.example.com/api/preview')
    })

    it('renames without touching the URL, and clears the URL without touching the name', async () => {
      await request(app.getHttpServer())
        .patch(`/api/v1/projects/${slug}/environments/staging`)
        .set('Cookie', cookie)
        .send({ previewUrl: 'https://staging.example.com/api/preview' })
        .expect(200)

      const renamed = await request(app.getHttpServer())
        .patch(`/api/v1/projects/${slug}/environments/staging`)
        .set('Cookie', cookie)
        .send({ name: 'Staging area' })
        .expect(200)
      expect(renamed.body).toMatchObject({
        name: 'Staging area',
        previewUrl: 'https://staging.example.com/api/preview',
      })

      const cleared = await request(app.getHttpServer())
        .patch(`/api/v1/projects/${slug}/environments/staging`)
        .set('Cookie', cookie)
        .send({ previewUrl: null })
        .expect(200)
      expect(cleared.body).toMatchObject({ name: 'Staging area', previewUrl: null })
    })

    it('holds the URL to the webhook rules, with the webhook sentences', async () => {
      // The harness boots with WEBHOOK_ALLOW_HTTP=1 and
      // WEBHOOK_ALLOW_PRIVATE_NETWORKS=1, so the two switchable rules are
      // proved in `webhook-egress.e2e-spec.ts` against a suite booted without
      // them; what is checked here is that this route asks the same function.
      const refuse = async (previewUrl: unknown, sentence: string) => {
        const res = await request(app.getHttpServer())
          .patch(`/api/v1/projects/${slug}/environments/prod`)
          .set('Cookie', cookie)
          .send({ previewUrl })
          .expect(422)
        expect(res.body).toMatchObject({
          error: 'validation_failed',
          message: 'Could not save the environment.',
          fields: { previewUrl: sentence },
        })
      }

      await refuse('', 'Enter a URL.')
      await refuse('  ', 'Enter a URL.')
      await refuse(`https://example.com/${'a'.repeat(2048)}`, 'Use at most 2048 characters.')
      await refuse('ftp://example.com/hook', 'Use an http:// or https:// URL.')
      await refuse('not a url at all', 'Use an http:// or https:// URL.')
      await refuse(
        'https://user:pass@example.com/preview',
        'Do not put a username or password in the URL.',
      )
      await refuse(42, 'Enter a URL.')
    })

    it('is owners only, and answers 404 for an environment the project does not have', async () => {
      const editor = await registerAndLogin(app)
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/members`)
        .set('Cookie', cookie)
        .send({ email: editor.user.email, role: 'editor' })
        .expect(201)

      await request(app.getHttpServer())
        .patch(`/api/v1/projects/${slug}/environments/prod`)
        .set('Cookie', editor.cookie)
        .send({ previewUrl: null })
        .expect(403)

      // An API key never has the owner role, whatever its scopes.
      await request(app.getHttpServer())
        .patch(`/api/v1/projects/${slug}/environments/prod`)
        .set('Authorization', cliAuth)
        .send({ previewUrl: null })
        .expect(403)

      await request(app.getHttpServer())
        .patch(`/api/v1/projects/${slug}/environments/nope`)
        .set('Cookie', cookie)
        .send({ previewUrl: null })
        .expect(404)
    })
```

If the surrounding suite does not already hold `cliAuth` or a second environment named `staging`, add them to its `beforeAll` in the shape `delivery.e2e-spec.ts` uses (`createKey(app, cookie, slug, { kind: 'cli' })` → `basicAuth`, and `POST …/environments { key: 'staging', name: 'Staging' }`). Run it and watch it fail on the missing route:

```bash
npm test -w apps/api -- environments.e2e-spec
```

- [ ] **Step 2: The field, and the rule that guards it**

`apps/api/src/environments/schemas/environment.schema.ts`, after `isDefault`:

```ts
  /**
   * Where the customer's own site turns a preview token into a page (§3).
   *
   * On the environment rather than on the project because a preview is a read
   * of *one* environment's drafts: a staging site and a production site are
   * two deployments, and one address for both would open a draft of `staging`
   * on the machine serving `prod`. `null` is the state every environment
   * starts in, and the state the mint route refuses.
   */
  @Prop({ type: String, default: null })
  previewUrl!: string | null
```

`apps/api/src/environments/preview-url.ts` (new):

```ts
import { z } from 'zod'

/** The heading on a 422 from the environment update (§5). */
export const COULD_NOT_SAVE_ENVIRONMENT = 'Could not save the environment.'

/**
 * The preview URL as a body carries it: a string to set, `null` to clear.
 *
 * Deliberately *not* checked here beyond its type. The address rule is
 * webhooks §7.2 — the scheme depends on `WEBHOOK_ALLOW_HTTP`, the host on a
 * DNS lookup — and a zod `.url()` in front of it would refuse things the real
 * rule accepts and accept things it refuses, with a different sentence either
 * way. `EnvironmentsService.checkPreviewUrl` asks the one function webhooks
 * asks, so the two surfaces cannot drift about what an address is.
 *
 * The error message is the webhook form's own `ENTER_URL`, because a body
 * sending a number to this field is the same mistake as a body sending an
 * empty string and gets the same sentence.
 */
export const previewUrlInput = z.union([z.string('Enter a URL.'), z.null()])
```

`apps/api/src/environments/views.ts` — add to `EnvironmentView` and `toEnvironmentView`:

```ts
  /** Where this environment's drafts are previewed, or `null` (§3). */
  previewUrl: string | null
```
```ts
    previewUrl: environment.previewUrl ?? null,
```

`apps/api/src/environments/views.schema.ts` — inside `environmentViewSchema`, after `isDefault`:

```ts
    /**
     * Where the site turns a preview token into a page, or `null` until an
     * owner sets one. Checked by the webhook URL rules when it is written.
     */
    previewUrl: z.string().nullable(),
```

- [ ] **Step 3: `patch`, and the URL check that reuses the webhooks module**

`apps/api/src/environments/environments.service.ts` — import and inject:

```ts
import { checkWebhookUrl } from '../webhooks/egress-guard'
import { WebhookHttpClient } from '../webhooks/http-client'
import { ConfigService } from '../config/config.module'
import { COULD_NOT_SAVE_ENVIRONMENT } from './preview-url'
```
```ts
    private readonly outbox: WebhooksOutbox,
    private readonly http: WebhookHttpClient,
    private readonly config: ConfigService,
```

and the method, after `create`:

```ts
  /**
   * The two things an owner may change about an environment that exists.
   *
   * Never the key and never `isDefault`: the key is what published content is
   * addressed by, and moving the default would have to say what happens to
   * everything published against the old one. A field left out of the body is
   * left alone, which is what lets the dialog send only what its form holds.
   */
  async patch(
    environment: EnvironmentDocument,
    input: { name?: string; previewUrl?: string | null },
  ): Promise<EnvironmentDocument> {
    if (input.name !== undefined) environment.name = input.name
    if (input.previewUrl !== undefined) {
      environment.previewUrl =
        input.previewUrl === null ? null : await this.checkPreviewUrl(input.previewUrl)
    }
    await environment.save()
    return environment
  }

  /**
   * The webhook address rule, asked rather than restated (§5, webhooks §7.2).
   *
   * The CMS never fetches this URL — the editor's browser does — so the check
   * is defence in depth rather than egress control (§8). It is still the same
   * check, and the same sentences, because an owner who has learned what
   * `Do not put a username or password in the URL.` means on the Webhooks tab
   * should not meet a second wording of it on the Environments tab.
   */
  private async checkPreviewUrl(raw: string): Promise<string> {
    const { allowHttp, allowPrivateNetworks } = this.config.get().webhooks
    const check = checkWebhookUrl(raw, { allowHttp, allowPrivateNetworks })
    if (!check.ok) {
      throw new FieldValidationException(
        { previewUrl: check.sentence },
        COULD_NOT_SAVE_ENVIRONMENT,
      )
    }
    const sentence = await this.http.resolveForSave(check.host)
    if (sentence) {
      throw new FieldValidationException({ previewUrl: sentence }, COULD_NOT_SAVE_ENVIRONMENT)
    }
    return raw.trim()
  }
```

- [ ] **Step 4: The route**

`apps/api/src/environments/environments.controller.ts` — a body schema beside `createEnvironmentSchema`:

```ts
/**
 * What may be changed about an environment that exists (§5).
 *
 * Both optional and neither defaulted: a `PATCH` naming one field must not
 * blank the other, and `.strictObject` so a body that misspells `previewURL`
 * is told rather than silently ignored.
 */
const updateEnvironmentSchema = z.strictObject({
  name: environmentName.optional(),
  previewUrl: previewUrlInput.optional(),
})
```

and the handler, between `read` and `remove`:

```ts
  /**
   * Owners only, like the create and the delete: an environment's name is on
   * every screen that names it, and its preview URL is an address the CMS
   * sends editors' browsers to.
   */
  @Patch(':env')
  @UseGuards(EnvironmentParamGuard)
  @RequireRole('owner')
  @ApiRoute({
    id: 'environments.update',
    summary: 'Update an environment',
    description:
      'Owners only. The name, the website preview URL, or both; a field left out is ' +
      'left as it is, and `previewUrl: null` clears it. The key and `isDefault` cannot ' +
      'be changed — the key is what published content is addressed by. `previewUrl` is ' +
      'held to the same address rule as a webhook URL, with the same sentences: ' +
      '`https://` unless the installation sets `WEBHOOK_ALLOW_HTTP`, no username or ' +
      'password, at most 2048 characters, and a host that resolves to a private address ' +
      'is refused unless the installation sets `WEBHOOK_ALLOW_PRIVATE_NETWORKS`. Quillet ' +
      'never requests the URL itself — the editor’s browser does — so the check is ' +
      'defence in depth rather than egress control.',
    auth: [SESSION_AUTH],
    params: ['project', 'env'],
    body: updateEnvironmentSchema,
    status: 200,
    response: view('EnvironmentView'),
    responseDescription: 'The environment as it now stands.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async update(@Req() req: Request, @Body() body: unknown): Promise<EnvironmentView> {
    const parsed = updateEnvironmentSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(
        zodToFields(parsed.error),
        COULD_NOT_SAVE_ENVIRONMENT,
      )
    }
    return toEnvironmentView(await this.environments.patch(environmentOf(req), parsed.data))
  }
```

Add `Patch` to the `@nestjs/common` import and `previewUrlInput`, `COULD_NOT_SAVE_ENVIRONMENT` to the `./preview-url` import.

`apps/api/src/openapi/tags.ts` — the `environments` description gains what now lives there:

```ts
  {
    name: 'environments',
    description:
      'The parallel copies of a project’s content, and the short-lived tokens that open ' +
      'a draft of one on the customer’s own site.',
  },
```

- [ ] **Step 5: The contract and the view test**

`apps/api/test/views.e2e-spec.ts` — the environment case gains the `PATCH` and the new field (the schemas are `strictObject`s, so `previewUrl` missing from `environmentViewSchema` would already have failed; this proves the route's answer):

```ts
    const patched = await request(server)
      .patch(`/api/v1/projects/${slug}/environments/staging`)
      .set('Cookie', cookie)
      .send({ previewUrl: 'https://www.example.com/api/preview' })
      .expect(200)
    expect(() => environmentViewSchema.parse(patched.body)).not.toThrow()
```

Then:

```bash
npm run openapi && git diff --stat openapi.json     # the PATCH operation and previewUrl appear
npm test -w apps/api -- environments.e2e-spec views.e2e-spec openapi.spec
npm run lint
```

`openapi.spec.ts`'s `ROUTES` does **not** change in this task: `/api/v1/projects/{project}/environments/{env}` is already listed and has merely gained a method.

- [ ] **Step 6: Commit**

`docs/superpowers/specs/2026-09-20-quillet-draft-preview-design.md` §5's first bullet gains a closing sentence: "The sentences are `egress-guard.ts`'s own strings, `This host resolves to a private address, which webhooks cannot reach.` included — the word `webhooks` is kept rather than reworded, because one wording of an address rule is what makes it one rule."

```bash
git add apps/api/src/environments apps/api/src/openapi/tags.ts apps/api/test openapi.json docs/superpowers/specs
git commit -m "feat: give an environment a website preview URL

An owner sets where their own site turns a preview token into a page, and
PATCH holds the address to the same rule a webhook URL is held to — the same
function and the same sentences, because one wording of a rule is what makes
it one rule. Nothing fetches the URL from here; the check is defence in depth
against an owner pointing the CMS at a private address."
```

---

### Task 2: `PreviewTokenSigner` — the token, and its vectors

**Files:**
- Create: `apps/api/src/preview/preview-token.ts`, `apps/api/src/preview/preview-core.module.ts`, `apps/api/test/preview-token.spec.ts`
- Modify: `apps/api/src/app.module.ts`

**Interfaces:**
- Consumes: `ConfigService` (`config.get().sessionSecret`); `hkdfSync`, `createHmac`, `timingSafeEqual` from `node:crypto`.
- Produces:
  - `PREVIEW_TOKEN_PREFIX = 'qp_'`, `PREVIEW_TOKEN_TTL_SECONDS = 900`, `PREVIEW_HKDF_INFO = 'quillet.preview-token.v1'`
  - `type PreviewScope = { projectId: string; envId: string; key: string; locale: string }`
  - `type MintedPreviewToken = { token: string; exp: number }`
  - `PreviewTokenSigner.mint(scope: PreviewScope, now?: Date): MintedPreviewToken`
  - `PreviewTokenSigner.verify(token: unknown, now?: Date): PreviewScope & { exp: number } | null`
  - `PreviewCoreModule` exporting `PreviewTokenSigner`

- [ ] **Step 1: The failing unit vectors**

`apps/api/test/preview-token.spec.ts`:

```ts
import { createHmac, hkdfSync } from 'node:crypto'
import { AssetSigner } from '../src/assets/asset-signer'
import type { ConfigService } from '../src/config/config.module'
import type { AppConfig } from '../src/config/config.schema'
import {
  PREVIEW_HKDF_INFO,
  PREVIEW_TOKEN_TTL_SECONDS,
  PreviewTokenSigner,
  type PreviewScope,
} from '../src/preview/preview-token'

/** Thirty-two characters, which is the floor `config.schema.ts` holds it to. */
const SESSION_SECRET = 'a-test-session-secret-of-32-chars'

/** A `ConfigService` that answers exactly what these two signers read. */
function configOf(overrides: Partial<AppConfig> = {}): ConfigService {
  return {
    get: () =>
      ({
        sessionSecret: SESSION_SECRET,
        assets: { signingSecret: null, imageWidths: [320] },
        ...overrides,
      }) as AppConfig,
  } as ConfigService
}

const SCOPE: PreviewScope = {
  projectId: '6aa1ffdd3469a49719765199',
  envId: '6aa1ffdd3469a4971976519a',
  key: 'landing/hero',
  locale: 'en-US',
}

/** 2026-09-20T09:00:00.000Z, so `exp` is a number this file can write down. */
const NOW = new Date('2026-09-20T09:00:00.000Z')
const NOW_SECONDS = Math.floor(NOW.getTime() / 1000)

describe('PreviewTokenSigner', () => {
  const signer = new PreviewTokenSigner(configOf())

  it('mints the grammar the spec writes down', () => {
    const { token, exp } = signer.mint(SCOPE, NOW)

    expect(exp).toBe(NOW_SECONDS + PREVIEW_TOKEN_TTL_SECONDS)
    expect(PREVIEW_TOKEN_TTL_SECONDS).toBe(900)
    expect(token.startsWith('qp_')).toBe(true)

    const [payload, signature] = token.slice(3).split('.')
    expect(token.slice(3).split('.')).toHaveLength(2)
    // base64url, unpadded, both halves.
    expect(payload).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(signature).toMatch(/^[A-Za-z0-9_-]+$/)

    // The payload is the canonical string, and nothing else.
    expect(Buffer.from(payload, 'base64url').toString('utf8')).toBe(
      `${SCOPE.projectId}.${SCOPE.envId}.${SCOPE.key}.${SCOPE.locale}.${exp}`,
    )

    // And the signature is an HMAC under the derived key over that string —
    // written out here rather than taken from the class, so a change to the
    // derivation cannot pass by changing both sides at once.
    const key = Buffer.from(
      hkdfSync('sha256', Buffer.from(SESSION_SECRET, 'utf8'), Buffer.alloc(0), PREVIEW_HKDF_INFO, 32),
    )
    expect(signature).toBe(
      createHmac('sha256', key)
        .update(`${SCOPE.projectId}.${SCOPE.envId}.${SCOPE.key}.${SCOPE.locale}.${exp}`)
        .digest('base64url'),
    )
  })

  it('does not round the expiry, unlike the asset signer', () => {
    const a = signer.mint(SCOPE, new Date('2026-09-20T09:00:00.000Z')).exp
    const b = signer.mint(SCOPE, new Date('2026-09-20T09:00:01.000Z')).exp
    // One second later is one second later: a preview must not be cache-stable,
    // which is exactly what the asset signer's rounding buys and this must not.
    expect(b - a).toBe(1)
  })

  it('verifies what it minted, and answers the scope back', () => {
    const { token, exp } = signer.mint(SCOPE, NOW)
    expect(signer.verify(token, NOW)).toEqual({ ...SCOPE, exp })
  })

  it('verifies a key that holds a dot, because the grammar allows one', () => {
    // `SEGMENT` in key.util.ts is /^[a-z0-9][a-z0-9._-]*$/, so the canonical
    // string's own separator can appear inside the key. Parsing takes two
    // fields from the left and two from the right and joins the middle.
    const dotted = { ...SCOPE, key: 'docs/v1.2/release.notes' }
    const { token, exp } = signer.mint(dotted, NOW)
    expect(signer.verify(token, NOW)).toEqual({ ...dotted, exp })
  })

  it('refuses an expired token at the second it expires', () => {
    const { token, exp } = signer.mint(SCOPE, NOW)
    const lastGoodMs = exp * 1000 - 1
    expect(signer.verify(token, new Date(lastGoodMs))).not.toBeNull()
    expect(signer.verify(token, new Date(exp * 1000))).toBeNull()
    expect(signer.verify(token, new Date(exp * 1000 + 1))).toBeNull()
  })

  it('refuses a tampered payload, a tampered signature and a swapped half', () => {
    const { token } = signer.mint(SCOPE, NOW)
    const [payload, signature] = token.slice(3).split('.')

    // The scope rewritten, the signature kept.
    const other = Buffer.from(
      `${SCOPE.projectId}.${SCOPE.envId}.landing/other.${SCOPE.locale}.${NOW_SECONDS + 900}`,
      'utf8',
    ).toString('base64url')
    expect(signer.verify(`qp_${other}.${signature}`, NOW)).toBeNull()

    // One character of the signature.
    const flipped = signature.slice(0, -1) + (signature.endsWith('A') ? 'B' : 'A')
    expect(signer.verify(`qp_${payload}.${flipped}`, NOW)).toBeNull()

    // The halves the other way round.
    expect(signer.verify(`qp_${signature}.${payload}`, NOW)).toBeNull()
  })

  it('refuses everything that is not this grammar', () => {
    const { token } = signer.mint(SCOPE, NOW)
    const [payload, signature] = token.slice(3).split('.')
    for (const bad of [
      undefined,
      null,
      42,
      ['a', 'b'],
      '',
      'qp_',
      'qp_.',
      token.slice(3), // no prefix
      `qt_${payload}.${signature}`, // a personal token's prefix
      `qp_${payload}`, // no signature
      `qp_${payload}.${signature}.${signature}`, // a third part
      `qp_${payload}.${signature}=`, // padded
      `qp_${payload}.${signature}+`, // base64, not base64url
      `qp_${Buffer.from('only.three.fields', 'utf8').toString('base64url')}.${signature}`,
      `qp_${Buffer.from(
        `${SCOPE.projectId}.${SCOPE.envId}.k.${SCOPE.locale}.not-a-number`,
        'utf8',
      ).toString('base64url')}.${signature}`,
    ]) {
      expect(signer.verify(bad as unknown, NOW)).toBeNull()
    }
  })

  it('does not accept an asset signature, because the `info` differs', () => {
    const assets = new AssetSigner(configOf())
    const { exp, sig } = assets.sign(SCOPE.projectId, 'dtvjcecnm6oavf6hxet3z5klky', NOW)
    const payload = Buffer.from(
      `${SCOPE.projectId}.${SCOPE.envId}.${SCOPE.key}.${SCOPE.locale}.${exp}`,
      'utf8',
    ).toString('base64url')
    expect(signer.verify(`qp_${payload}.${sig}`, NOW)).toBeNull()

    // And the two keys are genuinely different keys, not merely two uses of one.
    const preview = signer.mint(SCOPE, NOW).token
    const other = new PreviewTokenSigner(configOf()).mint(SCOPE, NOW).token
    expect(other).toBe(preview) // deterministic under one secret …
    const elsewhere = new PreviewTokenSigner(
      configOf({ sessionSecret: 'another-test-session-secret-32ch' }),
    ).mint(SCOPE, NOW).token
    expect(elsewhere).not.toBe(preview) // … and bound to it
  })

  it('never puts the token in the error path, because there is no error path', () => {
    // `verify` answers `null`, never throws and never returns a reason: one
    // sentence for expired, wrong scope and malformed alike (§6) starts here,
    // so no caller can accidentally have something more specific to say.
    expect(() => signer.verify('qp_!!!.!!!', NOW)).not.toThrow()
    expect(signer.verify('qp_!!!.!!!', NOW)).toBeNull()
  })
})
```

```bash
npm test -w apps/api -- preview-token.spec    # fails: the module does not exist
```

- [ ] **Step 2: The signer**

`apps/api/src/preview/preview-token.ts`:

```ts
import { Injectable } from '@nestjs/common'
import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'
import { ConfigService } from '../config/config.module'

/** What a preview token is spelled with, so nothing else can be mistaken for one. */
export const PREVIEW_TOKEN_PREFIX = 'qp_'

/**
 * Fifteen minutes, from the mint and **not rounded** (§4).
 *
 * The asset signer rounds its expiry into six-hour windows so every mint
 * inside one window is byte-identical, which is what keeps a resolved
 * document's hash — and therefore its ETag and its Redis entry — stable. A
 * preview is the opposite case: it is never cached anywhere, and a token that
 * was stable would be a token two editors could share without noticing.
 */
export const PREVIEW_TOKEN_TTL_SECONDS = 900

/**
 * Separates this key from the asset signer's and from the session cookie's.
 *
 * The same derivation as `AssetSigner`, with its own `info`, so the two keys
 * differ: a flaw that leaked one does not hand over the other, and an asset
 * signature cannot be presented as a preview token. `v1` is how a future
 * scheme rotates.
 */
export const PREVIEW_HKDF_INFO = 'quillet.preview-token.v1'

/** The derived key's length: HMAC-SHA256's own output size. */
const KEY_BYTES = 32

/** base64url with no padding, which is what `digest('base64url')` produces. */
const BASE64URL = /^[A-Za-z0-9_-]+$/

/** A 24-character hex ObjectId, as the canonical string spells one. */
const OBJECT_ID = /^[0-9a-f]{24}$/

/** Digits only: `Number` alone takes ` 12 `, `+12`, `0x0c` and `1e3` as 12. */
const WHOLE_NUMBER = /^\d+$/

/** The one document, in the one locale, of the one environment a token opens. */
export type PreviewScope = {
  projectId: string
  envId: string
  key: string
  locale: string
}

export type MintedPreviewToken = { token: string; exp: number }

/**
 * Mints and checks the `?preview=` that opens a draft (§4).
 *
 * Stateless: nothing is stored, so a token cannot be revoked one at a time —
 * fifteen minutes is the control, and rotating `SESSION_SECRET` is the other.
 * That is the whole trade, and it is what lets the delivery API check a token
 * without a database read on a public route.
 *
 * It is not a credential for the management API and it does not replace the
 * delivery key: a preview read needs both (§2).
 */
@Injectable()
export class PreviewTokenSigner {
  private readonly key: Buffer

  constructor(config: ConfigService) {
    this.key = Buffer.from(
      hkdfSync(
        'sha256',
        Buffer.from(config.get().sessionSecret, 'utf8'),
        Buffer.alloc(0),
        PREVIEW_HKDF_INFO,
        KEY_BYTES,
      ),
    )
  }

  mint(scope: PreviewScope, now: Date = new Date()): MintedPreviewToken {
    const exp = Math.floor(now.getTime() / 1000) + PREVIEW_TOKEN_TTL_SECONDS
    const payload = canonical(scope, exp)
    const encoded = Buffer.from(payload, 'utf8').toString('base64url')
    return { token: `${PREVIEW_TOKEN_PREFIX}${encoded}.${this.signature(payload)}`, exp }
  }

  /**
   * The scope the token names, or `null`.
   *
   * `null` for expired, for a signature that does not match and for anything
   * that is not this grammar alike — the caller has one sentence for all three
   * (§6), and a richer return value here would be an oracle somebody would
   * eventually put in a log line.
   *
   * Everything is computed before anything is judged: a fast path that refused
   * an expired token without comparing the signature would answer a guessed
   * scope faster than an unguessed one.
   */
  verify(token: unknown, now: Date = new Date()): (PreviewScope & { exp: number }) | null {
    const parsed = parse(token)
    if (!parsed) return null

    const expected = Buffer.from(this.signature(parsed.payload), 'utf8')
    const given = Buffer.from(parsed.signature, 'utf8')
    const matches = given.length === expected.length && timingSafeEqual(given, expected)
    const live = parsed.scope.exp * 1000 > now.getTime()
    return matches && live ? parsed.scope : null
  }

  private signature(payload: string): string {
    return createHmac('sha256', this.key).update(payload).digest('base64url')
  }
}

/** The one spelling of a payload, used to sign and to compare (§4). */
function canonical(scope: PreviewScope, exp: number): string {
  return `${scope.projectId}.${scope.envId}.${scope.key}.${scope.locale}.${exp}`
}

/**
 * The token pulled apart, or `null` — strictly, and with no lookup.
 *
 * **The key is taken from the middle, not by splitting into five.** A key's
 * grammar (`key.util.ts`'s `SEGMENT`) allows a dot, so `docs/v1.2/notes` is an
 * ordinary key and a five-way split would read it as three fields. The two ids
 * are hex and the locale and the expiry hold no dot, so two fields from the
 * left and two from the right are unambiguous and the rest is the key.
 */
function parse(
  token: unknown,
): { payload: string; signature: string; scope: PreviewScope & { exp: number } } | null {
  if (typeof token !== 'string' || !token.startsWith(PREVIEW_TOKEN_PREFIX)) return null
  const parts = token.slice(PREVIEW_TOKEN_PREFIX.length).split('.')
  if (parts.length !== 2) return null
  const [encoded, signature] = parts
  if (!BASE64URL.test(encoded) || !BASE64URL.test(signature)) return null

  const payload = Buffer.from(encoded, 'base64url').toString('utf8')
  // Round-tripped, so a payload that is not canonical base64url — trailing
  // bits, an alphabet slip — cannot decode to something that verifies.
  if (Buffer.from(payload, 'utf8').toString('base64url') !== encoded) return null

  const fields = payload.split('.')
  if (fields.length < 5) return null
  const [projectId, envId] = fields
  const exp = fields[fields.length - 1]
  const locale = fields[fields.length - 2]
  const key = fields.slice(2, fields.length - 2).join('.')
  if (!OBJECT_ID.test(projectId) || !OBJECT_ID.test(envId)) return null
  if (key === '' || locale === '' || !WHOLE_NUMBER.test(exp)) return null

  return {
    payload,
    signature,
    scope: { projectId, envId, key, locale, exp: Number(exp) },
  }
}
```

`apps/api/src/preview/preview-core.module.ts`:

```ts
import { Module } from '@nestjs/common'
import { ConfigModule } from '../config/config.module'
import { PreviewTokenSigner } from './preview-token'

/**
 * The signer alone, and nothing else.
 *
 * Its own module for the reason `WebhooksCoreModule` is: `DeliveryModule`
 * needs to *check* a token and `PreviewModule` needs to *mint* one, and
 * delivery deliberately imports no `AuthModule` — a module that carried the
 * mint route would drag `ActorGuard` and `SessionGuard` into reach of the
 * public read API, which is exactly the property `delivery.module.ts` spends
 * a paragraph protecting.
 */
@Module({
  imports: [ConfigModule],
  providers: [PreviewTokenSigner],
  exports: [PreviewTokenSigner],
})
export class PreviewCoreModule {}
```

Register `PreviewCoreModule` in `apps/api/src/app.module.ts` beside `WebhooksCoreModule`.

```bash
npm test -w apps/api -- preview-token.spec && npm run lint
```

- [ ] **Step 3: Commit**

`docs/superpowers/specs/2026-09-20-quillet-draft-preview-design.md` §4 gains a closing sentence: "Verification takes the key from the *middle* of the canonical string rather than splitting it into five fields: a document key may hold a dot (`key.util.ts`'s `SEGMENT`), while the two ObjectIds, the locale and the expiry may not — so two fields from the left and two from the right are unambiguous."

```bash
git add apps/api/src/preview apps/api/src/app.module.ts apps/api/test/preview-token.spec.ts docs/superpowers/specs
git commit -m "feat: sign and verify preview tokens

Stateless, fifteen minutes, scoped to one document and locale of one
environment, under a key derived from SESSION_SECRET with its own HKDF info
so an asset signature can never be presented as one. Verification parses
strictly, computes both halves before judging either, and answers null for
expired, wrong and malformed alike — the delivery API has one sentence for
all three, and a richer answer here would be an oracle."
```

---

### Task 3: The mint route — `POST …/envs/:env/preview-tokens`

**Files:**
- Create: `apps/api/src/preview/{preview.module.ts, preview.controller.ts, preview.service.ts, inputs.ts, views.ts, views.schema.ts, preview-rate-limit.guard.ts}`, `apps/api/test/preview-mint.e2e-spec.ts`
- Modify: `apps/api/src/app.module.ts`, `apps/api/src/openapi/components.ts`, `apps/api/test/openapi.spec.ts`, `apps/api/test/views.e2e-spec.ts`, `apps/api/test/helpers/factory.ts`, `openapi.json`

**Interfaces:**
- Consumes: `PreviewTokenSigner.mint` (Task 2); `Environment.previewUrl` (Task 1); `ActorGuard`, `ProjectRoleGuard`, `projectOf`, `@RequireRole('editor')`, `EnvironmentParamGuard`, `environmentOf`; `Document` model (re-exported by `ProjectsModule`'s `MongooseModule`); `resolveLocale` (`documents/inputs.ts`); `RateLimitGuard.with`, `actorBudget`; `FieldValidationException`, `FORM_FIELD`, `zodToFields`.
- Produces: `PreviewTokenView = { token: string; expiresAt: Date; url: string }`, `previewTokenViewSchema`; `mintPreviewTokenSchema`; `COULD_NOT_OPEN = 'Could not open the preview.'`, `NO_SUCH_DOCUMENT = 'No such document.'`, `NEEDS_A_PERSON = 'This needs a person: sign in or use a personal token.'`, `NO_PREVIEW_URL = 'Set a website preview URL for this environment first.'`, `PREVIEW_MINTS_PER_MINUTE = 30`; `PreviewMintRateLimitGuard`; `previewUrlWith(previewUrl, token, key, locale): string`; `PreviewModule`; operation `environments.previewToken`; factory client `previewTokens(app, auth, slug, env)`.

- [ ] **Step 1: The failing e2e**

`apps/api/test/preview-mint.e2e-spec.ts` (new):

```ts
import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { PreviewTokenSigner } from '../src/preview/preview-token'
import { EnvironmentsService } from '../src/environments/environments.service'
import {
  basicAuth,
  createKey,
  createProject,
  docs,
  registerAndLogin,
  type DocumentsClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

describe('minting a preview token', () => {
  let harness: TestApp
  let app: INestApplication
  let slug: string
  let projectId: string
  let envId: string
  let cookie: string[]
  let api: DocumentsClient
  let editorCookie: string[]
  let viewerCookie: string[]
  let cliAuth: string

  const mint = (auth: string[] | string, body: unknown, env = 'prod') => {
    const req = request(app.getHttpServer()).post(
      `/api/v1/projects/${slug}/envs/${env}/preview-tokens`,
    )
    return (Array.isArray(auth) ? req.set('Cookie', auth) : req.set('Authorization', auth)).send(
      body,
    )
  }

  const setPreviewUrl = (previewUrl: string | null, env = 'prod') =>
    request(app.getHttpServer())
      .patch(`/api/v1/projects/${slug}/environments/${env}`)
      .set('Cookie', cookie)
      .send({ previewUrl })
      .expect(200)

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app

    const owner = await registerAndLogin(app)
    cookie = owner.cookie
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE'],
    })
    slug = project.slug
    projectId = project.id
    envId = (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString()
    api = docs(app, cookie, slug, 'prod')

    for (const [role, target] of [
      ['editor', 'editorCookie'],
      ['viewer', 'viewerCookie'],
    ] as const) {
      const member = await registerAndLogin(app)
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/members`)
        .set('Cookie', cookie)
        .send({ email: member.user.email, role })
        .expect(201)
      if (target === 'editorCookie') editorCookie = member.cookie
      else viewerCookie = member.cookie
    }

    const cli = await createKey(app, cookie, slug, { kind: 'cli', scopes: ['content:write'] })
    cliAuth = basicAuth(cli.keyId, cli.secret)

    // Saved and never published: a preview is for exactly this document.
    await api.put('landing/draft', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
    await api.put('landing/hero', 'en-US', { type: 'json', content: { title: 'Hi' } }).expect(200)
    await api.publish([{ key: 'landing/hero', locale: 'en-US' }]).expect(200)
  })

  afterAll(async () => {
    await harness?.close()
  })

  it('refuses until the environment has a preview URL', async () => {
    const res = await mint(cookie, { key: 'landing/draft', locale: 'en-US' }).expect(422)
    expect(res.body).toEqual({
      error: 'validation_failed',
      message: 'Could not open the preview.',
      fields: { _form: 'Set a website preview URL for this environment first.' },
    })
  })

  it('mints for an editor and for an owner, and composes the url', async () => {
    await setPreviewUrl('https://www.example.com/api/preview')

    for (const who of [cookie, editorCookie]) {
      const res = await mint(who, { key: 'landing/draft', locale: 'en-US' }).expect(201)
      expect(Object.keys(res.body).sort()).toEqual(['expiresAt', 'token', 'url'])

      const scope = app.get(PreviewTokenSigner).verify(res.body.token)
      expect(scope).toMatchObject({
        projectId,
        envId,
        key: 'landing/draft',
        locale: 'en-US',
      })

      // Fifteen minutes, give or take the round trip.
      const ahead = new Date(res.body.expiresAt).getTime() - Date.now()
      expect(ahead).toBeGreaterThan(890_000)
      expect(ahead).toBeLessThanOrEqual(900_000)

      const url = new URL(res.body.url)
      expect(url.origin + url.pathname).toBe('https://www.example.com/api/preview')
      expect(url.searchParams.get('token')).toBe(res.body.token)
      expect(url.searchParams.get('key')).toBe('landing/draft')
      expect(url.searchParams.get('locale')).toBe('en-US')
    }
  })

  it('keeps a query the preview URL already carries', async () => {
    await setPreviewUrl('https://www.example.com/api/preview?secret=abc')
    const res = await mint(cookie, { key: 'landing/draft', locale: 'en-US' }).expect(201)
    const url = new URL(res.body.url)
    expect(url.searchParams.get('secret')).toBe('abc')
    expect(url.searchParams.get('key')).toBe('landing/draft')
    await setPreviewUrl('https://www.example.com/api/preview')
  })

  it('mints for a published document as readily as for a draft', async () => {
    await mint(cookie, { key: 'landing/hero', locale: 'en-US' }).expect(201)
  })

  it('answers 404 for a key this environment does not have', async () => {
    const res = await mint(cookie, { key: 'landing/nothing', locale: 'en-US' }).expect(404)
    expect(res.body).toEqual({ error: 'not_found', message: 'No such document.' })
    // A key that exists in another locale only is still not this document.
    const other = await mint(cookie, { key: 'landing/draft', locale: 'de-DE' }).expect(404)
    expect(other.body.message).toBe('No such document.')
  })

  it('answers 422 for a locale the project does not have', async () => {
    const res = await mint(cookie, { key: 'landing/draft', locale: 'fr-FR' }).expect(422)
    expect(res.body).toMatchObject({
      message: 'Could not open the preview.',
      fields: { locale: 'This project does not have a fr-FR locale.' },
    })
  })

  it('refuses a viewer, and refuses a key however scoped', async () => {
    await mint(viewerCookie, { key: 'landing/draft', locale: 'en-US' }).expect(403)

    const res = await mint(cliAuth, { key: 'landing/draft', locale: 'en-US' }).expect(403)
    expect(res.body).toEqual({
      error: 'forbidden',
      message: 'This needs a person: sign in or use a personal token.',
    })
  })

  it('stops at thirty a minute for one person', async () => {
    const fresh = await registerAndLogin(app)
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/members`)
      .set('Cookie', cookie)
      .send({ email: fresh.user.email, role: 'editor' })
      .expect(201)

    for (let i = 0; i < 30; i++) {
      await mint(fresh.cookie, { key: 'landing/draft', locale: 'en-US' }).expect(201)
    }
    const over = await mint(fresh.cookie, { key: 'landing/draft', locale: 'en-US' }).expect(429)
    expect(over.body.error).toBe('rate_limited')
    expect(over.headers['retry-after']).toBe('60')
    // Somebody else's budget is untouched: the counter is per actor.
    await mint(cookie, { key: 'landing/draft', locale: 'en-US' }).expect(201)
  })

  it('answers 404 for an environment the project does not have', async () => {
    await mint(cookie, { key: 'landing/draft', locale: 'en-US' }, 'nope').expect(404)
  })
})
```

```bash
npm test -w apps/api -- preview-mint.e2e-spec    # fails: no route
```

- [ ] **Step 2: Inputs, views and the URL composition**

`apps/api/src/preview/inputs.ts`:

```ts
import { z } from 'zod'
import { keyInput } from '../documents/inputs'

/** The heading on every 422 from the mint route (§5). */
export const COULD_NOT_OPEN = 'Could not open the preview.'

/** The 404 when the environment holds no such `(key, locale)` (§5). */
export const NO_SUCH_DOCUMENT = 'No such document.'

/**
 * The 403 an API key gets (§5, §8).
 *
 * "or use a personal token" is load-bearing: a personal access token is a
 * *person's* credential and authenticates as a user actor, so the CLI has a
 * way to mint one. What is refused is a machine credential minting a token
 * that opens unpublished work.
 */
export const NEEDS_A_PERSON = 'This needs a person: sign in or use a personal token.'

/** The `_form` sentence when the environment has no preview URL (§5). */
export const NO_PREVIEW_URL = 'Set a website preview URL for this environment first.'

/**
 * Thirty a minute per person (§5).
 *
 * Enough that an editor flicking between twenty pages never meets it, and low
 * enough that a stuck button cannot turn one session into a supply of tokens
 * for every document in an environment.
 */
export const PREVIEW_MINTS_PER_MINUTE = 30

export const mintPreviewTokenSchema = z.strictObject({
  key: z
    .string('Enter a key.')
    .meta({ description: 'The document to open, exactly as the editor addresses it.' }),
  locale: z
    .string()
    .optional()
    .meta({ description: 'The locale to open. Defaults to the project’s default.' }),
})
```

If `documents/inputs.ts` exports no reusable `keyInput`, drop that import: the key is validated by *existence* below, and a malformed one simply does not exist, which is the 404 the spec asks for.

`apps/api/src/preview/views.ts`:

```ts
/** The one view in this API that carries a token (§5). */
export type PreviewTokenView = {
  token: string
  expiresAt: Date
  /** The address to open: the environment's `previewUrl` with the scope on it. */
  url: string
}

/**
 * `previewUrl` with `token`, `key` and `locale` appended.
 *
 * Through `URL` rather than string concatenation, so a preview URL that
 * already carries a query (`?secret=…`, a Vercel bypass token) keeps it and
 * gets an `&` rather than a second `?`. The three are `set`, not `append`: a
 * preview URL that already named a `key` was naming the wrong one.
 */
export function previewUrlWith(
  previewUrl: string,
  token: string,
  key: string,
  locale: string,
): string {
  const url = new URL(previewUrl)
  url.searchParams.set('token', token)
  url.searchParams.set('key', key)
  url.searchParams.set('locale', locale)
  return url.toString()
}
```

`apps/api/src/preview/views.schema.ts`:

```ts
import { z } from 'zod'
import { isoDateTime } from '../openapi/wire'

/** `PreviewTokenView`: what `POST …/preview-tokens` answers. */
export const previewTokenViewSchema = z
  .strictObject({
    token: z.string(),
    expiresAt: isoDateTime,
    url: z.string(),
  })
  .meta({
    description:
      'A short-lived pass to one document, in one locale, of one environment, and the ' +
      'address to open it at. **This is the only view in this API that carries a ' +
      'token.** It is valid for fifteen minutes from the moment it was minted, it is ' +
      'not stored anywhere and cannot be revoked one at a time, and it is not a ' +
      'credential for the management API: a preview read needs the site’s delivery key ' +
      'as well. Treat `url` as the secret it contains — anyone holding it sees that ' +
      'draft, and the drafts it references, until it expires. `token` is never logged ' +
      'by the API and appears in no error message.',
  })
```

Register it in `apps/api/src/openapi/components.ts` (`RESPONSE_VIEWS`, alphabetically between `PersonalTokenView` and `ProjectLimits`):

```ts
  PreviewTokenView: previewTokenViewSchema,
```

- [ ] **Step 3: The service, the guard and the controller**

`apps/api/src/preview/preview-rate-limit.guard.ts`:

```ts
import type { Request } from 'express'
import { actorBudget } from '../auth/actor'
import { RateLimitGuard } from '../auth/guards/rate-limit.guard'
import { PREVIEW_MINTS_PER_MINUTE } from './inputs'

/**
 * Thirty mints a minute per credential (§5).
 *
 * `actorBudget` rather than `actorRef`: a personal access token spends its own
 * allowance rather than eating into what its owner has left in the browser,
 * which is the rule every other budget in this API follows. It sits behind
 * `ActorGuard`, which is what has already put an actor on the request; a
 * request with none never reaches this.
 */
export const PreviewMintRateLimitGuard = RateLimitGuard.with({
  keyOf: (req: Request) => `preview-mint:${req.actor ? actorBudget(req.actor) : (req.ip ?? 'unknown')}`,
  limit: () => PREVIEW_MINTS_PER_MINUTE,
  windowMs: () => 60_000,
})
```

`apps/api/src/preview/preview.service.ts`:

```ts
import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { FieldValidationException, FORM_FIELD } from '../common/errors/field-error'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import type { EnvironmentDocument } from '../environments/schemas/environment.schema'
import type { ProjectDocument } from '../projects/schemas/project.schema'
import { COULD_NOT_OPEN, NO_PREVIEW_URL, NO_SUCH_DOCUMENT } from './inputs'
import { PreviewTokenSigner } from './preview-token'
import { previewUrlWith, type PreviewTokenView } from './views'

@Injectable()
export class PreviewService {
  constructor(
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    private readonly signer: PreviewTokenSigner,
  ) {}

  /**
   * A pass to one draft, and the address to open it at.
   *
   * The order of the three refusals is deliberate. The preview URL is checked
   * first because it is the one refusal with an instruction attached and it is
   * true of the environment whatever document was asked for — an editor who
   * has not set one should be told to set one, not told that the key they are
   * looking at does not exist. The key is checked last, against the row rather
   * than against the grammar: a key that cannot exist and a key that does not
   * get the same 404, which is also what the delivery API answers.
   *
   * Nothing is written. A token is not a row, and minting one leaves no trace
   * for a later read to have to agree with.
   */
  async mint(
    project: ProjectDocument,
    environment: EnvironmentDocument,
    key: string,
    locale: string,
  ): Promise<PreviewTokenView> {
    const previewUrl = environment.previewUrl ?? null
    if (previewUrl === null) {
      throw new FieldValidationException({ [FORM_FIELD]: NO_PREVIEW_URL }, COULD_NOT_OPEN)
    }

    // Deleted rows excluded, published or not: `draft or published` (§5) means
    // "the environment has this document", and a soft-deleted one it does not.
    const exists = await this.documents
      .exists({
        projectId: project._id,
        envId: environment._id as Types.ObjectId,
        key,
        locale,
        deletedAt: null,
      })
      .exec()
    if (!exists) throw new NotFoundException(NO_SUCH_DOCUMENT)

    const { token, exp } = this.signer.mint({
      projectId: project._id.toString(),
      envId: environment._id.toString(),
      key,
      locale,
    })
    return {
      token,
      expiresAt: new Date(exp * 1000),
      url: previewUrlWith(previewUrl, token, key, locale),
    }
  }
}
```

`apps/api/src/preview/preview.controller.ts`:

```ts
import { Body, Controller, ForbiddenException, HttpCode, Post, Req, UseGuards } from '@nestjs/common'
import type { Request } from 'express'
import { ActorGuard } from '../auth/guards/actor.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { EnvironmentParamGuard, environmentOf } from '../documents/environment-param'
import { resolveLocale } from '../documents/inputs'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard, projectOf } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { COULD_NOT_OPEN, mintPreviewTokenSchema, NEEDS_A_PERSON } from './inputs'
import { PreviewMintRateLimitGuard } from './preview-rate-limit.guard'
import { PreviewService } from './preview.service'
import type { PreviewTokenView } from './views'

/**
 * The one route that mints a preview token (§5).
 *
 * Under `envs/:env` rather than `environments/:env` because it is a content
 * gesture rather than a setting: the same prefix documents, publishing,
 * schemas and sync are addressed by, and the same `EnvironmentParamGuard` that
 * keys a CLI key to its own environment.
 */
@Controller('api/v1/projects/:project/envs/:env')
@UseGuards(ActorGuard, ProjectRoleGuard, EnvironmentParamGuard, PreviewMintRateLimitGuard)
@ApiResource('environments')
export class PreviewController {
  constructor(private readonly preview: PreviewService) {}

  @Post('preview-tokens')
  @HttpCode(201)
  @RequireRole('editor')
  @ApiRoute({
    id: 'environments.previewToken',
    summary: 'Mint a website preview token',
    description:
      'A pass to one document, in one locale, of this environment, valid for fifteen ' +
      'minutes, and the address on the customer’s own site to open it at — the ' +
      'environment’s `previewUrl` with `token`, `key` and `locale` appended, keeping any ' +
      'query it already carried. **Editors and owners only, and people only:** an API ' +
      'key is refused however it is scoped, because a token that opens unpublished work ' +
      'belongs to somebody accountable for it; a personal access token is that person ' +
      'and is accepted. Thirty a minute per credential. The token is not a credential ' +
      'for this API — the delivery read it opens still needs the site’s delivery key — ' +
      'and it is not stored, so it cannot be revoked one at a time. Set the ' +
      'environment’s preview URL first, or this answers 422 on `_form`.',
    auth: [SESSION_AUTH],
    params: ['project', 'env'],
    body: mintPreviewTokenSchema,
    status: 201,
    response: view('PreviewTokenView'),
    responseDescription: 'The token, when it expires, and the address to open.',
    errors: ['forbidden', 'notFound', 'validation', 'rateLimited', 'unavailable'],
  })
  async mint(@Req() req: Request, @Body() body: unknown): Promise<PreviewTokenView> {
    // People only, in the handler rather than in a guard: `ProjectRoleGuard`
    // answers "may this caller work on this project", and a CLI key holding
    // `content:write` genuinely may. What is refused here is narrower and is
    // this route's own rule — the same shape `projects.controller.ts`'s
    // `userIdOf` uses, narrowing the actor rather than trusting a guard to
    // have done it.
    if (req.actor?.kind !== 'user') throw new ForbiddenException(NEEDS_A_PERSON)

    const parsed = mintPreviewTokenSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_OPEN)
    }
    const project = projectOf(req)
    return this.preview.mint(
      project,
      environmentOf(req),
      parsed.data.key,
      resolveLocale(project, parsed.data.locale, COULD_NOT_OPEN),
    )
  }
}
```

`apps/api/src/preview/preview.module.ts`:

```ts
import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { ProjectsModule } from '../projects/projects.module'
import { PreviewCoreModule } from './preview-core.module'
import { PreviewController } from './preview.controller'
import { PreviewService } from './preview.service'
import { PreviewMintRateLimitGuard } from './preview-rate-limit.guard'

/**
 * The mint route and nothing else.
 *
 * `ProjectsModule` supplies `ProjectRoleGuard`, `EnvironmentParamGuard` and —
 * through its re-exported `MongooseModule` — the `Document` model the key
 * check reads. `AuthModule` supplies `ActorGuard`. `PreviewCoreModule`
 * supplies the signer, and is the only thing `DeliveryModule` shares with
 * this: delivery must not reach an authenticating guard, and a single module
 * holding both halves would put one in its import graph.
 */
@Module({
  imports: [AuthModule, ProjectsModule, PreviewCoreModule],
  controllers: [PreviewController],
  providers: [PreviewService, PreviewMintRateLimitGuard],
})
export class PreviewModule {}
```

Register `PreviewModule` in `app.module.ts` after `PreviewCoreModule`.

- [ ] **Step 4: The factory client, the contract and the view test**

`apps/api/test/helpers/factory.ts` — beside `webhooks()`:

```ts
export type PreviewTokensClient = {
  mint: (body: { key?: string; locale?: string }) => request.Test
}

/** The mint route of one environment, as whoever `auth` names. */
export function previewTokens(
  app: INestApplication,
  auth: TestAuth,
  projectSlug: string,
  envKey: string,
): PreviewTokensClient {
  const path = `/api/v1/projects/${projectSlug}/envs/${envKey}/preview-tokens`
  return {
    mint: (body) => authorize(request(app.getHttpServer()).post(path), auth).send(body),
  }
}
```

`apps/api/test/openapi.spec.ts` — `ROUTES` gains, between `…/envs/{env}/documents/{key}` and `…/envs/{env}/publish`:

```ts
  '/api/v1/projects/{project}/envs/{env}/preview-tokens',
```

`apps/api/test/views.e2e-spec.ts` — a case of its own:

```ts
  it('answers the mint route as `PreviewTokenView` describes', async () => {
    await request(server)
      .patch(`/api/v1/projects/${slug}/environments/prod`)
      .set('Cookie', cookie)
      .send({ previewUrl: 'https://www.example.com/api/preview' })
      .expect(200)
    const minted = await request(server)
      .post(`/api/v1/projects/${slug}/envs/prod/preview-tokens`)
      .set('Cookie', cookie)
      .send({ key: DOCUMENT_KEY, locale: 'en-US' })
      .expect(201)
    expect(() => previewTokenViewSchema.parse(minted.body)).not.toThrow()
  })
```

(`DOCUMENT_KEY` is whatever the surrounding suite already seeded; reuse its constant rather than seeding again.)

```bash
npm run openapi && npm test -w apps/api -- preview-mint.e2e-spec openapi.spec views.e2e-spec
npm run lint
```

- [ ] **Step 5: Commit**

`docs/superpowers/specs/2026-09-20-quillet-draft-preview-design.md` §5's second bullet gains: "The three refusals are ordered preview-URL, locale, key: the `_form` sentence is the one with an instruction attached and is true of the environment whatever document was asked for, while the 404 is about the document. A soft-deleted row is not 'in the environment' and gets the 404."

```bash
git add apps/api/src/preview apps/api/src/app.module.ts apps/api/src/openapi/components.ts apps/api/test openapi.json docs/superpowers/specs
git commit -m "feat: mint a website preview token

Editors and owners, people only: an API key is refused however it is scoped,
because a pass to unpublished work belongs to somebody accountable for it,
and a personal access token is that somebody. Thirty a minute per credential.
The answer is the token, its expiry and the address to open — the
environment's preview URL with the scope appended, keeping any query it
already carried."
```

---

### Task 4: Delivery — `preview=` on `content` and `list`

**Files:**
- Create: `apps/api/test/delivery-preview.e2e-spec.ts`
- Modify: `apps/api/src/delivery/{inputs.ts, http-cache.ts, delivery.controller.ts, delivery-query.service.ts, views.ts, views.schema.ts, delivery.module.ts}`, `apps/api/src/documents/{publishing.service.ts, resolver.service.ts, resolved.ts}`, `apps/api/test/{helpers/factory.ts, resolver.spec.ts, delivery.e2e-spec.ts}`, `openapi.json`

**Interfaces:**
- Consumes: `PreviewTokenSigner.verify` (Task 2); `deliveryOf`, `contextOf`; `deepMergeWithFallbacks`; `DeliveryCacheService.remember` (deliberately *not* called on a preview).
- Produces:
  - `type ReadSource = 'published' | 'draft'` (`documents/resolver.service.ts`)
  - `PublishingService.currentVersionByKey(projectId, envId, key, locale): Promise<DocumentVersionDocument | null>`
  - `ResolverService.resolve(ctx, key, locale, at, depth, source)`
  - `ResolvedMeta.publishedAt: string | null`, `ResolvedMeta.preview?: true`
  - `DeliveryItemView.publishedAt: string | null`
  - `DeliveryQueryService.list(ctx, query, source)`
  - `CacheMode = 'live' | 'pinned' | 'preview'`, `withCacheHeaders(req, res, hash, mode)`
  - `BOTH_PREVIEW_AND_AT = 'Choose a preview or an instant, not both.'`, `PREVIEW_NOT_VALID = 'The preview token is not valid for this request.'`
  - factory: `DeliveryContentQuery.preview`, `DeliveryListQuery.preview`

- [ ] **Step 1: The failing e2e — every case of spec §9**

`apps/api/test/delivery-preview.e2e-spec.ts` (new). It reuses `delivery.e2e-spec.ts`'s fixture shape but seeds a project of its own, because it publishes and unpublishes and the other suite asserts on a fixed tree:

```ts
import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { EnvironmentsService } from '../src/environments/environments.service'
import { PreviewTokenSigner, type PreviewScope } from '../src/preview/preview-token'
import {
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  registerAndLogin,
  type DeliveryClient,
  type DocumentsClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

describe('previewing drafts through delivery', () => {
  let harness: TestApp
  let app: INestApplication
  let api: DocumentsClient
  let d: DeliveryClient
  let signer: PreviewTokenSigner
  let scope: Omit<PreviewScope, 'key' | 'locale'>
  let slug: string

  /** A live token for one document and locale of this environment. */
  const tokenFor = (key: string, locale = 'en-US', now?: Date) =>
    signer.mint({ ...scope, key, locale }, now).token

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    signer = app.get(PreviewTokenSigner)

    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE'],
    })
    slug = project.slug
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)

    const key = await createKey(app, cookie, slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'prod',
    })
    api = docs(app, cookie, slug, 'prod')
    d = delivery(app, slug, 'prod', basicAuth(key.keyId, key.secret))
    scope = {
      projectId: project.id,
      envId: (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString(),
    }

    // Published, then edited: the classic "unpublished changes" case.
    await api.put('landing/hero', 'en-US', {
      type: 'json',
      content: { title: 'Live', cta: 'Buy' },
    })
    await api.publish([{ key: 'landing/hero', locale: 'en-US' }]).expect(200)
    await api.put('landing/hero', 'en-US', {
      type: 'json',
      content: { title: 'Drafted', cta: 'Buy now' },
    })
    // A German translation saved and never published, over an English default.
    await api.put('landing/hero', 'de-DE', { type: 'json', content: { title: 'Entwurf' } })

    // Never published at all, and pointing at a component that is also a draft.
    await api.put('components/cta', 'en-US', { type: 'json', content: { label: 'Draft CTA' } })
    await api.put('landing/new', 'en-US', {
      type: 'json',
      content: { title: 'Brand new', cta: { $ref: 'components/cta' } },
    })
    // A reference to a key nothing has ever written: a broken reference, in a
    // preview exactly as in a published read.
    await api.put('landing/broken', 'en-US', {
      type: 'json',
      content: { cta: { $ref: 'components/missing' } },
    })
    // A folder whose `_index` is a draft, holding a draft page.
    await api.put('guides/_index', 'en-US', { type: 'json', content: { title: 'Guides' } })
    await api.put('guides/first', 'en-US', { type: 'json', content: { body: 'first' } })
  })

  afterAll(async () => {
    await harness?.close()
  })

  it('serves the draft, and says so', async () => {
    const res = await d
      .content('landing/hero', { locale: 'en-US', preview: tokenFor('landing/hero') })
      .expect(200)
    expect(res.body.content).toEqual({ title: 'Drafted', cta: 'Buy now' })
    expect(res.body._meta.preview).toBe(true)
    expect(res.body._meta.version).toBe(2)
    expect(res.body._meta.publishedAt).not.toBeNull()

    // And without the token, the reader still gets what is live.
    const live = await d.content('landing/hero', { locale: 'en-US' }).expect(200)
    expect(live.body.content).toEqual({ title: 'Live', cta: 'Buy' })
    expect(live.body._meta.preview).toBeUndefined()
  })

  it('serves a document that has never been published, with a null publishedAt', async () => {
    await d.content('landing/new').expect(404)
    const res = await d
      .content('landing/new', { preview: tokenFor('landing/new') })
      .expect(200)
    expect(res.body._meta.publishedAt).toBeNull()
    expect(res.body._meta.preview).toBe(true)
  })

  it('inlines references from the referenced documents’ drafts', async () => {
    const res = await d
      .content('landing/new', { preview: tokenFor('landing/new') })
      .expect(200)
    expect(res.body.content.cta).toEqual({ label: 'Draft CTA' })
    expect(res.body._meta.refs).toEqual([
      expect.objectContaining({ path: 'cta', key: 'components/cta' }),
    ])
  })

  it('leaves a reference to a key with no draft broken, as a published read does', async () => {
    const res = await d
      .content('landing/broken', { preview: tokenFor('landing/broken') })
      .expect(200)
    expect(res.body.content.cta).toBeNull()
    expect(res.body._meta.refs).toEqual([
      expect.objectContaining({ key: 'components/missing', missing: true }),
    ])
  })

  it('merges a draft translation over the default locale’s current version', async () => {
    const res = await d
      .content('landing/hero', { locale: 'de-DE', preview: tokenFor('landing/hero', 'de-DE') })
      .expect(200)
    // `title` is the German draft; `cta` falls through to the English *draft*,
    // not to what is published — the preview is one consistent moment.
    expect(res.body.content).toEqual({ title: 'Entwurf', cta: 'Buy now' })
    expect(res.body._meta.resolvedLocale).toBe('de-DE')
    expect(res.body._meta.fallbacks).toEqual(['cta'])
  })

  it('refuses a token minted for another key, locale, environment or project', async () => {
    const sentence = 'The preview token is not valid for this request.'
    const refuse = async (token: string, key = 'landing/hero', locale = 'en-US') => {
      const res = await d.content(key, { locale, preview: token }).expect(401)
      expect(res.body).toEqual({ error: 'unauthorized', message: sentence })
      // The token is nowhere in the answer.
      expect(JSON.stringify(res.body)).not.toContain(token.slice(3, 20))
    }

    await refuse(tokenFor('landing/new'))
    await refuse(tokenFor('landing/hero', 'de-DE'))
    await refuse(signer.mint({ ...scope, envId: scope.projectId, key: 'landing/hero', locale: 'en-US' }).token)
    await refuse(signer.mint({ ...scope, projectId: scope.envId, key: 'landing/hero', locale: 'en-US' }).token)
    await refuse('qp_not-a-token.at-all')
    await refuse('')
  })

  it('refuses an expired token with the same sentence', async () => {
    const stale = tokenFor('landing/hero', 'en-US', new Date(Date.now() - 901_000))
    const res = await d.content('landing/hero', { preview: stale }).expect(401)
    expect(res.body.message).toBe('The preview token is not valid for this request.')
  })

  it('matches the locale after defaulting, so an omitted locale is the project default', async () => {
    // The token names `en-US`; the request names none, which *is* `en-US`.
    await d.content('landing/hero', { preview: tokenFor('landing/hero') }).expect(200)
  })

  it('refuses a preview and an instant together', async () => {
    const res = await d
      .content('landing/hero', { preview: tokenFor('landing/hero'), at: '2026-09-20T09:00:00Z' })
      .expect(422)
    expect(res.body).toMatchObject({
      error: 'validation_failed',
      message: 'Could not read the content.',
      fields: { preview: 'Choose a preview or an instant, not both.' },
    })

    const listed = await d
      .list({ prefix: 'landing/', preview: tokenFor('landing/hero'), at: '2026-09-20T09:00:00Z' })
      .expect(422)
    expect(listed.body).toMatchObject({
      message: 'Could not list the content.',
      fields: { preview: 'Choose a preview or an instant, not both.' },
    })
  })

  it('answers no-store and no ETag, and never a 304', async () => {
    const token = tokenFor('landing/hero')
    const res = await d.content('landing/hero', { preview: token }).expect(200)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.headers.etag).toBeUndefined()

    // `*` matches any entity that exists; a published read answers 304 for it.
    await d.content('landing/hero', { preview: token }).set('If-None-Match', '*').expect(200)

    const listed = await d.list({ prefix: 'landing/', preview: token }).expect(200)
    expect(listed.headers['cache-control']).toBe('no-store')
    expect(listed.headers.etag).toBeUndefined()
  })

  it('leaves the delivery cache untouched, in both directions', async () => {
    const token = tokenFor('landing/hero')

    // Warm the cache and record what a reader holds.
    const before = await d.content('landing/hero', { locale: 'en-US' }).expect(200)
    const beforeList = await d.list({ prefix: 'landing/' }).expect(200)

    await d.content('landing/hero', { locale: 'en-US', preview: token }).expect(200)
    await d.list({ prefix: 'landing/', preview: token }).expect(200)

    // The published answer is the same answer, byte for byte: the preview
    // neither read an entry nor wrote one, so there is nothing for a reader's
    // conditional request to have been invalidated by.
    const after = await d.content('landing/hero', { locale: 'en-US' }).expect(200)
    expect(after.headers.etag).toBe(before.headers.etag)
    expect(after.body.content).toEqual({ title: 'Live', cta: 'Buy' })
    const afterList = await d.list({ prefix: 'landing/' }).expect(200)
    expect(afterList.headers.etag).toBe(beforeList.headers.etag)

    // And the reader's own copy is still current.
    await d
      .content('landing/hero', { locale: 'en-US' })
      .set('If-None-Match', before.headers.etag)
      .expect(304)
  })

  it('lists drafts, with publishedAt null for the unpublished', async () => {
    const token = tokenFor('landing/hero')
    const live = await d.list({ prefix: 'landing/' }).expect(200)
    expect(live.body.items.map((item: { key: string }) => item.key)).toEqual(['landing/hero'])

    const preview = await d.list({ prefix: 'landing/', preview: token }).expect(200)
    const items = preview.body.items as { key: string; version: number; publishedAt: string | null }[]
    expect(items.map((item) => item.key).sort()).toEqual([
      'landing/broken',
      'landing/hero',
      'landing/new',
    ])
    expect(items.find((item) => item.key === 'landing/new')?.publishedAt).toBeNull()
    expect(items.find((item) => item.key === 'landing/hero')?.version).toBe(2)
  })

  it('draws folders from the current `_index` drafts', async () => {
    const token = tokenFor('landing/hero')
    // Nothing under `guides/` is published, so a reader sees no such folder.
    expect((await d.list({}).expect(200)).body.folders).toEqual([])

    const preview = await d.list({ preview: token }).expect(200)
    expect(preview.body.folders).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: 'guides/', title: 'Guides' })]),
    )
  })

  it('lets a `list` token name any key of the environment, because a listing is not one document', async () => {
    // The scope's key and locale are checked on `content` only (§6); a listing
    // has no single key to compare against, and the token still binds the
    // project and the environment.
    await d.list({ prefix: 'guides/', preview: tokenFor('landing/new') }).expect(200)
  })

  it('never serves a folder `_index` or a schema as content, preview or not', async () => {
    await d.content('guides/_index', { preview: tokenFor('guides/_index') }).expect(404)
  })

  it('still needs the delivery key', async () => {
    await request(app.getHttpServer())
      .get(`/d/v1/${slug}/prod/content/landing/new?preview=${tokenFor('landing/new')}`)
      .expect(401)
  })
})
```

Add `preview?: string` to `DeliveryContentQuery` and `DeliveryListQuery` in `apps/api/test/helpers/factory.ts` — `query()` already drops `undefined`.

```bash
npm test -w apps/api -- delivery-preview.e2e-spec     # fails from the first case
```

- [ ] **Step 2: Reading a draft — `currentVersionByKey` and `ReadSource`**

`apps/api/src/documents/publishing.service.ts`, beside `versionAtByKey`:

```ts
  /**
   * The document's **current** version — the draft — for a key and locale.
   *
   * `versionAtByKey`'s twin, and deliberately not a flag on it: that method's
   * whole subject is the publish timeline (`at`, `unpublishedAt`, the
   * inclusive deletion bound), and none of it applies here. A draft has no
   * interval; there is one current version and it is the one the row points at.
   *
   * A soft-deleted document serves nothing, in a preview as in a published
   * read: the row is kept so the key can come back, not so a token can open it.
   */
  async currentVersionByKey(
    projectId: IdLike,
    envId: IdLike,
    key: string,
    locale: string,
  ): Promise<DocumentVersionDocument | null> {
    const document = await this.documents
      .findOne({
        projectId: new Types.ObjectId(projectId),
        envId: new Types.ObjectId(envId),
        key,
        locale,
        deletedAt: null,
      })
      .select({ currentVersionId: 1 })
      .exec()
    if (!document?.currentVersionId) return null
    return this.versions.findById(document.currentVersionId).exec()
  }
```

`apps/api/src/documents/resolved.ts`:

```ts
  /** When that version went live, as ISO 8601 — `null` in a preview of a document that never has. */
  publishedAt: string | null
```

and, beside `refsTruncated`:

```ts
  /**
   * Present, and `true`, exactly when this answer came from a preview token:
   * the body is the draft, not what a reader is being served. Absent on every
   * published read, so nothing about a published answer — its shape, its hash
   * or its ETag — moved when previewing was added.
   */
  preview?: true
```

`apps/api/src/documents/resolver.service.ts`:

```ts
/**
 * Which version of a document a resolution reads.
 *
 * `published` is the public API's answer and the only one a reader can reach.
 * `draft` is the preview token's, and it changes exactly one thing — which
 * version each locale contributes. The merge, the reference inlining, the
 * asset inlining and the schema binding are the same code, which is the whole
 * point: a preview that resolved differently would be a preview of a page
 * nobody is going to get.
 */
export type ReadSource = 'published' | 'draft'
```

`InlineSession` gains `source: ReadSource` beside `at`, `resolve` takes it as a sixth argument (required, for the reason `depth` is), and `read` picks the lookup:

```ts
    const lookup = (wanted: string) =>
      session.source === 'draft'
        ? this.publishing.currentVersionByKey(ctx.projectId, ctx.envId, key, wanted)
        : this.publishing.versionAtByKey(ctx.projectId, ctx.envId, key, wanted, at)
    const [requestedVersion, fallbackVersion] = await Promise.all([
      lookup(locale),
      wantsDefault ? null : lookup(ctx.defaultLocale),
    ])
```

and the `_meta` of `read`:

```ts
        // In a preview this is the current version's number, which is what the
        // editor is looking at; in a published read it is still the version
        // that supplied the body.
        version: resolution.source.version.number,
        // Null where the document has never been published (§6). On a
        // published read `versionAtByKey` only ever answers with a published
        // version, so the fallback to `createdAt` is unreachable there and
        // kept only so the type is honest without an assertion.
        publishedAt:
          session.source === 'draft'
            ? (resolution.source.version.publishedAt?.toISOString() ?? null)
            : (
                resolution.source.version.publishedAt ?? resolution.source.version.createdAt
              ).toISOString(),
```

and `resolve` sets the flag on the root only, beside `refsTruncated`:

```ts
    const flagged =
      source === 'draft'
        ? { ...withAssets, _meta: { ...withAssets._meta, preview: true as const } }
        : withAssets
    if (!session.budget.truncated) return flagged
    return { ...flagged, _meta: { ...flagged._meta, refsTruncated: true } }
```

`apps/api/src/delivery/views.schema.ts` — `resolvedMetaSchema.publishedAt` becomes `nullableIsoDateTime` (already exported by `openapi/wire.ts`), gains `preview: z.literal(true).optional()` with the docblock above, and `deliveryItemSchema.publishedAt` becomes `nullableIsoDateTime`. Both comments say the null is a preview of something never published.

`apps/api/test/resolver.spec.ts` — the one caller:

```ts
      resolve: (key, locale, at = null) =>
        resolver.resolve(ctx, key, locale, at, DEFAULT_REF_DEPTH, 'published'),
```

- [ ] **Step 3: Listing drafts**

`apps/api/src/delivery/views.ts` — `toItemView` takes the source so it can answer `null`:

```ts
export function toItemView(
  row: ItemRow,
  version: ItemVersion,
  schema: string | null,
): DeliveryItemView {
  return {
    …
    // Null where the version has never been published, which only a preview
    // listing can reach: `published()` selects on the published pointer, so a
    // published listing's version always has an instant.
    publishedAt: version.publishedAt?.toISOString() ?? null,
    …
  }
}
```

(The `?? version.createdAt` fallback goes: it existed only to keep the type honest, and the type is now honest.)

`apps/api/src/delivery/delivery-query.service.ts`:

```ts
  async list(ctx: ResolveContext, query: ListQuery, source: ReadSource): Promise<DeliveryListView> {
    const rows = await this.candidates(ctx, query)
    const live = source === 'draft' ? await this.current(rows) : await this.published(rows, query.at)
```

`candidates` gains `currentVersionId` to its `select` (one more field on a query it already issues), `CandidateRow` gains `currentVersionId: Types.ObjectId | null`, and:

```ts
  /**
   * The rows that have a current version, with it — every draft included.
   *
   * `published()`'s twin, and a third of it: there is no interval to intersect
   * and no instant to intersect it with, so it is one `$in` over the pointers
   * the rows already carry. A row with no current version at all — created and
   * never saved, which the API does not produce — is simply absent, as a row
   * with nothing published is from `published()`.
   *
   * Everything downstream is unchanged: the locale collapse, the folder tree,
   * the `_index` settings and the schema binding all work on `LiveRow`s and do
   * not ask where the version came from. That is what makes a preview listing
   * the same navigation a reader will get once it is published.
   */
  private async current(rows: CandidateRow[]): Promise<LiveRow[]> {
    const ids = rows
      .map((row) => row.currentVersionId)
      .filter((id): id is Types.ObjectId => id !== null && id !== undefined)
    if (ids.length === 0) return []
    const versions = await this.versions.find({ _id: { $in: ids } }).exec()
    const byId = new Map(versions.map((version) => [String(version._id), version]))
    return rows.flatMap((row) => {
      const version = row.currentVersionId ? byId.get(String(row.currentVersionId)) : undefined
      return version ? [{ row, version }] : []
    })
  }
```

- [ ] **Step 4: The query parameter, the headers and the controller**

`apps/api/src/delivery/inputs.ts`:

```ts
/** What a request asking for both a preview and an instant is told (§6). */
export const BOTH_PREVIEW_AND_AT = 'Choose a preview or an instant, not both.'
```

Both query schemas gain:

```ts
  preview: z
    .string()
    .optional()
    .meta({
      description:
        'A preview token from `POST …/envs/{env}/preview-tokens`: answers the draft ' +
        'instead of the published version. Never cached, and not combinable with `at`.',
    }),
```

`ContentQuery` and `ListQuery` gain `preview: string | null`, and both parsers gain:

```ts
  const preview = parsed.data.preview === undefined || parsed.data.preview === '' ? null : parsed.data.preview
  const at = parseAt(parsed.data.at, COULD_NOT_READ)
  // On `preview` rather than on `at`: `at` is the parameter that has always
  // been there, and the one a caller removes is the one they just added.
  if (preview !== null && at !== null) {
    throw new FieldValidationException({ preview: BOTH_PREVIEW_AND_AT }, COULD_NOT_READ)
  }
```

(with `COULD_NOT_LIST` in `parseListQuery`).

`apps/api/src/delivery/http-cache.ts`:

```ts
/**
 * A preview read is never cached and never revalidated.
 *
 * `no-store` as a pinned read answers, and — unlike a pinned read — **no
 * `ETag`**. What was live at an instant is immutable and worth a conditional
 * request; a draft changes as somebody types, so an entity tag over it would
 * be a promise the next keystroke breaks. No tag also means no 304, which is
 * what keeps the "leaves the cache untouched" property honest at the edge as
 * well as in Redis.
 */
export type CacheMode = 'live' | 'pinned' | 'preview'

export function withCacheHeaders(
  req: Request,
  res: Response,
  contentHash: string,
  mode: CacheMode,
): { notModified: boolean } {
  res.setHeader('Vary', 'Authorization')
  if (mode === 'preview') {
    res.setHeader('Cache-Control', PINNED)
    return { notModified: false }
  }
  const etag = `W/"${contentHash}"`
  res.setHeader('ETag', etag)
  res.setHeader('Cache-Control', mode === 'pinned' ? PINNED : LIVE)
  …
}
```

`apps/api/src/delivery/delivery.controller.ts` — inject the signer, add the scope check, and take the bypass:

```ts
/** The 401 a preview read gets, whatever is wrong with the token (§6). */
export const PREVIEW_NOT_VALID = 'The preview token is not valid for this request.'
```
```ts
  /**
   * The scope a `preview=` token opens, or a 401.
   *
   * One sentence for expired, wrong scope and malformed alike: the caller is
   * the public web, and telling them *which* of the three it was is telling
   * them how to get closer. `key` is compared only where there is one — a
   * listing is not one document — and the locale compared is the request's
   * *after* defaulting, so a token for `en-US` opens `?locale=` on a project
   * whose default is `en-US`.
   */
  private scopeOf(
    ctx: DeliveryReadContext,
    token: string,
    document: { key: string; locale: string } | null,
  ): void {
    const scope = this.preview.verify(token)
    const matches =
      scope !== null &&
      scope.projectId === ctx.projectId &&
      scope.envId === ctx.envId &&
      (document === null || (scope.key === document.key && scope.locale === document.locale))
    if (!matches) throw new UnauthorizedException(PREVIEW_NOT_VALID)
  }
```

`content`:

```ts
    const { locale, at, refs, preview } = parseContentQuery(project, query)
    const key = parseDeliveryKey(joinKey(raw))
    const ctx = contextOf(req)
    if (preview) this.scopeOf(ctx, preview, { key, locale })

    const produce = async (): Promise<ResolvedDocument | null> => {
      const resolved = await this.resolver.resolve(
        ctx,
        key,
        locale,
        at,
        refs,
        preview ? 'draft' : 'published',
      )
      return resolved === null ? null : structuredClone(resolved)
    }

    // A preview takes the pinned read's bypass and goes one further: what a
    // draft says is nobody else's answer, nothing would invalidate it, and an
    // entry keyed without the token would serve a draft to a reader.
    const document = at || preview ? await produce() : await this.cache.remember(…)
    if (!document) throw new NotFoundException(NOT_FOUND)

    const { notModified } = withCacheHeaders(
      req,
      res,
      document._meta.contentHash,
      preview ? 'preview' : at ? 'pinned' : 'live',
    )
```

`list` is the same shape, with `this.scopeOf(ctx, parsed.preview, null)` and `this.queries.list(ctx, parsed, parsed.preview ? 'draft' : 'published')`.

The two `@ApiRoute` descriptions gain a paragraph:

> `preview=<token>` answers the **draft** instead of the published version: the document's current version merged with the default locale's current version by the same per-field fallback, references inlined from *their* drafts, and `_meta.preview: true`. A listing with a token includes every document that has a current version, `publishedAt: null` for those never published, and draws its folders from the current `_index` documents. A preview is never cached anywhere — `Cache-Control: no-store`, no `ETag`, no 304 — and is refused with 401 if the token does not name this project, this environment and (on `content`) this key and locale. `preview` and `at` together is a 422.

and `errors` on both gains `'unauthorized'`. `CACHE_HEADERS`' `Cache-Control` description gains "…and for a `?preview=` read, which also carries no `ETag`."

`delivery.module.ts` imports `PreviewCoreModule`.

- [ ] **Step 5: Green, and the contract**

```bash
npm run openapi
npm test -w apps/api -- delivery-preview.e2e-spec delivery.e2e-spec resolver.spec views.e2e-spec openapi.spec
npm test -w apps/api          # the whole suite: publishedAt became nullable in two views
npm run lint
```

`delivery.e2e-spec.ts` needs no new case — its existing "never published" and ETag assertions are exactly the property Task 4 must not move — but its `_meta.publishedAt` expectations are checked to still be strings, and any `toEqual` on a full `_meta` object is left alone because `preview` is absent on a published read.

- [ ] **Step 6: Commit**

`docs/superpowers/specs/2026-09-20-quillet-draft-preview-design.md` §6 gains: "`list` checks the project and the environment only: a listing is not one document, and a token's key and locale have nothing to compare against. `content` still checks all four, so a token cannot be widened into a reader of the whole environment's bodies." and "A preview answers no `ETag` at all, where an `at=` read still answers one: an instant is immutable and worth revalidating, a draft is not."

```bash
git add apps/api/src apps/api/test openapi.json docs/superpowers/specs
git commit -m "feat: serve drafts through delivery with a preview token

One argument through the resolver decides which version each locale
contributes; the merge, the references, the assets and the schema binding are
the same code, so a preview is the page the reader will get rather than a
second rendering of it. The read takes the pinned bypass and goes one
further — no ETag and no 304, because a draft changes as somebody types —
and a published read before and after answers the same ETag."
```

---

### Task 5: Dashboard — the environment Edit dialog, the hooks and the double

**Files:**
- Create: `apps/dashboard/src/api/hooks/preview.ts`, `apps/dashboard/src/components/settings/environment-dialog.tsx`
- Modify: `apps/dashboard/src/api/schema.d.ts` (regenerated), `src/api/hooks/environments.ts`, `src/components/settings/environments-panel.tsx`, `src/lib/copy.ts`, `apps/dashboard/test/msw/fixtures.ts`, `test/msw/handlers.ts`, `test/settings/environments.test.tsx`

**Interfaces:**
- Consumes: `operations['environments.update']`, `operations['environments.previewToken']`, `components['schemas']['PreviewTokenView']` from the regenerated `schema.d.ts`; `useApiForm`, `ApiForm`, `Field`, `Input`, `Dialog…`, `Button`; `qk.environments`, `qk.environment`.
- Produces: `useUpdateEnvironment(slug)`; `useMintPreviewToken(slug, env)`; `EnvironmentDialog`; `copy.previewUrlHelp`, `copy.setPreviewUrlFirst`, `copy.contentPreview`.

- [ ] **Step 1: The types, and the double**

```bash
source ~/.nvm/nvm.sh && nvm use 26
npm run api:types
grep -q '"environments.update"' apps/dashboard/src/api/schema.d.ts && \
  grep -q 'PreviewTokenView' apps/dashboard/src/api/schema.d.ts && echo contract-ok
```

`apps/dashboard/test/msw/fixtures.ts` — both environment fixtures gain `previewUrl`:

```ts
  environments: [
    { id: 'e1', key: 'main', name: 'Main', isDefault: true, previewUrl: null, createdAt: NOW },
    {
      id: 'e2',
      key: 'staging',
      name: 'Staging',
      isDefault: false,
      previewUrl: 'https://staging.example.com/api/preview',
      createdAt: NOW,
    },
  ] satisfies EnvironmentView[],
```

`POST …/environments` in `handlers.ts` gains `previewUrl: null` on the row it creates.

`apps/dashboard/test/msw/handlers.ts` — the API's own sentences, beside the webhook ones:

```ts
/** The preview routes' own sentences (`apps/api/src/preview/inputs.ts`), verbatim. */
const COULD_NOT_SAVE_ENVIRONMENT = 'Could not save the environment.'
const COULD_NOT_OPEN_PREVIEW = 'Could not open the preview.'
const NO_PREVIEW_URL = 'Set a website preview URL for this environment first.'
const NEEDS_A_PERSON = 'This needs a person: sign in or use a personal token.'
```

and the two routes, `PATCH` beside the existing `GET …/environments/:env`:

```ts
  http.patch('/api/v1/projects/:project/environments/:env', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const environment = state.environments.find((env) => env.key === String(params.env))
    if (!environment) return envelope(404, 'not_found', NO_SUCH_ENVIRONMENT)
    const body = (await request.json()) as { name?: string; previewUrl?: string | null }

    if (body.name !== undefined) {
      if (body.name.trim() === '') {
        return invalid({ name: 'Enter a name.' }, COULD_NOT_SAVE_ENVIRONMENT)
      }
      environment.name = body.name.trim()
    }
    if (body.previewUrl !== undefined) {
      // The API's own rule, as much of it as a double can hold: the scheme,
      // the userinfo and the length are decidable here, and the DNS half is
      // not — `webhook-egress.e2e-spec.ts` is where that is proved.
      if (body.previewUrl !== null) {
        const sentence = checkUrlLikeTheApi(body.previewUrl)
        if (sentence) return invalid({ previewUrl: sentence }, COULD_NOT_SAVE_ENVIRONMENT)
      }
      environment.previewUrl = body.previewUrl === null ? null : body.previewUrl.trim()
    }
    return HttpResponse.json(environment)
  }),

  http.post('/api/v1/projects/:project/envs/:env/preview-tokens', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'editor')
    if (denied) return denied
    const environment = state.environments.find((env) => env.key === String(params.env))
    if (!environment) return envelope(404, 'not_found', NO_SUCH_ENVIRONMENT)
    if (environment.previewUrl === null) {
      return invalid({ _form: NO_PREVIEW_URL }, COULD_NOT_OPEN_PREVIEW)
    }
    const body = (await request.json()) as { key?: string; locale?: string }
    const key = body.key ?? ''
    const locale = body.locale ?? fx.project.defaultLocale
    if (!documentExists(key, locale)) return envelope(404, 'not_found', NO_SUCH_DOCUMENT)

    // A token shaped like the real one — `qp_` and two base64url halves — so a
    // test asserting on the opened URL asserts on the shape the API answers.
    const token = `qp_${btoa(`${key}.${locale}`).replace(/[+/=]/g, '')}.c2lnbmF0dXJl`
    const url = new URL(environment.previewUrl)
    url.searchParams.set('token', token)
    url.searchParams.set('key', key)
    url.searchParams.set('locale', locale)
    return HttpResponse.json(
      { token, expiresAt: EXPIRES, url: url.toString() },
      { status: 201 },
    )
  }),
```

with the helper beside the other pure ones at the foot of the file:

```ts
/**
 * The half of the API's URL rule a browser double can decide (`egress-guard.ts`).
 *
 * `null` for a URL the API would accept, or the API's own sentence. The DNS
 * half is deliberately absent: a double that guessed at it would refuse
 * addresses the real API accepts, and the address rule is proved against the
 * real one in `apps/api/test/environments.e2e-spec.ts`.
 */
function checkUrlLikeTheApi(raw: string): string | null {
  const text = raw.trim()
  if (text === '') return 'Enter a URL.'
  if (text.length > 2048) return 'Use at most 2048 characters.'
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return 'Use an https:// URL.'
  }
  if (url.protocol !== 'https:' || url.hostname === '') return 'Use an https:// URL.'
  if (url.username !== '' || url.password !== '') {
    return 'Do not put a username or password in the URL.'
  }
  return null
}
```

(`documentExists(key, locale)` reads `state.documents` the way the existing document handlers do; reuse whatever lookup they already share rather than adding a second one. `NO_SUCH_DOCUMENT` is already declared in this file.)

- [ ] **Step 2: The hooks**

`apps/dashboard/src/api/hooks/environments.ts`:

```ts
type UpdateBody = operations['environments.update']['requestBody']['content']['application/json']

/**
 * Renames an environment, or points it at a preview URL.
 *
 * The answer is written straight into the detail query and the list is
 * invalidated: the list is what the switcher and the settings table draw, and
 * the detail is what the dialog reopens on. Neither is refetched eagerly —
 * nothing reads the environment list through a loader between a save and the
 * next render, which is the case `useDeleteEnvironment` has and this does not.
 */
export function useUpdateEnvironment(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ env, body }: { env: string; body: UpdateBody }): Promise<EnvironmentView> =>
      (await api.PATCH(ENVIRONMENT, { params: { path: { project: slug, env } }, body })).data!,
    onSuccess: (environment) => {
      queryClient.setQueryData(qk.environment(slug, environment.key), (previous: unknown) =>
        previous && typeof previous === 'object' ? { ...previous, ...environment } : previous,
      )
      return queryClient.invalidateQueries({ queryKey: qk.environments(slug) })
    },
  })
}
```

`apps/dashboard/src/api/hooks/preview.ts` (new):

```ts
import { useMutation } from '@tanstack/react-query'
import { api } from '../client'
import type { components, operations } from '../schema'

export type PreviewTokenView = components['schemas']['PreviewTokenView']
type MintBody = operations['environments.previewToken']['requestBody']['content']['application/json']

const MINT = '/api/v1/projects/{project}/envs/{env}/preview-tokens'

/**
 * Mints a pass to one draft on the customer's own site.
 *
 * A mutation with **no cache of its own and `gcTime: 0`**, exactly as
 * `useCreateWebhook` handles a secret: the answer carries a token that opens
 * unpublished content for fifteen minutes, and a settled mutation is otherwise
 * kept five minutes holding its response. Nothing is invalidated, because
 * nothing on the server changed — minting writes no row.
 */
export function useMintPreviewToken(slug: string, env: string) {
  return useMutation({
    mutationFn: async (body: MintBody): Promise<PreviewTokenView> =>
      (await api.POST(MINT, { params: { path: { project: slug, env } }, body })).data!,
    gcTime: 0,
  })
}
```

`src/lib/copy.ts`:

```ts
  /** The Help under the environment's preview URL field (spec §7). */
  previewUrlHelp:
    'Where the site turns a preview token into a page, such as https://www.example.com/api/preview.',
  /** Why **Preview on website** is unavailable (spec §7). */
  setPreviewUrlFirst: 'Set a website preview URL in Settings › Environments.',
  /** The built-in pane, named apart from the website preview (spec §7). */
  contentPreview: 'Content preview',
```

- [ ] **Step 3: The dialog and the row**

`apps/dashboard/src/components/settings/environment-dialog.tsx` (new):

```ts
const schema = z.object({
  name: z.string().trim().min(1, 'Enter a name.'),
  // Deliberately unchecked beyond being a string, for the reason
  // `webhookFormSchema` gives: the address rule depends on the deployment's
  // WEBHOOK_ALLOW_HTTP and on a DNS lookup, and a browser guess that
  // disagreed with the server would refuse a URL the server accepts.
  previewUrl: z.string().trim(),
})
```

```tsx
/**
 * Editing an environment: its name, and where its drafts are previewed (§7).
 *
 * The URL is sent as `null` when the box is empty, because that is how the API
 * spells "clear it" — an empty string is a 422 on the same field, which would
 * be a refusal for the gesture that means "I do not have one". The content is
 * unmounted with the dialog, so a refused URL that was then abandoned is not
 * still sitting in the box the next time it opens.
 */
export function EnvironmentDialog({ slug, environment }: EnvironmentDialogProps) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={`Edit ${environment.name}`}>
          Edit
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit {environment.key}</DialogTitle>
          <DialogDescription>
            The key cannot be changed — it is what published content is addressed by.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <EnvironmentForm slug={slug} environment={environment} onDone={() => setOpen(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function EnvironmentForm({ slug, environment, onDone }: EnvironmentFormProps) {
  const update = useUpdateEnvironment(slug)
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { name: environment.name, previewUrl: environment.previewUrl ?? '' },
    mutate: (values) =>
      update.mutateAsync({
        env: environment.key,
        body: { name: values.name, previewUrl: values.previewUrl === '' ? null : values.previewUrl },
      }),
    onSuccess: onDone,
  })

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field control={form.control} name="name" label="Name">
        {(field) => <Input autoComplete="off" {...field} />}
      </Field>
      <Field
        control={form.control}
        name="previewUrl"
        label="Website preview URL"
        help={copy.previewUrlHelp}
      >
        {(field) => (
          <Input type="url" inputMode="url" autoComplete="off" spellCheck={false} {...field} />
        )}
      </Field>
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={pending}>
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending}>
          Save environment
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}
```

`environments-panel.tsx` — the row's trailing controls become a group, so the default environment gains an Edit too (it is the one most likely to need a preview URL, and only Delete is forbidden on it):

```tsx
              <div className="ml-auto flex items-center gap-2">
                {environment.isDefault ? <Badge variant="secondary">Default</Badge> : null}
                {canManage ? <EnvironmentDialog slug={slug} environment={environment} /> : null}
                {canManage && !environment.isDefault ? (
                  <DeleteEnvironment … />
                ) : null}
              </div>
```

- [ ] **Step 4: The tests**

`apps/dashboard/test/settings/environments.test.tsx` gains:

```ts
  it('sets a preview URL through the Edit dialog', async () => {
    await renderRoute('/p/acme/settings/environments')
    const page = screen.getByRole('main')
    await userEvent.click(await within(page).findByRole('button', { name: 'Edit Main' }))
    const dialog = screen.getByRole('dialog')

    expect(within(dialog).getByLabelText('Website preview URL')).toHaveValue('')
    expect(within(dialog).getByLabelText('Website preview URL')).toHaveAccessibleDescription(
      /Where the site turns a preview token into a page/,
    )

    await userEvent.type(
      within(dialog).getByLabelText('Website preview URL'),
      'https://www.example.com/api/preview',
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save environment' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(state.environments.find((env) => env.key === 'main')?.previewUrl).toBe(
      'https://www.example.com/api/preview',
    )
  })

  it('opens on the URL the environment already has, and clears it when emptied', async () => {
    await renderRoute('/p/acme/settings/environments')
    const page = screen.getByRole('main')
    await userEvent.click(await within(page).findByRole('button', { name: 'Edit Staging' }))
    const dialog = screen.getByRole('dialog')
    const field = within(dialog).getByLabelText('Website preview URL')
    expect(field).toHaveValue('https://staging.example.com/api/preview')

    await userEvent.clear(field)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save environment' }))

    await waitFor(() =>
      expect(state.environments.find((env) => env.key === 'staging')?.previewUrl).toBeNull(),
    )
  })

  it('puts the API’s refusal under the URL field', async () => {
    await renderRoute('/p/acme/settings/environments')
    const page = screen.getByRole('main')
    await userEvent.click(await within(page).findByRole('button', { name: 'Edit Main' }))
    const dialog = screen.getByRole('dialog')

    await userEvent.type(
      within(dialog).getByLabelText('Website preview URL'),
      'http://www.example.com/api/preview',
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save environment' }))

    await waitFor(() =>
      expect(within(dialog).getByLabelText('Website preview URL')).toHaveAccessibleDescription(
        /Use an https:\/\/ URL\./,
      ),
    )
    expect(within(dialog).queryByTestId('form-banner')).toBeNull()
  })

  it('offers no Edit to somebody who cannot manage the project', async () => {
    state.role = 'editor'
    await renderRoute('/p/acme/settings/environments')
    const page = screen.getByRole('main')
    await within(page).findByText('Main')
    expect(within(page).queryByRole('button', { name: 'Edit Main' })).toBeNull()
  })
```

(The last case sets the role the way the existing owner-only cases in this file do; match them rather than inventing a second mechanism.)

A new `apps/dashboard/test/api/preview.test.ts`, beside `test/api/webhooks.test.ts`:

```ts
  it('mints a token and hands back the composed url', async () => {
    const { result } = renderHookWithClient(() => useMintPreviewToken('acme', 'staging'))
    const minted = await result.current.mutateAsync({ key: 'landing/hero', locale: 'en-US' })
    const url = new URL(minted.url)
    expect(url.origin + url.pathname).toBe('https://staging.example.com/api/preview')
    expect(url.searchParams.get('token')).toBe(minted.token)
    expect(url.searchParams.get('key')).toBe('landing/hero')
    expect(url.searchParams.get('locale')).toBe('en-US')
  })

  it('surfaces the API’s `_form` sentence when the environment has no URL', async () => {
    const { result } = renderHookWithClient(() => useMintPreviewToken('acme', 'main'))
    await expect(
      result.current.mutateAsync({ key: 'landing/hero', locale: 'en-US' }),
    ).rejects.toMatchObject({ message: expect.stringContaining('Could not open the preview.') })
  })
```

(`renderHookWithClient` is whatever `test/api/webhooks.test.ts` already uses; reuse it.)

```bash
npm test -w apps/dashboard -- settings/environments api/preview
npm run lint
```

- [ ] **Step 5: Commit**

```bash
git add apps/dashboard/src apps/dashboard/test
git commit -m "feat: let an owner set an environment's website preview URL

An Edit dialog on every row, the default one included — it is the environment
most likely to need the URL, and only Delete is forbidden on it. The field is
sent as null when emptied, because that is how the API spells 'clear it', and
the address is deliberately unchecked in the browser: the rule depends on the
deployment's own switches and on a DNS lookup, and a guess that disagreed
would refuse URLs the server accepts."
```

---

### Task 6: Dashboard — **Preview on website**, and **Content preview**

**Files:**
- Create: `apps/dashboard/src/components/versions/website-preview-button.tsx`, `apps/dashboard/test/versions/website-preview.test.tsx`, `apps/dashboard/e2e/website-preview.spec.ts`
- Modify: `src/components/editor/document-editor.tsx`, `src/components/editor/editor-toolbar.tsx`, `src/components/builder/use-builder-draft.ts`, `apps/dashboard/e2e/helpers.ts`, `e2e/component-states.spec.ts`, `e2e/a11y.spec.ts`, `apps/dashboard/test/editor/*` (whichever asserts on the toggle's label)

**Interfaces:**
- Consumes: `useMintPreviewToken` (Task 5); `environmentsQuery`; `errorMessage` (`@/api/errors`); `copy.setPreviewUrlFirst`, `copy.contentPreview`; `Tooltip`, `TooltipContent`, `TooltipTrigger`; `Button`.
- Produces: `WebsitePreviewButton({ slug, env, documentKey, locale })`.

- [ ] **Step 1: The failing component test**

`apps/dashboard/test/versions/website-preview.test.tsx`:

```tsx
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, delay } from 'msw'
import { renderWithClient } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { WebsitePreviewButton } from '@/components/versions/website-preview-button'
import { copy } from '@/lib/copy'

/** A tab handle that records what was done to it. */
function fakeTab() {
  return { location: { replace: vi.fn() }, close: vi.fn(), opener: {} as unknown }
}

describe('WebsitePreviewButton', () => {
  let open: ReturnType<typeof vi.fn>

  beforeEach(() => {
    open = vi.fn(() => fakeTab())
    vi.stubGlobal('open', open)
  })
  afterEach(() => vi.unstubAllGlobals())

  const render = (env: string) =>
    renderWithClient(
      <WebsitePreviewButton slug="acme" env={env} documentKey="landing/hero" locale="en-US" />,
    )

  it('opens a tab synchronously, then navigates it to the minted url', async () => {
    render('staging')
    const button = await screen.findByRole('button', { name: 'Preview on website' })
    await userEvent.click(button)

    // The tab is opened in the click itself, before anything is awaited: a
    // browser only lets a script open one while it is handling a gesture, and
    // a tab opened after the mint resolved would be blocked as a pop-up.
    expect(open).toHaveBeenCalledTimes(1)
    const tab = open.mock.results[0].value

    await waitFor(() => expect(tab.location.replace).toHaveBeenCalledTimes(1))
    const url = new URL(tab.location.replace.mock.calls[0][0] as string)
    expect(url.origin + url.pathname).toBe('https://staging.example.com/api/preview')
    expect(url.searchParams.get('key')).toBe('landing/hero')
    expect(url.searchParams.get('locale')).toBe('en-US')
    expect(url.searchParams.get('token')).toMatch(/^qp_/)
    expect(tab.close).not.toHaveBeenCalled()
    // And the token never reaches the page.
    expect(document.body.textContent).not.toContain('qp_')
  })

  it('closes the tab and shows the API’s sentence when the mint fails', async () => {
    server.use(
      http.post('/api/v1/projects/:project/envs/:env/preview-tokens', () =>
        HttpResponse.json(
          { error: 'rate_limited', message: 'Too many attempts. Try again in a minute.' },
          { status: 429 },
        ),
      ),
    )
    render('staging')
    await userEvent.click(await screen.findByRole('button', { name: 'Preview on website' }))
    const tab = open.mock.results[0].value

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many attempts. Try again in a minute.',
    )
    // The blank tab does not stay open in front of a message on the page behind it.
    await waitFor(() => expect(tab.close).toHaveBeenCalledTimes(1))
    expect(tab.location.replace).not.toHaveBeenCalled()
  })

  it('is disabled, and says why, when the environment has no preview URL', async () => {
    render('main') // the fixture's default environment: previewUrl null
    const button = await screen.findByRole('button', { name: 'Preview on website' })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveAccessibleDescription(copy.setPreviewUrlFirst)

    await userEvent.click(button)
    expect(open).not.toHaveBeenCalled()
  })

  it('does not open a second tab while one mint is in flight', async () => {
    server.use(
      http.post('/api/v1/projects/:project/envs/:env/preview-tokens', async () => {
        await delay(50)
        return HttpResponse.json(
          { token: 'qp_a.b', expiresAt: '2026-12-09T00:00:00.000Z', url: 'https://x.test/p' },
          { status: 201 },
        )
      }),
    )
    render('staging')
    const button = await screen.findByRole('button', { name: 'Preview on website' })
    await userEvent.click(button)
    await userEvent.click(button)
    expect(open).toHaveBeenCalledTimes(1)
  })
})
```

If `renderWithClient` does not exist in `test/render.tsx`, use whatever that file exports for a component outside a route (the webhook row tests do the same thing); do not add a second renderer.

```bash
npm test -w apps/dashboard -- versions/website-preview    # fails: no component
```

- [ ] **Step 2: The button**

`apps/dashboard/src/components/versions/website-preview-button.tsx`:

```tsx
/**
 * Opens this document's draft on the customer's own site (spec §7).
 *
 * **The tab is opened in the click handler, before anything is awaited.** A
 * browser only allows a script to open a window while it is handling a user
 * gesture; opening one after the mint resolved would be a pop-up, silently
 * blocked in every browser that matters. So the gesture opens a blank tab, the
 * mint happens behind it, and the tab is navigated when the answer lands — the
 * same shape an OAuth start uses, and for the same reason.
 *
 * A failure closes that tab rather than leaving a blank one in front of the
 * message explaining it, and the message is shown here, beside the button that
 * failed. The token is never rendered: it is handed to `location.replace` and
 * nothing else, so it is not in the DOM for a screenshot or a screen reader to
 * pick up, and `opener` is cleared so the site cannot reach back into the
 * dashboard.
 */
export function WebsitePreviewButton({ slug, env, documentKey, locale }: WebsitePreviewButtonProps) {
  const environments = useQuery(environmentsQuery(slug))
  const mint = useMintPreviewToken(slug, env)
  const hintId = useId()

  // `?? null` rather than a guess while the list is loading: the button is
  // enabled only on a *known* preview URL, which is the same rule owner-only
  // UI follows (R31). The list is loaded by the shell route before the editor
  // renders, so in practice this is never pending.
  const previewUrl = environments.data?.find((row) => row.key === env)?.previewUrl ?? null
  const blocked = previewUrl === null ? copy.setPreviewUrlFirst : null
  const failure = mint.error === null ? null : errorMessage(mint.error)

  const button = (
    <Button
      variant="outline"
      size="sm"
      // `aria-disabled` rather than `disabled`, the trade Publish and Save
      // make: a keyboard user can still land on it and hear why it does
      // nothing, and a `disabled` button cannot take focus at all.
      aria-disabled={blocked !== null || mint.isPending || undefined}
      className="aria-disabled:opacity-70"
      aria-describedby={blocked === null ? undefined : hintId}
      onClick={() => {
        if (blocked !== null || mint.isPending) return
        mint.reset()
        // Synchronously, inside the gesture. `''` rather than a URL: there is
        // nothing to show until the mint lands, and a real address here would
        // be a second request for a page about to be replaced.
        const tab = window.open('', '_blank')
        if (tab) tab.opener = null
        mint
          .mutateAsync({ key: documentKey, locale })
          .then(({ url }) => {
            // `replace`, so the blank page is not a back-button stop.
            if (tab) tab.location.replace(url)
          })
          .catch(() => {
            tab?.close()
          })
      }}
    >
      <ExternalLink aria-hidden="true" />
      Preview on website
    </Button>
  )

  return (
    <>
      {blocked === null ? (
        button
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>{button}</TooltipTrigger>
          <TooltipContent>{blocked}</TooltipContent>
        </Tooltip>
      )}
      {/* Beside the tooltip rather than instead of it: a tooltip is a pointer
          affordance, and the rule that gates the button has to be readable
          without one (R18(c)). */}
      {blocked === null ? null : (
        <span id={hintId} className="sr-only">
          {blocked}
        </span>
      )}
      {failure === null ? null : (
        <p role="alert" className="text-sm text-destructive">
          {failure}
        </p>
      )}
    </>
  )
}
```

`document-editor.tsx` — after `<PublishControls … />` and before `<HistorySheet … />`:

```tsx
        <WebsitePreviewButton
          slug={slug}
          env={env}
          documentKey={doc.key}
          locale={doc.locale}
        />
```

- [ ] **Step 3: "Content preview" wherever the built-in pane is named**

Three places, and only the three that name the *document/component* preview:

- `src/components/editor/editor-toolbar.tsx` — `PreviewToggle`'s label becomes `{copy.contentPreview}`, and its docblock gains: "Named *Content preview* rather than *Preview* since the editor also offers **Preview on website**: one draws the body from its schema here, the other opens the real site, and a person choosing between them has to be able to tell which is which (draft-preview §7)."
- `src/components/editor/document-editor.tsx` — the narrow-layout `<TabsTrigger value="preview">` becomes `{copy.contentPreview}`.
- `src/components/builder/use-builder-draft.ts` — `BUILDER_TABS`'s `preview` label becomes `'Content preview'`.

`src/components/editor/markdown-editor.tsx`'s own `Preview` tab and `aria-label` are **left alone**: that is the rendered-Markdown view of one field, not the page preview, and renaming it would make a Markdown field claim to be something it is not.

Update whichever existing tests name the old label (`grep -rn "name: 'Preview'" apps/dashboard/test apps/dashboard/e2e`).

- [ ] **Step 4: The browser suite**

`apps/dashboard/e2e/helpers.ts` — beside `createWebhook`:

```ts
/** Points an environment at a preview URL, as an owner. */
export async function setPreviewUrl(
  api: APIRequestContext,
  { slug, env, previewUrl }: { slug: string; env: string; previewUrl: string | null },
): Promise<void> {
  const res = await api.patch(`${API}/api/v1/projects/${slug}/environments/${env}`, {
    data: { previewUrl },
  })
  expect(res.ok(), await detail('PATCH environment', res)).toBe(true)
}
```

`apps/dashboard/e2e/website-preview.spec.ts` (new):

```ts
test.describe('website preview', () => {
  test('an editor opens a draft on the site, with a token minted by the real API', async ({
    page,
  }) => {
    await signIn(page.request, seed.owner)
    const slug = await createProject(page.request, { slug: `prev-${unique()}`, name: 'Preview' })
    await putDocument(page.request, {
      slug,
      key: 'landing/hero',
      type: 'json',
      content: { title: 'Drafted' },
      title: 'Hero',
    })
    // Never published: the whole point of the feature.
    await setPreviewUrl(page.request, {
      slug,
      env: 'prod',
      previewUrl: 'https://preview.example.test/api/preview',
    })

    // Nothing leaves the machine: the site in the URL does not exist, and the
    // assertion is about the address the dashboard opened, not about a page.
    await page.context().route('https://preview.example.test/**', (route) => route.abort())

    await page.goto(`/p/${slug}/c/landing/hero?env=prod&locale=en-US`)
    const [tab] = await Promise.all([
      page.context().waitForEvent('page'),
      page.getByRole('button', { name: 'Preview on website' }).click(),
    ])
    await tab.waitForURL(/preview\.example\.test/)

    const url = new URL(tab.url())
    expect(url.origin + url.pathname).toBe('https://preview.example.test/api/preview')
    expect(url.searchParams.get('key')).toBe('landing/hero')
    expect(url.searchParams.get('locale')).toBe('en-US')
    expect(url.searchParams.get('token')).toMatch(/^qp_[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
    await tab.close()
  })

  test('says what to do when the environment has no preview URL', async ({ page }) => {
    await signIn(page.request, seed.owner)
    const slug = await createProject(page.request, { slug: `noprev-${unique()}`, name: 'None' })
    await putDocument(page.request, {
      slug,
      key: 'landing/hero',
      type: 'json',
      content: { title: 'Drafted' },
      title: 'Hero',
    })

    await page.goto(`/p/${slug}/c/landing/hero?env=prod&locale=en-US`)
    const button = page.getByRole('button', { name: 'Preview on website' })
    await expect(button).toHaveAttribute('aria-disabled', 'true')
    await button.hover()
    await expect(page.getByText('Set a website preview URL in Settings › Environments.')).toBeVisible()
  })
})
```

(Match the surrounding suites' fixtures for `seed`, `signIn`, `createProject`, `putDocument` and the editor's route shape — read `e2e/webhooks.spec.ts` and `e2e/flow.spec.ts` for the exact path a document editor is opened at rather than trusting the shape above.)

`e2e/component-states.spec.ts` gains the environment Edit dialog (empty and filled) and the disabled button, at **1280** and **1024**; `e2e/a11y.spec.ts` gains the Edit dialog open and the editor with the button in both states. Both follow the file's existing per-screen helper rather than a new one.

```bash
lsof -ti tcp:5173 | xargs -r kill        # :3000 is the dev API this checkout already runs;
                                         # Playwright's webServer reuses it (reuseExistingServer)
npm run e2e -w apps/dashboard -- website-preview.spec.ts
npm test -w apps/dashboard
npm run lint
```

- [ ] **Step 5: Commit**

```bash
git add apps/dashboard/src apps/dashboard/test apps/dashboard/e2e
git commit -m "feat: preview a draft on the customer's own site

The press opens a blank tab inside the gesture, mints behind it and navigates
when the token lands — a tab opened after an await is a pop-up, blocked
everywhere. A failure closes that tab rather than leaving a blank one in front
of the message explaining it, and the token is handed to location.replace and
nothing else. The built-in pane becomes 'Content preview' wherever it is
named, so the two are not one word doing two jobs."
```

---

### Task 7: The documentation, the spec amendments and the final verification

**Files:**
- Modify: `README.md`, `docs/feature-status.md`, `docs/superpowers/specs/2026-09-14-quillet-pages-design.md`, `docs/superpowers/specs/2026-09-20-quillet-draft-preview-design.md`

**Interfaces:** consumes everything the six tasks produced; produces no code.

- [ ] **Step 1: The README's dashboard paragraph**

`README.md`, in `### In the dashboard` (the section that walks the first project), after the paragraph about publishing:

> **Previewing a draft on your own site.** Set **Website preview URL** on an environment — Settings › Environments › **Edit** — to the address on your site that turns a preview token into a page, such as `https://www.example.com/api/preview`. Then **Preview on website**, beside Publish in the document editor, opens a new tab on that address with a fifteen-minute token for the document and locale you are looking at. Without a URL the button is disabled and says so. The built-in pane beside the editor is **Content preview**: it draws the body from its schema, in the dashboard, with no site involved — the two are different things and are named differently for that reason.

- [ ] **Step 2: The README's consumer paragraph**

A new `## Previewing drafts on your site` section, between the webhooks section's `### Not in this slice` and `## Backing up and restoring a project`:

> The CMS opens `<previewUrl>?token=…&key=…&locale=…` in a new tab. What that address does is yours to write, and it is about ten lines. Verify nothing: the token is checked by delivery, not by you — your route's job is to put it somewhere your renderer can reach and send the reader to the page.
>
> ```ts
> // app/api/preview/route.ts  (Next.js App Router)
> import { cookies } from 'next/headers'
> import { redirect } from 'next/navigation'
>
> export async function GET(req: Request) {
>   const { searchParams } = new URL(req.url)
>   const token = searchParams.get('token')
>   const key = searchParams.get('key')
>   const locale = searchParams.get('locale') ?? 'en-US'
>   if (!token || !key) return new Response('Missing token or key.', { status: 400 })
>
>   // Fifteen minutes, which is the token's own life: a cookie that outlived it
>   // would leave a reader on a page that has quietly gone back to published.
>   ;(await cookies()).set('quillet-preview', token, {
>     httpOnly: true,
>     sameSite: 'lax',
>     secure: true,
>     maxAge: 900,
>     path: '/',
>   })
>   redirect(`/${locale}/${key}`)
> }
> ```
>
> Then the fetch your pages already make passes the cookie through, and asks for no cache when it is there:
>
> ```ts
> export async function getContent(key: string, locale: string) {
>   const preview = (await cookies()).get('quillet-preview')?.value
>   const url = new URL(`${process.env.QUILLET_URL}/d/v1/acme/main/content/${key}`)
>   url.searchParams.set('locale', locale)
>   if (preview) url.searchParams.set('preview', preview)
>
>   const res = await fetch(url, {
>     headers: {
>       Authorization: `Basic ${Buffer.from(process.env.QUILLET_DELIVERY_KEY!).toString('base64')}`,
>     },
>     // A preview is never cached: not at the edge, not by Next, not by us.
>     ...(preview
>       ? { cache: 'no-store' as const }
>       : { next: { tags: [`quillet:acme:main:${key}`, 'quillet:acme:main'] } }),
>   })
>   if (res.status === 401 && preview) redirect('/preview/expired')
>   if (!res.ok) throw new Error(`Quillet answered ${res.status}`)
>   return res.json()
> }
> ```
>
> Three things are worth saying out loud. The delivery key is still required — the token is not a credential, it only decides *which version* an authorised read answers with, so the request needs both. `_meta.preview` is `true` on a preview answer and absent otherwise, which is what a "You are looking at a draft" banner should be drawn from rather than from the cookie: the cookie says a token was presented, and `_meta` says the server accepted it. And a 401 with `The preview token is not valid for this request.` is the one answer for expired, wrong-document and malformed alike — show "this preview has expired, open it again from Quillet" and do not try to tell them apart, because the API deliberately does not.
>
> `list` takes `preview=` too, and answers every document with a current version — drafts included, with `publishedAt: null` for those that have never been published, and folders drawn from the current `_index` documents. That is what makes a preview of a page that links to its siblings show the siblings that do not exist yet.

- [ ] **Step 3: `feature-status.md`**

A new row after `Pages and built-in preview`:

```
| Website preview | Open the draft you are editing on your own site, rendered by your own code | implemented | implemented | [Draft preview design](superpowers/specs/2026-09-20-quillet-draft-preview-design.md), [feature review F2](reviews/2026-09-15-feature-review.md) | `apps/api/test/preview-token.spec.ts` (sign/verify vectors, expiry, tamper, an asset signature refused), `preview-mint.e2e-spec.ts` (editor and owner, viewer 403, key 403, no preview URL 422, unknown key 404, 30/min), `delivery-preview.e2e-spec.ts` (the draft and `_meta.preview`, refs from drafts, a draft translation merged over the default locale's draft, wrong scope and expired 401, `preview`+`at` 422, `no-store` and no ETag, listing drafts and folders, the cache untouched), `environments.e2e-spec.ts` (the URL rules); `apps/dashboard/test/settings/environments.test.tsx`, `test/api/preview.test.ts`, `test/versions/website-preview.test.tsx`; `apps/dashboard/e2e/website-preview.spec.ts` (a token minted against the real API and the opened URL's shape), and the Edit dialog and both button states in `e2e/component-states.spec.ts` and `e2e/a11y.spec.ts` | One document and locale per token; no iframe beside the editor; no previewing a version other than the current draft; no environment-wide token; no SDK support beyond passing the token through; a token cannot be revoked one at a time — fifteen minutes is the control |
```

and two existing "Remaining" cells lose the claim this slice just settled:

- `Publishing impact` — "a route to preview the resulting content (website preview, [F2](…))" is struck, leaving "Named releases, scheduling, approvals; a referrer that only *links* to the published key is still left out of the list".
- `Pages and built-in preview` — "Website (external) preview is future work in the spec ([F2](…))" becomes "Website preview is its own slice and is implemented — see the row below".

- [ ] **Step 4: The spec amendments**

`docs/superpowers/specs/2026-09-14-quillet-pages-design.md` §9's first bullet becomes:

```md
- **An external preview URL** — a per-environment address on the customer's own
  frontend opened with a draft token, so the preview is the real site. The
  truest preview there is, and it shows nothing until the customer builds that
  route. **Built as slice 7:** `2026-09-20-quillet-draft-preview-design.md` and
  `plans/2026-09-20-quillet-draft-preview.md`. It is a new tab rather than the
  iframe imagined here — an iframe beside the editor is still out of scope —
  and the per-environment `previewUrl` it adds is also the place the project
  site URL of §6 belongs.
```

`docs/superpowers/specs/2026-09-20-quillet-draft-preview-design.md` gains a closing section, gathering the rulings the six commits already wrote into their own paragraphs:

```md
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
- The msw double checks the scheme, the userinfo and the length of a preview URL and not the DNS half, because a guess there would refuse URLs the real API accepts; the address rule is proved against the real API in `environments.e2e-spec.ts` (§9).
```

§9's "Consumer" bullet gains: "— the README's `## Previewing drafts on your site` section is the reference that smoke is written against."

- [ ] **Step 5: Everything green, together**

```bash
source ~/.nvm/nvm.sh && nvm use 26 && docker compose up -d
npm run openapi && git diff --exit-code openapi.json    # no drift
npm run api:types && git diff --exit-code apps/dashboard/src/api/schema.d.ts
npm run lint
npm run build
npm test -w apps/api
npm test -w apps/dashboard
lsof -ti tcp:5173 | xargs -r kill
npm run e2e -w apps/dashboard -- website-preview.spec.ts
```

Each is run and its output read before the next; **never two Jest runs at once**. The dev API already listening on :3000 is the one Playwright reuses — do not stop it, and do not start a second.

- [ ] **Step 6: Commit**

```bash
git add README.md docs
git commit -m "docs: website preview — the walkthrough, the consumer route and the spec confirmations

The README says what an owner sets and what the button does, then shows the
ten-line route a customer writes and the fetch that passes the cookie
through — including the two things easy to get wrong: the delivery key is
still required, and the draft banner is drawn from _meta.preview rather than
from the cookie. feature-status gains the row and loses two 'future work'
claims; the pages design's §9 bullet points here."
```

---

## Self-review

**Spec coverage.** §1 what this adds → T1–T7; its out-of-scope list is repeated under "Not in this plan" below. §2 concepts: the per-environment preview URL → T1; the token scoped to `(project, environment, key, locale, exp)` and not a management credential → T2, T3, T4 (the e2e that a preview still needs the delivery key); "draft" as `currentVersionId` merged with the default locale's current version by the same per-field fallback → T4 (`currentVersionByKey`, `ReadSource`, the German-draft merge case); references from their drafts and assets as usual → T4; never cached, never stored → T4 (the bypass, `no-store`, the ETag-equality case) and T2 (nothing is written when a token is minted). §3 data model → T1 (`previewUrl`, `EnvironmentView`). §4 the token, every clause → T2 (`preview-token.spec.ts` has a vector for the grammar, the canonical payload, the HMAC, the unrounded 900 s, expiry, tamper, the wrong `info`, and the no-oracle return). §5 both routes, their bodies, their roles, their sentences, the rate limit, the URL composition, the "only view carrying a token" description → T1 (`PATCH`) and T3 (`POST`). §6 every bullet → T4. §7 dashboard: Settings › Environments Edit with its Help sentence and 422 placement → T5; the button, its enabled/disabled rule, the synchronous tab, the failure, and **Content preview** → T6; the msw double for both routes → T5. §8 security: the fifteen-minute grant, no management route accepts it, minting limited to editors and owners and never keys, rate limited, the URL checked like a webhook URL, the CMS never requesting it → T2 (lifetime), T3 (roles, budget, and the token accepted by no management route because nothing else calls `verify`), T1 (the URL rule and the comment saying why it is defence in depth). §9 testing: unit token vectors and URL rules → T2, T1; every named API e2e case → T3 and T4, one to one; dashboard dialog, button states, mint-and-navigate with the double, and an e2e minting against the real API → T5, T6; the consumer smoke lives in the documentation site's own repository and T7 writes the reference it is written against. §10 configuration: nothing new — `SESSION_SECRET` is read by T2, `WEBHOOK_ALLOW_HTTP`/`WEBHOOK_ALLOW_PRIVATE_NETWORKS` by T1; no `.env.example`, `turbo.json`, chart or `config.schema.ts` change, and `env-example.spec.ts` therefore stays green untouched. §11 success criteria: 1 → T6's e2e; 2 → T4's "leaves the delivery cache untouched" and "serves the draft, and says so" (a reader without a token gets the published body); 3 → T2's expiry vector and T4's wrong-key/locale/environment/project 401s; 4 → T7.

**Not in this plan (deliberate, and every one of them is spec §1's own out-of-scope list or a consequence of it):**
- An iframe beside the editor — a new tab is the whole gesture.
- Previewing a version other than the current draft — `?at=` is refused *with* `preview`, and there is no third parameter.
- A token for a whole environment — `content` compares the key and the locale; `list` is scoped to the environment because a listing has no key, and it carries no bodies.
- Anything in `@quillet/sdk` beyond passing the token — the SDK lives in its own repository and the README's consumer section is plain `fetch`.
- Sharing a preview with somebody not signed in to Quillet — the URL works for fifteen minutes for whoever holds it, and that is stated rather than defended against.
- Revoking one token — stateless by design (§4); fifteen minutes and rotating `SESSION_SECRET` are the two controls, and T2's docblock says so.
- An `environment.updated` webhook event — the webhooks catalogue (§4.2 of that design) is fixed and this spec asks for no addition; `PATCH` raises nothing.
- A `previewUrl` on the *project* — §3 puts it on the environment, and a single address would open a `staging` draft on the machine serving `prod`.
- The documentation site's consumer smoke — its own repository (§9's last bullet).

**Placeholder scan.** Every step carries its code or its exact test; there is no "add validation", no "TBD" and no "similar to Task N". The four places a later task completes a file an earlier one created are named where they are: `apps/api/src/preview/` (T2 the signer and the core module, T3 the route module), `delivery/inputs.ts` (T4 alone), `apps/dashboard/src/api/hooks/environments.ts` (T5 alone) and `lib/copy.ts` (T5 adds all three strings, T6 uses them). The three places this plan edits a file it cannot quote in full are pinned by a `grep` or by "match the surrounding suite" rather than guessed: `apps/api/test/environments.e2e-spec.ts`'s `beforeAll` (T1 Step 1), `test/api/webhooks.test.ts`'s render helper (T5 Step 4) and `e2e/flow.spec.ts`'s editor route shape (T6 Step 4).

**Name and type consistency.** `PREVIEW_TOKEN_PREFIX`/`PREVIEW_TOKEN_TTL_SECONDS`/`PREVIEW_HKDF_INFO` and `PreviewScope`/`MintedPreviewToken` (T2) are what T3 mints with, T4 verifies with and both e2e suites assert against; `PreviewTokenSigner.mint(scope, now?)`/`verify(token, now?)` is the whole surface, and `verify`'s `null` is why T4 has one sentence. `PreviewTokenView { token, expiresAt, url }` and `previewTokenViewSchema` (T3) are what `views.e2e-spec.ts` holds strictly, what `components.ts` registers as `PreviewTokenView`, and what T5's `useMintPreviewToken` and T6's button read `url` off. `previewUrlWith(previewUrl, token, key, locale)` (T3) is the one composition, and the msw double (T5) reproduces it with the same three `set` calls. `COULD_NOT_SAVE_ENVIRONMENT` (T1), `COULD_NOT_OPEN`/`NO_SUCH_DOCUMENT`/`NEEDS_A_PERSON`/`NO_PREVIEW_URL`/`PREVIEW_MINTS_PER_MINUTE` (T3), `BOTH_PREVIEW_AND_AT`/`PREVIEW_NOT_VALID` (T4) are each declared once and asserted on by name. `ReadSource = 'published' | 'draft'` (T4) is what `resolve`'s sixth argument, `InlineSession.source`, `DeliveryQueryService.list`'s third argument and both controller call sites spell; `CacheMode = 'live' | 'pinned' | 'preview'` (T4) is what `withCacheHeaders` takes from both handlers. `PublishingService.currentVersionByKey` (T4) is named after `versionAtByKey` because it is its twin, and `DeliveryQueryService.current` after `published` for the same reason. `Environment.previewUrl` (T1) is the one field, `EnvironmentView.previewUrl` its one view, and `useUpdateEnvironment({ env, body })` (T5) the one way the dashboard writes it. `copy.previewUrlHelp`/`setPreviewUrlFirst`/`contentPreview` (T5) are what T6's button, toggle and tests read, so no sentence is written twice.

## Definition of done

`npm run lint`, `npm run build`, `npm test -w apps/api` and `npm test -w apps/dashboard` all green; `npm run e2e -w apps/dashboard -- website-preview.spec.ts` green, and `component-states.spec.ts`/`a11y.spec.ts` green with their new states; `openapi.json` and `apps/dashboard/src/api/schema.d.ts` regenerated and committed with the contract changes that produced them; `README.md`, `docs/feature-status.md`, the pages design's §9 and the draft-preview spec's new §12 amended; seven commits on `feat/draft-preview`, none carrying an attribution trailer, and nothing pushed. Merged locally when the final review is clean.
