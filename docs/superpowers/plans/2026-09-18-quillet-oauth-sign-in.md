# Quillet OAuth Sign-in — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Registration can be closed with one environment variable, and people sign in with GitHub or Google when the operator has configured an OAuth client and a list of allowed GitHub organisations or Google Workspace domains — a member gets an account on first sign-in whether or not registration is closed, and everyone else is refused.

**Architecture:** Nine new environment variables parsed by the existing config schema into `config.auth`. One `OAuthProvider` interface with two implementations (`GitHubProvider`, `GoogleProvider`), each the only place its provider's HTTP is spoken, registered under injection tokens so the test app can replace them with stubs. One `OAuthSignInService` owns the flow: the signed state cookie, the callback pipeline (state → exchange → identity → email → membership), the find-link-or-create matching rule, and the session. Four redirect routes and one public `auth/options` route on `AuthController`. The dashboard reads `auth/options` to show provider buttons, hide the sign-up link and redirect `/register` when closed, and reads `?error=&provider=` off `/login` to explain a refused sign-in. The Helm chart carries the variables, with the two client secrets in the Secret.

**Tech Stack:** NestJS 12 (Express 5), Mongoose 9, zod 4, Jest 30 + supertest, Node 26 `fetch`; React 19, TanStack Query/Router, Vitest + Testing Library + MSW; Helm 3.

**Spec:** `docs/superpowers/specs/2026-09-18-quillet-oauth-sign-in-design.md` — read it first; every section number below refers to it.

## Design decisions settled here

