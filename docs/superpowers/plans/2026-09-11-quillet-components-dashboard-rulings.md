# Quillet components & schemas (dashboard) — execution rulings

Decisions made while executing `2026-09-11-quillet-components-dashboard.md` (branch `feat/components-dashboard`, 42 commits over `4a1ec81`). The components design (`../specs/2026-09-11-quillet-components-design.md`) is binding over the plan; where a ruling amended the design, §6 carries the amendment. Follow-ups are on Notion Quillet 17 (dashboard) and Quillet 22 (resolved-content validation).

Format: `R<n> (<task>)` — what was decided — why — what it costs if wrong.

## Pre-flight

| Pair / task | Produces vs consumes | Finding |
| T1↔T2–T6 | hooks (useSchemas, useValidateSchema, useReferences, typesUrl/useDownloadTypes), msw doubles, fixtures with the three DocumentView fields | consistent; the dashboard plan's Global Constraints were amended by the API fix wave (GET …/schemas shape, in_use shape, _index rule) |
| T4↔T5 | one error Map<path,message> consumed by both views; T4 builds it (server 422 + client validate), T5 renders it in the form | consistent |
| T5↔T6 | ref-field renders inside SchemaForm; T6 supplies RefPicker | consistent (T5 may stub the picker as a text input until T6 — Ruling below) |
| T2 | Schemas page route beside settings; sidebar link + breadcrumb | consistent with the shell's SidebarSlot/useBreadcrumb contracts |
| Global | @cfworker/json-schema in the browser (no eval) — version verified at T1; ajv is NOT used in the dashboard | consistent |
- **R1** — Ruling: Task 5 renders `x-quillet.ref` properties with a placeholder input (key text) until Task 6 replaces it with the picker — cost if wrong: one component swap.
- **R2** — Ruling: the plan's briefs are short prose; every dispatch carries design §6 and the exact API contract block from openapi.json — cost if wrong: none.

## Task 1

- **R3** — Task 1: implementer DONE @ 35a8bd6 (291 dashboard tests). Carry to later tasks: ApiError drops `usedBy` (T6 takes referrers from useReferences or extends errors.ts — Ruling below); invalidateDocument must also invalidate ['references', …] (T6); schemaDocumentQuery not built (T2 adds); useSchemas returns `{ items }`.
- **R4** — Ruling: `ApiError` gains an optional `usedBy` (from an `in_use` 409) in Task 6 so the ConfirmDialog can show referrers without a second request; `invalidateDocument` invalidates `['references', …]` in Task 6 — cost if wrong: one field.
- **R5** — Ruling: fix round 1 = enforce `additionalProperties: false` in the double (`Unknown field `x`.` at `content.x`), DELETE clears a folder default only in the default locale, seed copies the schema fixtures, references double checks the locale (422 for an unknown one), deferred blob-URL revoke, one INDEX_KEY import; carry to Task 2/6: invalidate `qk.schemas`/`qk.references` from document mutations; header comment lists the double's remaining gaps — cost if wrong: small.

## Task 2

