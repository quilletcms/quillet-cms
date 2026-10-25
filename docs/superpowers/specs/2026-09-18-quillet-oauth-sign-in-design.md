# Quillet — Sign in with GitHub or Google, and closing registration

Status: drafted 2026-09-18 from a conversation in which every decision below was confirmed; the recommended option is taken wherever the user did not choose. Extends the authentication section of `2026-09-09-quillet-cms-design.md`; where this document is silent, that one applies.

The request is two lines — _"add ability to login with GitHub and ability to remove (disable) registration flow. That will help us to block unknown users from creating accounts and use CMS for their needs"_ — with three rulings given afterwards: both are **environment settings, not admin UI**; the GitHub half should work **the way Grafana's GitHub authentication does** (an OAuth App's client id and secret in the configuration, a list of allowed GitHub organisations, and an account on first sign-in for anyone in one of them); and **Google sign-in joins it, with a list of its own**. Google's unit of "organisation" is the Workspace domain, which is what Grafana's `[auth.google] allowed_domains` checks, so that is the list.

## 1. What this adds

Three things, which together close the instance to strangers:

1. **Registration can be closed.** `AUTH_REGISTRATION=closed` turns the password sign-up route off for everyone. The dashboard hides the form. Every account that already exists keeps working, password and all. _Amended 2026-10-25 (1.1.1): the route answers 404 rather than 403, and the dashboard's `/register` page is "Page not found" rather than a redirect to sign-in, so a closed instance gives away nothing about sign-up. A provider sign-in no longer creates an account while registration is closed either: a member with no account yet is refused `oauth_no_account`, and only accounts that already exist are signed in, and linked by verified email. Closed means closed by every route; the provider's list only says who may sign in to an account that exists._
2. **Sign in with GitHub.** An OAuth App's client id and secret, plus a list of allowed GitHub organisations, add a "Continue with GitHub" button to the sign-in page. A member of a listed organisation signs in, and is given an account if they do not have one — **whether or not registration is closed**, because organisation membership is the allowlist. A GitHub user who is in none of the listed organisations is refused, even if they already have a Quillet account.
3. **Sign in with Google.** The same, with a Google Cloud OAuth client and a list of allowed Google Workspace domains. A person whose Google account belongs to a listed domain signs in; a personal Google account belongs to no domain and is refused.

Both providers share one flow, one cookie, one matching rule and one set of error codes (§5); what differs per provider is how the person, their verified email and their membership are read (§5.3, §5.4).

Out of scope: an admin screen for any of this; other identity providers; GitHub _teams_ or Google _groups_ as a finer allowlist; mapping provider roles onto project roles; unlinking a provider identity; turning password sign-in off; an invitation flow for people with no account.

## 2. How Grafana does it, and what is taken from it

Grafana's `[auth.github]` section has `client_id`, `client_secret`, `scopes`, `allowed_organizations` and `allow_sign_up`; `[auth.google]` has the same with `allowed_domains`; `[users] allow_sign_up` governs the ordinary form. There is no organisation-level credential in either: at sign-in the person authorises the OAuth client, the provider hands back a token that belongs to _them_, and Grafana reads their memberships with it. The list is compared against what that token reveals.

Quillet takes the same shape with these names:

| Grafana                               | Quillet                                 |
| ------------------------------------- | --------------------------------------- |
| `[users] allow_sign_up`               | `AUTH_REGISTRATION=open\|closed`        |
| `[auth.github] enabled`               | `AUTH_GITHUB=on\|off`                   |
| `[auth.github] client_id`             | `AUTH_GITHUB_CLIENT_ID`                 |
| `[auth.github] client_secret`         | `AUTH_GITHUB_CLIENT_SECRET`             |
| `[auth.github] allowed_organizations` | `AUTH_GITHUB_ALLOWED_ORGS`              |
| `[auth.github] scopes`                | fixed: `read:user user:email read:org`  |
| `[auth.google] enabled`               | `AUTH_GOOGLE=on\|off`                   |
| `[auth.google] client_id`             | `AUTH_GOOGLE_CLIENT_ID`                 |
| `[auth.google] client_secret`         | `AUTH_GOOGLE_CLIENT_SECRET`             |
| `[auth.google] allowed_domains`       | `AUTH_GOOGLE_ALLOWED_DOMAINS`           |
| `[auth.google] scopes`                | fixed: `openid email profile`           |
| `[auth.*] allow_sign_up`              | always on — see §1                      |