1. **Providers are constructed from config by a factory and injected under tokens** (`GITHUB_PROVIDER`, `GOOGLE_PROVIDER`), each `OAuthProvider | null` — `null` while the switch is `off`. The e2e suite replaces both tokens with stubs through a new `overrides` option on `withTestApp`; the real implementations are unit-tested with an injected `fetch`.
2. **The provider implementations take `fetchImpl` in their constructor** (defaulting to global `fetch`) rather than mocking `globalThis.fetch`, so a unit test hands in a function and asserts on the calls it received.
3. **`OAuthProvider.identity()` returns a string id for both providers**; the *stored* link is provider-shaped (`github: { id: number, login }`, `google: { id: string }`) and built by one `toLink()` helper in the service. GitHub's numeric id is stored as a number because that is what its API and the spec say; the interface uses strings so the service never has to know.
4. **Redirect routes handle the response themselves** (`@Res()` without `passthrough`), because a 302 with a cookie is not a JSON view. They are still documented with `@ApiRoute` (status `302`, a `Location` response header, no `response` schema) so `openapi.spec.ts`'s route census stays complete.
5. **The dashboard's provider buttons are anchors**, not mutations: `<Button asChild variant="outline"><a href="/api/v1/auth/github?redirect=…">`. A fetch would follow the 302 to GitHub and die on CORS; a navigation is what OAuth needs.
6. **`auth/options` is fetched with `staleTime: Infinity`** — it changes only with a restart — and its failure is swallowed on `/login` (the password form still renders) and on `/register` (the form still renders; the API's 403 covers the closed case).
7. **One config shape for both providers.** The spec's §3 spells the lists `allowedOrgs` and `allowedDomains`; the typed config here uses `OAuthProviderConfig = { clientId, clientSecret, allowed }` for both, so the two provider constructors take one type and the factory in `auth.module.ts` is two identical lines. The environment variable names are the spec's, unchanged.
8. **Lanes and stages.** Stage 1 is one lane (Tasks 1–2: config, registration switch, `options`, user schema) because everything else consumes its types and its regenerated `schema.d.ts`. Stage 2 runs three lanes in parallel from the merged Stage 1: `lane/flow` (Tasks 3–5, API providers, flow, README), `lane/dashboard` (Tasks 6–7), `lane/chart` (Task 8). They touch disjoint files except `README.md`, where every lane *appends* and none restructures.

## Global Constraints

- **Integration branch:** `feat/oauth-sign-in`, created from `main-4`'s head (which carries the spec). Lanes branch from it: `lane/foundation`, then `lane/flow`, `lane/dashboard`, `lane/chart`. Never push; the user merges with `--no-ff` and opens the PR.
- **No new dependency.** Node 26's `fetch`, `AbortSignal.timeout`, `URL` and `URLSearchParams` are all that the providers need.
- **Environment:** `source ~/.nvm/nvm.sh && nvm use 26` in every shell. `npm install` once per worktree. Mongo (27017), Redis (6381) and MinIO (9002) are already running from the main checkout; **never** run `docker compose up/down` from a worktree.
- **API tests:** `npm test -w apps/api` is safe from a worktree. Single file: `npm test -w apps/api -- test/auth-oauth.e2e-spec.ts`. Under three concurrent lanes the API suite can flake on its 10 s timeouts; a green run at `--maxWorkers=3`, or once the other lanes are idle, is the real answer.
- **Dashboard tests:** `npm test -w apps/dashboard`; single file: `npm test -w apps/dashboard -- test/routes/login.test.tsx`.
- **Playwright must NOT be run from a worktree.** Do not edit `apps/dashboard/e2e/`.
- **Before each commit:** the changed package's tests; `npm run lint` and `npm run build` at the end of each task.
- **Contract:** `npm run openapi && npm run api:types` after any route or view change; commit `openapi.json` and `apps/dashboard/src/api/schema.d.ts`; `npm test -w apps/api -- test/openapi.spec.ts` must pass, and a second `npm run openapi` must leave no diff.
- **Prettier** `{ semi: false, singleQuote: true, printWidth: 100, trailingComma: 'all' }`. Short docblocks that say *why*, in the voice of the files around them.
- **Commits:** conventional prefix, imperative subject, a body that says why, ending with `Co-Authored-By: <model> <noreply@anthropic.com>` (the model actually writing the commit).
- **Never weaken an existing assertion.** `registerAndLogin` and every suite that uses it keep working because the defaults are `open` and `off`.
- **Never log a provider token or an email address.** A refusal logs the provider, the code and the display handle (GitHub login; Google email's *domain*).
- **Vocabulary on screen:** "Sign in", "Continue with GitHub", "Continue with Google", "organisation", "domain". Not "OAuth", "SSO", "provider" (the word is fine in code and docs, not on a button).

---

## File Structure

```
apps/api/src/config/config.schema.ts         + nine AUTH_* variables, `AuthConfig`, superRefine per switch
apps/api/src/auth/schemas/user.schema.ts     passwordHash optional; github/google subdocuments; two sparse unique indexes
apps/api/src/auth/views.schema.ts            + authOptionsViewSchema
apps/api/src/auth/auth.service.ts            login: no hash → decoy → null; `registration` getter; `options()`
apps/api/src/auth/auth.controller.ts         register 403 under closed; GET options; GET github|google(+/callback)
apps/api/src/auth/auth.module.ts             provider factories, OAuthSignInService
apps/api/src/auth/oauth/provider.ts          OAuthProvider, Identity, ProviderError, tokens
apps/api/src/auth/oauth/github.provider.ts   GitHubProvider
apps/api/src/auth/oauth/google.provider.ts   GoogleProvider
apps/api/src/auth/oauth/oauth.cookie.ts      OAUTH_COOKIE, options, parse
apps/api/src/auth/oauth/safe-redirect.ts     the dashboard's rule, ported
apps/api/src/auth/oauth/oauth-sign-in.service.ts   begin(), complete(), matching
apps/api/src/openapi/components.ts           + AuthOptionsView
apps/api/test/setup.ts                       + HARNESS_ENV entries; `overrides` option
apps/api/test/config.spec.ts                 + AUTH_* cases
apps/api/test/auth.e2e-spec.ts               + options; closed registration (own describe)
apps/api/test/migrate.spec.ts                + users indexes
apps/api/test/views.e2e-spec.ts              + AuthOptionsView
apps/api/test/oauth-github-provider.spec.ts  unit
apps/api/test/oauth-google-provider.spec.ts  unit
apps/api/test/auth-oauth.e2e-spec.ts         the flow, per provider, with stubs
.env.example, turbo.json                     the nine variables
openapi.json, apps/dashboard/src/api/schema.d.ts   regenerated

apps/dashboard/src/api/keys.ts               + authOptions
apps/dashboard/src/api/hooks/auth.ts         + authOptionsQuery
apps/dashboard/src/lib/copy.ts               + continueWith, providerName, oauthError
apps/dashboard/src/routes/login.tsx          buttons, hidden sign-up link, error banner
apps/dashboard/src/routes/register.tsx       beforeLoad redirect under closed
apps/dashboard/test/msw/state.ts, handlers.ts   authOptions state + GET handler
apps/dashboard/test/routes/login.test.tsx    + provider links, hidden link, banners, options failure
apps/dashboard/test/routes/register.test.tsx + redirect under closed

charts/quillet/values.yaml, templates/_helpers.tpl, README.md; scripts/chart-check.sh
README.md, docs/feature-status.md
```

---

## Stage 1 — `lane/foundation`

### Task 1: The nine variables

**Files:**
- Modify: `apps/api/src/config/config.schema.ts` (the `shape`, the `superRefine`, `AppConfig`, `parseConfig`)
- Modify: `.env.example` (after `AUTH_RATE_LIMIT_WINDOW_MS`, and the `BASE_URL` comment)
- Modify: `turbo.json` (`globalPassThroughEnv`, after `AUTH_RATE_LIMIT_WINDOW_MS`)
- Modify: `apps/api/test/setup.ts` (`HARNESS_ENV`)
- Test: `apps/api/test/config.spec.ts`

**Interfaces:**
- Produces: `AppConfig.auth: AuthConfig` where
  ```ts
  export type OAuthProviderConfig = { clientId: string; clientSecret: string; allowed: string[] }
  export type AuthConfig = {
    registration: 'open' | 'closed'
    /** `null` under `AUTH_GITHUB=off`. `allowed` is the org logins, lower-cased, de-duplicated. */
    github: OAuthProviderConfig | null
    /** `null` under `AUTH_GOOGLE=off`. `allowed` is the Workspace domains, lower-cased, de-duplicated. */
    google: OAuthProviderConfig | null
  }
  ```
  One shape for both so the provider constructors in Task 3 take the same type.

- [ ] **Step 1: Write the failing tests** — append to `apps/api/test/config.spec.ts` inside `describe('parseConfig')`:

```ts
  it('leaves registration open and both providers off unless told otherwise', () => {
    const { auth } = parseConfig(valid)
    expect(auth).toEqual({ registration: 'open', github: null, google: null })
  })

  it('closes registration on the word, and refuses any other word', () => {
    expect(parseConfig({ ...valid, AUTH_REGISTRATION: 'closed' }).auth.registration).toBe('closed')
    expect(() => parseConfig({ ...valid, AUTH_REGISTRATION: 'no' })).toThrow(/AUTH_REGISTRATION/)
  })

  it('turns GitHub on with its three variables, lower-casing and de-duplicating the orgs', () => {
    const { auth } = parseConfig({
      ...valid,
      AUTH_GITHUB: 'on',
      AUTH_GITHUB_CLIENT_ID: 'id',
      AUTH_GITHUB_CLIENT_SECRET: 'secret',
      AUTH_GITHUB_ALLOWED_ORGS: ' Acme, acme ,Globex',
    })
    expect(auth.github).toEqual({ clientId: 'id', clientSecret: 'secret', allowed: ['acme', 'globex'] })
    expect(auth.google).toBeNull()
  })

  it('names every GitHub variable that is missing while the switch is on', () => {
    expect(() => parseConfig({ ...valid, AUTH_GITHUB: 'on' })).toThrow(
      /AUTH_GITHUB_CLIENT_ID[\s\S]*AUTH_GITHUB_CLIENT_SECRET[\s\S]*AUTH_GITHUB_ALLOWED_ORGS/,
    )
  })

  it('ignores GitHub variables while the switch is off', () => {
    expect(
      parseConfig({ ...valid, AUTH_GITHUB: 'off', AUTH_GITHUB_CLIENT_ID: 'id' }).auth.github,
    ).toBeNull()
  })

  it('turns Google on the same way, against domains', () => {
    const { auth } = parseConfig({
      ...valid,
      AUTH_GOOGLE: 'on',
      AUTH_GOOGLE_CLIENT_ID: 'gid',
      AUTH_GOOGLE_CLIENT_SECRET: 'gsecret',
      AUTH_GOOGLE_ALLOWED_DOMAINS: 'Example.com,example.com',
    })
    expect(auth.google).toEqual({ clientId: 'gid', clientSecret: 'gsecret', allowed: ['example.com'] })
    expect(() => parseConfig({ ...valid, AUTH_GOOGLE: 'on' })).toThrow(
      /AUTH_GOOGLE_CLIENT_ID[\s\S]*AUTH_GOOGLE_CLIENT_SECRET[\s\S]*AUTH_GOOGLE_ALLOWED_DOMAINS/,
    )
  })

  it('refuses an empty allow-list while the switch is on', () => {
    expect(() =>
      parseConfig({
        ...valid,
        AUTH_GITHUB: 'on',
        AUTH_GITHUB_CLIENT_ID: 'id',
        AUTH_GITHUB_CLIENT_SECRET: 'secret',
        AUTH_GITHUB_ALLOWED_ORGS: ' , ',
      }),
    ).toThrow(/AUTH_GITHUB_ALLOWED_ORGS/)
  })
```

- [ ] **Step 2: Run them to see them fail**

Run: `npm test -w apps/api -- test/config.spec.ts`
Expected: FAIL — `auth` is `undefined`.

- [ ] **Step 3: Add the variables to the schema.** In `config.schema.ts`, above `const shape`, add a helper; inside `shape`, after `AUTH_RATE_LIMIT_WINDOW_MS`, add the nine entries:

```ts
/**
 * A comma-separated allow-list — GitHub organisation logins, Google Workspace
 * domains — lower-cased and de-duplicated once here, so every membership check
 * is a plain `includes` against what the provider reports.
 */
const allowList = z.string().default('').transform((text) =>
  [...new Set(text.split(',').map((t) => t.trim().toLowerCase()))].filter(Boolean),
)
```

```ts
  // Whether the password sign-up form is open. `closed` turns the route off for
  // everyone; accounts made through a provider below are unaffected, because
  // organisation membership is the allow-list there.
  AUTH_REGISTRATION: z.enum(['open', 'closed']).default('open'),
  // Each provider has a switch and three variables read only under `on`, the
  // way `ASSET_S3_*` is read only under `s3`: `.env.example` ships them filled
  // with placeholders beside `off`, and a copied file boots without a button
  // that could only fail.
  AUTH_GITHUB: z.enum(['on', 'off']).default('off'),
  AUTH_GITHUB_CLIENT_ID: z.string().default(''),
  AUTH_GITHUB_CLIENT_SECRET: z.string().default(''),
  AUTH_GITHUB_ALLOWED_ORGS: allowList,
  AUTH_GOOGLE: z.enum(['on', 'off']).default('off'),
  AUTH_GOOGLE_CLIENT_ID: z.string().default(''),
  AUTH_GOOGLE_CLIENT_SECRET: z.string().default(''),
  AUTH_GOOGLE_ALLOWED_DOMAINS: allowList,
```

Extend the existing `superRefine` (keep the S3 half as it is):

```ts
/** What a provider cannot be turned on without. */
const PROVIDER_REQUIRED = {
  AUTH_GITHUB: ['AUTH_GITHUB_CLIENT_ID', 'AUTH_GITHUB_CLIENT_SECRET', 'AUTH_GITHUB_ALLOWED_ORGS'],
  AUTH_GOOGLE: ['AUTH_GOOGLE_CLIENT_ID', 'AUTH_GOOGLE_CLIENT_SECRET', 'AUTH_GOOGLE_ALLOWED_DOMAINS'],
} as const

const schema = shape.superRefine((v, ctx) => {
  for (const [toggle, names] of Object.entries(PROVIDER_REQUIRED)) {
    if (v[toggle as keyof typeof PROVIDER_REQUIRED] !== 'on') continue
    for (const name of names) {
      const value = v[name]
      if (value === '' || (Array.isArray(value) && value.length === 0))
        ctx.addIssue({ code: 'custom', path: [name], message: `required when ${toggle}=on` })
    }
  }
  if (v.ASSET_BACKEND !== 's3') return
  // … the existing S3 loop, unchanged
})
```

Add the types next to `AssetConfig` and the field `auth: AuthConfig` to `AppConfig`; in `parseConfig` add:

```ts
    auth: {
      registration: v.AUTH_REGISTRATION,
      github:
        v.AUTH_GITHUB === 'on'
          ? {
              clientId: v.AUTH_GITHUB_CLIENT_ID,
              clientSecret: v.AUTH_GITHUB_CLIENT_SECRET,
              allowed: v.AUTH_GITHUB_ALLOWED_ORGS,
            }
          : null,
      google:
        v.AUTH_GOOGLE === 'on'
          ? {
              clientId: v.AUTH_GOOGLE_CLIENT_ID,
              clientSecret: v.AUTH_GOOGLE_CLIENT_SECRET,
              allowed: v.AUTH_GOOGLE_ALLOWED_DOMAINS,
            }
          : null,
    },
```

- [ ] **Step 4: Run the config tests**

Run: `npm test -w apps/api -- test/config.spec.ts`
Expected: PASS.

- [ ] **Step 5: `.env.example`, `turbo.json`, the harness.** In `.env.example`, after the `AUTH_RATE_LIMIT_WINDOW_MS` block, add (every variable needs a comment above it and a non-empty value, or `env-example.spec.ts` fails):

```
# Whether the password sign-up form is open: `open` or `closed`. Closed turns
# `POST /api/v1/auth/register` off for everyone and hides the form. Accounts
# that already exist keep working, and a provider below still creates one for
# a member of an allowed organisation — membership is the allow-list there.
AUTH_REGISTRATION=open

# Sign in with GitHub: `on` or `off`. Under `on` the three variables below are
# required; under `off` they are ignored, so the placeholders here are safe.
# Register an OAuth App on GitHub with the callback URL
# `<BASE_URL>/api/v1/auth/github/callback`. If the organisation restricts
# third-party application access, an owner has to approve the app once.
AUTH_GITHUB=off

# The OAuth App's client id. Read only under AUTH_GITHUB=on.
AUTH_GITHUB_CLIENT_ID=replace-with-your-github-oauth-app-client-id

# The OAuth App's client secret. A real one belongs in the deployment's secret
# store. Read only under AUTH_GITHUB=on.
AUTH_GITHUB_CLIENT_SECRET=replace-with-your-github-oauth-app-client-secret

# Comma-separated GitHub organisation logins whose members may sign in. Checked
# on every sign-in with the person's own token, never with an org credential.
# Read only under AUTH_GITHUB=on.
AUTH_GITHUB_ALLOWED_ORGS=your-org

# Sign in with Google: `on` or `off`, with the same rules as AUTH_GITHUB. Create
# an OAuth client in Google Cloud Console with the redirect URI
# `<BASE_URL>/api/v1/auth/google/callback`; Google accepts http only for
# localhost.
AUTH_GOOGLE=off

# The OAuth client id. Read only under AUTH_GOOGLE=on.
AUTH_GOOGLE_CLIENT_ID=replace-with-your-google-oauth-client-id

# The OAuth client secret, with the same caveat as the GitHub one. Read only
# under AUTH_GOOGLE=on.
AUTH_GOOGLE_CLIENT_SECRET=replace-with-your-google-oauth-client-secret

# Comma-separated Google Workspace domains whose accounts may sign in, matched
# against the account's hosted-domain claim — a personal Google account has
# none and is refused. Read only under AUTH_GOOGLE=on.
AUTH_GOOGLE_ALLOWED_DOMAINS=example.com
```

Extend the `BASE_URL` comment with: `# With the dashboard served by Vite (npm run dev), set this to http://localhost:5173 when using GitHub or Google sign-in: the provider sends the browser back to BASE_URL, and Vite proxies /api to the API.`

In `turbo.json`, after `"AUTH_RATE_LIMIT_WINDOW_MS",` add the nine names in the same order as the schema. In `apps/api/test/setup.ts`, add the same nine names to `HARNESS_ENV` after `'AUTH_RATE_LIMIT_WINDOW_MS'`, so a suite's `env` override cannot leak into the next suite.

- [ ] **Step 6: Run the guards on the template and the harness**

Run: `npm test -w apps/api -- test/env-example.spec.ts test/config.spec.ts`
Expected: PASS (every variable commented and valued; `turbo.json` passes every one through).

- [ ] **Step 7: Lint, build, commit**

```bash
npm run lint && npm run build
git add apps/api/src/config/config.schema.ts apps/api/test/config.spec.ts apps/api/test/setup.ts .env.example turbo.json
git commit -m "feat(config): registration switch and the GitHub and Google provider variables

Nine variables under one typed config.auth, each provider behind an on/off
switch so the committed template boots with placeholders beside off, and
one issue per missing variable when a switch is on."
```

### Task 2: Closed registration, `auth/options`, and room on `users` for a provider

**Files:**
- Modify: `apps/api/src/auth/schemas/user.schema.ts`
- Modify: `apps/api/src/auth/views.schema.ts`
- Modify: `apps/api/src/auth/auth.service.ts`
- Modify: `apps/api/src/auth/auth.controller.ts`
- Modify: `apps/api/src/openapi/components.ts` (`RESPONSE_VIEWS`)
- Test: `apps/api/test/auth.e2e-spec.ts`, `apps/api/test/views.e2e-spec.ts`, `apps/api/test/migrate.spec.ts`
- Regenerate: `openapi.json`, `apps/dashboard/src/api/schema.d.ts`

**Interfaces:**
- Consumes: `AppConfig.auth` (Task 1).
- Produces:
  ```ts
  // user.schema.ts
  export class GitHubIdentity { id!: number; login!: string }
  export class GoogleIdentity { id!: string }
  export class User { email; passwordHash?: string; name; github?: GitHubIdentity; google?: GoogleIdentity }
  // views.schema.ts
  export const authOptionsViewSchema  // { registration: 'open'|'closed', github: boolean, google: boolean }
  export type AuthOptionsView = z.infer<typeof authOptionsViewSchema>
  // auth.service.ts
  AuthService.options(): AuthOptionsView
  AuthService.registrationClosed: boolean   // getter
  ```
  Route: `GET /api/v1/auth/options` → `AuthOptionsView`, operation id `auth.options`, public, not rate limited.

- [ ] **Step 1: Failing e2e tests.** In `apps/api/test/auth.e2e-spec.ts`, inside the existing `describe('auth')`, add:

```ts
  it('says registration is open and no provider is on, by default', async () => {
    const res = await http().get('/api/v1/auth/options').expect(200)
    expect(res.body).toEqual({ registration: 'open', github: false, google: false })
  })
```

and a new top-level describe at the end of the file:

```ts
describe('auth with registration closed', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())

  beforeAll(async () => {
    ctx = await withTestApp({ env: { AUTH_REGISTRATION: 'closed' } })
  })
  afterAll(async () => {
    await ctx?.close()
  })

  it('answers 403 before it looks at the body', async () => {
    const res = await http().post('/api/v1/auth/register').send({ nonsense: true }).expect(403)
    expect(res.body).toEqual({ error: 'forbidden', message: 'Registration is closed.' })
  })

  it('reports it on options', async () => {
    const res = await http().get('/api/v1/auth/options').expect(200)
    expect(res.body.registration).toBe('closed')
  })

  it('still signs an existing account in', async () => {
    // `registerAndLogin` cannot be used here: it registers. Write the row.
    const users = ctx.app.get<Model<UserDocument>>(getModelToken(User.name))
    await users.create({
      email: 'kept@example.test',
      name: 'Kept',
      passwordHash: await argon2.hash('correct horse battery', { type: argon2.argon2id }),
    })
    await http()
      .post('/api/v1/auth/login')
      .send({ email: 'kept@example.test', password: 'correct horse battery' })
      .expect(200)
  })
})
```

Add the imports the block needs: `import * as argon2 from 'argon2'`, `import { getModelToken } from '@nestjs/mongoose'`, `import type { Model } from 'mongoose'`, `import { User, type UserDocument } from '../src/auth/schemas/user.schema'`.

In `apps/api/test/views.e2e-spec.ts`, add to the auth `it(...)` that checks `UserView` (find it with `grep -n userViewSchema`):

```ts
    expectMatches(authOptionsViewSchema, (await http.get('/api/v1/auth/options').expect(200)).body)
```

with `authOptionsViewSchema` added to the import from `../src/auth/views.schema`.

In `apps/api/test/migrate.spec.ts`, add to `EXPECTED`:

```ts
  users: [{ email: 1 }, { 'github.id': 1 }, { 'google.id': 1 }],
```

and to `UNIQUE` (with a comment each): `{ email: 1 }` ("one account per address"), `{ 'github.id': 1 }` and `{ 'google.id': 1 }` ("one account per provider identity; sparse, most rows have none"). Add after the `asset_folders` assertion: `expect(sortedKeys(await indexesOf('users'))).toEqual(sortedKeys(EXPECTED.users))`.

- [ ] **Step 2: Run them to see them fail**

Run: `npm test -w apps/api -- test/auth.e2e-spec.ts test/views.e2e-spec.ts test/migrate.spec.ts`
Expected: FAIL — 404 on `options`, 201 or 422 instead of 403, `users` indexes missing the two.

- [ ] **Step 3: The schema.** Replace the body of `user.schema.ts` with:

```ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import type { HydratedDocument } from 'mongoose'

/** The GitHub account a row is linked to. `id` never changes; `login` can be renamed. */
@Schema({ _id: false })
export class GitHubIdentity {
  @Prop({ required: true })
  id!: number

  @Prop({ required: true })
  login!: string
}
const GitHubIdentitySchema = SchemaFactory.createForClass(GitHubIdentity)

/** The Google account a row is linked to: the OpenID `sub` claim, permanent. */
@Schema({ _id: false })
export class GoogleIdentity {
  @Prop({ required: true })
  id!: string
}
const GoogleIdentitySchema = SchemaFactory.createForClass(GoogleIdentity)

// The `!` on each field is the definite-assignment marker: Mongoose assigns
// these when it hydrates a document, which the compiler cannot see, and the
// alternative is turning `strictPropertyInitialization` off for the whole repo.
@Schema({ collection: 'users', timestamps: true })
export class User {
  // `lowercase` and `trim` are applied before the unique index is consulted, so
  // "Igor@Example.com " and "igor@example.com" cannot both be registered.
  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  email!: string

  /** Absent for an account made by a provider sign-in that has never set a password. */
  @Prop()
  passwordHash?: string

  @Prop({ required: true })
  name!: string

  @Prop({ type: GitHubIdentitySchema })
  github?: GitHubIdentity

  @Prop({ type: GoogleIdentitySchema })
  google?: GoogleIdentity
}

export type UserDocument = HydratedDocument<User>
export const UserSchema = SchemaFactory.createForClass(User)

// Sparse: most rows carry neither link, and two rows must never claim one
// provider account. Matched by these ids, never by login or email once linked.
UserSchema.index({ 'github.id': 1 }, { unique: true, sparse: true })
UserSchema.index({ 'google.id': 1 }, { unique: true, sparse: true })
```

- [ ] **Step 4: The view, the service, the controller.** In `views.schema.ts` add:

```ts
/** What the sign-in page may offer, decided by the environment at boot. */
export const authOptionsViewSchema = z
  .strictObject({
    registration: z.enum(['open', 'closed']),
    github: z.boolean(),
    google: z.boolean(),
  })
  .meta({
    description:
      'Which ways in are open: whether the password sign-up form is, and which ' +
      'providers are configured. The dashboard reads it to draw the sign-in page.',
  })

export type AuthOptionsView = z.infer<typeof authOptionsViewSchema>
```

Register it in `components.ts`: `AuthOptionsView: authOptionsViewSchema,` in alphabetical position (after `AssetView`), importing from `../auth/views.schema`.

In `auth.service.ts`:

```ts
  get registrationClosed(): boolean {
    return this.config.get().auth.registration === 'closed'
  }

  options(): AuthOptionsView {
    const { registration, github, google } = this.config.get().auth
    return { registration, github: github !== null, google: google !== null }
  }
```

and in `login`, change the miss branch so a row with no hash costs the same as no row:

```ts
    const user = await this.users.findOne({ email: email.trim().toLowerCase() }).exec()
    // No row, or a row made by a provider that never set a password: both cost
    // one decoy verification, so the response time says nothing about which.
    if (!user?.passwordHash) {
      await argon2.verify(await this.decoyHash(), password).catch(() => false)
      return null
    }
    const ok = await argon2.verify(user.passwordHash, password).catch(() => false)
```

In `auth.controller.ts`, at the top of `register()` before `safeParse`:

```ts
    // Before the body is looked at: nothing about a closed door is negotiable.
    if (this.auth.registrationClosed) throw new ForbiddenException(REGISTRATION_CLOSED)
```

with `const REGISTRATION_CLOSED = 'Registration is closed.'` beside `BAD_CREDENTIALS`, `ForbiddenException` imported from `@nestjs/common`, `'forbidden'` added to that route's `errors`, and its description extended with `Answers 403 while \`AUTH_REGISTRATION=closed\`.`. Add the route:

```ts
  @Get('options')
  @ApiRoute({
    id: 'auth.options',
    summary: 'The ways in',
    description:
      'Whether the password sign-up form is open and which providers are configured. ' +
      'Public and cheap: it is what the sign-in page draws itself from.',
    auth: [],
    status: 200,
    response: view('AuthOptionsView'),
    responseDescription: 'What the sign-in page may offer.',
  })
  options() {
    return this.auth.options()
  }
```

- [ ] **Step 5: Run the three suites**

Run: `npm test -w apps/api -- test/auth.e2e-spec.ts test/views.e2e-spec.ts test/migrate.spec.ts`
Expected: PASS.

- [ ] **Step 6: Regenerate the contract and run the whole API suite**

```bash
npm run openapi && npm run api:types
git diff --stat openapi.json apps/dashboard/src/api/schema.d.ts   # both changed
npm test -w apps/api
```
Expected: `openapi.spec.ts` passes; the suite is green.

- [ ] **Step 7: Lint, build, commit**

```bash
npm run lint && npm run build
git add apps/api/src/auth apps/api/src/openapi/components.ts apps/api/test openapi.json apps/dashboard/src/api/schema.d.ts
git commit -m "feat(auth): closed registration, the options route, and a user row a provider can own

register answers 403 under AUTH_REGISTRATION=closed before reading the
body; GET auth/options tells the dashboard what to draw; passwordHash is
optional and users gains sparse unique github.id and google.id, so a
provider-only account has a place to live and costs a decoy verify on a
password attempt."
```

**Merge `lane/foundation` into `feat/oauth-sign-in` before Stage 2 starts.**

---

## Stage 2 — `lane/flow` (API)

### Task 3: The two providers

**Files:**
- Create: `apps/api/src/auth/oauth/provider.ts`
- Create: `apps/api/src/auth/oauth/github.provider.ts`
- Create: `apps/api/src/auth/oauth/google.provider.ts`
- Test: `apps/api/test/oauth-github-provider.spec.ts`, `apps/api/test/oauth-google-provider.spec.ts`

**Interfaces:**
- Consumes: `OAuthProviderConfig` from `config.schema.ts` (Task 1).
- Produces:
  ```ts
  // provider.ts
  export type ProviderName = 'github' | 'google'
  export type Identity = {
    /** The provider's permanent id for this account, as a string. */
    id: string
    /** A handle safe to log: the GitHub login; the Google address's domain. */
    display: string
    name: string | null
    /** Only an address the provider vouches for as verified; otherwise null. */
    email: string | null
    /** Whether the allow-list admits this account. */
    member: boolean
  }
  export class ProviderError extends Error { constructor(message: string, readonly status?: number) }
  export interface OAuthProvider {
    readonly name: ProviderName
    authorizeUrl(state: string, redirectUri: string): string
    exchangeCode(code: string, redirectUri: string): Promise<string>
    identity(token: string): Promise<Identity>
  }
  export const GITHUB_PROVIDER = Symbol('GITHUB_PROVIDER')
  export const GOOGLE_PROVIDER = Symbol('GOOGLE_PROVIDER')
  export const PROVIDER_TIMEOUT_MS = 10_000
  export const USER_AGENT = 'Quillet'
  // github.provider.ts / google.provider.ts
  new GitHubProvider(config: OAuthProviderConfig, fetchImpl: typeof fetch = fetch)
  new GoogleProvider(config: OAuthProviderConfig, fetchImpl: typeof fetch = fetch)
  ```

- [ ] **Step 1: Failing GitHub unit tests** — `apps/api/test/oauth-github-provider.spec.ts`:

```ts
import { GitHubProvider } from '../src/auth/oauth/github.provider'
import { ProviderError } from '../src/auth/oauth/provider'

type Call = { url: string; init: RequestInit | undefined }

/** A `fetch` that answers from a table and remembers what it was asked. */
function fakeFetch(routes: Record<string, () => Response>) {
  const calls: Call[] = []
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    calls.push({ url, init })
    const route = routes[url]
    if (!route) throw new Error(`unexpected fetch ${url}`)
    return route()
  }) as typeof fetch
  return { impl, calls }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const config = { clientId: 'cid', clientSecret: 'csecret', allowed: ['acme', 'globex'] }

describe('GitHubProvider', () => {
  it('builds the authorize URL with the three scopes and the state', () => {
    const url = new URL(new GitHubProvider(config, fakeFetch({}).impl).authorizeUrl('st8', 'http://cb'))
    expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'cid',
      redirect_uri: 'http://cb',
      scope: 'read:user user:email read:org',
      state: 'st8',
    })
  })

  it('exchanges the code as JSON and returns the token', async () => {
    const { impl, calls } = fakeFetch({
      'https://github.com/login/oauth/access_token': () => json({ access_token: 'tok' }),
    })
    expect(await new GitHubProvider(config, impl).exchangeCode('c0de', 'http://cb')).toBe('tok')
    expect(calls[0].init?.method).toBe('POST')
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      client_id: 'cid',
      client_secret: 'csecret',
      code: 'c0de',
      redirect_uri: 'http://cb',
    })
    expect(new Headers(calls[0].init?.headers).get('accept')).toBe('application/json')
  })

  it('treats an error body, a missing token and a non-2xx as a ProviderError', async () => {
    for (const answer of [json({ error: 'bad_verification_code' }), json({}), json({}, 500)]) {
      const { impl } = fakeFetch({ 'https://github.com/login/oauth/access_token': () => answer })
      await expect(new GitHubProvider(config, impl).exchangeCode('x', 'http://cb')).rejects.toBeInstanceOf(
        ProviderError,
      )
    }
  })

  it('reads the user, the primary verified email, and stops at the first org that admits them', async () => {
    const { impl, calls } = fakeFetch({
      'https://api.github.com/user': () => json({ id: 42, login: 'octocat', name: 'Octo Cat' }),
      'https://api.github.com/user/emails': () =>
        json([
          { email: 'old@example.test', primary: false, verified: true },
          { email: 'octo@example.test', primary: true, verified: true },
        ]),
      'https://api.github.com/user/memberships/orgs/acme': () => json({ message: 'Not Found' }, 404),
      'https://api.github.com/user/memberships/orgs/globex': () => json({ state: 'active' }),
    })
    const identity = await new GitHubProvider(config, impl).identity('tok')
    expect(identity).toEqual({
      id: '42',
      display: 'octocat',
      name: 'Octo Cat',
      email: 'octo@example.test',
      member: true,
    })
    for (const call of calls) {
      const headers = new Headers(call.init?.headers)
      expect(headers.get('authorization')).toBe('Bearer tok')
      expect(headers.get('x-github-api-version')).toBe('2022-11-28')
      expect(headers.get('user-agent')).toBe('Quillet')
    }
  })

  it('reports no email when the primary one is unverified, and no membership when every org says no', async () => {
    const { impl } = fakeFetch({
      'https://api.github.com/user': () => json({ id: 7, login: 'nobody', name: null }),
      'https://api.github.com/user/emails': () =>
        json([{ email: 'x@example.test', primary: true, verified: false }]),
      'https://api.github.com/user/memberships/orgs/acme': () => json({}, 403),
      'https://api.github.com/user/memberships/orgs/globex': () => json({ state: 'pending' }),
    })
    const identity = await new GitHubProvider(config, impl).identity('tok')
    expect(identity.email).toBeNull()
    expect(identity.member).toBe(false)
    expect(identity.name).toBeNull()
  })

  it('turns any other membership status into a ProviderError rather than a refusal', async () => {
    const { impl } = fakeFetch({
      'https://api.github.com/user': () => json({ id: 7, login: 'nobody', name: null }),
      'https://api.github.com/user/emails': () => json([]),
      'https://api.github.com/user/memberships/orgs/acme': () => json({}, 502),
    })
    await expect(new GitHubProvider(config, impl).identity('tok')).rejects.toBeInstanceOf(ProviderError)
  })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npm test -w apps/api -- test/oauth-github-provider.spec.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: `provider.ts` and `GitHubProvider`.**

`apps/api/src/auth/oauth/provider.ts`:

```ts
/**
 * One shape for every way in that is not a password.
 *
 * A provider knows three things: where to send the browser, how to turn the
 * code that comes back into a token, and who that token belongs to — with the
 * allow-list already applied, because how membership is proved is the one part
 * that differs most between providers (GitHub asks the API per organisation;
 * Google reads a claim). Everything else — the state cookie, the matching rule,
 * the session — is `OAuthSignInService`'s and is written once.
 */
export type ProviderName = 'github' | 'google'

export type Identity = {
  /** The provider's permanent id for this account, as a string. */
  id: string
  /** A handle safe to log: the GitHub login; the Google address's domain. */
  display: string
  name: string | null
  /** Only an address the provider vouches for as verified; otherwise `null`. */
  email: string | null
  /** Whether the allow-list admits this account. */
  member: boolean
}

/** The provider did not answer, or answered something the flow cannot use. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = 'ProviderError'
  }
}

export interface OAuthProvider {
  readonly name: ProviderName
  authorizeUrl(state: string, redirectUri: string): string
  exchangeCode(code: string, redirectUri: string): Promise<string>
  identity(token: string): Promise<Identity>
}

/** Injection tokens; each resolves to `null` while its switch is `off`. */
export const GITHUB_PROVIDER = Symbol('GITHUB_PROVIDER')
export const GOOGLE_PROVIDER = Symbol('GOOGLE_PROVIDER')

/** A provider that does not answer in this long is treated as down. */
export const PROVIDER_TIMEOUT_MS = 10_000

/** GitHub refuses requests with no user agent; Google does not mind one. */
export const USER_AGENT = 'Quillet'
```

`apps/api/src/auth/oauth/github.provider.ts`:

```ts
import type { OAuthProviderConfig } from '../../config/config.schema'
import {
  PROVIDER_TIMEOUT_MS,
  ProviderError,
  USER_AGENT,
  type Identity,
  type OAuthProvider,
} from './provider'

const AUTHORIZE = 'https://github.com/login/oauth/authorize'
const TOKEN = 'https://github.com/login/oauth/access_token'
const API = 'https://api.github.com'
/** `read:org` is what lets a member's own token reveal a private membership. */
const SCOPE = 'read:user user:email read:org'

type GitHubUser = { id: number; login: string; name: string | null }
type GitHubEmail = { email: string; primary: boolean; verified: boolean }

export class GitHubProvider implements OAuthProvider {
  readonly name = 'github' as const

  constructor(
    private readonly config: OAuthProviderConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  authorizeUrl(state: string, redirectUri: string): string {
    const url = new URL(AUTHORIZE)
    url.searchParams.set('client_id', this.config.clientId)
    url.searchParams.set('redirect_uri', redirectUri)
    url.searchParams.set('scope', SCOPE)
    url.searchParams.set('state', state)
    return url.toString()
  }

  async exchangeCode(code: string, redirectUri: string): Promise<string> {
    const res = await this.fetchImpl(TOKEN, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'user-agent': USER_AGENT,
      },
      body: JSON.stringify({
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        code,
        redirect_uri: redirectUri,
      }),
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    })
    if (!res.ok) throw new ProviderError(`github token exchange answered ${res.status}`, res.status)
    const body = (await res.json()) as { access_token?: string; error?: string }
    if (body.error || !body.access_token) {
      throw new ProviderError(`github token exchange refused: ${body.error ?? 'no token'}`)
    }
    return body.access_token
  }

  async identity(token: string): Promise<Identity> {
    const user = await this.api<GitHubUser>(token, '/user')
    const emails = await this.api<GitHubEmail[]>(token, '/user/emails')
    // Only an address GitHub has verified: an unverified one is the one way a
    // stranger could claim somebody else's account by email.
    const primary = emails.find((entry) => entry.primary && entry.verified)
    return {
      id: String(user.id),
      display: user.login,
      name: user.name,
      email: primary?.email ?? null,
      member: await this.isMember(token),
    }
  }

  /**
   * One request per allowed organisation, in configured order, stopping at the
   * first that admits the person. No pagination, and a private membership
   * counts, because the token is the member's own and carries `read:org`.
   */
  private async isMember(token: string): Promise<boolean> {
    for (const org of this.config.allowed) {
      const res = await this.get(token, `/user/memberships/orgs/${encodeURIComponent(org)}`)
      if (res.status === 404 || res.status === 403) continue
      if (!res.ok) throw new ProviderError(`github membership answered ${res.status}`, res.status)
      const body = (await res.json()) as { state?: string }
      if (body.state === 'active') return true
    }
    return false
  }

  private async api<T>(token: string, path: string): Promise<T> {
    const res = await this.get(token, path)
    if (!res.ok) throw new ProviderError(`github ${path} answered ${res.status}`, res.status)
    return (await res.json()) as T
  }

  private get(token: string, path: string): Promise<Response> {
    return this.fetchImpl(`${API}${path}`, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': USER_AGENT,
      },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    })
  }
}
```

- [ ] **Step 4: Run the GitHub tests**

Run: `npm test -w apps/api -- test/oauth-github-provider.spec.ts`
Expected: PASS.

- [ ] **Step 5: Failing Google unit tests** — `apps/api/test/oauth-google-provider.spec.ts` (reuse the same `fakeFetch` and `json` helpers, copied — the two files are independent):

```ts
import { GoogleProvider } from '../src/auth/oauth/google.provider'
import { ProviderError } from '../src/auth/oauth/provider'