- **R6** — Ruling: the sidebar Project-sections nav (incl. the Settings link) stays — it is the navigation §9.2 implies and it fixes an unlinked Settings — cost if wrong: one nav.
- **R7** — Ruling: also in this round — humanise the validator's raw messages in the dialog's problem list (`Instance does not match any of […]` → `type must be one of: array, boolean, …`; unknown-format/enum/required mapped like the API's wording where they coincide); `useApiForm.fields` gets two direct tests; a `format` divergence sentence in the meta-schema comment; `Download types` stays hidden with no schemas (accepted) — cost if wrong: small.
- **R8** — Ruling (T3): DocumentView carries no ancestor path, so the inherit option reads "Inherited from folder: <name>" (no "(from landing/)"), and "None" when the folder has no default; `_index` documents get no Schema select — their `defaultSchema` is a key in the JSON body (they are plain JSON in this dashboard, no folder-settings form) and the editor shows a one-line hint saying so — cost if wrong: one string / one hint.

## Task 3

- **R9** — Ruling: no Schema select on `_schemas/<name>` documents; first option label by `schemaSource` — folder: "Inherited from folder: X", document: "Inherit from folder", null: "None" — cost if wrong: one string, one predicate.
- **R10** — Ruling (T4): client-side validation is advisory — Save stays enabled with client problems (the API is authoritative; ajv-formats and cfworker formats diverge); the schema body validated against is the draft head of `_schemas/<effectiveSchema>` in the default locale via the existing document query; a 422 whose `fields` are all `content.*` lands in the problems list only (no banner), mixed 422s rethrow the non-content fields to the metadata form; problem rows show the path without the `content.` prefix; server messages replace client ones per path and are cleared when the draft text changes — cost if wrong: a few lines each.

## Task 4

- **R11** — Task 4: implementer DONE_WITH_CONCERNS @ 478cc19, 79b4601 (426 unit, e2e 132). Concerns: (1) "Start the <locale> translation" writes `{}`/`''` by design (§4.9 per-field fallback) and the API now refuses it under a schema with `required` — API follow-up: validate a non-default locale's *resolved* content (Notion ticket); msw double stays non-validating on PUT until then. (2) markers anchor on the key token (value for array elements, parent brace for a missing property). (3) hover tint → underline for contrast. (4) route test forges a distinct server sentence.
- **R12** — Ruling: (1) → API follow-up ticket, not this plan; (2) accepted — the key token is the stable anchor in a text document; (3)(4) accepted — cost if wrong: none here.
- **R13** — Notion: Quillet 22 (3d8c86c9-f7f1-816a-9c78-ddc4e30b10b2) filed for the resolved-content validation follow-up (API + faithful msw PUT double + client-side resolved validation).
- **R14** — Task 4: complete (commits 478cc19..4f9158c, re-review clean). Parked (Minor, for the final fix wave): `mergeProblems` still sorts with `localeCompare` (report claimed byte-order) — `schema-validate.ts:220`.
- **R15** — Ruling (T5): the form edits the parsed content and re-serialises through the draft hook's `serialise` so dirty/save/conflict paths are the JSON view's; Form→JSON is always allowed, JSON→Form is disabled with `aria-description` "Fix the JSON first." while the text does not parse; `x-quillet.ref` properties render as a plain key input labelled from the schema until Task 6; booleans use a shadcn checkbox (add it, latest version verified); the per-document view choice is stored under `quillet.view.<slug>.<env>.<key>` — cost if wrong: small.

## Task 5

- **R16** — Ruling (T6): `ApiError` gains `usedBy: { key; locale }[]` read from an `in_use` 409 body (empty otherwise); rename/delete stay enabled while the references query is loading or failed (the API is the gate), disabled only when the panel holds referrers; the Used-by panel lists referrers grouped by key with their paths, capped display at 50 with "and N more"; the picker searches the whole environment's json documents (`useAllDocuments` prefix `''`) client-side, filtered by `effectiveSchema === target` unless the target is `*`; a document whose `$ref` names a key that is not in the list shows the key with a "not found" hint rather than clearing it — cost if wrong: small.

## Task 6

- **R17** — Task 6: implementer DONE_WITH_CONCERNS @ 55ad3a8, e456c6d, dfbddbf (536 unit, e2e 142). Concerns: references request per tree row; rename's 409 lands after the copy (PUT then DELETE) so a stale count leaves both keys; gate hint is a native `title`; picker hand-built (cmdk pins aria-expanded); defaultLocale threaded into the form.
- **R18** — Ruling: (a) the tree's references query is enabled only while that row's action menu or its rename/delete dialog is open — never for every row on render (my decision 4 wording caused it); (b) rename refetches references immediately before copying and refuses with the in-use message if any referrer exists, so a stale count cannot leave two keys; (c) the `title` hint is acceptable if the same sentence is also visible inside the open menu/dialog for keyboard users; (d)(e) accepted — cost if wrong: small. Both (a) and (b) go into fix round 1 with the review's findings.
- **R19** — Ruling (T7): spec §6 is amended to what was built where rulings diverged (inherit option label without a folder path; `_index` `defaultSchema` as a JSON key with an editor hint; no select on `_schemas/`; problems list + markers; form-view rules; picker/used-by/gating) and the README gains a dashboard subsection under "Schemas and references" plus the new spec files in the Browser verification table — cost if wrong: prose.

## Task 7

- **R20** — Task 7: implementer DONE_WITH_CONCERNS @ 689b8af, c96b736, 7d670db (543 unit, e2e 166). Boolean field full-width bar fixed from screenshots; Schemas page four-state block moved to component-states.spec.ts; feature specs lost only duplicate shot() calls; one preamble sentence outside §6 corrected (accepted). Review dispatched over 252cbc3..7d670db.

## Final whole-branch review

- **R21** — Final review: With fixes — 0 Critical, 5 Important (I1 schemas.spec writes `_schemas/faq` into the shared seed → order-dependent with component-states' icon count; I2 New-schema dialog has the problem list but no CodeMirror markers; I3 "simple" rule is a type allow-list but only a keyword deny-list (`not`, `dependentSchemas`, `dependentRequired`, `propertyNames`, `unevaluatedProperties`, `minProperties`, bare `then`/`else` pass); I4 clicking a problem row from the Form view persists the JSON choice; I5 the validator + schema clone is rebuilt per keystroke), 16 Minor.
- **R22** — Ruling: ONE fix wave takes I1–I5 and the cheap Minors (parked `localeCompare` sort; unguarded `metaProblems`; uncapped meta problem list; dangling `aria-controls`; quote inconsistency; two sentences for one refusal; live region mounted with its text); the rest are adjudicated after the wave — cost if wrong: one round.
- **R23** — Ruling (final review rec. 5, accepted): the New-schema dialog's markers were a plan capability dropped without a ruling and the §6 rewording hid it; the fix wave restores the markers and §6 says "markers and a list" — process note: a dropped plan bullet gets a ledger ruling, never only a reworded spec sentence — cost if wrong: none.
- **R24** — Note (final review rec. 6): on the document page the Used-by panel and the tree's row actions share one references query key, so the rename/delete gate is live there without an extra request — better than ruling (a) of Task 6 required.
- **R25** — Fix wave addendum sent: M8 (aria-invalid on the Schema select), M9 (one announcement behaviour for both problem lists), M14 (schema load failure → JSON view + banner with Retry, Save available).
- **R26** — Fix wave: DONE @ c24f2f7..7f384e5 (11 commits; 590 unit, e2e 166 ×2). I1 fixed structurally (red not reproducible: alphabetical scheduling); M10 duplicated picker text (aria-hidden + sr-only) needed an e2e locator fix; useDocumentSchema now returns { schemas, failed, retry }; I3 refuses $defs/$id at the root (accepted: local $ref composition is not simple; $id is refused by the API anyway). Scoped re-review dispatched over 1a0cffb..7f384e5.
- **R27** — Adjudication of the final review's residual Minors (parked to Notion Quillet 17, dashboard follow-ups): M4 duplicated doc comment in `api/errors.ts`; M6 `ui/checkbox.tsx` is raw shadcn output (normalise to the file conventions); M12 `@cfworker/json-schema` lands in the documents-route chunk rather than behind the lazy editor; M13 two-phase mount on form-view open (`undecided` → form); M15 the shared e2e seed schema-binds `landing/` for every spec (convert to an opt-in seeder); M16 `document-editor.tsx` at ~440 lines carries draft, schema closure, problems and view state (split into hooks) — none load-bearing; cost if wrong: a later plan's task each.
- **R28** — Fix wave re-review: All findings addressed, no new Critical/Important breakage. Two new Minors adjudicated: (1) the schema banner said "validation is off" when only a transitive `$ref` target failed while problems were still listed → fixed by the controller (sentence gated on whether the bound schema itself failed; test with `icon` unreachable in the composed closure); (2) `$defs`/`$id` at the root refuse the form → accepted: a root `$defs` only matters with local `$ref` composition, which the rule refuses anyway, and the API refuses `$id` everywhere. Also noted: 10 timing-shaped unit tests failed on a cold first run and passed on the second (parked to Quillet 17).