`allow_sign_up` per provider is not a setting here because the user asked for exactly one behaviour: a member can sign in. A setting that could turn that off would make "closed" mean two different things in two places.

**The GitHub organisation side.** If the organisation has _third-party application access restrictions_ enabled (the default for organisations created recently), an organisation owner has to approve the OAuth App once, or members' tokens will not reveal that organisation and every sign-in is refused as "not a member". The README says so next to the setup steps.

**The Google side.** The OAuth client is created in Google Cloud Console with the callback URL from §3 as an authorised redirect URI; Google accepts `http://` only for `localhost`. The consent screen may be _internal_ (Workspace users of that organisation only) or _external_; either works, because the domain check below is Quillet's own. The README says so too.

## 3. Configuration

Nine variables, in `config.schema.ts` beside `AUTH_RATE_LIMIT`, and therefore in `.env.example`, `turbo.json`'s `globalPassThroughEnv` and the Helm chart, each of which has a test that fails when one is missing.

| Variable                      | Values                          | Default | Notes                                                                                            |
| ----------------------------- | ------------------------------- | ------- | ------------------------------------------------------------------------------------------------ |
| `AUTH_REGISTRATION`           | `open`, `closed`                | `open`  | `closed`: `POST /auth/register` answers 404 and the dashboard hides the form (amended 2026-10-25). |
| `AUTH_GITHUB`                 | `on`, `off`                     | `off`   | The switch. Under `off` the three below are ignored, the way `ASSET_S3_*` is under `disk`.       |
| `AUTH_GITHUB_CLIENT_ID`       | the OAuth App's client id       | —       | Required under `on`.                                                                             |
| `AUTH_GITHUB_CLIENT_SECRET`   | the OAuth App's client secret   | —       | Required under `on`. A secret: the chart keeps it in the Secret.                                 |
| `AUTH_GITHUB_ALLOWED_ORGS`    | comma-separated org logins      | —       | Required under `on`, at least one entry. Compared case-insensitively.                            |
| `AUTH_GOOGLE`                 | `on`, `off`                     | `off`   | The switch for Google, with the same rules.                                                      |
| `AUTH_GOOGLE_CLIENT_ID`       | the OAuth client id             | —       | Required under `on`.                                                                             |
| `AUTH_GOOGLE_CLIENT_SECRET`   | the OAuth client secret         | —       | Required under `on`. In the Secret.                                                              |
| `AUTH_GOOGLE_ALLOWED_DOMAINS` | comma-separated Workspace domains | —     | Required under `on`, at least one entry. Compared case-insensitively against the `hd` claim.     |

A switch rather than "both set enables it", for the same reason the S3 group has one: `env-example.spec.ts` requires every variable in the template to carry a non-empty value, so the template ships `AUTH_GITHUB=off` and `AUTH_GOOGLE=off` with placeholder ids, secrets and lists beside them, and a copied `.env` boots without buttons that could only fail. `superRefine` adds one issue per missing variable under `on`, so a misconfiguration is fixed in one pass.

The typed config gains:

```ts
auth: {
  registration: 'open' | 'closed'
  /** `null` under `AUTH_GITHUB=off`. */
  github: { clientId: string; clientSecret: string; allowedOrgs: string[] } | null
  /** `null` under `AUTH_GOOGLE=off`. */
  google: { clientId: string; clientSecret: string; allowedDomains: string[] } | null
}
```

Both lists are lower-cased and de-duplicated at parse time, once, so the comparisons in §5.4 are plain `includes`.

**The callback URLs** the operator registers are `${BASE_URL}/api/v1/auth/github/callback` and `${BASE_URL}/api/v1/auth/google/callback`. In a checkout that runs the dashboard through Vite, `BASE_URL` has to be `http://localhost:5173` for either to work, because Vite proxies `/api` to the API and the browser is on Vite's origin — `apps/dashboard/e2e/api.env` already sets it that way for the same reason. `.env.example`'s comment on `BASE_URL` says so.

**The Helm chart** gains `config.authRegistration` (`open`); `auth.github.enabled` (`false`), `auth.github.clientId`, `auth.github.allowedOrgs`; `auth.google.enabled` (`false`), `auth.google.clientId`, `auth.google.allowedDomains`; and `secret.githubClientSecret`, `secret.googleClientSecret`. The ConfigMap carries `AUTH_REGISTRATION`, `AUTH_GITHUB` and `AUTH_GOOGLE`, and under each `enabled` that provider's client id and list; the Secret carries each client secret under its `enabled`, and `existingSecret` may supply them instead, as it may `ASSET_SIGNING_SECRET`. The chart README's values table gains the rows.

