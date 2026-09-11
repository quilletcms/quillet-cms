# Quillet v1 follow-ups (API) — execution rulings

Decisions made while executing `2026-09-11-quillet-v1-followups-api.md` (branch `feat/v1-followups-api`). The v1 design (`../specs/2026-09-09-quillet-cms-design.md`) is binding over the plan; the controller's pre-plan decisions are in the plan's own header and on Notion Quillet 14/15/16. **Scope cut (user, 2026-09-11):** the SDK and CLI are deferred and the dashboard comes first, so Tasks 6–11 (Quillet 15 observability/lifecycle, Quillet 16 test hardening) were parked for a later API plan; Tasks 1–5, 12 and 13 shipped.

Format: `R<n> (<task>)` — what was decided — why — what it costs if wrong.

## Pre-flight

| Pair / task | Produces vs consumes | Finding |
| T1→T2..T5,T10 | `documentFilter`, `INDEX_KEY`, `NO_SUCH_DOCUMENT` in inputs.ts, `DELIVERY_PREFIX`, `Actor.scopes: Scope[]` consumed by name in later snippets | consistent (script cross-reference: no name spelled two ways) |
| T2→T3..T5 | `VersionPage`, `headsOf/headOf` (batched assertBases) | consistent |
| T3 | `WriteOutcome.revived` internal boolean; reported as `updated` | consistent with ruling 5 |
| T3↔T13 | `DeliveryListView.folder` (ruling 7) documented in T13 | consistent |
| T4→Plan B | `ProjectView.role: Role | null`; `If-Match` → 409 conflict | consistent; null only for key actors (decisions.md) |
| T5↔T10 | `SchemaValidationService.basesOf` / `countByName` share schemas.controller + schema-validation.service | sequential edits, both cite the file; implementer reads current file |
| T6↔T7 | logging vs lifecycle: `RateLimitOptions.refusal`, readiness redis | disjoint concerns in shared test files |
| T12 | refined ruling 16 (app-route prefixes → index.html; dotted unknown paths → 404) | consistent |
| Shared files | 32 files touched by 2+ tasks (documents.service.ts by six) — line ranges cited in later tasks will have shifted | Ruling: implementers locate by symbol, never by the cited line numbers |
| Self-contradiction | placeholder scan clean; T11 step 1 and T12 step 3 delegate a mechanism explicitly with the deciding assertion named | acceptable |
- **R1** — Ruling: cited line ranges are hints; the implementer locates edits by symbol name — cost if wrong: none.
- **R2** — Ruling: `tsconfig.scripts.json` is not narrowed (npm run openapi depends on it); the runtime image simply does not ship the dev scripts — cost if wrong: none.

## Task 1

- **R3** — Task 1: implementer DONE_WITH_CONCERNS @ 8e3f43c..c92997d (684 tests, lint 0 warnings). Concerns: `responseSchema` kept (live caller in openapi/errors.ts) and narrowed; logger RED needed a prototype-chain hostile object; `ResolvedDocument.type` narrowing stops at resolver.service.ts with one cast; `SCHEMA_NAME_PATTERN` in schemas/schema-key.ts is a fifth copy; image-smoke assertion syntax-checked only; dropped index leaves on next migrate.
- **R4** — Ruling: `SCHEMA_NAME_PATTERN` derives from `SLUG_PATTERN` (the brief names schema names as a user of the grammar) — fix round; the rest accepted — cost if wrong: one line.

## Task 2

- **R5** — Task 2: implementer DONE_WITH_CONCERNS @ 84b405a..fc57846 (695 tests). Concerns: root build red until the dashboard consumes VersionPage; `limit` typed string in OpenAPI (consistent with /documents); `headsOf` one `$or` branch per entry up to 500.
- **R6** — Ruling: main never merges with a red root build — Task 13 gains a step: regenerate `apps/dashboard/src/api/schema.d.ts` and apply the minimal type adaptation (versions hook reads `items` of the first page, `role` ignored) so `npm run build` and the dashboard suites pass; Plan B does the real consumption — cost if wrong: one small commit. (2)(3) accepted.

## Task 3

