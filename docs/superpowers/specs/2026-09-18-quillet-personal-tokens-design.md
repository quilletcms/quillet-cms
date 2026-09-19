# Quillet — Personal access tokens

Status: designed 2026-09-18. Requested by the CLI design (`quillet-cli/docs/superpowers/specs/2026-09-18-quillet-cli-design.md`, §10.1). Extends the CMS design's §4.7 (`api_keys`) and §5.1 (management API auth). Recommended options are taken as decided, as the earlier CMS specs did.

## 1. The gap

The management API accepts two credentials: a session cookie, which is a person, and an API key, which is a project's machine. The role guard refuses every owner-only route to a key on purpose — `OWNER_IS_A_PERSON`: *"This needs the owner role, which an API key never has."* — so creating a project or an environment, editing project settings, adding members, and minting or revoking keys can only be done by a browser. A command line, or a CI job acting for a person, has no credential that *is* a person and can be typed into a terminal: accounts that arrived through GitHub or Google have no password, and closed registration makes that the common case.

## 2. What this adds

A **personal access token**: a secret a signed-in person mints for themselves, that authenticates a request as that person. It carries no scopes and no project; it is the person, with the person's memberships and roles, everywhere the session would be. It is presented exactly as a key is, over HTTP basic (`tokenId:secret`), so every client that can send a key can send a token, and the CLI's credential code accepts it unchanged.

What it is not: a way for one person to act as another, a delivery credential, or a way to mint further tokens.

## 3. Data model

A new collection, `personal_tokens`, rather than a third `kind` on `api_keys`: a key belongs to a project and a token belongs to a person, and every index and query on `api_keys` is by `projectId`.

```ts
@Schema({ collection: 'personal_tokens', timestamps: true })
export class PersonalToken {
  @Prop({ type: SchemaTypes.ObjectId, required: true }) userId!: Types.ObjectId
  @Prop({ required: true }) name!: string                 // "laptop", "CI for docs-site"
  @Prop({ required: true, unique: true }) tokenId!: string  // 'qt_' + 16 random bytes base64url — the basic-auth username
  @Prop({ required: true }) secretHash!: string           // argon2, as api_keys.secretHash
  @Prop({ type: Date, default: null }) expiresAt!: Date | null
  @Prop({ type: Date, default: null }) lastUsedAt!: Date | null
  @Prop({ type: Date, default: null }) revokedAt!: Date | null
  createdAt!: Date
}
PersonalTokenSchema.index({ userId: 1, createdAt: -1 })
```

The `qt_` prefix is what tells a token from a key (`qk_`) in a basic header before any lookup, so one guard can route to the right table without trying both. Secrets are `qs_` + 32 random bytes as keys' are, shown once, stored only as a hash. Revoked rows stay, as revoked keys do: they are evidence.

## 4. Authentication

### 4.1 The actor

`Actor`'s `user` member gains how the person authenticated, and nothing else changes shape:

```ts
| { kind: 'user'; userId: string; via: 'session' | 'token'; tokenId?: string }
```

Every downstream check (`ProjectRoleGuard`, memberships, `SCOPE_MIN_ROLE`) reads `kind === 'user'` and `userId`, so a token is a person to all of them by construction, with no route touched. `actorRef` stays `user:<userId>`: content written with a token shows the person in history, which is the truth. `via` exists for the one place that must tell them apart (§4.3) and for `auth/me` (§5).

### 4.2 The guard

`ActorGuard` today: a signed cookie → `SessionGuard`; else basic credentials → `ApiKeyGuard`. It gains one branch: basic credentials whose username starts with `qt_` → `PersonalTokenGuard`, which `PersonalTokensService.verify(tokenId, secret)`s (argon2, revoked and expired answer `null`, `lastUsedAt` written best-effort as keys do), loads the user (a deleted user answers `null`), and sets `req.actor = { kind: 'user', userId, via: 'token', tokenId }`. Every failure is the same `401 Invalid API key.` a key gets; the message is deliberately not changed to say "token" — a `qt_` prefix is already what the caller typed, and one sentence for every credential failure is the posture `INVALID_KEY` documents.

The `basic` security scheme's OpenAPI description gains one sentence: a personal token, `tokenId:secret`, authenticates as the person who minted it.

### 4.3 Where a token is not a session

- **Minting and revoking tokens** (§5) requires `via: 'session'`. A token cannot make tokens: a leaked token must not be able to outlive its own revocation by minting a successor. This is the one check that reads `via`.
- **Changing the password, linking or unlinking an OAuth identity, deleting the account** — any route that exists or arrives later under `/auth` for the account itself — requires `via: 'session'` for the same reason. Today that is `POST /auth/logout` (meaningless for a token; answers 204 and does nothing) and nothing else; the rule is recorded so the next account route inherits it.
- The delivery API (`/d/v1`) and the bytes route's key fallback accept delivery keys only; a token there is the existing 403 / 404.

### 4.4 Rate limits

A token request counts against the management API's key limit, keyed by `tokenId`, exactly as a key does. In practice the only credential-keyed budget on the management API today is the asset upload one, so that is what this amounts to: a token spends its own upload allowance rather than its owner's browser session's, exactly as a key spends its own.