## 4. Data model

### 4.1 `users`

```ts
@Schema({ collection: 'users', timestamps: true })
export class User {
  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  email!: string

  /** Absent for an account created by a provider sign-in that has never set a password. */
  @Prop()
  passwordHash?: string

  @Prop({ required: true })
  name!: string

  /** The GitHub account this one is linked to, once it has signed in that way. */
  @Prop({ type: GitHubIdentitySchema })
  github?: { id: number; login: string }

  /** The Google account this one is linked to, once it has signed in that way. */
  @Prop({ type: GoogleIdentitySchema })
  google?: { id: string }
}

// Sparse: most rows have neither, and two rows must never claim one account.
UserSchema.index({ 'github.id': 1 }, { unique: true, sparse: true })
UserSchema.index({ 'google.id': 1 }, { unique: true, sparse: true })
```

GitHub's `id` is its numeric account id, which never changes; `login` can be renamed and is stored for display and logs only. Google's `id` is the OpenID `sub` claim, a string, likewise permanent. A row is matched by these ids, never by login or email once linked. One row may carry both: a person who signs in with GitHub one day and Google the next, with the same verified address, ends up with one account linked twice (§5.5).

The password hash becoming optional is the one change to an existing field. Nothing migrates: every existing row has one. `npm run migrate` builds the two new indexes; `migrate.spec.ts`'s per-collection index expectations gain them.

### 4.2 `UserView`

Unchanged. Whether an account has a password or a provider link is not something any screen needs yet, and `views.e2e-spec` holds `UserView` strict, so a field added for nothing would be a field to explain.

## 5. The sign-in flow

One flow, parameterised by provider. In code: an `OAuthProvider` interface with one implementation per provider (`GitHubProvider`, `GoogleProvider`), a `SocialSignInService` that owns the state cookie, the matching rule and the session, and four routes on `AuthController` — `GET /auth/:provider` and `GET /auth/:provider/callback` for `github` and `google`, spelled as two route pairs rather than a `:provider` parameter, so the OpenAPI document lists each and an unknown name is a plain 404 rather than a parsed one. Both pairs are under the auth rate-limit budget, and a pair answers 404 while its switch is `off`.

```ts
interface OAuthProvider {
  readonly name: 'github' | 'google'
  /** Where to send the browser. */
  authorizeUrl(state: string, redirectUri: string): string
  /** The provider's access token for `code`, or a thrown `ProviderError`. */
  exchangeCode(code: string, redirectUri: string): Promise<string>
  /**
   * Who the token belongs to. `email` is present only when the provider
   * vouches for it as verified; `member` is whether the allowlist admits them.
   */
  identity(token: string): Promise<{
    id: string
    display: string
    name: string | null
    email: string | null
    member: boolean
  }>
}
```

The real implementations are the only places `fetch` is called; every request has a 10-second timeout, and the token is used for the requests in §5.3 or §5.4 and then dropped, never stored.

### 5.1 `GET /api/v1/auth/{github|google}?redirect=<path>`

1. Draws 32 random bytes as the OAuth `state`.
2. Sets a signed cookie `quillet_oauth` carrying `{ provider, state, redirect }` — `HttpOnly`, `SameSite=Lax`, `Secure` under an https `BASE_URL`, `Path=/api/v1/auth`, `Max-Age=600`. Signed by `cookie-parser` with `SESSION_SECRET`, as the session cookie is. `Lax` is what lets the browser send it on the top-level navigation back from the provider. One cookie for both providers, with the provider inside it, so starting one flow supersedes the other rather than leaving two cookies to disagree.
3. Answers 302 to the provider's authorize URL (§5.3, §5.4).

`redirect` is the dashboard path to land on afterwards, the same value `/login?redirect=` carries. It is stored unchecked and _checked on the way out_ (§5.6), because the cookie is ours and the value is not.

### 5.2 `GET /api/v1/auth/{github|google}/callback?code=&state=` (or `?error=`)

