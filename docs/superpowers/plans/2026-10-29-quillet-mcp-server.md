# Quillet MCP Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Quillet serves a standards-conformant remote MCP endpoint at `/mcp` from the CMS container, with OAuth sign-in and per-connection scopes, behind new per-instance role switches.

**Architecture:** One Node process, three gated surfaces (API, dashboard, MCP). An OAuth approval mints an ordinary personal access token (now with `scopes`), so revocation, listing and expiry are the existing machinery; the MCP endpoint authenticates that token as a bearer and runs tools in process through the same authorisation function the HTTP guards use. Roles are gates on an unchanged module graph: every feature module always loads (the tools and the event listeners need them), and a middleware or guard answers 404 for a surface this instance does not serve.

**Tech Stack:** NestJS 12 / Express 5, `@modelcontextprotocol/sdk` ^1.32 (Streamable HTTP, stateless, JSON responses), zod 4, Mongoose, ioredis; React + TanStack Router/Query + Vitest/MSW in the dashboard; Jest e2e in the API.

**Spec:** `docs/superpowers/specs/2026-10-29-quillet-mcp-server-design.md` (Task 1 amends §8.3 and §6.2 as noted there).

## Global Constraints

- Branch `feat/mcp-server`, one PR against `main`; commit subjects `feat:` / `test:` / `docs:` / `chore:`; **no** `Co-Authored-By`, `Claude-Session` or any attribution trailer or footer, in commits or the PR.
- API commands need `PATH="$HOME/.nvm/versions/node/v26.8.2/bin:$PATH"`. Run the API suite and the dashboard suite one after the other, never at the same time. `apps/dashboard/test/markdown/speed.test.ts` is a known flake under load: rerun alone before believing it.
- Before any push: `npm run lint`, full `npm test -w apps/api`, full `npm test -w apps/dashboard`, all green.
- Any route change: add the path to `ROUTES` in `apps/api/test/openapi.spec.ts`, run `npm run openapi` then `npm run api:types`, commit `openapi.json` and `apps/dashboard/src/api/schema.d.ts`.
- Any new environment variable: add it to the Zod `shape` in `apps/api/src/config/config.schema.ts` (that feeds `CONFIG_VARIABLES`), to `/.env.example` with a comment (`apps/api/test/env-example.spec.ts` keeps them in step), to the `HARNESS_ENV` list in `apps/api/test/setup.ts`, and to the README Configuration table.
- Switch values: `on` / `off` (as `AUTH_GITHUB`). Rate limits are per credential via `actorBudget`, in Redis, under `REDIS_KEY_PREFIX`.
- Sentences the design fixes: `SCOPES_DO_NOT_COVER = "This connection's scopes do not cover that."`; the approval page's scope names are **Read**, **Write**, **Publish**; the bearer format is `qt_<id>.qs_<secret>`; the authorization code lives 120 s; the verification cache lives 60 s; MCP rate limit default 300 / 60 000 ms.
- Never add register, password login, token or key management, project creation, members, environments, webhooks or import to the MCP surface.

## Review Focus

Inputs the spec implies but no task's tests would otherwise exercise; each line's test is added to the owning task.

1. A bearer whose secret itself contains a dot (`qt_a.qs_b.c`) must split at the **first** dot only, never be truncated. → Task 4.
2. An OAuth `scope` parameter carrying names Quillet does not know (`offline_access`, `openid`) must be ignored, not refused, and an empty remainder means Read only. → Task 7.
3. A `redirect_uri` that differs from the registered one by case or a trailing slash is a different URI and is refused, with the error shown and **no** redirect. → Task 7.
4. A token that expires between two MCP calls gets the 401 challenge on the second call, not a tool error. → Task 9.
5. A tool call naming a project the token's owner is not a member of answers the tool error `No such project.`, identical to a project that does not exist. → Task 10.

---

### Task 1: Role switches and MCP settings in the configuration

**Files:**
- Modify: `apps/api/src/config/config.schema.ts` (the `shape`, `AppConfig`, `parseConfig`, the `superRefine`)
- Modify: `.env.example`, `apps/api/test/setup.ts` (`HARNESS_ENV`)
- Modify: `docs/superpowers/specs/2026-10-29-quillet-mcp-server-design.md` §8.3 and §6.2 (see Step 6)
- Test: `apps/api/test/config.spec.ts`

**Interfaces:**
- Produces: `AppConfig.serve: { api: boolean; dashboard: boolean; mcp: boolean }` and `AppConfig.mcp: { issuerUrl: string; resourceUrls: string[]; rateLimit: number; rateLimitWindowMs: number }`.
- Variables: `SERVE_API` (`on`), `SERVE_DASHBOARD` (`on`), `SERVE_MCP` (`off`), `MCP_ISSUER_URL` (optional URL, falls back to `BASE_URL`), `MCP_RESOURCE_URLS` (comma-separated URLs, default empty, each must end in `/mcp`), `MCP_RATE_LIMIT` (300), `MCP_RATE_LIMIT_WINDOW_MS` (60000).

- [ ] **Step 1: Write the failing tests** in `apps/api/test/config.spec.ts`, next to the existing cases, using the file's helper that parses a minimal valid env:

```ts
it('serves the api and the dashboard by default, and mcp only when asked', () => {
  expect(parse({}).serve).toEqual({ api: true, dashboard: true, mcp: false })
  expect(parse({ SERVE_MCP: 'on', SERVE_DASHBOARD: 'off' }).serve).toEqual({ api: true, dashboard: false, mcp: true })
})
it('refuses an instance with nothing to serve', () => {
  expect(() => parse({ SERVE_API: 'off', SERVE_DASHBOARD: 'off' })).toThrow(/SERVE_API, SERVE_DASHBOARD and SERVE_MCP are all off/)
})
it('derives the mcp issuer from BASE_URL and reads the resource list', () => {
  expect(parse({}).mcp).toEqual({ issuerUrl: 'http://localhost:3000', resourceUrls: [], rateLimit: 300, rateLimitWindowMs: 60000 })
  expect(parse({ MCP_ISSUER_URL: 'https://cms.example.com', MCP_RESOURCE_URLS: 'https://mcp.example.com/mcp, https://mcp2.example.com/mcp' }).mcp.resourceUrls)
    .toEqual(['https://mcp.example.com/mcp', 'https://mcp2.example.com/mcp'])
})
it('refuses a resource url that is not an /mcp endpoint', () => {
  expect(() => parse({ MCP_RESOURCE_URLS: 'https://mcp.example.com/' })).toThrow(/MCP_RESOURCE_URLS/)
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd apps/api && PATH="$HOME/.nvm/versions/node/v26.8.2/bin:$PATH" npx jest test/config.spec.ts -t "serve|mcp"`
Expected: FAIL — `serve` and `mcp` are `undefined`.

- [ ] **Step 3: Add the variables to the schema and the config.** In `shape`: the three `z.enum(['on', 'off'])` switches with their defaults; `MCP_ISSUER_URL: z.url().optional()`; `MCP_RESOURCE_URLS: z.string().trim().default('')` with a `.transform` that splits on commas, trims, drops empties, and a `superRefine` issue naming `MCP_RESOURCE_URLS` for any entry that is not a URL or whose pathname is not `/mcp`; the two rate-limit numbers as the other `*_RATE_LIMIT` pairs are written. In the existing `superRefine`, add the all-off issue with the exact message above. In `parseConfig`, build `serve` and `mcp` (`issuerUrl: v.MCP_ISSUER_URL ?? v.BASE_URL`). Add the seven names to `HARNESS_ENV` and to `.env.example` with a comment each, in a new "Roles" block after `DASHBOARD_DIST` and an "MCP" block after the webhook block.

- [ ] **Step 4: Run the config and env-example specs**

Run: `cd apps/api && PATH=… npx jest test/config.spec.ts test/env-example.spec.ts`
Expected: PASS.

- [ ] **Step 5: Lint** — `npm run lint` from the repository root. Expected: clean.

- [ ] **Step 6: Amend the design** in two places, as this plan builds it: in §8.3 replace the module-assembly paragraph with "Modules always load; roles are gates: `RoleGateMiddleware` answers a JSON 404 on `/api` and `/d` when `SERVE_API` is off, `DashboardModule` mounts nothing when `SERVE_DASHBOARD` is off, and `ServeGuard('mcp')` answers 404 on `/mcp` and its metadata when `SERVE_MCP` is off. Controllers live in the feature modules beside the services and listeners the tools need, so omitting modules per role would be a large refactor for no runtime difference: an unregistered route and a gated one cost the same." In §6.2 delete the sentence "Revoke also deletes the cache entry." and add "The cache key is derived from the secret's hash, and the row lookup that runs on every request is what sees a revocation."

- [ ] **Step 7: Commit**

```bash
git add apps/api/src/config/config.schema.ts .env.example apps/api/test/setup.ts apps/api/test/config.spec.ts docs/superpowers/specs/2026-10-29-quillet-mcp-server-design.md
git commit -m "feat: role switches and MCP settings in the configuration"
```

---

### Task 2: Role gates for the API and the dashboard

