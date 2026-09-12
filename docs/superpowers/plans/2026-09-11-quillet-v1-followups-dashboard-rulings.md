# Quillet v1 follow-ups (dashboard) — execution rulings

Decisions made while executing `2026-09-11-quillet-v1-followups-dashboard.md` (branch `feat/v1-followups-dashboard`, 81 commits over `b021dae`). The v1 design §9 (`../specs/2026-09-09-quillet-cms-design.md`) and the components design §6 are binding over the plan; the controller's pre-plan decisions are in the plan's header and on Notion Quillet 14/17/22. This plan closes the **prototype** (v1 + components + follow-ups). The file-storage and webhooks specs/plans committed on this branch are documents for later slices, not executed here; webhooks and MCP are out of scope by the user's decision.

Format: `R<n> (<task>)` — what was decided — why — what it costs if wrong.

## Pre-flight

| Pair / task | Produces vs consumes | Finding |
| T1→T2,T4,T5,T6 | `document-editor.tsx` edited by five tasks in sequence (If-Match save → resolved problems → tree focus after Save → aside label → hooks split) | sequential; implementers locate by symbol (line hints stale) |
| T1→T4,T6 | `api/hooks/documents.ts`: `usePutDocument({ ifMatch })`, `useAllDocuments` staleTime, drain guard | consistent by name |
| T1↔T7 | msw double: T1 makes it truthful (role, If-Match, `_form`, paginated versions with real `nextCursor`, resolved-content PUT validation); T7 adds hygiene (copies, `_index` lookalikes, byte-order sort) | consistent; T1's pagination fixture must page (Plan A note: the current double answers `nextCursor: null`) |
| T2↔T3 | `docs.$.tsx`: T2 passes default content to problems; T3 unknown `?locale=` redirect | disjoint edits |
| T3↔T6 | `confirm-dialog.tsx`: T3 error prop copy; T6 Radix focus return | disjoint |
| T4↔T5 | `e2e/a11y.spec.ts`: tree row audits vs skip-link/route-focus audits | additive |
| T2 | uses `Inherited from <defaultLocale>: <message>` wording (Plan A ruling 14) — brief predates it | Ruling below |
| T1 | `useVersions` on main already returns `{ items, isPending, isError, error, refetch }` (Plan A Task 13); T1's Interfaces say the same shape | consistent |
| Self-contradiction | placeholder scan clean (plan self-review) | — |
- **R1** — Ruling: Plan B Task 2's client-side resolved validation and the msw double use the API's exact sentence `Inherited from <defaultLocale>: <humanised>` under `content.<path>` — cost if wrong: one string.
- **R2** — Ruling: Plan B Task 7 adds the `APP_ROUTES`-vs-router-tree agreement test (Plan A Task 12 note) — cost if wrong: one test.
- **R3** — Ruling: cited line ranges are hints; implementers locate by symbol — cost if wrong: none.

## Task 1

- **R4** — Task 1: implementer DONE_WITH_CONCERNS @ e614f49..57abdd6 (620 unit, e2e 166). Found+fixed: useAllDocuments/useVersions drain effect stopped after page 2 (deps missed `data`) — any prefix >200 documents never finished loading. Hand-off: the double's merge lives in test/msw/merge.ts until Task 2's src/lib/merge.ts replaces it; `_form` really comes from a non-object body or a bad If-Match (brief example wrong); double uses HEAD_MOVED/BAD_IF_MATCH sentences; base64url cursors.
- **R5** — Ruling: accepted; Task 2 imports one merge from src/lib and deletes the double's copy — cost if wrong: one import.

## Task 2


## Task 3


## Task 4