- **R7** — Task 3: implementer DONE_WITH_CONCERNS @ c0c503c..7e4f3c0 (709 tests). Concerns accepted: schema.d.ts behind (Task 13); three 304 routes → general invariant (a 304 documents its own 200's cache headers, count pinned at 3); FieldErrorFilter double log until Task 6; listing cache key bumped q:l→q:l2 (old entries expire by TTL). Review dispatched over 94b010a..7e4f3c0.

## Task 4

- **R8** — Task 4: implementer DONE_WITH_CONCERNS @ adf8f10, d7d2802 (722 tests). Concerns: malformed `If-Match` → 422 `_form` (no 400 envelope exists; `*`/lists included), a parsed-but-stale hash → 409; hash comparison inside writeInSession, syntax check in prepareWrite; `projectIdsFor` removed (dead); dashboard untouched.
- **R9** — Ruling: accepted as decided — cost if wrong: one status code.

## Task 5

- **R10** — Task 5: implementer DONE_WITH_CONCERNS @ 26ccf71, cf40d08 (733 tests). Concerns: schema.d.ts regeneration surfaces 6 dashboard type errors (Task 13 ruling stands); brief's fixture bound only the en row — binding is per (key, locale) so both fixtures bind via _index defaultSchema (accepted); publishedBases/basesOf read the default row for every translated key (accepted, bounded $in). Review dispatched over 15d4cc5..cf40d08.
- **R11** — Ruling (user, 2026-09-11: "skipping the sdk and cli. We are fully focus on the dashboard"): Plan A is cut to the dashboard-facing tasks — after Task 5: Task 12 (SPA fallback), Task 13 (docs + schema.d.ts regeneration + minimal dashboard adaptation), final review, merge. Tasks 6–11 (Q15 observability/lifecycle, Q16 test hardening) are parked for a later API plan; their tickets stay open. Then Plan B (dashboard) immediately — cost if wrong: the parked tasks run later.
- **R12** — Ruling: a failure on a path the merge reports as inherited (in `fallbacks`) is worded "Inherited from <defaultLocale>: <humanised message>" under the same `content.<path>` key — the translator learns which document to fix — cost if wrong: one sentence.
- **R13** — Task 5: complete (commits 26ccf71..f748411, re-review clean). Parked (Minor, final fix wave): a key with no default-locale row is told "Inherited from en: …" (return `fallbacks: null` for an undefined base in resolvedBody and the two map surfaces); `WriteBinding` docblock orphaned by the inserted `LocaleBases` type.

## Task 12

- **R14** — Task 12: review Spec ✅ / Quality Needs fixes (1 Important: prefix boundary unpinned) → fixed by the controller @ 3b52602 (/pricing.png, /projects.json in the unknown-file loop; spec 11→11 with the loop extended). Task 12: complete.

## Task 13

- **R15** — Task 13: review Spec ✅ / Quality Needs fixes (1 Important: §4.9 contradicted the new §9.1) → fixed by the controller @ 8b6e838. Task 13: complete. All cut-plan tasks complete.
- **R16** — Suite on 8b6e838: dashboard 591, e2e 166, lint 0 warnings, build green; API 731/743 with 12 failures in schemas/sync/auth-rate-limit all 'got 401' or spent rate-limit counters — concurrent with the final reviewer's own jest run on the same Redis (a collision, not a regression; every prior run was 743 green). Re-run of the three specs after the reviewer finishes.
- **R17** — Re-run of schemas/sync/auth-rate-limit alone: 107/107 — collision confirmed; suite green on 8b6e838 (API 743, dashboard 591, e2e 166, lint, build).

## Final whole-branch review

- **R18** — Final review: With fixes — 0 Critical, 4 Important (I1 PUT checks type/schema binding before folder policy → existence oracle DELETE just closed; I2 a revive raises no PUBLISH_CHANGED so cached referrers/listings stay stale up to the TTL; I3 "59 failures under parallelism" — ran concurrently with the controller's own suite run; alone: 743/743 twice → adjudicated as the Redis-db collision, not a defect, ruling 12 stays parked; I4 four near-identical default-locale-body readers → one `defaultLocaleBodies`), 10 Minor.
- **R19** — Ruling: ONE fix wave takes I1, I2, I4, the two parked Minors (fallbacks null without a default row; WriteBinding docblock) and the cheap Minors (`??=` on the duplicate-entry field; `_index` entries get the default-locale hoist + comment; dangling `currentVersionId` answers 500 before any 422; `unpublish` documented as one-directional; percent-encoded dots decoded before the SPA extension test; one answer for a malformed If-Match if it is one line — else leave); the rest adjudicated after — cost if wrong: one round.
- **R20** — Fix wave: dispatched @ BASE 8b6e838.
- **R21** — Adjudication of the final review's residual Minors: the dashboard draining every versions page → Plan B Task 1 (paged history with `bodies` on demand); `APP_ROUTES` generous by one → Plan B's agreement test; the unexecuted image-smoke assertion → Quillet 16 (needs a docker build); a push that deletes the base it validated against → Quillet 14 note (validate deletions' effect on translations in the same batch) — none load-bearing.
- **R22** — Fix wave: DONE @ 2a00438..9303d3e (7 commits; API 751, dashboard 591, build green). Concerns: I2's referrer half untestable end to end (assertKeysFree forbids deleting a referenced key; both purges hang off one listener); defaultLocaleBodies maps an existing-but-unpublished row to undefined vs omitting a missing row (load-bearing distinction); Minor 11 untested (409 unreachable via HTTP). Scoped re-review dispatched over 8b6e838..9303d3e.
- **R23** — Ruling (user, 2026-09-11: 'if that will speed you up, use fable'): implementers, task reviewers and final reviews run on Fable from Plan B onward; scoped re-reviews stay on Sonnet — cost if wrong: model cost.
- **R24** — Fix wave re-review: All findings addressed, no new Critical/Important breakage; two doc-comment nits fixed by the controller @ e0c522f. Final suite running alone on e0c522f.