**Files:**
- Create: `apps/api/src/app/role-gate.middleware.ts`, `apps/api/src/app/serve.guard.ts`, `apps/api/src/app/roles.ts`
- Modify: `apps/api/src/app.module.ts` (`configure`), `apps/api/src/dashboard/dashboard.module.ts` (mount only when served), `apps/api/src/main.ts` (boot line)
- Test: `apps/api/test/roles.e2e-spec.ts`

**Interfaces:**
- Produces: `RoleGateMiddleware implements NestMiddleware` — when `config.serve.api` is false answers `404 { error: 'not_found', message: API_NOT_SERVED }` with `export const API_NOT_SERVED = 'This instance does not serve the API.'`; otherwise `next()`.
- Produces: `export function ServeGuard(role: 'api' | 'mcp'): Type<CanActivate>` throwing `NotFoundException(role === 'api' ? API_NOT_SERVED : MCP_NOT_SERVED)` with `export const MCP_NOT_SERVED = 'This instance does not serve MCP.'` (used by Task 6 and Task 9 for the `.well-known` routes and `/mcp`).
- Produces: `export function servedRoles(config: AppConfig, hasDashboardBuild: boolean): ('api' | 'dashboard' | 'mcp')[]` in `roles.ts`, for the boot line.

- [ ] **Step 1: Write the failing tests** in `apps/api/test/roles.e2e-spec.ts`. Each `describe` boots its own app with `withTestApp({ env: {...} })`:

```ts
describe('SERVE_API=off', () => {           // env: { SERVE_API: 'off', SERVE_MCP: 'on' }
  it('answers the api and delivery with a json 404, and the probes as ever', async () => {
    const res = await http().get('/api/v1/auth/options').expect(404)
    expect(res.body).toEqual({ error: 'not_found', message: 'This instance does not serve the API.' })
    await http().get('/d/v1/p/prod/list').expect(404)
    await http().get('/healthz').expect(200)
    await http().get('/readyz').expect(200)
  })
})
describe('SERVE_DASHBOARD=off with a build present', () => {  // env: { SERVE_DASHBOARD: 'off', DASHBOARD_DIST: fakeBuild() } (copy fakeBuild from dashboard-static.e2e-spec.ts)
  it('serves no page and keeps the api', async () => {
    await http().get('/').expect(404)
    await http().get('/api/v1/auth/options').expect(200)
  })
})
describe('the boot line', () => {
  it('names the roles this instance serves', async () => {
    // withTestApp({ logger }) with a logger whose `log` is a jest.fn(); the line is written by `main.ts`, so assert on servedRoles() directly:
    expect(servedRoles({ ...cfg, serve: { api: true, dashboard: true, mcp: false } }, false)).toEqual(['api'])
    expect(servedRoles({ ...cfg, serve: { api: true, dashboard: true, mcp: true } }, true)).toEqual(['api', 'dashboard', 'mcp'])
  })
})
```

- [ ] **Step 2: Run to verify they fail** — `npx jest test/roles.e2e-spec.ts`. Expected: FAIL (200 where 404 is expected; `servedRoles` not found).

- [ ] **Step 3: Implement.** `RoleGateMiddleware` in `AppModule.configure` right after `RequestIdMiddleware`, for `{ path: 'api/{*path}', method: ALL }`, `{ path: 'api' }`, `{ path: 'd/{*path}' }`, `{ path: 'd' }`. In `DashboardModule`, where `hasDashboardBuild(config.dashboardDist)` decides whether to mount, also require `config.serve.dashboard`. In `main.ts`, replace the "serving the dashboard / API only" phrase with `serving ${servedRoles(config, hasDashboardBuild(config.dashboardDist)).join(', ')}`. `ServeGuard` is a small factory in the style of `RateLimitGuard.with`.

- [ ] **Step 4: Run the roles spec and the dashboard-static spec** — both PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/app apps/api/src/app.module.ts apps/api/src/dashboard/dashboard.module.ts apps/api/src/main.ts apps/api/test/roles.e2e-spec.ts
git commit -m "feat: SERVE_API and SERVE_DASHBOARD gate what an instance answers"
```

---

### Task 3: Tokens carry scopes, a client id and a free-text app

**Files:**
- Modify: `apps/api/src/auth/personal-tokens/schemas/personal-token.schema.ts`, `personal-tokens.service.ts`, `personal-tokens.controller.ts`, `views.ts`, `views.schema.ts`
- Modify: `apps/api/test/auth-tokens.e2e-spec.ts`, `openapi.json`, `apps/dashboard/src/api/schema.d.ts`
- Modify: `apps/dashboard/test/msw/handlers.ts` (token create handler), `apps/dashboard/test/msw/fixtures.ts` (`scopes: null, clientId: null` on both token fixtures), `apps/dashboard/src/api/hooks/tokens.ts` (drop `TokenApp`), `apps/dashboard/src/lib/connected-apps.ts` and its callers only as far as the type removal forces (Task 13 rewrites them)

**Interfaces:**
- Produces: `PersonalToken.scopes: string[] | null` (`@Prop({ type: [String], default: null })`), `PersonalToken.clientId: string | null`; `app` stays `string | null` with no enum.
- Produces: `PersonalTokensService.mint(userId: string, name: string, expiresIn: TokenLifetime | null, options: MintOptions = {}): Promise<{ token; secret }>` with `export type MintOptions = { app?: string | null; scopes?: Scope[] | null; clientId?: string | null }`. `TOKEN_APPS` and `TokenApp` are deleted.
- Produces: `PersonalTokenView` gains `scopes: Scope[] | null` and `clientId: string | null`; the create body takes `app?: string | null` (trimmed, 1–64) and `scopes?: Scope[] | null` (`z.array(z.enum(SCOPES)).min(1)`, each once).

- [ ] **Step 1: Write the failing tests** in `auth-tokens.e2e-spec.ts` (replace the `connected apps` cases that assert the enum):

```ts
it('mints a scoped token for a named app', async () => {
  const minted = await http().post('/api/v1/auth/tokens').set('Cookie', cookie)
    .send({ name: 'Claude', app: 'Claude', scopes: ['content:read', 'content:write'] }).expect(201)
  expect(minted.body).toMatchObject({ app: 'Claude', scopes: ['content:read', 'content:write'], clientId: null })
})
it('leaves a terminal token unscoped', async () => {
  expect(token).toMatchObject({ app: null, scopes: null, clientId: null })
})
it('refuses an unknown scope and an empty scope list, under scopes', async () => {
  const bad = await http().post('/api/v1/auth/tokens').set('Cookie', cookie).send({ name: 'x', scopes: ['admin'] }).expect(422)
  expect(bad.body.fields.scopes).toMatch(/content:read/)
  await http().post('/api/v1/auth/tokens').set('Cookie', cookie).send({ name: 'x', scopes: [] }).expect(422)
})
it('caps the app name at 64 characters', async () => {
  await http().post('/api/v1/auth/tokens').set('Cookie', cookie).send({ name: 'x', app: 'a'.repeat(65) }).expect(422)
})
```

- [ ] **Step 2: Run to verify they fail** — `npx jest test/auth-tokens.e2e-spec.ts`. Expected: FAIL (422 on the scoped mint, `scopes` missing from views).

- [ ] **Step 3: Implement** the schema fields, `MintOptions`, the view fields (`scopes: z.array(z.enum(SCOPES)).nullable()`, `clientId: z.string().nullable()`, `app: z.string().nullable()`), the create schema, and delete `TOKEN_APPS`/`TokenApp`/`isTokenApp`. Update the route description to say `app` is free text naming the app and `scopes` limits the token.

- [ ] **Step 4: Regenerate the contract** — `npm run openapi && npm run api:types`; add nothing to `ROUTES` (no new path). Run `npx jest test/auth-tokens.e2e-spec.ts test/openapi.spec.ts`. Expected: PASS.

- [ ] **Step 5: Keep the dashboard compiling and green.** In `handlers.ts` the token create handler accepts any `app` string ≤ 64 and validates `scopes` against `['content:read','content:write','content:publish','assets:private']`, echoing both on the minted token; fixtures gain `scopes: null, clientId: null`. Replace `TokenApp` in `hooks/tokens.ts`, `lib/connected-apps.ts`, `connect-app-form.tsx` and `connected-apps-panel.tsx` with `string` for now. Run `npm run typecheck -w apps/dashboard` (or `npx tsc -p apps/dashboard --noEmit`) and `npx vitest run test/routes/connected-apps.test.tsx test/routes/account.test.tsx`. Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/api/src/auth/personal-tokens apps/api/test/auth-tokens.e2e-spec.ts openapi.json apps/dashboard
git commit -m "feat: personal tokens carry scopes, a client id and a free-text app"
```

---

### Task 4: Bearer tokens and the verification cache

**Files:**
- Modify: `apps/api/src/auth/guards/personal-token.guard.ts`, `apps/api/src/auth/guards/actor.guard.ts`, `apps/api/src/auth/personal-tokens/personal-tokens.service.ts`
- Test: `apps/api/test/auth-tokens.e2e-spec.ts` (new `describe('as a bearer')`), `apps/api/test/token-verify-cache.e2e-spec.ts`

