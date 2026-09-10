# Quillet v1 dashboard — execution rulings

Decisions made while executing `2026-09-10-quillet-v1-dashboard.md` (branch `feat/v1-dashboard`, base `99e6d68`). The spec (`../specs/2026-09-09-quillet-cms-design.md`) is the binding authority; each ruling below records where the plan, the spec, or the available tooling disagreed and what was decided. Rulings from the API plan live in `2026-09-09-quillet-v1-api-rulings.md`.

Format: `R<n> (<task>)` — what was decided — why — what it costs if wrong.

## Pre-flight

- **R1** — Ruling: shadcn init runs non-interactively (`npx shadcn@4.21.0 init --yes --defaults` or equivalent flags for 4.21; if prompts remain, write components.json by hand per the CLI's schema and run `add` for the primitives) — cost if wrong: hand-maintained components.json.
- **R2** — Ruling: T6 adds `src/routes/_app/p.$project/docs/index.tsx` for the folder summary; `docs.tsx` renders the tree in the sidebar slot and `<Outlet/>` in the content area — cost if wrong: one extra route file.
- **R3** — Ruling: T11 adds `DASHBOARD_DIST` to `turbo.json` globalPassThroughEnv and `.env.example` (the parity test enforces it) — cost if wrong: none.
- **R4** — Ruling: `@quillet/typescript-config` must expose `react.json` however it exposes `base.json` (files/exports) — T1 checks and matches — cost if wrong: none.
- **R5** — Ruling: implementation on branch feat/v1-dashboard in place (single-developer repo, no remote) — same as Plan 1.
## Task 1

- **R6** — Ruling: shadcn 4.21 replaced `form` with `field`; Task 3's Field/ApiForm are built on shadcn `field.tsx` primitives + RHF Controller; the DOM-order + aria-describedby tests are unchanged as the contract — carried to Task 3 — cost if wrong: none (plan text was stale).
- **R7** — Ruling: drop @tanstack/zod-adapter and its zod-3 override; use zod 4 schemas directly in validateSearch (Standard Schema) — carried to Task 2 (next dispatch, small) — cost if wrong: none.
- **R8** — Ruling: openapi-typescript peer-TS-5 override stays; Task 2 runs the generator and proves it — cost if wrong: swap generator.
- **R9** — Ruling: zod hoisted to 4.6.1 for both workspaces (email regex changed; openapi.json regenerated with the byte-for-byte test green) — accepted; both package.jsons must pin the same zod range — final review to check.
- **R10** — Ruling: shadcn 4.21 `cn` from the `cn` package and base tokens from node_modules/shadcn/tailwind.css — accepted for v1 (components are in-repo per §3.1; tokens are a dependency like tailwind); revisit with `shadcn eject` if theming needs it — deferred minor.
## Task 2

- **R11** — Rulings: baseUrl = window.location.origin (Node Request refuses relative) — accepted; server.listen() at setup top level (openapi-fetch captures globalThis.fetch at import) — accepted, note for reviewer; no msw handlers for sync/delivery — accepted (no dashboard consumer).
## Task 3

- **R12** — Ruling: useApiForm must accept input≠output schemas (T5 `.transform` locales list, T7 `z.coerce.number()` + tags transform): signature `useApiForm<TIn extends FieldValues, TOut>({ schema: z.ZodType<TOut, TIn>, defaultValues: DefaultValues<TIn>, mutate: (v: TOut) => …})` with `useForm<TIn, unknown, TOut>` — fix in this task's loop regardless of the review — cost if wrong: none.
- **R13** — Ruling: LoadingState aria-label naming — accepted (role=status takes no name from content). ConfirmDialog leaves error display to the caller — accepted.
- **R14** — Task 3: review "Approved" with Important x1: Field<T> never infers T → `name` unchecked (plan-inherited signature). Ruling: `control: Control<T>` prop (RHF idiom) so T infers; call sites `<Field control={form.control} …>`; type-level test via @ts-expect-error — cost if wrong: one prop at every call site. Ruled-in minors: gate errorId/aria-invalid on error.message; onSuccess outside the try.
## Task 4

- **R15** — Rulings: SignOutButton in _app.tsx layout until Task 5's shell moves it — accepted; vitest running the router plugin can dirty routeTree.gen.ts — accepted (commit the regenerated file with route changes); register duplicating the API's email rule client-side — accepted (matches the API pattern).
- **R16** — Task 4: review "Approved" with Important x1: guard uses ensureQueryData (never revalidates) and no global 401 handler → revoked session leaves the shell up. Ruling: guard uses fetchQuery (stale → refetch within 60 s) + `setUnauthorizedHandler` in the API client (all /api/v1/* 401s except login/register) registered by the router to clear me + navigate to /login — cost if wrong: one extra me refetch per minute of navigation. Ruled-in minor: safeRedirect strips \t\n\r.
- **R17** — Ruling: /api/v1/auth/me excluded from the global 401 hook (the guard owns it; including it races the in-flight load and loses the redirect target) — accepted, the reasoning holds. Handler registered in __root effect (not router.tsx) — accepted. Deferred: handler is module-global single-slot; unregistered while the root error/notFound boundary is showing.
## Task 5

- **R18** — Rulings: 20-line placeholder docs.tsx (Task 6 replaces) — accepted; sidebar scrolls only its tree band — accepted (matches §9.2 fixed sidebar); navigate({ to: '.', search: fn }) without `from` preserves the path — Task 7 to re-confirm on the splat route; no-environments project gets a specific sentence via notFound({ data }) — accepted; useUpdateProject/useCreateEnvironment untested until Task 10 — accepted.
- **R19** — Task 5: review "Approved" with Important x1: shell route's pending/error/not-found states have no landmark (no <main>) — §9.4; later errorComponents would clone it. Ruling: shared RouteStatusPage wrapper + tests. Ruled-in minor: ErrorState `action` slot with an "All projects" link on the project 404/500 screen.
## Task 6

- **R20** — Rulings: prefix search param `.optional()` not `.default('')` (a zod default is written back into the URL) — accepted; breadcrumb adds only prefix segments (TopBar draws the project crumb) — accepted; document links 404 until Task 7 — accepted; row Rename/Delete outside the roving tabindex but tabbable — accepted.
- **R21** — Ruling: folders with no `_index.order` sort AFTER ordered folders (nulls last), then by name — matches the delivery API's list rule; must change (fix loop regardless of review).
- **R22** — Ruling (1): document links merge search with prefix = the document's folder; docs.tsx computes effectivePrefix = search.prefix ?? folderOf(open document key) ?? '' — the two agree by construction — cost if wrong: none.
- **R23** — Ruling (2): NewDocumentDialog and RenameDialog refuse a target key that already exists in the cached listing (any locale) with a field error on `key`: 'A document with this key already exists in this environment.' — cost if wrong: a person must delete first to reuse a key (intended).
## Task 7

- **R24** — Rulings: dirty measured against a `baseline` string (initial serialisation → the saved draft after a save) instead of re-serialising doc.content — accepted (the brief's expression breaks after the first save); `save` returns boolean and the 409 is one banner with Reload — accepted; ConfirmDialog controlled `open`/optional `trigger`, ApiForm `id` — accepted; CodeMirror editors lazy-loaded (chunk advisory gone) — accepted; rename test updated to land in the real editor — accepted.
- **R25** — Task 7: review "Approved" with Important x1: 409 banner's Reload discards the unsaved draft with no confirmation (plan text said "a Reload button that refetches" — brief vs §9.2 gap, mine). Ruling: confirm via ConfirmDialog when dirty, proceed when clean, and offer a one-shot "Restore them" banner after a confirmed reload. Ruled-in minor: empty Order must not coerce to 0.
## Task 8

- **R26** — Rulings: switcher in TopBarActions above the state branch (present in every state) — accepted; insertion re-prints at 2 spaces — per ruling; last-valid-parse moved to state (react-hooks/set-state-in-effect) — accepted; `title` copied when starting a md/text translation — accepted (title is metadata, not prose).
## Task 9

- **R27** — Rulings: Back-to-draft / Restore live in the viewer banner (per brief; §9.2's clause is about the open *draft*'s actions — viewing is a mode) — accepted; version mode unmounts the editor (Save/metadata/guard gone rather than suppressed) — accepted; msw double now moves publishedAt/unpublishedAt like PublishingService — accepted (divergence fixed).
- **R28** — Task 9: review "Approved" with Important x1: failed unpublish gives no feedback — error banner drawn under the open ConfirmDialog overlay (aria-hidden). Ruling: ConfirmDialog gains `error` prop rendered inside the dialog; Confirm re-enabled after failure. Ruled-in minor: empty history state. Ruling: unsaved guard firing on View-while-dirty accepted (confirmed, not silent).
- **R29** — Ruling (Task 10): useApiForm's onSuccess receives mutate's resolved value (`onSuccess?: (result: TResult) => void`, third generic defaulting to unknown) so the new-key dialog reads the minted secret from the response; projects.new's ref workaround can be simplified in passing — cost if wrong: one generic.
## Task 10

- **R30** — Rulings: new-key-dialog at 343 lines — flag for the reviewer (split kind/scopes into a sub-component if the reviewer agrees); useMyRole = one GET /members per settings visit — accepted (API exposes role nowhere else; add "role in /auth/me or project view" to Q14); viewer's Members tab shows the 403 ErrorState — accepted (API is editor+ for listing; viewer should probably not see the tab — reviewer to weigh); last-owner text asserted from the handler — accepted.
- **R31** — Task 10: review "Approved" with Important x1: useMyRole collapses loading/403/other-failure into undefined → a failed members fetch silently demotes an owner with no error state. Ruling: useMyRole returns { role, isPending, isError, refused }; hide owner UI only on a known non-owner; ErrorState on error. Ruled-in: viewer 403 → EmptyState on the Members tab; split new-key-dialog into dialog + new-key-form (reviewer's recommendation); gcTime: 0 on useCreateKey.
## Task 11

- **R32** — Ruling pending reviewer read: dashboard sourcemaps (vite `sourcemap: true`) are served publicly with immutable cache — production build should not emit them (`sourcemap: mode !== 'production'`); Plan 4's image must not copy .map files.
- **R33** — Ruling: vite `build.sourcemap` = false for production (`mode !== 'production'`): 6.4 MB of 8.1 MB dist is .map files, served immutable to unauthenticated callers; Plan 4's image copies no .map — carried to Task 12 — cost if wrong: switch to 'hidden' if an error tracker needs maps.
## Task 12

- **R34** — Task 12: implementer DONE @ 232fbf2 (7 commits: a972ab5 sourcemaps off, ebc2ce5/39d1c98/b16942a a11y fixes, 6acdb6e e2e suite, 1f1fedb/232fbf2 test tweaks). e2e 106 passed ×4 runs (~48 s), 94 screenshots; delivery read asserted _meta.fallbacks === ['cta']; api 468 / dashboard 249. Rulings: [WebServer] console noise from error-state tests — accepted (deferred: silence with LOG_LEVEL=error or route the API's stdout); reuseExistingServer may pick a wrong-env dev server — accepted with a README warning; three "empty" states use the smallest real state — accepted; e2e/ not in the app tsconfig — deferred.
- **R35** — Ruling (REVERSES the Task 8 ruling): starting a json translation creates the locale document with `{}` (empty), not a copy of the default's content — an empty start keeps every field visibly inherited and readers keep the default per field until it is translated (spec §4.9's design); copying would make English look translated and blind the panel. The flow screenshot shows `{}` with 2 inherited fields, so the shipped code may already do this — final review to confirm which and align `not-translated.tsx` + its help text. Cost if wrong: one PUT body.
- **R36** — Task 12: review "Approved" with Important x1: the keyboard test does not assert the tree is one tab stop (row Rename/Delete buttons are stops; test blurs before tabbing). Ruling: row actions tabIndex -1 + F2/Delete tree keys + a test that tabs from a focused row. Ruled-in: e2e tsc type error + type-check e2e/; assert the error message in expectErrorState; drop dead EDITORS.shows.
## Final whole-branch review

- **R37** — One fix wave covered the review's Important findings (JSON translations start as `{}` — the code had shipped the reversed Task 8 behaviour; the duplicate-key guard is gated on its listing; the msw double applies metadata on an identical-hash PUT) plus the ruled-in minors (e2e database-name guard and `reuseExistingServer: !CI`, empty-tree keyboard hint, folder-summary error state, aligned `zod` ranges). Every other minor went to Notion Quillet 17 (dashboard) or Quillet 14 (contract/spec) — the branch is not the place to polish what the spec does not require — cost if wrong: a follow-up branch.
- **R38** — Inherited-field marking is computed client-side over the two drafts (`lib/fallback.ts`) rather than read from delivery's `_meta.fallbacks`, which covers published content only; the editor marks drafts. Spec §9.1 is to be amended to say so (Quillet 14). The folder-order rule (ordered ascending, unordered after, then name), the dist-root/`assets/`-immutable serving rules and the `readFolderMeta` title fallback are likewise spec amendments, not reversions — cost if wrong: documentation only.
- **R39** — TypeScript stays at 6.0.3 repo-wide despite 7.x being current: TS 7 exposes no compiler API for ts-jest and the Nest CLI (Plan 1 ruling). Not a branch regression; revisit when the toolchain supports it — cost if wrong: a version bump.
- **R40** — The fix wave carried one API commit: `DocumentVersion.content` is a Mixed path and Mongoose's default `minimize` dropped an empty `{}` on save, so an empty JSON translation (R35's start state) came back as `null`. `minimize: false` plus an API regression test is in scope because no dashboard-only change could make the flow pass honestly — cost if wrong: one API commit on a dashboard branch.
- **R41** — No migration for versions written as `{}` before R40: the project is pre-release with no deployed environment. If one ever exists, `updateMany({ content: { $exists: false } }, { $set: { content: {} } })` on `document_versions` — recorded on Notion Quillet 14 — cost if wrong: one `updateMany`.
