# Quillet MCP server — design

**Date:** 2026-10-29
**Status:** draft for review
**Supersedes:** the "Connected apps" set-up copy shipped in 1.2.0 (PR #34), which described a server that did not exist.

## 1. Intent

Quillet becomes an MCP server itself. Every instance can expose one endpoint, `/mcp`, on its own origin, and any MCP-capable client — Claude Desktop and claude.ai, ChatGPT, Claude Code, LM Studio, Grok, Cursor, and whatever comes next — connects to it by URL. Nothing is installed on the user's machine and no separate package is published: the same container that serves the API and the dashboard serves this.

Connecting is a sign-in. The app opens Quillet in a browser, the person signs in as they do today (password, GitHub or Google), and Quillet asks which powers the app may have: **read**, **write**, **publish**. On approval the app holds a credential that appears on the Account page under **Connected apps**, where it can be revoked; a revoked app is signed out on its very next request.

Alongside it, the container gains **role switches**: an operator decides per instance whether it serves the API, the dashboard, the MCP endpoint, or any combination. A cluster can run API-only replicas for public load and one internal instance with the dashboard and MCP for employees. This is a feature of the CMS in its own right, and the reason the MCP endpoint is off unless switched on.

### Why now

The 1.2.0 Connected apps section minted per-app tokens and wrote set-up instructions for an MCP server that was still to come. The user's decision (2026-10-29) is that the server is part of the CMS, not a standalone project, and that it must serve every MCP client, which means the standard remote transport and the standard authorization flow rather than a local process.

## 2. Goals, non-goals, anti-goals

### Goals

- A remote MCP endpoint at `/mcp` that conforms to the current MCP specification: Streamable HTTP transport and the MCP authorization specification (OAuth 2.1 with PKCE, protected-resource metadata, authorization-server metadata, dynamic client registration). Conformance is what makes "every client" true; nothing is tuned for one vendor.
- Sign-in and approval inside Quillet, with scopes chosen by the person at approval time, mapped onto the scope vocabulary the API already has.
- Also accept a token minted on the Connected apps page as a bearer credential, for clients and scripts that are configured with a header rather than a sign-in (Claude Code, LM Studio's `mcp.json`, CI).
- Scoped tokens are enforced everywhere the token authenticates: through MCP and through the plain management API alike. A read-only connection is read-only, full stop.
- Container role switches with sane defaults: API and dashboard on, MCP off. Health endpoints always answer. The Helm chart exposes the same switches.
- Built for load: the MCP layer is stateless across instances, credential verification is cheap on repeat, and every budget is per credential in Redis like the rest of the API.
- The Connected apps page lists every connection however it was made, with its scopes, and the Connect-an-app flow explains the by-URL path first.

### Non-goals (this round)

- A stdio package or anything the user installs locally.
- MCP resources, prompts, sampling, elicitation, or server-initiated notifications. Tools only.
- Asset uploads through MCP (binary over JSON-RPC is awkward and no client asked for it). Listing and reading assets is in.
- Refresh tokens and short-lived access tokens. See §5.4 for what is done instead.
- Signing in with an identity the instance does not already know: the approval page is for Quillet users, through the sign-in methods the instance already has.
- A documentation-site page (quillet-docs is a separate repository; a follow-up).
- Anything administrative through MCP: register, login, token or key management, project creation, members, environments, webhooks, import. The CLI line holds (`docs/superpowers/specs/2026-09-18-quillet-personal-tokens-design.md` §4.3, and the project rule that an MCP or CLI surface operates an existing project's data).

### Anti-goals — what would make this a failure even if it worked

- An MCP endpoint listening on a public API replica that nobody asked for it on.
- A credential that can grow: a connected app that can mint tokens, add members or create projects.
- A revoked app that gets one more request through.
- A tool answer that confirms a project exists to someone who is not a member of it (the API's 404-not-403 posture, `projects/guards/project-role.guard.ts`).
- Two implementations of authorisation, one for HTTP and one for tools, that drift.

## 3. Constraints

- The API is NestJS 12 on Express 5, Node 26, Mongoose, Redis; configuration is a Zod schema in `apps/api/src/config/config.schema.ts`, read once at boot. The dashboard is React with TanStack Router file routes, served by the API as static files behind an SPA fallback that never answers for API paths (`apps/api/src/dashboard/dashboard.module.ts`).
- Every management route declares itself through `@ApiRoute({...})` with an `id`, `auth`, `errors`; the committed `openapi.json` is the contract and the dashboard's `schema.d.ts` is generated from it. New or changed routes go through `npm run openapi` and `npm run api:types`, and `apps/api/test/openapi.spec.ts` lists every path.
- Three ways to authenticate already exist and meet in `ActorGuard`: session cookie, API key (`qk_`, Basic), personal token (`qt_`, Basic). A personal token *is* the person (`Actor.kind === 'user'`, `via: 'token'`) and today carries no scopes. Keys carry scopes from `keys/scopes.ts`: `content:read`, `content:write`, `content:publish`, `assets:private`.
- The 1.2.0 token model already has `app: string | null` (closed set on the wire, `TOKEN_APPS`) and a two-step revoke-then-remove.
- Rules of the house: branch `feat/mcp-server`; one PR; `feat:` subjects; no attribution trailers or footers anywhere; lint, the full API suite and the full dashboard suite green before any push, run one after the other; the API suite needs `PATH="$HOME/.nvm/versions/node/v26.8.2/bin:$PATH"`; CHANGELOG Unreleased entry; README sections.
- Operator settings are environment variables and chart values, never admin UI (memory: settings are environment).

## 4. The shape of it

```
                  ┌────────────────────────────────────────────────┐
  MCP client ───► │  /mcp   (SERVE_MCP)                            │
  (any vendor)    │    Bearer qt_….qs_…  → PersonalTokenGuard      │
                  │    401 + WWW-Authenticate: resource_metadata   │
                  │                                                │
   browser ─────► │  /oauth/authorize   (dashboard page)           │
                  │  /api/v1/oauth/*    (SERVE_API)                │
                  │  /.well-known/*                                │
                  │                                                │
   CLI / SDK ───► │  /api/v1/*  Basic qt_… or qk_…  (SERVE_API)    │
                  │  /d/v1/*                                       │
                  │                                                │
   probes ──────► │  /healthz /readyz  (always)                    │
                  └────────────────────────────────────────────────┘
                         Mongo (tokens, oauth_clients)   Redis (codes, budgets, verify cache)
```

One Node process, three surfaces, each behind a switch. Tokens are the single credential: an OAuth approval *mints a personal token*, so revocation, listing, expiry, `lastUsedAt` and the "token may not manage tokens" rule all come for free, and the Connected apps page is a view over one collection.

## 5. Authorization

### 5.1 Discovery

- `GET /.well-known/oauth-protected-resource/mcp` (and the same document at `/.well-known/oauth-protected-resource` for clients that ask at the root): `resource` = `${BASE_URL}/mcp`, `authorization_servers` = `[MCP_ISSUER_URL]`, `scopes_supported` = the three user-facing scopes, `bearer_methods_supported` = `["header"]`. Served when `SERVE_MCP` is on.
- `GET /.well-known/oauth-authorization-server`: `issuer` = `MCP_ISSUER_URL`, `authorization_endpoint` = `${issuer}/oauth/authorize`, `token_endpoint` = `${issuer}/api/v1/oauth/token`, `registration_endpoint` = `${issuer}/api/v1/oauth/register`, `revocation_endpoint` = `${issuer}/api/v1/oauth/revoke`, `response_types_supported` = `["code"]`, `grant_types_supported` = `["authorization_code"]`, `code_challenge_methods_supported` = `["S256"]`, `token_endpoint_auth_methods_supported` = `["none"]`, `scopes_supported`. Served when `SERVE_API` is on.
- An unauthenticated or badly authenticated request to `/mcp` answers `401` with `WWW-Authenticate: Bearer resource_metadata="${BASE_URL}/.well-known/oauth-protected-resource/mcp"`, plus `error="invalid_token"` when a token was presented. This header is how every conforming client finds the sign-in.

`MCP_ISSUER_URL` defaults to `BASE_URL`. It exists for the split deployment (§8): an MCP-only instance on its own host names the full instance as the place to sign in, and because tokens live in the shared database, the credential that instance issues works here.

**The `resource` parameter.** A client sends `resource=<origin>/mcp` to the authorization server. The server accepts it when it names this installation's own endpoint (`${BASE_URL}/mcp`) or one listed in `MCP_RESOURCE_URLS` (comma-separated, default empty — the split deployment lists its MCP-only hosts there), and refuses anything else with `invalid_target`. The minted token is bound to the installation, not to one host: it is the same personal token that works over Basic on `/api/v1`, and the audience is "this installation's data", which every host in the list serves from the same database. *(My call.)*

### 5.2 Client registration

`POST /api/v1/oauth/register` (RFC 7591), public, rate-limited per address with the auth budget. Accepts `client_name`, `redirect_uris`, and ignores everything else except to echo what the spec requires. Issues a `client_id`; no secret, because every MCP client is a public client. Stored in a new `oauth_clients` collection with `clientId`, `name`, `redirectUris`, `createdAt`, `lastUsedAt`, and a TTL index that drops a client unused for 90 days — registrations are free to make and must not accumulate.

Redirect URIs are validated at registration and matched exactly at authorization. Allowed: `https://…`; `http://localhost…`, `http://127.0.0.1…` and `http://[::1]…` on any port (loopback, RFC 8252); and a private-use scheme written as reverse-DNS with at least one dot (`com.example.app:/callback`). Refused: plain `http` elsewhere, `javascript:`, `data:`, `file:`, and anything with a fragment. Known clients today fit this: claude.ai and ChatGPT use `https` callbacks on their own domains; Claude Code and LM Studio use loopback.

`client_name` is attacker-chosen text. Cap it at 64 characters, strip control characters, and render it as text everywhere, never as markup.

### 5.3 Authorization endpoint — the approval page

`GET /oauth/authorize` is a **dashboard route**, outside the signed-in shell, with the visual language of the sign-in page: no project navigation, one card. It reads `client_id`, `redirect_uri`, `state`, `code_challenge`, `code_challenge_method`, `scope`, `resource` from the query.

- Not signed in: redirect to `/login` with `redirect` set to the full authorize URL — the same `beforeLoad` rule `_app.tsx` applies to protected pages, repeated on this route because it sits outside `_app`; sign-in brings the person back here.
- Signed in: the page asks the API to validate the request (`GET /api/v1/oauth/authorize?…`, session only) and shows: the app's name and the host of its redirect URI ("**Claude** will be sent back to `claude.ai`"), the account it will act as, and the three scopes as checkboxes pre-checked from `scope` (defaulting to read only when `scope` is absent), each with one plain sentence of what it allows. A lifetime select with the token lifetimes the Tokens page offers (`30d`, `90d`, `365d`, default `90d`). **Approve** and **Deny**.
- Approve: `POST /api/v1/oauth/authorize` (session only, JSON) with the request parameters and the scopes the person left ticked. The API re-validates the client and redirect URI, requires `code_challenge_method=S256`, requires at least one scope, mints an **authorization code** — 32 random bytes, stored in Redis for 120 seconds keyed by its hash, bound to `clientId`, `redirectUri`, `codeChallenge`, `userId`, `scopes`, `lifetime`, `resource` — and answers with `redirect_to` = `redirect_uri?code=…&state=…`. The page navigates there.
- Deny: the page navigates to `redirect_uri?error=access_denied&state=…`. No API call.
- A request that fails validation (unknown client, unregistered redirect URI, missing PKCE) is shown as an error on the page and **never** redirected, because the redirect URI is the thing that failed.

The approval page sets `X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'` (on the dashboard's `index.html` response as a whole if that is simpler — the builder checks what headers the dashboard already sends and does not weaken them).

### 5.4 Token endpoint

`POST /api/v1/oauth/token`, `application/x-www-form-urlencoded`, `grant_type=authorization_code`, with `code`, `code_verifier`, `redirect_uri`, `client_id`. Rate-limited per address. The code is consumed atomically (one `GETDEL`); the verifier is checked against the stored challenge; `client_id` and `redirect_uri` must match what the code was bound to. Then the API **mints a personal token** for the user with `name` = the client's name, `app` = the client's name, `clientId`, `scopes`, and the chosen lifetime, and answers:

```json
{ "access_token": "qt_<id>.qs_<secret>", "token_type": "Bearer", "expires_in": 7776000, "scope": "read write publish" }
```

**No refresh token.** The access token lives as long as the person chose at approval, and when it expires the client's next call gets `401` and the client runs the flow again, which is one sign-in. This is the same lifetime model personal tokens already have, it keeps the token endpoint to one grant, and it loses nothing operationally: revocation is instant either way. If a client turns out to require refresh tokens to function, that is a follow-up, not a reason to build rotation now. *(My call.)*

The bearer format `qt_<id>.qs_<secret>` joins the two halves with a dot because RFC 6750's `token68` grammar has no room for the colon that Basic auth uses. `PersonalTokenGuard` learns to read `Authorization: Bearer` with that shape alongside `Basic`; `ActorGuard` routes a bearer whose value starts with `qt_` to it. The same string is what the Connected apps page shows when someone mints a token by hand for a header-configured client.

`POST /api/v1/oauth/revoke` (RFC 7009) takes a token and revokes it if it is the caller's own — it is what a well-behaved client calls when the person disconnects it on the client side. It answers 200 whether or not the token existed, as the RFC says.

### 5.5 Scopes

Three user-facing scopes, stored as the API's existing values so nothing new has to be reconciled with roles:

| On the approval page | Stored on the token | Lets the app |
|---|---|---|
| **Read** | `content:read` | list projects, environments, types and schemas; list, search and read documents, versions, references and the work queue; list and read assets and folders |
| **Write** | `content:write` | create, update, validate and delete documents |
| **Publish** | `content:publish` | publish and unpublish |

`assets:private` is a delivery-key relaxation with no meaning for a person's credential and is not offered. Write without read is allowed by the form but pointless; the page need not forbid it.

`PersonalToken.scopes: Scope[] | null`. `null` means what every token minted before this release means: the person, unrestricted (the Tokens page keeps minting these for the CLI). A list means a **scoped token**, and the actor it produces carries it: `Actor` (`kind: 'user'`) gains `scopes?: Scope[]`.

**Enforcement, one implementation.** A scoped token is authorised by the *key* ladder, not the person's, with the person's memberships still deciding which projects exist for it:

- Which projects: the person's memberships, exactly as today (a non-member hears "No such project").
- `@RequireRole`: `owner` → 403 (the same `OWNER_IS_A_PERSON` sentence as a key); `editor` → needs `content:write`; `viewer` → nothing beyond membership.
- `@RequireScope` and `assertScope`: a scoped token must hold the scope *literally* **and** the person's role must satisfy `SCOPE_MIN_ROLE` — a viewer who approved "write" has not become an editor.
- Which routes at all: a route is open to a scoped token only when it says so itself, with a new flag on its own metadata, `@ApiRoute({ …, connectedApp: true })`. The flag is the allow-list — metadata on the route, not a second list kept elsewhere — and a route without it answers 403 with one sentence, "This connection's scopes do not cover that." The routes that carry it in this release are exactly the ones the scope table above promises and nothing more: `auth.me`, `locales.list`, `projects.get`, `environments.list`, `environments.get`, `schemas.types`, `schemas.list`, `schemas.validate`, `documents.list`, `documents.get`, `documents.put`, `documents.delete`, `documents.versions`, `documents.references`, `documents.translations`, `documents.workQueue`, `publishing.publish`, `publishing.unpublish`, `publishing.impact`, `assets.list`, `assets.get`, `assets.references`, `folders.list`. Deliberately **not** flagged, although a CLI key may call them: import, bulk sync, promotion, translation review, asset upload/edit/delete and folder changes — those are deployment and administration, and "Write" on the approval page must stay a true sentence. (`projects.list` is session-only today and stays so; the `list_projects` tool calls `ProjectsService` directly, as the controller does.) The route-walk test (§11) asserts the status of **every** route in `openapi.json` for a read-only, a read+write and a full token, so a route added later without the flag is closed by default and a route flagged by mistake shows up as a changed expectation. *(My call: an explicit flag over deriving the list from `KEY_AUTH`, because the key set is wider than the three scopes promise.)*

This lives in `ProjectRoleGuard` and `assertScope` (and one small check in `ActorGuard` or a new guard for the non-project routes), and the MCP tools call the **same functions** (§6.3). Nothing about the dashboard session or unscoped tokens changes.

### 5.6 The token model

`personal_tokens` gains `scopes: Scope[] | null` (default `null`) and `clientId: string | null`. `app` stays a nullable string but is no longer a closed set: it is the client's display name (OAuth) or whatever the person typed (hand-minted). `TOKEN_APPS` and the `app` enum on `POST /api/v1/auth/tokens` go; the request takes `app?: string | null` (1–64 chars) and `scopes?: Scope[] | null`. `PersonalTokenView` gains `scopes` and `clientId`; the CHANGELOG names the wire change. No migration: existing rows read as unscoped tokens with no client.

A hand-minted token with `app` set is a connected app; with `app` null it is a terminal token. The Connected apps page lists `app !== null`, the Tokens page `app === null`, as in 1.2.0.

## 6. The MCP endpoint

### 6.1 Transport

`/mcp` implements Streamable HTTP with the official TypeScript SDK (`@modelcontextprotocol/sdk`), mounted on the Express instance Nest already owns, **stateless**: no `Mcp-Session-Id`, no server-side session, every POST is complete in itself. That is what lets the endpoint sit behind a plain load balancer across N pods with no affinity, and it is the reason server-initiated notifications are a non-goal. `GET /mcp` answers 405 (the spec allows a server that opens no streams). `DELETE /mcp` answers 405. The protocol version header is honoured per the SDK.

CORS: `/mcp`, both `.well-known` documents, `/api/v1/oauth/register` and `/api/v1/oauth/token` allow any origin, with `Authorization` and `Mcp-Protocol-Version` as allowed request headers and `WWW-Authenticate` exposed. No cookies are involved on these paths, so a permissive policy gives nothing away, and browser-hosted clients (MCP Inspector, web IDEs) need it.

Request body limit: the API's `JSON_BODY_LIMIT` applies.

### 6.2 Authentication on `/mcp`

Every request carries `Authorization: Bearer qt_<id>.qs_<secret>`. Missing or malformed → 401 with the `WWW-Authenticate` challenge (§5.1). Unknown, expired or revoked → the same, with `error="invalid_token"`. Both are **HTTP** 401s, not JSON-RPC errors, because that is what makes clients re-run the sign-in and what makes "signed out on the next request" true.

**Verification cache.** Token verification is an Argon2 comparison, and an assistant makes many calls a minute. Verified bearers are cached in Redis as `sha256(bearer) → tokenId` with a 60-second TTL, and only the hash comparison is skipped: the indexed `{ tokenId, revokedAt: null, expiresAt }` lookup still runs on every request, so a revoke or an expiry is seen immediately on every pod. Revoke also deletes the cache entry. The same cache serves Basic `qt_` credentials on the REST API, which gives the CLI the same speed-up for free. *(My call; the builder keeps the cache key a hash so Redis never holds a secret.)*

Rate limit: `MCP_RATE_LIMIT` / `MCP_RATE_LIMIT_WINDOW_MS`, default 300 per minute **per token** (`actorBudget`), answered as 429 with `Retry-After`, the pattern the delivery budget uses.

### 6.3 Tools

Tools are thin: parse input with Zod, resolve the actor's project and membership through the **same** authorisation function `ProjectRoleGuard` uses (the builder extracts it; the guard becomes a caller of it), then call the service the controller calls. No tool goes through HTTP to the API, and no tool contains an authorisation rule of its own.

Every tool that touches a project takes `project` (slug). Every environment-scoped tool takes `environment` (slug). Keys are the document keys the API uses. Pagination mirrors the API's.

| Tool | Scope | Backed by |
|---|---|---|
| `list_projects` | read | `projects.list` for the person |
| `list_environments` | read | `environments.list` |
| `list_content_types` | read | `schemas.types` |
| `get_schema` | read | `schemas.list` filtered to one type |
| `list_documents` | read | `documents.list` with its filters |
| `search_documents` | read | a new management-side query over the environment's documents, drafts included (§6.5) |
| `get_document` | read | `documents.get` (+ `translations` on request) |
| `get_document_versions` | read | `documents.versions` |
| `get_references` | read | `documents.references` |
| `get_work_queue` | read | `documents.workQueue` |
| `validate_document` | read | `schemas.validate` |
| `put_document` | write | `documents.put`, plus a new create-only mode in `DocumentsService` (`mode: "create" \| "update" \| "upsert"`, a conditional insert; the service has only `If-Match` today) |
| `delete_document` | write | `documents.delete` |
| `publish_documents` | publish | `publishing.publish` |
| `unpublish_documents` | publish | `publishing.unpublish` |
| `get_publish_impact` | read | `publishing.impact` |
| `list_assets`, `get_asset` | read | `assets.list`, `assets.get` |
| `list_folders` | read | `folders.list` |
| `search` | read | ChatGPT's connector contract: `query` → `{ results: [{ id, title, url }] }` |
| `fetch` | read | ChatGPT's connector contract: `id` → `{ id, title, text, url, metadata }` |

`search` and `fetch` exist because ChatGPT's research connectors require exactly those two names and shapes; `id` is `project/environment/key`, `url` is the dashboard's content URL for that document. They are thin wrappers over `search_documents` and `get_document`. The builder reads OpenAI's current connector documentation for the precise response shape before writing them. *(My call to include them.)*

Each tool declares MCP annotations honestly: `readOnlyHint` on reads, `destructiveHint` on `delete_document` and `unpublish_documents`, `idempotentHint` where true. The server's `instructions` string explains projects, environments, keys and that publishing is separate from saving, so a model that has never seen Quillet can use it.

A tool is **absent from `tools/list`** when the token's scopes do not cover it, rather than present and failing: an assistant should not plan around a button it cannot press. A call to a tool outside the scopes still answers a tool error, in case a client cached the list.

Errors from the service layer become tool results with `isError: true` and the API's own sentence (`No such project.`, validation field errors as text). They are never thrown as transport errors, except 401 (§6.2) and 429.

Logging: one JSON line per tool call — tool, project, environment, `tokenId`, duration, ok/error — never arguments or content.

### 6.4 What the server says about itself

`initialize` answers `serverInfo: { name: "quillet", version: <package version> }`, capabilities `tools` only. The `/about` information the dashboard uses is unaffected.

### 6.5 Searching drafts

The search index the delivery API uses is built from **published** content only, and only for projects with search switched on, so it is the wrong backing for an assistant whose work is mostly drafts. `search_documents` is instead a new, deliberately simple query in `DocumentsService` over the environment's current documents: a case-insensitive match of the query against the key and the document's title-like fields, optionally filtered by `type` and `prefix`, newest first, capped at 50 results, drafts and published alike. Not ranked, not full-text; the tool description says so, and says to use `list_documents` with a prefix when the key is known. A proper draft index is a follow-up if assistants need it. *(My call.)*

## 7. The dashboard

### 7.1 `/oauth/authorize`

New file route outside `_app`, described in §5.3. Tests: unauthenticated redirect carries the whole URL; scopes pre-check from `scope`; unticking removes a scope from the POST; Deny navigates with `access_denied`; a validation failure shows the error and does not navigate; the client name renders as text.

### 7.2 Connected apps, revised

The 1.2.0 page keeps its place (`/account/connected-apps`) and its two-step revoke/remove, and changes in three ways:

- **Columns:** App (name, and the redirect host when it came through sign-in), Scopes (three small badges, dimmed when absent), Connected, Last used, Expires, Actions.
- **Connect an app** opens a dialog with the by-URL path first: the instance's MCP URL (`${origin}/mcp`) with a copy button and one line each for Claude Desktop/claude.ai ("Settings → Connectors → Add custom connector → paste the URL"), ChatGPT ("Settings → Connectors → Create → paste the URL") and "any other MCP client: add a remote server with this URL and sign in when asked". Below it, **Or mint a token for a header-configured client**: name, scopes checkboxes, lifetime; on submit the `SecretReveal` shows the bearer value once and the snippets for Claude Code (`claude mcp add --transport http quillet ${origin}/mcp --header "Authorization: Bearer …"`) and a generic `mcp.json` entry with a `headers` block (LM Studio and the like).
- The fixed app list, `appLabel`, `setupFor`'s env-variable snippets and the "not published yet" sentences go. `apps/dashboard/src/lib/connected-apps.ts` shrinks to the URL and the two snippets.

The **Tokens** page is unchanged. A token minted there is unscoped and for the CLI; that is still the right tool for CI.

### 7.3 Account page sections

Unchanged: Tokens, Connected apps, Password.

## 8. Roles: which surfaces an instance serves

### 8.1 Switches

Three settings, each `on` or `off`, read with the rest of the configuration and fixed for the life of the process:

| Variable | Default | Serves |
|---|---|---|
| `SERVE_API` | `on` | `/api/v1/*`, `/d/v1/*`, the OAuth authorization-server routes and their `.well-known` document, `/about` |
| `SERVE_DASHBOARD` | `on` | the static dashboard and its SPA fallback (and, as today, only when a build is present at `DASHBOARD_DIST`) |
| `SERVE_MCP` | `off` | `/mcp` and its protected-resource `.well-known` document |

`/healthz` and `/readyz` are served whatever the switches say; the Docker `HEALTHCHECK` and the chart's probes keep working. `WEBHOOK_WORKER` is already the fourth role switch and keeps its name and `0`/`1` values; it is documented beside these.

Boot fails with one clear message if all three are `off`. The boot line names the roles: `Listening on … — serving api, dashboard, mcp` (or `api only`, etc.).

**Naming, my call, open to change.** The user proposed `START_API`, `START_FRONTEND`, `START_MCP`. I recommend `SERVE_*` because the variable describes what the running process serves, not an action, and `DASHBOARD` rather than `FRONTEND` because the codebase, the chart (`DASHBOARD_DIST`, `hasDashboardBuild`), the boot line and the README all say dashboard. `on`/`off` follows the most recent feature switches (`AUTH_GITHUB`, `AUTH_GOOGLE`). A single list variable (`SERVE=api,dashboard,mcp`) was considered and dropped: three booleans compose better in a Helm values file and a compose file, and mirror the existing switches.

### 8.2 What each combination means

- **All on** — the single-instance default plus MCP; what `qlt.kozakov.dev` will run.
- **API only** — public replicas behind the delivery and management routes. No dashboard bytes, no `/mcp`, no OAuth routes. This is the high-load shape: the pods that face the internet carry nothing an employee tool needs.
- **Dashboard + API, no MCP** — today's behaviour, and the default.
- **MCP only** — an internal endpoint for assistants. It verifies tokens against the shared database and runs tools in process; it announces `MCP_ISSUER_URL` (the full instance) as its sign-in authority, so an app connecting to it is sent to the full instance to sign in and approve.
- **Dashboard only** — static files whose API calls go to `/api/v1` on the same origin, so it only works behind a proxy that routes `/api` and `/d` elsewhere. Allowed, and the README says exactly that.

### 8.3 Implementation shape

`AppModule` assembles its imports from the parsed configuration: the API feature modules when `SERVE_API` is on, `DashboardModule` when `SERVE_DASHBOARD` is on, a new `McpModule` when `SERVE_MCP` is on. Modules that both the API and MCP need (config, Mongo, Redis, auth core, projects, documents, publishing, assets core, search) are always loaded, **including every event listener that reacts to a content change** — the search-index listener, the delivery cache invalidation, webhook dispatch — because events are in-process and a publish through an MCP tool on a pod that had not loaded the listener would never reach the index. Only **controllers** and the static middleware are role-dependent. Today the search listener lives beside its controller in `SearchModule`; it moves to the always-on side. The builder keeps the split at module boundaries rather than with `if` statements in handlers, and the test harness can boot any combination.

When `SERVE_API` is off, `/api/…` and `/d/…` answer the API's JSON 404 (not an HTML page and not a hang), as the dashboard fallback rules already guarantee for unknown API paths.

### 8.4 Chart and image

- `values.yaml`: `serve: { api: true, dashboard: true, mcp: false }`, rendered to the three variables; `mcp.issuerUrl` (empty = `BASE_URL`), `mcp.resourceUrls` (list), `mcp.rateLimit`, `mcp.rateLimitWindowMs`. The chart README shows the two-deployment pattern: a public release with `serve.dashboard=false serve.mcp=false` and `replicaCount` high, and an internal release with everything on behind an internal ingress, both pointing at the same Mongo and Redis.
- `scripts/image-smoke.sh` gains a run with `SERVE_MCP=on` that fetches both `.well-known` documents and expects a `401` with the `WWW-Authenticate` challenge from `/mcp`.
- The Dockerfile is unchanged.

## 9. Settings added

| Variable | Default | Meaning |
|---|---|---|
| `SERVE_API` / `SERVE_DASHBOARD` / `SERVE_MCP` | `on` / `on` / `off` | §8 |
| `MCP_ISSUER_URL` | `BASE_URL` | the origin whose sign-in and token endpoints `/mcp` points clients at |
| `MCP_RESOURCE_URLS` | empty | other `/mcp` URLs of this installation the authorization server accepts as `resource` (split deployment) |
| `MCP_RATE_LIMIT`, `MCP_RATE_LIMIT_WINDOW_MS` | `300`, `60000` | per-token budget on `/mcp` |

OAuth registration, authorize and token endpoints share `AUTH_RATE_LIMIT` / `AUTH_RATE_LIMIT_WINDOW_MS` per address. The authorization-code TTL (120 s) and the verification-cache TTL (60 s) are constants, not settings.

## 10. Security notes the builder must keep

- PKCE `S256` is mandatory; `plain` is refused. `state` is passed through untouched. Codes are single-use, hashed at rest, bound to client, redirect URI, challenge, user, scopes and lifetime, and die in 120 s.
- Redirect URIs match exactly against registration; a failed validation is shown, never redirected.
- The approval POST is session-only and carries the same CSRF posture as every other state-changing session route (the builder checks `SameSite` on the session cookie and the JSON-only body rule, and adds nothing weaker).
- Frame-ancestors denied on the approval page.
- Registration and token endpoints are rate-limited per address; `oauth_clients` rows expire when unused.
- A scoped token is denied by default outside the allow-list; the route-walking test is the guarantee.
- A scoped token may not mint, list, revoke or remove tokens (already true of every token), and may not call `/api/v1/oauth/*` as a credential.
- `/mcp` never sets a cookie and never reads one.
- Logs carry `tokenId` and tool names, never bearer values, arguments or content.

## 11. Testing

API (Jest e2e, in `apps/api/test/`):
- `oauth.e2e-spec.ts`: both discovery documents; register (valid, refused URIs, rate limit); authorize validation (unknown client, mismatched URI, missing PKCE, no session → 401); approve → code; token exchange (good verifier, bad verifier, replayed code, wrong client, wrong URI); the minted token's `app`, `scopes`, `clientId`, `expiresAt`; revoke.
- `mcp.e2e-spec.ts`: using the SDK's client with `StreamableHTTPClientTransport` against the test app: no token → 401 with the challenge; `initialize`, `tools/list` filtered by scope, each tool's happy path on a seeded project, a write with a read-only token → tool error, `publish_documents` without publish → tool error; revoke mid-session → next call 401; 429 at the budget; `GET /mcp` → 405.
- `scoped-tokens.e2e-spec.ts`: the route walk over `openapi.json` with a read-only, a read+write and a full token, asserting status per route (flagged routes answer by scope, unflagged ones 403); the `SCOPE_MIN_ROLE` interaction (a viewer's write-scoped token cannot write); `resource` accepted, listed and refused.
- `roles.e2e-spec.ts`: boot with each switch combination; all-off refuses to boot; health always answers; `/api` with `SERVE_API=off` is a JSON 404; `/mcp` with `SERVE_MCP=off` is a 404.
- `openapi.spec.ts` `ROUTES` gains every new path.

Dashboard (Vitest + MSW): the approval page (§7.1) and the revised Connected apps page and dialog.

Hand check against `qlt.kozakov.dev` after deployment with `SERVE_MCP=on`: Claude Desktop custom connector, claude.ai, ChatGPT connector, Claude Code `--transport http` both by sign-in and by header token, LM Studio by header token. These need the user at the keyboard for the client UIs; the builder prepares a checklist with the exact clicks and the expected approval page.

## 12. Delivery

- Branch `feat/mcp-server`, one PR against `main`.
- Version: **1.3.0** — a new surface and a wire change on `POST /api/v1/auth/tokens`. CHANGELOG under Unreleased, then the release follows the 1.2.0 pattern (regenerate `openapi.json` in the release commit).
- README: rewrite "Connected apps: Claude, ChatGPT and other MCP clients" around the URL and the approval page; add "Which surfaces an instance serves" under Deployment notes with the two-deployment pattern; update the Configuration table; add a "What changed for clients in the MCP work" note.
- `docs/feature-status.md`: MCP moves from deferred to shipped.
- Follow-ups, not in this PR: a quillet-docs page; refresh tokens if a client needs them; asset upload through MCP; MCP resources for schemas.

## 13. Left to the builder

- The exact module split for §8.3 and how the test harness boots a role combination.
- Where the shared authorisation function lives and its signature.
- The query shape behind `search_documents` (§6.5), and the ChatGPT `search`/`fetch` response shapes from OpenAI's current documentation.
- The approval page's visual details within the sign-in page's language.
- Whether the frame-ancestors headers go on the dashboard as a whole or on the approval route.
- Redis key names, under `REDIS_KEY_PREFIX` as everything else is.