**Interfaces:**
- Produces: `export function bearerTokenCredentials(header: string | undefined): Credentials | null` in `personal-token.guard.ts` — accepts `Bearer qt_<id>.qs_<secret>` (scheme case-insensitive, split at the **first** dot, both halves non-empty, id starting `qt_`), else `null`; `export function hasTokenBearer(req: Request): boolean`.
- Produces: `export function bearerOf(tokenId: string, secret: string): string` returning `${tokenId}.${secret}` (used by Task 7's token endpoint and tests).
- `PersonalTokenGuard` reads `basicCredentials(h) ?? bearerTokenCredentials(h)`; `ActorGuard` counts a token bearer as a presented credential and routes it to `PersonalTokenGuard`.
- `PersonalTokensService.verify` skips the Argon2 comparison when Redis holds `tokenverify:<tokenId>:<sha256(secret) hex>`; a successful comparison sets it with `EX 60`; the row lookup, expiry and user checks still run every time; a Redis error falls back to Argon2.

- [ ] **Step 1: Write the failing tests**

```ts
// auth-tokens.e2e-spec.ts
describe('as a bearer', () => {
  it('authenticates with Authorization: Bearer tokenId.secret', async () => {
    const res = await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${token.tokenId}.${token.secret}`).expect(200)
    expect(res.body).toMatchObject({ kind: 'user', via: 'token' })
  })
  it('splits at the first dot only', async () => {
    expect(bearerTokenCredentials('Bearer qt_a.qs_b.c')).toEqual({ keyId: 'qt_a', secret: 'qs_b.c' })
    expect(bearerTokenCredentials('bearer qt_a.qs_b')).toEqual({ keyId: 'qt_a', secret: 'qs_b' })
    expect(bearerTokenCredentials('Bearer qk_a.qs_b')).toBeNull()
    expect(bearerTokenCredentials('Bearer qt_a')).toBeNull()
  })
  it('refuses a bearer for a revoked token with INVALID_KEY', …)  // mint, revoke, 401 { message: INVALID_KEY }
})
// token-verify-cache.e2e-spec.ts
it('hashes once for a burst of requests with the same credential', async () => {
  const verify = jest.spyOn(ctx.app.get(SecretHasher), 'verify')
  for (let i = 0; i < 5; i++) await http().get('/api/v1/auth/me').set('Authorization', asToken(token)).expect(200)
  expect(verify).toHaveBeenCalledTimes(1)
})
it('does not cache a wrong secret', …)   // two calls with a wrong secret → verifyDecoy/verify called twice, both 401
it('sees a revocation at once despite the cache', …)  // one 200, revoke via the session route, next call 401
it('forgets the credential after 60 seconds', …)  // read the TTL of the one `tokenverify:*` key via testKeys()+redis.ttl → between 50 and 60
```

- [ ] **Step 2: Run to verify they fail** — bearer 401s; `verify` called 5 times.

- [ ] **Step 3: Implement** as the Interfaces block says. `PersonalTokensService` injects `@Inject(REDIS) redis: Redis`; the hash is `createHash('sha256').update(secret).digest('hex')`.

- [ ] **Step 4: Run** both specs plus `test/auth.e2e-spec.ts` and `test/keys.e2e-spec.ts` (ActorGuard callers). Expected: PASS.

- [ ] **Step 5: Commit** — `git commit -m "feat: personal tokens authenticate as a bearer, verified once a minute"`

---

### Task 5: Scoped tokens are enforced on the management API

**Files:**
- Modify: `apps/api/src/auth/actor.ts` (`scopes?: Scope[]` on the user actor), `apps/api/src/auth/guards/personal-token.guard.ts` (set `scopes` when the row has them), `apps/api/src/openapi/api-route.decorator.ts` (`connectedApp?: true`), `apps/api/src/auth/guards/actor.guard.ts`, `apps/api/src/projects/guards/project-role.guard.ts`, `apps/api/src/projects/guards/require-scope.decorator.ts`
- Create: `apps/api/src/projects/guards/authorise.ts`, `apps/api/src/auth/guards/scoped-token.ts`
- Modify (add `connectedApp: true` to exactly these routes): `auth.me`, `locales.list`, `projects.get`, `environments.list`, `environments.get`, `schemas.types`, `schemas.list`, `schemas.validate`, `documents.list`, `documents.get`, `documents.put`, `documents.delete`, `documents.versions`, `documents.references`, `documents.translations`, `documents.workQueue`, `publishing.publish`, `publishing.unpublish`, `publishing.impact`, `assets.list`, `assets.get`, `assets.references`, `folders.list`
- Test: `apps/api/test/scoped-tokens.e2e-spec.ts`; `openapi.json` regenerated

**Interfaces:**
- Produces: `export const CONNECTED_APP = 'quillet:connected-app'` and the OpenAPI extension `x-connected-app: true` (via `ApiExtension`) on flagged routes.
- Produces (`scoped-token.ts`): `export const SCOPES_DO_NOT_COVER = "This connection's scopes do not cover that."`; `export function isScopedToken(actor: Actor): actor is Extract<Actor, { kind: 'user' }> & { scopes: Scope[] }`.
- Produces (`authorise.ts`): `export type Need = { role?: Role; scopes: readonly Scope[] }`; `export function authoriseActor(actor: Actor, membership: MembershipDocument | null, need: Need): void` — throws exactly what `ProjectRoleGuard` throws today for a key or a person, plus for a scoped token: `need.role === 'owner'` → `ForbiddenException(SCOPES_DO_NOT_COVER)`; `need.role === 'editor'` without `content:write` → `ForbiddenException('This needs the content:write scope.')`; each scope must be held literally **and** satisfied by the role through `SCOPE_MIN_ROLE`. `ProjectRoleGuard` and `assertScope` call it; Task 10's tools call it too.
- `ActorGuard` (now injecting `Reflector`): after authenticating, if `isScopedToken(actor)` and the handler/class carries no `CONNECTED_APP` metadata → `ForbiddenException(SCOPES_DO_NOT_COVER)`.

- [ ] **Step 1: Write the failing tests** in `scoped-tokens.e2e-spec.ts`. Seed: owner with a project `acme`, env `prod`, a document `docs/intro`, an asset, a folder; a second member with role `viewer`. Mint `readOnly` (`['content:read']`), `writer` (`['content:read','content:write']`), `full` (all three) and `viewerWriter` (the viewer's token with read+write), all via the session route.

```ts
it('walks every route in the contract with a read-only token', async () => {
  const document = JSON.parse(readFileSync(resolve(__dirname, '../../../openapi.json'), 'utf8'))
  for (const [path, item] of Object.entries(document.paths)) for (const method of METHODS) {
    const op = item[method]; if (!op || !path.startsWith('/api/v1')) continue
    const res = await call(method, fill(path), asBearer(readOnly))   // fill() substitutes {project}=acme, {env}=prod, {key}=docs/intro, {id}=…, {name}=…, {folderId}=…, {userId}=…, {keyId}=…, {importId}=x, {deliveryId}=x
    if (op['x-connected-app']) expect(res.body.message, `${method} ${path}`).not.toBe(SCOPES_DO_NOT_COVER)
    else expect(res.body, `${method} ${path}`).toMatchObject({ error: 'forbidden', message: SCOPES_DO_NOT_COVER })
  }
})
it('never answers a flagged route with a 403 for a full-scope owner token', …)  // same walk with `full`; flagged routes: expect(res.status).not.toBe(403)
it('a read-only token can read but not write or publish', …)  // GET document 200; PUT document 403 'This needs the content:write scope.'; POST publish 403 'This needs the content:publish scope.'
it('a viewer's write-scoped token still cannot write', …)   // viewerWriter PUT → 403 'This needs the content:write scope.'
it('a scoped token is nobody's owner', …)  // full token PATCH /projects/acme → 403 SCOPES_DO_NOT_COVER (unflagged), and environments.create likewise
it('a scoped token cannot manage tokens or reach the account routes', …)  // GET /auth/tokens, POST /auth/password → SCOPES_DO_NOT_COVER
it('an unscoped token is untouched', …)  // the owner's terminal token PATCHes the project 200
```

- [ ] **Step 2: Run to verify they fail** — the walk finds no `x-connected-app` and scoped tokens pass everywhere.

- [ ] **Step 3: Implement.** `RouteDoc.connectedApp?: true` adds `SetMetadata(CONNECTED_APP, true)` and `ApiExtension('x-connected-app', true)` to `applyDecorators`. Extract `authoriseActor` from `ProjectRoleGuard.canActivate`/`authoriseKey` and `assertScope` so both are thin callers. Flag the listed routes. `PersonalTokenGuard` sets `scopes: token.scopes as Scope[]` when non-null.

- [ ] **Step 4: Regenerate and run** — `npm run openapi && npm run api:types`; `npx jest test/scoped-tokens.e2e-spec.ts test/openapi.spec.ts test/projects.e2e-spec.ts test/keys.e2e-spec.ts test/documents.e2e-spec.ts`. Expected: PASS.

- [ ] **Step 5: Commit** — `git commit -m "feat: a scoped token is confined to the routes that name themselves open to a connected app"`

---

### Task 6: OAuth clients and the discovery documents

**Files:**
- Create: `apps/api/src/auth/oauth-server/oauth-client.schema.ts`, `oauth-clients.service.ts`, `redirect-uri.ts`, `oauth-metadata.controller.ts`, `oauth-server.controller.ts` (registration route only, this task), `oauth-server.module.ts`
- Modify: `apps/api/src/auth/auth.module.ts` (import the new module) or `app.module.ts`; `apps/api/src/openapi/tags.ts` (`oauth`); `apps/api/src/app.setup.ts` (CORS, see Step 3); `apps/api/test/openapi.spec.ts` (`/api/v1/oauth/register`)
- Test: `apps/api/test/oauth-server.e2e-spec.ts`, `apps/api/test/redirect-uri.spec.ts`

**Interfaces:**
- Produces: collection `oauth_clients` with `clientId` (unique, `'qc_' + randomBytes(16).toString('base64url')`), `name` (≤ 64, control characters stripped), `redirectUris: string[]`, `createdAt`, `lastUsedAt` (default `createdAt`), TTL index `{ lastUsedAt: 1 }` with `expireAfterSeconds: 90 * 86400`.
- Produces: `OAuthClientsService.register(input: { client_name: string; redirect_uris: string[] }): Promise<OAuthClientDocument>`, `byId(clientId: string): Promise<OAuthClientDocument | null>`, `touch(client): void` (best effort, minute resolution as `recordUse`).
- Produces: `export function redirectUriProblem(uri: string): string | null` — `null` for `https:` with a host, `http:` on `localhost`/`127.0.0.1`/`[::1]` any port, or a scheme containing a dot (reverse-DNS); a sentence otherwise (plain `http`, `javascript:`/`data:`/`file:`, a fragment, unparsable).
- Routes: `GET /.well-known/oauth-authorization-server` (controller excluded from OpenAPI with `@ApiExcludeController()`, guarded by `ServeGuard('api')`), body exactly as design §5.1 with `issuer = config.mcp.issuerUrl`; `POST /api/v1/oauth/register` (`id: 'oauth.register'`, `auth: []`, `RateLimitGuard`, 201 `{ client_id, client_name, redirect_uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code'], response_types: ['code'] }`, 422 field errors under `client_name` / `redirect_uris`).
- CORS: `app.setup.ts` applies `cors({ origin: '*', methods: ['GET','POST','DELETE','OPTIONS'], allowedHeaders: ['Authorization','Content-Type','Mcp-Protocol-Version','Mcp-Session-Id','Accept'], exposedHeaders: ['WWW-Authenticate','Mcp-Session-Id','X-Request-Id'], credentials: false, maxAge: 600 })` to `/mcp`, `/.well-known`, `/api/v1/oauth/register`, `/api/v1/oauth/token`, `/api/v1/oauth/revoke`.

- [ ] **Step 1: Write the failing tests**

```ts
// redirect-uri.spec.ts
it.each(['https://claude.ai/api/mcp/auth_callback', 'http://localhost:3334/cb', 'http://127.0.0.1:8080/', 'com.example.app:/oauth'])('accepts %s', (uri) => expect(redirectUriProblem(uri)).toBeNull())
it.each(['http://example.com/cb', 'javascript:alert(1)', 'https://a.example/cb#frag', 'not a url', 'data:text/html,x'])('refuses %s', (uri) => expect(redirectUriProblem(uri)).toEqual(expect.any(String)))
// oauth-server.e2e-spec.ts
it('publishes the authorization server metadata', async () => {
  const res = await http().get('/.well-known/oauth-authorization-server').expect(200)
  expect(res.body).toMatchObject({ issuer: 'http://localhost:3000', authorization_endpoint: 'http://localhost:3000/oauth/authorize',
    token_endpoint: 'http://localhost:3000/api/v1/oauth/token', registration_endpoint: 'http://localhost:3000/api/v1/oauth/register',
    revocation_endpoint: 'http://localhost:3000/api/v1/oauth/revoke', code_challenge_methods_supported: ['S256'],
    grant_types_supported: ['authorization_code'], response_types_supported: ['code'], token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['read', 'write', 'publish'] })
})
it('registers a public client and names its redirect uris back', …)  // 201, client_id /^qc_/, no client_secret
it('refuses a plain-http redirect uri under redirect_uris', …)      // 422 fields.redirect_uris
it('strips control characters and caps the name', …)                 // client_name 'Cl\u0007aude' → 'Claude'; 65 chars → 422
it('answers a cross-origin preflight on register and the metadata', …)  // OPTIONS with Origin → access-control-allow-origin '*'
it('hides the metadata when the api is not served', …)   // withTestApp({ env: { SERVE_API: 'off', SERVE_MCP: 'on' } }) → 404
```

- [ ] **Step 2: Run to verify they fail** — 404s everywhere, `redirectUriProblem` missing.

- [ ] **Step 3: Implement** per the Interfaces block. Mount `OAuthServerModule` from `AppModule` (it needs `AuthModule` for `ActorGuard`/`SessionGuard`, `PersonalTokensService` and the `RateLimitGuard`). Add `'oauth'` to `tags.ts`. Add the path to `ROUTES`, regenerate the contract.

- [ ] **Step 4: Run** `npx jest test/redirect-uri.spec.ts test/oauth-server.e2e-spec.ts test/openapi.spec.ts test/cors.e2e-spec.ts`. Expected: PASS.

- [ ] **Step 5: Commit** — `git commit -m "feat: OAuth client registration and the authorization-server metadata"`

---

### Task 7: Authorize, approve, token and revoke

**Files:**
- Create: `apps/api/src/auth/oauth-server/authorization-codes.store.ts`, `pkce.ts`, `user-scopes.ts`, `form-body.middleware.ts`
- Modify: `apps/api/src/auth/oauth-server/oauth-server.controller.ts`, `oauth-server.service.ts` (new), `apps/api/src/app.module.ts` (form body on the two routes), `apps/api/src/openapi/errors.ts` (`oauthError` response, 400), `apps/api/test/openapi.spec.ts` (`/api/v1/oauth/authorize`, `/api/v1/oauth/token`, `/api/v1/oauth/revoke`)
- Test: `apps/api/test/oauth-server.e2e-spec.ts` (extend), `apps/api/test/pkce.spec.ts`

**Interfaces:**
- Produces (`user-scopes.ts`): `export const USER_SCOPES = ['read', 'write', 'publish'] as const; export type UserScope = …; export const USER_SCOPE_TO_SCOPE: Record<UserScope, Scope> = { read: 'content:read', write: 'content:write', publish: 'content:publish' }`; `export function parseScopeParam(scope: string | undefined): UserScope[]` — space-separated, unknown names dropped, duplicates removed, empty → `['read']`.
- Produces (`pkce.ts`): `export function verifierMatches(verifier: string, challenge: string): boolean` — base64url(sha256(verifier)) === challenge, constant-time compare; verifier 43–128 chars of the RFC 7636 alphabet.
- Produces (`authorization-codes.store.ts`): `issue(grant: AuthorizationGrant): Promise<string>` returns 32 random bytes base64url and stores `JSON(grant)` at `oauthcode:<sha256(code)>` with `EX 120`; `consume(code: string): Promise<AuthorizationGrant | null>` via `GETDEL`. `AuthorizationGrant = { clientId; redirectUri; codeChallenge; userId; scopes: Scope[]; lifetime: TokenLifetime | null; resource: string | null }`.
- Routes (all under `/api/v1/oauth`, tag `oauth`):
  - `GET /authorize` — `id: 'oauth.authorizeRequest'`, `auth: [SESSION_AUTH]`, `SessionGuard`; query `client_id, redirect_uri, response_type ('code'), state?, code_challenge, code_challenge_method ('S256'), scope?, resource?`. 200 `AuthorizeRequestView { client: { name: string; redirectHost: string }, scopes: UserScope[], lifetimes: TokenLifetime[] }`. 422 with field errors (`client_id` unknown, `redirect_uri` not registered, `code_challenge_method` not S256, `resource` not accepted) — **never** a redirect.
  - `POST /authorize` — `id: 'oauth.approve'`, session only; JSON body = the same parameters plus `scopes: UserScope[]` (min 1) and `expiresIn: TokenLifetime | null`; re-validates exactly as GET; 200 `{ redirectTo: string }` = `redirect_uri` with `code` and (when sent) `state` appended.
  - `POST /token` — `id: 'oauth.token'`, `auth: []`, `RateLimitGuard`, `application/x-www-form-urlencoded` (`consumes`), body `grant_type, code, code_verifier, redirect_uri, client_id`. 200 `{ access_token: bearerOf(tokenId, secret), token_type: 'Bearer', expires_in?: number, scope: string }`; 400 `{ error: 'invalid_request' | 'invalid_grant' | 'invalid_client' | 'unsupported_grant_type', error_description: string, message: string }` (one `HttpException` class `OAuthError(code, description)` with `message = description`; `errors.ts` gains an `oauthError` 400 response for the document).
  - `POST /revoke` — `id: 'oauth.revoke'`, `auth: []`, `RateLimitGuard`, form body `token`; parses it with `bearerTokenCredentials('Bearer ' + token)`, verifies, revokes its row; always 200 `{}`.
- `resource` is accepted when it equals `${config.baseUrl}/mcp` or is in `config.mcp.resourceUrls`; absent is fine; anything else → 422 under `resource` (GET/POST authorize).
- `FormBodyMiddleware` = `express.urlencoded({ extended: false, limit: '16kb' })`, applied in `AppModule.configure` to `POST api/v1/oauth/token` and `POST api/v1/oauth/revoke` **before** `JsonBodyMiddleware` (same pattern as `ImportBodyMiddleware`).
- The approval mints through `PersonalTokensService.mint(userId, client.name, lifetime, { app: client.name, scopes, clientId })` and `touch`es the client.

- [ ] **Step 1: Write the failing tests** (helper `pkce()` returns `{ verifier, challenge }`; helper `registerClient(name, uris)`; helper `approve(cookie, params)`):

```ts
it('describes a valid request to the approval page', …)   // GET /authorize?… → 200 { client: { name: 'Claude', redirectHost: 'claude.ai' }, scopes: ['read','write'], lifetimes: ['30d','90d','365d'] }
it('defaults the scopes to read and ignores names it does not know', …)  // scope='openid offline_access' → scopes ['read']; scope='publish read' → ['publish','read'] order as sent, deduped
it('needs a session', …)     // GET without cookie → 401
it('refuses an unknown client, a foreign redirect uri and plain pkce without redirecting', …)
   // each → 422 with fields.client_id / fields.redirect_uri / fields.code_challenge_method; expect(res.headers.location).toBeUndefined()
it('treats a case or trailing-slash difference in redirect_uri as foreign', …)  // registered https://claude.ai/cb; sent https://Claude.ai/cb and https://claude.ai/cb/ → 422
it('accepts its own resource and a listed one, refuses a stranger', …)  // app booted with MCP_RESOURCE_URLS=https://mcp.example.com/mcp; resource=http://localhost:3000/mcp ok; https://mcp.example.com/mcp ok; https://evil.example/mcp → 422 fields.resource
it('approves into a one-time code and exchanges it for a scoped token', async () => {
  const { redirectTo } = (await approve(cookie, { …params, scopes: ['read', 'write'], expiresIn: '90d' })).body
  const url = new URL(redirectTo); expect(url.origin + url.pathname).toBe('https://claude.ai/cb'); expect(url.searchParams.get('state')).toBe('xyz')
  const res = await http().post('/api/v1/oauth/token').type('form').send({ grant_type: 'authorization_code', code: url.searchParams.get('code'), code_verifier: verifier, redirect_uri: 'https://claude.ai/cb', client_id }).expect(200)
  expect(res.body).toMatchObject({ token_type: 'Bearer', scope: 'read write' }); expect(res.body.expires_in).toBeGreaterThan(89 * 86400)
  const me = await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${res.body.access_token}`).expect(200)
  const listed = (await http().get('/api/v1/auth/tokens').set('Cookie', cookie)).body.find(t => t.tokenId === res.body.access_token.split('.')[0])
  expect(listed).toMatchObject({ app: 'Claude', name: 'Claude', scopes: ['content:read', 'content:write'], clientId: client_id })
})
it('refuses a replayed code, a wrong verifier, a wrong client and a wrong redirect uri with invalid_grant', …)  // each 400 { error: 'invalid_grant' }
it('refuses an unknown grant type and a json body', …)  // unsupported_grant_type; JSON body → invalid_request
it('lets a code die after 120 seconds', …)   // redis.ttl of the one oauthcode:* key between 110 and 120
it('revokes a token on request and says nothing about one it does not know', …)  // POST /revoke token=<bearer> → 200; next bearer call 401; POST /revoke token=garbage → 200
it('mints nothing when no scope is left ticked', …)   // POST /authorize scopes: [] → 422
```

- [ ] **Step 2: Run to verify they fail** — 404s.

- [ ] **Step 3: Implement** per the Interfaces block. Add the three paths to `ROUTES`; `npm run openapi && npm run api:types`.

- [ ] **Step 4: Run** `npx jest test/oauth-server.e2e-spec.ts test/pkce.spec.ts test/openapi.spec.ts test/auth-tokens.e2e-spec.ts`. Expected: PASS.

- [ ] **Step 5: Commit** — `git commit -m "feat: OAuth authorization code flow that mints a scoped personal token"`

---

### Task 8: The approval page in the dashboard

**Files:**
- Create: `apps/dashboard/src/routes/oauth.authorize.tsx`, `apps/dashboard/src/components/oauth/approve-app-page.tsx`, `apps/dashboard/src/api/hooks/oauth.ts`
- Modify: `apps/dashboard/src/lib/copy.ts` (`approveApp` strings), `apps/dashboard/test/msw/handlers.ts` + `state.ts` + `fixtures.ts` (`authorizeRequest` fixture, `state.oauthRequestProblem`)
- Test: `apps/dashboard/test/routes/oauth-authorize.test.tsx`

**Interfaces:**
- Route path `/oauth/authorize`; `validateSearch` = `z.object({ client_id, redirect_uri, response_type, state, code_challenge, code_challenge_method, scope, resource }).partial()` (all strings); `beforeLoad` identical to `_app.tsx`'s (fetch `meQuery()`, on 401 `endSession` and `redirect({ to: '/login', search: { redirect: location.href } })`).
- `useAuthorizeRequest(search)` = `useQuery` on `GET /api/v1/oauth/authorize` with the search as query params; `useApprove()` = mutation on `POST /api/v1/oauth/authorize` returning `{ redirectTo }`.
- `ApproveAppPage` renders inside `AuthLayout`: heading `Connect {client.name}`, line `It will be sent back to {redirectHost}.`, line `Acting as {me.name} ({me.email})`, three checkboxes labelled **Read** / **Write** / **Publish** with one sentence each (Read: "See projects, schemas, documents and files."; Write: "Create, change and delete documents."; Publish: "Publish and unpublish documents."), pre-checked from `scopes`, a `NativeSelect` **Expires** with `30 days / 90 days / 365 days` (default 90d), buttons **Approve** (disabled when no box is ticked) and **Deny**. Approve → `window.location.assign(redirectTo)`. Deny → `window.location.assign(`${redirect_uri}?error=access_denied${state ? `&state=${encodeURIComponent(state)}` : ''}`)`, only once the GET succeeded. A 422 from the GET → `Banner tone="error"` with the first field message and no buttons.

- [ ] **Step 1: Write the failing tests** (stub `window.location.assign` with `vi.spyOn` on a replaced `location` as other route tests do for navigation; MSW: `GET /api/v1/oauth/authorize` answers `fx.authorizeRequest` or `state.oauthRequestProblem` as a 422):

```ts
it('sends a signed-out visitor to sign in and back', …)  // state.me = null; renderRoute('/oauth/authorize?client_id=qc_1&…'); location pathname '/login', search.redirect contains '/oauth/authorize?client_id=qc_1'
it('shows the app, where it returns to, and the requested scopes ticked', …)  // heading 'Connect Claude'; text 'claude.ai'; Read and Write checked, Publish not
it('posts only the scopes left ticked and follows the redirect', …)  // untick Write, click Approve → request body scopes ['read'], expiresIn '90d'; assign called with fx.redirectTo
it('denies without calling the api', …)  // click Deny → assign('https://claude.ai/cb?error=access_denied&state=xyz'); no POST recorded
it('shows a bad request instead of redirecting', …)  // state.oauthRequestProblem = { redirect_uri: 'This redirect address is not registered for the app.' } → banner text; no Approve button; assign not called
it('keeps Approve off until a scope is ticked', …)
```

- [ ] **Step 2: Run to verify they fail** — `npx vitest run test/routes/oauth-authorize.test.tsx` → route not found.

- [ ] **Step 3: Implement** the route, hooks, page and copy; the router plugin regenerates `routeTree.gen.ts` on build/test — commit the regenerated file.

- [ ] **Step 4: Run** the new test, `test/routes/auth-guard.test.tsx`, `test/routes/login.test.tsx`. Expected: PASS. `npx tsc -p apps/dashboard --noEmit` clean.

- [ ] **Step 5: Commit** — `git commit -m "feat: the approval page an app opens to connect through MCP"`

---

### Task 9: The MCP endpoint, authenticated and gated

**Files:**
- Create: `apps/api/src/mcp/mcp.module.ts`, `mcp.controller.ts`, `mcp-metadata.controller.ts`, `mcp-auth.guard.ts`, `mcp-rate-limit.guard.ts`, `mcp-server.factory.ts`, `instructions.ts`
- Modify: `apps/api/src/app.module.ts` (import `McpModule`), `apps/api/package.json` (`@modelcontextprotocol/sdk`)
- Test: `apps/api/test/mcp.e2e-spec.ts`, `apps/api/test/roles.e2e-spec.ts` (extend)

**Interfaces:**
- `npm i -w apps/api @modelcontextprotocol/sdk@^1.32.2`.
- `McpController` (`@ApiExcludeController()`, `@UseGuards(ServeGuard('mcp'))`): `@Post('mcp')` guarded further by `McpAuthGuard` then `McpRateLimitGuard`; `@Get('mcp')` and `@Delete('mcp')` answer `405 { error: 'method_not_allowed', message: 'This server opens no streams; POST a JSON-RPC message.' }`. The POST handler: `const server = this.servers.create(actor)`; `const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })`; `res.on('close', () => { void transport.close(); void server.close() })`; `await server.connect(transport)`; `await transport.handleRequest(req, res, req.body)` (uses `@Req()`/`@Res()`, no return value).
- `McpAuthGuard`: reads `bearerTokenCredentials`; verifies through `PersonalTokensService.verify`; sets `req.actor` exactly as `PersonalTokenGuard` does; on failure sets `WWW-Authenticate: Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource/mcp"` (plus `, error="invalid_token"` when a bearer was present) **on the response before throwing** `UnauthorizedException(INVALID_KEY)`.
- `McpRateLimitGuard = RateLimitGuard.with({ keyOf: (req) => `mcp:${actorBudget(req.actor!)}`, limit: (c) => c.mcp.rateLimit, windowMs: (c) => c.mcp.rateLimitWindowMs })`.
- `McpMetadataController` (`@ApiExcludeController()`, `ServeGuard('mcp')`): `GET /.well-known/oauth-protected-resource/mcp` and `GET /.well-known/oauth-protected-resource` → `{ resource: `${baseUrl}/mcp`, authorization_servers: [config.mcp.issuerUrl], scopes_supported: ['read','write','publish'], bearer_methods_supported: ['header'] }`.
- `McpServerFactory.create(actor: Actor): McpServer` → `new McpServer({ name: 'quillet', version: apiVersion() }, { instructions: INSTRUCTIONS })`; this task registers no tools (Tasks 10–12 add `registerTools(server, actor)` calls).
- `INSTRUCTIONS` (one paragraph): projects hold environments; documents live in an environment under a key like `docs/intro`, per locale; saving a document does not publish it; `publish_documents` is the step that makes it live; `list_projects` first, then `list_environments`.