// fakeFetch, json: as in oauth-github-provider.spec.ts

const config = { clientId: 'gid', clientSecret: 'gsecret', allowed: ['example.com'] }

describe('GoogleProvider', () => {
  it('builds the authorize URL with the OpenID scopes, an account chooser, and the domain hint', () => {
    const url = new URL(new GoogleProvider(config, fakeFetch({}).impl).authorizeUrl('st8', 'http://cb'))
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'gid',
      redirect_uri: 'http://cb',
      response_type: 'code',
      scope: 'openid email profile',
      state: 'st8',
      prompt: 'select_account',
      hd: 'example.com',
    })
  })

  it('sends no domain hint when more than one domain is allowed', () => {
    const two = { ...config, allowed: ['example.com', 'example.org'] }
    const url = new URL(new GoogleProvider(two, fakeFetch({}).impl).authorizeUrl('s', 'http://cb'))
    expect(url.searchParams.has('hd')).toBe(false)
  })

  it('exchanges the code as a form and returns the token', async () => {
    const { impl, calls } = fakeFetch({
      'https://oauth2.googleapis.com/token': () => json({ access_token: 'tok', id_token: 'x' }),
    })
    expect(await new GoogleProvider(config, impl).exchangeCode('c0de', 'http://cb')).toBe('tok')
    expect(new Headers(calls[0].init?.headers).get('content-type')).toBe(
      'application/x-www-form-urlencoded',
    )
    expect(Object.fromEntries(new URLSearchParams(String(calls[0].init?.body)))).toEqual({
      code: 'c0de',
      client_id: 'gid',
      client_secret: 'gsecret',
      redirect_uri: 'http://cb',
      grant_type: 'authorization_code',
    })
  })

  it('treats a non-2xx or a missing token as a ProviderError', async () => {
    for (const answer of [json({ error: 'invalid_grant' }, 400), json({})]) {
      const { impl } = fakeFetch({ 'https://oauth2.googleapis.com/token': () => answer })
      await expect(new GoogleProvider(config, impl).exchangeCode('x', 'http://cb')).rejects.toBeInstanceOf(
        ProviderError,
      )
    }
  })

  it('admits a verified Workspace account whose hosted domain is allowed', async () => {
    const { impl, calls } = fakeFetch({
      'https://openidconnect.googleapis.com/v1/userinfo': () =>
        json({ sub: '1234', email: 'ada@Example.com', email_verified: true, hd: 'Example.com', name: 'Ada' }),
    })
    expect(await new GoogleProvider(config, impl).identity('tok')).toEqual({
      id: '1234',
      display: 'example.com',
      name: 'Ada',
      email: 'ada@Example.com',
      member: true,
    })
    expect(new Headers(calls[0].init?.headers).get('authorization')).toBe('Bearer tok')
  })

  it('refuses a personal account: no hosted domain means no membership, whatever the address', async () => {
    const { impl } = fakeFetch({
      'https://openidconnect.googleapis.com/v1/userinfo': () =>
        json({ sub: '9', email: 'someone@example.com', email_verified: true, name: 'S' }),
    })
    const identity = await new GoogleProvider(config, impl).identity('tok')
    expect(identity.member).toBe(false)
    expect(identity.display).toBe('example.com')
  })

  it('drops an unverified email', async () => {
    const { impl } = fakeFetch({
      'https://openidconnect.googleapis.com/v1/userinfo': () =>
        json({ sub: '9', email: 'x@example.com', email_verified: false, hd: 'example.com' }),
    })
    const identity = await new GoogleProvider(config, impl).identity('tok')
    expect(identity.email).toBeNull()
    expect(identity.member).toBe(true)
    expect(identity.name).toBeNull()
  })

  it('turns a failed userinfo call into a ProviderError', async () => {
    const { impl } = fakeFetch({
      'https://openidconnect.googleapis.com/v1/userinfo': () => json({}, 401),
    })
    await expect(new GoogleProvider(config, impl).identity('tok')).rejects.toBeInstanceOf(ProviderError)
  })
})
```

- [ ] **Step 6: `GoogleProvider`** — `apps/api/src/auth/oauth/google.provider.ts`:

```ts
import type { OAuthProviderConfig } from '../../config/config.schema'
import {
  PROVIDER_TIMEOUT_MS,
  ProviderError,
  USER_AGENT,
  type Identity,
  type OAuthProvider,
} from './provider'

