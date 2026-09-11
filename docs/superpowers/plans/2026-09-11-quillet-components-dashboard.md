# Quillet Components & Schemas — Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The dashboard half of the components & schemas design: a Schemas page (list, usage, Validate all, Download types, New schema with live meta-validation), a Schema select in the metadata form and `defaultSchema` in the `_index` editor, schema validation surfaced in the JSON view (instant client-side markers + the server's 422 paths), a generated **form view** for simple schemas with a Form/JSON toggle, a reference picker, and a Used-by panel that gates rename/delete — all to the v1 dashboard's layout, form and accessibility contracts (spec §9.2–§9.5).

**Architecture:** New API surface (from the API plan) reaches the dashboard through the regenerated `schema.d.ts` and three new hook files (`schemas.ts`, `references.ts`, `types.ts`). A pure module `schema-form/simple-schema.ts` decides whether a schema is *simple* and turns it into a field list; `SchemaForm` renders that list with the existing `Field`/`ApiForm` primitives, sharing the editor's draft (`useDocumentDraft`) with the JSON view through one `content` object — the form edits the object, the JSON view edits its serialisation, and `applyJson`/`setDraft` already reconcile them. Validation errors (server `content.*` paths, client-side `@cfworker/json-schema` results) are one `Map<path, message>` consumed by both views. The Schemas page is a new layout route beside `settings`. Everything is msw-doubled for unit tests and covered by Playwright four-state + axe runs like the rest of the dashboard.