- [ ] **Step 1: Write the failing tests** in `mcp.e2e-spec.ts`. Boot `withTestApp({ env: { SERVE_MCP: 'on' } })`, then `const server = ctx.app.getHttpServer(); await new Promise<void>((r) => server.listen(0, r)); const port = (server.address() as AddressInfo).port`. Helper `client(bearer)` = `new Client({ name: 'test', version: '0' })` connected over `new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${bearer}` } } })`.

```ts
it('challenges a request without a token', async () => {
  const res = await http().post('/mcp').send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }).expect(401)
  expect(res.headers['www-authenticate']).toBe('Bearer resource_metadata="http://localhost:3000/.well-known/oauth-protected-resource/mcp"')
})
it('marks a bad token invalid in the challenge', …)  // Bearer qt_x.qs_y → 401, header ends with ', error="invalid_token"'
it('publishes the protected resource metadata at both paths', …)
it('initializes over the sdk client and names itself', async () => {
  const c = await client(bearer); expect(c.getServerVersion()).toMatchObject({ name: 'quillet' }); expect((await c.listTools()).tools).toEqual([])
})
it('opens no streams', …)  // GET /mcp with the bearer → 405; DELETE → 405
it('signs an app out at its next request once revoked', …)  // listTools ok; revoke via session; listTools rejects; raw POST → 401 with error="invalid_token"
it('challenges a token that expired between two calls', …)  // mint with '30d', first call ok, then `tokens().updateOne({tokenId}, {$set:{expiresAt: new Date(Date.now()-1000)}})`, next raw POST → 401
it('answers 429 with Retry-After at the budget', …)  // withTestApp({ env: { SERVE_MCP: 'on', MCP_RATE_LIMIT: '3' } }); 4th POST → 429, header retry-after '60'
it('answers a cross-origin preflight', …)  // OPTIONS /mcp with Origin and Access-Control-Request-Headers 'authorization,mcp-protocol-version' → allow-origin '*', allow-headers includes both
// roles.e2e-spec.ts
it('serves no /mcp by default', …)  // default app: POST /mcp → 404 { message: 'This instance does not serve MCP.' }; GET /.well-known/oauth-protected-resource/mcp → 404
```

- [ ] **Step 2: Run to verify they fail** — 404s.

- [ ] **Step 3: Implement** per the Interfaces block. `McpModule` imports `AuthModule` (for `PersonalTokensService`, `SessionStore` is not needed), `ConfigModule` is global, Redis is global.

- [ ] **Step 4: Run** `npx jest test/mcp.e2e-spec.ts test/roles.e2e-spec.ts test/cors.e2e-spec.ts`. Expected: PASS.

- [ ] **Step 5: Commit** — `git commit -m "feat: a stateless MCP endpoint at /mcp, behind SERVE_MCP and a bearer token"`

---

### Task 10: Read tools

**Files:**
- Create: `apps/api/src/mcp/tools/define.ts`, `tool-context.ts`, `tools/projects.tools.ts`, `tools/schemas.tools.ts`, `tools/documents-read.tools.ts`, `tools/assets.tools.ts`, `tools/index.ts`
- Modify: `apps/api/src/mcp/mcp-server.factory.ts` (call `registerTools`), `apps/api/src/mcp/mcp.module.ts` (import `ProjectsModule`, `DocumentsModule`, `SchemasModule`, `AssetsModule`)
- Test: `apps/api/test/mcp-tools.e2e-spec.ts`

**Interfaces:**
- `define.ts`: `export type ToolSpec<Shape extends ZodRawShape> = { name: string; title: string; description: string; scope: Scope | null; readOnly: boolean; destructive?: boolean; idempotent?: boolean; input: Shape; run: (args: z.infer<ZodObject<Shape>>, actor: Actor) => Promise<unknown> }`; `export function defineTool(server: McpServer, actor: Actor, spec: ToolSpec): void` — registers only when `spec.scope === null || !isScopedToken(actor) || actor.scopes.includes(spec.scope)`; the handler JSON-serialises the result into one `text` content block; an `HttpException` or `McpToolError` becomes `{ isError: true, content: [{ type: 'text', text: message }] }` (a `FieldValidationException` joins its field messages); anything else is rethrown; one JSON log line `{ event: 'mcp.tool', tool, project?, environment?, tokenId, ms, ok }` per call via Nest's `Logger`.
- `tool-context.ts`: `@Injectable() ToolContextResolver` with `project(actor, slug, need: Need): Promise<{ project: ProjectDocument; membership: MembershipDocument | null }>` (`ProjectsService.bySlug` → 404 `NO_SUCH_PROJECT` → `MembershipsService.find` → `authoriseActor(actor, membership, need)`) and `content(actor, slug, envKey, need): Promise<ContentContext>` (`EnvironmentsService.byKey` on top). `McpToolError extends Error`.
- Tools and inputs (all strings unless said; every project tool has `project: z.string()`, every environment tool also `environment: z.string()`):
  - `list_projects` `{}` → `ProjectsService.listFor(actor.userId)` → `[{ slug, name, role, defaultLocale, locales }]`
  - `list_environments` → `EnvironmentsService.list(project._id)` → environment views (viewer role)
  - `list_content_types` → what `SchemasController.list` returns (`SchemasView`), scope `content:read`
  - `get_schema` `{ name }` → `SchemasService.schemaOf(ctx, name, 'current')`; a missing schema is the tool error `No such schema.`
  - `validate_document` `{ schema, content: z.unknown() }` → as `SchemasController.validate`
  - `list_documents` `{ prefix?, type?, locale?, limit?: z.number().int().min(1).max(100), cursor? }` → `DocumentsQueryService.list`
  - `get_document` `{ key, locale?, translations?: z.boolean() }` → `DocumentsQueryService.get`, plus `TranslationsService.translations` when asked
  - `get_document_versions` `{ key, locale?, limit?, cursor? }` → `DocumentsQueryService.history`
  - `get_references` `{ key, locale? }` → `DocumentsQueryService.references`
  - `get_work_queue` `{ locale?, limit?, cursor? }` → `WorkQueueService.page`
  - `list_assets` `{ folder?, limit?, cursor? }` → `AssetsService.list` with the `AssetContext` built as `AssetsController.list` builds it
  - `get_asset` `{ id }` → `AssetsService.byId`
  - `list_folders` `{}` → `AssetFoldersService.list`
  - All read tools: `scope: 'content:read'`, `readOnly: true`, need `{ role: 'viewer', scopes: ['content:read'] }`.

- [ ] **Step 1: Write the failing tests** in `mcp-tools.e2e-spec.ts` (same boot and `client()` helper as Task 9; seed `acme`/`prod` with two documents via `docs()` and `seedDocument`, a schema, an asset, a folder; a second user who is not a member; tokens `readOnly` and `full`):

```ts
it('lists the read tools for a read-only token, nothing more', async () => {
  const names = (await client(readOnly).listTools()).tools.map(t => t.name).sort()
  expect(names).toEqual(['get_asset','get_document','get_document_versions','get_references','get_schema','get_work_queue','list_assets','list_content_types','list_documents','list_environments','list_folders','list_projects','validate_document'])
})
it('marks every read tool read-only', …)  // every tool.annotations.readOnlyHint === true
it('walks from projects to a document', …)  // list_projects → [{slug:'acme', role:'owner'}]; list_environments → includes 'prod'; list_documents → 2 items; get_document docs/intro → content.title
it('answers a stranger and a missing project alike', async () => {
  const strangerTool = await client(strangerToken).callTool({ name: 'list_documents', arguments: { project: 'acme', environment: 'prod' } })
  const missing = await client(readOnly).callTool({ name: 'list_documents', arguments: { project: 'nope', environment: 'prod' } })
  expect(strangerTool).toMatchObject({ isError: true, content: [{ type: 'text', text: 'No such project.' }] })
  expect(missing).toEqual(strangerTool)
})
it('turns a validation failure into a tool error naming the field', …)  // list_documents with limit 1000 → isError, text contains 'limit'
it('logs one line per call without arguments', …)  // logger spy: entry with event 'mcp.tool', tool 'get_document', tokenId; JSON.stringify(entry) does not contain 'docs/intro' content text
```

- [ ] **Step 2: Run to verify they fail** — `tools` is `[]`.

- [ ] **Step 3: Implement** per the Interfaces block; `registerTools(server, actor, services)` in `tools/index.ts` calls each file's `register…` function.

- [ ] **Step 4: Run** `npx jest test/mcp-tools.e2e-spec.ts test/mcp.e2e-spec.ts`. Expected: PASS.

- [ ] **Step 5: Commit** — `git commit -m "feat: MCP read tools over projects, schemas, documents and files"`

---

### Task 11: Write and publish tools

**Files:**
- Create: `apps/api/src/mcp/tools/documents-write.tools.ts`, `tools/publishing.tools.ts`
- Modify: `apps/api/src/documents/documents.service.ts` (`UpsertInput.mode`), `apps/api/src/mcp/tools/index.ts`
- Test: `apps/api/test/mcp-tools.e2e-spec.ts` (extend), `apps/api/test/documents.e2e-spec.ts` (one case for `mode` through the service)

**Interfaces:**
- `UpsertInput.mode?: 'create' | 'update' | 'upsert'` (default `upsert`): `create` throws `ConflictException({ error: 'conflict', message: 'A document with this key already exists.' })` when the key+locale exists and is not deleted; `update` throws `NotFoundException('No such document.')` when it does not. Decided where the service reads the current head before writing.
- Tools:
  - `put_document` `{ key, locale?, mode?: z.enum(['create','update','upsert']), type: z.enum(DOCUMENT_TYPES), content: z.unknown(), title?: z.string().nullable(), order?: z.number().int(), tags?: z.array(z.string()), searchable?: z.boolean().nullable(), schema?: z.string().nullable(), message?: z.string() }` → `DocumentsService.upsert`; scope `content:write`, need `{ role: 'editor', scopes: ['content:write'] }`, `readOnly: false`, `idempotent: true` for upsert
  - `delete_document` `{ key, locale? }` → `DocumentsService.remove`; `destructive: true`
  - `publish_documents` `{ documents: z.array(z.object({ key, locale?: z.string(), version?: z.number().int().positive() })).min(1).max(MAX) }` → `PublishingService.publish`; scope `content:publish`, need `{ role: 'editor', scopes: ['content:publish'] }`
  - `unpublish_documents` same shape → `PublishingService.unpublish`; `destructive: true`
  - `get_publish_impact` `{ key, locale? }` → `PublishImpactService.impact`; scope `content:publish`, `readOnly: true`

- [ ] **Step 1: Write the failing tests**

```ts
it('offers the write and publish tools only to tokens that hold the scopes', …)  // writer sees put_document/delete_document and no publish_*; full sees all five
it('creates, refuses to create twice, updates, and deletes', …)  // put mode create → ok; again → isError 'A document with this key already exists.'; mode update on a missing key → 'No such document.'; delete → ok, get_document → 'No such document.'
it('publishes and reports the result per document', …)  // publish_documents → results[0].status defined; delivery read via a delivery key answers 200
it('refuses a write with a read-only token even when the tool is called by name', …)  // readOnly callTool put_document → isError text matches /scope|not found|Unknown tool/ — assert the document was not written
it('keeps a viewer's write-scoped token from writing', …)  // viewerWriter put_document → isError 'This needs the content:write scope.'
```

- [ ] **Step 2: Run to verify they fail**.

- [ ] **Step 3: Implement** the `mode` option and the five tools.

- [ ] **Step 4: Run** `npx jest test/mcp-tools.e2e-spec.ts test/documents.e2e-spec.ts test/publish.e2e-spec.ts` (or the publishing spec the repo has). Expected: PASS.

- [ ] **Step 5: Commit** — `git commit -m "feat: MCP tools that save, delete, publish and unpublish documents"`

---

### Task 12: Searching drafts, and ChatGPT's search and fetch

**Files:**
- Modify: `apps/api/src/documents/documents-query.service.ts` (`search`), `apps/api/src/mcp/tools/documents-read.tools.ts` (`search_documents`)
- Create: `apps/api/src/mcp/tools/chatgpt.tools.ts`
- Test: `apps/api/test/mcp-tools.e2e-spec.ts` (extend), `apps/api/test/documents-search.e2e-spec.ts`

**Interfaces:**
- `DocumentsQueryService.search(ctx: ContentContext, input: { q: string; type?: string; prefix?: string; locale?: string; limit?: number }): Promise<DocumentView[]>` — case-insensitive substring match of `q` (escaped for a regex, ≤ 200 chars) against `key` and `title`, current documents only (`deletedAt: null`), drafts and published alike, `locale` resolved as `list` resolves it, newest `updatedAt` first, `limit` default 20 max 50.
- `search_documents` `{ query: z.string().min(1).max(200), type?, prefix?, locale?, limit? }` → that method; description says it is a simple key/title match over drafts and published documents, not ranked, and points at `list_documents` with `prefix` when the key is known.
- `search` `{ query }` (ChatGPT contract) → over the first 10 projects of `listFor(actor.userId)` and every environment of each, `search(ctx, { q, limit: 5 })`, flattened to at most 20 `{ id: `${project}/${environment}/${key}?locale=${locale}`, title, url: `${baseUrl}/p/${project}/content/${key}` }` in `{ results }`.
- `fetch` `{ id }` → parses the id, `get_document`'s path, returns `{ id, title, text: JSON.stringify(content, null, 2) (or the markdown body for a markdown document), url, metadata: { project, environment, locale, type, status } }`. Both `scope: 'content:read'`, `readOnly: true`. The builder checks OpenAI's current connector documentation for the exact field names before writing and notes the URL in the file header.

- [ ] **Step 1: Write the failing tests**

```ts
// documents-search.e2e-spec.ts (through the tool, the one caller)
it('finds a draft by a word in its title and by part of its key', …)  // seed draft 'Pricing page' at marketing/pricing; search_documents 'pric' → 1 hit; 'marketing/pri' → 1 hit
it('matches case-insensitively and escapes regex characters', …)     // 'PRIC' hits; 'a.*' hits nothing unless a title contains it literally
it('caps at 50 and filters by type and prefix', …)
// mcp-tools.e2e-spec.ts
it('answers chatgpt search with ids it can fetch', …)  // search 'intro' → results[0].id 'acme/prod/docs/intro?locale=en-US'; fetch that id → { title, text containing the title, metadata.project 'acme' }
```

- [ ] **Step 2: Run to verify they fail**.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** `npx jest test/documents-search.e2e-spec.ts test/mcp-tools.e2e-spec.ts`. Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: search drafts through MCP, and ChatGPT's search and fetch tools"`

---

### Task 13: Connected apps, revised for connecting by URL

**Files:**
- Rewrite: `apps/dashboard/src/lib/connected-apps.ts`, `apps/dashboard/src/components/account/connect-app-dialog.tsx`, `connect-app-form.tsx`, `connected-apps-panel.tsx`
- Modify: `apps/dashboard/src/lib/copy.ts`, `apps/dashboard/test/msw/fixtures.ts` (a `CONNECTED` token with `scopes` and `clientId`)
- Rewrite: `apps/dashboard/test/routes/connected-apps.test.tsx`
- Modify: `README.md` only where Task 14 does not (none here)

**Interfaces:**
- `lib/connected-apps.ts` exports: `mcpUrl(origin: string): string` (`${origin}/mcp`); `bearerOf(tokenId: string, secret: string): string`; `claudeCodeCommand(origin: string, bearer: string): string` = `claude mcp add --transport http quillet ${origin}/mcp --header "Authorization: Bearer ${bearer}"`; `mcpJsonSnippet(origin: string, bearer: string): string` = pretty JSON `{ "mcpServers": { "quillet": { "url": "<origin>/mcp", "headers": { "Authorization": "Bearer <bearer>" } } } }`; `USER_SCOPES: { scope: 'content:read' | 'content:write' | 'content:publish'; label: 'Read' | 'Write' | 'Publish'; description: string }[]` (the three sentences from Task 8); `scopeLabel(scope: string): string`. Everything else in the file goes.
- `ConnectAppDialog`: title **Connect an app**. Section 1 heading **Connect by URL**: the URL in a read-only `<Input aria-label="MCP URL">` with a **Copy URL** button, then an `<ol>` of three items: "Claude Desktop or claude.ai: Settings › Connectors › Add custom connector, paste the URL, then sign in and approve when asked.", "ChatGPT: Settings › Connectors › Create, paste the URL, then sign in and approve when asked.", "Any other MCP client: add a remote server with this URL; it will open Quillet to sign in." Section 2 heading **Or mint a token for a header-configured client** with `ConnectAppForm`; after minting, `SecretReveal` with `secret = bearerOf(tokenId, secret)`, `notice = copy.tokenShownOnce`, `caption = `${name} · ${tokenId}``, children: two `<pre tabIndex={0}>` blocks labelled **Claude Code** and **mcp.json (LM Studio and others)** with **Copy command** / **Copy JSON** buttons.
- `ConnectAppForm`: **Name** (Input, required, message "Name the app, so it can be recognised in this list later."), **Scopes** (three checkboxes from `USER_SCOPES`, Read checked by default, at least one: "Tick at least one scope."), **Expires** (`30d`/`90d`/`365d`, default `90d`); submits `{ name, app: name, scopes, expiresIn }`; button **Mint token**.
- Panel columns: **App** (name; under it `tokenId` in mono, and the text `connected by sign-in` when `clientId` is set), **Scopes** (`Badge` per scope label; `All` when `scopes === null`), **Connected**, **Last used**, **Expires**, **Actions** (unchanged Revoke/Remove). The `HowToConnect` row's copy becomes three sentences: apps connect by URL and sign in; a header-configured client uses a minted token; Revoke signs an app out at its next request. The sentence about the server not being published is deleted.

- [ ] **Step 1: Write the failing tests** (rewrite the file; keep the revoke, remove, 375 px and Tokens-page-exclusion cases):

```ts
it('lists each connection with its scopes, and how it connected', …)  // CONNECTED { app:'Claude', scopes:['content:read','content:write'], clientId:'qc_1' } → badges 'Read','Write'; text 'connected by sign-in'; a hand-minted one with scopes null → badge 'All'
it('shows the instance’s MCP URL to copy', …)  // open dialog; input value `${window.location.origin}/mcp`; Copy URL writes it to the clipboard
it('mints a scoped token and shows the bearer with the snippets', …)  // name 'LM Studio', tick Write, Mint token → POST body { name:'LM Studio', app:'LM Studio', scopes:['content:read','content:write'], expiresIn:'90d' }; reveal shows 'qt_freshly.qs_token_once'; Claude Code block contains `--header "Authorization: Bearer qt_freshly.qs_token_once"`; JSON block contains '"url": "http://localhost:3000/mcp"' (jsdom origin) 
it('needs at least one scope', …)
it('no longer offers a fixed list of apps or environment variables', …)  // queryByText('QUILLET_MANAGEMENT_KEY') null; no select named 'App'
```

- [ ] **Step 2: Run to verify they fail** — `npx vitest run test/routes/connected-apps.test.tsx`.
- [ ] **Step 3: Implement** the rewrite.
- [ ] **Step 4: Run** `npx vitest run test/routes/connected-apps.test.tsx test/routes/account.test.tsx test/routes/oauth-authorize.test.tsx`; `npx tsc -p apps/dashboard --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: Connected apps connects by URL, and mints scoped tokens for header-configured clients"`

---

### Task 14: Operations, documentation and the whole suite

**Files:**
- Modify: `charts/quillet/values.yaml` (`serve: { api: true, dashboard: true, mcp: false }`, `mcp: { issuerUrl: '', resourceUrls: [], rateLimit: 300, rateLimitWindowMs: 60000 }`), `charts/quillet/templates/_helpers.tpl` (`configData`: `SERVE_API`/`SERVE_DASHBOARD`/`SERVE_MCP` via `ternary "on" "off"`, `MCP_ISSUER_URL` when set, `MCP_RESOURCE_URLS` joined with `,`, the two limits), `charts/quillet/README.md` (Values rows; an "Two deployments: public API, internal everything" example under Operational notes)
- Modify: `scripts/image-smoke.sh` — a second `docker run` (or env on the first) with `SERVE_MCP=on`; `EXPECTED_CHECKS` +3: `/.well-known/oauth-protected-resource/mcp` 200 with `"resource"`; `/.well-known/oauth-authorization-server` 200 with `"authorization_endpoint"`; `curl -si -X POST /mcp` → `401` and a `www-authenticate:` line containing `resource_metadata`
- Modify: `README.md` — rewrite "Connected apps: Claude, ChatGPT and other MCP clients" (URL first, the approval page and its three scopes, the header-token path with the Claude Code command and the mcp.json block, Revoke/Remove unchanged, ChatGPT and Claude connectors need the instance reachable over HTTPS from the internet); Configuration table rows for the seven variables; a new "Which surfaces an instance serves" subsection under Deployment notes with the five combinations and the two-deployment pattern; a "What changed for clients in the MCP work" note (bearer format, `scopes`/`clientId`/free-text `app` on tokens, the OAuth routes, `x-connected-app`, the `.well-known` documents, `/mcp`); replace the "connected-apps work" note's enum sentence with a pointer to the new note
- Modify: `CHANGELOG.md` Unreleased — **Added**: the MCP server and how to connect; the approval page and scopes; `SERVE_*` role switches; the OAuth routes; **Changed**: `app` is free text, tokens carry `scopes` and `clientId`, Connected apps no longer offers a fixed app list; **Removed**: the `TOKEN_APPS` enum on the wire
- Modify: `docs/feature-status.md` row "MCP, additional SDKs" → MCP implemented, pointing at the design and the three MCP specs
- Run: `scripts/chart-check.sh`

- [ ] **Step 1: Chart and smoke.** Edit the chart files; run `scripts/chart-check.sh`. Expected: renders with and without `serve.mcp=true`, `MCP_RESOURCE_URLS` joined correctly. Edit `image-smoke.sh`; run it (`npm run build` first if it needs the compose services up — follow the script's header). Expected: `image smoke: ok (…, 15 checks)`.

- [ ] **Step 2: Docs.** Write the README, CHANGELOG and feature-status changes. `npm run format` on the touched markdown.

- [ ] **Step 3: The whole gate, one suite at a time.**

```bash
npm run lint
cd apps/api && PATH="$HOME/.nvm/versions/node/v26.8.2/bin:$PATH" npm test
cd ../dashboard && npm test
```
Expected: lint clean; API suite all green; dashboard suite all green (rerun `test/markdown/speed.test.ts` alone if it alone fails).

- [ ] **Step 4: Contract check** — `git diff --exit-code -- openapi.json apps/dashboard/src/api/schema.d.ts` after a final `npm run openapi && npm run api:types`. Expected: no diff.

- [ ] **Step 5: Commit, push, PR.**

```bash
git add -A && git commit -m "docs: the MCP server, the approval page and the instance role switches"
git push -u origin feat/mcp-server
gh pr create --base main --title "feat: MCP server inside the CMS, with OAuth sign-in, scopes and instance role switches" --body-file <body>
```
The PR body: what changed (one paragraph), the five variables, the wire changes, and a **Hand check on qlt** section listing, for each client, the exact clicks and the expected approval page: Claude Desktop (Settings › Connectors › Add custom connector → `https://qlt.kozakov.dev/mcp` → browser opens the approval page → Approve → `list_projects` in a chat), claude.ai (same path), ChatGPT (Settings › Connectors › Create → URL → approve → ask it to search), Claude Code (`claude mcp add --transport http quillet https://qlt.kozakov.dev/mcp` for the sign-in path, and the `--header` form with a minted token), LM Studio (`mcp.json` with the header). No attribution footer.

---

## Self-review notes

- **Spec coverage:** §5.1 discovery → Tasks 6, 9; §5.2 → 6; §5.3/§5.4 → 7, 8; §5.5 scopes and enforcement → 3, 5; §5.6 model → 3; §6.1–6.2 transport/auth/cache/rate limit → 4, 9; §6.3 tools → 10–12; §6.5 draft search → 12; §7 dashboard → 8, 13; §8 roles → 1, 2, 9, 14; §9 settings → 1, 14; §10 security → 5, 6, 7, 9; §11 tests → each task; §12 delivery → 14. The design's claim that revoke deletes the cache entry is amended in Task 1 (the row lookup on every request is the guarantee, and Task 4 tests it).
- **Names used across tasks:** `bearerOf`, `bearerTokenCredentials` (4 → 7, 9, 13); `authoriseActor`, `Need`, `SCOPES_DO_NOT_COVER`, `isScopedToken` (5 → 10, 11); `ServeGuard`, `API_NOT_SERVED`, `MCP_NOT_SERVED` (2 → 6, 9); `MintOptions` (3 → 7); `USER_SCOPES`/`parseScopeParam` (7, 13); `McpToolError`, `defineTool`, `ToolContextResolver` (10 → 11, 12).
- **Review Focus** lines 1–5 are pinned in Tasks 4, 7, 7, 9, 10 respectively.