const AUTHORIZE = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN = 'https://oauth2.googleapis.com/token'
/**
 * The userinfo endpoint rather than the `id_token`: it answers the same claims
 * over TLS from Google directly, so there is no signature to verify and no key
 * set to fetch, and the provider stays the same shape as GitHub's.
 */
const USERINFO = 'https://openidconnect.googleapis.com/v1/userinfo'
const SCOPE = 'openid email profile'

type UserInfo = {
  sub: string
  email?: string
  email_verified?: boolean
  /** The Workspace domain. Set only for Workspace accounts, and only by Google. */
  hd?: string
  name?: string
}

export class GoogleProvider implements OAuthProvider {
  readonly name = 'google' as const

  constructor(
    private readonly config: OAuthProviderConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  authorizeUrl(state: string, redirectUri: string): string {
    const url = new URL(AUTHORIZE)
    url.searchParams.set('client_id', this.config.clientId)
    url.searchParams.set('redirect_uri', redirectUri)
    url.searchParams.set('response_type', 'code')
    url.searchParams.set('scope', SCOPE)
    url.searchParams.set('state', state)
    // A person with several Google accounts picks the Workspace one rather
    // than arriving as whichever was used last.
    url.searchParams.set('prompt', 'select_account')
    // A hint that narrows the account chooser; nothing below relies on it.
    if (this.config.allowed.length === 1) url.searchParams.set('hd', this.config.allowed[0])
    return url.toString()
  }

  async exchangeCode(code: string, redirectUri: string): Promise<string> {
    const res = await this.fetchImpl(TOKEN, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/x-www-form-urlencoded',
        'user-agent': USER_AGENT,
      },
      body: new URLSearchParams({
        code,
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }).toString(),
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    })
    if (!res.ok) throw new ProviderError(`google token exchange answered ${res.status}`, res.status)
    const body = (await res.json()) as { access_token?: string }
    if (!body.access_token) throw new ProviderError('google token exchange returned no token')
    return body.access_token
  }

  async identity(token: string): Promise<Identity> {
    const res = await this.fetchImpl(USERINFO, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'user-agent': USER_AGENT },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    })
    if (!res.ok) throw new ProviderError(`google userinfo answered ${res.status}`, res.status)
    const info = (await res.json()) as UserInfo
    const domain = info.email?.split('@')[1]?.toLowerCase() ?? 'google'
    return {
      id: info.sub,
      display: domain,
      name: info.name ?? null,
      email: info.email_verified === true && info.email ? info.email : null,
      // `hd`, never the address's domain: a personal account can carry any
      // address, and only a Workspace account carries a hosted domain.
      member: info.hd !== undefined && this.config.allowed.includes(info.hd.toLowerCase()),
    }
  }
}
```

- [ ] **Step 7: Run both provider suites**

Run: `npm test -w apps/api -- test/oauth-github-provider.spec.ts test/oauth-google-provider.spec.ts`
Expected: PASS.

- [ ] **Step 8: Lint, build, commit**

```bash
npm run lint && npm run build
git add apps/api/src/auth/oauth apps/api/test/oauth-github-provider.spec.ts apps/api/test/oauth-google-provider.spec.ts
git commit -m "feat(auth): GitHub and Google providers behind one OAuthProvider shape

Each is the only place its provider's HTTP is spoken: authorize URL, code
exchange, and an identity with the verified email and the allow-list
already applied — GitHub by asking per organisation with the member's own
token, Google by the hosted-domain claim."
```

### Task 4: The flow — cookie, callback pipeline, matching, routes

**Files:**
- Create: `apps/api/src/auth/oauth/oauth.cookie.ts`
- Create: `apps/api/src/auth/oauth/safe-redirect.ts`
- Create: `apps/api/src/auth/oauth/oauth-sign-in.service.ts`
- Modify: `apps/api/src/auth/auth.module.ts`, `apps/api/src/auth/auth.controller.ts`
- Modify: `apps/api/test/setup.ts` (`overrides`)
- Test: `apps/api/test/auth-oauth.e2e-spec.ts`
- Regenerate: `openapi.json`, `apps/dashboard/src/api/schema.d.ts`

**Interfaces:**
- Consumes: `OAuthProvider`, `Identity`, `ProviderError`, `GITHUB_PROVIDER`, `GOOGLE_PROVIDER` (Task 3); `SessionStore.create(userId)`, `SESSION_COOKIE`, `sessionCookieOptions`, `AuthService.secureCookies` (existing); `User` with `github`/`google` (Task 2).
- Produces:
  ```ts
  // oauth.cookie.ts
  export const OAUTH_COOKIE = 'quillet_oauth'
  export type OAuthCookie = { provider: ProviderName; state: string; redirect?: string }
  export function oauthCookieOptions(secure: boolean): CookieOptions     // httpOnly, lax, secure, path '/api/v1/auth', maxAge 600_000, signed
  export function expiredOAuthCookieOptions(secure: boolean): CookieOptions
  export function parseOAuthCookie(raw: unknown): OAuthCookie | null
  // safe-redirect.ts
  export function safeRedirect(target: string | undefined): string
  // oauth-sign-in.service.ts
  export type Refusal = 'oauth_state' | 'oauth_denied' | 'oauth_no_email' | 'oauth_not_member' | 'oauth_failed'
  export type CallbackQuery = { code?: string; state?: string; error?: string }
  export type Completion = { ok: true; token: string; redirect: string } | { ok: false; code: Refusal }
  class OAuthSignInService {
    provider(name: ProviderName): OAuthProvider | null
    begin(name: ProviderName, redirect: string | undefined): { cookie: OAuthCookie; location: string }
    complete(name: ProviderName, query: CallbackQuery, cookie: OAuthCookie | null): Promise<Completion>
  }
  // test/setup.ts
  TestAppOptions.overrides?: { provide: unknown; useValue: unknown }[]
  ```
  Routes: `GET /api/v1/auth/github`, `/github/callback`, `/google`, `/google/callback`; ids `auth.github`, `auth.githubCallback`, `auth.google`, `auth.googleCallback`.

- [ ] **Step 1: `overrides` on the harness.** In `apps/api/test/setup.ts`, add to `TestAppOptions`:

```ts
  /**
   * Providers to replace in the compiled module, by token. The one door for
   * a stub: the OAuth providers are the only thing the API talks to over the
   * network, and a suite must not.
   */
  overrides?: { provide: unknown; useValue: unknown }[]
```

and change the compile:

```ts
    let builder = Test.createTestingModule({
      imports: [AppModule, ...(options.imports ?? [])],
      controllers: options.controllers ?? [],
    })
    for (const { provide, useValue } of options.overrides ?? []) {
      builder = builder.overrideProvider(provide as never).useValue(useValue)
    }
    const moduleRef = await builder.compile()
```

- [ ] **Step 2: The failing e2e suite** — `apps/api/test/auth-oauth.e2e-spec.ts`:

```ts
import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import request from 'supertest'
import {
  GITHUB_PROVIDER,
  GOOGLE_PROVIDER,
  ProviderError,
  type Identity,
  type OAuthProvider,
  type ProviderName,
} from '../src/auth/oauth/provider'
import { User, type UserDocument } from '../src/auth/schemas/user.schema'
import { registerAndLogin } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/**
 * A provider that answers from a table. `next` is what the next `identity()`
 * returns; `exchangeCode` accepts any code but `bad`.
 */
class StubProvider implements OAuthProvider {
  next: Identity
  constructor(
    readonly name: ProviderName,
    identity: Identity,
  ) {
    this.next = identity
  }
  authorizeUrl(state: string, redirectUri: string): string {
    return `https://${this.name}.test/authorize?state=${state}&redirect_uri=${encodeURIComponent(redirectUri)}`
  }
  async exchangeCode(code: string): Promise<string> {
    if (code === 'bad') throw new ProviderError('refused')
    return `token-${code}`
  }
  async identity(): Promise<Identity> {
    return this.next
  }
}

const OCTOCAT: Identity = {
  id: '42',
  display: 'octocat',
  name: 'Octo Cat',
  email: 'octo@example.test',
  member: true,
}
const ADA: Identity = { id: 'g-1', display: 'example.test', name: 'Ada', email: 'ada@example.test', member: true }

const PROVIDER_ENV = {
  AUTH_GITHUB: 'on',
  AUTH_GITHUB_CLIENT_ID: 'cid',
  AUTH_GITHUB_CLIENT_SECRET: 'csecret',
  AUTH_GITHUB_ALLOWED_ORGS: 'acme',
  AUTH_GOOGLE: 'on',
  AUTH_GOOGLE_CLIENT_ID: 'gid',
  AUTH_GOOGLE_CLIENT_SECRET: 'gsecret',
  AUTH_GOOGLE_ALLOWED_DOMAINS: 'example.test',
}

const cookieHeader = (res: request.Response) => res.headers['set-cookie'] as unknown as string[]
const stateOf = (location: string) => new URL(location).searchParams.get('state') ?? ''

