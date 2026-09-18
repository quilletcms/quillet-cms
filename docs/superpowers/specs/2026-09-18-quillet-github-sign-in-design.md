# Quillet — Sign in with GitHub, and closing registration

Status: drafted 2026-09-18 from a conversation in which every decision below was confirmed; the recommended option is taken wherever the user did not choose. Extends the authentication section of `2026-09-09-quillet-cms-design.md`; where this document is silent, that one applies.

The request is two lines — *"add ability to login with GitHub and ability to remove (disable) registration flow. That will help us to block unknown users from creating accounts and use CMS for their needs"* — with two rulings given afterwards: both are **environment settings, not admin UI**, and the GitHub half should work **the way Grafana's GitHub authentication does**: the operator registers an OAuth App, puts its client id and secret in the configuration, names the GitHub organisations whose members may sign in, and a person who is in one of them gets an account on first sign-in.

## 1. What this adds

Two things, which together close the instance to strangers:

1. **Registration can be closed.** `AUTH_REGISTRATION=closed` turns the password sign-up route off for everyone. The dashboard hides the form. Every account that already exists keeps working, password and all.
2. **Sign in with GitHub.** An OAuth App's client id and secret, plus a list of allowed GitHub organisations, add a "Continue with GitHub" button to the sign-in page. A member of a listed organisation signs in, and is given an account if they do not have one — **whether or not registration is closed**, because organisation membership is the allowlist. A GitHub user who is in none of the listed organisations is refused, even if they already have a Quillet account.

Out of scope: an admin screen for any of this; other identity providers; GitHub *teams* as a finer allowlist; mapping GitHub roles onto project roles; unlinking a GitHub identity; turning password sign-in off; an invitation flow for people with no account.

## 2. How Grafana does it, and what is taken from it

Grafana's `[auth.github]` section has `client_id`, `client_secret`, `scopes`, `allowed_organizations` and `allow_sign_up`; `[users] allow_sign_up` governs the ordinary form. There is no organisation-level credential: at sign-in the person authorises the OAuth App, GitHub hands back a token that belongs to *them*, and Grafana reads their organisation memberships with it. The organisation list is compared against what that token reveals.

Quillet takes the same shape with these names:

| Grafana                                    | Quillet                                 |
| ------------------------------------------ | --------------------------------------- |
| `[users] allow_sign_up`                    | `AUTH_REGISTRATION=open\|closed`        |
| `[auth.github] enabled`                    | `AUTH_GITHUB=on\|off`                   |
| `[auth.github] client_id`                  | `AUTH_GITHUB_CLIENT_ID`                 |
| `[auth.github] client_secret`              | `AUTH_GITHUB_CLIENT_SECRET`             |
| `[auth.github] allowed_organizations`      | `AUTH_GITHUB_ALLOWED_ORGS`              |
| `[auth.github] allow_sign_up`              | always on — see §1                      |
| `[auth.github] scopes`                     | fixed: `read:user user:email read:org`  |

`allow_sign_up` for GitHub is not a setting here because the user asked for exactly one behaviour: an organisation member can sign in. A setting that could turn that off would make "closed" mean two different things in two places.

**The organisation side.** If the GitHub organisation has *third-party application access restrictions* enabled (the default for organisations created recently), an organisation owner has to approve the OAuth App once, or members' tokens will not reveal that organisation and every sign-in is refused as "not a member". The README says so next to the setup steps.

## 3. Configuration

Five variables, in `config.schema.ts` beside `AUTH_RATE_LIMIT`, and therefore in `.env.example`, `turbo.json`'s `globalPassThroughEnv` and the Helm chart, each of which has a test that fails when one is missing.

| Variable                    | Values                        | Default | Notes                                                                                   |
| --------------------------- | ----------------------------- | ------- | --------------------------------------------------------------------------------------- |
| `AUTH_REGISTRATION`         | `open`, `closed`              | `open`  | `closed`: `POST /auth/register` answers 403 and the dashboard hides the form.          |
| `AUTH_GITHUB`               | `on`, `off`                   | `off`   | The switch. Under `off` the three below are ignored, the way `ASSET_S3_*` is under `disk`. |
| `AUTH_GITHUB_CLIENT_ID`     | the OAuth App's client id     | —       | Required under `on`.                                                                    |
| `AUTH_GITHUB_CLIENT_SECRET` | the OAuth App's client secret | —       | Required under `on`. A secret: the chart keeps it in the Secret.                        |
| `AUTH_GITHUB_ALLOWED_ORGS`  | comma-separated org logins    | —       | Required under `on`, at least one entry. Compared case-insensitively.                   |