**Tech Stack:** as v1 dashboard (Vite 8, React 19, TanStack Router/Query, Tailwind 4, shadcn, react-hook-form, CodeMirror 6, Vitest, msw, Playwright + axe) plus `@cfworker/json-schema` (draft 2020-12 validator with no code generation — ajv's `new Function` would need `unsafe-eval` in any future CSP) at its current registry version (verify with `npm view`).

**Spec:** `docs/superpowers/specs/2026-09-11-quillet-components-design.md` §6 (binding), §3–§5 for the contracts it renders; v1 spec §9.2 (layout/text placement), §9.3 (field-scoped errors), §9.4 (a11y), §9.5 (verification). Dashboard rulings: `docs/superpowers/plans/2026-09-10-quillet-v1-dashboard-rulings.md` (Field/useApiForm contracts, `RouteStatusPage`, `ConfirmDialog` `error` prop, msw `resetFixtures`, tree keyboard model).

## Global Constraints

- **Repo/branch:** `quillet-cms`, branch `feat/components-dashboard` from `main` **after** the components API plan has merged (it needs the new routes and `schema.d.ts`). Merge locally when clean.
- **Contracts consumed (from the API plan; exact names):** `DocumentView.schema | effectiveSchema | schemaSource`; `GET …/schemas` → `{ items: [{ name, version, publishedVersion, documents }] }` (built: sorted by `name`; `version`/`publishedVersion` are the schema document's current and published version *numbers*, either `null` when there is no such version; `documents` counts the json documents the schema is in force for, folder-inherited bindings included, over the first 2000 json keys of the environment — a larger environment under-reports); `POST …/schemas/{name}/validate?mode=` → `{ results: [{ key, locale, valid, fields }] }`; `GET …/references/{key}?locale=` → `{ usedBy: [{ key, locale, path }] }`; `GET …/types?draft=1` → `text/plain` `.d.ts` (+ETag); 409 `{ error: 'in_use', message, usedBy }` on delete/rename — `usedBy` entries carry `{ key, locale }` and **no** `path`, so a confirm dialog can list the referrers from the 409 but must call `GET …/references/{key}` for the path; 422 `fields` keyed `content.<dotted path>`; `_index` settings gain `defaultSchema` — inherited down the tree, but a folder's own `_index` never reports an effective schema of its own (nor does a `_schemas/` document), so the `_index` editor must not offer a folder its own default as "inherited" and T3's fixtures must not assert one; `x-quillet` keyword (`ref`, `widget`, `label`, `help`).
- **Form contract (§9.2/§9.3):** every input via `Field` (label → help → control → error, `aria-describedby`/`aria-invalid` wired); validation errors under the field that caused them; request errors in a `Banner` at the form; no toasts for actionable errors; destructive confirmations name the target; four states on every screen (`LoadingState`/`EmptyState`/`ErrorState`/populated); `RouteStatusPage` for route-level states.
- **JSON view stays the escape hatch:** a schema that is not *simple* shows the JSON view with one sentence saying why; the toggle is disabled with that reason as its `aria-description`.
- **Simple schema (exact rule):** root `type: object` with `properties`; every property is one of: `string` (with optional `enum`, `format`, `minLength`/`maxLength`, `x-quillet.widget`), `number`/`integer` (optional `minimum`/`maximum`), `boolean`, `array` whose `items` is one of those three primitive kinds, `object` with `x-quillet.ref` (a reference), or an `object` (no `x-quillet.ref`) whose own properties are all of the kinds above except `object` (one level of nesting). `additionalProperties: false` or absent. Anything else (`oneOf`/`anyOf`/`allOf`, `$ref` composition, arrays of objects, deeper objects, `patternProperties`, `additionalProperties` objects, `const`, `if/then`) → not simple. Reasons are sentences: "Arrays of objects are not editable as a form yet." etc.
- **Accessibility:** axe clean (`wcag2a`, `wcag2aa`) on the new screens at 1280 and 1024; the Form/JSON toggle is a `role="tablist"`; the reference picker is a `combobox` with keyboard support; a single `aria-current` in navigation.
- **Prettier** as v1; `npm test -w apps/dashboard`, `npm run lint`, `npm run e2e -w apps/dashboard` (needs `docker compose up -d`).
- **Commits:** conventional prefix, imperative subject, why-body; **no AI/Claude attribution or session trailers — ever.**

---

## File Structure

```
apps/dashboard/src/api/hooks/schemas.ts          schemasQuery/useSchemas, useValidateSchema, typesUrl/downloadTypes, schemaDocumentQuery
apps/dashboard/src/api/hooks/references.ts       referencesQuery/useReferences
apps/dashboard/src/lib/schema-form/simple-schema.ts   classify(schema) → { simple: true, fields: FieldSpec[] } | { simple: false, reason }
apps/dashboard/src/lib/schema-form/field-spec.ts      FieldSpec union (string|enum|number|boolean|array|object|ref) + labelOf/helpOf
apps/dashboard/src/lib/schema-form/paths.ts           get/set by dotted path (reuses lib/json-path.ts), errorsAt(map, path)
apps/dashboard/src/lib/schema-validate.ts             validateAgainst(schema, content) → Map<path, message> via @cfworker/json-schema + the same humanise table as the API (ported)
apps/dashboard/src/components/schema-form/schema-form.tsx      renders FieldSpec[] with Field primitives; controlled by (content, onChange, errors)
apps/dashboard/src/components/schema-form/{string-field,number-field,boolean-field,enum-field,array-field,object-field,ref-field}.tsx
apps/dashboard/src/components/schema-form/ref-picker.tsx       combobox over documents with the target effective schema
apps/dashboard/src/components/editor/view-toggle.tsx           Form | JSON tablist
apps/dashboard/src/components/editor/schema-errors.tsx         list of content.* errors (JSON view), marker feed for CodeMirror
apps/dashboard/src/components/editor/used-by-panel.tsx         referrers list + gating message
apps/dashboard/src/components/editor/metadata-form.tsx         + Schema select (json only)
apps/dashboard/src/components/editor/document-body.tsx         + form view branch
apps/dashboard/src/components/editor/document-editor.tsx       wires validation map, toggle, used-by
apps/dashboard/src/components/editor/json-editor.tsx           + external diagnostics prop (markers from the map)
apps/dashboard/src/components/docs/{rename-dialog,delete-document}.tsx   in_use handling
apps/dashboard/src/components/docs/tree-node.tsx               schema icon for _schemas/
apps/dashboard/src/components/schemas/{schemas-table,new-schema-dialog,validate-results,download-types-button}.tsx
apps/dashboard/src/routes/_app/p.$project/schemas.tsx          the Schemas page (+ breadcrumb, sidebar link)
apps/dashboard/test/msw/{handlers,state,fixtures}.ts           schemas/references/types/in_use doubles
apps/dashboard/test/{schema-form/*.test.ts(x), schemas/*.test.tsx, editor/*.test.tsx, lib/schema-validate.test.ts}
apps/dashboard/e2e/{schemas.spec.ts, flow.spec.ts (+reference step), a11y.spec.ts (+2 screens)}
```

---

### Task 1: Regenerated types, hooks and msw doubles

**Files:** `src/api/schema.d.ts` (regen), `src/api/hooks/schemas.ts`, `references.ts`, `test/msw/*` (state: `schemas` derived from `_schemas/*` documents; handlers for list/validate/references/types; `in_use` on delete when referenced; `DocumentView` fixtures gain the three fields), tests for the handlers' shapes.
**Produces:** `useSchemas(slug, env)` → `{ items }`; `useValidateSchema(slug, env)` mutation `(name, mode)`; `useReferences(slug, env, key, locale)`; `typesUrl(slug, env, draft)` + `useDownloadTypes()` (fetch → Blob → `URL.createObjectURL` → anchor click; no `download` attribute tricks beyond that); msw `resetFixtures()` covers the new state.
- Steps: regen (`npm run api:types` at the root against the merged `openapi.json`); write hook tests against the doubles (RED on missing hooks); implement; commit `feat(dashboard): hooks and test doubles for schemas, references and types`.

### Task 2: Schemas page

**Files:** `routes/_app/p.$project/schemas.tsx`, `components/schemas/*`, sidebar link + breadcrumb, `test/schemas/schemas-page.test.tsx`, e2e `schemas.spec.ts` (four states + axe).
**Behaviour:** table (Name → link to the document editor of `_schemas/<name>`; Draft v / Published v; Documents using it; actions: Validate all (results in a sheet: per document key/locale, valid or the first message, link to the document), Download types (published; a second menu item for drafts)). "New schema" opens `NewSchemaDialog`: name input (grammar + "would collide with X" from a 422 `key`), a CodeMirror JSON editor pre-filled with `{ "type": "object", "properties": {}, "additionalProperties": false }`, live meta-validation with `@cfworker/json-schema` against the 2020-12 meta-schema (markers + list), submit = PUT `_schemas/<name>` (default locale, `type: json`), 422 `content.*` → markers, `key`/`type` → fields, then navigate to the editor. Empty state: "No schemas yet" with the New schema action. Error state with retry.
- Steps: tests first (list/empty/error/populated, validate results, download triggers a blob URL, new-schema dialog validation placement), implement, e2e, commit `feat(dashboard): schemas page`.

### Task 3: Schema binding in the editor

**Files:** `metadata-form.tsx` (+ `Schema` select for json documents: options "Inherited: hero (from landing/)" when `schemaSource === 'folder'` else "None", then every schema name; value `''` = inherit/none → sends `schema: null`; help: "Validates this document's content. Inherit from the folder, or pick one here."), `_index` editor: the folder-settings form gains `defaultSchema` (select, same options minus inherit), `test/editor/metadata-form.test.tsx`, msw PUT echo.
- Steps: RED, implement, commit `feat(dashboard): choose a document's schema`.

### Task 4: Validation in the JSON view

**Files:** `lib/schema-validate.ts` (+ ported `humanise` table — same messages as the API; unit-tested against the same fixtures as the API's `humanise.spec.ts`, copied), `json-editor.tsx` (`diagnostics?: { path; message }[]` prop → CodeMirror lint markers at the JSON path's position — locate via a light JSON tokenizer walking to the path, falling back to line 1), `schema-errors.tsx` (list under the editor: "3 problems" with path → message, each a button that focuses the marker), `document-editor.tsx` (merge: server 422 `content.*` from the save result → `serverErrors`; client-side validation of the parsed draft → `clientErrors`; server wins per path until the draft changes), `use-document-draft.ts` (expose `fieldErrors` from a 422 save instead of only the banner), tests.
- Steps: RED (errors appear at the right path, server error replaces client one, clears on edit), implement, commit `feat(dashboard): show schema errors in the json view`.

### Task 5: The form view

**Files:** `lib/schema-form/*`, `components/schema-form/*` (except ref-picker), `view-toggle.tsx`, `document-body.tsx`, `document-editor.tsx`, tests (`simple-schema.test.ts` table: each simple kind accepted; each non-simple reason string; `schema-form.test.tsx`: renders every field kind, edits update the shared content, errors under the field, enum select, array chips add/remove/reorder with keyboard, one-level object as a fieldset with legend, `widget: markdown` renders the markdown editor inline), e2e (form/JSON toggle keeps the draft, error under the field after a 422, non-simple reason shown).
**Rules:** the toggle defaults to Form when simple and the document has an effective schema; the choice persists per document in `localStorage` (try/catch); the JSON view's "Format" and validity gate (`onValidity`) are unchanged; the Form view marks the draft dirty exactly like typing does.
- Steps: RED, implement, commit `feat(dashboard): edit simple schemas as a form`.

### Task 6: References — picker, Used-by, gating

**Files:** `ref-picker.tsx` (combobox: search by title/key over `useAllDocuments` filtered by `effectiveSchema === target` (or any json doc for `*`); shows title + key; Clear; the value is `{ $ref: key }`), `ref-field.tsx`, `used-by-panel.tsx` (aside section "Used by" listing referrers as links with the path; empty: "Not referenced"), `rename-dialog.tsx`/`delete-document.tsx` (409 `in_use` → the `ConfirmDialog` `error` shows the message and the first referrers; rename/delete actions disabled up front with `aria-description` "Used by N documents" when the panel has referrers), `tree-node.tsx` icon, tests, e2e (pick a hero on a page, save, publish, read through delivery and assert the inlined content + `_meta.refs` in `flow.spec.ts`; deletion refused screen).
- Steps: RED, implement, commit `feat(dashboard): reference picker and used-by`.

### Task 7: Verification pass

Screens: schemas (4 states × 2 widths), editor form view, editor JSON view with errors, used-by, new-schema dialog; axe clean; screenshots gitignored as before; README dashboard section + spec §6 confirmed; commit `test(dashboard): browser verification for schemas and references`.

---

## Self-review
Spec §6 bullets → T2 (page), T3 (metadata + `_index`), T4/T5 (views + errors), T6 (picker, used-by, gating, tree icon), T7 (verification). §9.2–§9.5 contracts restated in Global Constraints. No placeholders: every message/option string that the UI shows is fixed here or in the API plan; field-kind rules are exact. Types consumed match the API plan's Produces lines by name.

## Definition of done
`npm test -w apps/dashboard`, `npm run lint`, `npm run e2e -w apps/dashboard` green; axe clean on the new screens; Notion **Quillet 21** (Components & schemas — dashboard) Done.