describe('sign in with a provider', () => {
  let ctx: TestApp
  let users: Model<UserDocument>
  const github = new StubProvider('github', OCTOCAT)
  const google = new StubProvider('google', ADA)
  const http = () => request(ctx.app.getHttpServer())

  beforeAll(async () => {
    ctx = await withTestApp({
      env: PROVIDER_ENV,
      overrides: [
        { provide: GITHUB_PROVIDER, useValue: github },
        { provide: GOOGLE_PROVIDER, useValue: google },
      ],
    })
    users = ctx.app.get(getModelToken(User.name))
  })
  afterAll(async () => {
    await ctx?.close()
  })
  beforeEach(async () => {
    github.next = OCTOCAT
    google.next = ADA
    await users.deleteMany({})
  })

  /** Starts the flow and returns what the callback needs. */
  async function start(name: ProviderName, redirect?: string) {
    const res = await http()
      .get(`/api/v1/auth/${name}${redirect ? `?redirect=${encodeURIComponent(redirect)}` : ''}`)
      .expect(302)
    return { cookie: cookieHeader(res), state: stateOf(res.headers.location), location: res.headers.location as string }
  }

  async function finish(name: ProviderName, started: { cookie: string[]; state: string }, code = 'good') {
    return http()
      .get(`/api/v1/auth/${name}/callback?code=${code}&state=${started.state}`)
      .set('Cookie', started.cookie)
      .expect(302)
  }

  it('reports both providers on options', async () => {
    const res = await http().get('/api/v1/auth/options').expect(200)
    expect(res.body).toEqual({ registration: 'open', github: true, google: true })
  })

  it.each(['github', 'google'] as const)(
    '%s: starts by setting a signed, short-lived cookie and redirecting with its state',
    async (name) => {
      const { cookie, state, location } = await start(name, '/p/acme')
      expect(state).toHaveLength(43) // 32 random bytes, base64url
      expect(location).toContain(encodeURIComponent('http://localhost:3000/api/v1/auth/' + name + '/callback'))
      const line = cookie.find((c) => c.startsWith('quillet_oauth='))!
      expect(line).toMatch(/HttpOnly/)
      expect(line).toMatch(/SameSite=Lax/)
      expect(line).toMatch(/Path=\/api\/v1\/auth/)
      expect(line).toMatch(/Max-Age=600/)
      expect(decodeURIComponent(line)).toMatch(/quillet_oauth=s:/) // signed
    },
  )

  it.each(['github', 'google'] as const)('%s: creates the account, signs in, and lands where asked', async (name) => {
    const started = await start(name, '/p/acme/content?tab=drafts')
    const res = await finish(name, started)
    expect(res.headers.location).toBe('/p/acme/content?tab=drafts')
    const session = cookieHeader(res).find((c) => c.startsWith('quillet_session='))!
    expect(session).toMatch(/HttpOnly/)
    expect(cookieHeader(res).find((c) => c.startsWith('quillet_oauth='))).toMatch(/Expires=Thu, 01 Jan 1970/)
    const me = await http().get('/api/v1/auth/me').set('Cookie', cookieHeader(res)).expect(200)
    const expected = name === 'github' ? OCTOCAT : ADA
    expect(me.body).toEqual({ id: expect.any(String), email: expected.email, name: expected.name })
    const row = await users.findOne({ email: expected.email }).lean()
    expect(row?.passwordHash).toBeUndefined()
    if (name === 'github') expect(row?.github).toEqual({ id: 42, login: 'octocat' })
    else expect(row?.google).toEqual({ id: 'g-1' })
  })

  it('lands on / when the redirect cannot be trusted', async () => {
    const started = await start('github', 'https://evil.example/steal')
    expect((await finish('github', started)).headers.location).toBe('/')
    const protocolRelative = await start('github', '//evil.example')
    expect((await finish('github', protocolRelative)).headers.location).toBe('/')
  })

  it('refuses a callback with no cookie, a stale state, or the other provider’s cookie', async () => {
    const started = await start('github')
    const noCookie = await http().get(`/api/v1/auth/github/callback?code=good&state=${started.state}`).expect(302)
    expect(noCookie.headers.location).toBe('/login?error=oauth_state&provider=github')
    const wrongState = await http()
      .get('/api/v1/auth/github/callback?code=good&state=nope')
      .set('Cookie', started.cookie)
      .expect(302)
    expect(wrongState.headers.location).toBe('/login?error=oauth_state&provider=github')
    const crossed = await http()
      .get(`/api/v1/auth/google/callback?code=good&state=${started.state}`)
      .set('Cookie', started.cookie)
      .expect(302)
    expect(crossed.headers.location).toBe('/login?error=oauth_state&provider=google')
    for (const res of [noCookie, wrongState, crossed]) {
      expect(cookieHeader(res)?.find((c) => c.startsWith('quillet_session='))).toBeUndefined()
    }
    expect(await users.countDocuments()).toBe(0)
  })

  it('says so when the person cancelled, and when the provider failed', async () => {
    const started = await start('github')
    const denied = await http()
      .get(`/api/v1/auth/github/callback?error=access_denied&state=${started.state}`)
      .set('Cookie', started.cookie)
      .expect(302)
    expect(denied.headers.location).toBe('/login?error=oauth_denied&provider=github')
    const again = await start('github')
    const failed = await finish('github', again, 'bad')
    expect(failed.headers.location).toBe('/login?error=oauth_failed&provider=github')
  })

  it('refuses an account with no verified email', async () => {
    github.next = { ...OCTOCAT, email: null }
    const res = await finish('github', await start('github'))
    expect(res.headers.location).toBe('/login?error=oauth_no_email&provider=github')
    expect(await users.countDocuments()).toBe(0)
  })

  it('refuses a non-member, even one who already has an account', async () => {
    await finish('github', await start('github')) // creates octocat
    github.next = { ...OCTOCAT, member: false }
    const res = await finish('github', await start('github'))
    expect(res.headers.location).toBe('/login?error=oauth_not_member&provider=github')
    expect(cookieHeader(res).find((c) => c.startsWith('quillet_session='))).toBeUndefined()
    expect(await users.countDocuments()).toBe(1)
  })

  it('links a password account by its verified email, and the password still works', async () => {
    const { user } = await registerAndLogin(ctx.app, { email: 'octo@example.test', password: 'correct horse battery' })
    const res = await finish('github', await start('github'))
    const me = await http().get('/api/v1/auth/me').set('Cookie', cookieHeader(res)).expect(200)
    expect(me.body.id).toBe(user.id)
    expect((await users.findById(user.id).lean())?.github).toEqual({ id: 42, login: 'octocat' })
    await http()
      .post('/api/v1/auth/login')
      .send({ email: 'octo@example.test', password: 'correct horse battery' })
      .expect(200)
  })

  it('links the second provider onto the same row when the verified emails match', async () => {
    google.next = { ...ADA, email: 'octo@example.test' }
    await finish('github', await start('github'))
    await finish('google', await start('google'))
    const rows = await users.find({}).lean()
    expect(rows).toHaveLength(1)
    expect(rows[0].github).toEqual({ id: 42, login: 'octocat' })
    expect(rows[0].google).toEqual({ id: 'g-1' })
  })

  it('matches by provider id on the next sign-in, even after the email changed', async () => {
    const first = await finish('github', await start('github'))
    const id = (await http().get('/api/v1/auth/me').set('Cookie', cookieHeader(first)).expect(200)).body.id
    await users.updateOne({ _id: id }, { email: 'renamed@example.test' })
    github.next = { ...OCTOCAT, email: 'other@example.test' }
    const second = await finish('github', await start('github'))
    const me = await http().get('/api/v1/auth/me').set('Cookie', cookieHeader(second)).expect(200)
    expect(me.body).toEqual({ id, email: 'renamed@example.test', name: 'Octo Cat' })
    expect(await users.countDocuments()).toBe(1)
  })

  it('refuses a password for a provider-only account with the usual 401', async () => {
    await finish('github', await start('github'))
    const res = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'octo@example.test', password: 'anything at all here' })
      .expect(401)
    expect(res.body.message).toBe('That email and password do not match.')
  })

})

describe('provider routes share the auth rate-limit budget', () => {
  let ctx: TestApp
  const http = () => request(ctx.app.getHttpServer())

  beforeAll(async () => {
    ctx = await withTestApp({
      env: { ...PROVIDER_ENV, AUTH_GOOGLE: 'off', AUTH_RATE_LIMIT: '2' },
      overrides: [{ provide: GITHUB_PROVIDER, useValue: new StubProvider('github', OCTOCAT) }],
    })
  })
  afterAll(async () => {
    await ctx?.close()
  })

  it('turns the start route away once the per-address budget is spent', async () => {
    await http().get('/api/v1/auth/github').expect(302)
    await http().get('/api/v1/auth/github').expect(302)
    await http().get('/api/v1/auth/github').expect(429)
  })

  it('counts the callback on its own budget, per handler', async () => {
    // A garbage callback costs no upstream call, but it must still be counted.
    await http().get('/api/v1/auth/github/callback?code=x&state=y').expect(302)
    await http().get('/api/v1/auth/github/callback?code=x&state=y').expect(302)
    await http().get('/api/v1/auth/github/callback?code=x&state=y').expect(429)
  })
})

describe('sign in with a provider while registration is closed', () => {
  let ctx: TestApp
  const github = new StubProvider('github', OCTOCAT)
  const http = () => request(ctx.app.getHttpServer())

  beforeAll(async () => {
    ctx = await withTestApp({
      env: { ...PROVIDER_ENV, AUTH_GOOGLE: 'off', AUTH_REGISTRATION: 'closed' },
      overrides: [{ provide: GITHUB_PROVIDER, useValue: github }],
    })
  })
  afterAll(async () => {
    await ctx?.close()
  })

  it('still gives an organisation member an account', async () => {
    const started = await http().get('/api/v1/auth/github').expect(302)
    const res = await http()
      .get(`/api/v1/auth/github/callback?code=good&state=${stateOf(started.headers.location)}`)
      .set('Cookie', cookieHeader(started))
      .expect(302)
    expect(res.headers.location).toBe('/')
    await http().get('/api/v1/auth/me').set('Cookie', cookieHeader(res)).expect(200)
  })

  it('answers 404 for a provider that is off, and options says so', async () => {
    await http().get('/api/v1/auth/google').expect(404)
    await http().get('/api/v1/auth/google/callback?code=x&state=y').expect(404)
    expect((await http().get('/api/v1/auth/options').expect(200)).body).toEqual({
      registration: 'closed',
      github: true,
      google: false,
    })
  })
})
```

- [ ] **Step 3: Run it to see it fail**

Run: `npm test -w apps/api -- test/auth-oauth.e2e-spec.ts`
Expected: FAIL — 404 on every provider route.

- [ ] **Step 4: The cookie and the redirect rule.**

`apps/api/src/auth/oauth/oauth.cookie.ts`:

```ts
import type { CookieOptions } from 'express'
import type { ProviderName } from './provider'

/** Carries the OAuth `state` (and where to land afterwards) across the round trip. */
export const OAUTH_COOKIE = 'quillet_oauth'

/** Ten minutes: long enough to read a consent screen, short enough to be nothing else. */
const MAX_AGE_MS = 10 * 60 * 1000

export type OAuthCookie = { provider: ProviderName; state: string; redirect?: string }

/**
 * `Lax` is what lets the browser send it on the top-level navigation back from
 * the provider; the path keeps it off every other request. One cookie for
 * both providers, with the provider inside it, so starting one flow supersedes
 * the other rather than leaving two cookies to disagree.
 */
function base(secure: boolean): CookieOptions {
  return { httpOnly: true, sameSite: 'lax', secure, path: '/api/v1/auth' }
}

export function oauthCookieOptions(secure: boolean): CookieOptions {
  return { ...base(secure), maxAge: MAX_AGE_MS, signed: true }
}

/** Same attributes minus `maxAge` and `signed`, for `clearCookie` — see `session.cookie.ts`. */
export function expiredOAuthCookieOptions(secure: boolean): CookieOptions {
  return base(secure)
}

/** The cookie's value, or `null` for anything that is not one we wrote. */
export function parseOAuthCookie(raw: unknown): OAuthCookie | null {
  if (typeof raw !== 'string') return null
  try {
    const value = JSON.parse(raw) as Partial<OAuthCookie>
    if ((value.provider !== 'github' && value.provider !== 'google') || typeof value.state !== 'string')
      return null
    return {
      provider: value.provider,
      state: value.state,
      redirect: typeof value.redirect === 'string' ? value.redirect : undefined,
    }
  } catch {
    return null
  }
}
```

`apps/api/src/auth/oauth/safe-redirect.ts` — the dashboard's function, verbatim in behaviour (copy the docblock from `apps/dashboard/src/lib/safe-redirect.ts` and add one line: "Ported from the dashboard, because the callback route lands the browser somewhere and the value came off a query string anybody can write."):

```ts
export function safeRedirect(target: string | undefined): string {
  const path = target?.replace(/[\t\n\r]/g, '')
  if (!path || !path.startsWith('/')) return '/'
  if (path.startsWith('//') || path.startsWith('/\\')) return '/'
  return path
}
```

- [ ] **Step 5: The service** — `apps/api/src/auth/oauth/oauth-sign-in.service.ts`:

```ts
import { Inject, Injectable, Logger } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { randomBytes } from 'node:crypto'
import { ConfigService } from '../../config/config.module'
import { isDuplicateKeyOn } from '../../db/duplicate-key'
import { User, type UserDocument } from '../schemas/user.schema'
import { SessionStore } from '../session.store'
import type { OAuthCookie } from './oauth.cookie'
import {
  GITHUB_PROVIDER,
  GOOGLE_PROVIDER,
  ProviderError,
  type Identity,
  type OAuthProvider,
  type ProviderName,
} from './provider'
import { safeRedirect } from './safe-redirect'

/** Why a sign-in was turned away; the dashboard knows each word. */
export type Refusal = 'oauth_state' | 'oauth_denied' | 'oauth_no_email' | 'oauth_not_member' | 'oauth_failed'

export type CallbackQuery = { code?: string; state?: string; error?: string }

export type Completion = { ok: true; token: string; redirect: string } | { ok: false; code: Refusal }

/** Thrown inside the pipeline; caught once at the end and turned into a code. */
class Refused extends Error {
  constructor(readonly code: Refusal) {
    super(code)
  }
}