A switch rather than "both set enables it", for the same reason the S3 group has one: `env-example.spec.ts` requires every variable in the template to carry a non-empty value, so the template ships `AUTH_GITHUB=off` with placeholder id, secret and orgs beside it, and a copied `.env` boots without a GitHub button that could only fail. `superRefine` adds one issue per missing variable under `on`, so a misconfiguration is fixed in one pass.

The typed config gains:

```ts
auth: {
  registration: 'open' | 'closed'
  /** `null` under `AUTH_GITHUB=off`. */
  github: { clientId: string; clientSecret: string; allowedOrgs: string[] } | null
}
```

`allowedOrgs` is lower-cased and de-duplicated at parse time, once, so the comparison in §5.3 is a plain `includes`.

**The callback URL** the operator registers on GitHub is `${BASE_URL}/api/v1/auth/github/callback`. In a checkout that runs the dashboard through Vite, `BASE_URL` has to be `http://localhost:5173` for GitHub sign-in to work, because Vite proxies `/api` to the API and the browser is on Vite's origin — `apps/dashboard/e2e/api.env` already sets it that way for the same reason. `.env.example`'s comment on `BASE_URL` says so.

**The Helm chart** gains `config.authRegistration` (`open`), `auth.github.enabled` (`false`), `auth.github.clientId`, `auth.github.allowedOrgs` and `secret.githubClientSecret`. The ConfigMap carries `AUTH_REGISTRATION` and `AUTH_GITHUB`, and under `enabled` the client id and the org list; the Secret carries `AUTH_GITHUB_CLIENT_SECRET` under `enabled`, and `existingSecret` may supply it instead, as it may `ASSET_SIGNING_SECRET`. The chart README's values table gains the rows.

## 4. Data model

### 4.1 `users`

```ts
@Schema({ collection: 'users', timestamps: true })
export class User {
  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  email!: string

  /** Absent for an account created by GitHub sign-in that has never set a password. */
  @Prop()
  passwordHash?: string

  @Prop({ required: true })
  name!: string

  /** The GitHub account this one is linked to, once it has signed in that way. */
  @Prop({ type: GitHubIdentitySchema })
  github?: { id: number; login: string }
}

// Sparse: most rows have no `github`, and two rows must never claim one account.
UserSchema.index({ 'github.id': 1 }, { unique: true, sparse: true })
```

`id` is GitHub's numeric account id, which never changes; `login` can be renamed and is stored for display and logs only. A row is matched by `github.id`, never by `login`.

The password hash becoming optional is the one change to an existing field. Nothing migrates: every existing row has one. `npm run migrate` builds the new index; `migrate.spec.ts`'s per-collection index expectations gain it.

### 4.2 `UserView`

Unchanged. Whether an account has a password or a GitHub link is not something any screen needs yet, and `views.e2e-spec` holds `UserView` strict, so a field added for nothing would be a field to explain.

## 5. The GitHub flow

Two routes on `AuthController`, both under the auth rate-limit budget, both answering 404 when `AUTH_GITHUB=off`.

### 5.1 `GET /api/v1/auth/github?redirect=<path>`

1. Draws 32 random bytes as the OAuth `state`.
2. Sets a signed cookie `quillet_oauth` carrying `{ state, redirect }` — `HttpOnly`, `SameSite=Lax`, `Secure` under an https `BASE_URL`, `Path=/api/v1/auth/github`, `Max-Age=600`. Signed by `cookie-parser` with `SESSION_SECRET`, as the session cookie is. `Lax` is what lets the browser send it on the top-level navigation back from GitHub.
3. Answers 302 to `https://github.com/login/oauth/authorize` with `client_id`, `redirect_uri` (§3), `scope=read:user user:email read:org` and `state`.

`redirect` is the dashboard path to land on afterwards, the same value `/login?redirect=` carries. It is stored unchecked and *checked on the way out* (§5.4), because the cookie is ours and the value is not.

### 5.2 `GET /api/v1/auth/github/callback?code=&state=` (or `?error=`)

1. Reads and clears the `quillet_oauth` cookie. No cookie, or a `state` that differs from the cookie's: refuse `github_state`.
2. `error=access_denied` from GitHub (the person pressed Cancel): refuse `github_denied`. Any other `error`: refuse `github_failed`.
3. Exchanges `code` at `https://github.com/login/oauth/access_token` with `Accept: application/json`. A non-2xx, a body with `error`, or no `access_token`: refuse `github_failed`.
4. `GET https://api.github.com/user` for `id`, `login` and `name`.
5. `GET https://api.github.com/user/emails` for the entry that is both `primary` and `verified`. None: refuse `github_no_email`. An unverified address is never used: it is the one way a stranger could claim somebody else's account by email (§5.3).
6. Membership (§5.3). Not a member of any listed organisation: refuse `github_not_member`.
7. Find or create the account (§5.3), create a session, set the session cookie exactly as `login` does, and answer 302 to the redirect (§5.4).