## 5. Routes

Session only (`via: 'session'`), under `/api/v1/auth`:

```
GET    /auth/tokens                → PersonalTokenView[]   (own tokens, newest first, revoked included)
POST   /auth/tokens                → MintedPersonalTokenView  { ...view, secret }   shown once
DELETE /auth/tokens/:id            → 204   revoke (own token only; another user's id is 404)
```

`POST` body: `{ name: string (1–64), expiresIn?: '30d' | '90d' | '365d' | null }`. `expiresAt` is computed server-side from `expiresIn`; `null` or absent is no expiry. Validation errors are the usual 422 by field.

`PersonalTokenView`: `{ id, tokenId, name, expiresAt, lastUsedAt, createdAt, revokedAt }`.

`GET /auth/me` gains `via: 'session' | 'token'` so a client can tell how it is signed in; `UserView` is otherwise unchanged.

**Amended after running the CLI (2026-09-19).** Two things were wrong with that sentence in practice. `UserView` is also what `register` answers — to somebody with no credential at all — so `via` could only have been optional there; and the route was session-only, so the `cli` key the CLI usually holds was refused by the one route that exists to answer "who am I?". `auth/me` therefore answers its own view, `MeView`, a union discriminated on `kind`: `{ kind: 'user', id, email, name, via }` for a session or a token, and `{ kind: 'key', keyId, name, project, env, scopes }` for a `cli` key, with `project` the slug and `env` the environment's key or `null`. A `delivery` key is refused with the same `DELIVERY_KEY_ON_MANAGEMENT_API` 403 it gets everywhere else on `/api/v1`. `login` and `register` still answer `UserView`.

## 6. Dashboard

An **Account** page at `/account`, reachable from the user menu in the header beside "Sign out". One card, "Personal access tokens": the list (name, created, last used, expires, a *Revoke* button with the same confirmation pattern the Keys page uses), and a *New token* form (name, expiry choice defaulting to 90 days) whose result shows the secret once with a copy button and the sentence *"Copy it now — it is not shown again."*, as the Keys page does. Revoked tokens are listed struck through for the session and hidden after a reload, as revoked keys are.

The Keys page's empty-state and help text gain one line: *"To use the command line as yourself — for environments, members and keys — create a personal token on your Account page."*

## 7. Security

- The secret is hashed with the same argon2 parameters and the same concurrency bound `KeysService` uses; the two services share the hashing helper rather than duplicating it.
- A token has every right its person has, in every project, for as long as it lives; the dashboard says so above the form. Expiry is offered by default (90 days) for that reason.
- Deleting or disabling a user invalidates their tokens immediately, because verification loads the user.
- `lastUsedAt` and `revokedAt` make a leaked token auditable, as with keys.
- No token can create a token (§4.3).

**What revocation reaches.** Revoking a token stops that token immediately and reaches nothing it did while it was live. Because a token *is* the person, it can mint `cli` and `delivery` keys, add members, create environments and publish — and a key minted through a token is an ordinary key that outlives it. So the honest claim for §4.3 is narrow: a leaked token cannot mint itself a successor *token*, so revoking it does end that credential and it cannot be silently replaced. It is not a claim that revoking undoes the leak. A leaked token is handled like a leaked session: revoke it, then review what appeared while it was live — the project's keys (`createdAt` for what was minted, `lastUsedAt` for what has since been used) and its member list — and revoke or remove whatever the owner did not do themselves. The dashboard and the README say this where somebody reading after a leak will meet it.

## 8. Tests

`apps/api/test/auth-tokens.e2e-spec.ts`: mint with a session, use it on a read route and on an owner route (environment create) and get what the session would get; `auth/me` answers `via: 'token'`; a token cannot `POST /auth/tokens` (403 with a sentence that says a session is needed); revoke, then 401; expired, then 401; another user's token id is 404 on delete; a token on `/d/v1` is refused; wrong secret and unknown id are the same 401 as a key's; `lastUsedAt` advances. `apps/api/test/config.spec.ts`/OpenAPI contract updated. Dashboard: `apps/dashboard/test/routes/account.test.tsx` for list, mint (secret shown once), revoke, and the user-menu link.

## 9. Decisions

| Decision | Chosen | Rejected | Why |
|---|---|---|---|
| Storage | Own collection `personal_tokens` | A `kind: 'personal'` on `api_keys` | A key is a project's; a token is a person's; nothing about the two tables is queried the same way |
| Actor shape | `kind: 'user'` with `via` | A third actor kind | Every existing role check keeps working untouched; that is the whole point |
| Prefix | `qt_` in the basic username | Try key then token | One lookup, no second hash on a miss |
| Powers | Everything the person can do | Scopes on a token | The ask is "act as me from a terminal"; narrowing is what keys are for |
| Self-service only | Session-only mint and revoke | Tokens may mint tokens | A leaked token must not outlive its revocation |
| Expiry | Optional, 90 days suggested | Mandatory | Operators of a private instance may prefer never; the UI nudges |