1. Reads and clears the `quillet_oauth` cookie. No cookie, a `provider` that is not this route's, or a `state` that differs from the cookie's: refuse `oauth_state`.
2. `error=access_denied` from the provider (the person pressed Cancel or Deny): refuse `oauth_denied`. Any other `error`: refuse `oauth_failed`.
3. `exchangeCode`. A thrown `ProviderError`: refuse `oauth_failed`.
4. `identity`. `email === null`: refuse `oauth_no_email`. `member === false`: refuse `oauth_not_member`. A thrown `ProviderError`: refuse `oauth_failed`.
5. Find or create the account (§5.5), create a session, set the session cookie exactly as `login` does, and answer 302 to the redirect (§5.6).

**Refusing** means answering 302 to `/login?error=<code>&provider=<name>` — the dashboard's page, which knows the codes (§6) — after logging one `warn` line with the provider, the code and, for `oauth_failed`, the upstream status. Nothing about the person is logged on a refusal beyond the provider's display handle (the GitHub login; the Google email's domain, never the address), and never the token.

### 5.3 GitHub

- **Authorize:** `https://github.com/login/oauth/authorize` with `client_id`, `redirect_uri`, `scope=read:user user:email read:org`, `state`.
- **Exchange:** `POST https://github.com/login/oauth/access_token` with `Accept: application/json`. A non-2xx, a body with `error`, or no `access_token` is a `ProviderError`.
- **Identity:** every request carries `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28` and a `User-Agent` naming Quillet.
  - `GET https://api.github.com/user` → `id` (as a string), `login` (display), `name`.
  - `GET https://api.github.com/user/emails` → the entry that is both `primary` and `verified`, else `email: null`. An unverified address is never used: it is the one way a stranger could claim somebody else's account by email (§5.5).
  - **Membership**, checked on _every_ sign-in as Grafana does, so leaving the organisation ends GitHub sign-in the next time it is tried: for each allowed organisation, in configured order, `GET https://api.github.com/user/memberships/orgs/{org}`; a 200 whose `state` is `active` is a match and the loop stops. A 404 or 403 is "not this one". Any other status is a `ProviderError`. One request per listed organisation at most, no pagination, and private memberships count because the token has `read:org`.

### 5.4 Google

- **Authorize:** `https://accounts.google.com/o/oauth2/v2/auth` with `client_id`, `redirect_uri`, `response_type=code`, `scope=openid email profile`, `state`, and `prompt=select_account` so a person with several Google accounts picks the Workspace one rather than being signed in as whichever was last used. When exactly one domain is allowed, `hd=<domain>` is added as a hint; it narrows Google's account chooser and is not relied on for anything.
- **Exchange:** `POST https://oauth2.googleapis.com/token` with `grant_type=authorization_code`. A non-2xx or no `access_token` is a `ProviderError`.
- **Identity:** `GET https://openidconnect.googleapis.com/v1/userinfo` with `Authorization: Bearer <token>` → `sub` (id), `email`, `email_verified`, `hd`, `name`. `display` is the email's domain. `email` is used only when `email_verified` is `true`, else `email: null`.
  - **Membership** is `hd` lower-cased being in the allowed domains. `hd` is set only for Workspace accounts and only to the Workspace's domain, so it is what proves the account is the organisation's rather than a personal one that happens to use a similar address. A missing `hd` is "not a member". No further request is needed.

The userinfo endpoint rather than decoding the `id_token`: it answers the same claims over TLS from Google directly, so there is no signature to verify, no JWKS to fetch and cache, and the provider implementation stays the same shape as GitHub's.

### 5.5 Matching

In this order, the same for both providers, with `<provider>.id` standing for `github.id` or `google.id`:

1. A row with this `<provider>.id`: sign in as it. (Its `email` is left as it is; a person's provider email changing does not rewrite their Quillet address.)
2. Else a row with this verified `email`: link it by setting `<provider>` and sign in. This is how an account made by password becomes a provider one, and how one account comes to carry both providers, with no ceremony — and it is safe only because §5.3 and §5.4 refuse unverified addresses. If that row already carries a _different_ `<provider>.id`, refuse `oauth_failed` and log it: neither provider lets two accounts share a verified address, so this is a data problem rather than a case to design for.
3. Else create `{ email, name: name || display, <provider>: identity }`, with no `passwordHash`. A duplicate-key error on `email` or `<provider>.id` here is the race of two callbacks for the same person; retry step 1 once and then give up with `oauth_failed`.

**Password sign-in** for a row with no `passwordHash` verifies the decoy hash and answers the usual 401, so the response does not say the account exists.

### 5.6 The redirect

The `Location` on success is `safeRedirect(redirect)` — the same rules the dashboard's `lib/safe-redirect.ts` applies, ported to the API: a same-document path or `/`. It is written **relative**, never absolute, so the browser resolves it against whatever origin the callback was reached at; that is what makes the flow work through Vite's proxy and behind an ingress alike.

### 5.7 `GET /api/v1/auth/options`

Public, unauthenticated, not rate limited, cheap:

```json
{ "registration": "open", "github": true, "google": false }
```

`AuthOptionsView` joins the strict view schemas. It is the dashboard's only source for what to show on the sign-in page.

### 5.8 `POST /api/v1/auth/register` under `closed`

Answers 403 `forbidden` with `Registration is closed.` before the body is validated, so nothing about the request is inspected.

## 6. Dashboard

**`/login`** fetches `auth/options` (a query, retried like any other, and a failure to fetch shows the password form alone rather than an error page: signing in must not depend on this call).

- `github: true` adds **Continue with GitHub**, and `google: true` adds **Continue with Google**, under the form: each a plain link to `/api/v1/auth/<provider>` carrying the page's own `redirect` search value, a full navigation rather than a fetch, because the response is a redirect to another site. Both on: two buttons, GitHub first.
- `registration: 'closed'` removes the "No account yet? Create one" line.
- `?error=<code>&provider=<name>` shows one banner, tone `error`, with the sentence for that code, naming the provider; an unknown code gets the generic one:

| Code               | Sentence                                                                              |
| ------------------ | ------------------------------------------------------------------------------------- |
| `oauth_denied`     | {Provider} sign-in was cancelled.                                                     |
| `oauth_state`      | That sign-in link has expired. Try again.                                             |
| `oauth_no_email`   | Your {Provider} account has no verified email address, so it cannot be used here.     |
| `oauth_not_member` | Your GitHub account is not in an organisation that is allowed to sign in here.        |
|                    | Your Google account is not in a domain that is allowed to sign in here.               |
| `oauth_no_account` | There is no account here for your {Provider} address, and registration is closed. (2026-10-25) |
| anything else      | {Provider} sign-in did not complete. Try again in a moment.                           |

An unknown or missing `provider` reads as "Sign-in" in place of "{Provider} sign-in". When the provider is unknown, the two "Your {Provider} account …" sentences drop the name ("Your account has no verified email address…", "Your account is not in an organisation…"), so the word "provider" never appears on a banner.

**`/register`** redirects to `/login` in `beforeLoad` when options say `closed`. The API's 403 is still filed into the form's banner by `useApiForm`, for a form that was open when it loaded.

**After a provider sign-in** the browser arrives by full page load with the session cookie set, so the `_app` guard's `me` query is simply fresh; nothing in `session.ts` changes.

Copy joins `lib/copy.ts`: `continueWith(provider)` and the sentences in the table above.

## 7. Security notes

- **State** is a random value in a signed, short-lived, path-scoped cookie, compared on return together with the provider: the CSRF protection OAuth requires.
- **Email trust** rests entirely on the provider's verified flag: GitHub's `verified` on the address, Google's `email_verified`. An OAuth client is allowed to see unverified addresses; this design never uses one.
- **The lists are the allowlist**, checked every sign-in. `AUTH_REGISTRATION=closed` plus a provider `on` with a real list is the configuration the request asked for: strangers cannot register, and only organisation members can get in.
- **Google's `hd`, not the email's domain.** A personal account can have any address, including one at a domain the Workspace also uses through an alias; only Workspace accounts carry `hd`, and Google sets it. Checking the address's domain instead would admit anyone who could register a matching address anywhere.
- **The client secrets** travel in the two `*_CLIENT_SECRET` variables only, are never logged, and the chart keeps them in the Secret.
- **Rate limiting** covers all four provider routes under the existing per-address auth budget. A callback does an upstream exchange per hit, and the budget is what stops a stream of garbage `code`s costing us provider API calls.
- **Tokens are transient.** A provider token lives for the length of one callback. Nothing is revoked on sign-out because nothing is kept.

## 8. Testing

**API, unit**, for each provider implementation with `fetch` stubbed (`github-provider.spec.ts`, `google-provider.spec.ts`): the authorize URL's parameters; the exchange's failure modes; GitHub's primary-and-verified rule and the org loop's 200/404/other handling; Google's `email_verified` and `hd` rules.

**API, end-to-end**, in `auth-oauth.e2e-spec.ts`, with both providers replaced by stubs in the test app, so the flow is exercised once per provider with a table of identities:

- Switch `off`: that provider's two routes 404, and `options` reports it `false`.
- The start route sets the cookie and redirects to the provider with the configured client id, the callback URL built from `BASE_URL` and the cookie's state.
- Callback with no cookie, with a mismatched state, and with the other provider's cookie: refused `oauth_state`, no session.
- `error=access_denied`: refused `oauth_denied`.
- No verified email: refused `oauth_no_email`.
- Not a member: refused `oauth_not_member`, no account created — also when the person _has_ an account.
- Member: a new account is created with the provider's name and email, the session cookie is set, and the redirect is the safe form of the cookie's `redirect`.
- Member whose verified email matches a password account: that account is signed in and now carries the provider; the password still works afterwards.
- Member whose verified email matches an account linked to the _other_ provider: one row, both links.
- Second sign-in matches by provider id even after the account's email was changed.
- A provider-only account: password login answers 401.
- `AUTH_REGISTRATION=closed` (amended 2026-10-25): register answers 404 `not_found`; a provider sign-in with no matching account is refused `oauth_no_account` and creates none, while an existing account is still signed in and linked; `options` reports `closed`.
- Config: each switch `on` without each of its three variables names each one; both lists are lower-cased and de-duplicated.

**Dashboard, unit** (`test/routes/login.test.tsx`, `register.test.tsx`): each provider link appears only when options say so and carries the redirect; "Create one" disappears under `closed`; each error code shows its sentence with the provider named; the register route redirects under `closed`; an options fetch that fails still renders the password form.

**Not tested against the providers themselves.** No Playwright test drives a real OAuth client; the browser suite keeps its registration-based seeding, which works because `api.env` leaves `AUTH_REGISTRATION` at its default.

## 9. Documentation

- `README.md`: a **Sign in with GitHub or Google** section — create the OAuth App or client, the callback URLs, the GitHub org-approval caveat, Google's localhost-only-http rule, the nine variables — and a sentence under the rate-limit paragraph that the provider routes share the auth budget. A **Closing registration** paragraph. The `/api/v1/*` row of the routes table already covers the new paths.
- `.env.example`: the nine variables, each with a comment; the `BASE_URL` comment gains the Vite sentence from §3.
- `charts/quillet/README.md`: the values.
- `docs/feature-status.md`: a row, _Sign in with GitHub or Google, and closed registration_, implemented on both sides, evidence naming the suites in §8.
- `openapi.json` regenerated.

## 10. Not in this design

- GitHub teams, Google groups, or a per-user allowlist. Organisations and domains are what the user asked for.
- Turning password sign-in off, or forcing existing accounts onto a provider.
- Showing on a profile that an account is linked, or unlinking it.
- An invitation flow for people outside the organisation. With registration closed, an owner adds a member by email once that person has signed in through a provider, as today.
- A third provider. The `OAuthProvider` boundary is where one would go; adding it means a switch, three variables, an implementation, a `users` field and index, an `options` flag and a button.

## 11. Verification

1. Register an OAuth App on GitHub with callback `http://localhost:5173/api/v1/auth/github/callback`, and an OAuth client in Google Cloud Console with redirect URI `http://localhost:5173/api/v1/auth/google/callback`. Set `BASE_URL=http://localhost:5173`, both switches `on`, the ids and secrets, `AUTH_GITHUB_ALLOWED_ORGS` to an organisation you are in and `AUTH_GOOGLE_ALLOWED_DOMAINS` to your Workspace domain. `npm run dev`.
2. Open http://localhost:5173/login — **Continue with GitHub** and **Continue with Google** are under the form. Press the first, authorise on GitHub — you land on **Projects**, signed in, with your GitHub name in the chrome. Sign out, press the second, pick your Workspace account — signed in again, as the same account if the addresses match.
3. Sign out. Set `AUTH_GITHUB_ALLOWED_ORGS` to an organisation you are not in and `AUTH_GOOGLE_ALLOWED_DOMAINS` to a domain that is not yours, restart, press each button — back on **Sign in** with "Your GitHub account is not in an organisation that is allowed to sign in here." and "Your Google account is not in a domain that is allowed to sign in here."
4. Set `AUTH_REGISTRATION=closed`, restart, open `/login` — no "Create one" line; open `/register` directly — you are sent to `/login`; `curl -X POST /api/v1/auth/register` answers 403.
5. `npm test` and `npm run lint` pass; `npm run openapi` leaves `openapi.json` unchanged.