Every GitHub request carries `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28` and a `User-Agent` naming Quillet, and has a 10-second timeout. The token is used for these requests and then dropped: it is not stored anywhere.

**Refusing** means answering 302 to `/login?error=<code>` — the dashboard's page, which knows the codes (§6) — after logging one `warn` line with the code and, for `github_failed`, the upstream status. Nothing about the person is logged on a refusal beyond the GitHub login, and never the token or the email.

### 5.3 Membership and matching

**Membership** is checked on *every* sign-in, not only the first, as Grafana does: leaving the organisation ends GitHub sign-in the next time it is tried. For each allowed organisation, in the configured order, `GET https://api.github.com/user/memberships/orgs/{org}`; a 200 whose `state` is `active` is a match and the loop stops. A 404 or 403 is "not this one". Any other status is `github_failed`. One request per listed organisation at most, no pagination, and private memberships count because the token has `read:org`.

**Matching**, in this order:

1. A row with this `github.id`: sign in as it. (Its `email` is left as it is; a person's GitHub primary email changing does not rewrite their Quillet address.)
2. Else a row with this verified primary `email`: link it by setting `github` and sign in. This is how an account made by password becomes a GitHub one, with no ceremony, and it is safe only because step 5 of §5.2 refuses unverified addresses. If that row already carries a *different* `github.id`, refuse `github_failed` and log it: GitHub does not let two accounts share a verified address, so this is a data problem rather than a case to design for.
3. Else create `{ email, name: name || login, github: { id, login } }`, with no `passwordHash`. A duplicate-key error on `email` or `github.id` here is the race of two callbacks for the same person; retry step 1 once and then give up with `github_failed`.

**Password sign-in** for a row with no `passwordHash` verifies the decoy hash and answers the usual 401, so the response does not say the account exists.

### 5.4 The redirect

The `Location` on success is `safeRedirect(redirect)` — the same rules the dashboard's `lib/safe-redirect.ts` applies, ported to the API: a same-document path or `/`. It is written **relative**, never absolute, so the browser resolves it against whatever origin the callback was reached at; that is what makes the flow work through Vite's proxy and behind an ingress alike.

### 5.5 `GET /api/v1/auth/options`

Public, unauthenticated, not rate limited, cheap:

```json
{ "registration": "open", "github": true }
```

`AuthOptionsView` joins the strict view schemas. It is the dashboard's only source for what to show on the sign-in page.

### 5.6 `POST /api/v1/auth/register` under `closed`

Answers 403 `forbidden` with `Registration is closed.` before the body is validated, so nothing about the request is inspected.

## 6. Dashboard

**`/login`** fetches `auth/options` (a query, retried like any other, and a failure to fetch shows the password form alone rather than an error page: signing in must not depend on this call).

- `github: true` adds **Continue with GitHub** under the form: a plain link to `/api/v1/auth/github` carrying the page's own `redirect` search value, a full navigation rather than a fetch, because the response is a redirect to another site.
- `registration: 'closed'` removes the "No account yet? Create one" line.
- `?error=<code>` shows one banner, tone `error`, with the sentence for that code; an unknown code gets the generic one:

| Code                | Sentence                                                                 |
| ------------------- | ------------------------------------------------------------------------ |
| `github_denied`     | GitHub sign-in was cancelled.                                            |
| `github_state`      | That sign-in link has expired. Try again.                                |
| `github_no_email`   | Your GitHub account has no verified email address, so it cannot be used here. |
| `github_not_member` | Your GitHub account is not in an organisation that is allowed to sign in here. |
| anything else       | GitHub sign-in did not complete. Try again in a moment.                  |

**`/register`** redirects to `/login` in `beforeLoad` when options say `closed`. The API's 403 is still filed into the form's banner by `useApiForm`, for a form that was open when it loaded.

**After GitHub sign-in** the browser arrives by full page load with the session cookie set, so the `_app` guard's `me` query is simply fresh; nothing in `session.ts` changes.

Copy joins `lib/copy.ts`: `continueWithGitHub` and the sentences in the table above.

## 7. Security notes

- **State** is a random value in a signed, short-lived, path-scoped cookie, compared on return: the CSRF protection OAuth requires.
- **Email trust** rests entirely on GitHub's `verified` flag. An OAuth App is allowed to see unverified addresses; this design never uses one.
- **The organisation list is the allowlist**, checked every sign-in. `AUTH_REGISTRATION=closed` plus `AUTH_GITHUB=on` with a real org list is the configuration the request asked for: strangers cannot register, and only organisation members can get in through GitHub.
- **The client secret** travels in `AUTH_GITHUB_CLIENT_SECRET` only, is never logged, and the chart keeps it in the Secret.
- **Rate limiting** covers both GitHub routes under the existing per-address auth budget. The callback does an upstream exchange per hit, and the budget is what stops a stream of garbage `code`s costing us GitHub API calls.
- **Tokens are transient.** The GitHub token lives for the length of one callback. Nothing is revoked on sign-out because nothing is kept.

## 8. Testing

**API, end-to-end**, in `auth-github.e2e-spec.ts`, with the GitHub HTTP calls behind one injectable `GitHubClient` (`authorizeUrl`, `exchangeCode`, `user`, `primaryVerifiedEmail`, `isMemberOf`) that the test app replaces with a stub; the real one is the only place `fetch` is called:

- `AUTH_GITHUB=off`: both routes 404, and `options` says `github: false`.
- The start route sets the cookie and redirects to GitHub with the configured client id, the callback URL built from `BASE_URL`, the three scopes and the cookie's state.
- Callback with no cookie, and with a mismatched state: refused `github_state`, no session.
- `error=access_denied`: refused `github_denied`.
- No verified primary email: refused `github_no_email`.
- Not a member of any listed org: refused `github_not_member`, no account created — also when the person *has* an account.
- Member: a new account is created with the GitHub name and email, the session cookie is set, and the redirect is the safe form of the cookie's `redirect`.
- Member whose verified email matches a password account: that account is signed in and now carries `github`; the password still works afterwards.
- Second sign-in matches by `github.id` even after the account's email was changed.
- A GitHub-only account: password login answers 401.
- `AUTH_REGISTRATION=closed`: register answers 403 `forbidden`; GitHub sign-in still creates the org member's account; `options` reports `closed`.
- Config: `AUTH_GITHUB=on` without each of the three variables names each one; `AUTH_GITHUB_ALLOWED_ORGS` is lower-cased and de-duplicated.

**Dashboard, unit** (`test/routes/login.test.tsx`, `register.test.tsx`): the GitHub link appears only when options say so and carries the redirect; "Create one" disappears under `closed`; each error code shows its sentence; the register route redirects under `closed`; an options fetch that fails still renders the password form.

**Not tested against GitHub itself.** No Playwright test drives a real OAuth App; the browser suite keeps its registration-based seeding, which works because `api.env` leaves `AUTH_REGISTRATION` at its default.

## 9. Documentation

- `README.md`: a **Sign in with GitHub** section — create the OAuth App, the callback URL, the org-approval caveat, the five variables — and a sentence under the rate-limit paragraph that both GitHub routes share the auth budget. A **Closing registration** paragraph. The `/api/v1/*` row of the routes table already covers the new paths.
- `.env.example`: the five variables, each with a comment; the `BASE_URL` comment gains the Vite sentence from §3.
- `charts/quillet/README.md`: the values.
- `docs/feature-status.md`: a row, *Sign in with GitHub and closed registration*, implemented on both sides, evidence naming the suites in §8.
- `openapi.json` regenerated.

## 10. Not in this design

- GitHub teams, or a per-user allowlist. Organisations are what the user asked for.
- Turning password sign-in off, or forcing existing accounts onto GitHub.
- Showing on a profile that an account is linked, or unlinking it.
- An invitation flow for people outside the organisation. With registration closed, an owner adds a member by email once that person has signed in through GitHub, as today.
- Any other identity provider. The `GitHubClient` boundary is where a second one would go, and nothing here is named generically to pretend it already fits.

## 11. Verification

1. Register an OAuth App on GitHub with callback `http://localhost:5173/api/v1/auth/github/callback`. Set `BASE_URL=http://localhost:5173`, `AUTH_GITHUB=on`, the id and secret, and `AUTH_GITHUB_ALLOWED_ORGS` to an organisation you are in. `npm run dev`.
2. Open http://localhost:5173/login — **Continue with GitHub** is under the form. Press it, authorise on GitHub — you land on **Projects**, signed in, with your GitHub name in the chrome.
3. Sign out. Set `AUTH_GITHUB_ALLOWED_ORGS` to an organisation you are not in, restart, press the button again — back on **Sign in** with "Your GitHub account is not in an organisation that is allowed to sign in here."
4. Set `AUTH_REGISTRATION=closed`, restart, open `/login` — no "Create one" line; open `/register` directly — you are sent to `/login`; `curl -X POST /api/v1/auth/register` answers 403.
5. `npm test` and `npm run lint` pass; `npm run openapi` leaves `openapi.json` unchanged.