- **R6** — Ruling: (fix round) when the Saved. banner leaves while focused, focus returns to the Save button; the sr-only hint names Shift+F10; after a successful delete/rename focus goes to the nearest remaining row (or the tree's first row) — cost if wrong: two focus calls and a sentence.

## Task 5

- **R7** — Ruling: accepted — focus staying in the tree on open is consistent with hops and the skip link covers moving to content; login/register need no skip link; the reviewer judges the banner-button placement against §9.2 — cost if wrong: one focus call.
- **R8** — Task 5: fix round 1 DONE @ b0808e0..c78b827 (724 unit; a11y+states e2e 116). Parked (final fix wave): Enter on the tree's 'Up one level' drops focus to body when the loading state swaps in. .prettierignore gained .claude/worktrees (controller). Scoped re-review dispatched over 8fdb6b0..c78b827.
- **R9** — Note: the file-storage spec (docs/superpowers/specs/2026-09-12-quillet-file-storage-design.md) was cherry-picked onto this branch @ a62f0cb with the EXIF ruling (raster originals stripped at upload) and .gitignore/.prettierignore gained .claude/worktrees; it reaches main with this branch. Plan drafters for slice 3 run in parallel worktrees (branches plan/file-storage-api, plan/file-storage-dashboard).
- **R10** — Task 5: complete (commits 0bb6598..c78b827, re-review clean). Parked (final fix wave): Publish is disabled while the draft is dirty so a confirmed Unpublish then cannot focus it (aria-disabled like Save, or focus the Publishing heading); Enter on 'Up one level' drops focus when the loading state swaps in.

## Task 6

- **R11** — Note: the file-storage API plan (docs/superpowers/plans/2026-09-12-quillet-file-storage-api.md, 8 tasks, 4503 lines) was cherry-picked onto this branch @ efb5004; its worktree/branch removed. Dashboard plan drafter still running.
- **R12** — Note: the file-storage dashboard plan (7 tasks, 5565 lines) cherry-picked @ 6a986f3; worktrees cleaned.

## Task 7

- **R13** — Note: webhooks spec cherry-picked @ d9a323e; plan drafters dispatched in worktrees.
- **R14** — Note: webhooks API plan (7 tasks) cherry-picked @ e7bf4b5.
- **R15** — Ruling (user, 2026-09-12: 'webhooks are out of scope for now'): the webhooks spec + API plan stay on the branch as documents; no execution; Q25/Q26 back to Not started; slice order is now file storage → environment promotion → GitHub OAuth + registration toggle → search.
- **R16** — Task 7: fix round 1 DONE @ 10162ad, 4a0a4de (753 unit). Parked (final fix wave): ref-picker 'usable while the documents are still on their way' has a delay(40)-vs-click race (flaky once). Scoped re-review dispatched over e7bf4b5..4a0a4de.

## Task 8

- **R17** — Task 8: implementer DONE_WITH_CONCERNS @ 12d3f89..9b9bb3c (756 unit, e2e 214). Found+fixed on the walkthrough: folder-meta/document cache-key collision crashed the editor on any _index; cfworker resolved bare schema ids against the page URL (a document named like its schema was checked against nothing, browser-only); shell scrolled as a whole; dialog taller than 768 px; destructive button 3.8:1. Gaps: New document creates {} so a bound folder with required fields refuses creation; restore-refusal banner generic and persistent; one unreproducible Vite stall.
- **R18** — Ruling (final fix wave): the New document dialog seeds the body from the folder's effective schema (required properties → type-appropriate empty values: "" / first enum value / minimum ?? 0 / false / [] / {} recursively; refs omitted) and shows the API's field errors in the dialog if still refused; the restore-refusal banner shows the API's sentence for that version and clears when the selection changes — cost if wrong: two small components.
- **R19** — Ruling: Task 8's findings fold into the single whole-branch fix wave (one review seat instead of two) — cost if wrong: none. Task 8: complete pending the wave. All tasks complete. Final whole-branch review dispatched over b021dae..9b9bb3c (66 commits; the four spec/plan documents excluded from reading).
- **R20** — Suite on 9b9bb3c (alone): API 751, dashboard 756, e2e 214, lint 0 warnings, build green. Final review in progress.

## Final whole-branch review

- **R21** — Final review: With fixes — 0 Critical, 1 Important (the Saved. banner takes focus unconditionally: Ctrl+S from the editor loses the place for 3 s and a focused status region announces twice — a controller ruling wrong on the merits now that Save is aria-disabled: drop the banner-focus effect, keep focus where it was).
- **R22** — Ruling: ONE fix wave takes: the Saved. focus effect removed (focus stays put; the live region announces once); Task 8's Important (dialog footer pinned) and Minors (duplicated e2e assertion, skip-link fit check, hover contrast margin, README step 34 wording, __root__ schema-name collision); the New document dialog seeding from the effective schema; the restore-refusal banner (API sentence, clears on selection change); focus after a confirmed Unpublish while dirty (Publish aria-disabled like Save); focus on "Up one level"; the flaky picker test; the aside heading hierarchy; plus the final review's cheap Minors — cost if wrong: one round.
- **R23** — Fix wave: dispatched @ BASE 9b9bb3c.
- **R24** — Fix wave: DONE @ 7c0f64a..cc7b2c0 (15 commits; 775 unit, e2e 216). Concerns accepted: sticky offsets verified in Chromium only; seeding stops at reference slots/untyped properties (refusal shown with its path); one folder-meta request per new folder depth typed. Scoped re-review dispatched over 9b9bb3c..cc7b2c0.
- **R25** — Suite on cc7b2c0 (alone): API 751, dashboard 775, e2e 216, lint 0 warnings, build green.
- **R26** — Fix wave re-review: All findings addressed, no new Critical/Important breakage (Safari check of the sticky dialog offsets noted for the user's testing). Plan complete.