/**
 * The half of a provider sign-in that is the same for every provider: the
 * state, the callback pipeline, the matching rule, and the session.
 */
@Injectable()
export class OAuthSignInService {
  private readonly logger = new Logger(OAuthSignInService.name)

  constructor(
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    private readonly sessions: SessionStore,
    private readonly config: ConfigService,
    @Inject(GITHUB_PROVIDER) private readonly github: OAuthProvider | null,
    @Inject(GOOGLE_PROVIDER) private readonly google: OAuthProvider | null,
  ) {}

  /** `null` while the provider's switch is off, which the routes answer as 404. */
  provider(name: ProviderName): OAuthProvider | null {
    return name === 'github' ? this.github : this.google
  }

  begin(name: ProviderName, redirect: string | undefined): { cookie: OAuthCookie; location: string } {
    const provider = this.must(name)
    // 32 bytes from the CSPRNG, base64url: what the provider echoes back, and
    // what the cookie is compared against.
    const state = randomBytes(32).toString('base64url')
    return {
      cookie: { provider: name, state, redirect },
      location: provider.authorizeUrl(state, this.callbackUri(name)),
    }
  }

  async complete(name: ProviderName, query: CallbackQuery, cookie: OAuthCookie | null): Promise<Completion> {
    const provider = this.must(name)
    try {
      // The cookie is ours; its `redirect` is not, and is checked on the way out.
      if (!cookie || cookie.provider !== name || !query.state || cookie.state !== query.state) {
        throw new Refused('oauth_state')
      }
      if (query.error) throw new Refused(query.error === 'access_denied' ? 'oauth_denied' : 'oauth_failed')
      if (!query.code) throw new Refused('oauth_failed')
      const token = await provider.exchangeCode(query.code, this.callbackUri(name))
      const identity = await provider.identity(token)
      if (!identity.email) throw new Refused('oauth_no_email')
      if (!identity.member) throw new Refused('oauth_not_member')
      const user = await this.findLinkOrCreate(name, identity)
      return {
        ok: true,
        token: await this.sessions.create(user._id.toString()),
        redirect: safeRedirect(cookie.redirect),
      }
    } catch (err) {
      const code = this.refusalOf(err)
      const detail = err instanceof ProviderError ? ` (${err.message})` : ''
      // The display handle only: never the token, never the address.
      this.logger.warn(`${name} sign-in refused: ${code}${detail}`)
      return { ok: false, code }
    }
  }

  /**
   * By provider id first; else by verified email, linking the row; else a new
   * row. The email step is safe only because the providers refuse unverified
   * addresses. A duplicate key here is two callbacks for one person racing;
   * one retry of the lookups settles it.
   */
  private async findLinkOrCreate(name: ProviderName, identity: Identity, retried = false): Promise<UserDocument> {
    const email = identity.email!.trim().toLowerCase()
    const byId = await this.users.findOne({ [`${name}.id`]: storedId(name, identity) }).exec()
    if (byId) return byId

    const byEmail = await this.users.findOne({ email }).exec()
    if (byEmail) {
      const linked = byEmail[name]
      if (linked && String(linked.id) !== identity.id) {
        // Neither provider lets two accounts share a verified address, so this
        // is a data problem, not a case: say so and stop.
        throw new ProviderError(`${name} account ${identity.display} conflicts with an existing link`)
      }
      if (!linked) {
        byEmail.set(name, link(name, identity))
        await byEmail.save()
      }
      return byEmail
    }

    try {
      return await this.users.create({
        email,
        name: identity.name || identity.display,
        [name]: link(name, identity),
      })
    } catch (err) {
      if (!retried && (isDuplicateKeyOn(err, 'email') || isDuplicateKeyOn(err, `${name}.id`))) {
        return this.findLinkOrCreate(name, identity, true)
      }
      throw err
    }
  }

  private refusalOf(err: unknown): Refusal {
    if (err instanceof Refused) return err.code
    if (!(err instanceof ProviderError)) this.logger.error(err instanceof Error ? err.stack ?? err.message : String(err))
    return 'oauth_failed'
  }

  private must(name: ProviderName): OAuthProvider {
    const provider = this.provider(name)
    if (!provider) throw new Error(`${name} sign-in is off; the route should have answered 404`)
    return provider
  }

  private callbackUri(name: ProviderName): string {
    return `${this.config.get().baseUrl.replace(/\/$/, '')}/api/v1/auth/${name}/callback`
  }
}

/** The provider-shaped link a row stores — see `user.schema.ts`. */
function link(name: ProviderName, identity: Identity): { id: number; login: string } | { id: string } {
  return name === 'github' ? { id: Number(identity.id), login: identity.display } : { id: identity.id }
}

/** The id as the row stores it, for the lookup: a number for GitHub, a string for Google. */
function storedId(name: ProviderName, identity: Identity): number | string {
  return name === 'github' ? Number(identity.id) : identity.id
}
```

- [ ] **Step 6: The module and the routes.** In `auth.module.ts`, add the providers and the service:

```ts
import { ConfigService } from '../config/config.module'
import { GitHubProvider } from './oauth/github.provider'
import { GoogleProvider } from './oauth/google.provider'
import { OAuthSignInService } from './oauth/oauth-sign-in.service'
import { GITHUB_PROVIDER, GOOGLE_PROVIDER } from './oauth/provider'
// …
  providers: [
    AuthService,
    SessionStore,
    SessionGuard,
    ActorGuard,
    RateLimitGuard,
    OAuthSignInService,
    // Built from the configuration once, and `null` while the switch is off —
    // so a route can answer 404 and the test app can replace either by token.
    {
      provide: GITHUB_PROVIDER,
      useFactory: (config: ConfigService) => {
        const github = config.get().auth.github
        return github ? new GitHubProvider(github) : null
      },
      inject: [ConfigService],
    },
    {
      provide: GOOGLE_PROVIDER,
      useFactory: (config: ConfigService) => {
        const google = config.get().auth.google
        return google ? new GoogleProvider(google) : null
      },
      inject: [ConfigService],
    },
  ],
```

In `auth.controller.ts`, inject `private readonly oauth: OAuthSignInService` beside `auth`, add `Logger`, `NotFoundException`, `Query` to the imports, and add:

```ts
/** What a redirect route says about its answer. */
const REDIRECT = {
  Location: { description: 'Where the browser is sent next.', schema: { type: 'string' } },
}

const PROVIDER_OFF = 'That way of signing in is not enabled here.'
```

and the four routes plus two private helpers:

```ts
  @Get('github')
  @UseGuards(RateLimitGuard)
  @ApiRoute({
    id: 'auth.github',
    summary: 'Start signing in with GitHub',
    description:
      'Sets a short-lived state cookie and redirects the browser to GitHub. `redirect` is the ' +
      'dashboard path to land on afterwards; anything that is not a same-site path becomes `/`. ' +
      '404 while `AUTH_GITHUB=off`.',
    auth: [],
    query: startSchema,
    status: 302,
    responseDescription: 'Off to GitHub.',
    responseHeaders: REDIRECT,
    errors: ['notFound', 'rateLimited', 'unavailable'],
  })
  startGithub(@Query() query: unknown, @Res() res: Response) {
    this.start('github', query, res)
  }

  @Get('github/callback')
  @UseGuards(RateLimitGuard)
  @ApiRoute({
    id: 'auth.githubCallback',
    summary: 'Finish signing in with GitHub',
    description:
      'Where GitHub sends the browser back. Checks the state, exchanges the code, reads the ' +
      'verified email and the organisation memberships, and either sets the session cookie and ' +
      'redirects to the requested path, or redirects to `/login?error=<code>&provider=github`. ' +
      'The codes are `oauth_state`, `oauth_denied`, `oauth_no_email`, `oauth_not_member` and ' +
      '`oauth_failed`.',
    auth: [],
    query: callbackSchema,
    status: 302,
    responseDescription: 'Signed in, or turned away — the `Location` says which.',
    responseHeaders: { ...REDIRECT, ...SET_COOKIE },
    errors: ['notFound', 'rateLimited', 'unavailable'],
  })
  async githubCallback(@Query() query: unknown, @Req() req: Request, @Res() res: Response) {
    await this.callback('github', query, req, res)
  }

  // `google` and `google/callback`: the same two, with ids `auth.google` and
  // `auth.googleCallback`, "Google" in the words, `AUTH_GOOGLE=off`, and "the
  // Workspace domain" in place of "the organisation memberships".

  private start(name: ProviderName, query: unknown, res: Response) {
    if (!this.oauth.provider(name)) throw new NotFoundException(PROVIDER_OFF)
    // `safeParse`, and a miss is simply "no redirect": `?redirect=a&redirect=b`
    // arrives as an array, and a 422 on a navigation is a page nobody drew.
    const parsed = startSchema.safeParse(query)
    const redirect = parsed.success ? parsed.data.redirect : undefined
    const { cookie, location } = this.oauth.begin(name, redirect)
    res.cookie(OAUTH_COOKIE, JSON.stringify(cookie), oauthCookieOptions(this.auth.secureCookies))
    res.redirect(302, location)
  }

  private async callback(name: ProviderName, query: unknown, req: Request, res: Response) {
    if (!this.oauth.provider(name)) throw new NotFoundException(PROVIDER_OFF)
    const cookie = parseOAuthCookie(req.signedCookies?.[OAUTH_COOKIE])
    // Spent either way: a second try starts over.
    res.clearCookie(OAUTH_COOKIE, expiredOAuthCookieOptions(this.auth.secureCookies))
    // The same leniency: anything odd from the provider reaches the pipeline
    // and comes back as `oauth_state` or `oauth_failed`, which the page explains.
    const parsed = callbackSchema.safeParse(query)
    const result = await this.oauth.complete(name, parsed.success ? parsed.data : {}, cookie)
    if (!result.ok) {
      res.redirect(302, `/login?error=${result.code}&provider=${name}`)
      return
    }
    res.cookie(SESSION_COOKIE, result.token, sessionCookieOptions(this.auth.secureCookies))
    res.redirect(302, result.redirect)
  }
```

with, beside the other schemas:

```ts
// Shape only, and lenient: a provider that sent something odd should reach the
// pipeline and be refused with a code the page can explain, not a 422 nobody sees.
const startSchema = z.object({ redirect: z.string().optional() })
const callbackSchema = z.object({
  code: z.string().optional(),
  state: z.string().optional(),
  error: z.string().optional(),
})
```

Imports: `OAUTH_COOKIE, oauthCookieOptions, expiredOAuthCookieOptions, parseOAuthCookie` from `./oauth/oauth.cookie`; `OAuthSignInService` from `./oauth/oauth-sign-in.service`; `type ProviderName` from `./oauth/provider`.

If `@ApiRoute` refuses `status: 302` without a `response` (check `body(doc)` in `api-route.decorator.ts`), make `response` optional there for any status outside 2xx the way it already is for 204, and say so in the commit body.

- [ ] **Step 7: Run the suite, then the whole API suite**

Run: `npm test -w apps/api -- test/auth-oauth.e2e-spec.ts`
Expected: PASS. Then `npm test -w apps/api` — `openapi.spec.ts` fails until Step 8.

- [ ] **Step 8: Regenerate the contract**

```bash
npm run openapi && npm run api:types && npm test -w apps/api -- test/openapi.spec.ts
```
Expected: PASS; `git diff --stat` shows `openapi.json` and `schema.d.ts`.

- [ ] **Step 9: Lint, build, commit**

```bash
npm run lint && npm run build
git add apps/api/src/auth apps/api/test/setup.ts apps/api/test/auth-oauth.e2e-spec.ts openapi.json apps/dashboard/src/api/schema.d.ts
git commit -m "feat(auth): sign in with GitHub or Google

One flow for both: a signed ten-minute state cookie, a callback that
checks the state, exchanges the code and reads the identity, then finds
the row by provider id, links it by verified email, or creates it — an
organisation member gets an account whether or not registration is
closed. A refusal goes back to /login with a code the page explains."
```

### Task 5: Say so in the README and the feature table

**Files:**
- Modify: `README.md` (three places, all appends), `docs/feature-status.md`

- [ ] **Step 1: The Configuration section.** After the first variables table (the one ending in `SHUTDOWN_GRACE_MS`) and before "Assets have a group of their own", add:

```markdown
Signing in has a group of its own. Each provider sits behind a switch, and its
three variables are read only while the switch is `on` — so
[`.env.example`](.env.example) ships them filled with placeholders beside `off`.

| Variable                      | Default | What it does                                                                                                                                                   |
| ----------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_REGISTRATION`           | `open`  | `closed` turns the password sign-up form off for everyone; existing accounts keep working, and a provider below still creates one for a member.                |
| `AUTH_GITHUB`                 | `off`   | Sign in with GitHub, `on` or `off`.                                                                                                                            |
| `AUTH_GITHUB_CLIENT_ID`       | —       | The OAuth App's client id. Read only under `on`.                                                                                                               |
| `AUTH_GITHUB_CLIENT_SECRET`   | —       | Secret. Read only under `on`.                                                                                                                                  |
| `AUTH_GITHUB_ALLOWED_ORGS`    | —       | Comma-separated organisation logins whose members may sign in. Checked on every sign-in. Read only under `on`.                                                 |
| `AUTH_GOOGLE`                 | `off`   | Sign in with Google, `on` or `off`.                                                                                                                            |
| `AUTH_GOOGLE_CLIENT_ID`       | —       | The OAuth client id. Read only under `on`.                                                                                                                     |
| `AUTH_GOOGLE_CLIENT_SECRET`   | —       | Secret. Read only under `on`.                                                                                                                                  |
| `AUTH_GOOGLE_ALLOWED_DOMAINS` | —       | Comma-separated Google Workspace domains whose accounts may sign in, matched against the hosted-domain claim; a personal account has none. Read only under `on`. |
```

- [ ] **Step 2: A "Sign in with GitHub or Google" section** — a new `##` section immediately before `## Configuration`:

