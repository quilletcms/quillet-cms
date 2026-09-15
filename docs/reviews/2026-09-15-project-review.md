# Project review: security, structure, and implementation

Date: 2026-09-15  
Status: R1-R5 implemented and verified on 2026-09-15. The findings below are
kept as written, as the record of what was found; see "Resolution" under each
for what changed. The two items under "Additional security hardening" (CSP,
origin checks) and the DocumentsService refactor are **not** done.

## Summary

The project has solid foundations: separate management and delivery APIs,
centralized authorization, signed sessions, transactional writes, generated API
types, and substantial test coverage.

Address the two high-priority denial-of-service findings before exposing the
application to untrusted users. Follow with session cache isolation, atomic
delivery cache updates, and test isolation.

| ID | Priority | Finding | Evidence |
| --- | --- | --- | --- |
| R1 | High | Regex safety check accepts an unsafe pattern | Isolated reproduction |
| R2 | High | Expensive key verification precedes rate limiting | Source review |
| R3 | Medium | Session expiry leaves authenticated data cached | Source review |
| R4 | Medium | Publishing can race with cache insertion | Source review |
| R5 | Medium | Test harness overrides the configured Redis database | Isolated reproduction |

There is currently no CI. The verification recommendations below describe a
local workflow; CI automation is a future option.

## Scope and limitations

- Reviewed authentication, authorization, delivery caching, schema validation,
  asset handling, dashboard session handling, test setup, and project structure.
- Ran bounded, isolated Node reproductions for the regex safety helper and the
  test Redis URL helper. These exercised extracted helper logic, not the full
  application.
- Did not run the full tests or build: dependencies were absent and the available
  Node version was 22.17.0, while the project requires Node 26.
- Did not perform an end-to-end exploit test, load test, or dependency
  vulnerability audit. Source-level findings below identify their evidence and
  remaining verification work.

## Findings

### R1 — High: regex safety check can be bypassed

**Code:** [meta-validation.ts](../../apps/api/src/schemas/meta-validation.ts),
`mayBacktrack()` and `startsWithFixedAtom()` (reviewed near lines 564 and 711).

The safety check treats a fixed leading character as making a repeated group
safe without establishing whether the rest of the group can consume the same
character. This permits ambiguous repetition.

**Observed evidence:**

| Pattern | Rejected by project helper | Match against 30 `a` characters followed by `!` |
| --- | --- | --- |
| `^(a+)+$` | Yes | Exceeded the 1.5-second process timeout |
| `^(aa*)+$` | No | Exceeded the 1.5-second process timeout |

The matching processes were terminated at the timeout. These results were
obtained on Node 22; repeat the regression on the supported Node 26 runtime.

**Impact:** a schema author can submit a pattern that passes this check but
blocks the shared event loop during validation, affecting other projects served
by the process.

**Recommendation:** use a linear-time regex engine with an explicitly supported
syntax, or isolate validation in workers that can be terminated. Additional
pattern heuristics alone are a fragile security boundary. Preserve the current
pattern and schema size limits as supplementary controls.

**Verification after a fix:** add regressions for accepted unsafe patterns and
verify bounded validation time on Node 26. Test the complete schema-save and
document-validation paths as well as the helper.

