# Quillet components & schemas (API) — execution rulings

Decisions made while executing `2026-09-11-quillet-components-api.md` (branch `feat/components-api`). The components design (`../specs/2026-09-11-quillet-components-design.md`) is binding over the plan; where a ruling amended the design, the design carries the amendment.

Format: `R<n> (<task>)` — what was decided — why — what it costs if wrong.

## Pre-flight

- **R1** — | T1↔T2 | schema-key helpers; SchemasService.namesIn for the collision check (T1 says "DB-dependent collision check in writeInSession") — namesIn is defined in T3's SchemasService | conflict: T1 needs a minimal SchemasService (namesIn) — Ruling below |
- **R2** — Ruling: Task 1 creates `schemas.service.ts` with `namesIn(ctx, session?)` only (list of existing schema names in the env); Task 3 extends it — cost if wrong: none.
- **R3** — Ruling: ajv's ESM import shape under NodeNext is confirmed by the Task 1 implementer (`ajv/dist/2020.js` default vs named) and recorded — cost if wrong: one import line.
## Task 1

- **R4** — Task 1: implementer DONE_WITH_CONCERNS @ 2f1e323 (511 tests; RED 10/10). ajv: CJS, default extensionless imports. Rulings: `key.util.ts` gains `SCHEMAS_SEGMENT` (leading underscore allowed only as the first folder segment) — accepted, necessary; `_schemas/_index` allowed per design §2.1 (brief's blanket BAD_SCHEMA_KEY was over-broad) — accepted; PascalCase collision compared case-insensitively — accepted (identifier-level, and the brief's test demands it). Watch: SCHEMA_CHANGED untested and not emitted on delete — Task 3 decides.
- **R5** — Ruling: a `$schema` other than the 2020-12 URI is refused with 422 `content.$schema` — "Use JSON Schema 2020-12: leave $schema out or set it to https://json-schema.org/draft/2020-12/schema." — cost if wrong: one check.
- **R6** — Ruling: reserved schema names `ref` and `schemas` (the generator's own identifiers) are refused at save with 422 `key` — folded into this fix round — cost if wrong: one set.
## Task 2

- **R7** — Ruling: delivery list items derive `schema` from the *published* `_index` chain (delivery is the published world and its cache invalidates on publish), the document's own `schema` winning; the management API keeps the current-version reading (api R8) — reviewer weighs, then the fix round applies it — cost if wrong: one lookup swap.
- **R8** — Ruling: `_index` documents never carry an effective schema (`effectiveSettingsFor` nulls defaultSchema for `_index` keys, like `_schemas/`) — cost if wrong: none.
- **R9** — Ruling: `SchemasService.effectiveSchemaOf` (brief interface) is not built; the rule lives in `toDocumentView` and delivery points at it — accepted; the fix round dedups by extracting one pure helper `effectiveSchemaOf(document, folderDefault)` used by both — cost if wrong: one function.
- **R10** — Ruling: `at=` fidelity for delivery `schema` (interval predicate) is deferred with a comment; published-chain reading is the fix now — cost if wrong: a stale schema on a pinned listing.
## Task 3

- **R11** — Ruling (REVERSES the Task 2 delivery ruling): the schema *binding* is read from the current folder settings on every surface, delivery included (v1 api R8: `_index` settings take effect on save); to keep the delivery cache honest, saving an `_index` document bumps the environment's listing generation (a `FOLDER_SETTINGS_CHANGED` event handled by the invalidation listener). Only the schema *version* follows the surface. `at=` fidelity for folder settings stays deferred — cost if wrong: one listener.
- **R12** — Ruling: publish threads a `SchemaBatchCache` through `assertPublishable`; the positional `documents.N` index on publish carries the original request index through `ResolvedTarget` (dedup must not shift paths); `unevaluatedProperties` humanised like `additionalProperties`; the validate action's 2000-row scan bound is stated in the route description — all in this fix round — cost if wrong: small.
## Task 4

- **R13** — Ruling: the references route moves to `GET …/references/*key?locale=` (segment leads, as v1 api R10 did for `versions/`, so a document keyed `…/references` cannot shadow it); design §4.3 and the dashboard plan's hook are amended — fix round — cost if wrong: one route.
- **R14** — Ruling: `prefixItems` slots are walked as literal index segments; the root-level reference path is reported as `content` (not `content.`); `referenceProperties` keys its batch cache on the post-modeFor mode — folded into this fix round — cost if wrong: small.
## Task 5

- **R15** — Ruling: referrer purge collects both hops first and deletes exact keys (`UNLINK` over project locales × depths 0..5) with no SCAN; inlining keeps a per-request `Map<key|locale|depth, Promise>` memo and a total-node budget (200 references per request; beyond it, remaining references are left as `{ $ref }` and `_meta.refsTruncated: true`) — cost if wrong: one constant.
- **R16** — Ruling: the current-version `refs[]` trade-off (a draft dropping a reference stops invalidation of the still-published page) is written into spec §6 and the referrersOf docblock; a published-refs field is a follow-up (Q14) — cost if wrong: a stale page for a TTL.
- **R17** — Ruling: `resolve`'s depth parameter becomes required; cycle (a→b→a and self) and `at`+reference tests added — folded in.
## Task 6

- **R18** — Ruling: meta-validation also refuses a nested `$id` (`content.<path>.$id`: `Do not set $id inside a schema; Quillet names schemas by their key.`) so the gate and the generator agree — cost if wrong: one rule.
## Final whole-branch review

- **R19** — Ruling (final): ONE fix wave = C1 (budget counts every emitted `_meta.refs` entry incl. re-based ones; exhaustion → refsTruncated + stop), I1 (build `GET …/schemas` → `{ items: [{ name, version, publishedVersion, documents }] }`, viewer+content:read, documents counted with the validate action's bounded scan), I2 (root `$id` refused at the gate like nested — one rule: no `$id` anywhere — and stripped defensively before addSchema/compile for already-stored bodies), I3 (compile cache entries expire after 5 min; SCHEMA_CHANGED emitted post-commit and on delete; a per-env generation bumped by the event, checked at cache read), I4 (a pattern linter at the gate refusing nested quantifiers and backreferences — the practical ReDoS shapes — with the docblock made honest; the string budget stays), I5 (bulk resolves folder settings inside the transaction after `_index` writes are applied — `_index` entries apply first), plus the two doc minors and the design's collision example. Everything else → Q16/Q14 — cost if wrong: one scoped re-review.
- **R20** — Ruling (final): 409 `in_use.usedBy` keeps `{ key, locale }` (paths come from the references route) — the dashboard plan is amended where it assumed otherwise; `_index` never reports an effective schema — dashboard fixtures must not assert one.
- **R21** — Ruling (final, addenda to the wave): M3 nesting-depth guard (64 levels → 422 `content` `Nest at most 64 levels.`) joins the wave — a client-reachable 500; M5's three unwritten rulings ($schema dialect, _index effective schema, validate/schemas bounds) are written into the design in the wave's docs commit — cost if wrong: prose + one guard.
- **R22** — Final fix wave DONE @ f2d63ac (8 commits 08164ad..f2d63ac; 681 api + 260 dashboard tests; history rewritten once to drop the swept-in rulings file — no push, fine). Rulings from the wave: one `$id` message at root and nested; policy read pre-transaction over the whole set, binding re-read in-session after `_index` writes; C1 budget over-charges slightly (root refs ≤ 200 guaranteed).