```markdown
## Sign in with GitHub or Google, and closing registration

Both work the way Grafana's do. You register an OAuth client with the provider,
put its id and secret in the environment, and name who may sign in — GitHub
organisations, or Google Workspace domains. There is no organisation-level
credential: at sign-in the person authorises the client, the provider hands
back a token that is *theirs*, and Quillet reads their memberships with it. A
member gets an account on first sign-in, whether or not registration is closed,
because the list is the allow-list. Anyone not on it is refused, even with an
existing account. Membership is checked on every sign-in, so leaving the
organisation ends it.

**GitHub.** Settings → Developer settings → OAuth Apps → New. Callback URL
`<BASE_URL>/api/v1/auth/github/callback`. Set `AUTH_GITHUB=on`,
`AUTH_GITHUB_CLIENT_ID`, `AUTH_GITHUB_CLIENT_SECRET` and
`AUTH_GITHUB_ALLOWED_ORGS=your-org`. If the organisation restricts third-party
application access (the default for newer organisations), an owner has to
approve the app once under the organisation's OAuth policy, or every member is
refused as "not in an organisation that is allowed".

**Google.** Google Cloud Console → APIs & Services → Credentials → OAuth client
ID (web application). Authorised redirect URI
`<BASE_URL>/api/v1/auth/google/callback`; Google accepts `http://` only for
`localhost`. Set `AUTH_GOOGLE=on`, the id and secret, and
`AUTH_GOOGLE_ALLOWED_DOMAINS=example.com`. The consent screen may be internal or
external: the domain check is Quillet's own, against the account's hosted
domain, so a personal Gmail account is refused whatever its address.

**Closing registration.** `AUTH_REGISTRATION=closed` makes
`POST /api/v1/auth/register` answer 403 and hides the form. Everyone who
already has an account keeps it, password included. With a provider on and a
real list, that is the configuration for a team: strangers cannot register, and
only members can get in.

**Locally, through Vite.** `npm run dev` serves the dashboard on 5173 and the
provider sends the browser back to `BASE_URL`, so set
`BASE_URL=http://localhost:5173` and register that callback; Vite proxies
`/api` to the API.

**Linking.** A person who already has a password account and signs in with a
provider whose verified email matches is signed in as that account, which is
then linked; the password keeps working. An account made by a provider has no
password, and a password attempt against it gets the same 401 as any wrong
password. Both provider routes share the per-address auth rate limit.
```

- [ ] **Step 3: The contract changes.** Append under `## The OpenAPI contract`, after the last "What changed for clients" subsection:

```markdown
### What changed for clients in the sign-in work

- `GET /api/v1/auth/options` (`auth.options`) is new, public and cheap:
  `{ registration: "open" | "closed", github: boolean, google: boolean }`. The
  dashboard draws the sign-in page from it.
- `POST /api/v1/auth/register` answers `403 forbidden` with
  `Registration is closed.` while `AUTH_REGISTRATION=closed`, before reading
  the body.
- `GET /api/v1/auth/github`, `/github/callback`, `/google` and
  `/google/callback` are new browser-navigation routes: each answers `302`,
  never JSON, and `404` while its provider is off. A refused callback lands on
  `/login?error=<code>&provider=<name>`; the codes are `oauth_state`,
  `oauth_denied`, `oauth_no_email`, `oauth_not_member` and `oauth_failed`.
- `UserView` is unchanged.
```

- [ ] **Step 4: The feature table.** Add a row to `docs/feature-status.md` before the "MCP, additional SDKs" row:

```markdown
| Sign in with GitHub or Google, and closed registration | Keep strangers out: close the sign-up form, and let members of your GitHub organisations or Google Workspace domains in | implemented | implemented | [OAuth sign-in design](superpowers/specs/2026-09-18-quillet-oauth-sign-in-design.md) | `apps/api/test/auth-oauth.e2e-spec.ts`, `oauth-github-provider.spec.ts`, `oauth-google-provider.spec.ts`, `auth.e2e-spec.ts` (closed registration), `config.spec.ts`; `apps/dashboard/test/routes/login.test.tsx`, `register.test.tsx` | GitHub teams, Google groups, unlinking, turning passwords off, invitations for people outside the organisation |
```

- [ ] **Step 5: Format and commit**

```bash
npm run format && npm run lint
git add README.md docs/feature-status.md
git commit -m "docs: sign in with GitHub or Google, and closing registration"
```

---

## Stage 2 — `lane/dashboard`

### Task 6: The sign-in page reads `auth/options`

**Files:**
- Modify: `apps/dashboard/src/api/keys.ts`, `apps/dashboard/src/api/hooks/auth.ts`, `apps/dashboard/src/lib/copy.ts`, `apps/dashboard/src/routes/login.tsx`
- Modify: `apps/dashboard/test/msw/state.ts`, `apps/dashboard/test/msw/handlers.ts`
- Test: `apps/dashboard/test/routes/login.test.tsx`

**Interfaces:**
- Consumes: `paths['/api/v1/auth/options']` and `components['schemas']['AuthOptionsView']` in `schema.d.ts` (regenerated in Task 2).
- Produces:
  ```ts
  // keys.ts
  authOptions: () => ['auth-options'] as const
  // hooks/auth.ts
  export type AuthOptionsView = components['schemas']['AuthOptionsView']
  export const authOptionsQuery = () => queryOptions<AuthOptionsView>(...)   // staleTime: Infinity
  // copy.ts
  continueWith: (provider: 'GitHub' | 'Google') => `Continue with ${provider}`
  providerName: (provider: string | undefined) => 'GitHub' | 'Google' | null
  oauthError: (code: string | undefined, provider: string | undefined) => string
  // msw
  state.authOptions: AuthOptionsView     // reset to { registration: 'open', github: false, google: false }
  ```

- [ ] **Step 1: The fixtures.** In `apps/dashboard/test/msw/state.ts`, add `authOptions: AuthOptionsView` to the state type and `{ registration: 'open', github: false, google: false }` to whatever `resetFixtures()` assigns (read the file: the state is one mutable object rebuilt on reset). Import the type from `@/api/hooks/auth` once Step 4 exports it; until then type it inline as `{ registration: 'open' | 'closed'; github: boolean; google: boolean }`. In `handlers.ts`, in the auth block:

```ts
  http.get('/api/v1/auth/options', () => HttpResponse.json(state.authOptions)),
```

- [ ] **Step 2: Failing tests** — append to `describe('/login')` in `login.test.tsx`:

```ts
  it('offers only the password form by default', async () => {
    state.me = null
    await renderRoute('/login')
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Continue with GitHub' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Continue with Google' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Create one' })).toBeInTheDocument()
  })

  it('adds a GitHub link carrying the redirect when the API says GitHub is on', async () => {
    state.me = null
    state.authOptions = { registration: 'open', github: true, google: false }
    await renderRoute('/login?redirect=%2Fp%2Facme%2Fcontent')
    const link = await screen.findByRole('link', { name: 'Continue with GitHub' })
    expect(link).toHaveAttribute('href', '/api/v1/auth/github?redirect=%2Fp%2Facme%2Fcontent')
    expect(screen.queryByRole('link', { name: 'Continue with Google' })).toBeNull()
  })

  it('adds both links, GitHub first, and no redirect when there is none', async () => {
    state.me = null
    state.authOptions = { registration: 'open', github: true, google: true }
    await renderRoute('/login')
    const links = await screen.findAllByRole('link', { name: /^Continue with/ })
    expect(links.map((l) => l.textContent)).toEqual(['Continue with GitHub', 'Continue with Google'])
    expect(links[1]).toHaveAttribute('href', '/api/v1/auth/google')
  })

  it('hides the sign-up link when registration is closed', async () => {
    state.me = null
    state.authOptions = { registration: 'closed', github: false, google: false }
    await renderRoute('/login')
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Create one' })).toBeNull())
  })

  it('still shows the password form when the options call fails', async () => {
    state.me = null
    server.use(http.get('/api/v1/auth/options', () => HttpResponse.error()))
    await renderRoute('/login')
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each([
    ['oauth_denied', 'github', 'GitHub sign-in was cancelled.'],
    ['oauth_state', 'google', 'That sign-in link has expired. Try again.'],
    ['oauth_no_email', 'google', 'Your Google account has no verified email address, so it cannot be used here.'],
    ['oauth_not_member', 'github', 'Your GitHub account is not in an organisation that is allowed to sign in here.'],
    ['oauth_not_member', 'google', 'Your Google account is not in a domain that is allowed to sign in here.'],
    ['oauth_failed', 'github', 'GitHub sign-in did not complete. Try again in a moment.'],
    ['something_else', undefined, 'Sign-in did not complete. Try again in a moment.'],
  ])('explains ?error=%s from %s', async (code, provider, sentence) => {
    state.me = null
    await renderRoute(`/login?error=${code}${provider ? `&provider=${provider}` : ''}`)
    expect(await screen.findByRole('alert')).toHaveTextContent(sentence)
  })
```

Add the imports: `import { http, HttpResponse } from 'msw'` and `import { server } from '../msw/server'`.

- [ ] **Step 3: Run them to see them fail**

Run: `npm test -w apps/dashboard -- test/routes/login.test.tsx`
Expected: FAIL — no links, `state.authOptions` unknown.

- [ ] **Step 4: The query, the copy, the page.**

`keys.ts`: add `authOptions: () => ['auth-options'] as const,` after `me`.

`hooks/auth.ts`:

```ts
export type AuthOptionsView = components['schemas']['AuthOptionsView']

/**
 * What the sign-in page may offer. Decided by the environment at boot, so it
 * never goes stale within a page's life — and never *required*: a page that
 * cannot fetch it draws the password form alone.
 */
export const authOptionsQuery = () =>
  queryOptions({
    queryKey: qk.authOptions(),
    queryFn: async (): Promise<AuthOptionsView> => (await api.GET('/api/v1/auth/options')).data!,
    staleTime: Infinity,
    retry: false,
  })
```

`copy.ts` — a helper *above* the `copy` object (an entry that referenced `copy` inside its own initializer would not type-check), then two entries on it:

```ts
/** The word on screen for a provider name off the URL, or null for anything else. */
export function providerName(provider: string | undefined): 'GitHub' | 'Google' | null {
  return provider === 'github' ? 'GitHub' : provider === 'google' ? 'Google' : null
}
```

```ts
  continueWith: (provider: 'GitHub' | 'Google') => `Continue with ${provider}`,
  /** The sentence for a refused provider sign-in — the API's codes, in the page's words. */
  oauthError: (code: string | undefined, provider: string | undefined): string => {
    const name = providerName(provider)
    const who = name ? `${name} sign-in` : 'Sign-in'
    switch (code) {
      case 'oauth_denied':
        return `${who} was cancelled.`
      case 'oauth_state':
        return 'That sign-in link has expired. Try again.'
      case 'oauth_no_email':
        return `Your ${name ?? 'provider'} account has no verified email address, so it cannot be used here.`
      case 'oauth_not_member':
        return name === 'Google'
          ? 'Your Google account is not in a domain that is allowed to sign in here.'
          : `Your ${name ?? 'provider'} account is not in an organisation that is allowed to sign in here.`
      default:
        return `${who} did not complete. Try again in a moment.`
    }
  },
```

`login.tsx`: extend the search schema with `error: z.string().optional()` and `provider: z.string().optional()`; read `const { data: options } = useQuery(authOptionsQuery())`; and change the JSX:

```tsx
      {registered === '1' ? <Banner tone="info">{copy.accountCreated}</Banner> : null}
      {error ? <Banner tone="error">{copy.oauthError(error, provider)}</Banner> : null}
      <ApiForm …>…</ApiForm>
      {options?.github || options?.google ? (
        <div className="flex flex-col gap-2">
          {options.github ? <ProviderLink provider="github" label={copy.continueWith('GitHub')} redirect={redirect} /> : null}
          {options.google ? <ProviderLink provider="google" label={copy.continueWith('Google')} redirect={redirect} /> : null}
        </div>
      ) : null}
      {options?.registration === 'closed' ? null : (
        <p className="text-muted-foreground text-sm">
          No account yet?{' '}
          <Link to="/register" className="underline">
            Create one
          </Link>
        </p>
      )}
```

with, in the same file:

```tsx
/**
 * A link, not a button with a fetch: the route answers with a redirect to the
 * provider, and only a navigation can follow it. `redirect` is passed along
 * exactly as the guard wrote it; the API applies the same safety rule this
 * page does before it ever lands anybody on it.
 */
function ProviderLink({ provider, label, redirect }: { provider: 'github' | 'google'; label: string; redirect?: string }) {
  const href = `/api/v1/auth/${provider}${redirect ? `?redirect=${encodeURIComponent(redirect)}` : ''}`
  return (
    <Button asChild variant="outline" className="w-full">
      <a href={href}>{label}</a>
    </Button>
  )
}
```

Import `useQuery` from `@tanstack/react-query` and `authOptionsQuery` from `@/api/hooks/auth`. The "Create one" line stays visible while `options` is loading (undefined), so a slow call never flashes the link away.

- [ ] **Step 5: Run the login tests, then the dashboard suite**

Run: `npm test -w apps/dashboard -- test/routes/login.test.tsx`, then `npm test -w apps/dashboard`
Expected: PASS. If `auth-guard.test.tsx` or `brand.test.tsx` counts links on `/login`, extend the expectation rather than weakening it.

- [ ] **Step 6: Lint, build, commit**

```bash
npm run lint && npm run build
git add apps/dashboard/src apps/dashboard/test
git commit -m "feat(dashboard): the sign-in page offers what the API says is open

Continue with GitHub / Google links when a provider is on, no sign-up
link when registration is closed, and a sentence for each refusal code
the callback can send back. A failed options call shows the password
form alone: signing in must not depend on it."
```

### Task 7: `/register` steps aside when registration is closed

**Files:**
- Modify: `apps/dashboard/src/routes/register.tsx`
- Test: `apps/dashboard/test/routes/register.test.tsx`

**Interfaces:**
- Consumes: `authOptionsQuery` (Task 6), `context.queryClient` from the root route.

- [ ] **Step 1: Failing tests** — append to `describe('/register')`:

