# Quillet locales & environments — execution rulings

Decisions made while executing `2026-09-12-quillet-locales-environments.md` (branch `feat/locales-environments`) for the user's ticket "Locales should be predefined". The v1 design (`../specs/2026-09-09-quillet-cms-design.md`, §4.2/§4.4 amended by Task 5) is binding; the ticket's own design section is the slice's spec. The user's ruling that **locales are region-qualified tags only** (`en-US`, `uk-UA`) overrode the first cut and drove a repo-wide fixture sweep. The environment-promotion and component-builder specs and plans committed on this branch are documents for later slices, not executed here.

Format: `R<n> (<task>)` — what was decided — why — what it costs if wrong.

## Pre-flight

| Pair / task | Produces vs consumes | Finding |
| T1→T3 | GET /locales {items:[{tag,name,nativeName,direction}]}, 422 locales.N / defaultLocale sentences, 409 LocaleInUse | consistent by name (plan self-review) |
| T2→T4 | GET/DELETE …/environments/{env}, EnvironmentView counts, 422 env for main | consistent |
| T1↔T2 | ProjectsModule gains Document/DocumentVersion models (read-only) + EnvironmentDeletionService | one module edit, sequential |
| T3↔T4 | both edit settings panels/tests; disjoint files (project-form vs environments-panel) | sequential |
| Catalogue | ~13 entries flagged uncertain | Ruling below |
- **R1** — Ruling: the implementer verifies every catalogue entry's English and native name with Node 26's `Intl.DisplayNames` (ICU) and corrects drift; tags stay as curated; `fil` kept, `ku` ltr (Sorani is `ckb`) — cost if wrong: a name string.
- **R2** — Ruling: cited line ranges are hints; implementers locate by symbol — cost if wrong: none.

## Task 1

- **R3** — Ruling (user, 2026-09-12: 'locales should be uk-UA, us-US and so on'): the catalogue is language-REGION pairs only (numeric regions allowed), LOCALE_PATTERN requires a region, every fixture/seed/double/README moves to region-qualified tags (en-US, de-DE, uk-UA, fr-FR); schema.d.ts regenerated in the same sweep. Task 1 follow-up sent to the implementer while its review runs (the review's findings apply to the surviving code). Cost if wrong: a sweep.
- **R4** — Ruling (user, 2026-09-12: 'use opus for development and fable for planning'): implementers + task reviewers on opus from the next dispatch; designers, plan drafters and whole-branch reviews on fable; scoped re-reviews on sonnet.
- **R5** — Note: promotion dashboard plan (7 tasks) cherry-picked @ c4306ad; its notes for the API plan: add kind to promotedFrom; footer copy 'Promote N documents into <env>'.
- **R6** — Note: promotion API plan (7 tasks) cherry-picked @ 4f8c553; all worktrees cleaned.

## Task 2


## Task 3

- **R7** — Ruling: on the create form the first locale added becomes the default automatically (changeable); the settings form keeps the current default — fix round item — cost if wrong: one line.
- **R8** — Note: component-builder spec cherry-picked @ ed1d94e; plan drafters dispatched.
- **R9** — Ruling (user, 2026-09-12: 'switch fully to opus. Fable is almost out of limit'): every subagent on opus from now (implementers, task reviewers, designers, plan drafters, final reviews); scoped re-reviews stay on sonnet.
- **R10** — Note: the component-builder dashboard plan drafter hit the Fable limit before writing; re-dispatched on opus.
- **R11** — Note: the component-builder API plan drafter also hit the Fable limit before writing; re-dispatched on opus.

## Task 4

- **R12** — Ruling: Task 5 owns the environment-delete e2e (already its step 1) and must also cover a delete initiated from a screen that does not observe the list (refetchQueries) — cost if wrong: one call.

## Task 5

- **R13** — Note: component-builder dashboard plan (9 tasks) cherry-picked @ 3363e1a. Its contradictions list (date controls reversed, format allow-list, x-quillet strictness, 5-level embedding, block-list items, _component in the browser compile, default-first seeding, component in_use sentence, kind 'object'→'group') is required reading for its Task 1.
- **R14** — Note: component-builder API plan (7 tasks) cherry-picked @ 97eacd8; all worktrees clean. Both Q29 plans are on the branch.
- **R15** — Ruling: both fold into the single whole-branch fix wave (one review seat instead of two). Task 5: complete pending the wave. All tasks complete. Final whole-branch review dispatched over da4ce93..d2c5535 (32 commits; the four spec/plan documents excluded from reading).

## Final whole-branch review

- **R16** — Final review: With fixes — 0 Critical, 3 Important (a revoked key's `env: null` shown as "Every environment"; the delete dialog's counting/failure transitions never announced; the locale in-use check counts `_index` rows while the environment count excludes them).
- **R17** — Ruling: ONE fix wave takes those three, Task 5's two (README/e2e region counts; delete the duplicated unaudited keys-readback e2e), and the queued Minors — cost if wrong: one round.
- **R18** — Fix wave: dispatched @ BASE d2c5535 (opus).
- **R19** — Fix wave: DONE @ e6c14f8..54f09a1 (API 772, dashboard 821, e2e 232 — the duplicated scenario deleted). I1 resolved by adding KeyView.envDeleted ('Environment deleted'), since envId survives the cascade. Minors left with reasons: stray 404 per delete (follow-up), asLocaleRefusal env wording, index, declaration-order tests, plan-compliant export. Scoped re-review dispatched over d2c5535..54f09a1.
- **R20** — Suite on 54f09a1 (dashboard side, alone): 821 unit, e2e 232, lint 0 warnings, build green. API suite pending the reviewer's run.