Reference: [Ajv security guidance](https://github.com/ajv-validator/ajv/blob/master/docs/security.md).

**Resolution.** The specific hole is closed: a fixed leading atom now counts as
a disambiguator only when the rest of the body cannot consume the same character
(`leadingAtom` and `reachesInto` in `meta-validation.ts`). Four new refusals and
two new acceptances are in `meta-validation.spec.ts`. All four newly-refused
patterns were confirmed to exceed a three-second kill on Node 26.8.2, and the
two newly-accepted ones are genuinely unambiguous.

The engine-level fix was **not** taken, by decision: RE2 refuses lookarounds,
which this gate permits today and stored schemas may rely on, and it is a native
module on a musl image. `docs/regex-engine.md` records the cost, the breakage
and the order to do it in, and `mayBacktrack`'s docblock now says plainly that
it is a denylist.

### R2 — High: expensive key verification happens before rate limiting

**Code:** [keys.service.ts](../../apps/api/src/keys/keys.service.ts), `verify()`
(near line 105), and
[delivery.controller.ts](../../apps/api/src/delivery/delivery.controller.ts),
`@UseGuards(DeliveryKeyGuard, DeliveryRateLimitGuard)` (near line 71).

Every key attempt performs Argon2 verification, including nonexistent keys via a
decoy hash. Delivery rate limiting runs afterward. Invalid credentials never
reach that limiter, and valid requests that ultimately receive `429` have
already incurred the expensive verification work.

**Impact:** unauthenticated traffic can consume password-hashing resources
without encountering the delivery rate limit. The extent of service degradation
has not been measured under load.

**Recommendation:**

- Add a pre-authentication request budget and bounded verification concurrency.
- Consider fast digest/HMAC verification for cryptographically random API
  secrets; retain Argon2 for human passwords. Plan compatibility or rotation for
  existing stored key hashes.
- Batch or throttle `lastUsedAt` updates instead of writing on every successful
  read.

**Verification after a fix:** send repeated invalid keys and confirm rejection
occurs before expensive verification once the budget is exhausted. Measure
latency and resource usage for valid, invalid, and rate-limited traffic.

**Resolution.** Three changes, covered by `delivery-preauth.e2e-spec.ts` and
`semaphore.spec.ts`:

- `DeliveryPreAuthGuard` counts per address and is mounted *ahead* of
  `DeliveryKeyGuard`. The per-key budget cannot be moved in front of the key
  guard — it has no key to count until that one has run — which is why there are
  now two budgets. Default 1200/address/minute (`DELIVERY_PREAUTH_RATE_LIMIT`),
  set well above legitimate traffic because it is not there to shape it.
- A `Semaphore` (`KEY_VERIFY_CONCURRENCY`, default 4) bounds how many Argon2
  verifications hash at once, decoy included — a decoy that skipped the queue
  would return sooner than a real miss under load, which is the timing the decoy
  exists to hide.
- `lastUsedAt` is written at a minute's resolution, guarded by both the stored
  value and what this process last sent, since the write is not awaited.

HMAC verification was not adopted: it touches stored credentials and needs a
rotation path, and the two changes above bound the work without that risk.
Latency and resource usage under load were **not** measured.

### R3 — Medium: expired sessions leave authenticated data cached

**Code:** [__root.tsx](../../apps/dashboard/src/routes/__root.tsx), the `401`
handler (near line 51);
[auth.ts](../../apps/dashboard/src/api/hooks/auth.ts), `useLogin()` (near line
44); and [keys.ts](../../apps/dashboard/src/api/keys.ts).

Explicit logout clears the query cache, but the general `401` handler removes
only `me`. Login then replaces only `me`. Project and document query keys do not
include the signed-in user identity. The route guard's own session-expiry
redirect also needs to participate in cache cleanup.

**Impact:** if user A's session expires and user B signs in in the same tab,
cached data belonging to A can remain available to the UI while B's requests
refresh. This is a client cache isolation issue; it does not establish a bypass
of server-side authorization.

**Recommendation:** centralize session-loss and identity-change handling. Cancel
outstanding queries, clear authenticated data, and reset relevant router state
before showing a new user's session. Alternatively, partition authenticated
caches by identity and retire the previous partition.

**Verification after a fix:** add a browser regression for A → session expiry →
B in the same tab, including delayed requests from A. Confirm that A's projects
and document content never appear in B's session.

**Resolution.** `apps/dashboard/src/api/session.ts` now holds both moments:
`endSession` cancels outstanding queries before clearing (a request still in
flight would otherwise write its answer in *after* the clear) and `beginSession`
clears before seeding `me`. All three paths use them — the app-wide 401 handler,
the `_app` guard's redirect, and `useLogin`/`useLogout`. Covered by
`apps/dashboard/test/session.test.tsx`, which is a jsdom regression through the
real route tree rather than the browser regression asked for; the Playwright
suite was not extended (it cannot be run safely from this worktree).

### R4 — Medium: publishing can race with cache insertion

**Code:** [delivery-cache.service.ts](../../apps/api/src/delivery/delivery-cache.service.ts),
`remember()` (near line 413).

The cache generation check and the subsequent Redis `SET` are separate
operations. A publish between them can invalidate the cache before an older
response is inserted. That stale response can remain addressable for the
one-hour TTL. The code comment explicitly acknowledges this window.

**Impact:** delivery can continue serving old content after a successful publish
until another invalidation or expiry. The race was identified from the operation
ordering; it was not reproduced against a running Redis instance.

**Recommendation:** make generation comparison and cache insertion atomic with
a Lua script, or include the generation in cache keys so old-generation writes
cannot become current reads.

**Verification after a fix:** write a deterministic concurrency test that pauses
a cache fill before insertion, publishes newer content, resumes the fill, and
confirms subsequent reads return the new content.

**Resolution.** The comparison and the write are one Lua script
(`SET_IF_GENERATION`, defined on the client in `redis.module.ts`), so Redis runs
them with nothing interleaved and the window is gone rather than narrowed. The
regression in `delivery-cache.spec.ts` was confirmed to fail against the old
two-step body before the fix was restored.

### R5 — Medium: test isolation ignores the configured Redis database

**Code:** [setup.ts](../../apps/api/test/setup.ts), `testRedisUrl()` (near line
64) and `redis.flushdb()` (near line 230).

The harness replaces the database in `TEST_REDIS_URL` with the Jest worker number
and subsequently flushes that database.

**Observed evidence:** with `JEST_WORKER_ID=1`, the helper changes
`redis://localhost:6381/8` to `redis://localhost:6381/1`.

**Impact:** two test runs pointed at different databases on the same Redis server
still collide for matching worker IDs. One run can erase another's sessions,
rate limits, and caches. The README's suggestion that different database numbers
isolate concurrent runs is therefore incorrect for this harness.

**Recommendation:** give each concurrent run a dedicated Redis instance or a
unique key namespace. Avoid flushing externally supplied databases, and update
the README to match the chosen isolation scheme.

**Verification after a fix:** run two suites concurrently and confirm that setup
and cleanup in either run cannot remove the other's data.

**Resolution.** Isolation is now a key namespace rather than a database.
`REDIS_KEY_PREFIX` (default `q:`, so deployed keys are unchanged) is the whole of
Quillet's namespace and is applied by the client's `keyPrefix`; `testRedisUrl`
leaves the configured database exactly where it was, each run takes
`q:t<random>w<worker>:`, and cleanup deletes that namespace instead of calling
`flushdb`. The one place `keyPrefix` does not reach is `SCAN`'s `MATCH`, which
`DeliveryCacheService.purge` handles by hand.

Verified as asked: two full runs of `auth delivery-cache health environments`
started together against the *same* database (`redis://localhost:6393/8`) both
passed 68/68. The README's advice, which was wrong for the old harness, has been
rewritten.

## Structure and maintainability

### Split document responsibilities while preserving transaction ownership

[DocumentsService](../../apps/api/src/documents/documents.service.ts) spans
roughly 2,350 lines and combines write orchestration, schema binding, reference
validation, asset checks, and deletion policy.

Extract cohesive policies such as binding rules, reference checks, and deletion
constraints. Keep transaction orchestration explicit and ensure extracted
operations receive the same session. Prefer incremental refactoring protected
by behavior tests.

### Keep comments focused on current invariants

Many comments contain long accounts of historical fixes. Some security claims
are stronger than the implementation guarantees, as the regex finding shows.

Keep the invariant and non-obvious rationale beside the code. Move historical
context and larger tradeoffs into focused architecture documents, linked where
needed. Update comments when behavior changes.

## Additional security hardening

These are recommendations, not confirmed exploits from this review.

- Add a dashboard Content Security Policy, including frame protection. Tailor
  the policy to the actual production bundle and verify that editors and asset
  previews still work.
- Add explicit origin checks for cookie-authenticated mutations. Review
  bodyless mutations and sibling-subdomain scenarios in particular. SameSite
  cookies and absent CORS headers are useful controls, but should not be treated
  as a complete origin-validation policy.

Reference: [OWASP CSRF prevention guidance](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).

## Verification workflow without CI

There is currently no CI, as confirmed by the project owner. Establish a
repeatable local verification routine before releases:

1. Use the pinned Node 26 runtime and install dependencies from the lockfile.
2. Start dedicated test dependencies, accounting for R5 until it is fixed.
3. Run `npm test`, `npm run lint`, and `npm run build`.
4. Verify the committed OpenAPI contract and generated dashboard types when API
   changes are made.
5. Run the relevant browser tests for session and editor changes.
6. Review dependency audit results and run image/chart checks when deployment
   artifacts change.

Record commands, results, and skipped checks with each release. These checks can
later be automated in CI; introducing CI is not part of the current review work.

## Suggested implementation order

1. R1: replace or isolate unsafe regex evaluation.
2. R2: bound unauthenticated verification work.
3. R3: clear or partition caches across session identities.
4. R4: make cache generation handling atomic.
5. R5: isolate test runs and correct the documentation.
6. Browser hardening and incremental document-service refactoring.
