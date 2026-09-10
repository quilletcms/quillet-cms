# Quillet v1 sync contract — execution rulings

Decisions made while executing `2026-09-10-quillet-v1-sync-contract.md` (branch `feat/v1-sync-contract`). The spec (`../specs/2026-09-09-quillet-cms-design.md` §4.7, §5.1, §7.1, §7.3) is binding; the three contract decisions themselves were the user's (Notion Quillet 14, 2026-09-10).

Format: `R<n> (<task>)` — what was decided — why — what it costs if wrong.

## Pre-flight

- **R1** — Ruling: `prefixes` → `scope` is a breaking change to sync bodies accepted without a compatibility shim — no consumer exists (dashboard/SDK never call sync); the CLI is written against the new shape — cost if wrong: none.
## Task 1

- **R2** — Ruling: the management-API kind check becomes an allow-list (`actor.keyKind !== 'cli'` → 403) so a future `kind: mcp` cannot fail open — carried to Task 2 as a separate one-line commit — cost if wrong: none.
- **R3** — Ruling: the dashboard msw handler's 422 for a cli key with `env` (handlers.ts ~412) is deleted and the keys.test.tsx comment reworded ("the form does not offer one yet") — carried to Task 2 — cost if wrong: none.
## Task 2

- **R4** — Ruling: `bulkSchema.scope`, when present, needs `.min(1)` (an empty scope refuses every entry — a footgun with no meaning) — carried to Task 3 (touches inputs.ts) — cost if wrong: one validator.
- **R5** — Ruling: Task 3 also adds a positive scoped-push test (scope present and satisfied → 200) and types the `$or` branch as `QueryFilter<DocumentDocument>` (a field typo must not silently widen the query) — cost if wrong: none.
## Final whole-branch review

- **R6** — Ruling (final): ONE fix wave = the Important (dashboard new-key form gains an optional Environment select for cli keys — "Every environment" default — with msw + unit tests) + three doc minors (spec §4.7 project-level boundary + a pinning assertion in keys.e2e; OpenAPI basic security-scheme text; `baseHash: null` on a deletion documented in the schema comment/description). Everything else → Q14/Q17 — cost if wrong: one scoped re-review.
- **R7** — Ruling (final): the route-description clause for `baseHash: null` on a deletion stays (the CLI author reads OpenAPI, not source docblocks) — cost if wrong: prose.
- **R8** — Ruling (final): delivery `env` set on the kind radio (Delivery→CLI→Delivery resets to the default) — accepted; deferred minor: a test for the round trip.