```ts
  it('sends the person to sign in when registration is closed', async () => {
    state.me = null
    state.authOptions = { registration: 'closed', github: true, google: false }
    const { router } = await renderRoute('/register')
    expect(router.state.location.pathname).toBe('/login')
    expect(await screen.findByRole('link', { name: 'Continue with GitHub' })).toBeInTheDocument()
  })

  it('still renders the form when the options call fails', async () => {
    state.me = null
    server.use(http.get('/api/v1/auth/options', () => HttpResponse.error()))
    const { router } = await renderRoute('/register')
    expect(router.state.location.pathname).toBe('/register')
    expect(await screen.findByRole('button', { name: 'Create account' })).toBeInTheDocument()
  })

  it('shows the API 403 as a banner for a form that was open when it loaded', async () => {
    state.me = null
    server.use(
      http.post('/api/v1/auth/register', () =>
        HttpResponse.json({ error: 'forbidden', message: 'Registration is closed.' }, { status: 403 }),
      ),
    )
    await renderRoute('/register')
    await fill({ name: 'Ada', email: 'ada@example.com', password: 'a long enough one' })
    expect(await screen.findByTestId('form-banner')).toHaveTextContent('Registration is closed.')
  })
```

Imports: `http, HttpResponse` from `msw`, `server` from `../msw/server`.

- [ ] **Step 2: Run them to see them fail**

Run: `npm test -w apps/dashboard -- test/routes/register.test.tsx`
Expected: FAIL — the first stays on `/register`.

- [ ] **Step 3: The redirect** — in `register.tsx`:

```ts
import { createFileRoute, Link, redirect, useNavigate } from '@tanstack/react-router'
import { authOptionsQuery, useRegister } from '@/api/hooks/auth'
// …
export const Route = createFileRoute('/register')({
  /**
   * A closed door is checked before the form is drawn, so nobody fills it in
   * for a 403. A failed check is not a closed door: the form renders and the
   * API's own answer decides.
   */
  beforeLoad: async ({ context }) => {
    const options = await context.queryClient.fetchQuery(authOptionsQuery()).catch(() => null)
    if (options?.registration === 'closed') throw redirect({ to: '/login' })
  },
  component: RegisterPage,
})
```

- [ ] **Step 4: Run the dashboard suite**

Run: `npm test -w apps/dashboard`
Expected: PASS.

- [ ] **Step 5: Lint, build, commit**

```bash
npm run lint && npm run build
git add apps/dashboard/src/routes/register.tsx apps/dashboard/test/routes/register.test.tsx
git commit -m "feat(dashboard): /register sends a closed instance's visitor to sign in"
```

---

## Stage 2 — `lane/chart`

### Task 8: The chart carries the variables, secrets in the Secret

**Files:**
- Modify: `charts/quillet/values.yaml`, `charts/quillet/templates/_helpers.tpl`, `charts/quillet/README.md`, `scripts/chart-check.sh`

**Interfaces:**
- Consumes: the variable names from Task 1.
- Produces: values `config.authRegistration`, `auth.github.{enabled,clientId,allowedOrgs}`, `auth.google.{enabled,clientId,allowedDomains}`, `secret.githubClientSecret`, `secret.googleClientSecret`.

- [ ] **Step 1: The failing check.** Append to `scripts/chart-check.sh` before `echo "chart check: ok"`:

```bash
# Sign-in: both providers off by default, nothing of theirs in the ConfigMap
# but the two switches; on, the id and list in the ConfigMap and the secret in
# the Secret — or from the existing one — and never a client secret in a ConfigMap.
OUT=$(render --set existingSecret=s)
has 'AUTH_REGISTRATION: "open"' "$OUT"; has 'AUTH_GITHUB: "off"' "$OUT"; has 'AUTH_GOOGLE: "off"' "$OUT"
lacks 'AUTH_GITHUB_CLIENT_ID' "$OUT"; lacks 'AUTH_GITHUB_CLIENT_SECRET' "$OUT"; lacks 'AUTH_GOOGLE_CLIENT_ID' "$OUT"
OUT=$(render --set existingSecret=s --set config.authRegistration=closed --set auth.github.enabled=true --set auth.github.clientId=c --set auth.github.allowedOrgs=acme --set auth.google.enabled=true --set auth.google.clientId=g --set auth.google.allowedDomains=example.com)
has 'AUTH_REGISTRATION: "closed"' "$OUT"; has 'AUTH_GITHUB: "on"' "$OUT"; has 'AUTH_GITHUB_CLIENT_ID: "c"' "$OUT"; has 'AUTH_GITHUB_ALLOWED_ORGS: "acme"' "$OUT"
has 'AUTH_GOOGLE: "on"' "$OUT"; has 'AUTH_GOOGLE_CLIENT_ID: "g"' "$OUT"; has 'AUTH_GOOGLE_ALLOWED_DOMAINS: "example.com"' "$OUT"
has 'key: AUTH_GITHUB_CLIENT_SECRET' "$OUT"; has 'key: AUTH_GOOGLE_CLIENT_SECRET' "$OUT"
lacks 'AUTH_GITHUB_CLIENT_SECRET: ' "$OUT"; lacks 'AUTH_GOOGLE_CLIENT_SECRET: ' "$OUT"
OUT=$(render --set secret.mongoUri=mongodb://m/db --set secret.redisUrl=redis://r --set secret.sessionSecret=0123456789abcdef0123456789abcdef --set auth.github.enabled=true --set auth.github.clientId=c --set auth.github.allowedOrgs=acme --set secret.githubClientSecret=shh)
has 'AUTH_GITHUB_CLIENT_SECRET: "shh"' "$OUT"
mustfail --set existingSecret=s --set auth.github.enabled=true >/dev/null                       # clientId and allowedOrgs are required
mustfail --set secret.mongoUri=mongodb://m/db --set secret.redisUrl=redis://r --set secret.sessionSecret=0123456789abcdef0123456789abcdef --set auth.google.enabled=true --set auth.google.clientId=g --set auth.google.allowedDomains=d >/dev/null   # the inline secret is required
```

- [ ] **Step 2: Run it to see it fail**

Run: `helm version && bash scripts/chart-check.sh`
Expected: `MISSING: AUTH_REGISTRATION: "open"`. (If `helm` is not installed, install it with `brew install helm`; the check is the only test this chart has.)

- [ ] **Step 3: `values.yaml`.** Under `config:`, after `authRateLimitWindowMs`, add:

```yaml
  # Whether the password sign-up form is open: open or closed. Closed turns the
  # route off for everyone; a provider below still creates accounts for members.
  authRegistration: open
```

After the `config:` block and before `assets:`, add:

```yaml
# Sign in with a provider. Each is off unless enabled, and then needs its client
# id and its allow-list here and its client secret in `secret` or in
# `existingSecret`. Register the client with the callback URL
# `<config.baseUrl>/api/v1/auth/<github|google>/callback`.
auth:
  github:
    enabled: false
    # The OAuth App's client id. Required when enabled.
    clientId: ''
    # Comma-separated organisation logins whose members may sign in. Required
    # when enabled; checked on every sign-in with the member's own token.
    allowedOrgs: ''
  google:
    enabled: false
    # The OAuth client id. Required when enabled.
    clientId: ''
    # Comma-separated Google Workspace domains whose accounts may sign in,
    # matched against the hosted-domain claim. Required when enabled.
    allowedDomains: ''
```

Under `secret:`, after `assetSigningSecret`, add:

```yaml
  # Required when the matching `auth.*.enabled` is true and `existingSecret` is
  # empty. An `existingSecret` must then carry AUTH_GITHUB_CLIENT_SECRET or
  # AUTH_GOOGLE_CLIENT_SECRET itself.
  githubClientSecret: ''
  googleClientSecret: ''
```

Extend the `existingSecret` comment: "— plus `AUTH_GITHUB_CLIENT_SECRET` and `AUTH_GOOGLE_CLIENT_SECRET` for the providers that are enabled."

- [ ] **Step 4: `_helpers.tpl`.** In `quillet.configData`, after `AUTH_RATE_LIMIT_WINDOW_MS`:

```
AUTH_REGISTRATION: {{ .Values.config.authRegistration | quote }}
AUTH_GITHUB: {{ ternary "on" "off" .Values.auth.github.enabled | quote }}
{{- if .Values.auth.github.enabled }}
AUTH_GITHUB_CLIENT_ID: {{ required "quillet: set auth.github.clientId" .Values.auth.github.clientId | quote }}
AUTH_GITHUB_ALLOWED_ORGS: {{ required "quillet: set auth.github.allowedOrgs" .Values.auth.github.allowedOrgs | quote }}
{{- end }}
AUTH_GOOGLE: {{ ternary "on" "off" .Values.auth.google.enabled | quote }}
{{- if .Values.auth.google.enabled }}
AUTH_GOOGLE_CLIENT_ID: {{ required "quillet: set auth.google.clientId" .Values.auth.google.clientId | quote }}
AUTH_GOOGLE_ALLOWED_DOMAINS: {{ required "quillet: set auth.google.allowedDomains" .Values.auth.google.allowedDomains | quote }}
{{- end }}
```

In `quillet.secretData`, before the closing `{{- end }}`:

```
{{- if .Values.auth.github.enabled }}
AUTH_GITHUB_CLIENT_SECRET: {{ .Values.secret.githubClientSecret | required "quillet: set existingSecret or secret.githubClientSecret" | quote }}
{{- end }}
{{- if .Values.auth.google.enabled }}
AUTH_GOOGLE_CLIENT_SECRET: {{ .Values.secret.googleClientSecret | required "quillet: set existingSecret or secret.googleClientSecret" | quote }}
{{- end }}
```

In `quillet.env`, after the S3 `if`:

```
{{- if .root.Values.auth.github.enabled -}}
{{- $keys = concat $keys (list "AUTH_GITHUB_CLIENT_SECRET") -}}
{{- end -}}
{{- if .root.Values.auth.google.enabled -}}
{{- $keys = concat $keys (list "AUTH_GOOGLE_CLIENT_SECRET") -}}
{{- end -}}
```

Update the comment above `quillet.secretData` ("The bucket credentials join them only under `s3`; a provider's client secret only while it is enabled").

- [ ] **Step 5: Run the check**

Run: `bash scripts/chart-check.sh`
Expected: `chart check: ok`.

- [ ] **Step 6: The chart README.** Add rows to the values table, after `config.authRateLimitWindowMs` and after `secret.assetSigningSecret` respectively, and extend the `existingSecret` row:

```markdown
| `config.authRegistration`                    | `open`                                                                      | `closed` turns the password sign-up form off; providers still create accounts for members.                                                                  |
| `auth.github.enabled`                        | `false`                                                                     | Sign in with GitHub. Needs `clientId`, `allowedOrgs` and a client secret.                                                                                   |
| `auth.github.clientId`                       | `''`                                                                        | **Required when enabled.**                                                                                                                                  |
| `auth.github.allowedOrgs`                    | `''`                                                                        | **Required when enabled.** Comma-separated organisation logins.                                                                                             |
| `auth.google.enabled`                        | `false`                                                                     | Sign in with Google. Needs `clientId`, `allowedDomains` and a client secret.                                                                                |
| `auth.google.clientId`                       | `''`                                                                        | **Required when enabled.**                                                                                                                                  |
| `auth.google.allowedDomains`                 | `''`                                                                        | **Required when enabled.** Comma-separated Google Workspace domains.                                                                                        |
| `secret.githubClientSecret`                  | `''`                                                                        | Required when `auth.github.enabled` unless `existingSecret` carries `AUTH_GITHUB_CLIENT_SECRET`.                                                            |
| `secret.googleClientSecret`                  | `''`                                                                        | Required when `auth.google.enabled` unless `existingSecret` carries `AUTH_GOOGLE_CLIENT_SECRET`.                                                            |
```

Add a short paragraph under the chart README's setup steps naming the callback URL as `https://<ingress.host>/api/v1/auth/<github|google>/callback`.

- [ ] **Step 7: Format and commit**

```bash
npm run format:check
git add charts scripts/chart-check.sh
git commit -m "feat(chart): registration switch and the GitHub and Google provider values

Client secrets live in the Secret, or come from existingSecret; the id
and the allow-list in the ConfigMap only while a provider is enabled."
```

---

## Merge order and final verification

1. `lane/foundation` → `feat/oauth-sign-in` (before Stage 2 starts).
2. `lane/flow`, `lane/dashboard`, `lane/chart` → `feat/oauth-sign-in`, one at a time, `--no-ff`. Expected conflicts: none in code; `README.md` only if two lanes appended at the same anchor — keep both.
3. After the last merge, from the integration checkout:
   ```bash
   npm run openapi && npm run api:types && git diff --exit-code openapi.json apps/dashboard/src/api/schema.d.ts
   npm test -w apps/api -- --maxWorkers=3
   npm test -w apps/dashboard
   npm run lint && npm run build
   bash scripts/chart-check.sh
   ```
4. Spec §11 by hand, from the main checkout, with a real GitHub OAuth App and a real Google client, `BASE_URL=http://localhost:5173` — the one thing no suite proves.

## Spec coverage

| Spec | Task |
| --- | --- |
| §3 configuration, `.env.example`, `turbo.json` | 1 |
| §3 Helm chart | 8 |
| §4.1 `users`, indexes, migrate | 2 |
| §4.2 `UserView` unchanged | 2 (asserted by `views.e2e-spec` staying as it is) |
| §5 `OAuthProvider`, tokens | 3 |
| §5.1 start route, cookie | 4 |
| §5.2 callback pipeline, refusals, logging | 4 |
| §5.3 GitHub | 3 |
| §5.4 Google | 3 |
| §5.5 matching, password on a provider-only row | 4 (+ 2 for the decoy) |
| §5.6 relative safe redirect | 4 |
| §5.7 `auth/options` | 2 |
| §5.8 register 403 | 2 |
| §6 login page, register redirect, copy | 6, 7 |
| §7 security notes | 3, 4 (state, verified email, `hd`, rate limit, transient tokens) |
| §8 tests | 1–4, 6–7 |
| §9 docs | 1 (`.env.example`), 5, 8 |
