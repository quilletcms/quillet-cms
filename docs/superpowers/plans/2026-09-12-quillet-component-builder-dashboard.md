# Quillet Component Builder and Library — Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The dashboard half of the component builder design — §3 (the builder screen), §4 (composition: embedded components and block lists), §5 (translations and the `translatable` flag), §6 (the Components library, instances, singletons, versions and "what changed") and §7's sync layout as the README describes it — so that a person who has never read JSON Schema builds `cta`, `hero` and `page` with a form, makes a page instance out of two blocks with an embedded component, an image and a link, translates it, publishes it, and downloads the types.

**Architecture:** The API plan ships §8 first, so this plan starts by regenerating `src/api/schema.d.ts` and stops if `SchemaSummary.embeds` is not in it. The v1 "simple schema" rule in `src/lib/schema-form/simple-schema.ts` is replaced by the v2 form rule of §3.7 — the same walk, widened to richtext, code, media, links, dates, groups, embedded components (`$ref`, five levels, cycle-checked) and block lists (`oneOf` of bare `$ref`s) — and a new pure module `src/lib/schema-builder.ts` turns a builder model into that schema and back, tested as a round trip. The builder is three routes under `/p/:project/components` sharing the document editor's existing draft, publish and history machinery; the form view gains one renderer per new kind; `src/lib/schema-diff.ts` is a pure function the history sheet reads. Everything new is doubled in `test/msw` and photographed by Playwright at both widths.

**Tech Stack:** Node 26; Vite 8 + React 19 + TanStack Router (file-based) + TanStack Query 5 + Tailwind 4 + shadcn (Radix) + react-hook-form + zod 4 + CodeMirror 6 + `@cfworker/json-schema`; Vitest 5 + Testing Library + msw 2; Playwright 1.63 + `@axe-core/playwright`; TypeScript 6.0.3. New: `@tiptap/react`, `@tiptap/starter-kit`, `@tiptap/pm` (rich text) and six CodeMirror language packages, all lazy-loaded behind the editor boundary.

**Spec:** `docs/superpowers/specs/2026-09-12-quillet-component-builder-design.md` — **§3, §4, §5, §6 and §7.1 are binding and this plan implements all of them**; §8 is consumed exactly as written and built by the sibling API plan. Under it: `docs/superpowers/specs/2026-09-11-quillet-components-design.md` (the schema model, slice 2), `docs/superpowers/specs/2026-09-12-quillet-file-storage-design.md` §8–§9 (`$asset`, the asset picker and field), and `docs/superpowers/specs/2026-09-09-quillet-cms-design.md` §9.1–§9.5 (screens, layout and text placement, field-scoped errors, accessibility, verification). Prior rulings this plan must not contradict: `docs/superpowers/plans/2026-09-10-quillet-v1-dashboard-rulings.md`, `docs/superpowers/plans/2026-09-11-quillet-components-dashboard-rulings.md` (R1, R4, R10, R15, R16, R18, R26, R28 — the form-view rules, the advisory client-side validation, `ApiError.usedBy`, references queried only when an action reaches for them, `$defs`/`$id` refused at the root), `docs/superpowers/plans/2026-09-11-quillet-v1-followups-dashboard-rulings.md`.

## Global Constraints

- **Repo/branch:** `quillet-cms`, branch `feat/component-builder-dashboard` cut from `main` **after the component-builder API plan (§8) has merged**. Nothing here is startable before that: Task 1 step 1 regenerates types from the merged contract and stops if the new fields are absent.
- **Node 26.** Every command in this plan runs after `source ~/.nvm/nvm.sh && nvm use 26`.
- **Consumes (from the API plan — spec §8, exact contract, already merged):**
  - `SchemaSummary` gains `title: string | null`, `fields: number`, `embeds: string[]` (direct bare-`$ref` names, sorted) and `singleton: boolean`; `documents` stays and is still the bounded scan's count (§8.3).
  - `DocumentView`, document listing items and `ValidateResult` gain `preview: string | null` — the effective schema's `x-quillet.preview` property in the **current** body, cut to 120 characters (§8.3). The dashboard's label for an instance everywhere is `preview ?? title ?? key`.
  - `DocumentView.schemaSource` gains `'singleton'`.
  - `x-quillet` accepts `preview` and `singleton` (root only), `order: string[]` (any object with `properties`), `translatable: false` (any property), `widget` gaining `richtext | code` on strings and `video | link` on objects, `language` with `widget: code`, and `accept` / `maxBytes` with `image | video | file` (§8.1).
  - `default` must validate against its own property's schema: 422 `content.<path>.default` — `The default must satisfy the field's own rules.`; on a media, link, reference or block-list property — `This kind of field cannot have a default.` (§8.1).
  - `_component` is reserved: refused as an author's property anywhere (422 `content.<path>.properties._component`: `` `_component` is reserved for block lists.``), injected onto every compiled schema as `properties._component: { const: '<own name>' }`, and required to equal the schema's own name when present (§4.2).
  - A block list is `array` whose `items` is a `oneOf` of **bare `$ref`s only**: 422 `content.<path>.items.oneOf.<n>`: `A block list may only list components by name.` The humanised failure without `_component` reads `Must be one of: hero, cta, faq — say which with \`_component\`.` (§4.2).
  - Depth and cycles (§4.3): 422 `content.<path>.$ref` — ``Embedding `card` here would nest components 6 levels deep; the limit is 5.`` and ``` `page` would contain itself through `section`. ```
  - Rich text is sanitised on save; the answer carries the sanitised string and the editor replaces its draft with it as after any save; `maxLength` is measured after sanitising (§8.2).
  - A shared (`translatable: false`) path in a non-default locale is **refused**: 422 `content.<path>`: ``This field is shared across locales; edit it in `en`.`` (§5).
  - Links (§8.4): a `widget: link` value is `{ label?, href }` or `{ label?, ref }`, exactly one of the two. 422 `content.<path>`: `A link needs either \`href\` or \`ref\`.` and `Use an http, https, mailto or tel address.`; a bad `ref` gets slice 2 §3.1's reference sentences. A link's `ref` is in `refs[]`; delivery leaves links as stored.
  - Deleting a bound component (§8.5): `DELETE …/documents/_schemas/<name>` answers **409** `{ error: 'in_use', message: 'This component is in use.', usedBy: [{ key, locale }] }` (first 50, sorted) while any instance, embedding component, referencing component or singleton exists. Note the message differs from the document-level `in_use` sentence the dashboard already shows.
  - Singletons (§6.6, §8.6): `_singletons` is a reserved top-level folder, one segment deep, served by delivery; `effectiveSchemaOf` answers the component's name with `schemaSource: 'singleton'`; 422 `key`: ``` `_singletons/<name>` needs a singleton component called `<name>`. ```; 422 `schema`: `A singleton is bound to its component.` and ``` `settings` is a singleton; its one instance is `_singletons/settings`. ``` (on a folder-inherited binding the same sentence lands on `content`); 422 `content.x-quillet.singleton`: `Delete the other instances first: 3 documents use this component.`
  - Types (§8.7): every interface gains `_component?: "<name>"` first; a block list is `Array<Hero | Cta>`; media are `Asset`; a link is the new `Link`; `link` joins the reserved names — 422 `key`: `` `link` is reserved for the generated types.``
  - Everything else — versions, publish, `POST …/schemas/{name}/validate`, `GET …/types`, `GET …/references/{key}` — is unchanged in shape.
- **Regenerate types first.** `npm run openapi` at the root (API → `openapi.json`), then `npm run api:types` (→ `apps/dashboard/src/api/schema.d.ts`). Both in Task 1 step 1.
- **New dependencies, and only these:** `@tiptap/react` **3.31.3**, `@tiptap/starter-kit` **3.31.3**, `@tiptap/pm` **3.31.3**, `@codemirror/lang-javascript` **6.2.5**, `@codemirror/lang-html` **6.4.12**, `@codemirror/lang-css` **6.3.1**, `@codemirror/lang-yaml` **6.1.3**, `@codemirror/lang-python` **6.2.1**, `@codemirror/lang-sql` **6.10.0** (the six the spec lists; `lang-json` and `lang-markdown` are already installed, and `plain` and `shell` are unhighlighted). **Re-verify each with `npm view <pkg> version` in the step that installs it** and pin as `^<that version>`; never a remembered number. All nine are **lazy-loaded behind the editor boundary** — reached only through `useLazyModule(() => import(…))` or `React.lazy` — and the existing `no-restricted-imports` guard in `apps/dashboard/eslint.config.mjs` is extended so a static import anywhere under `src/` is a lint error.
- **Form contract (§9.2/§9.3):** every input goes through `Field`/`FieldLayout` (label → help → control → error, `aria-describedby`/`aria-invalid` wired); a validation error sits under the input that caused it; only page-level problems go in a `Banner`; destructive confirmations name the exact target through `ConfirmDialog`; no toasts for anything actionable.
- **Four states on every screen** — loading, empty, error, populated — exercised deliberately in tests (§9.2, §9.5). The Components page, the builder, the Instances sheet, the Versions sheet and the asset/instance pickers each have all four. `RouteStatusPage` for route-level states.
- **Accessibility (§9.4):** keyboard reachable throughout; the field list reorders with **Alt+ArrowUp / Alt+ArrowDown** exactly as `src/components/schema-form/array-field.tsx` moves a chip — same keys, same `aria-live="polite"` announcement, same refocus of the moved row's handle after the re-render — and native HTML5 drag (`draggable` rows, `dragstart`/`dragover`/`drop`, one `data-drop-position` attribute) is an **addition**, never the only way. Builder/JSON is a `role="tablist"`; the Builder tab is `aria-disabled` (reachable, never `disabled`) with its reason in `aria-description`. axe clean (`wcag2a`, `wcag2aa`) on every new screen in every state at **1280** and **1024**, and no horizontal scrollbar at 1024.
- **Copy is specific and free of jargon.** Every user-visible string in this plan is written out verbatim, most straight from the spec; none is to be improvised at implementation time. "Schema" appears in the dashboard in exactly two places: the builder's JSON tab, and the sentence under it — *"This is the component's JSON Schema, which is what the API stores and the CLI pulls."*
- **Region-qualified locales everywhere.** Fixtures, seeds, tests, e2e and README steps use `en-US` and `de-DE` — never bare `en`/`de`.
- **Media types depend on the file storage slice.** The `image`, `video` and `file` builder types render `AssetField`/`AssetPicker` from `src/components/media/` **where those modules exist**, and a plain `{ "$asset": "<id>" }` key input otherwise. The plans are ordered but file storage may not have merged first, so the renderer resolves the module at runtime through `useLazyModule` and falls back — no flag is read, no build breaks either way. Task 4 step 9 states the fallback and tests both branches.
- **msw double for every new contract point** (Task 1): `_component` injected on compile and absent from stored bodies, the `preview` field, the `SchemaSummary` additions, the singleton 422s, the bound-component 409 `in_use` with its own message, the sanitised richtext echo on `PUT`, the shared-field 422, the link shape. Tests that need a state the double cannot reach arrange it through `state` or `server.use`, never by loosening the double.
- **Prettier** as configured (`npm run format:check` at the root is part of `npm run lint`).
- **Verification per task:** `npm test -w apps/dashboard` and `npm run lint` (root). Tasks that touch e2e additionally run `npm run e2e -w apps/dashboard` — before which: `docker compose up -d`, and **kill anything already listening on :3000 or :5173** (`lsof -ti tcp:3000 -ti tcp:5173 | xargs -r kill`), because Playwright's `reuseExistingServer` will otherwise run the suite against a server nobody configured.
- **e2e gets its own projects.** The worker's shared seed is read-only and binds no folder; every spec here that writes a component, an instance or a singleton calls `createProject` for a project of its own, as `e2e/schemas.spec.ts` already does.
- **Commits:** conventional prefix, imperative subject, and a body saying *why*. **No AI/Claude attribution, no `Co-Authored-By`, no session trailers — ever.**

---

## File Structure

```
apps/dashboard/src/api/schema.d.ts                          regenerated from the merged openapi.json
apps/dashboard/src/api/keys.ts                              qk.schemas unchanged; qk.instances(slug, env, name)
apps/dashboard/src/api/hooks/schemas.ts                     useSchemas (new SchemaSummary fields), useValidateSchema, useDownloadTypes
apps/dashboard/src/api/errors.ts                            componentInUseMessage — the 409's sentence plus the named referrers
apps/dashboard/src/lib/key.ts                               SINGLETONS_SEGMENT, isSingletonKey, singletonKeyOf
apps/dashboard/src/lib/schema-form/field-spec.ts             NEW — the v2 FieldSpec union and its readers (split out of simple-schema.ts)
apps/dashboard/src/lib/schema-form/simple-schema.ts          the v2 form rule (§3.7): widgets, media, links, groups, components, blocks, depth, cycles, order
apps/dashboard/src/lib/schema-form/field-problems.ts         placeProblems recurses into groups, components and block items
apps/dashboard/src/lib/schema-builder.ts                     NEW — BuilderComponent ⇄ JSON Schema (§3.5), the type table, field validation
apps/dashboard/src/lib/schema-diff.ts                        NEW — the field-level "what changed" of §6.7
apps/dashboard/src/lib/schema-validate.ts                    compileSchema injects properties._component as the API does (§4.2)
apps/dashboard/src/lib/schema-seed.ts                        seedFor takes `default` first, and seeds optional fields that have one
apps/dashboard/src/lib/shared-paths.ts                       NEW — the shared (non-translatable) paths a schema declares (§5)
apps/dashboard/src/components/builder/component-builder.tsx  NEW — the builder screen: settings, field list, JSON tab, save/publish
apps/dashboard/src/components/builder/component-settings.tsx NEW — Name, Title, Description, Preview field, Singleton
apps/dashboard/src/components/builder/field-list.tsx         NEW — the <ol>, Alt+Arrow, native drag, add/remove, the bounds
apps/dashboard/src/components/builder/field-row.tsx          NEW — one collapsed row and its expanded editor (§3.4)
apps/dashboard/src/components/builder/field-editor.tsx       NEW — the per-type settings of §3.5
apps/dashboard/src/components/builder/option-list.tsx        NEW — the Select field's options, keyboard-reorderable
apps/dashboard/src/components/builder/component-picker.tsx    NEW — the library select (Component, Reference) and the chips (Block list)
apps/dashboard/src/components/builder/default-control.tsx    NEW — the field's own control, standing in for its default
apps/dashboard/src/components/builder/json-tab.tsx           NEW — CodeMirror + metaProblems + the sentence under it
apps/dashboard/src/components/builder/use-builder-draft.ts   NEW — one draft behind both tabs, dirty/save/publish through usePutDocument
apps/dashboard/src/components/components/components-table.tsx NEW — the library table (§6.1)
apps/dashboard/src/components/components/new-component-dialog.tsx NEW — name + Create (§3.1)
apps/dashboard/src/components/components/new-instance-dialog.tsx  NEW — Folder, Key, Title, the seed (§6.2)
apps/dashboard/src/components/components/duplicate-dialog.tsx     NEW — the copy (§6.3)
apps/dashboard/src/components/components/delete-component.tsx     NEW — the gate and the 409 (§6.5)
apps/dashboard/src/components/components/instances-sheet.tsx      NEW — Instances of Hero (§6.4)
apps/dashboard/src/components/components/component-versions.tsx    NEW — the versions sheet with "What changed" and Compare (§6.7)
apps/dashboard/src/components/components/schema-diff-view.tsx      NEW — the diff rows and the JSON fallback
apps/dashboard/src/components/components/download-types-button.tsx  relabelled (§7.1)
apps/dashboard/src/components/schema-form/schema-form.tsx     renders groups, components and block lists; hides shared fields
apps/dashboard/src/components/schema-form/leaf-field.tsx      dispatches the new leaf kinds
apps/dashboard/src/components/schema-form/richtext-field.tsx  NEW — TipTap, lazy (§8.2)
apps/dashboard/src/components/schema-form/code-field.tsx      NEW — CodeMirror with a lazy language (§8.2)
apps/dashboard/src/components/schema-form/asset-field-slot.tsx NEW — AssetField where file storage exists, a key input otherwise
apps/dashboard/src/components/schema-form/link-field.tsx      NEW — URL box or instance picker, exactly one (§3.5)
apps/dashboard/src/components/schema-form/date-field.tsx      NEW — date / datetime-local, round-tripped as the format says
apps/dashboard/src/components/schema-form/component-fieldset.tsx NEW — an embedded component's nested fieldset (§4.1)
apps/dashboard/src/components/schema-form/block-list-field.tsx  NEW — "Add block ▾", remove, reorder, `_component` (§4.2)
apps/dashboard/src/components/schema-form/shared-note.tsx     NEW — "Shared across locales." (§5)
apps/dashboard/src/components/editor/use-editor-problems.ts   shared paths, the v2 analysis, the component closure
apps/dashboard/src/components/editor/document-editor.tsx      the "Open it in the builder." line on a `_schemas/` document
apps/dashboard/src/components/docs/tree-node.tsx              the pin icon for `_singletons/`
apps/dashboard/src/components/docs/new-document-dialog.tsx    seeds from `default`; refuses a singleton's component
apps/dashboard/src/components/shell/project-nav.tsx           Schemas → Components
apps/dashboard/src/routes/_app/p.$project/components.tsx      NEW — the layout (<Outlet/> + breadcrumb)
apps/dashboard/src/routes/_app/p.$project/components/index.tsx NEW — the library page
apps/dashboard/src/routes/_app/p.$project/components/new.tsx   NEW — the empty builder
apps/dashboard/src/routes/_app/p.$project/components/$name.tsx NEW — the builder over one component
apps/dashboard/src/routes/_app/p.$project/schemas.tsx          becomes a redirect to /components, keeping ?env=
apps/dashboard/src/components/schemas/*                        deleted; new-schema-dialog.tsx's editor moves into json-tab.tsx
apps/dashboard/test/msw/{fixtures,state,handlers}.ts           the new contract points
apps/dashboard/test/{lib,schema-form,builder,components,editor,routes}/*.test.ts(x)
apps/dashboard/e2e/components.spec.ts                          renamed from schemas.spec.ts, rewritten for §12.1–§12.8
apps/dashboard/e2e/{component-states,a11y,form-view,flow}.spec.ts  migrated
apps/dashboard/e2e/seeders.ts                                  seedComponents(request, slug) — cta, hero, page
README.md                                                      the Components section, the walkthrough step, the verification table
```

---

### Task 1: The v2 field model, the schema emitter, and a double that tells the truth

**Files:**
- Modify: `openapi.json` (regenerated), `apps/dashboard/src/api/schema.d.ts` (regenerated)
- Create: `src/lib/schema-form/field-spec.ts`, `src/lib/schema-builder.ts`, `src/lib/shared-paths.ts`
- Modify: `src/lib/schema-form/simple-schema.ts`, `src/lib/schema-form/field-problems.ts`, `src/lib/schema-validate.ts`, `src/lib/schema-seed.ts`, `src/lib/key.ts`, `src/api/hooks/schemas.ts`, `src/api/errors.ts`, `src/api/keys.ts`
- Modify: `test/msw/{fixtures,state,handlers}.ts`
- Test: `test/lib/{field-spec,simple-schema-v2,schema-builder,shared-paths,schema-seed,key}.test.ts`, `test/api/handlers.test.ts`

**Interfaces:**
- Produces: `src/lib/schema-form/field-spec.ts` — the v2 union. `StringFormat = 'date' | 'date-time' | 'uri' | 'email'`; `StringWidget = 'textarea' | 'markdown'`; `MediaWidget = 'image' | 'video' | 'file'`; `CodeLanguage` (the thirteen of §3.5); `PrimitiveSpec` (string/number/boolean, each with `default?`); `LeafSpec` (the primitives plus `{ kind: 'richtext'; maxLength? }`, `{ kind: 'code'; language: CodeLanguage; maxLength? }`, `{ kind: 'array'; items: PrimitiveSpec; minItems?; maxItems?; uniqueItems?; default? }`, `{ kind: 'ref'; target: string }`, `{ kind: 'asset'; media: MediaWidget; accept?: string[]; maxBytes? }`, `{ kind: 'link' }`); `GroupSpec = { kind: 'group'; fields: LeafSpec[] }`; `ComponentSpec = { kind: 'component'; component: string; fields: FieldSpec[] }`; `BlocksSpec = { kind: 'blocks'; blocks: BlockSpec[]; minItems?; maxItems? }` with `BlockSpec = { component: string; label: string; fields: FieldSpec[] }`; `FieldSpec = LeafSpec | GroupSpec | ComponentSpec | BlocksSpec`. Every `FieldSpec` carries `name`, `label`, `help?`, `required`, `translatable`. Also `labelOf`, `helpOf`, `extensionOf`.
- Produces: `analyseSchema(schema: unknown, refs: Record<string, unknown>): Analysis` — unchanged signature, v2 rule, `Analysis` still `{ simple: true; fields } | { simple: false; reason } | { simple: null }`; `REASONS` gains `blockListItems`, `tooDeep`, `cycle(name)`, `badFormat`, `codeNeedsLanguage`, `reservedComponent`, `extension(key)`.
- Produces: `src/lib/schema-builder.ts` — `BuilderComponent`, `BuilderField`, `BuilderType`, `BUILDER_TYPES`, `newField()`, `emitSchema(component): Record<string, unknown>`, `emitField(field): Record<string, unknown>` (exported, because the Default control checks a default against the field's own emitted schema), `parseSchema(schema): { buildable: true; component } | { buildable: false; reason: string }`, `nameProblem(name, siblings, selfId): string | null`, `OFFERS_DEFAULT: ReadonlySet<BuilderType>`, `MAX_ROOT_FIELDS = 100`, `MAX_GROUP_FIELDS = 50`, `MAX_BLOCKS = 20`, `MAX_OPTIONS = 100`, `CODE_LANGUAGES`.
- Produces: `src/lib/shared-paths.ts` — `sharedPathsOf(schema: unknown, refs: Record<string, unknown>): Set<string>`, the dotted paths a schema declares `translatable: false` for.
- Produces: `compileSchema` injects `properties._component: { const: name }` into every named schema it registers, so the browser's verdict about a block body matches the API's.
- Produces: `seedFor(schema, refs)` takes `default` before the emptiest value and seeds every **optional** property that has one.
- Produces: `src/lib/key.ts` — `SINGLETONS_SEGMENT = '_singletons'`, `isSingletonKey(key): boolean`, `singletonKeyOf(name): string`; `isValidKey` accepts `_singletons/<one segment>` and nothing deeper.
- Produces: `src/api/errors.ts` — `componentInUseMessage(error: unknown): string` — the 409's own sentence followed by the referrers as `landing/spring (en-US)`, five then `and N more`.
- Produces: `qk.instances(slug, env, name)` = `['instances', slug, env, name] as const`.
- Produces: the msw double answers every contract point in the Global Constraints list above, and `test/msw/fixtures.ts` exports `fx.ctaSchema`, `fx.heroSchema` and `fx.pageSchema` as the three §4.4 bodies with region-qualified locales throughout.

- [ ] **Step 1: Regenerate the contract and stop if §8 is not merged**

```bash
source ~/.nvm/nvm.sh && nvm use 26
npm run openapi          # apps/api → openapi.json
npm run api:types        # openapi.json → apps/dashboard/src/api/schema.d.ts
git diff --stat openapi.json apps/dashboard/src/api/schema.d.ts
grep -c 'embeds' apps/dashboard/src/api/schema.d.ts
grep -c 'singleton' apps/dashboard/src/api/schema.d.ts
grep -c 'preview' apps/dashboard/src/api/schema.d.ts
```

Expected: `SchemaSummary` carries `title`, `fields`, `embeds`, `singleton`; `DocumentView` and `ValidateResult` carry `preview`; `schemaSource` includes `'singleton'`. If any is missing, the API plan is not merged — stop and say so.

- [ ] **Step 2: Install the nine dependencies, verifying each version**

```bash
source ~/.nvm/nvm.sh && nvm use 26
for p in @tiptap/react @tiptap/starter-kit @tiptap/pm \
         @codemirror/lang-javascript @codemirror/lang-html @codemirror/lang-css \
         @codemirror/lang-yaml @codemirror/lang-python @codemirror/lang-sql; do
  echo -n "$p "; npm view "$p" version
done
```

Expected (re-verify — pin whatever the registry answers, as `^<version>`): `@tiptap/*` 3.31.3, `lang-javascript` 6.2.5, `lang-html` 6.4.12, `lang-css` 6.3.1, `lang-yaml` 6.1.3, `lang-python` 6.2.1, `lang-sql` 6.10.0. Then:

```bash
npm install -w apps/dashboard \
  @tiptap/react@^3.31.3 @tiptap/starter-kit@^3.31.3 @tiptap/pm@^3.31.3 \
  @codemirror/lang-javascript@^6.2.5 @codemirror/lang-html@^6.4.12 \
  @codemirror/lang-css@^6.3.1 @codemirror/lang-yaml@^6.1.3 \
  @codemirror/lang-python@^6.2.1 @codemirror/lang-sql@^6.10.0
```

Then extend the lazy-import guard in `apps/dashboard/eslint.config.mjs` — the `group` array of the existing `no-restricted-imports` block becomes:

```js
          patterns: [
            {
              group: ['**/schema-validate', '**/meta-schema'],
              message:
                'Loaded on demand: use `useLazyModule(() => import(…))`, or the light helpers in `json-schema-problems.ts` and `schema-refs.ts`.',
            },
            {
              // TipTap carries ProseMirror and each CodeMirror language carries
              // its own Lezer grammar. A component with one rich text field
              // must not put either into the documents route's chunk, so they
              // are reached through `React.lazy` or `useLazyModule` and a
              // static import anywhere under `src/` is an error rather than a
              // note. `richtext-field.tsx` and `code-field.tsx` are the two
              // boundaries; both import dynamically.
              group: ['@tiptap/*', '@codemirror/lang-*'],
              message:
                'Loaded on demand behind the editor boundary: import it inside a `lazy()` or `useLazyModule(() => import(…))` callback.',
            },
          ],
```

Run: `npm run lint` — PASS (nothing imports them yet).

- [ ] **Step 3: Commit the contract and the dependencies**

```bash
git add openapi.json apps/dashboard/src/api/schema.d.ts apps/dashboard/package.json package-lock.json apps/dashboard/eslint.config.mjs
git commit -m "chore(dashboard): consume the component builder contract and the editor libraries

The builder needs the §8 views — SchemaSummary's title, fields, embeds and
singleton, DocumentView's preview, the singleton schemaSource — and two
editors it cannot draw without. Both libraries stay behind the lazy import
guard so a component with one rich text field does not pull ProseMirror into
every documents route."
```

- [ ] **Step 4: RED — the v2 field model recognises every §3.5 row**

Create `apps/dashboard/test/lib/simple-schema-v2.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { analyseSchema, REASONS } from '@/lib/schema-form/simple-schema'
import type { BlocksSpec, ComponentSpec, FieldSpec } from '@/lib/schema-form/field-spec'

/** A root that holds exactly the one property under test. */
const root = (name: string, property: unknown, extra: Record<string, unknown> = {}) => ({
  type: 'object',
  properties: { [name]: property },
  additionalProperties: false,
  'x-quillet': { order: [name] },
  ...extra,
})

function fieldsOf(schema: unknown, refs: Record<string, unknown> = {}): FieldSpec[] {
  const analysis = analyseSchema(schema, refs)
  if (analysis.simple !== true) throw new Error(`not simple: ${JSON.stringify(analysis)}`)
  return analysis.fields
}

describe('the v2 form rule', () => {
  it('reads rich text as its own kind', () => {
    const [field] = fieldsOf(
      root('body', { type: 'string', maxLength: 8000, 'x-quillet': { widget: 'richtext' } }),
    )
    expect(field).toMatchObject({ kind: 'richtext', name: 'body', maxLength: 8000 })
  })

  it('reads code with its language', () => {
    const [field] = fieldsOf(
      root('snippet', { type: 'string', 'x-quillet': { widget: 'code', language: 'typescript' } }),
    )
    expect(field).toMatchObject({ kind: 'code', language: 'typescript' })
  })

  it('refuses code with no language', () => {
    const analysis = analyseSchema(root('snippet', { type: 'string', 'x-quillet': { widget: 'code' } }))
    expect(analysis).toEqual({ simple: false, reason: REASONS.codeNeedsLanguage })
  })

  it('reads the three media widgets as one kind with its bounds', () => {
    const [field] = fieldsOf(
      root('poster', {
        type: 'object',
        'x-quillet': { widget: 'video', accept: ['video/mp4'], maxBytes: 10_485_760 },
      }),
    )
    expect(field).toMatchObject({
      kind: 'asset',
      media: 'video',
      accept: ['video/mp4'],
      maxBytes: 10_485_760,
    })
  })

  it('reads a link', () => {
    const [field] = fieldsOf(root('cta', { type: 'object', 'x-quillet': { widget: 'link' } }))
    expect(field).toMatchObject({ kind: 'link', name: 'cta' })
  })

  it('accepts the four formats and refuses a fifth', () => {
    for (const format of ['date', 'date-time', 'uri', 'email'] as const) {
      const [field] = fieldsOf(root('when', { type: 'string', format }))
      expect(field).toMatchObject({ kind: 'string', format })
    }
    expect(analyseSchema(root('id', { type: 'string', format: 'uuid' }))).toEqual({
      simple: false,
      reason: REASONS.badFormat,
    })
  })

  it('carries defaults, bounds and the translatable flag', () => {
    const [field] = fieldsOf(
      root('headline', {
        type: 'string',
        maxLength: 120,
        default: 'Hello',
        'x-quillet': { label: 'Headline', help: 'One line.', translatable: false },
      }),
    )
    expect(field).toMatchObject({
      kind: 'string',
      label: 'Headline',
      help: 'One line.',
      translatable: false,
      default: 'Hello',
      maxLength: 120,
    })
  })

  it('defaults translatable to true', () => {
    const [field] = fieldsOf(root('headline', { type: 'string' }))
    expect(field.translatable).toBe(true)
  })

  it('sorts by x-quillet.order rather than by key position', () => {
    const fields = fieldsOf({
      type: 'object',
      properties: { blurb: { type: 'string' }, headline: { type: 'string' } },
      additionalProperties: false,
      'x-quillet': { order: ['headline', 'blurb'] },
    })
    expect(fields.map((field) => field.name)).toEqual(['headline', 'blurb'])
  })

  it('falls back to insertion order where there is no order', () => {
    const fields = fieldsOf({
      type: 'object',
      properties: { blurb: { type: 'string' }, headline: { type: 'string' } },
    })
    expect(fields.map((field) => field.name)).toEqual(['blurb', 'headline'])
  })

  it('reads a group of leaves as its own kind', () => {
    const [field] = fieldsOf(
      root('address', {
        type: 'object',
        properties: { street: { type: 'string' }, city: { type: 'string' } },
        required: ['street'],
        additionalProperties: false,
        'x-quillet': { order: ['city', 'street'] },
      }),
    )
    expect(field.kind).toBe('group')
    expect((field as { fields: FieldSpec[] }).fields.map((sub) => sub.name)).toEqual([
      'city',
      'street',
    ])
  })

  it('reads an embedded component with the target name and its own fields', () => {
    const fields = fieldsOf(root('cta', { $ref: 'cta' }), {
      cta: root('label', { type: 'string' }),
    })
    const field = fields[0] as ComponentSpec
    expect(field.kind).toBe('component')
    expect(field.component).toBe('cta')
    expect(field.fields.map((sub) => sub.name)).toEqual(['label'])
  })

  it('reads a block list with every allowed component', () => {
    const fields = fieldsOf(
      root('sections', {
        type: 'array',
        items: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }] },
        maxItems: 20,
      }),
      {
        hero: { ...root('headline', { type: 'string' }), title: 'Hero' },
        cta: { ...root('label', { type: 'string' }), title: 'CTA' },
      },
    )
    const field = fields[0] as BlocksSpec
    expect(field.kind).toBe('blocks')
    expect(field.maxItems).toBe(20)
    expect(field.blocks.map((block) => [block.component, block.label])).toEqual([
      ['hero', 'Hero'],
      ['cta', 'CTA'],
    ])
  })

  it('refuses an inline object inside a block list', () => {
    const analysis = analyseSchema(
      root('sections', {
        type: 'array',
        items: { oneOf: [{ $ref: 'hero' }, { type: 'object', properties: {} }] },
      }),
      { hero: root('headline', { type: 'string' }) },
    )
    expect(analysis).toEqual({ simple: false, reason: REASONS.blockListItems })
  })

  it('refuses components nested more than five levels deep', () => {
    const chain = (next: string) => root('down', { $ref: next })
    const refs = {
      a: chain('b'),
      b: chain('c'),
      c: chain('d'),
      d: chain('e'),
      e: chain('f'),
      f: root('leaf', { type: 'string' }),
    }
    expect(analyseSchema(root('down', { $ref: 'a' }), refs)).toEqual({
      simple: false,
      reason: REASONS.tooDeep,
    })
  })

  it('names the component that contains itself', () => {
    const analysis = analyseSchema(root('section', { $ref: 'page' }), {
      page: root('section', { $ref: 'page' }),
    })
    expect(analysis).toEqual({ simple: false, reason: REASONS.cycle('page') })
  })

  it('has no answer while a referenced component is still in flight', () => {
    expect(analyseSchema(root('cta', { $ref: 'cta' }), { cta: undefined })).toEqual({
      simple: null,
    })
  })

  it('accepts an annotation the builder does not write', () => {
    const [field] = fieldsOf(root('headline', { type: 'string', examples: ['Hi'] }))
    expect(field.kind).toBe('string')
  })

  it('refuses an x-quillet key the rule does not list', () => {
    expect(analyseSchema(root('headline', { type: 'string', 'x-quillet': { colour: 'red' } }))).toEqual({
      simple: false,
      reason: REASONS.extension('colour'),
    })
  })

  it('refuses _component as an author property', () => {
    expect(analyseSchema(root('_component', { type: 'string' }))).toEqual({
      simple: false,
      reason: REASONS.reservedComponent,
    })
  })
})
```

Run: `npm test -w apps/dashboard -- test/lib/simple-schema-v2.test.ts` — FAIL: `@/lib/schema-form/field-spec` does not exist and `REASONS` has none of the new keys.

- [ ] **Step 5: GREEN — the v2 field model**

Create `apps/dashboard/src/lib/schema-form/field-spec.ts`. The union, and the three readers the walk shares:

```ts
import { isObject } from '../json-schema-problems'

/** The four `format`s a control here can hold and put back exactly (§3.7). */
export type StringFormat = 'date' | 'date-time' | 'uri' | 'email'

/** The two widgets a plain string still carries; richtext and code are kinds. */
export type StringWidget = 'textarea' | 'markdown'

export type MediaWidget = 'image' | 'video' | 'file'

/** The fixed list of §3.5, in the order the Language select offers them. */
export const CODE_LANGUAGES = [
  'plain',
  'javascript',
  'typescript',
  'jsx',
  'tsx',
  'json',
  'html',
  'css',
  'markdown',
  'yaml',
  'python',
  'sql',
  'shell',
] as const
export type CodeLanguage = (typeof CODE_LANGUAGES)[number]

/** The three kinds that fit in one control — and so in one chip of a list. */
export type PrimitiveSpec =
  | {
      kind: 'string'
      enum?: string[]
      format?: StringFormat
      widget?: StringWidget
      minLength?: number
      maxLength?: number
      default?: string
    }
  | { kind: 'number'; integer: boolean; minimum?: number; maximum?: number; default?: number }
  | { kind: 'boolean'; default?: boolean }

/** What every field carries, whatever its kind. */
export interface Named {
  /** The property name, which is also how a value is read out of the body. */
  name: string
  /** `x-quillet.label`, then `title`, then the property name itself. */
  label: string
  /** `x-quillet.help`, then `description`. */
  help?: string
  required: boolean
  /**
   * Whether this field is translated per locale, or shared from the default
   * one (§5). `true` unless the schema wrote `x-quillet.translatable: false`,
   * because that is the keyword's own default and a field with no opinion is
   * a field that is translated.
   */
  translatable: boolean
}

/**
 * A field with no field inside it. What a group may be made of.
 *
 * `richtext` and `code` are kinds rather than widgets on `string`, which is
 * how §3.7 names them and the only shape that keeps impossible states out:
 * a code field carries a `language` and no `enum`, a rich text field carries
 * neither, and folding all three into one member would let a renderer read
 * `enum` off an HTML body. `textarea` and `markdown` stay widgets, because
 * they really are the same string in a different box.
 */
export type LeafSpec = Named &
  (
    | Extract<PrimitiveSpec, { kind: 'string' }>
    | Extract<PrimitiveSpec, { kind: 'number' }>
    | Extract<PrimitiveSpec, { kind: 'boolean' }>
    | { kind: 'richtext'; maxLength?: number }
    | { kind: 'code'; language: CodeLanguage; maxLength?: number }
    | {
        kind: 'array'
        items: PrimitiveSpec
        minItems?: number
        maxItems?: number
        uniqueItems?: boolean
        default?: unknown[]
      }
    /** A pointer at another instance: `x-quillet.ref`, `'*'` for any of them. */
    | { kind: 'ref'; target: string }
    /** An asset: `{ "$asset": id }` (file storage §8.2). */
    | { kind: 'asset'; media: MediaWidget; accept?: string[]; maxBytes?: number }
    /** `{ label?, href }` or `{ label?, ref }` — exactly one of the two. */
    | { kind: 'link' }
  )

/** One inline level and no more, which is a `<fieldset>` and its legend. */
export type GroupSpec = Named & { kind: 'group'; fields: LeafSpec[] }

/** Another component's structure, inline in this one's body (§4.1). */
export type ComponentSpec = Named & { kind: 'component'; component: string; fields: FieldSpec[] }

/** One kind a block may be, with the fields to draw once it is chosen. */
export interface BlockSpec {
  component: string
  /** The target's root `title`, or its name — what the Add block menu says. */
  label: string
  fields: FieldSpec[]
}

/** A list whose items are each one of several components (§4.2). */
export type BlocksSpec = Named & {
  kind: 'blocks'
  blocks: BlockSpec[]
  minItems?: number
  maxItems?: number
}

export type FieldSpec = LeafSpec | GroupSpec | ComponentSpec | BlocksSpec

/** `x-quillet`, where a schema carries one. */
export function extensionOf(schema: Record<string, unknown>): Record<string, unknown> {
  const x = schema['x-quillet']
  return isObject(x) ? x : {}
}

/**
 * What the field is called: the schema's own label, the title it would show in
 * any other tool, and failing both the property name — which is at least what
 * the JSON view calls it.
 */
export function labelOf(name: string, schema: Record<string, unknown>): string {
  const label = extensionOf(schema).label
  if (typeof label === 'string' && label !== '') return label
  return typeof schema.title === 'string' && schema.title !== '' ? schema.title : name
}

export function helpOf(schema: Record<string, unknown>): string | undefined {
  const help = extensionOf(schema).help
  if (typeof help === 'string' && help !== '') return help
  return typeof schema.description === 'string' && schema.description !== ''
    ? schema.description
    : undefined
}

/** A component's own name for a menu: its root `title`, else the name. */
export function titleOf(name: string, schema: unknown): string {
  if (!isObject(schema)) return name
  return typeof schema.title === 'string' && schema.title !== '' ? schema.title : name
}

/** Whether a field holds fields of its own, so a walk knows to go in. */
export function childrenOf(field: FieldSpec): FieldSpec[] {
  if (field.kind === 'group' || field.kind === 'component') return field.fields
  return []
}
```

Then rewrite `apps/dashboard/src/lib/schema-form/simple-schema.ts` against it. The reasons first — `REASONS` keeps every v1 sentence (they are the contract §3.7 says they are) and gains six:

```ts
export const REASONS = {
  root: "The schema's root is not an object with properties.",
  arrayOfObjects: 'Arrays of objects are not editable as a form yet.',
  deepObject: 'Nested objects deeper than one level are not editable as a form yet.',
  composition: 'Schemas using oneOf, anyOf or allOf are not editable as a form yet.',
  openProperties:
    'Schemas with pattern properties or open additional properties are not editable as a form yet.',
  conditional: 'Schemas using const or if/then are not editable as a form yet.',
  composed: 'Schemas that compose other schemas are not editable as a form yet.',
  /** §3.7's new sentences, each naming the shape rather than the keyword. */
  blockListItems:
    'Block lists may only list components; an inline object in `oneOf` is not editable as a form yet.',
  tooDeep: 'Components nested deeper than 5 levels are not editable as a form yet.',
  badFormat:
    'Only the date, date and time, URL and email formats are editable as a form yet.',
  codeNeedsLanguage: 'A code field needs a language.',
  reservedComponent: '`_component` is reserved for block lists and cannot be a field.',
  /** Everything with no sentence of its own: a type no control here can hold. */
  unsupported: 'This schema has a field the form cannot edit yet.',
  /** A component that contains itself, named by the schema that closes it. */
  cycle: (name: string) => `\`${name}\` contains itself, which is not editable as a form.`,
  /** An `x-quillet` key the rule does not list. */
  extension: (key: string) => `Schemas using x-quillet.${key} are not editable as a form yet.`,
} as const
```

The walk. `MAX_DEPTH = 5` counted along `$ref` edges; groups are inline and do not count; `path` is the chain of component names already entered, which is both the depth counter and the cycle check:

```ts
/** The deepest a component may be embedded, counted along `$ref` edges (§4.3). */
const MAX_DEPTH = 5

/** The `x-quillet` keys the rule knows, per position. */
const PROPERTY_EXTENSION = new Set([
  'label',
  'help',
  'translatable',
  'widget',
  'language',
  'ref',
  'accept',
  'maxBytes',
  'order',
])
const ROOT_EXTENSION = new Set([...PROPERTY_EXTENSION, 'preview', 'singleton'])

/** The reserved property no author may declare (§4.2). */
const RESERVED = '_component'

export function analyseSchema(schema: unknown, refs: Record<string, unknown> = {}): Analysis {
  try {
    return { simple: true, fields: readObject(schema, refs, [], true) }
  } catch (error) {
    if (error instanceof Pending) return { simple: null }
    if (error instanceof NotSimple) return { simple: false, reason: error.reason }
    throw error
  }
}

/**
 * The fields of an object schema, with `path` the components already entered.
 *
 * `path` is one value doing two jobs, because they are the same question asked
 * twice: its *length* is how many `$ref` edges have been crossed (§4.3's
 * depth), and its *membership* is whether this component is already on the way
 * down (§4.3's cycle). Two counters would be two places for a `page` inside a
 * `page` inside a `page` to be measured differently.
 */
function readObject(
  schema: unknown,
  refs: Record<string, unknown>,
  path: string[],
  isRoot: boolean,
): FieldSpec[] {
  if (!isObject(schema) || schema.type !== 'object' || !isObject(schema.properties)) {
    throw new NotSimple(isRoot && path.length === 0 ? REASONS.root : REASONS.unsupported)
  }
  refuseComposition(schema)
  refuseOpenProperties(schema)
  refuseUnknown(schema, 'object')
  refuseExtension(schema, isRoot ? ROOT_EXTENSION : PROPERTY_EXTENSION)
  const properties = schema.properties
  if (RESERVED in properties) throw new NotSimple(REASONS.reservedComponent)
  const required = new Set(Array.isArray(schema.required) ? schema.required.map(String) : [])

  return orderedNames(schema, properties).map((name) =>
    readField(name, properties[name], required.has(name), refs, path),
  )
}

/**
 * The property names in display order: `x-quillet.order` where it is written,
 * insertion order where it is not (§2.2).
 *
 * A partial or wrong `order` is not an error here. Meta-validation refuses one
 * (§8.1) and this is the reader: a schema saved before the keyword existed has
 * none, and one hand-edited to name eight of nine fields should still draw all
 * nine rather than lose one silently. So the listed names come first in the
 * order they are listed, and anything unlisted follows in key position.
 */
function orderedNames(
  schema: Record<string, unknown>,
  properties: Record<string, unknown>,
): string[] {
  const order = extensionOf(schema).order
  const keys = Object.keys(properties)
  if (!Array.isArray(order)) return keys
  const listed = order.filter(
    (name): name is string => typeof name === 'string' && name in properties,
  )
  const seen = new Set(listed)
  return [...listed, ...keys.filter((name) => !seen.has(name))]
}
```

`readField` dispatches on the same shapes §3.7 lists, in the order that makes each recognisable by one test:

```ts
function readField(
  name: string,
  property: unknown,
  required: boolean,
  refs: Record<string, unknown>,
  path: string[],
): FieldSpec {
  if (!isObject(property)) throw new NotSimple(REASONS.unsupported)
  if (name === RESERVED) throw new NotSimple(REASONS.reservedComponent)

  const named: Named = {
    name,
    label: labelOf(name, property),
    help: helpOf(property),
    required,
    translatable: extensionOf(property).translatable !== false,
  }

  // A bare `$ref` is an embedded component: the one reference that has to be
  // fetched, and the one edge the depth and cycle rules are counted along.
  if ('$ref' in property) {
    refuseUnknown(property, 'reference')
    const component = bareRefNames({ $ref: property.$ref })[0]
    if (component === undefined) throw new NotSimple(REASONS.composed)
    return { ...named, kind: 'component', component, fields: enter(component, refs, path) }
  }

  refuseComposition(property)

  if (property.type === 'array') return readArray(named, property, refs, path)
  if (property.type === 'object') return readObjectProperty(named, property, refs, path)

  const primitive = readPrimitive(property)
  return { ...named, ...primitive }
}

/** An array: a block list when its `items` is a `oneOf`, else a list. */
function readArray(
  named: Named,
  property: Record<string, unknown>,
  refs: Record<string, unknown>,
  path: string[],
): FieldSpec {
  refuseUnknown(property, 'array')
  refuseExtension(property, PROPERTY_EXTENSION)
  const items = property.items
  if (isObject(items) && 'oneOf' in items) {
    return {
      ...named,
      kind: 'blocks',
      blocks: readBlocks(items, refs, path),
      minItems: numberOr(property.minItems),
      maxItems: numberOr(property.maxItems),
    }
  }
  return {
    ...named,
    kind: 'array',
    items: readItems(items),
    minItems: numberOr(property.minItems),
    maxItems: numberOr(property.maxItems),
    uniqueItems: property.uniqueItems === true ? true : undefined,
    default: Array.isArray(property.default) ? property.default : undefined,
  }
}

/** The allowed components of a block list: bare `$ref`s and nothing else. */
function readBlocks(
  items: Record<string, unknown>,
  refs: Record<string, unknown>,
  path: string[],
): BlockSpec[] {
  // Exactly `{ oneOf: [...] }`: an `items` that also carries `type` or bounds
  // of its own is describing something this cannot draw.
  if (Object.keys(items).length !== 1 || !Array.isArray(items.oneOf)) {
    throw new NotSimple(REASONS.blockListItems)
  }
  if (items.oneOf.length === 0) throw new NotSimple(REASONS.blockListItems)
  return items.oneOf.map((entry) => {
    if (!isObject(entry) || Object.keys(entry).length !== 1 || !('$ref' in entry)) {
      throw new NotSimple(REASONS.blockListItems)
    }
    const component = bareRefNames({ $ref: entry.$ref })[0]
    if (component === undefined) throw new NotSimple(REASONS.blockListItems)
    return {
      component,
      label: titleOf(component, refs[component]),
      fields: enter(component, refs, path),
    }
  })
}

/** An object property: a reference, a media or link widget, or a group. */
function readObjectProperty(
  named: Named,
  property: Record<string, unknown>,
  refs: Record<string, unknown>,
  path: string[],
): FieldSpec {
  const extension = extensionOf(property)
  const ref = extension.ref
  if (typeof ref === 'string') {
    refuseUnknown(property, 'ref')
    refuseExtension(property, PROPERTY_EXTENSION)
    return { ...named, kind: 'ref', target: ref }
  }
  const widget = extension.widget
  if (widget === 'image' || widget === 'video' || widget === 'file') {
    refuseUnknown(property, 'ref')
    refuseExtension(property, PROPERTY_EXTENSION)
    return {
      ...named,
      kind: 'asset',
      media: widget,
      accept: stringList(extension.accept),
      maxBytes: numberOr(extension.maxBytes),
    }
  }
  if (widget === 'link') {
    refuseUnknown(property, 'ref')
    refuseExtension(property, PROPERTY_EXTENSION)
    return { ...named, kind: 'link' }
  }
  // A group. One inline level: its own properties must all be leaves, and a
  // group inside a group is what embedding exists for.
  return {
    ...named,
    kind: 'group',
    fields: leaves(readObject(property, refs, path, false)),
  }
}
```

`enter` is the one place a `$ref` edge is crossed, and therefore the one place both bounds are enforced:

```ts
/**
 * The fields of the component `name`, one `$ref` edge further down.
 *
 * Both of §4.3's bounds live here because both are properties of the edge
 * rather than of either end: the depth is how many edges have been crossed to
 * get here, and the cycle is whether this component is one of the ones crossed
 * to get here. A schema that trips either is refused with the sentence that
 * names it, and the cycle's names the component that closes the loop — which is
 * the one somebody has to change.
 */
function enter(name: string, refs: Record<string, unknown>, path: string[]): FieldSpec[] {
  if (path.includes(name)) throw new NotSimple(REASONS.cycle(name))
  if (path.length + 1 > MAX_DEPTH) throw new NotSimple(REASONS.tooDeep)
  // Not there at all, or there and still loading — the two shapes the closure
  // passes through on its way to being whole. Neither is a verdict.
  if (!(name in refs) || refs[name] === undefined) throw new Pending()
  const target = refs[name]
  if (!isObject(target)) throw new NotSimple(REASONS.composed)
  return readObject(target, refs, [...path, name], true)
}
```

And the three small refusals that changed: `readPrimitive` gains the richtext, code and format branches; `refuseExtension` is new.

```ts
/** A string, a number or a boolean — or the two string widgets that are kinds. */
function readPrimitive(schema: Record<string, unknown>): Omit<LeafSpec, keyof Named> {
  if ('enum' in schema && schema.type !== 'string') throw new NotSimple(REASONS.unsupported)
  if (schema.type === 'string') {
    refuseUnknown(schema, 'string')
    refuseExtension(schema, PROPERTY_EXTENSION)
    const widget = extensionOf(schema).widget
    if (widget === 'richtext') {
      return { kind: 'richtext', maxLength: numberOr(schema.maxLength) }
    }
    if (widget === 'code') {
      const language = extensionOf(schema).language
      if (!CODE_LANGUAGES.includes(language as CodeLanguage)) {
        throw new NotSimple(REASONS.codeNeedsLanguage)
      }
      return { kind: 'code', language: language as CodeLanguage, maxLength: numberOr(schema.maxLength) }
    }
    return {
      kind: 'string',
      enum: stringList(schema.enum),
      format: readFormat(schema.format),
      widget: widget === 'textarea' || widget === 'markdown' ? widget : undefined,
      minLength: numberOr(schema.minLength),
      maxLength: numberOr(schema.maxLength),
      default: typeof schema.default === 'string' ? schema.default : undefined,
    }
  }
  if (schema.type === 'number' || schema.type === 'integer') {
    refuseUnknown(schema, 'number')
    refuseExtension(schema, PROPERTY_EXTENSION)
    return {
      kind: 'number',
      integer: schema.type === 'integer',
      minimum: numberOr(schema.minimum),
      maximum: numberOr(schema.maximum),
      default: typeof schema.default === 'number' ? schema.default : undefined,
    }
  }
  if (schema.type === 'boolean') {
    refuseUnknown(schema, 'boolean')
    refuseExtension(schema, PROPERTY_EXTENSION)
    return { kind: 'boolean', default: typeof schema.default === 'boolean' ? schema.default : undefined }
  }
  throw new NotSimple(REASONS.unsupported)
}

/**
 * One of the four, or nothing at all — and never a fifth.
 *
 * The API's own allow-list is wider (`time`, `uuid`), and a `format` this has
 * no control for is a constraint a plain box would accept and the server would
 * refuse — the one failure mode the whole rule exists to prevent.
 */
function readFormat(value: unknown): StringFormat | undefined {
  if (value === undefined) return undefined
  if (value === 'date' || value === 'date-time' || value === 'uri' || value === 'email') {
    return value
  }
  throw new NotSimple(REASONS.badFormat)
}

/** Every `x-quillet` key on this node has to be one the rule reads. */
function refuseExtension(schema: Record<string, unknown>, allowed: ReadonlySet<string>): void {
  for (const key of Object.keys(extensionOf(schema))) {
    if (!allowed.has(key)) throw new NotSimple(REASONS.extension(key))
  }
}
```

`ALLOWED` gains `default` where it was missing and keeps `x-quillet`; `array` gains nothing (it already lists `items`, `minItems`, `maxItems`, `uniqueItems`); `reference` stays `[...ANNOTATIONS, '$ref']`.

Run: `npm test -w apps/dashboard -- test/lib/simple-schema-v2.test.ts` — PASS.

- [ ] **Step 6: Run the v1 rule's own suite and fix what the rename moved**

`field.kind === 'object'` is now `'group'`, and the v1 tests, `field-problems.ts` and `schema-form.tsx` say `'object'`. Rename at every call site (`rg "kind === 'object'" apps/dashboard/src apps/dashboard/test`), and in `field-problems.ts` replace the one-level `slotsOf` with a recursive walk, because a problem can now be about `sections.0.cta.link`:

```ts
/**
 * Every path a control on the form is responsible for, deepest first.
 *
 * Recursive now, and through the two kinds that hold fields — a group and an
 * embedded component — because a body is as deep as the components it is made
 * of. A block list contributes its own path and stops: which block sits at
 * index 2 is a fact about the body, not about the schema, so the list itself
 * is the deepest slot the schema can name and `BlockListField` re-places what
 * lands there against the block it actually holds.
 */
function slotsOf(fields: FieldSpec[], prefix = ''): string[] {
  const paths: string[] = []
  for (const field of fields) {
    const path = prefix === '' ? field.name : `${prefix}.${field.name}`
    paths.push(path)
    for (const sub of childrenOf(field)) paths.push(...slotsOf([sub], path))
  }
  return paths.sort((a, b) => b.length - a.length)
}
```

Run: `npm test -w apps/dashboard -- test/schema-form test/lib` — PASS.

- [ ] **Step 7: RED — the emitter writes exactly §3.5 and reads it back**

Create `apps/dashboard/test/lib/schema-builder.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { analyseSchema } from '@/lib/schema-form/simple-schema'
import {
  BUILDER_TYPES,
  emitSchema,
  nameProblem,
  newField,
  parseSchema,
  type BuilderComponent,
  type BuilderField,
  type BuilderType,
} from '@/lib/schema-builder'

/** A component with one field of the given type, everything else default. */
function oneField(type: BuilderType, over: Partial<BuilderField> = {}): BuilderComponent {
  return {
    title: 'Hero',
    description: '',
    preview: '',
    singleton: false,
    fields: [{ ...newField(), id: 'f1', name: 'headline', type, ...over }],
  }
}

describe('what the builder emits', () => {
  it('writes the root of §3.5 and nothing else', () => {
    expect(
      emitSchema({
        title: 'Hero',
        description: 'The block at the top of a landing page.',
        preview: 'headline',
        singleton: false,
        fields: [
          { ...newField(), id: 'f1', name: 'headline', type: 'text', required: true },
          { ...newField(), id: 'f2', name: 'blurb', type: 'longtext' },
        ],
      }),
    ).toEqual({
      type: 'object',
      title: 'Hero',
      description: 'The block at the top of a landing page.',
      properties: {
        headline: { type: 'string' },
        blurb: { type: 'string', 'x-quillet': { widget: 'textarea' } },
      },
      required: ['headline'],
      additionalProperties: false,
      'x-quillet': { preview: 'headline', order: ['headline', 'blurb'] },
    })
  })

  it('omits description, required, preview and singleton when empty, never order', () => {
    expect(emitSchema(oneField('text'))).toEqual({
      type: 'object',
      title: 'Hero',
      properties: { headline: { type: 'string' } },
      additionalProperties: false,
      'x-quillet': { order: ['headline'] },
    })
  })

  it.each([
    ['text', { type: 'string' }],
    ['longtext', { type: 'string', 'x-quillet': { widget: 'textarea' } }],
    ['markdown', { type: 'string', 'x-quillet': { widget: 'markdown' } }],
    ['richtext', { type: 'string', 'x-quillet': { widget: 'richtext' } }],
    ['boolean', { type: 'boolean' }],
    ['date', { type: 'string', format: 'date' }],
    ['datetime', { type: 'string', format: 'date-time' }],
    ['url', { type: 'string', format: 'uri' }],
    ['email', { type: 'string', format: 'email' }],
    ['link', { type: 'object', 'x-quillet': { widget: 'link' } }],
  ] as const)('emits %s as its one shape', (type, property) => {
    expect(emitSchema(oneField(type)).properties).toEqual({ headline: property })
  })

  it('emits code with its language', () => {
    expect(emitSchema(oneField('code', { language: 'sql' })).properties).toEqual({
      headline: { type: 'string', 'x-quillet': { widget: 'code', language: 'sql' } },
    })
  })

  it('emits a select as an enum', () => {
    expect(emitSchema(oneField('select', { options: ['s', 'm', 'l'] })).properties).toEqual({
      headline: { type: 'string', enum: ['s', 'm', 'l'] },
    })
  })

  it('emits the three media widgets with their bounds', () => {
    expect(
      emitSchema(oneField('image', { accept: ['image/*'], maxBytes: 10_485_760 })).properties,
    ).toEqual({
      headline: {
        type: 'object',
        'x-quillet': { widget: 'image', accept: ['image/*'], maxBytes: 10_485_760 },
      },
    })
  })

  it('emits a reference target, and the wildcard for any component', () => {
    expect(emitSchema(oneField('reference', { target: '*' })).properties).toEqual({
      headline: { type: 'object', 'x-quillet': { ref: '*' } },
    })
  })

  it('emits a list of one primitive kind with its bounds', () => {
    expect(
      emitSchema(oneField('list', { itemKind: 'number', minItems: 1, uniqueItems: true }))
        .properties,
    ).toEqual({
      headline: { type: 'array', items: { type: 'number' }, minItems: 1, uniqueItems: true },
    })
  })

  it('emits a group with its own order and required', () => {
    const group = oneField('group', {
      name: 'address',
      fields: [
        { ...newField(), id: 'g1', name: 'street', type: 'text', required: true },
        { ...newField(), id: 'g2', name: 'city', type: 'text' },
      ],
    })
    expect(emitSchema(group).properties).toEqual({
      address: {
        type: 'object',
        properties: { street: { type: 'string' }, city: { type: 'string' } },
        required: ['street'],
        additionalProperties: false,
        'x-quillet': { order: ['street', 'city'] },
      },
    })
  })

  it('emits an embedded component as a bare $ref', () => {
    expect(emitSchema(oneField('component', { name: 'cta', target: 'cta' })).properties).toEqual({
      cta: { $ref: 'cta' },
    })
  })

  it('emits a block list as a oneOf of bare $refs', () => {
    expect(
      emitSchema(oneField('blocks', { name: 'sections', blocks: ['hero', 'cta'], maxItems: 20 }))
        .properties,
    ).toEqual({
      sections: {
        type: 'array',
        items: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }] },
        maxItems: 20,
      },
    })
  })

  it('writes label, help and translatable into the one x-quillet object', () => {
    expect(
      emitSchema(
        oneField('code', {
          language: 'json',
          label: 'Config',
          help: 'One object.',
          translatable: false,
        }),
      ).properties,
    ).toEqual({
      headline: {
        type: 'string',
        'x-quillet': {
          label: 'Config',
          help: 'One object.',
          translatable: false,
          widget: 'code',
          language: 'json',
        },
      },
    })
  })

  it('emits a default the control typed', () => {
    expect(emitSchema(oneField('number', { default: 3 })).properties).toEqual({
      headline: { type: 'number', default: 3 },
    })
  })

  it('puts required names in field order, not in key order', () => {
    const schema = emitSchema({
      title: 'Hero',
      description: '',
      preview: '',
      singleton: false,
      fields: [
        { ...newField(), id: 'f1', name: 'zebra', type: 'text', required: true },
        { ...newField(), id: 'f2', name: 'apple', type: 'text', required: true },
      ],
    })
    expect(schema.required).toEqual(['zebra', 'apple'])
  })

  it('emits a singleton', () => {
    expect(emitSchema({ ...oneField('text'), singleton: true })['x-quillet']).toEqual({
      order: ['headline'],
      singleton: true,
    })
  })
})

describe('reading a schema back', () => {
  it('round-trips every type: emit → parse → emit is identity', () => {
    for (const { value } of BUILDER_TYPES) {
      const component = oneField(value, {
        name: value === 'component' || value === 'blocks' ? 'slot' : 'headline',
        target: 'cta',
        blocks: ['hero'],
        options: ['a'],
      })
      const once = emitSchema(component)
      const parsed = parseSchema(once)
      expect(parsed, value).toMatchObject({ buildable: true })
      if (parsed.buildable !== true) continue
      expect(emitSchema(parsed.component), value).toEqual(once)
    }
  })

  it('reads keys the builder does not write as its own defaults', () => {
    // No `additionalProperties`, no `order` — a hand-written schema inside the
    // grammar reopens with nothing lost and is written back the builder's way.
    const parsed = parseSchema({
      type: 'object',
      title: 'Hero',
      properties: { headline: { type: 'string' }, blurb: { type: 'string' } },
    })
    expect(parsed).toMatchObject({ buildable: true })
    if (parsed.buildable !== true) return
    expect(emitSchema(parsed.component)['x-quillet']).toEqual({ order: ['headline', 'blurb'] })
    expect(emitSchema(parsed.component).additionalProperties).toBe(false)
  })

  it('names the keyword and the field it has no control for', () => {
    expect(
      parseSchema({
        type: 'object',
        title: 'Hero',
        properties: { headline: { type: 'string', examples: ['Hi'] } },
      }),
    ).toEqual({
      buildable: false,
      reason:
        'This component uses `examples` on `headline`, which the builder has no control for. Edit it as JSON.',
    })
  })

  it('names a property title, which the builder writes as a label', () => {
    expect(
      parseSchema({
        type: 'object',
        properties: { headline: { type: 'string', title: 'Headline' } },
      }),
    ).toEqual({
      buildable: false,
      reason:
        'This component uses `title` on `headline`, which the builder has no control for. Edit it as JSON.',
    })
  })

  it('reports the keyword nearest the top when there are two', () => {
    const parsed = parseSchema({
      type: 'object',
      properties: {
        headline: { type: 'string', readOnly: true },
        blurb: { type: 'string', examples: ['x'] },
      },
    })
    expect(parsed).toMatchObject({ buildable: false })
    if (parsed.buildable !== false) return
    expect(parsed.reason).toContain('`readOnly` on `headline`')
  })

  it('gives a dotted path for a keyword inside a group', () => {
    const parsed = parseSchema({
      type: 'object',
      properties: {
        address: { type: 'object', properties: { city: { type: 'string', deprecated: true } } },
      },
    })
    expect(parsed).toMatchObject({ buildable: false })
    if (parsed.buildable !== false) return
    expect(parsed.reason).toContain('`deprecated` on `address.city`')
  })

  it('hands a form-uneditable schema the §3.7 sentence, because the shape is the reason', () => {
    expect(parseSchema({ type: 'object', properties: { a: { pattern: '^x' } } })).toMatchObject({
      buildable: false,
      reason: analyseSchema({ type: 'object', properties: { a: { pattern: '^x' } } }).simple === false
        ? (analyseSchema({ type: 'object', properties: { a: { pattern: '^x' } } }) as { reason: string }).reason
        : '',
    })
  })
})

describe('what a field may be called', () => {
  const siblings: BuilderField[] = [
    { ...newField(), id: 'f1', name: 'title', type: 'text' },
    { ...newField(), id: 'f2', name: 'blurb', type: 'text' },
  ]

  it.each([
    ['Headline', 'Use letters, numbers and underscores, starting with a letter.'],
    ['1st', 'Use letters, numbers and underscores, starting with a letter.'],
    ['$ref', 'Use letters, numbers and underscores, starting with a letter.'],
    ['a-b', 'Use letters, numbers and underscores, starting with a letter.'],
    ['', 'Use letters, numbers and underscores, starting with a letter.'],
    ['_component', '`_component` is reserved.'],
    ['title', 'Another field is already called `title`.'],
    ['a'.repeat(65), 'Use at most 64 characters.'],
  ])('refuses %s', (name, message) => {
    expect(nameProblem(name, siblings, 'f3')).toBe(message)
  })

  it('accepts a name, and a field keeping its own', () => {
    expect(nameProblem('headline_2', siblings, 'f3')).toBeNull()
    expect(nameProblem('title', siblings, 'f1')).toBeNull()
  })
})
```

Run: `npm test -w apps/dashboard -- test/lib/schema-builder.test.ts` — FAIL: `@/lib/schema-builder` does not exist.

- [ ] **Step 8: GREEN — the emitter and the parser**

Create `apps/dashboard/src/lib/schema-builder.ts`. The model, the type table, and the two directions:

```ts
import { isObject } from './json-schema-problems'
import { CODE_LANGUAGES, type CodeLanguage, type MediaWidget } from './schema-form/field-spec'
import { analyseSchema } from './schema-form/simple-schema'

/** The twenty-two types the builder offers, grouped as the select groups them. */
export type BuilderType =
  | 'text'
  | 'longtext'
  | 'markdown'
  | 'richtext'
  | 'code'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'select'
  | 'date'
  | 'datetime'
  | 'url'
  | 'email'
  | 'image'
  | 'video'
  | 'file'
  | 'link'
  | 'reference'
  | 'list'
  | 'group'
  | 'component'
  | 'blocks'

export type TypeGroup = 'Text' | 'Values' | 'Media' | 'Links' | 'Structure'

/** The select's own contents, in §3.4's order and with §3.4's labels. */
export const BUILDER_TYPES: readonly { value: BuilderType; label: string; group: TypeGroup }[] = [
  { value: 'text', label: 'Text', group: 'Text' },
  { value: 'longtext', label: 'Long text', group: 'Text' },
  { value: 'markdown', label: 'Markdown', group: 'Text' },
  { value: 'richtext', label: 'Rich text', group: 'Text' },
  { value: 'code', label: 'Code', group: 'Text' },
  { value: 'number', label: 'Number', group: 'Values' },
  { value: 'integer', label: 'Integer', group: 'Values' },
  { value: 'boolean', label: 'Boolean', group: 'Values' },
  { value: 'select', label: 'Select', group: 'Values' },
  { value: 'date', label: 'Date', group: 'Values' },
  { value: 'datetime', label: 'Date and time', group: 'Values' },
  { value: 'url', label: 'URL', group: 'Values' },
  { value: 'email', label: 'Email', group: 'Values' },
  { value: 'image', label: 'Image', group: 'Media' },
  { value: 'video', label: 'Video', group: 'Media' },
  { value: 'file', label: 'File', group: 'Media' },
  { value: 'link', label: 'Link', group: 'Links' },
  { value: 'reference', label: 'Reference', group: 'Links' },
  { value: 'list', label: 'List', group: 'Structure' },
  { value: 'group', label: 'Group', group: 'Structure' },
  { value: 'component', label: 'Component', group: 'Structure' },
  { value: 'blocks', label: 'Block list', group: 'Structure' },
]

/** The types §3.6 offers a default for, and no others. */
export const OFFERS_DEFAULT: ReadonlySet<BuilderType> = new Set<BuilderType>([
  'text',
  'longtext',
  'markdown',
  'code',
  'number',
  'integer',
  'boolean',
  'select',
  'date',
  'datetime',
  'url',
  'email',
  'list',
])

/** The types that may not be a group's sub-field (§3.5: one inline level). */
export const LEAF_ONLY: ReadonlySet<BuilderType> = new Set<BuilderType>([
  'group',
  'component',
  'blocks',
])

/** §3.3's and §3.5's bounds, stated so a control can say them rather than discover them. */
export const MAX_ROOT_FIELDS = 100
export const MAX_GROUP_FIELDS = 50
export const MAX_BLOCKS = 20
export const MAX_OPTIONS = 100
export const MAX_OPTION_LENGTH = 80
export const MAX_NAME_LENGTH = 64
export const MAX_LABEL_LENGTH = 80
export const MAX_HELP_LENGTH = 200
export const MAX_TITLE_LENGTH = 80
export const MAX_DESCRIPTION_LENGTH = 500

/** What a row of the builder's list holds. */
export interface BuilderField {
  /**
   * The row's identity while it is on screen, and never saved.
   *
   * A name is what a property is called and a person is in the middle of
   * typing it: keying the list by name would remount the row on every
   * keystroke and take the focus with it. So a row has an id of its own, made
   * when it is added and thrown away on save.
   */
  id: string
  name: string
  type: BuilderType
  label: string
  help: string
  required: boolean
  translatable: boolean
  /** Select: 1–100 options, each 1–80 characters, unique. */
  options: string[]
  /** Code: one of the thirteen. */
  language: CodeLanguage
  /** List: what the list holds. */
  itemKind: 'string' | 'number' | 'integer' | 'boolean'
  /** Component and Reference: the component's name, or `*` for any. */
  target: string
  /** Block list: 1–20 allowed components. */
  blocks: string[]
  /** Image, Video, File: the bounds of file storage §8.2. */
  accept: string[]
  maxBytes?: number
  minLength?: number
  maxLength?: number
  minimum?: number
  maximum?: number
  minItems?: number
  maxItems?: number
  uniqueItems: boolean
  /** The value the field starts with, as its own control typed it (§3.6). */
  default?: unknown
  /** A Group's own fields: 1–50, leaves only. */
  fields: BuilderField[]
}

export interface BuilderComponent {
  title: string
  description: string
  /** The name of a root string field, or `''` for None. */
  preview: string
  singleton: boolean
  fields: BuilderField[]
}

let sequence = 0

/** A new row: Text, translatable, nothing set. */
export function newField(): BuilderField {
  sequence += 1
  return {
    id: `field-${sequence}`,
    name: '',
    type: 'text',
    label: '',
    help: '',
    required: false,
    translatable: true,
    options: [],
    language: 'plain',
    itemKind: 'string',
    target: '',
    blocks: [],
    accept: [],
    uniqueItems: false,
    fields: [],
  }
}

/** An empty component, which is what New component opens on. */
export function newComponent(): BuilderComponent {
  return { title: '', description: '', preview: '', singleton: false, fields: [] }
}
```

The emitter. One function per direction, and `x-quillet` assembled once so label, help, translatable and the widget keys share the object §3.5 says they share:

```ts
/** A property's `x-quillet`, or nothing when it would be empty. */
function extensionFor(field: BuilderField): Record<string, unknown> | undefined {
  const x: Record<string, unknown> = {}
  if (field.label !== '') x.label = field.label
  if (field.help !== '') x.help = field.help
  // Written only when it is off: `true` is the keyword's default, and writing
  // it on every field would put a keyword in every property for no fact.
  if (!field.translatable) x.translatable = false
  switch (field.type) {
    case 'longtext':
      x.widget = 'textarea'
      break
    case 'markdown':
      x.widget = 'markdown'
      break
    case 'richtext':
      x.widget = 'richtext'
      break
    case 'code':
      x.widget = 'code'
      x.language = field.language
      break
    case 'image':
    case 'video':
    case 'file':
      x.widget = field.type
      if (field.accept.length > 0) x.accept = [...field.accept]
      if (field.maxBytes !== undefined) x.maxBytes = field.maxBytes
      break
    case 'link':
      x.widget = 'link'
      break
    case 'reference':
      x.ref = field.target
      break
    default:
      break
  }
  return Object.keys(x).length === 0 ? undefined : x
}

/** One field as its property schema (§3.5), and nothing else. */
export function emitField(field: BuilderField): Record<string, unknown> {
  // An embedded component is the one shape with no `x-quillet` at all: the
  // property *is* the reference, and a label on it would be a key §3.7 has no
  // room for on a bare `$ref`.
  if (field.type === 'component') return { $ref: field.target }

  const property: Record<string, unknown> = {}
  const x = extensionFor(field)

  switch (field.type) {
    case 'blocks':
      property.type = 'array'
      property.items = { oneOf: field.blocks.map((name) => ({ $ref: name })) }
      if (field.minItems !== undefined) property.minItems = field.minItems
      if (field.maxItems !== undefined) property.maxItems = field.maxItems
      return property
    case 'group': {
      property.type = 'object'
      property.properties = Object.fromEntries(
        field.fields.map((sub) => [sub.name, emitField(sub)]),
      )
      const required = field.fields.filter((sub) => sub.required).map((sub) => sub.name)
      if (required.length > 0) property.required = required
      property.additionalProperties = false
      property['x-quillet'] = { ...x, order: field.fields.map((sub) => sub.name) }
      return property
    }
    case 'list':
      property.type = 'array'
      property.items = { type: field.itemKind }
      if (field.minItems !== undefined) property.minItems = field.minItems
      if (field.maxItems !== undefined) property.maxItems = field.maxItems
      if (field.uniqueItems) property.uniqueItems = true
      break
    case 'image':
    case 'video':
    case 'file':
    case 'link':
    case 'reference':
      property.type = 'object'
      break
    case 'number':
    case 'integer':
      property.type = field.type === 'integer' ? 'integer' : 'number'
      if (field.minimum !== undefined) property.minimum = field.minimum
      if (field.maximum !== undefined) property.maximum = field.maximum
      break
    case 'boolean':
      property.type = 'boolean'
      break
    case 'select':
      property.type = 'string'
      property.enum = [...field.options]
      break
    case 'date':
      property.type = 'string'
      property.format = 'date'
      break
    case 'datetime':
      property.type = 'string'
      property.format = 'date-time'
      break
    case 'url':
      property.type = 'string'
      property.format = 'uri'
      break
    case 'email':
      property.type = 'string'
      property.format = 'email'
      break
    default:
      property.type = 'string'
      if (field.minLength !== undefined) property.minLength = field.minLength
      if (field.maxLength !== undefined) property.maxLength = field.maxLength
      break
  }
  // Rich text and code take a `maxLength` and nothing else from the string bounds.
  if ((field.type === 'richtext' || field.type === 'code') && field.maxLength !== undefined) {
    property.maxLength = field.maxLength
  }
  if (OFFERS_DEFAULT.has(field.type) && field.default !== undefined) {
    property.default = field.default
  }
  if (x !== undefined) property['x-quillet'] = x
  return property
}

/** The component as the document body the API stores (§3.5's root). */
export function emitSchema(component: BuilderComponent): Record<string, unknown> {
  const x: Record<string, unknown> = {}
  if (component.preview !== '') x.preview = component.preview
  if (component.singleton) x.singleton = true
  // Never omitted, whatever else is: the order *is* content (§2.2), and a
  // save that left it out would be a reorder the content hash cannot see.
  x.order = component.fields.map((field) => field.name)

  const schema: Record<string, unknown> = { type: 'object' }
  if (component.title !== '') schema.title = component.title
  if (component.description !== '') schema.description = component.description
  schema.properties = Object.fromEntries(
    component.fields.map((field) => [field.name, emitField(field)]),
  )
  const required = component.fields.filter((field) => field.required).map((field) => field.name)
  if (required.length > 0) schema.required = required
  schema.additionalProperties = false
  schema['x-quillet'] = x
  return schema
}
```

The parser. §3.8's rule exactly: form-editable first (the sentence about the shape is the better one), then buildable — every node carrying only keywords the builder writes.

```ts
export type ParseResult =
  | { buildable: true; component: BuilderComponent }
  | { buildable: false; reason: string }

/** The keywords the builder writes at the root, and nothing else. */
const ROOT_KEYWORDS = new Set([
  'type',
  'title',
  'description',
  'properties',
  'required',
  'additionalProperties',
  'x-quillet',
  '$schema',
])

/** The keywords the builder writes on a property, by what it writes them for. */
const PROPERTY_KEYWORDS = new Set([
  'type',
  'format',
  'enum',
  'items',
  'properties',
  'required',
  'additionalProperties',
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'minItems',
  'maxItems',
  'uniqueItems',
  'default',
  'x-quillet',
  '$ref',
])

/** What to say about a keyword the builder has no control for (§3.8). */
function noControl(keyword: string, path: string): string {
  return `This component uses \`${keyword}\` on \`${path}\`, which the builder has no control for. Edit it as JSON.`
}

function noRootControl(keyword: string): string {
  return `This component uses \`${keyword}\` at its root, which the builder has no control for. Edit it as JSON.`
}

/**
 * The first keyword in schema order that the builder cannot write, or `null`.
 *
 * Schema order rather than field order, because the person is about to read
 * the sentence and then look at the JSON: the line nearest the top is the one
 * they will find first, and the one they can act on before the others exist.
 */
function unwritable(schema: Record<string, unknown>, path: string): string | null {
  for (const keyword of Object.keys(schema)) {
    if (!PROPERTY_KEYWORDS.has(keyword)) return noControl(keyword, path)
  }
  const properties = schema.properties
  if (isObject(properties)) {
    for (const [name, sub] of Object.entries(properties)) {
      if (!isObject(sub)) continue
      const found = unwritable(sub, path === '' ? name : `${path}.${name}`)
      if (found !== null) return found
    }
  }
  const items = schema.items
  if (isObject(items) && !('oneOf' in items)) {
    const found = unwritable(items, `${path}.items`)
    if (found !== null) return found
  }
  return null
}

export function parseSchema(schema: unknown): ParseResult {
  // Form-editable first. A schema outside §3.7 gets §3.7's sentence, because
  // the sentence names the shape and the shape is the reason (§3.8).
  const analysis = analyseSchema(schema, closureOf(schema))
  if (analysis.simple === false) return { buildable: false, reason: analysis.reason }
  if (!isObject(schema)) return { buildable: false, reason: REASONS_ROOT }

  for (const keyword of Object.keys(schema)) {
    if (!ROOT_KEYWORDS.has(keyword)) return { buildable: false, reason: noRootControl(keyword) }
  }
  const properties = isObject(schema.properties) ? schema.properties : {}
  for (const [name, property] of Object.entries(properties)) {
    if (!isObject(property)) continue
    const found = unwritable(property, name)
    if (found !== null) return { buildable: false, reason: found }
  }
  return { buildable: true, component: readComponent(schema, properties) }
}
```

`parseSchema` reads the whole component without a closure — a `$ref` is a target name, not a body — so `closureOf` is the identity on the schema's own bare refs: every referenced name maps to a placeholder root, which is enough for `analyseSchema` to answer about *this* schema's shape and is why the builder never blames a round trip. `readComponent` is the mirror of `emitSchema`, reading each property back into a `BuilderField` by the same recognisers, and `nameProblem` is §3.4's four sentences:

```ts
const NAME = /^[a-zA-Z][a-zA-Z0-9_]*$/

/** What to say under a field's Name box, or `null` while it is acceptable. */
export function nameProblem(
  name: string,
  siblings: readonly BuilderField[],
  selfId: string,
): string | null {
  if (name === '_component') return '`_component` is reserved.'
  if (name.length > MAX_NAME_LENGTH) return 'Use at most 64 characters.'
  if (!NAME.test(name)) return 'Use letters, numbers and underscores, starting with a letter.'
  const taken = siblings.some((field) => field.id !== selfId && field.name === name)
  return taken ? `Another field is already called \`${name}\`.` : null
}
```

Run: `npm test -w apps/dashboard -- test/lib/schema-builder.test.ts` — PASS.

- [ ] **Step 9: RED — shared paths, `_component` on compile, the seed and the singleton key**

Create `apps/dashboard/test/lib/shared-paths.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { sharedPathsOf } from '@/lib/shared-paths'

describe('the paths a component shares across locales', () => {
  it('collects a root field marked not translatable', () => {
    expect(
      sharedPathsOf({
        type: 'object',
        properties: {
          headline: { type: 'string' },
          sku: { type: 'string', 'x-quillet': { translatable: false } },
        },
      }),
    ).toEqual(new Set(['sku']))
  })

  it('goes into a group and an embedded component', () => {
    expect(
      sharedPathsOf(
        {
          type: 'object',
          properties: {
            meta: {
              type: 'object',
              properties: { sku: { type: 'string', 'x-quillet': { translatable: false } } },
            },
            cta: { $ref: 'cta' },
          },
        },
        {
          cta: {
            type: 'object',
            properties: { href: { type: 'string', 'x-quillet': { translatable: false } } },
          },
        },
      ),
    ).toEqual(new Set(['meta.sku', 'cta.href']))
  })

  it('is inert inside an array: a translated list is the translation’s whole list', () => {
    expect(
      sharedPathsOf({
        type: 'object',
        properties: {
          sections: { type: 'array', items: { oneOf: [{ $ref: 'hero' }] } },
        },
      }, {
        hero: {
          type: 'object',
          properties: { sku: { type: 'string', 'x-quillet': { translatable: false } } },
        },
      }),
    ).toEqual(new Set())
  })

  it('settles on a component that references itself rather than recursing for ever', () => {
    expect(
      sharedPathsOf({ type: 'object', properties: { self: { $ref: 'page' } } }, {
        page: { type: 'object', properties: { self: { $ref: 'page' } } },
      }),
    ).toEqual(new Set())
  })
})
```

Add to `apps/dashboard/test/lib/schema-validate.test.ts`:

```ts
it('accepts _component on an embedded block, and refuses the wrong name', () => {
  const hero = {
    type: 'object',
    properties: { headline: { type: 'string' } },
    additionalProperties: false,
  }
  const page = {
    type: 'object',
    properties: { sections: { type: 'array', items: { oneOf: [{ $ref: 'hero' }] } } },
    additionalProperties: false,
  }
  const compiled = compileSchema(page, { hero, page })
  expect(validate(compiled, { sections: [{ _component: 'hero', headline: 'Hi' }] })).toEqual([])
  expect(validate(compiled, { sections: [{ _component: 'cta', headline: 'Hi' }] })).not.toEqual([])
})
```

Add to `apps/dashboard/test/lib/schema-seed.test.ts`:

```ts
it('takes a default before the emptiest value, and seeds an optional field that has one', () => {
  expect(
    seedFor({
      type: 'object',
      properties: {
        size: { type: 'string', enum: ['s', 'm'], default: 'm' },
        count: { type: 'integer', default: 3 },
        tone: { type: 'string' },
      },
      required: ['size', 'tone'],
    }),
  ).toEqual({ size: 'm', tone: '', count: 3 })
})

it('seeds a required embedded component from the component it names', () => {
  expect(
    seedFor(
      { type: 'object', properties: { cta: { $ref: 'cta' } }, required: ['cta'] },
      { cta: { type: 'object', properties: { label: { type: 'string' } }, required: ['label'] } },
    ),
  ).toEqual({ cta: { label: '' } })
})

it('seeds a required block list as an empty array', () => {
  expect(
    seedFor({
      type: 'object',
      properties: { sections: { type: 'array', items: { oneOf: [{ $ref: 'hero' }] } } },
      required: ['sections'],
    }),
  ).toEqual({ sections: [] })
})
```

Add to `apps/dashboard/test/lib/key.test.ts`:

```ts
it('accepts a singleton key one segment deep and nothing deeper', () => {
  expect(isValidKey('_singletons/settings')).toBe(true)
  expect(isSingletonKey('_singletons/settings')).toBe(true)
  expect(isValidKey('_singletons')).toBe(false)
  expect(isValidKey('_singletons/site/settings')).toBe(false)
  expect(isSingletonKey('landing/hero')).toBe(false)
  expect(singletonKeyOf('settings')).toBe('_singletons/settings')
})
```

Run: `npm test -w apps/dashboard -- test/lib` — FAIL on all four.

- [ ] **Step 10: GREEN — the four small modules**

`apps/dashboard/src/lib/shared-paths.ts`:

```ts
import { isObject } from './json-schema-problems'
import { extensionOf } from './schema-form/field-spec'
import { bareRefNames } from './schema-refs'

/**
 * The dotted paths a component declares shared rather than translated (§5).
 *
 * Used by the editor to draw nothing at a shared path on a non-default locale,
 * and by the client-side validation to merge as the API merges — at a shared
 * path the default locale's value is the result whatever the translation holds.
 *
 * Arrays stop the walk, which is the design's own rule rather than an
 * omission: v1 merges an array as a whole, so a flag inside a List or a Block
 * list has nothing to act on, and collecting a path under one would hide a
 * field the form must still draw.
 */
export function sharedPathsOf(
  schema: unknown,
  refs: Record<string, unknown> = {},
): Set<string> {
  const shared = new Set<string>()
  walk(schema, refs, '', new Set(), shared)
  return shared
}

function walk(
  schema: unknown,
  refs: Record<string, unknown>,
  prefix: string,
  entered: Set<string>,
  shared: Set<string>,
): void {
  if (!isObject(schema)) return
  const properties = isObject(schema.properties) ? schema.properties : {}
  for (const [name, property] of Object.entries(properties)) {
    if (!isObject(property)) continue
    const path = prefix === '' ? name : `${prefix}.${name}`
    if (extensionOf(property).translatable === false) {
      shared.add(path)
      // No deeper: the whole subtree comes from the default locale, and a
      // path under a shared path is the same fact said twice.
      continue
    }
    const ref = bareRefNames({ $ref: property.$ref })[0]
    if (ref !== undefined) {
      // A component that embeds itself is refused at save (§4.3); here it is
      // simply not followed twice, so a stale body cannot hang the walk.
      if (entered.has(ref)) continue
      walk(refs[ref], refs, path, new Set([...entered, ref]), shared)
      continue
    }
    if (property.type === 'object' && isObject(property.properties)) {
      walk(property, refs, path, entered, shared)
    }
  }
}
```

`src/lib/schema-validate.ts` — one addition inside `compileSchema`, where each named schema is cloned and stripped of `$id` before registration:

```ts
/**
 * `_component`, added to the compiled copy exactly as the API adds it (§4.2).
 *
 * The API injects `properties._component: { const: '<own name>' }` when it
 * compiles, so a stored block body carrying the name validates and `oneOf`
 * becomes decidable. The stored schema does not have the property, so a
 * browser compiling the raw body would refuse every block the form writes —
 * two verdicts about one document, and the wrong one arriving first.
 *
 * Optional, and `const` rather than `enum`: an item that says `hero` matches
 * `hero` and nothing else, which is what tells a `cta` and a `button` of the
 * same shape apart.
 */
function withComponentConst(schema: Record<string, unknown>, name: string): Record<string, unknown> {
  if (schema.type !== 'object' || !isObject(schema.properties)) return schema
  return {
    ...schema,
    properties: { ...schema.properties, _component: { const: name } },
  }
}
```

`src/lib/schema-seed.ts` — `seed` consults `default` first, and the object branch seeds optional properties that have one:

```ts
  // The field's own default before the emptiest value of its type (§3.6): a
  // component that says what a field starts with is a component whose new
  // instances should start there.
  if ('default' in schema) return structuredClone(schema.default)
  if ('const' in schema) return schema.const
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0]
```

and, in the `'object'` case, after the required loop:

```ts
        // Every optional property that declares a default, too (§3.6). A
        // default is what the component says the field starts with, and a
        // seed that only honoured it for required fields would leave a new
        // instance half-defaulted.
        for (const [name, property] of Object.entries(properties)) {
          if (name in body || !isObject(property) || !('default' in property)) continue
          body[name] = structuredClone(property.default)
        }
```

`src/lib/key.ts` — the third reserved segment, beside `_index` and `_schemas`:

```ts
/**
 * The reserved top-level folder that holds each singleton component's one
 * instance (§6.6).
 *
 * Unlike `_schemas`, it is *content*: delivery serves `_singletons/settings`
 * and lists the folder like any other, which is how a site reads its settings.
 * What it shares with `_schemas` is the grammar hole — a segment may not start
 * with an underscore, so both have to be named — and, unlike `_schemas`, a key
 * under it is exactly one segment deep, because a singleton is one document.
 */
export const SINGLETONS_SEGMENT = '_singletons'

export function isSingletonKey(key: string): boolean {
  const segments = key.split('/')
  return segments[0] === SINGLETONS_SEGMENT && segments.length === 2 && isValidKey(key)
}

/** Where the one instance of the singleton component `name` lives. */
export function singletonKeyOf(name: string): string {
  return `${SINGLETONS_SEGMENT}/${name}`
}
```

and in `isValidSegment`:

```ts
  if (segment === SINGLETONS_SEGMENT) return index === 0 && !last
```

with `isValidKey` growing one line so `_singletons/a/b` is refused rather than accepted as a nested key:

```ts
  if (segments[0] === SINGLETONS_SEGMENT && segments.length !== 2) return false
```

Run: `npm test -w apps/dashboard -- test/lib` — PASS.

- [ ] **Step 11: RED — the double answers every new contract point**

Add to `apps/dashboard/test/api/handlers.test.ts`:

```ts
describe('the component contract', () => {
  it('reports a schema summary with its title, field count, embeds and singleton', async () => {
    const response = await fetch(`/api/v1/projects/${fx.project.slug}/envs/main/schemas`)
    const view = (await response.json()) as SchemasView
    expect(view.items.find((item) => item.name === 'page')).toEqual({
      name: 'page',
      title: 'Page',
      fields: 2,
      embeds: ['cta', 'hero'],
      singleton: false,
      version: 1,
      publishedVersion: null,
      documents: 1,
    })
  })

  it('carries a document’s preview from its component’s preview field', async () => {
    const doc = await getDocument('landing/spring', 'en-US')
    expect(doc.preview).toBe('Spring sale')
  })

  it('validates a block body carrying _component and refuses the wrong name', async () => {
    await expect(put('landing/spring', { content: pageBody('hero') })).resolves.toMatchObject({
      status: 200,
    })
    const refused = await put('landing/spring', { content: pageBody('nope') })
    expect(refused.status).toBe(422)
    expect((await refused.json()).fields['content.sections.0']).toBe(
      'Must be one of: hero, cta — say which with `_component`.',
    )
  })

  it('sanitises rich text on save and echoes what it stored', async () => {
    const response = await put('landing/spring', {
      content: { ...spring, body: '<p onclick="x()">Hi<script>evil()</script></p>' },
    })
    expect((await response.json()).content.body).toBe('<p>Hi</p>')
  })

  it('refuses a shared field in a non-default locale', async () => {
    const response = await put('landing/spring', { locale: 'de-DE', content: { sku: 'A1' } })
    expect(response.status).toBe(422)
    expect((await response.json()).fields['content.sku']).toBe(
      'This field is shared across locales; edit it in `en-US`.',
    )
  })

  it('refuses a second instance of a singleton component', async () => {
    const response = await put('site/settings', { schema: 'settings' })
    expect(response.status).toBe(422)
    expect((await response.json()).fields.schema).toBe(
      '`settings` is a singleton; its one instance is `_singletons/settings`.',
    )
  })

  it('refuses to delete a component while something is bound to it', async () => {
    const response = await del('_schemas/hero')
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({
      error: 'in_use',
      message: 'This component is in use.',
      usedBy: [{ key: 'landing/spring', locale: 'en-US' }],
    })
  })

  it('refuses to delete a component another component embeds', async () => {
    const response = await del('_schemas/cta')
    expect(response.status).toBe(409)
    expect((await response.json()).usedBy).toEqual([{ key: '_schemas/hero', locale: 'en-US' }])
  })

  it('refuses a link with neither href nor ref', async () => {
    const response = await put('landing/spring', { content: { ...spring, link: { label: 'x' } } })
    expect((await response.json()).fields['content.link']).toBe(
      'A link needs either `href` or `ref`.',
    )
  })
})
```

Run: `npm test -w apps/dashboard -- test/api/handlers.test.ts` — FAIL.

- [ ] **Step 12: GREEN — extend the double**

`test/msw/fixtures.ts` gains the three §4.4 bodies and the singleton, all in `en-US`:

```ts
/** The three components of §4.4, which is the shape every screen is tested on. */
export const ctaSchema = {
  type: 'object',
  title: 'CTA',
  properties: {
    label: { type: 'string' },
    link: { type: 'object', 'x-quillet': { widget: 'link' } },
  },
  required: ['label', 'link'],
  additionalProperties: false,
  'x-quillet': { preview: 'label', order: ['label', 'link'] },
}

export const heroSchema = {
  type: 'object',
  title: 'Hero',
  properties: {
    headline: { type: 'string' },
    image: { type: 'object', 'x-quillet': { widget: 'image', accept: ['image/*'] } },
    cta: { $ref: 'cta' },
    sku: { type: 'string', 'x-quillet': { translatable: false } },
  },
  required: ['headline'],
  additionalProperties: false,
  'x-quillet': { preview: 'headline', order: ['headline', 'image', 'cta', 'sku'] },
}

export const pageSchema = {
  type: 'object',
  title: 'Page',
  properties: {
    title: { type: 'string' },
    sections: { type: 'array', items: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }] }, maxItems: 20 },
  },
  required: ['title'],
  additionalProperties: false,
  'x-quillet': { preview: 'title', order: ['title', 'sections'] },
}

export const settingsSchema = {
  type: 'object',
  title: 'Settings',
  properties: { siteName: { type: 'string' } },
  required: ['siteName'],
  additionalProperties: false,
  'x-quillet': { preview: 'siteName', order: ['siteName'], singleton: true },
}
```

`test/msw/handlers.ts` gains, in the order the tests above assert them:

1. `schemaSummaryOf(name)` — `title` from the draft body's root `title` then the document `title` then `null`; `fields` the root `properties` count; `embeds` `bareRefNames(body)` sorted; `singleton` the root flag.
2. `previewOf(document)` — the effective schema's `x-quillet.preview` property in the current body, cut to 120, `null` otherwise; set on every `DocumentView` the double builds and on every listing item and `ValidateResult`.
3. `checkAgainst` gains the block-list branch: for an `array` whose `items` is a `oneOf` of `$ref`s, each item is matched by its `_component` against the allowed names, and an item naming none of them gets `` `Must be one of: hero, cta — say which with \`_component\`.` `` at `content.<path>.<index>`; an item with no `_component` is accepted when exactly one allowed schema takes it. Embedded `$ref` properties are checked against the referenced body with the path prefixed.
4. `sanitiseRichtext(schema, content)` — the allow-list of §8.2 applied at every `widget: richtext` path before hashing, so the `PUT` echo is what a real save would echo. Implemented as one regex-free walk over the string: tags outside `p br strong em u s a h1…h6 ul ol li blockquote pre code hr` are dropped with their attributes, `a` keeps only `href` (schemes `http https mailto tel`) and `title`, and everything else becomes text. Idempotent by construction — the test asserts `f(f(x)) === f(x)`.
5. The shared-field refusal: on a `PUT` in a non-default locale, any path in `sharedPathsOf(effectiveSchema)` present in the body answers 422 `content.<path>` with ``This field is shared across locales; edit it in `en-US`.``
6. The singleton rules: a json `PUT` whose effective schema has `singleton: true` at any key but `_singletons/<name>` answers 422 `schema` (or `content` for a folder-inherited binding) with ``` `settings` is a singleton; its one instance is `_singletons/settings`. ```; a `schema` on a `_singletons/` key answers 422 `schema`: `A singleton is bound to its component.`; a key under `_singletons/` naming no singleton component answers 422 `key`. `schemaBindingOf` answers `{ effectiveSchema: name, schemaSource: 'singleton' }` for a `_singletons/<name>` key.
7. `componentReferrersOf(name)` — the 409's `usedBy`: every live json document whose `effectiveSchema` is `name`, plus every other schema document whose body names it by bare `$ref` or `x-quillet.ref`, sorted by key then locale, first 50. The `DELETE` handler answers `{ error: 'in_use', message: 'This component is in use.', usedBy }` for a `_schemas/<name>` key with any referrer, and keeps today's document-level `in_use` message for every other key.
8. The link check: a `widget: link` value with neither `href` nor `ref`, or both, answers 422 `content.<path>`: `A link needs either \`href\` or \`ref\`.`; an `href` outside `http https mailto tel` answers `Use an http, https, mailto or tel address.`
9. `_component` injected into the compiled copy the double checks against, and **not** into what it stores — the test asserts the stored body by reading the document back.

The header comment block listing the double's gaps is updated: depth and cycle checks, `default` meta-validation and `order` completeness are **not** mirrored (the builder refuses them client-side and the API is the authority), and that is stated so a screen test never mistakes silence here for a rule the API lacks.

`test/msw/state.ts`'s seed writes `_schemas/{cta,hero,page,settings}`, `landing/_index` with `defaultSchema: 'page'`, `landing/spring` in `en-US` and `de-DE` with the §4.4 body, and no `_singletons/settings` — so "Singleton · not created yet" is a state the tests can reach. Every locale in the file becomes `en-US` / `de-DE`.

Run: `npm test -w apps/dashboard -- test/api` — PASS. Then the whole suite: `npm test -w apps/dashboard`. Some form-view and editor tests will fail on the `'object'` → `'group'` rename and the new fixtures; fix them in place (they are assertions about field kinds and locale strings, not about behaviour).

- [ ] **Step 13: GREEN — the hooks and the one new error sentence**

`src/api/hooks/schemas.ts` needs no change in shape — `SchemasView` is regenerated — but gains one derived helper the library page and the builder both read:

```ts
/** One component's summary out of the environment's list, or `undefined`. */
export function useComponent(slug: string, env: string, name: string) {
  const schemas = useSchemas(slug, env)
  return {
    ...schemas,
    summary: schemas.data?.items.find((item) => item.name === name),
  }
}
```

`src/api/errors.ts`:

```ts
/**
 * Why a component cannot be deleted, with the things using it named.
 *
 * The API's own sentence first — `This component is in use.` — because that is
 * the rule; then the referrers, because "in use" with nothing named is a
 * refusal somebody cannot act on. Five, then a count: the dialog is a
 * paragraph, and a list of fifty keys in one is a list nobody reads.
 */
export function componentInUseMessage(error: unknown): string {
  if (!isApiError(error)) return 'Could not delete this component.'
  const named = error.usedBy.slice(0, 5).map(({ key, locale }) => `${key} (${locale})`)
  const more = error.usedBy.length - named.length
  if (named.length === 0) return error.message
  const rest = more > 0 ? `, and ${more} more` : ''
  return `${error.message} ${named.join(', ')}${rest}.`
}
```

`src/api/keys.ts` gains `instances: (slug: string, env: string, name: string) => ['instances', slug, env, name] as const`.

Run: `npm test -w apps/dashboard` and `npm run lint` — PASS.

- [ ] **Step 14: Commit**

```bash
git add apps/dashboard/src apps/dashboard/test
git commit -m "feat(dashboard): the v2 field model and the schema emitter

The v1 simple-schema rule could draw six kinds of property; a component is
made of twenty, embeds other components and holds block lists, so the rule is
widened to §3.7 and the field model gains the kinds to carry it. The emitter is
its inverse and is tested as one: emit → parse → emit is identity for every
type, which is what makes the builder and the JSON tab two views of one draft
rather than two formats. The double now answers _component, preview, the
singleton refusals, the bound-component 409 and the sanitised richtext echo, so
every screen below is tested against the API's own sentences."
```

---

### Task 2: The Components library

**Files:**
- Create: `src/routes/_app/p.$project/components.tsx`, `src/routes/_app/p.$project/components/index.tsx`
- Create: `src/components/components/{components-table,new-component-dialog,new-instance-dialog,duplicate-dialog,delete-component,instances-sheet,download-types-button}.tsx`
- Modify: `src/routes/_app/p.$project/schemas.tsx` (redirect), `src/components/shell/project-nav.tsx`, `src/lib/schema-refs.ts`
- Delete: `src/components/schemas/{schemas-table,download-types-button,validate-results}.tsx` (`new-schema-dialog.tsx` is moved in Task 3)
- Test: `test/components/{library,new-component,new-instance,duplicate,delete,instances-sheet}.test.tsx`, `test/routes/schemas-redirect.test.tsx`

**Interfaces:**
- Consumes: `useSchemas`/`useComponent` and `componentInUseMessage` (Task 1); `emitSchema`, `newComponent` (Task 1) for New component's body; `seedFor` (Task 1) for New instance; `singletonKeyOf`, `SINGLETONS_SEGMENT` (Task 1).
- Produces: the routes `/p/$project/components` (layout) and `/p/$project/components/` (the library). `/p/$project/schemas` redirects to `/p/$project/components` keeping `?env=`.
- Produces: `ComponentsTable({ project, env, urlEnv, items, onOpenInstances })` — the `<table>` captioned `Components`, one row per summary.
- Produces: `componentLabel(item: SchemaSummary): string` — `item.title ?? item.name`, the one place the library, the pickers and the dialogs agree on a component's name on screen.
- Produces: `instanceLabel(row: { preview: string | null; title: string | null; key: string }): string` — `preview ?? title ?? key` (§8.3), read by the Instances sheet and the Link field's picker.
- Produces: `NewComponentDialog({ project, env, urlEnv, names })`; `NewInstanceDialog({ project, env, urlEnv, item, open, onOpenChange })`; `DuplicateDialog({ project, env, urlEnv, item, names, open, onOpenChange })`; `DeleteComponent({ slug, env, item, items, bodies })`; `InstancesSheet({ slug, env, urlEnv, name, label, open, onOpenChange })`.
- Produces: `deletionBlockedBy(item, items, bodies): string | null`; `slugify(title): string`.
- Produces: `src/lib/schema-refs.ts` — `refTargetsIn(schema: unknown): string[]`, every component this one points at by `x-quillet.ref`.
- Produces: `DownloadTypesButton` relabelled: the menu gains a `DropdownMenuLabel` reading `Saved as quillet/types.d.ts in your repository.`

- [ ] **Step 1: RED — the library's four states and every column**

Create `apps/dashboard/test/components/library.test.tsx`:

```tsx
import { screen, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import { renderRoute } from '../render'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { state } from '../msw/state'

const path = `/p/${fx.project.slug}/components`

describe('the components page', () => {
  it('says what the page is for, in this environment', async () => {
    await renderRoute(path)
    expect(await screen.findByRole('heading', { name: 'Components', level: 1 })).toBeInTheDocument()
    expect(
      screen.getByText(
        'Reusable shapes of content in Main. An instance is a document made from one; a page embeds them, or holds one by reference.',
      ),
    ).toBeInTheDocument()
  })

  it('shows a loading state while the list is in flight', async () => {
    server.use(http.get('/api/v1/projects/:project/envs/:env/schemas', () => new Promise(() => {})))
    await renderRoute(path)
    expect(await screen.findByRole('status', { name: 'Loading components' })).toBeInTheDocument()
  })

  it('offers the first component when there are none', async () => {
    for (const id of [...state.documents.keys()]) {
      if (id.startsWith('_schemas/')) state.documents.delete(id)
    }
    await renderRoute(path)
    expect(await screen.findByText('No components yet')).toBeInTheDocument()
    expect(
      screen.getByText(
        'A component is a reusable shape of content — a hero, a call to action, a page made of sections. Build one with a form and use it anywhere.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New component' })).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: 'Components' })).toBeNull()
  })

  it('offers a retry when the list fails', async () => {
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/schemas', () =>
        HttpResponse.json({ error: 'internal', message: 'Something went wrong.' }, { status: 500 }),
      ),
    )
    await renderRoute(path)
    expect(await screen.findByText('Something went wrong.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('lists a component with its title, name, fields, embeds, versions and instances', async () => {
    await renderRoute(path)
    const table = await screen.findByRole('table', { name: 'Components' })
    const row = within(table).getByRole('row', { name: /^Page/ })
    expect(within(row).getByRole('link', { name: 'Page' })).toHaveAttribute(
      'href',
      expect.stringContaining(`/p/${fx.project.slug}/components/page`),
    )
    expect(within(row).getByText('page')).toBeInTheDocument()
    expect(within(row).getByText('2 fields')).toBeInTheDocument()
    expect(within(row).getByText('Embeds cta, hero')).toBeInTheDocument()
    expect(within(row).getByText('v1')).toBeInTheDocument()
    expect(within(row).getByText('Not published')).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: '1 instance' })).toBeInTheDocument()
  })

  it('says a draft is ahead of what is published', async () => {
    await renderRoute(path)
    const table = await screen.findByRole('table', { name: 'Components' })
    // `_schemas/hero` is published v1 and edited since (the seed).
    const row = within(table).getByRole('row', { name: /^Hero/ })
    expect(within(row).getByText('v1 · draft ahead')).toBeInTheDocument()
  })

  it('says a component has no fields rather than "0 fields"', async () => {
    state.documents.get('_schemas/cta@en-US')!.content = {
      type: 'object',
      title: 'CTA',
      properties: {},
    }
    await renderRoute(path)
    const table = await screen.findByRole('table', { name: 'Components' })
    const row = within(table).getByRole('row', { name: /^CTA/ })
    expect(within(row).getByText('No fields')).toBeInTheDocument()
  })

  it('shows a singleton as one, with nothing to create yet', async () => {
    const user = userEvent.setup()
    await renderRoute(path)
    const table = await screen.findByRole('table', { name: 'Components' })
    const row = within(table).getByRole('row', { name: /^Settings/ })
    expect(within(row).getByText('Singleton · not created yet')).toBeInTheDocument()
    await user.click(within(row).getByRole('button', { name: 'Actions for Settings' }))
    expect(screen.getByRole('menuitem', { name: 'Open instance' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'New instance' })).toBeNull()
  })

  it('links a singleton whose instance exists to that instance', async () => {
    state.documents.set(
      '_singletons/settings@en-US',
      fx.documentView({ key: '_singletons/settings', content: { siteName: 'Acme' } }),
    )
    await renderRoute(path)
    const table = await screen.findByRole('table', { name: 'Components' })
    const row = within(table).getByRole('row', { name: /^Settings/ })
    expect(within(row).getByRole('link', { name: 'Singleton' })).toHaveAttribute(
      'href',
      expect.stringContaining('/docs/_singletons/settings'),
    )
  })

  it('says 2000+ instances at the scan’s bound', async () => {
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/schemas', () =>
        HttpResponse.json({
          items: [
            {
              name: 'hero',
              title: 'Hero',
              fields: 1,
              embeds: [],
              singleton: false,
              version: 1,
              publishedVersion: 1,
              documents: 2000,
            },
          ],
        }),
      ),
    )
    await renderRoute(path)
    expect(await screen.findByRole('button', { name: '2000+ instances' })).toBeInTheDocument()
  })

  it('shows an em dash for a component with no version at all', async () => {
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/schemas', () =>
        HttpResponse.json({
          items: [
            {
              name: 'hero',
              title: null,
              fields: 0,
              embeds: [],
              singleton: false,
              version: null,
              publishedVersion: null,
              documents: 0,
            },
          ],
        }),
      ),
    )
    await renderRoute(path)
    const table = await screen.findByRole('table', { name: 'Components' })
    // Titleless: the name is what the row is called.
    expect(within(table).getByRole('link', { name: 'hero' })).toBeInTheDocument()
    expect(within(table).getByText('—')).toBeInTheDocument()
  })
})
```

Run: `npm test -w apps/dashboard -- test/components/library.test.tsx` — FAIL: there is no `/components` route.

- [ ] **Step 2: GREEN — the routes and the table**

`apps/dashboard/src/routes/_app/p.$project/components.tsx` — the layout, so `new` and `$name` are siblings of the library rather than children of it:

```tsx
import { createFileRoute, Outlet } from '@tanstack/react-router'

/**
 * Everything about the set of components, as opposed to any one document.
 *
 * A layout with nothing in it but the `<Outlet/>`: the library, the empty
 * builder and the builder over one component share an address space and
 * nothing else — no sidebar of their own, no tabs — so this exists to make
 * `/components/new` a sibling of `/components` rather than a component called
 * `new`.
 */
export const Route = createFileRoute('/_app/p/$project/components')({
  component: () => <Outlet />,
})
```

`apps/dashboard/src/routes/_app/p.$project/components/index.tsx` — the library, which is the v1 Schemas page with §6.1's contents:

```tsx
import { useState } from 'react'
import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { useSchemas } from '@/api/hooks/schemas'
import { ComponentsTable } from '@/components/components/components-table'
import { DownloadTypesButton } from '@/components/components/download-types-button'
import { InstancesSheet } from '@/components/components/instances-sheet'
import { NewComponentDialog } from '@/components/components/new-component-dialog'
import { useBreadcrumb } from '@/components/shell/use-shell-slots'
import { Banner } from '@/components/states/banner'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'

const shell = getRouteApi('/_app/p/$project')

export const Route = createFileRoute('/_app/p/$project/components/')({
  component: ComponentsPage,
})

/**
 * Every reusable shape this environment's content can take (§6.1).
 *
 * Its own screen rather than a folder in the tree, even though a component *is*
 * a document underneath: the questions asked here are about the set of them —
 * which are published, what embeds what, how much content is already in each —
 * and none of those can be answered one document at a time.
 *
 * The four states of §9.2 in order. Empty is the interesting one: a project
 * with no components is the ordinary state of a new one, so it says what a
 * component is *for* and offers the one action that ends it, rather than
 * drawing an empty table with a heading row and nothing under it.
 */
function ComponentsPage() {
  const { project, env } = shell.useLoaderData()
  const { env: urlEnv } = shell.useSearch()
  const schemas = useSchemas(project.slug, env.key)
  // A failed download is about the page rather than about any field (§9.2).
  const [failure, setFailure] = useState<string | null>(null)
  // Which component's instances are open; one sheet for the whole table, so
  // the request is made once per opening rather than once per row on render.
  const [instances, setInstances] = useState<{ name: string; label: string } | null>(null)

  useBreadcrumb([{ label: 'Components' }])

  const items = schemas.data?.items ?? []

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-semibold">Components</h1>
          <p className="text-sm text-muted-foreground">
            Reusable shapes of content in {env.name}. An instance is a document made from one; a
            page embeds them, or holds one by reference.
          </p>
        </div>
        {schemas.isSuccess && items.length > 0 ? (
          <div className="flex items-center gap-2">
            <DownloadTypesButton slug={project.slug} env={env.key} onFailure={setFailure} />
            <NewComponentDialog
              project={project}
              env={env.key}
              urlEnv={urlEnv}
              names={items.map((item) => item.name)}
            />
          </div>
        ) : null}
      </div>

      {failure ? <Banner tone="error">{failure}</Banner> : null}

      {schemas.isPending ? (
        <LoadingState label="Loading components" />
      ) : schemas.isError ? (
        <ErrorState error={schemas.error} onRetry={() => void schemas.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No components yet"
          description="A component is a reusable shape of content — a hero, a call to action, a page made of sections. Build one with a form and use it anywhere."
          action={<NewComponentDialog project={project} env={env.key} urlEnv={urlEnv} names={[]} />}
        />
      ) : (
        <ComponentsTable
          project={project}
          env={env.key}
          urlEnv={urlEnv}
          items={items}
          onOpenInstances={setInstances}
        />
      )}

      {instances === null ? null : (
        <InstancesSheet
          slug={project.slug}
          env={env.key}
          urlEnv={urlEnv}
          name={instances.name}
          label={instances.label}
          open
          onOpenChange={(open) => {
            if (!open) setInstances(null)
          }}
        />
      )}
    </div>
  )
}
```

`src/components/components/components-table.tsx` — the six columns of §6.1. The four sentence-builders first, because each of them is a fact with more than one shape:

```tsx
/** A component's name on screen: its title where it has one, else its name. */
export function componentLabel(item: SchemaSummary): string {
  return item.title ?? item.name
}

/**
 * An instance's label, everywhere the dashboard draws one (§8.3).
 *
 * The preview field is what a person called the thing, the title is what they
 * called the document, and the key is what the system calls it — in that order,
 * because that is the order of how much the reader chose.
 */
export function instanceLabel(row: {
  preview: string | null
  title: string | null
  key: string
}): string {
  return row.preview ?? row.title ?? row.key
}

/**
 * What the Fields column says. "No fields" rather than "0 fields": a component
 * nobody has added a field to yet is a state, not a count.
 */
function fieldsText(count: number): string {
  if (count === 0) return 'No fields'
  return count === 1 ? '1 field' : `${count} fields`
}

/** What the Published column says, which is three different facts. */
function publishedText(item: SchemaSummary): string | null {
  if (item.publishedVersion === null) return null
  if (item.version !== null && item.version > item.publishedVersion) {
    return `v${item.publishedVersion} · draft ahead`
  }
  return `v${item.publishedVersion}`
}

/**
 * What the Instances column says, which is four different facts.
 *
 * `2000+` is the bounded scan's own answer (§8.3): the API counts over the
 * first 2000 json keys of the environment, so a count that *is* 2000 means "at
 * least 2000", and printing it bare would be the dashboard asserting a number
 * the API never gave it.
 */
function instancesText(count: number): string {
  if (count === 0) return 'No instances'
  if (count >= 2000) return '2000+ instances'
  return count === 1 ? '1 instance' : `${count} instances`
}
```

Then the table. A `<caption>` rather than a heading above it, because it is the table's own name — what a screen reader announces on entering it:

```tsx
export function ComponentsTable({
  project,
  env,
  urlEnv,
  items,
  onOpenInstances,
}: ComponentsTableProps) {
  const [creating, setCreating] = useState<SchemaSummary | null>(null)
  const [duplicating, setDuplicating] = useState<SchemaSummary | null>(null)
  // Whichever component bodies happen to be in the cache, for the one delete
  // reason the listing cannot answer on its own (§6.5). Never fetched for it:
  // a reference is a courtesy and the API's 409 is the rule.
  const bodies = useCachedSchemaBodies(project.slug, env, project.defaultLocale, items)

  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Components</caption>
        <thead className="border-b text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2 font-medium">Name</th>
            <th scope="col" className="px-4 py-2 font-medium">Fields</th>
            <th scope="col" className="px-4 py-2 font-medium">Draft</th>
            <th scope="col" className="px-4 py-2 font-medium">Published</th>
            <th scope="col" className="px-4 py-2 font-medium">Instances</th>
            <th scope="col" className="px-4 py-2"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {items.map((item) => {
            const label = componentLabel(item)
            const published = publishedText(item)
            return (
              <tr key={item.name}>
                <td className="px-4 py-2">
                  <Link
                    to="/p/$project/components/$name"
                    params={{ project: project.slug, name: item.name }}
                    search={{ env: urlEnv }}
                    className="rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    {label}
                  </Link>
                  {/* The name under the title, in mono, because the name is
                      what every other tool — the key, the `.d.ts`, the file the
                      CLI pulls — calls this thing. Hidden from the row's
                      accessible name, which the link already carries. */}
                  {item.title === null ? null : (
                    <p className="font-mono text-xs text-muted-foreground">{item.name}</p>
                  )}
                  {item.embeds.length > 0 ? (
                    <p className="text-xs text-muted-foreground">
                      Embeds {item.embeds.join(', ')}
                    </p>
                  ) : null}
                  {item.singleton ? (
                    <p className="text-xs text-muted-foreground">Singleton</p>
                  ) : null}
                </td>
                <td className="px-4 py-2">{fieldsText(item.fields)}</td>
                {/* An em dash rather than "None": a component whose document
                    has no version at all is a row the listing built from
                    something other than a draft, and there is nothing to say
                    about it. */}
                <td className="px-4 py-2 font-mono text-xs">
                  {item.version === null ? '—' : `v${item.version}`}
                </td>
                <td className="px-4 py-2">
                  {published === null ? (
                    <span className="text-muted-foreground">Not published</span>
                  ) : (
                    <span className="font-mono text-xs">{published}</span>
                  )}
                </td>
                <td className="px-4 py-2">
                  <InstancesCell
                    project={project}
                    env={env}
                    urlEnv={urlEnv}
                    item={item}
                    label={label}
                    onOpen={() => onOpenInstances({ name: item.name, label })}
                  />
                </td>
                <td className="px-4 py-2 text-right">
                  <RowActions … />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      …dialogs…
    </div>
  )
}
```

`InstancesCell` is the five facts of §6.1 in one place:

```tsx
/**
 * What the Instances cell is: a button, a link, or a sentence.
 *
 * A button when there is something to look at, because opening the sheet is
 * the whole point of the number; plain text at zero, because a button that
 * opens an empty sheet is a button that wasted a click. A singleton has no
 * sheet at all — one instance is not a list — so it is a link to that instance,
 * or the sentence that says it is not there yet.
 */
function InstancesCell({ project, env, urlEnv, item, label, onOpen }: InstancesCellProps) {
  const singleton = useSingletonInstance(project.slug, env, project.defaultLocale, item)
  if (item.singleton) {
    if (singleton.exists === false) {
      return <span className="text-muted-foreground">Singleton · not created yet</span>
    }
    return (
      <Link
        to={documentPath(project.slug, singletonKeyOf(item.name))}
        search={{ env: urlEnv, locale: project.defaultLocale, prefix: `${SINGLETONS_SEGMENT}/` }}
        className="rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        Singleton
      </Link>
    )
  }
  if (item.documents === 0) {
    return <span className="text-muted-foreground">No instances</span>
  }
  return (
    <Button variant="link" size="sm" className="h-auto p-0" onClick={onOpen}>
      {instancesText(item.documents)}
    </Button>
  )
}
```

`useSingletonInstance` is `useDocument(slug, env, singletonKeyOf(name), locale, { enabled: item.singleton })` reduced to `{ exists: boolean | null }` — `null` while it is unknown, so the cell says "Singleton" without a link rather than claiming the instance is missing during one round trip.

`RowActions` is the `DropdownMenu` of §6.1's Actions column:

```tsx
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem asChild>
                      <Link
                        to="/p/$project/components/$name"
                        params={{ project: project.slug, name: item.name }}
                        search={{ env: urlEnv }}
                      >
                        Open
                      </Link>
                    </DropdownMenuItem>
                    {item.singleton ? (
                      <DropdownMenuItem onSelect={() => void openSingleton(item)}>
                        Open instance
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem onSelect={() => setCreating(item)}>
                        New instance
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem onSelect={() => setDuplicating(item)}>
                      Duplicate
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link
                        to="/p/$project/components/$name"
                        params={{ project: project.slug, name: item.name }}
                        search={{ env: urlEnv, versions: true }}
                      >
                        Versions
                      </Link>
                    </DropdownMenuItem>
                    <DeleteComponent
                      slug={project.slug}
                      env={env}
                      item={item}
                      items={items}
                      bodies={bodies}
                    />
                  </DropdownMenuContent>
```

`src/routes/_app/p.$project/schemas.tsx` becomes the redirect, which is the whole file:

```tsx
import { createFileRoute, redirect } from '@tanstack/react-router'

/**
 * The page this one used to be is now `/components` (§6.1).
 *
 * A redirect rather than a deletion, and it keeps `?env=`: every link to the
 * old address is one somebody has in a bookmark, a README or a ticket, and an
 * environment dropped on the way would land them in `main` looking for
 * staging's components. `replace`, so Back goes where they came from rather
 * than bouncing through here again.
 */
export const Route = createFileRoute('/_app/p/$project/schemas')({
  beforeLoad: ({ params, search }) => {
    throw redirect({
      to: '/p/$project/components',
      params: { project: params.project },
      search: { env: (search as { env?: string }).env },
      replace: true,
    })
  },
})
```

`src/components/shell/project-nav.tsx`: the middle item becomes

```tsx
        <li>
          <Link to="/p/$project/components" params={params} search={search} className={SECTION}>
            <Boxes aria-hidden="true" className="size-4 shrink-0" />
            Components
          </Link>
        </li>
```

with `Boxes` from `lucide-react` in place of `Braces`: a component is a thing a page is built out of, and `Braces` now belongs to the JSON tab and the `_schemas/` tree rows alone. The docblock's "the shapes that content has to take" becomes "the components it is built from", and its `aria-current` paragraph keeps its rule with `/components` in place of `/schemas` (neither is a prefix of another section, so nothing else changes).

Run: `npm test -w apps/dashboard -- test/components/library.test.tsx` — PASS.

- [ ] **Step 3: RED — the redirect keeps the environment**

Create `apps/dashboard/test/routes/schemas-redirect.test.tsx`:

```tsx
import { screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { renderRoute } from '../render'
import { fx } from '../msw/fixtures'

it('sends the old schemas address to Components, keeping the environment', async () => {
  const { router } = await renderRoute(`/p/${fx.project.slug}/schemas?env=staging`)
  expect(await screen.findByRole('heading', { name: 'Components', level: 1 })).toBeInTheDocument()
  expect(router.state.location.pathname).toBe(`/p/${fx.project.slug}/components`)
  expect(router.state.location.search).toEqual({ env: 'staging' })
})

it('sends the bare address without inventing an environment', async () => {
  const { router } = await renderRoute(`/p/${fx.project.slug}/schemas`)
  await screen.findByRole('heading', { name: 'Components', level: 1 })
  expect(router.state.location.search).toEqual({})
})
```

Run: `npm test -w apps/dashboard -- test/routes/schemas-redirect.test.tsx` — FAIL, because `renderRoute` does not hand the router back. Give it one:

```tsx
  // Handed back as well as rendered, for the two tests that are about the
  // *address* rather than about what is on screen — a redirect has nothing of
  // its own to assert on.
  return { ...rendered, router }
```

Every existing caller ignores the extra key, so nothing else changes.

- [ ] **Step 4: GREEN, then commit the page**

Run: `npm test -w apps/dashboard -- test/routes test/components` and `npm run lint` — PASS.

```bash
git add apps/dashboard/src apps/dashboard/test
git commit -m "feat(dashboard): the components library

The Schemas page answered the question a schema author has; the library answers
the one a content author has — which shapes exist, what each is made of, how
much content is already in one, and what to do with it next. The old address
redirects with its environment, because every link into it is one somebody
already has."
```

- [ ] **Step 5: RED — New component**

Create `apps/dashboard/test/components/new-component.test.tsx`:

```tsx
it('creates a component and opens the builder on it', async () => {
  const user = userEvent.setup()
  const { router } = await renderRoute(`/p/${fx.project.slug}/components`)
  await user.click(await screen.findByRole('button', { name: 'New component' }))

  const dialog = screen.getByRole('dialog', { name: 'New component' })
  await user.type(within(dialog).getByLabelText('Name'), 'faq')
  await user.click(within(dialog).getByRole('button', { name: 'Create component' }))

  await waitFor(() =>
    expect(router.state.location.pathname).toBe(`/p/${fx.project.slug}/components/faq`),
  )
  // The smallest component the builder can open: an object that refuses
  // everything, with an order nothing is in yet.
  expect(state.documents.get('_schemas/faq@en-US')?.content).toEqual({
    type: 'object',
    properties: {},
    additionalProperties: false,
    'x-quillet': { order: [] },
  })
})

it('refuses a name this environment already has, before the request', async () => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components`)
  await user.click(await screen.findByRole('button', { name: 'New component' }))
  const dialog = screen.getByRole('dialog', { name: 'New component' })
  await user.type(within(dialog).getByLabelText('Name'), 'hero')
  await user.click(within(dialog).getByRole('button', { name: 'Create component' }))
  expect(
    await within(dialog).findByText(
      'A component with this name already exists in this environment.',
    ),
  ).toBeInTheDocument()
})

it.each([
  ['Hero', 'Use lowercase letters, digits and dashes — landing-hero.'],
  ['my_thing', 'Use lowercase letters, digits and dashes — landing-hero.'],
  ['link', '`link` is reserved for the generated types.'],
  ['ref', '`ref` is reserved for the generated types.'],
])('puts the refusal of %s under the Name box', async (name, message) => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components`)
  await user.click(await screen.findByRole('button', { name: 'New component' }))
  const dialog = screen.getByRole('dialog', { name: 'New component' })
  await user.type(within(dialog).getByLabelText('Name'), name)
  await user.click(within(dialog).getByRole('button', { name: 'Create component' }))
  expect(await within(dialog).findByText(message)).toBeInTheDocument()
})

it('puts the server’s casing refusal under the same box', async () => {
  const user = userEvent.setup()
  server.use(
    http.put('/api/v1/projects/:project/envs/:env/documents/*', () =>
      HttpResponse.json(
        {
          error: 'validation_failed',
          message: 'Could not save the document.',
          fields: { key: 'A component called `faqItem` already generates this type name.' },
        },
        { status: 422 },
      ),
    ),
  )
  …
  expect(
    await within(dialog).findByText('A component called `faqItem` already generates this type name.'),
  ).toBeInTheDocument()
})
```

Run it — FAIL.

- [ ] **Step 6: GREEN — New component**

`src/components/components/new-component-dialog.tsx`. The grammar and the reserved names said early, and the casing rule left to the server:

```tsx
/**
 * The grammar, which is narrower than a key's: a component's name becomes a
 * TypeScript interface in the generated `.d.ts`, so dots and underscores —
 * legal in a key — would have to be mangled on the way there. Character for
 * character `SCHEMA_NAME_PATTERN` in `apps/api/src/schemas/schema-key.ts`, so
 * being told twice is not being told two different things.
 */
const NAME = /^[a-z0-9][a-z0-9-]*$/
const NAME_MESSAGE = 'Use lowercase letters, digits and dashes — landing-hero.'
const NAME_TAKEN_MESSAGE = 'A component with this name already exists in this environment.'

/**
 * The names the API refuses whatever the grammar says, because the generated
 * module already uses them (§8.7).
 *
 * Said here rather than left to the 422 for the one that is *new* — `link`,
 * which nobody would guess — and for the four that were always reserved,
 * because a round trip buys nothing. The *casing* rule is deliberately not
 * mirrored: only the server knows for certain that `faq-item` and `faqItem`
 * generate the same interface, so that one stays a 422 and lands under this
 * same field.
 */
const RESERVED: Record<string, string> = {
  ref: '`ref` is reserved for the generated types.',
  schemas: '`schemas` is reserved for the generated types.',
  asset: '`asset` is reserved for the generated types.',
  'resolved-asset': '`resolved-asset` is reserved for the generated types.',
  link: '`link` is reserved for the generated types.',
}
```

The form is one `Field` over a zod schema with three refinements in that order, and its `mutate` is one `PUT`:

```tsx
    mutate: async ({ name }) => {
      const key = `${SCHEMAS_PREFIX}${name}`
      // In the project's default locale: a component is not translated content,
      // and the API reads the default locale's copy as the one in force.
      await put.mutateAsync({
        key,
        locale: project.defaultLocale,
        // The smallest component the builder can open, written by the emitter
        // rather than spelled out here — so "what an empty component is" has
        // one definition and the round-trip tests cover it.
        body: { type: 'json', content: emitSchema(newComponent()) },
        message: 'Created',
      })
      created.current = name
    },
    fields: (fields) => {
      // The API knows this document by its key and the person typed a name.
      const { key, ...rest } = fields
      return key === undefined ? rest : { ...rest, name: key }
    },
```

and `onSuccess` navigates to `/p/$project/components/$name` with `?env=`. The dialog's description is the one sentence that says where a component lives: `A component is stored as the document \`_schemas/<name>\` and edited with the builder.`

Run: `npm test -w apps/dashboard -- test/components/new-component.test.tsx` — PASS.

- [ ] **Step 7: RED — New instance and Open instance**

Create `apps/dashboard/test/components/new-instance.test.tsx`:

```tsx
it('seeds a new instance from the component and opens its form', async () => {
  const user = userEvent.setup()
  const { router } = await renderRoute(`/p/${fx.project.slug}/components`)
  const table = await screen.findByRole('table', { name: 'Components' })
  const row = within(table).getByRole('row', { name: /^Hero/ })
  await user.click(within(row).getByRole('button', { name: 'Actions for Hero' }))
  await user.click(screen.getByRole('menuitem', { name: 'New instance' }))

  const dialog = screen.getByRole('dialog', { name: 'New instance of Hero' })
  // Pre-filled from the title, slugified.
  expect(within(dialog).getByLabelText('Key')).toHaveValue('hero')
  await user.clear(within(dialog).getByLabelText('Key'))
  await user.type(within(dialog).getByLabelText('Key'), 'spring-hero')
  await user.click(within(dialog).getByRole('combobox', { name: 'Folder' }))
  await user.click(screen.getByRole('option', { name: 'components/' }))
  await user.click(within(dialog).getByRole('button', { name: 'Create instance' }))

  await waitFor(() =>
    expect(router.state.location.pathname).toBe(`/p/${fx.project.slug}/docs/components/spring-hero`),
  )
  const created = state.documents.get('components/spring-hero@en-US')
  // `headline` is required with no default; `sku` is optional with none;
  // `image` and `cta` are media and a component, which the seed leaves out.
  expect(created?.content).toEqual({ headline: '' })
  expect(created?.schema).toBe('hero')
})

it('seeds every default the component declares, required or not', async () => {
  state.documents.get('_schemas/hero@en-US')!.content = {
    type: 'object',
    title: 'Hero',
    properties: {
      headline: { type: 'string', default: 'Hello' },
      tone: { type: 'string', enum: ['calm', 'loud'], default: 'loud' },
      shown: { type: 'boolean', default: true },
    },
    required: ['headline'],
    'x-quillet': { order: ['headline', 'tone', 'shown'] },
  }
  …
  expect(created?.content).toEqual({ headline: 'Hello', tone: 'loud', shown: true })
})

it('sends schema: null where the folder’s default is already this component', async () => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components`)
  const table = await screen.findByRole('table', { name: 'Components' })
  const row = within(table).getByRole('row', { name: /^Page/ })
  await user.click(within(row).getByRole('button', { name: 'Actions for Page' }))
  await user.click(screen.getByRole('menuitem', { name: 'New instance' }))
  const dialog = screen.getByRole('dialog', { name: 'New instance of Page' })
  // `landing/` defaults to `page` in the seed.
  await user.click(within(dialog).getByRole('combobox', { name: 'Folder' }))
  await user.click(screen.getByRole('option', { name: 'landing/' }))
  await user.clear(within(dialog).getByLabelText('Key'))
  await user.type(within(dialog).getByLabelText('Key'), 'summer')
  await user.click(within(dialog).getByRole('button', { name: 'Create instance' }))

  await waitFor(() => expect(state.documents.has('landing/summer@en-US')).toBe(true))
  expect(state.documents.get('landing/summer@en-US')?.schema).toBeNull()
})

it('puts a taken key under the Key box', async () => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components`)
  …
  await user.click(within(dialog).getByRole('combobox', { name: 'Folder' }))
  await user.click(screen.getByRole('option', { name: 'landing/' }))
  await user.clear(within(dialog).getByLabelText('Key'))
  await user.type(within(dialog).getByLabelText('Key'), 'spring')
  await user.click(within(dialog).getByRole('button', { name: 'Create instance' }))
  expect(
    await within(dialog).findByText('A document with this key already exists in this environment.'),
  ).toBeInTheDocument()
})

it('creates a singleton’s one instance on the first open', async () => {
  const user = userEvent.setup()
  const { router } = await renderRoute(`/p/${fx.project.slug}/components`)
  const table = await screen.findByRole('table', { name: 'Components' })
  const row = within(table).getByRole('row', { name: /^Settings/ })
  await user.click(within(row).getByRole('button', { name: 'Actions for Settings' }))
  await user.click(screen.getByRole('menuitem', { name: 'Open instance' }))

  await waitFor(() =>
    expect(router.state.location.pathname).toBe(`/p/${fx.project.slug}/docs/_singletons/settings`),
  )
  expect(state.documents.get('_singletons/settings@en-US')?.content).toEqual({ siteName: '' })
  // Never a `schema`: a singleton is bound implicitly and the API refuses one.
  expect(state.documents.get('_singletons/settings@en-US')?.schema).toBeNull()
})

it('opens an existing singleton without writing over it', async () => {
  state.documents.set(
    '_singletons/settings@en-US',
    fx.documentView({ key: '_singletons/settings', content: { siteName: 'Acme' } }),
  )
  …
  expect(state.documents.get('_singletons/settings@en-US')?.content).toEqual({ siteName: 'Acme' })
})
```

Run it — FAIL.

- [ ] **Step 8: GREEN — New instance and Open instance**

`src/components/components/new-instance-dialog.tsx` — three fields and one decision:

```tsx
/**
 * Where a new instance goes, and what it starts as (§6.2).
 *
 * `schema` is sent as the component's name — except where the chosen folder
 * already defaults to *this* component, in which case it is `null` so the
 * instance inherits. The difference is not cosmetic: a document that names its
 * own schema goes on naming it after the folder's default changes, which is how
 * a folder somebody re-bound leaves one page behind.
 */
function bindingFor(
  folder: string,
  component: string,
  defaults: Map<string, string>,
): string | null {
  return defaults.get(folder) === component ? null : component
}

/**
 * The key a title suggests: lowercase, a dash for each run of anything else.
 *
 * A suggestion and not a rule — the box is editable and the key grammar is
 * checked on what is in it — because a title is prose and a key is an address,
 * and the person is the only one who knows which part of the prose matters.
 */
export function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
}
```

The three fields are `Folder` (a `Select` over `useAllDocuments`' folder prefixes with `""` shown as `The root`), `Key` (the last segment, checked against `isValidKey` on the joined key and against `useTakenKeys` for `KEY_TAKEN_MESSAGE`) and `Title` (optional). The body is `seedFor(schemaBody, closure)` over the component's draft and the closure `useDocumentSchema` fetched for it, so a required embedded component is seeded recursively. On success it navigates to `documentPath(slug, key)` with `?locale=<default locale>` and `?prefix=<folder>`; the editor opens on the form view, because the document now has an effective schema and `analyseSchema` says it can be drawn.

`Open instance` is not a dialog at all, and lives in `components-table.tsx` beside the menu item that calls it:

```tsx
/**
 * A singleton's one instance, created on the first open (§6.6).
 *
 * No dialog, because there is nothing to ask: the key is fixed, the folder is
 * fixed, and a title is something the editor can set. The read comes first and
 * the write only if it 404s — `PUT` is an upsert, so an unconditional one
 * would blank the settings of a site that already has them.
 */
async function openSingleton(item: SchemaSummary): Promise<void> {
  const key = singletonKeyOf(item.name)
  const existing = await client
    .fetchQuery(documentQuery(project.slug, env, key, project.defaultLocale))
    .catch((error: unknown) => {
      if (isApiError(error) && error.status === 404) return null
      throw error
    })
  if (existing === null) {
    await put.mutateAsync({
      key,
      locale: project.defaultLocale,
      // No `schema`: a singleton is bound to its component implicitly, and the
      // API refuses one on this key — "A singleton is bound to its component."
      body: { type: 'json', content: seedFor(bodies[item.name], bodies) },
      message: 'Created',
    })
  }
  void navigate({
    to: documentPath(project.slug, key),
    search: { env: urlEnv, locale: project.defaultLocale, prefix: `${SINGLETONS_SEGMENT}/` },
  })
}
```

A failure of either call lands in the page's `Banner` through `onFailure`, because it is about the page rather than about any field.

Run: `npm test -w apps/dashboard -- test/components/new-instance.test.tsx` — PASS.

- [ ] **Step 9: RED — Duplicate**

Create `apps/dashboard/test/components/duplicate.test.tsx`:

```tsx
it('copies the body and the title under a new name, and says what the copy is not', async () => {
  const user = userEvent.setup()
  const { router } = await renderRoute(`/p/${fx.project.slug}/components`)
  const table = await screen.findByRole('table', { name: 'Components' })
  const row = within(table).getByRole('row', { name: /^Hero/ })
  await user.click(within(row).getByRole('button', { name: 'Actions for Hero' }))
  await user.click(screen.getByRole('menuitem', { name: 'Duplicate' }))

  const dialog = screen.getByRole('dialog', { name: 'Duplicate Hero' })
  expect(within(dialog).getByLabelText('Name')).toHaveValue('hero-copy')
  expect(
    within(dialog).getByText('The copy has no published version and no instances.'),
  ).toBeInTheDocument()
  await user.click(within(dialog).getByRole('button', { name: 'Duplicate component' }))

  await waitFor(() => expect(state.documents.has('_schemas/hero-copy@en-US')).toBe(true))
  const copy = state.documents.get('_schemas/hero-copy@en-US')!
  expect(copy.content).toEqual(state.documents.get('_schemas/hero@en-US')!.content)
  expect(copy.publishedVersion).toBeNull()
  expect(state.versions.get('_schemas/hero-copy@en-US')?.[0].message).toBe('Duplicated from hero')
  expect(router.state.location.pathname).toBe(`/p/${fx.project.slug}/components/hero-copy`)
})

it('says where a duplicated singleton’s instance will live', async () => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components`)
  const table = await screen.findByRole('table', { name: 'Components' })
  const row = within(table).getByRole('row', { name: /^Settings/ })
  await user.click(within(row).getByRole('button', { name: 'Actions for Settings' }))
  await user.click(screen.getByRole('menuitem', { name: 'Duplicate' }))
  const dialog = screen.getByRole('dialog', { name: 'Duplicate Settings' })
  await user.clear(within(dialog).getByLabelText('Name'))
  await user.type(within(dialog).getByLabelText('Name'), 'site')
  expect(
    within(dialog).getByText(
      'The copy has no published version and no instances. Its one instance will live at `_singletons/site`.',
    ),
  ).toBeInTheDocument()
})
```

Run it — FAIL.

- [ ] **Step 10: GREEN — Duplicate**

`src/components/components/duplicate-dialog.tsx` is `NewComponentDialog`'s form with two differences: the Name box is pre-filled `<name>-copy`, and `mutate` reads the source's draft before writing it:

```tsx
    mutate: async ({ name }) => {
      // The draft as the API holds it, not whatever is in the cache: a copy
      // made from a stale body is a copy of something nobody has.
      const source = await client.fetchQuery(
        documentQuery(project.slug, env, `${SCHEMAS_PREFIX}${item.name}`, project.defaultLocale),
      )
      await put.mutateAsync({
        key: `${SCHEMAS_PREFIX}${name}`,
        locale: project.defaultLocale,
        body: { type: 'json', content: source.content },
        title: source.title,
        message: `Duplicated from ${item.name}`,
      })
      created.current = name
    },
```

and the sentence under the Name box is built from the name being typed:

```tsx
/**
 * What a copy is and is not (§6.3).
 *
 * Said rather than discovered: a duplicate is a *draft*, with no published
 * version and nothing bound to it, and somebody who expected a working copy of
 * a live component would find that out from a publish that refused. A
 * singleton's copy is a singleton with a key of its own, which is the one extra
 * fact worth a clause.
 */
function copyDescription(singleton: boolean, name: string): string {
  const base = 'The copy has no published version and no instances.'
  return singleton ? `${base} Its one instance will live at \`_singletons/${name}\`.` : base
}
```

Run: `npm test -w apps/dashboard -- test/components/duplicate.test.tsx` — PASS.

- [ ] **Step 11: RED — Delete's three reasons and its 409**

Create `apps/dashboard/test/components/delete.test.tsx`:

```tsx
it.each([
  ['Hero', 'Used by 1 instance'],
  ['CTA', 'Embedded by Hero'],
])('says why %s cannot be deleted, before the attempt', async (label, reason) => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components`)
  const table = await screen.findByRole('table', { name: 'Components' })
  const row = within(table).getByRole('row', { name: new RegExp(`^${label}`) })
  await user.click(within(row).getByRole('button', { name: `Actions for ${label}` }))
  const item = screen.getByRole('menuitem', { name: 'Delete' })
  expect(item).toHaveAttribute('aria-disabled', 'true')
  // Visible inside the open menu as well as on the item, so it reaches a
  // keyboard user rather than only a pointer hovering a native title (R18c).
  expect(screen.getByText(reason)).toBeInTheDocument()
})

it('says a component is referenced by another', async () => {
  state.documents.get('_schemas/page@en-US')!.content = {
    type: 'object',
    title: 'Page',
    properties: { related: { type: 'object', 'x-quillet': { ref: 'hero' } } },
    additionalProperties: false,
    'x-quillet': { order: ['related'] },
  }
  // Zero instances, so the count is not the reason that wins.
  state.documents.delete('landing/spring@en-US')
  state.documents.delete('landing/spring@de-DE')
  // The builder loaded `page`'s body, which is what makes a reference visible.
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components/page`)
  await screen.findByRole('tab', { name: 'Builder' })
  await renderRoute(`/p/${fx.project.slug}/components`)
  const table = await screen.findByRole('table', { name: 'Components' })
  const row = within(table).getByRole('row', { name: /^Hero/ })
  await user.click(within(row).getByRole('button', { name: 'Actions for Hero' }))
  expect(screen.getByText('Referenced by Page')).toBeInTheDocument()
})

it('deletes an unused component after naming it in the confirmation', async () => {
  const user = userEvent.setup()
  state.documents.set(
    '_schemas/faq@en-US',
    fx.documentView({
      key: '_schemas/faq',
      title: null,
      content: { type: 'object', title: 'FAQ', properties: {}, additionalProperties: false },
    }),
  )
  await renderRoute(`/p/${fx.project.slug}/components`)
  const table = await screen.findByRole('table', { name: 'Components' })
  const row = within(table).getByRole('row', { name: /^FAQ/ })
  await user.click(within(row).getByRole('button', { name: 'Actions for FAQ' }))
  await user.click(screen.getByRole('menuitem', { name: 'Delete' }))

  const dialog = screen.getByRole('dialog', { name: 'Delete this component?' })
  expect(within(dialog).getByText(/faq/)).toBeInTheDocument()
  await user.click(within(dialog).getByRole('button', { name: 'Delete component' }))
  await waitFor(() => expect(state.documents.has('_schemas/faq@en-US')).toBe(false))
})

it('shows the API’s refusal with its referrers when a count was stale', async () => {
  const user = userEvent.setup()
  server.use(
    http.delete('/api/v1/projects/:project/envs/:env/documents/*', () =>
      HttpResponse.json(
        {
          error: 'in_use',
          message: 'This component is in use.',
          usedBy: [{ key: 'landing/spring', locale: 'en-US' }],
        },
        { status: 409 },
      ),
    ),
  )
  state.documents.set('_schemas/faq@en-US', fx.documentView({ key: '_schemas/faq', title: null, content: { type: 'object', properties: {} } }))
  …
  await user.click(within(dialog).getByRole('button', { name: 'Delete component' }))
  expect(
    await within(dialog).findByText('This component is in use. landing/spring (en-US).'),
  ).toBeInTheDocument()
})
```

Run it — FAIL.

- [ ] **Step 12: GREEN — the delete gate**

`src/lib/schema-refs.ts` gains the other half of "what this schema reaches":

```ts
/**
 * Every component this one points *at* by `x-quillet.ref`, direct only.
 *
 * Beside `bareRefNames` because they are two halves of one question — what
 * this schema reaches — and the delete guard needs both: an embed makes the
 * target structurally necessary, a reference makes it a live target, and either
 * is a reason a component is in use (§8.5). `*` is not a name and is skipped:
 * a property that takes any component at all keeps none of them alive.
 */
export function refTargetsIn(schema: unknown): string[] {
  const names: string[] = []
  walkSchema(schema, (node) => {
    const x = node['x-quillet']
    if (!isObject(x)) return
    const ref = x.ref
    if (typeof ref === 'string' && ref !== '*' && !names.includes(ref)) names.push(ref)
  })
  return names
}
```

`src/components/components/delete-component.tsx`:

```tsx
/**
 * Why this component cannot be deleted, or `null` while it can (§6.5).
 *
 * Three reasons in the order they are cheapest to be sure of, all read from
 * what is already on screen: the instance count the API computed (a singleton's
 * own instance is in it), the `embeds` arrays of every other row, and a
 * reference in any component body that happens to be in the cache. That last
 * one needs bodies the library does not fetch — so a reference is reported
 * only when the builder has already loaded the component that makes it, and
 * the API's 409 is the rule either way.
 *
 * A courtesy, not a gate: `aria-disabled` rather than `disabled`, so somebody
 * arriving on the item is told why instead of finding a control that cannot be
 * reached and never explains itself (§9.4). The reason is also rendered inside
 * the open menu, because an `aria-description` is not something a sighted
 * keyboard user can read.
 */
export function deletionBlockedBy(
  item: SchemaSummary,
  items: readonly SchemaSummary[],
  bodies: Record<string, unknown>,
): string | null {
  if (item.documents > 0) {
    return item.documents === 1 ? 'Used by 1 instance' : `Used by ${item.documents} instances`
  }
  const embedder = items.find(
    (other) => other.name !== item.name && other.embeds.includes(item.name),
  )
  if (embedder !== undefined) return `Embedded by ${componentLabel(embedder)}`
  const referrer = items.find(
    (other) => other.name !== item.name && refTargetsIn(bodies[other.name]).includes(item.name),
  )
  if (referrer !== undefined) return `Referenced by ${componentLabel(referrer)}`
  return null
}
```

The confirmation is the existing `ConfirmDialog`: title `Delete this component?`, body ``Delete `faq`? This cannot be undone.``, destructive action `Delete component`, and `error={componentInUseMessage(error)}` on the 409 — the `error` prop that dialog already takes (dashboard ruling: `ConfirmDialog` shows a failure inside itself rather than behind the modal).

Run: `npm test -w apps/dashboard -- test/components` — PASS.

- [ ] **Step 13: RED — the Instances sheet**

Create `apps/dashboard/test/components/instances-sheet.test.tsx`:

```tsx
it('lists every instance by its preview, with what is wrong with it', async () => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components`)
  const table = await screen.findByRole('table', { name: 'Components' })
  await user.click(within(table).getByRole('button', { name: '1 instance' }))

  const sheet = await screen.findByRole('dialog', { name: 'Instances of Page' })
  const row = within(sheet).getByRole('link', { name: /Spring sale/ })
  expect(row).toHaveAttribute('href', expect.stringContaining('/docs/landing/spring'))
  expect(within(sheet).getByText('landing/spring')).toBeInTheDocument()
  expect(within(sheet).getByText('en-US')).toBeInTheDocument()
  expect(within(sheet).getByText('Valid')).toBeInTheDocument()
})

it('counts the problems of an instance that has them', async () => {
  state.documents.get('landing/spring@en-US')!.content = {}
  …
  expect(await within(sheet).findByText('1 problem')).toBeInTheDocument()
})

it('falls back to the title and then the key when there is no preview', async () => {
  // No `title` property in the body, so the API reports `preview: null`.
  state.documents.get('landing/spring@en-US')!.content = { sections: [] }
  state.documents.get('landing/spring@en-US')!.title = 'Spring'
  …
  expect(await within(sheet).findByRole('link', { name: /^Spring/ })).toBeInTheDocument()

  state.documents.get('landing/spring@en-US')!.title = null
  …
  expect(await within(sheet).findByRole('link', { name: /landing\/spring/ })).toBeInTheDocument()
})

it('offers a first instance when there are none', async () => {
  server.use(
    http.post('/api/v1/projects/:project/envs/:env/schemas/:name/validate', () =>
      HttpResponse.json({ results: [] }),
    ),
  )
  …
  expect(await within(sheet).findByText('No instances yet')).toBeInTheDocument()
  expect(within(sheet).getByRole('button', { name: 'New instance' })).toBeInTheDocument()
})

it('says so at the route’s cap', async () => {
  server.use(
    http.post('/api/v1/projects/:project/envs/:env/schemas/:name/validate', () =>
      HttpResponse.json({ results: manyResults(500) }),
    ),
  )
  …
  expect(await within(sheet).findByText('The first 500 instances are listed.')).toBeInTheDocument()
})

it('keeps the mode toggle, and re-asks when it changes', async () => {
  const modes: (string | null)[] = []
  server.events.on('request:start', ({ request }) => {
    const url = new URL(request.url)
    if (url.pathname.endsWith('/validate')) modes.push(url.searchParams.get('mode'))
  })
  …
  await user.click(within(sheet).getByRole('radio', { name: 'Published' }))
  await waitFor(() => expect(modes).toContain('published'))
})

it('offers a retry when the report fails', async () => {
  server.use(
    http.post('/api/v1/projects/:project/envs/:env/schemas/:name/validate', () =>
      HttpResponse.json({ error: 'internal', message: 'Something went wrong.' }, { status: 500 }),
    ),
  )
  …
  expect(await within(sheet).findByRole('button', { name: 'Try again' })).toBeInTheDocument()
})
```

Run it — FAIL.

- [ ] **Step 14: GREEN — the sheet**

`src/components/components/instances-sheet.tsx` is `validate-results.tsx` moved and reframed. Same `useValidateSchema` mutation, same `mode` radiogroup, the label added and the subject swapped:

```tsx
/**
 * Every instance of one component, and what is wrong with each (§6.4).
 *
 * Slice 2's "Validate all" sheet, reframed. The same request answers both
 * questions, and "what exists" is the one somebody asks first — so the list is
 * the subject and the verdict is a badge on each row, rather than the other way
 * round, and the empty state offers the action that ends it rather than saying
 * nothing uses this schema.
 *
 * The label is `preview ?? title ?? key` (§8.3), which is the one rule the
 * whole dashboard names an instance by. The key stays on the row in mono
 * whatever the label is: it is the address, and a list of previews with no
 * addresses is a list nobody can act on.
 */
```

Four states — `LoadingState label="Loading instances"`, `ErrorState` with Retry, `EmptyState` titled `No instances yet` whose action is the `New instance` button (the same dialog the row's menu opens), and the list — plus the cap sentence at the foot:

```tsx
/** What one answer names, as the route caps it (`MAX_VALIDATED` in the API). */
const CAP = 500

…
      {results.length >= CAP ? (
        <p className="border-t px-4 py-3 text-xs text-muted-foreground">
          The first {CAP} instances are listed.
        </p>
      ) : null}
```

Each row is a `Link` to `documentPath(slug, key)` with `?locale=` and `?prefix=`, the label as its text, the key in mono under it, the locale beside it, and a `Badge` reading `Valid` or the problem count (`1 problem` / `N problems`) — `variant="secondary"` for valid and `variant="destructive"` for not, with the word carrying the meaning so colour is never the sole carrier (§9.4).

Run: `npm test -w apps/dashboard -- test/components` and `npm run lint` — PASS.

- [ ] **Step 15: Relabel the types download, then commit**

`src/components/components/download-types-button.tsx` is the old file moved, with one addition inside the menu:

```tsx
              <DropdownMenuContent align="end">
                {/* Where the file goes, said where somebody about to download
                    it is looking: the generated types have a place in the
                    repository now (§7.1), and a download with no such
                    sentence is a file people put wherever. */}
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                  Saved as quillet/types.d.ts in your repository.
                </DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => download(false)}>
                  Download published types
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => download(true)}>
                  Download draft types
                </DropdownMenuItem>
              </DropdownMenuContent>
```

Delete `src/components/schemas/{schemas-table,download-types-button,validate-results}.tsx` and their tests under `test/schemas/`, whose assertions have moved to `test/components/`.

Run: `npm test -w apps/dashboard` and `npm run lint` — PASS.

```bash
git add apps/dashboard/src apps/dashboard/test
git commit -m "feat(dashboard): create, duplicate and delete components, and list their instances

New component writes the smallest component the builder can open; New instance
seeds from the component, so a required field does not make the first save a
refusal, and inherits the folder's binding where that binding is already this
component. A singleton has one instance and the library opens it rather than
offering more. Delete names which of the three things is using a component
before the attempt, and shows the API's own refusal with its referrers when a
count turns out to have been stale."
```

---

### Task 3: The builder

**Files:**
- Create: `src/routes/_app/p.$project/components/new.tsx`, `src/routes/_app/p.$project/components/$name.tsx`
- Create: `src/components/builder/{component-builder,component-settings,field-list,field-row,field-editor,option-list,component-picker,default-control,json-tab}.tsx`, `src/components/builder/use-builder-draft.ts`
- Modify: `src/components/editor/document-editor.tsx` (the one line over a `_schemas/` body)
- Delete: `src/components/schemas/new-schema-dialog.tsx` (its editor and problem list become `json-tab.tsx`)
- Test: `test/builder/{settings,field-list,field-editor,json-tab,save,tabs}.test.tsx`, `test/editor/schema-document-hint.test.tsx`

**Interfaces:**
- Consumes: everything Task 1 produces — `emitSchema`, `parseSchema`, `newField`, `newComponent`, `nameProblem`, `BUILDER_TYPES`, `OFFERS_DEFAULT`, `LEAF_ONLY`, the `MAX_*` bounds, `CODE_LANGUAGES`, `REASONS`; and Task 2's `componentLabel`.
- Produces: the routes `/p/$project/components/new` and `/p/$project/components/$name`, both validating `?env=` through the shell and `$name`'s own `?versions=` (a boolean, opening the versions sheet Task 5 builds).
- Produces: `useBuilderDraft({ slug, env, locale, name, initial })` → `{ component, setComponent, text, setText, tab, chooseTab, blocked, dirty, save, saving, banner, fields, doc, status }` — one draft behind both tabs, with `blocked: string | null` the §3.8 reason the Builder tab carries.
- Produces: `ComponentBuilder({ project, env, urlEnv, name, doc })` — the screen; `ComponentSettings`, `FieldList`, `FieldRow`, `FieldEditor`, `OptionList`, `ComponentPicker`, `DefaultControl`, `JsonTab`.
- Produces: `BUILDER_PANELS = { builder: 'component-builder', json: 'component-json' }`, so the tablist names panels that exist.
- Produces: `builderTabStorageKey(slug, env, name): string` = `quillet.builder.<slug>.<env>.<name>`.

- [ ] **Step 1: RED — the two tabs, and what disables the Builder one**

Create `apps/dashboard/test/builder/tabs.test.tsx`:

```tsx
const path = (name: string) => `/p/${fx.project.slug}/components/${name}`

it('opens on the builder, with the component’s name and versions in the header', async () => {
  await renderRoute(path('hero'))
  expect(await screen.findByRole('heading', { name: 'Hero', level: 1 })).toBeInTheDocument()
  expect(screen.getByText('hero')).toBeInTheDocument()
  expect(screen.getByRole('tab', { name: 'Builder' })).toHaveAttribute('aria-selected', 'true')
  expect(screen.getByRole('button', { name: 'History' })).toBeInTheDocument()
  expect(screen.getByText('Published v1')).toBeInTheDocument()
})

it('says the same thing in both tabs', async () => {
  const user = userEvent.setup()
  await renderRoute(path('hero'))
  await user.type(await screen.findByLabelText('Title'), '!')
  await user.click(screen.getByRole('tab', { name: 'JSON' }))
  expect(await screen.findByRole('textbox', { name: 'Component' })).toHaveTextContent('"Hero!"')
})

it('carries an edit made in JSON back into the builder', async () => {
  const user = userEvent.setup()
  await renderRoute(path('hero'))
  await user.click(await screen.findByRole('tab', { name: 'JSON' }))
  const editor = await screen.findByRole('textbox', { name: 'Component' })
  await user.click(editor)
  await user.keyboard('{Control>}a{/Control}')
  await user.paste('{"type":"object","title":"Renamed","properties":{"a":{"type":"string"}}}')
  await user.click(screen.getByRole('tab', { name: 'Builder' }))
  expect(await screen.findByLabelText('Title')).toHaveValue('Renamed')
  expect(screen.getByRole('listitem', { name: /^a/ })).toBeInTheDocument()
})

it('disables the Builder tab, naming the keyword and the field', async () => {
  state.documents.get('_schemas/hero@en-US')!.content = {
    type: 'object',
    title: 'Hero',
    properties: { headline: { type: 'string', examples: ['Hi'] } },
  }
  await renderRoute(path('hero'))
  const tab = await screen.findByRole('tab', { name: 'Builder' })
  expect(tab).toHaveAttribute('aria-disabled', 'true')
  expect(tab).toHaveAttribute(
    'aria-description',
    'This component uses `examples` on `headline`, which the builder has no control for. Edit it as JSON.',
  )
  expect(
    screen.getByText(
      'This component uses `examples` on `headline`, which the builder has no control for. Edit it as JSON.',
    ),
  ).toBeInTheDocument()
  expect(screen.getByRole('tab', { name: 'JSON' })).toHaveAttribute('aria-selected', 'true')
})

it('gives a form-uneditable component the §3.7 sentence, because the shape is the reason', async () => {
  state.documents.get('_schemas/hero@en-US')!.content = {
    type: 'object',
    properties: { a: { oneOf: [{ type: 'string' }] } },
  }
  await renderRoute(path('hero'))
  expect(await screen.findByText(REASONS.composition)).toBeInTheDocument()
})

it('forces JSON and says so while the text is not JSON', async () => {
  const user = userEvent.setup()
  await renderRoute(path('hero'))
  await user.click(await screen.findByRole('tab', { name: 'JSON' }))
  const editor = await screen.findByRole('textbox', { name: 'Component' })
  await user.click(editor)
  await user.keyboard('{Control>}a{/Control}')
  await user.paste('{ not json')
  expect(screen.getByRole('tab', { name: 'Builder' })).toHaveAttribute('aria-disabled', 'true')
  expect(screen.getByText('Fix the JSON first.')).toBeInTheDocument()
})

it('shows the Builder tab as loading while a referenced component is in flight', async () => {
  server.use(
    http.get('/api/v1/projects/:project/envs/:env/documents/_schemas/cta', () => new Promise(() => {})),
  )
  await renderRoute(path('hero'))
  const tab = await screen.findByRole('tab', { name: 'Builder' })
  expect(tab).not.toHaveAttribute('aria-disabled')
  expect(await screen.findByRole('status', { name: 'Loading the builder' })).toBeInTheDocument()
})

it('remembers the tab per project, environment and component', async () => {
  const user = userEvent.setup()
  await renderRoute(path('hero'))
  await user.click(await screen.findByRole('tab', { name: 'JSON' }))
  expect(window.localStorage.getItem(`quillet.builder.${fx.project.slug}.main.hero`)).toBe('json')
  await renderRoute(path('hero'))
  expect(await screen.findByRole('tab', { name: 'JSON' })).toHaveAttribute('aria-selected', 'true')
  // And not for the next component.
  await renderRoute(path('cta'))
  expect(await screen.findByRole('tab', { name: 'Builder' })).toHaveAttribute('aria-selected', 'true')
})
```

Run: `npm test -w apps/dashboard -- test/builder/tabs.test.tsx` — FAIL: there is no `$name` route.

- [ ] **Step 2: GREEN — the routes, the draft and the tablist**

`apps/dashboard/src/routes/_app/p.$project/components/$name.tsx`:

```tsx
import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { z } from 'zod'
import { useDocument } from '@/api/hooks/documents'
import { ComponentBuilder } from '@/components/builder/component-builder'
import { RouteStatusPage } from '@/components/states/route-status-page'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { SCHEMAS_SEGMENT } from '@/lib/key'

const shell = getRouteApi('/_app/p/$project')

/**
 * `versions` opens the history sheet (§6.7).
 *
 * A search parameter rather than component state, because the library's
 * Versions action is a *link*: a menu item that had to mount this screen and
 * then reach into it would be a click that navigates and a second that opens.
 */
const search = z.object({ versions: z.boolean().optional() })

export const Route = createFileRoute('/_app/p/$project/components/$name')({
  validateSearch: search,
  component: BuilderPage,
})

/**
 * One component, open in the builder (§3.1).
 *
 * The component *is* the document `_schemas/<name>`, so this screen is the
 * document editor's machinery — the draft, the publish controls, the history
 * sheet, the unsaved-changes guard — over a different pair of views. Fetched
 * through the same `documentQuery` every other reader uses, so the builder and
 * the ordinary editor opened on the same key are one cache entry.
 */
function BuilderPage() {
  const { project, env } = shell.useLoaderData()
  const { name } = Route.useParams()
  const doc = useDocument(project.slug, env.key, `${SCHEMAS_SEGMENT}/${name}`, project.defaultLocale)

  if (doc.isPending) {
    return (
      <RouteStatusPage>
        <LoadingState label="Loading the component" />
      </RouteStatusPage>
    )
  }
  if (doc.isError) {
    return (
      <RouteStatusPage>
        <ErrorState error={doc.error} onRetry={() => void doc.refetch()} />
      </RouteStatusPage>
    )
  }
  return <ComponentBuilder project={project} env={env} name={name} doc={doc.data} />
}
```

`new.tsx` is the same screen with no document: `<ComponentBuilder project={project} env={env} name={null} doc={null} />`, whose Name box is enabled and focused and whose Save is a create.

`src/components/builder/use-builder-draft.ts` — the one draft, and the decision §3.8 turns on:

```ts
/**
 * One draft, two views of it, and which of them may be shown.
 *
 * The builder holds a `BuilderComponent` and the JSON tab holds text; they are
 * the same draft because every crossing goes through the emitter and the
 * parser, which Task 1 proved are inverses. Builder → JSON serialises what the
 * builder holds; JSON → Builder parses the text, and is *refused* rather than
 * lossy when the text is outside the grammar — which is the whole of §3.8's
 * "the builder never rewrites a schema it did not open".
 *
 * The decision is made on **entering** the Builder tab and not continuously:
 * a person half-way through typing `{"type":"objec` in the JSON tab has a
 * blocked Builder tab for a keystroke and then does not, and a verdict that
 * flickered would be a sentence appearing and vanishing under their hands.
 */
export function useBuilderDraft({ slug, env, locale, name, doc }: Options): BuilderDraft {
  // The text is the authority while the JSON tab is open, and the model is the
  // authority while the Builder tab is. One `source` says which, so nothing has
  // to guess which of two states is stale.
  const [source, setSource] = useState<'model' | 'text'>('model')
  const [component, setComponent] = useState<BuilderComponent>(() => initialComponent(doc))
  const [text, setText] = useState(() => JSON.stringify(doc?.content ?? {}, null, 2))
  …
}
```

The crossings, which are the load-bearing half:

```ts
  /** Builder → JSON: what the builder holds, serialised. */
  const toJson = useCallback(() => {
    if (source === 'model') setText(JSON.stringify(emitSchema(component), null, 2))
    setSource('text')
  }, [source, component])

  /**
   * JSON → Builder: the text parsed, or a refusal with the reason to show.
   *
   * The parse result is held rather than recomputed on render, because it is
   * what the tab's `aria-disabled` and its sentence are, and re-deriving it
   * from text somebody is typing would make both of them flicker.
   */
  const toBuilder = useCallback(() => {
    if (source === 'text') {
      let parsed: unknown
      try {
        parsed = JSON.parse(text)
      } catch {
        setBlocked(FIX_THE_JSON)
        return false
      }
      const result = parseSchema(parsed)
      if (!result.buildable) {
        setBlocked(result.reason)
        return false
      }
      setComponent(result.component)
    }
    setBlocked(null)
    setSource('model')
    return true
  }, [source, text])
```

`blocked` is computed for the *current* text whenever the JSON tab is the source, so the tab can be disabled before it is pressed — through one `useMemo` over `text` that runs the same two steps and throws nothing away:

```ts
  /**
   * Why the Builder tab cannot be entered, for the text as it stands.
   *
   * Derived rather than only set on a crossing, because the tab has to *say*
   * why before it is pressed (§9.4: the reason is the control's description,
   * not a surprise after the click). Cheap enough for a keystroke: a parse and
   * a walk of a schema somebody is typing by hand.
   *
   * `null` for a closure still in flight, which is the third answer (§3.8): a
   * component whose embedded component has not arrived shows the Builder tab
   * as *loading*, never as disabled — a verdict about a body still on its way
   * would blame the schema for a round trip.
   */
  const blocked = useMemo(() => {
    if (source === 'model') return null
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      return FIX_THE_JSON
    }
    const result = parseSchema(parsed)
    return result.buildable ? null : result.reason
  }, [source, text])
```

Save is `usePutDocument` with the body `source === 'model' ? emitSchema(component) : JSON.parse(text)` and the document `title` set from the body's root `title` — §2.1's rule, so the tree, the listings and the pickers say what the file says:

```ts
    await put.mutateAsync({
      key: `${SCHEMAS_SEGMENT}/${name}`,
      locale,
      body: { type: 'json', content: body },
      // The document's title *is* the component's title (§2.1). Copied on
      // every save rather than asked for twice: the tree, the library and
      // every picker read document titles, and a component whose file says
      // "Hero block" should not be called "Hero" anywhere.
      title: typeof body.title === 'string' && body.title !== '' ? body.title : null,
      message,
      ifMatch: doc?.contentHash ?? null,
    })
```

`src/components/builder/component-builder.tsx` is the screen: the header (`componentLabel`, the name in mono, `PublishControls`, `HistorySheet`), the tablist, and the panel. The tablist is `view-toggle.tsx`'s pattern with two different labels, so it is a second component rather than a prop on the first — the document editor's toggle is about a *document body* and this one is about a *component*, and one component with two vocabularies is how a sentence ends up in the wrong place:

```tsx
/** The two panels the Builder/JSON tabs control. */
export const BUILDER_PANELS = { builder: 'component-builder', json: 'component-json' } as const
export const BUILDER_TABS = [
  { value: 'builder', label: 'Builder' },
  { value: 'json', label: 'JSON' },
] as const
```

with the same roving `tabIndex`, the same `aria-disabled` + `aria-description` on the blocked tab, and the same sentence rendered beside the list. `UnsavedGuard` wraps the screen with the draft's `dirty`.

`src/components/editor/document-editor.tsx` gains one line above the body, for a `_schemas/` document opened the ordinary way:

```tsx
      {isSchemaKey(doc.key) ? (
        // A schema document *is* a component, and the builder is where a
        // person edits one (§3.1). The ordinary editor still opens — the
        // metadata, the history and the publish controls are all here, and a
        // hand-written body is exactly what the JSON view is for — so this is
        // a link rather than a redirect.
        <p className="text-sm text-muted-foreground">
          This document is a component.{' '}
          <Link
            to="/p/$project/components/$name"
            params={{ project: slug, name: doc.key.slice(SCHEMAS_PREFIX.length) }}
            search={{ env: urlEnv }}
            className="rounded-sm underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Open it in the builder.
          </Link>
        </p>
      ) : null}
```

Run: `npm test -w apps/dashboard -- test/builder/tabs.test.tsx test/editor` — PASS.

- [ ] **Step 3: RED — the component settings**

Create `apps/dashboard/test/builder/settings.test.tsx`:

```tsx
it('offers the five settings, with the name disabled on an existing component', async () => {
  await renderRoute(`/p/${fx.project.slug}/components/hero`)
  expect(await screen.findByLabelText('Name')).toBeDisabled()
  expect(screen.getByLabelText('Title')).toHaveValue('Hero')
  expect(screen.getByLabelText('Description')).toBeInTheDocument()
  expect(screen.getByRole('combobox', { name: 'Preview field' })).toBeInTheDocument()
  expect(screen.getByRole('checkbox', { name: 'Singleton' })).not.toBeChecked()
  expect(
    screen.getByText(
      'One instance, at `_singletons/hero`. The library opens it instead of creating instances.',
    ),
  ).toBeInTheDocument()
})

it('offers only the text fields as a preview, None first', async () => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components/hero`)
  await user.click(await screen.findByRole('combobox', { name: 'Preview field' }))
  const options = screen.getAllByRole('option').map((option) => option.textContent)
  // `headline` and `sku` are strings; `image` is media and `cta` a component.
  expect(options).toEqual(['None', 'headline', 'sku'])
})

it('writes the title into both the body and the document title', async () => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components/hero`)
  const title = await screen.findByLabelText('Title')
  await user.clear(title)
  await user.type(title, 'Hero block')
  await user.click(screen.getByRole('button', { name: 'Save' }))

  await waitFor(() => {
    const saved = state.documents.get('_schemas/hero@en-US')!
    expect((saved.content as { title: string }).title).toBe('Hero block')
    expect(saved.title).toBe('Hero block')
  })
})

it('says how long a title and a description may be', async () => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components/hero`)
  await user.clear(await screen.findByLabelText('Title'))
  await user.paste('x'.repeat(81))
  expect(screen.getByText('Use at most 80 characters.')).toBeInTheDocument()

  await user.click(screen.getByLabelText('Description'))
  await user.paste('y'.repeat(501))
  expect(screen.getByText('Use at most 500 characters.')).toBeInTheDocument()
})

it('puts the server’s refusal of a preview field under that control', async () => {
  server.use(
    http.put('/api/v1/projects/:project/envs/:env/documents/*', () =>
      HttpResponse.json(
        {
          error: 'validation_failed',
          message: 'Could not save the document.',
          fields: { 'content.x-quillet.preview': 'The preview field must be a text field.' },
        },
        { status: 422 },
      ),
    ),
  )
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components/hero`)
  await user.click(await screen.findByRole('button', { name: 'Save' }))
  const control = screen.getByRole('combobox', { name: 'Preview field' })
  expect(await screen.findByText('The preview field must be a text field.')).toBeInTheDocument()
  expect(control).toHaveAttribute('aria-invalid', 'true')
})
```

Run it — FAIL.

- [ ] **Step 4: GREEN — the component settings**

`src/components/builder/component-settings.tsx` — five `FieldLayout`s over the draft, and the two rules worth stating:

```tsx
/**
 * A component's own settings (§3.2).
 *
 * `Name` is disabled once the component exists. A rename is a different
 * operation with a different guard — every instance, every embedding component
 * and the generated types name it — and an editable box here would be a
 * rename that looked like a typo correction.
 *
 * `Preview field` offers the current *text* fields and nothing else, because
 * that is what §8.1 accepts: a select over the fields that exist is how
 * somebody picks one without learning that the rule is `type: string`.
 */
export function ComponentSettings({ component, onChange, name, problems }: Props) {
  const textFields = component.fields.filter(
    (field) => field.type === 'text' || field.type === 'longtext' || field.type === 'markdown',
  )
  …
}
```

The singleton checkbox carries its consequence under it rather than beside it, because the consequence is the thing somebody needs before ticking it:

```tsx
      <FieldLayout
        label="Singleton"
        help={`One instance, at \`_singletons/${name ?? '<name>'}\`. The library opens it instead of creating instances.`}
        error={problems.get('x-quillet.singleton')}
      >
        {(wiring) => (
          <div className="flex">
            <Checkbox
              {...wiring}
              checked={component.singleton}
              onCheckedChange={(checked) => onChange({ ...component, singleton: checked === true })}
            />
          </div>
        )}
      </FieldLayout>
```

The client-side rules are the sentences of §3.2 shown under the control as somebody types, and Save stays enabled — the server is the authority (ruling R10), and its 422 replaces the browser's opinion path by path through the `problems` map §3.9 defines:

```tsx
/**
 * Where a 422's path goes, which is the whole of §3.9.
 *
 * The API keys a body refusal `content.<path>`, and the builder's controls are
 * named by the same paths — so placing one is a lookup rather than a mapping
 * table, and a path with no control is the one case that needs a home: it is
 * reachable only through the JSON tab, so it goes in the Banner as
 * `path — message` and the person is sent to the text that has it.
 */
export function placeBuilderProblems(
  fields: Record<string, string>,
  component: BuilderComponent,
): { byPath: Map<string, string>; unplaced: Problem[] } { … }
```

The paths it places: `content.properties.<name>.<keyword>` under that field's control, `content.properties.<name>.x-quillet.language` under Language, `content.x-quillet.order` under the field list, `content.x-quillet.preview` and `.singleton` under their controls, `content.properties.<name>.$ref` and `content.properties.<name>.items.oneOf.<n>.$ref` under the Component or Block list target, and `key` / `title` under theirs.

Run: `npm test -w apps/dashboard -- test/builder/settings.test.tsx` — PASS.

- [ ] **Step 5: RED — the field list: add, remove, reorder, and its bounds**

Create `apps/dashboard/test/builder/field-list.test.tsx`:

```tsx
it('adds a field as an expanded row with the name box focused', async () => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components/cta`)
  await user.click(await screen.findByRole('button', { name: 'Add field' }))
  const rows = screen.getAllByRole('listitem')
  const added = rows[rows.length - 1]
  expect(within(added).getByLabelText('Name')).toHaveFocus()
})

it('removes an empty row without asking', async () => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components/cta`)
  await user.click(await screen.findByRole('button', { name: 'Add field' }))
  const rows = screen.getAllByRole('listitem')
  await user.click(within(rows[rows.length - 1]).getByRole('button', { name: 'Remove' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getAllByRole('listitem')).toHaveLength(rows.length - 1)
})

it('names the field and counts its instances when confirming a removal', async () => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components/hero`)
  const row = await screen.findByRole('listitem', { name: /^headline/ })
  await user.click(within(row).getByRole('button', { name: 'Remove headline' }))
  const dialog = screen.getByRole('dialog', { name: 'Remove the field `headline`?' })
  expect(
    within(dialog).getByText(
      '1 instance has this field. They keep it until they are saved; a save will then refuse the unknown field.',
    ),
  ).toBeInTheDocument()
})

it('says instances keep the field when the count is unknown', async () => {
  server.use(
    http.get('/api/v1/projects/:project/envs/:env/schemas', () =>
      HttpResponse.json({ error: 'internal', message: 'Something went wrong.' }, { status: 500 }),
    ),
  )
  …
  expect(
    within(dialog).getByText(
      'Instances that have this field keep it until they are saved; a save will then refuse the unknown field.',
    ),
  ).toBeInTheDocument()
})

it('moves a row with Alt and an arrow, announces it, and keeps the handle focused', async () => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components/hero`)
  const list = await screen.findByRole('list', { name: 'Fields' })
  const handle = within(within(list).getByRole('listitem', { name: /^image/ })).getByRole(
    'button',
    { name: 'Move image' },
  )
  handle.focus()
  await user.keyboard('{Alt>}{ArrowUp}{/Alt}')

  expect(
    within(list).getAllByRole('listitem').map((row) => row.getAttribute('aria-label')),
  ).toEqual([
    expect.stringMatching(/^image/),
    expect.stringMatching(/^headline/),
    expect.stringMatching(/^cta/),
    expect.stringMatching(/^sku/),
  ])
  expect(screen.getByText('image moved to position 1 of 4.')).toBeInTheDocument()
  expect(
    within(within(list).getByRole('listitem', { name: /^image/ })).getByRole('button', {
      name: 'Move image',
    }),
  ).toHaveFocus()
})

it('does nothing at the ends of the list', async () => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components/hero`)
  const list = await screen.findByRole('list', { name: 'Fields' })
  const first = within(within(list).getByRole('listitem', { name: /^headline/ })).getByRole(
    'button',
    { name: 'Move headline' },
  )
  first.focus()
  await user.keyboard('{Alt>}{ArrowUp}{/Alt}')
  expect(within(list).getAllByRole('listitem')[0]).toHaveAttribute(
    'aria-label',
    expect.stringMatching(/^headline/),
  )
})

it('says how the handle works', async () => {
  await renderRoute(`/p/${fx.project.slug}/components/hero`)
  const handle = await screen.findByRole('button', { name: 'Move headline' })
  const hint = document.getElementById(handle.getAttribute('aria-describedby')!)
  expect(hint).toHaveTextContent('Alt+Up and Alt+Down move this field; drag it with a pointer.')
})

it('reorders with a pointer drag too', async () => {
  await renderRoute(`/p/${fx.project.slug}/components/hero`)
  const list = await screen.findByRole('list', { name: 'Fields' })
  const rows = within(list).getAllByRole('listitem')
  const data = new DataTransfer()
  fireEvent.dragStart(rows[1], { dataTransfer: data })
  fireEvent.dragOver(rows[0], { dataTransfer: data })
  expect(rows[0]).toHaveAttribute('data-drop-position', 'before')
  fireEvent.drop(rows[0], { dataTransfer: data })
  expect(within(list).getAllByRole('listitem')[0]).toHaveAttribute(
    'aria-label',
    expect.stringMatching(/^image/),
  )
})

it('refuses to drag a sub-field out of its group', async () => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components/cta`)
  // A group with two sub-fields, built through the editor in this test's setup.
  …
  const data = new DataTransfer()
  fireEvent.dragStart(subRows[0], { dataTransfer: data })
  fireEvent.dragOver(rootRows[0], { dataTransfer: data })
  expect(rootRows[0]).not.toHaveAttribute('data-drop-position')
})

it('stops at 100 root fields and says so', async () => {
  // A component already at the bound.
  state.documents.get('_schemas/cta@en-US')!.content = manyFields(100)
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components/cta`)
  const add = await screen.findByRole('button', { name: 'Add field' })
  expect(add).toHaveAttribute('aria-disabled', 'true')
  expect(screen.getByText('This component has the most fields the builder supports.')).toBeInTheDocument()
})

it('stops at 50 fields in a group', async () => {
  …
  expect(
    within(group).getByText('This group has the most fields the builder supports.'),
  ).toBeInTheDocument()
})

it('shows a row collapsed with its type and badges', async () => {
  await renderRoute(`/p/${fx.project.slug}/components/hero`)
  const row = await screen.findByRole('listitem', { name: /^headline/ })
  expect(within(row).getByText('Text')).toBeInTheDocument()
  expect(within(row).getByText('Required')).toBeInTheDocument()
  const shared = screen.getByRole('listitem', { name: /^sku/ })
  expect(within(shared).getByText('Not translated')).toBeInTheDocument()
})
```

Run: `npm test -w apps/dashboard -- test/builder/field-list.test.tsx` — FAIL.

- [ ] **Step 6: GREEN — the field list**

`src/components/builder/field-list.tsx`. The reorder is `array-field.tsx`'s model, lifted without change — same keys, same announcement, same refocus — because a second reorder model in the same dashboard is a second thing to learn:

```tsx
/**
 * The component's fields, in the order they will be drawn (§3.3).
 *
 * An `<ol>` because the order is content (§2.2) rather than presentation: it is
 * written into `x-quillet.order`, it is what the form view sorts by, and a
 * screen reader announcing "3 of 7" is announcing a fact.
 *
 * **Keyboard first.** Alt+ArrowUp and Alt+ArrowDown move the focused row one
 * place, exactly as `schema-form/array-field.tsx` moves a chip — the same keys,
 * the same polite announcement, the same refocus of the moved row's handle
 * after the re-render, because focus left on the row that *used* to be there
 * would move a different field on the next keypress.
 *
 * **Pointer dragging is an addition**, built on the browser's own events: a
 * list of a few dozen rows moved within one list needs nothing a library adds,
 * and every library brings a keyboard model of its own to reconcile with the
 * one the dashboard already has.
 */
export function FieldList({ fields, onChange, bound, groupOf, instances }: FieldListProps) {
  const [announcement, setAnnouncement] = useState('')
  const [dropAt, setDropAt] = useState<{ index: number; position: 'before' | 'after' } | null>(null)
  // Which row's handle should take focus once the list has re-rendered in its
  // new order. A ref and not state, because nothing renders differently for it.
  const refocus = useRef<number | null>(null)
  const handles = useRef<(HTMLButtonElement | null)[]>([])

  useEffect(() => {
    if (refocus.current === null) return
    handles.current[refocus.current]?.focus()
    refocus.current = null
  })

  function move(at: number, to: number): void {
    if (to < 0 || to >= fields.length) return
    const next = [...fields]
    const [moved] = next.splice(at, 1)
    next.splice(to, 0, moved)
    onChange(next)
    setAnnouncement(`${moved.name || 'The new field'} moved to position ${to + 1} of ${next.length}.`)
    refocus.current = to
  }
  …
}
```

The drag half, and the one rule that keeps a group closed:

```tsx
  /**
   * Where a drag would land, or nothing.
   *
   * `dragstart` carries the row's index in the list's own dataset rather than
   * in `dataTransfer` alone, because a drag that began in *another* list — a
   * group's sub-fields, or another component's builder in a second tab — must
   * not be accepted here: a sub-field dragged to the root would change what
   * object it belongs to, which is a different operation from reordering
   * (§3.3: a row cannot be dragged across the group boundary).
   */
  function onDragOver(event: React.DragEvent, index: number): void {
    const from = event.dataTransfer.getData('application/x-quillet-field')
    if (from === '' || from.split(':')[0] !== listId) return
    event.preventDefault()
    const box = event.currentTarget.getBoundingClientRect()
    setDropAt({ index, position: event.clientY < box.top + box.height / 2 ? 'before' : 'after' })
  }
```

and the live region, always mounted, never conditional — a region that appears at the same moment as its text announces nothing:

```tsx
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
```

`Add field` is `aria-disabled` at the bound with the sentence beside it:

```tsx
/** What to say instead of adding another field (§3.3). */
const AT_ROOT_BOUND = 'This component has the most fields the builder supports.'
const AT_GROUP_BOUND = 'This group has the most fields the builder supports.'
```

`src/components/builder/field-row.tsx` — the collapsed line and the expansion:

```tsx
/**
 * One field, collapsed to a line and expanded in place (§3.3).
 *
 * In place rather than in a dialog: a field is read against its neighbours —
 * is this the third one, is it the one after the image — and a modal over the
 * list hides exactly the context that makes the answer obvious.
 *
 * The row's accessible name is the field's own name followed by its type, so a
 * list of forty rows is forty distinguishable rows; the badges and the buttons
 * are not part of it, or every row would announce "Required Edit Remove" too.
 */
export function FieldRow({ field, index, total, … }: FieldRowProps) {
  const label = field.label || field.name || 'New field'
  return (
    <li
      aria-label={`${field.name || 'New field'}, ${typeLabel(field.type)}`}
      draggable={!expanded}
      data-drop-position={dropPosition}
      onKeyDown={(event) => {
        if (!event.altKey) return
        if (event.key === 'ArrowUp') {
          event.preventDefault()
          onMove(index, index - 1)
        } else if (event.key === 'ArrowDown') {
          event.preventDefault()
          onMove(index, index + 1)
        }
      }}
      …
    >
```

The handle, its hint and the two badges:

```tsx
        <button
          type="button"
          ref={handleRef}
          aria-label={`Move ${field.name || 'the new field'}`}
          aria-describedby={hintId}
          className="…"
        >
          <GripVertical aria-hidden="true" className="size-4" />
        </button>
        {/* One hint for the whole list, pointed at by every handle: forty
            copies of the same sentence in the accessibility tree is forty
            things to walk past. */}
        …
        {field.required ? <Badge variant="secondary">Required</Badge> : null}
        {field.translatable ? null : <Badge variant="outline">Not translated</Badge>}
```

Remove asks nothing while the row is still empty (no name and nothing set) and otherwise confirms with the field named and the instance count carried:

```tsx
/**
 * What a removal costs, said with the number the library already knows (§3.3).
 *
 * **Instances are not migrated.** A removal changes what a save will accept,
 * not what is stored — so every instance keeps the field until somebody saves
 * it, and that save is the one that refuses it. The count comes from the
 * library row; where the listing has not arrived or failed, the sentence drops
 * the number rather than guessing at it.
 */
export function removalWarning(instances: number | null): string {
  const tail = 'keep it until they are saved; a save will then refuse the unknown field.'
  if (instances === null) return `Instances that have this field ${tail}`
  const subject = instances === 1 ? '1 instance has this field. They' : `${instances} instances have this field. They`
  return `${subject} ${tail}`
}
```

Run: `npm test -w apps/dashboard -- test/builder/field-list.test.tsx` — PASS.

- [ ] **Step 7: RED — a field's settings, per type**

Create `apps/dashboard/test/builder/field-editor.test.tsx`:

```tsx
async function openField(name: string) {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components/hero`)
  const row = await screen.findByRole('listitem', { name: new RegExp(`^${name}`) })
  await user.click(within(row).getByRole('button', { name: `Edit ${name}` }))
  return { user, row }
}

it('offers the six settings every field has', async () => {
  const { row } = await openField('headline')
  expect(within(row).getByLabelText('Name')).toHaveValue('headline')
  expect(within(row).getByLabelText('Label')).toBeInTheDocument()
  expect(within(row).getByLabelText('Help')).toBeInTheDocument()
  expect(within(row).getByRole('combobox', { name: 'Type' })).toBeInTheDocument()
  expect(within(row).getByRole('checkbox', { name: 'Required' })).toBeChecked()
  expect(within(row).getByRole('checkbox', { name: 'Translatable' })).toBeChecked()
})

it('groups the type select as §3.4 groups it', async () => {
  const { user, row } = await openField('headline')
  await user.click(within(row).getByRole('combobox', { name: 'Type' }))
  for (const group of ['Text', 'Values', 'Media', 'Links', 'Structure']) {
    expect(screen.getByRole('group', { name: group })).toBeInTheDocument()
  }
  expect(screen.getByRole('option', { name: 'Block list' })).toBeInTheDocument()
})

it.each([
  ['Headline', 'Use letters, numbers and underscores, starting with a letter.'],
  ['_component', '`_component` is reserved.'],
  ['image', 'Another field is already called `image`.'],
])('refuses the name %s under the box', async (name, message) => {
  const { user, row } = await openField('headline')
  const box = within(row).getByLabelText('Name')
  await user.clear(box)
  await user.type(box, name)
  expect(within(row).getByText(message)).toBeInTheDocument()
})

it('keeps what carries over when the type changes, and drops what does not', async () => {
  const { user, row } = await openField('headline')
  await user.type(within(row).getByLabelText('Label'), 'Headline')
  await user.type(within(row).getByLabelText('Max length'), '80')
  await user.click(within(row).getByRole('combobox', { name: 'Type' }))
  await user.click(screen.getByRole('option', { name: 'Select' }))

  expect(within(row).getByLabelText('Label')).toHaveValue('Headline')
  expect(within(row).getByRole('checkbox', { name: 'Required' })).toBeChecked()
  expect(within(row).queryByLabelText('Max length')).toBeNull()
  expect(within(row).getByRole('button', { name: 'Add option' })).toBeInTheDocument()
})

it.each([
  ['Text', ['Min length', 'Max length', 'Default']],
  ['Long text', ['Min length', 'Max length', 'Default']],
  ['Rich text', ['Max length']],
  ['Code', ['Language', 'Max length', 'Default']],
  ['Number', ['Minimum', 'Maximum', 'Default']],
  ['Boolean', ['Default']],
  ['Date', ['Default']],
  ['URL', ['Default']],
  ['Image', ['Accept', 'Largest file (MB)']],
  ['Link', []],
  ['Reference', ['Target']],
  ['List', ['Items', 'Minimum items', 'Maximum items', 'Values must be different', 'Default']],
  ['Component', ['Target']],
  ['Block list', ['Allowed components', 'Minimum items', 'Maximum items']],
])('offers %s exactly its own settings', async (type, expected) => { … })

it('offers no default for media, links, references, groups, components or block lists', async () => {
  for (const type of ['Image', 'Video', 'File', 'Link', 'Reference', 'Group', 'Component', 'Block list']) {
    …
    expect(within(row).queryByLabelText('Default')).toBeNull()
  }
})

it('offers the thirteen languages and nothing else', async () => {
  const { user, row } = await openField('headline')
  await user.click(within(row).getByRole('combobox', { name: 'Type' }))
  await user.click(screen.getByRole('option', { name: 'Code' }))
  await user.click(within(row).getByRole('combobox', { name: 'Language' }))
  expect(screen.getAllByRole('option')).toHaveLength(13)
  expect(screen.getByRole('option', { name: 'shell' })).toBeInTheDocument()
})

it('refuses a minimum above the maximum, on the minimum', async () => {
  const { user, row } = await openField('headline')
  await user.type(within(row).getByLabelText('Max length'), '10')
  await user.type(within(row).getByLabelText('Min length'), '20')
  expect(within(row).getByText('Use a minimum no greater than the maximum.')).toBeInTheDocument()
  expect(within(row).getByLabelText('Min length')).toHaveAttribute('aria-invalid', 'true')
})

it('refuses a default outside the field’s own rules', async () => {
  const { user, row } = await openField('headline')
  await user.type(within(row).getByLabelText('Max length'), '3')
  await user.type(within(row).getByLabelText('Default'), 'toolong')
  expect(within(row).getByText("The default must satisfy the field's own rules.")).toBeInTheDocument()
})

it('uses the field’s own control for its default', async () => {
  const { user, row } = await openField('headline')
  await user.click(within(row).getByRole('combobox', { name: 'Type' }))
  await user.click(screen.getByRole('option', { name: 'Boolean' }))
  expect(within(row).getByRole('checkbox', { name: 'Default' })).toBeInTheDocument()

  await user.click(within(row).getByRole('combobox', { name: 'Type' }))
  await user.click(screen.getByRole('option', { name: 'Date' }))
  expect(within(row).getByLabelText('Default')).toHaveAttribute('type', 'date')
})

it('manages a select’s options: add, remove, reorder, and the two refusals', async () => {
  const { user, row } = await openField('headline')
  await user.click(within(row).getByRole('combobox', { name: 'Type' }))
  await user.click(screen.getByRole('option', { name: 'Select' }))
  expect(within(row).getByText('Add at least one option.')).toBeInTheDocument()

  await user.type(within(row).getByLabelText('Option'), 'a')
  await user.click(within(row).getByRole('button', { name: 'Add option' }))
  await user.type(within(row).getByLabelText('Option'), 'a')
  await user.click(within(row).getByRole('button', { name: 'Add option' }))
  expect(within(row).getByText('Options must be different: `a` is repeated.')).toBeInTheDocument()

  const chip = within(row).getByRole('button', { name: 'Move a' })
  chip.focus()
  await user.keyboard('{Alt>}{ArrowDown}{/Alt}')
  expect(within(row).getByText('a moved to position 2 of 2.')).toBeInTheDocument()
})

it('offers the library as a component target, this component excluded', async () => {
  const { user, row } = await openField('headline')
  await user.click(within(row).getByRole('combobox', { name: 'Type' }))
  await user.click(screen.getByRole('option', { name: 'Component' }))
  await user.click(within(row).getByRole('combobox', { name: 'Target' }))
  const options = screen.getAllByRole('option').map((option) => option.textContent)
  expect(options).toContain('CTA')
  expect(options).not.toContain('Hero')
})

it('offers this component as a reference target, and Any component first', async () => {
  …
  expect(options[0]).toBe('Any component')
  expect(options).toContain('Hero')
})

it('takes up to twenty allowed components for a block list', async () => {
  …
  expect(within(row).getByText('Choose at least one component.')).toBeInTheDocument()
})

it('says a block’s translatable flag is inert', async () => {
  const { user, row } = await openField('headline')
  await user.click(within(row).getByRole('combobox', { name: 'Type' }))
  await user.click(screen.getByRole('option', { name: 'Block list' }))
  expect(within(row).queryByRole('checkbox', { name: 'Translatable' })).toBeNull()

  // And inside one, it is shown with the reason it does nothing.
  …
  expect(screen.getByText('Inside a block list, blocks are translated whole.')).toBeInTheDocument()
})

it('offers a group only leaf types for its own fields', async () => {
  const { user, row } = await openField('headline')
  await user.click(within(row).getByRole('combobox', { name: 'Type' }))
  await user.click(screen.getByRole('option', { name: 'Group' }))
  await user.click(within(row).getByRole('button', { name: 'Add field' }))
  const sub = within(row).getAllByRole('listitem').at(-1)!
  await user.click(within(sub).getByRole('combobox', { name: 'Type' }))
  for (const absent of ['Group', 'Component', 'Block list']) {
    expect(screen.queryByRole('option', { name: absent })).toBeNull()
  }
})

it('puts the server’s refusal of a field under that field’s control', async () => {
  server.use(
    http.put('/api/v1/projects/:project/envs/:env/documents/*', () =>
      HttpResponse.json(
        {
          error: 'validation_failed',
          message: 'Could not save the document.',
          fields: {
            'content.properties.headline.maxLength': 'Must be an integer.',
            'content.properties.cta.$ref': '`hero` would contain itself through `cta`.',
          },
        },
        { status: 422 },
      ),
    ),
  )
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components/hero`)
  await user.click(await screen.findByRole('button', { name: 'Save' }))
  const headline = await screen.findByRole('listitem', { name: /^headline/ })
  expect(within(headline).getByText('Must be an integer.')).toBeInTheDocument()
  const cta = screen.getByRole('listitem', { name: /^cta/ })
  expect(within(cta).getByText('`hero` would contain itself through `cta`.')).toBeInTheDocument()
  expect(within(cta).getByRole('combobox', { name: 'Target' })).toHaveAttribute('aria-invalid', 'true')
})

it('puts a path with no control in the banner', async () => {
  server.use(
    http.put('/api/v1/projects/:project/envs/:env/documents/*', () =>
      HttpResponse.json(
        {
          error: 'validation_failed',
          message: 'Could not save the document.',
          fields: { 'content.$defs.thing': 'Unknown keyword `$defs`.' },
        },
        { status: 422 },
      ),
    ),
  )
  …
  expect(await screen.findByText('$defs.thing — Unknown keyword `$defs`.')).toBeInTheDocument()
})
```

Run: `npm test -w apps/dashboard -- test/builder/field-editor.test.tsx` — FAIL.

- [ ] **Step 8: GREEN — the field editor**

`src/components/builder/field-editor.tsx` — one `FieldLayout` per setting, and the two tables that decide which ones appear:

```tsx
/**
 * A field's settings, in §3.4's order and §3.5's per-type shape.
 *
 * The type select is the pivot: changing it keeps name, label, help, required
 * and translatable — the five facts that are about the *field* rather than
 * about its type — and drops everything that does not carry over, because a
 * `maxLength` left behind on a field that is now a Boolean is a keyword the
 * emitter would have to decide whether to write.
 *
 * Translatable is shown for every type except Component and Block list, where
 * the embedded component's own flags apply, and is inert inside a block list —
 * where it is still shown, with the sentence that says why (§3.4), because a
 * checkbox that silently does nothing is worse than one that explains itself.
 */
export function FieldEditor({ field, siblings, inBlockList, depth, library, problems, onChange }: Props) { … }

/**
 * What a type change keeps.
 *
 * A fresh field with the five carried facts copied over, rather than the old
 * field with keys deleted: the second is a list of what to remove, which grows
 * silently wrong every time a type gains a setting.
 */
function retype(field: BuilderField, type: BuilderType): BuilderField {
  const { id, name, label, help, required, translatable } = field
  return { ...newField(), id, name, label, help, required, translatable, type }
}
```

The min/max rule, stated once and shown on the minimum, which is the control somebody just typed in:

```tsx
/** What to say on a minimum that exceeds its maximum (§3.4). */
const MIN_OVER_MAX = 'Use a minimum no greater than the maximum.'

function boundsProblem(min: number | undefined, max: number | undefined): string | null {
  return min !== undefined && max !== undefined && min > max ? MIN_OVER_MAX : null
}
```

`src/components/builder/default-control.tsx` — the field's own control standing in for its default, which is what makes a default always a value the field accepts (§3.6):

```tsx
/**
 * A field's default, drawn with the field's own control (§3.6).
 *
 * The same control and not a text box, because a default typed as text is a
 * default that can be the wrong *type*: `"3"` for a Number, `"yes"` for a
 * Boolean. Drawing the real control makes the whole class impossible, and what
 * is left — a value inside the type and outside the constraints — is what the
 * one check below is for, and what the API refuses again (§8.1).
 */
export function DefaultControl({ field, onChange, error }: DefaultControlProps) { … }

/**
 * Whether the default satisfies the field's own rules, which is the one thing
 * the control cannot prevent by being the right control.
 *
 * Through the emitter and the same validator the form view uses, rather than a
 * second reading of `minLength` and friends: the field's schema is exactly
 * what `emitField` writes, so checking a default against it is checking it
 * against what the server will check it against.
 */
export function defaultProblem(field: BuilderField, validate: ValidateModule | null): string | null {
  if (field.default === undefined || validate === null) return null
  const compiled = validate.compileSchema(emitField(field))
  return validate.validate(compiled, field.default).length === 0
    ? null
    : "The default must satisfy the field's own rules."
}
```

`src/components/builder/option-list.tsx` — the Select field's options as a keyboard-reorderable chip list, which is `array-field.tsx`'s chips with two refusals of its own:

```tsx
const NO_OPTIONS = 'Add at least one option.'
const repeated = (option: string) => `Options must be different: \`${option}\` is repeated.`
```

`src/components/builder/component-picker.tsx` — the library as a select (Component, Reference) and as chips (Block list):

```tsx
/**
 * Which component a field points at, or which a block may be (§3.5).
 *
 * Three different questions with one list behind them, and three different
 * exclusions: a **Component** target excludes this component, because embedding
 * yourself has no bottom (§4.3); a **Reference** target includes it, because a
 * pointer does and delivery cuts the depth; a **Block list** excludes it for
 * the same reason a Component target does, and takes up to twenty.
 *
 * Labelled by `componentLabel` — the title where there is one — because that is
 * the name on every other screen, with the component's own name in mono beside
 * it so the JSON tab and this select are recognisably about the same thing.
 */
export function ComponentPicker({ purpose, value, onChange, library, self, … }: Props) { … }

/** What the Reference target's first option says (§3.5). */
const ANY = 'Any component'
```

Run: `npm test -w apps/dashboard -- test/builder/field-editor.test.tsx` — PASS.

- [ ] **Step 9: RED — the JSON tab**

Create `apps/dashboard/test/builder/json-tab.test.tsx`:

```tsx
it('says what the text is and who has the final word', async () => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components/hero`)
  await user.click(await screen.findByRole('tab', { name: 'JSON' }))
  expect(
    await screen.findByText(
      "This is the component's JSON Schema, which is what the API stores and the CLI pulls.",
    ),
  ).toBeInTheDocument()
})

it('checks the text against the meta-schema as somebody types, and marks it', async () => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components/hero`)
  await user.click(await screen.findByRole('tab', { name: 'JSON' }))
  const editor = await screen.findByRole('textbox', { name: 'Component' })
  await user.click(editor)
  await user.keyboard('{Control>}a{/Control}')
  await user.paste('{"type":"object","properties":{"a":{"type":"strng"}}}')

  const problems = await screen.findByRole('region', { name: 'Problems' })
  expect(within(problems).getByText(/properties\.a\.type/)).toBeInTheDocument()
  expect(document.querySelector('.cm-lintRange')).not.toBeNull()
})

it('puts the cursor on the line when a problem row is pressed', async () => {
  …
  await user.click(within(problems).getByRole('button', { name: /properties\.a\.type/ }))
  expect(editor).toHaveFocus()
})

it('keeps Save available with problems, because the server decides', async () => {
  …
  expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
})
```

Run it — FAIL.

- [ ] **Step 10: GREEN — the JSON tab**

`src/components/builder/json-tab.tsx` is `new-schema-dialog.tsx`'s editor half moved out of the dialog and onto the page — the `DocumentBody` with `type="json"`, `label="Component"`, `diagnostics` from `metaProblems` merged with the server's `content.*` paths, and the problem list that focuses a marker:

```tsx
/**
 * The component as the document the API stores (§3.1).
 *
 * The one place the word "schema" is allowed on screen, and the sentence under
 * the editor is the other: everywhere else this thing is a component, and the
 * two places it is not are the two where somebody is looking at the wire
 * format itself.
 *
 * Live meta-validation, marked in the text *and* listed under it — the editor
 * is a few hundred pixels tall and the paths are dotted, so a list on its own
 * leaves somebody hunting for `properties.a.type` by eye in text they are
 * halfway through typing. The server has the final word and Save stays
 * available (ruling R10): the meta-schema is advice, and a component with a
 * keyword the browser's validator has an opinion about is not a component the
 * API necessarily refuses.
 */
const EXPLANATION =
  "This is the component's JSON Schema, which is what the API stores and the CLI pulls."
```

`new-schema-dialog.tsx` is deleted; its `ProblemList` becomes an export of `json-tab.tsx` so the New component dialog's name-only form does not carry an editor it no longer has.

Run: `npm test -w apps/dashboard -- test/builder` — PASS.

- [ ] **Step 11: RED — saving and publishing through the document flow**

Create `apps/dashboard/test/builder/save.test.tsx`:

```tsx
it('saves what the builder holds as the component’s body', async () => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components/cta`)
  await user.click(await screen.findByRole('button', { name: 'Add field' }))
  const row = screen.getAllByRole('listitem').at(-1)!
  await user.type(within(row).getByLabelText('Name'), 'note')
  await user.click(screen.getByRole('button', { name: 'Save' }))

  await waitFor(() => {
    const body = state.documents.get('_schemas/cta@en-US')!.content as Record<string, unknown>
    expect((body.properties as Record<string, unknown>).note).toEqual({ type: 'string' })
    expect((body['x-quillet'] as { order: string[] }).order).toContain('note')
  })
})

it('keeps a reorder, which the content hash cannot see as a change', async () => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components/hero`)
  const handle = await screen.findByRole('button', { name: 'Move image' })
  handle.focus()
  await user.keyboard('{Alt>}{ArrowUp}{/Alt}')
  await user.click(screen.getByRole('button', { name: 'Save' }))

  await waitFor(() => {
    const body = state.documents.get('_schemas/hero@en-US')!.content as Record<string, unknown>
    expect((body['x-quillet'] as { order: string[] }).order).toEqual([
      'image',
      'headline',
      'cta',
      'sku',
    ])
  })
})

it('creates the component on the first save of a new one', async () => {
  const user = userEvent.setup()
  const { router } = await renderRoute(`/p/${fx.project.slug}/components/new`)
  await user.type(await screen.findByLabelText('Name'), 'faq')
  await user.type(screen.getByLabelText('Title'), 'FAQ')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(router.state.location.pathname).toBe(`/p/${fx.project.slug}/components/faq`),
  )
  expect(state.documents.has('_schemas/faq@en-US')).toBe(true)
})

it('warns before leaving with unsaved changes', async () => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components/hero`)
  await user.type(await screen.findByLabelText('Title'), '!')
  await user.click(screen.getByRole('link', { name: 'Components' }))
  expect(await screen.findByRole('dialog', { name: 'Discard your changes?' })).toBeInTheDocument()
})

it('publishes the component through the same controls a document has', async () => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components/cta`)
  await user.click(await screen.findByRole('button', { name: 'Publish' }))
  await waitFor(() => expect(screen.getByText('Published v1')).toBeInTheDocument())
})
```

Run it — FAIL.

- [ ] **Step 12: GREEN, then commit the builder**

`use-builder-draft.ts` gains the create branch (a new component's Save is a `PUT` to the name in the Name box, then a `navigate` to `$name` with `replace: true`, so Back does not return to an empty builder for a component that now exists) and `ComponentBuilder` wires `PublishControls`, `HistorySheet` and `UnsavedGuard` — all three unchanged components, reading the same `DocumentView` they read in the editor.

Run: `npm test -w apps/dashboard` and `npm run lint` — PASS.

```bash
git add apps/dashboard/src apps/dashboard/test
git commit -m "feat(dashboard): build a component with a form

A person who has never read JSON Schema adds fields, names them, picks a type,
marks them required and orders them; the JSON tab is the same draft in the wire
format, and crossing between the two goes through the emitter and the parser so
neither view can lose what the other holds. A component the builder cannot
represent is never round-tripped through it: the decision is made on entering
the tab, and the tab says which keyword on which field stopped it.

The order is written into x-quillet.order because the content hash sorts keys,
so a reorder in key position would hash equal to the head and be dropped as a
no-op."
```

---

### Task 4: The form view learns the new kinds

**Files:**
- Create: `src/components/schema-form/{richtext-field,code-field,asset-field-slot,link-field,date-field,component-fieldset,block-list-field,shared-note}.tsx`
- Modify: `src/components/schema-form/{schema-form,leaf-field}.tsx`, `src/components/editor/use-editor-problems.ts`, `src/components/editor/use-editor-view.ts`, `src/components/docs/new-document-dialog.tsx`
- Test: `test/schema-form/{richtext,code,asset-slot,link,dates,embedded,blocks,shared}.test.tsx`, `test/editor/translations.test.tsx`

**Interfaces:**
- Consumes: the v2 `FieldSpec` union, `sharedPathsOf`, `seedFor` (Task 1); `AssetField` / `AssetPicker` from `src/components/media/` **where the file storage slice has merged**, resolved at runtime.
- Produces: `RichTextField({ spec, value, onChange, wiring })` — TipTap behind `React.lazy`, emitting `editor.getHTML()`; `ALLOWED_MARKS` the one constant its toolbar and the API's allow-list share.
- Produces: `CodeField({ spec, value, onChange, wiring })` — CodeMirror with `languageFor(language)` loaded lazily per language; `LANGUAGE_LOADERS: Record<CodeLanguage, (() => Promise<Extension>) | null>`.
- Produces: `AssetFieldSlot({ slug, spec, value, onChange, error })` — the asset field where the module exists, a `{ "$asset": id }` key input otherwise; `useAssetModule()` → the module or `null`.
- Produces: `LinkField({ slug, env, defaultLocale, documentKey, spec, value, onChange, error })` — `Label`, a `radiogroup` `A web address` / `A document in this project`, and the one control the choice implies.
- Produces: `DateField({ spec, value, onChange, wiring })` — `type="date"` or `type="datetime-local"`, round-tripped as the format spells it.
- Produces: `ComponentFieldset({ spec, value, onChange, … })` — an embedded component as a nested `<fieldset>`; `BlockListField({ spec, value, onChange, … })` — `Add block ▾`, remove, reorder, `_component`.
- Produces: `SharedNote()` — the `Shared across locales.` line; `useSharedPaths(schema, refs)`.
- Produces: `useEditorProblems` gains `sharedPaths: Set<string>` and `hideShared: boolean` (true on a non-default locale), which `SchemaForm` reads.

- [ ] **Step 1: RED — an embedded component is a nested fieldset**

Create `apps/dashboard/test/schema-form/embedded.test.tsx`:

```tsx
const path = `/p/${fx.project.slug}/docs/landing/spring?locale=en-US`

it('draws an embedded component as a fieldset of its own fields', async () => {
  state.documents.get('landing/spring@en-US')!.content = {
    title: 'Spring sale',
    hero: { headline: 'Hi', cta: { label: 'Go', link: { href: 'https://x.test' } } },
  }
  state.documents.get('_schemas/page@en-US')!.content = {
    type: 'object',
    title: 'Page',
    properties: { title: { type: 'string' }, hero: { $ref: 'hero' } },
    additionalProperties: false,
    'x-quillet': { order: ['title', 'hero'] },
  }
  await renderRoute(path)
  const hero = await screen.findByRole('group', { name: 'hero' })
  expect(within(hero).getByLabelText('headline')).toHaveValue('Hi')
  // And the cta inside it, one level further in.
  const cta = within(hero).getByRole('group', { name: 'cta' })
  expect(within(cta).getByLabelText('label')).toHaveValue('Go')
})

it('writes an edit into the body at the embedded path', async () => {
  const user = userEvent.setup()
  …
  await user.clear(within(hero).getByLabelText('headline'))
  await user.type(within(hero).getByLabelText('headline'), 'Hello')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(state.documents.get('landing/spring@en-US')!.content).toMatchObject({
      hero: { headline: 'Hello' },
    }),
  )
})

it('takes the property off the body when the last field inside it is cleared', async () => {
  …
  expect(state.documents.get('landing/spring@en-US')!.content).not.toHaveProperty('hero')
})

it('puts a 422 about an embedded field under that field', async () => {
  server.use(
    http.put('/api/v1/projects/:project/envs/:env/documents/*', () =>
      HttpResponse.json(
        {
          error: 'validation_failed',
          message: 'Could not save the document.',
          fields: { 'content.hero.cta.label': 'Missing `label`.' },
        },
        { status: 422 },
      ),
    ),
  )
  …
  const cta = within(await screen.findByRole('group', { name: 'hero' })).getByRole('group', { name: 'cta' })
  expect(await within(cta).findByText('Missing `label`.')).toBeInTheDocument()
})
```

Run it — FAIL: `analyseSchema` produces a `component` spec that `SchemaForm` does not draw.

- [ ] **Step 2: GREEN — the nested fieldset**

`src/components/schema-form/component-fieldset.tsx`, and `schema-form.tsx` rewritten around one recursive renderer so a group, a component and a block's body are three callers of the same function rather than three copies of it:

```tsx
/**
 * A field set, whatever is holding it: the root, a group, an embedded
 * component, or one block of a list.
 *
 * One function because the four are the same job — draw these specs against
 * this object, hand each edit back up, place each problem under the control it
 * is about — and four copies is how a field kind ends up drawn in three places
 * and forgotten in the fourth. What differs between them is the wrapper, which
 * is the caller's business.
 */
export function FieldSet({ fields, content, onChange, at, context }: FieldSetProps) {
  return (
    <FieldGroup>
      {fields.map((field) => (
        <FieldNode
          key={field.name}
          spec={field}
          value={content[field.name]}
          // The dotted path this field sits at, which is how a problem finds
          // it and how a shared path is recognised (§5).
          at={at === '' ? field.name : `${at}.${field.name}`}
          onChange={(next) => onChange(withProperty(content, field.name, next))}
          context={context}
        />
      ))}
    </FieldGroup>
  )
}
```

`FieldNode` is the one `switch` over the union — `group` and `component` to a fieldset, `blocks` to `BlockListField`, everything else to `LeafField` — and the one place the shared rule is applied:

```tsx
function FieldNode({ spec, value, at, onChange, context }: FieldNodeProps) {
  // A shared field exists in the default locale only, so on a translation
  // there is no control and no inherited row: it is not untranslated, it is
  // somebody else's field (§5). The group or component holding nothing but
  // shared fields collapses to the one sentence, which is `FieldSet`'s caller's
  // business rather than this node's.
  if (context.hideShared && context.sharedPaths.has(at)) return null
  …
}
```

`ComponentFieldset` is `ObjectFieldSet`'s markup with one difference — it recurses through `FieldSet` rather than mapping leaves — and the same rules about an emptied object:

```tsx
/**
 * Another component's structure, inline in this one's body (§4.1).
 *
 * A `<fieldset>` with a `<legend>`, the same as a group, because that is what
 * it is to somebody filling it in: a named set of fields. Nothing is
 * referenced and nothing is inlined by delivery — the embedded component's
 * fields live directly under this property — so there is no picker here and no
 * "open the other document": the fields are simply here.
 *
 * Nested to the depth the schema goes, which §4.3 caps at five along `$ref`
 * edges. Visually indented by its border rather than by a margin, so five
 * levels still fit at 1024 px.
 */
```

Run: `npm test -w apps/dashboard -- test/schema-form/embedded.test.tsx` — PASS.

- [ ] **Step 3: RED — a block list**

Create `apps/dashboard/test/schema-form/blocks.test.tsx`:

```tsx
const path = `/p/${fx.project.slug}/docs/landing/spring?locale=en-US`

it('offers a menu of the allowed components and writes _component', async () => {
  const user = userEvent.setup()
  state.documents.get('landing/spring@en-US')!.content = { title: 'Spring sale', sections: [] }
  await renderRoute(path)
  await user.click(await screen.findByRole('button', { name: 'Add block' }))
  expect(screen.getByRole('menuitem', { name: 'Hero' })).toBeInTheDocument()
  await user.click(screen.getByRole('menuitem', { name: 'CTA' }))

  const block = await screen.findByRole('group', { name: 'CTA, block 1 of 1' })
  await user.type(within(block).getByLabelText('label'), 'Questions?')
  await user.click(screen.getByRole('button', { name: 'Save' }))

  await waitFor(() =>
    expect(state.documents.get('landing/spring@en-US')!.content).toMatchObject({
      sections: [{ _component: 'cta', label: 'Questions?' }],
    }),
  )
})

it('draws each stored block as the component it says it is', async () => {
  state.documents.get('landing/spring@en-US')!.content = {
    title: 'Spring sale',
    sections: [
      { _component: 'hero', headline: 'Everything is 20% off' },
      { _component: 'cta', label: 'Questions?' },
    ],
  }
  await renderRoute(path)
  const first = await screen.findByRole('group', { name: 'Hero, block 1 of 2' })
  expect(within(first).getByLabelText('headline')).toHaveValue('Everything is 20% off')
  expect(screen.getByRole('group', { name: 'CTA, block 2 of 2' })).toBeInTheDocument()
})

it('reorders blocks with Alt and an arrow, announced and refocused', async () => {
  const user = userEvent.setup()
  …
  const handle = within(screen.getByRole('group', { name: 'CTA, block 2 of 2' })).getByRole(
    'button',
    { name: 'Move block 2' },
  )
  handle.focus()
  await user.keyboard('{Alt>}{ArrowUp}{/Alt}')
  expect(screen.getByText('CTA moved to position 1 of 2.')).toBeInTheDocument()
  expect(
    within(screen.getByRole('group', { name: 'CTA, block 1 of 2' })).getByRole('button', {
      name: 'Move block 1',
    }),
  ).toHaveFocus()
})

it('confirms a block removal, naming which block', async () => {
  const user = userEvent.setup()
  …
  await user.click(within(block).getByRole('button', { name: 'Remove block 1' }))
  const dialog = screen.getByRole('dialog', { name: 'Remove this block?' })
  expect(within(dialog).getByText('Remove the Hero block at position 1?')).toBeInTheDocument()
})

it('says a block list is full at maxItems', async () => {
  state.documents.get('_schemas/page@en-US')!.content = {
    type: 'object',
    title: 'Page',
    properties: {
      title: { type: 'string' },
      sections: { type: 'array', items: { oneOf: [{ $ref: 'cta' }] }, maxItems: 1 },
    },
    'x-quillet': { order: ['title', 'sections'] },
  }
  state.documents.get('landing/spring@en-US')!.content = {
    title: 'Spring sale',
    sections: [{ _component: 'cta', label: 'x' }],
  }
  await renderRoute(path)
  const add = await screen.findByRole('button', { name: 'Add block' })
  expect(add).toHaveAttribute('aria-disabled', 'true')
  expect(screen.getByText('This list holds at most 1 block.')).toBeInTheDocument()
})

it('shows a menu of one without a special case', async () => {
  …
  await user.click(await screen.findByRole('button', { name: 'Add block' }))
  expect(screen.getAllByRole('menuitem')).toHaveLength(1)
})

it('places a 422 about one block under that block’s field', async () => {
  server.use(
    http.put('/api/v1/projects/:project/envs/:env/documents/*', () =>
      HttpResponse.json(
        {
          error: 'validation_failed',
          message: 'Could not save the document.',
          fields: { 'content.sections.1.label': 'Missing `label`.' },
        },
        { status: 422 },
      ),
    ),
  )
  …
  const second = await screen.findByRole('group', { name: 'CTA, block 2 of 2' })
  expect(await within(second).findByText('Missing `label`.')).toBeInTheDocument()
})

it('shows a block whose component the list no longer allows, rather than dropping it', async () => {
  state.documents.get('landing/spring@en-US')!.content = {
    title: 'Spring sale',
    sections: [{ _component: 'faq', question: 'Why?' }],
  }
  await renderRoute(path)
  expect(
    await screen.findByText('This block is a `faq`, which this list no longer allows.'),
  ).toBeInTheDocument()
})

it('says the translatable flag does nothing inside a list', async () => {
  // `hero.sku` is shared, and a hero *inside* a block list still shows it.
  state.documents.get('landing/spring@en-US')!.content = {
    title: 'Frühjahrsangebot',
    sections: [{ _component: 'hero', headline: 'x', sku: 'A1' }],
  }
  await renderRoute(`/p/${fx.project.slug}/docs/landing/spring?locale=de-DE`)
  const block = await screen.findByRole('group', { name: 'Hero, block 1 of 1' })
  expect(within(block).getByLabelText('sku')).toBeInTheDocument()
})
```

Run it — FAIL.

- [ ] **Step 4: GREEN — the block list**

`src/components/schema-form/block-list-field.tsx`:

```tsx
/** The reserved property every block carries: which component it is (§4.2). */
const COMPONENT = '_component'

/**
 * A list whose items are each one of several components (§4.2).
 *
 * The Add menu is what sets `_component`, which is the whole mechanism: an
 * item that says `"_component": "hero"` matches `hero` and no other, so two
 * components of the same shape are told apart by the name rather than by the
 * validator failing "must match exactly one". The form always writes it.
 *
 * A stored block whose component the list no longer allows is *shown*, with a
 * sentence saying so, rather than dropped: this form's contract is that a body
 * survives an edit it was not about (the body is spread, never rebuilt), and a
 * block silently removed is content gone without a save anybody asked for.
 *
 * Reordering is Alt with an arrow on the block's handle, announced and
 * refocused — the same model as the field list and as `array-field.tsx`. A
 * block is a whole object, so pointer dragging is *not* added here: the rows
 * are tall, one may be several screens long, and a drag across a page of
 * nested fieldsets is a gesture nobody completes. The keyboard model is the
 * one both lists share, and it is the complete one.
 */
export function BlockListField({ spec, value, onChange, context, at, error }: BlockListFieldProps) {
  const blocks = Array.isArray(value) ? value : []
  const full = spec.maxItems !== undefined && blocks.length >= spec.maxItems
  …
}
```

The three sentences it owns:

```tsx
/** What to say instead of adding another block (§3.5's `maxItems`). */
function fullMessage(maxItems: number): string {
  return maxItems === 1 ? 'This list holds at most 1 block.' : `This list holds at most ${maxItems} blocks.`
}

/** A block whose component is not on the list any more. */
function unknownBlock(component: string): string {
  return `This block is a \`${component}\`, which this list no longer allows.`
}

/** What the removal confirmation says, so it names the block it is about. */
function removalMessage(label: string, position: number): string {
  return `Remove the ${label} block at position ${position}?`
}
```

Each block is a `<fieldset>` whose accessible name carries its kind and its place — `Hero, block 1 of 2` — because a page of six blocks is otherwise six identically-named groups, and the legend shows the same words. Its fields come from the `BlockSpec` whose `component` matches the item's `_component`, drawn through the same `FieldSet` as everything else, with `at` extended by the index so a 422 at `content.sections.1.label` lands inside the right block. Inside a block, `context.hideShared` is passed as `false`:

```tsx
        <FieldSet
          fields={block.fields}
          content={item}
          at={`${at}.${index}`}
          onChange={(next) => replace(index, { ...next, [COMPONENT]: block.component })}
          // Never hidden inside a list, whatever the flag says: v1 merges an
          // array as a whole, so a translated `sections` is the translation's
          // array, blocks and all, and a field hidden here would be a field
          // the translation then cannot fill in (§5).
          context={{ ...context, hideShared: false }}
        />
```

Run: `npm test -w apps/dashboard -- test/schema-form/blocks.test.tsx` — PASS.

- [ ] **Step 5: RED — rich text**

Create `apps/dashboard/test/schema-form/richtext.test.tsx`:

```tsx
it('edits a richtext field and writes HTML', async () => {
  const user = userEvent.setup()
  state.documents.get('_schemas/page@en-US')!.content = withField('body', {
    type: 'string',
    'x-quillet': { widget: 'richtext' },
  })
  state.documents.get('landing/spring@en-US')!.content = { title: 'x', body: '<p>Hello</p>' }
  await renderRoute(path)

  const editor = await screen.findByRole('textbox', { name: 'body' })
  expect(editor).toHaveTextContent('Hello')
  await user.click(editor)
  await user.keyboard('{End} there')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(state.documents.get('landing/spring@en-US')!.content).toMatchObject({
      body: '<p>Hello there</p>',
    }),
  )
})

it('offers exactly the marks the API keeps', async () => {
  …
  const toolbar = await screen.findByRole('toolbar', { name: 'Formatting' })
  for (const name of ['Bold', 'Italic', 'Underline', 'Strikethrough', 'Heading 1', 'Heading 2', 'Heading 3', 'Bulleted list', 'Numbered list', 'Quote', 'Code block', 'Divider', 'Link']) {
    expect(within(toolbar).getByRole('button', { name })).toBeInTheDocument()
  }
  expect(within(toolbar).queryByRole('button', { name: 'Image' })).toBeNull()
})

it('shows what the server stored after a save, not what was typed', async () => {
  const user = userEvent.setup()
  …
  await user.click(editor)
  await user.paste('<p onclick="x()">Hi</p>')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  // The double sanitises as the API does and echoes what it stored (§8.2).
  expect(await screen.findByRole('textbox', { name: 'body' })).toHaveTextContent('Hi')
  expect(document.querySelector('[onclick]')).toBeNull()
})

it('does not load ProseMirror for a component with no richtext field', async () => {
  const loaded: string[] = []
  vi.doMock('@tiptap/react', () => {
    loaded.push('tiptap')
    return {}
  })
  await renderRoute(path)
  await screen.findByLabelText('title')
  expect(loaded).toEqual([])
})
```

Run it — FAIL.

- [ ] **Step 6: GREEN — rich text**

`src/components/schema-form/richtext-field.tsx`. The allow-list is one constant, and the docblock says which side of the wire owns it:

```tsx
/**
 * A string a schema asked to be written as rich text (§8.2).
 *
 * The editor is TipTap, configured to the same allow-list the API sanitises
 * with — tags `p br strong em u s a h1…h6 ul ol li blockquote pre code hr`,
 * `a[href title]` with `http https mailto tel` only, no `style`, no `class`, no
 * `img`, no `iframe`. **The API is the authority**: it sanitises on every save,
 * the answer carries the sanitised string, and this editor replaces its
 * content with the answer as after any save — so a paste from a word processor
 * is cleaned by the server and what comes back is what the site will render.
 * Configuring the editor to the same list is a courtesy, so the cleaning is
 * not a surprise, and never a substitute.
 *
 * Behind `React.lazy` for the same reason `markdown-editor.tsx` is: TipTap
 * carries ProseMirror, which is larger than the rest of the dashboard, and
 * most components never mention the widget. The lint guard makes a static
 * import an error rather than a note.
 */
const TipTap = lazy(async () => ({
  default: (await import('./tiptap-surface')).TipTapSurface,
}))
```

`tiptap-surface.tsx` is the only module that imports `@tiptap/react` and `@tiptap/starter-kit`, so the boundary is one file:

```tsx
/**
 * The one module that touches TipTap.
 *
 * StarterKit minus everything outside the allow-list, plus `Link` — configured
 * with the four schemes the API accepts, so a link the editor lets somebody
 * make is a link that survives the save.
 */
export function TipTapSurface({ value, onChange, label, wiring, required }: Props) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        // No image, no table, no horizontal-rule-by-markdown-shortcut that
        // would produce a tag the list does not hold.
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        link: { protocols: ['http', 'https', 'mailto', 'tel'], openOnClick: false },
      }),
    ],
    content: typeof value === 'string' ? value : '',
    editorProps: {
      attributes: {
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': label,
        id: wiring.id,
        ...(wiring['aria-describedby'] === undefined
          ? {}
          : { 'aria-describedby': wiring['aria-describedby'] }),
        ...(wiring['aria-invalid'] === undefined ? {} : { 'aria-invalid': 'true' }),
        ...(required ? { 'aria-required': 'true' } : {}),
      },
    },
    // An emptied editor is a property the document does not have, the same as
    // an emptied box: TipTap's empty document is `<p></p>`, which would be a
    // field somebody filled in with nothing.
    onUpdate: ({ editor }) => onChange(editor.isEmpty ? undefined : editor.getHTML()),
  })
  …
}
```

The toolbar is a `role="toolbar"` labelled `Formatting`, one `aria-pressed` button per mark, arrow keys moving between them — thirteen buttons, named as the test names them. The editor's content is replaced when the saved answer differs from what it holds, which is the sanitised echo:

```tsx
  useEffect(() => {
    // What the server stored, after a save that cleaned it (§8.2). Compared
    // before setting, because `setContent` moves the cursor and doing it on
    // every render would make typing impossible.
    if (editor === null || typeof value !== 'string') return
    if (value === editor.getHTML()) return
    editor.commands.setContent(value, { emitUpdate: false })
  }, [editor, value])
```

Run: `npm test -w apps/dashboard -- test/schema-form/richtext.test.tsx` — PASS.

- [ ] **Step 7: RED — code, with its language loaded lazily**

Create `apps/dashboard/test/schema-form/code.test.tsx`:

```tsx
it('edits a code field', async () => {
  const user = userEvent.setup()
  state.documents.get('_schemas/page@en-US')!.content = withField('config', {
    type: 'string',
    'x-quillet': { widget: 'code', language: 'json' },
  })
  await renderRoute(path)
  const editor = await screen.findByRole('textbox', { name: 'config' })
  await user.click(editor)
  await user.paste('{"a":1}')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(state.documents.get('landing/spring@en-US')!.content).toMatchObject({
      config: '{"a":1}',
    }),
  )
})

it('says which language it is in', async () => {
  await renderRoute(path)
  expect(await screen.findByText('JSON')).toBeInTheDocument()
})

it.each([
  ['javascript', '@codemirror/lang-javascript'],
  ['typescript', '@codemirror/lang-javascript'],
  ['tsx', '@codemirror/lang-javascript'],
  ['html', '@codemirror/lang-html'],
  ['css', '@codemirror/lang-css'],
  ['yaml', '@codemirror/lang-yaml'],
  ['python', '@codemirror/lang-python'],
  ['sql', '@codemirror/lang-sql'],
  ['json', '@codemirror/lang-json'],
  ['markdown', '@codemirror/lang-markdown'],
])('loads %s from %s and nothing else', async (language, module) => {
  const loaded: string[] = []
  // Each loader is wrapped so the test can see which one ran, through the
  // `loaders` prop the component takes for exactly this reason.
  …
  expect(loaded).toEqual([module])
})

it.each(['plain', 'shell'])('loads no grammar for %s', async (language) => {
  …
  expect(loaded).toEqual([])
})
```

Run it — FAIL.

- [ ] **Step 8: GREEN — the code field**

`src/components/schema-form/code-field.tsx`:

```tsx
/**
 * A string a schema asked to be written as code, in the language it named
 * (§3.5).
 *
 * One loader per package rather than one per language: `javascript`,
 * `typescript`, `jsx` and `tsx` are all `@codemirror/lang-javascript` with
 * different options, which is a fact about the package and belongs here rather
 * than in thirteen entries that would drift. `plain` and `shell` load nothing
 * and are drawn unhighlighted — CodeMirror is a perfectly good plain editor,
 * and a grammar nobody asked for is a request nobody needed.
 *
 * The loaders are a prop with this record as its default, so a test can see
 * which one ran without mocking the module registry.
 */
export const LANGUAGE_LOADERS: Record<CodeLanguage, (() => Promise<Extension>) | null> = {
  plain: null,
  shell: null,
  javascript: async () => (await import('@codemirror/lang-javascript')).javascript(),
  typescript: async () =>
    (await import('@codemirror/lang-javascript')).javascript({ typescript: true }),
  jsx: async () => (await import('@codemirror/lang-javascript')).javascript({ jsx: true }),
  tsx: async () =>
    (await import('@codemirror/lang-javascript')).javascript({ jsx: true, typescript: true }),
  json: async () => (await import('@codemirror/lang-json')).json(),
  html: async () => (await import('@codemirror/lang-html')).html(),
  css: async () => (await import('@codemirror/lang-css')).css(),
  markdown: async () => (await import('@codemirror/lang-markdown')).markdown(),
  yaml: async () => (await import('@codemirror/lang-yaml')).yaml(),
  python: async () => (await import('@codemirror/lang-python')).python(),
  sql: async () => (await import('@codemirror/lang-sql')).sql(),
}

/** What the label beside the editor says, which is the language a person reads. */
const LANGUAGE_NAMES: Record<CodeLanguage, string> = {
  plain: 'Plain text',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  jsx: 'JSX',
  tsx: 'TSX',
  json: 'JSON',
  html: 'HTML',
  css: 'CSS',
  markdown: 'Markdown',
  yaml: 'YAML',
  python: 'Python',
  sql: 'SQL',
  shell: 'Shell',
}
```

The surface is `@uiw/react-codemirror`, which the JSON editor already uses, behind the same `React.lazy` boundary — so the code field costs a chunk only for a component that has one.

Run: `npm test -w apps/dashboard -- test/schema-form/code.test.tsx` — PASS.

- [ ] **Step 9: RED — media, with and without the file storage slice**

Create `apps/dashboard/test/schema-form/asset-slot.test.tsx`:

```tsx
it('draws the asset field where the media module exists', async () => {
  state.documents.get('_schemas/page@en-US')!.content = withField('poster', {
    type: 'object',
    'x-quillet': { widget: 'image', accept: ['image/*'] },
  })
  await renderRoute(path)
  expect(await screen.findByRole('button', { name: 'Choose an image' })).toBeInTheDocument()
})

it('falls back to a key input where it does not', async () => {
  // The module resolves to `null`, which is what happens on a branch where the
  // file storage slice has not merged.
  vi.mocked(useAssetModule).mockReturnValue({ available: false, module: null })
  await renderRoute(path)
  const box = await screen.findByLabelText('poster')
  expect(box).toHaveValue('')
  expect(
    screen.getByText('Media fields need the Media section, which is not in this build yet.'),
  ).toBeInTheDocument()

  const user = userEvent.setup()
  await user.type(box, '01j9abc')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(state.documents.get('landing/spring@en-US')!.content).toMatchObject({
      poster: { $asset: '01j9abc' },
    }),
  )
})

it('filters a video field’s picker to video', async () => {
  …
  expect(picker).toHaveAttribute('data-accept', 'video/*')
})

it('places the API’s asset refusal under the field', async () => {
  server.use(
    http.put('/api/v1/projects/:project/envs/:env/documents/*', () =>
      HttpResponse.json(
        {
          error: 'validation_failed',
          message: 'Could not save the document.',
          fields: { 'content.poster': '"logo.pdf" is not an image.' },
        },
        { status: 422 },
      ),
    ),
  )
  …
  expect(await screen.findByText('"logo.pdf" is not an image.')).toBeInTheDocument()
})
```

Run it — FAIL.

- [ ] **Step 10: GREEN — the asset slot**

`src/components/schema-form/asset-field-slot.tsx`. This is the one place in the plan that depends on a sibling slice, and the dependency is resolved at runtime rather than at build time:

```tsx
/**
 * An image, a video or a file field — drawn by the Media section's own field
 * where that section exists, and by a key input where it does not.
 *
 * **The file storage slice may not have merged.** The plans are ordered and no
 * flag is read, but a branch that has this slice and not that one must still
 * build and still let somebody edit the field — so the module is resolved at
 * *runtime*, through a dynamic import whose failure is an answer rather than a
 * crash. Where it resolves, the field is `AssetField` from
 * `src/components/media/asset-field.tsx` (file storage §9.5): a thumbnail, a
 * name, Change and Clear, and the picker behind it, filtered by this field's
 * own `accept` — `video/*` for a video field, whose listing filter the design
 * defaults that way.
 *
 * Where it does not, the fallback is honest about what it is: a box for the
 * asset id, writing the same `{ "$asset": "<id>" }` the picker writes, with one
 * sentence saying why there is no picker. That shape is the contract (§6.2 of
 * the file storage design resolves it), so a body written through the fallback
 * is a body the picker will draw once the section lands.
 */
const NO_MEDIA_SECTION = 'Media fields need the Media section, which is not in this build yet.'

export function useAssetModule(): { available: boolean; module: MediaModule | null } { … }
```

`MediaModule` is the structural type of what this file needs — `{ AssetField: ComponentType<AssetFieldProps> }` — declared here rather than imported, so this file type-checks with or without the sibling slice. The one import is dynamic and its specifier is in a variable, so TypeScript does not resolve it at build time and the bundler emits an optional chunk.

Run: `npm test -w apps/dashboard -- test/schema-form/asset-slot.test.tsx` — PASS.

- [ ] **Step 11: RED — links, dates, URLs and emails**

Create `apps/dashboard/test/schema-form/link.test.tsx`:

```tsx
it('offers a web address or a document, and exactly one of them', async () => {
  const user = userEvent.setup()
  state.documents.get('_schemas/page@en-US')!.content = withField('cta', {
    type: 'object',
    'x-quillet': { widget: 'link' },
  })
  await renderRoute(path)

  const group = await screen.findByRole('group', { name: 'cta' })
  expect(within(group).getByRole('radio', { name: 'A web address' })).toBeChecked()
  await user.type(within(group).getByLabelText('Label'), 'Shop now')
  await user.type(within(group).getByLabelText('Address'), 'https://shop.example/sale')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(state.documents.get('landing/spring@en-US')!.content).toMatchObject({
      cta: { label: 'Shop now', href: 'https://shop.example/sale' },
    }),
  )
})

it('swaps href for ref when the other kind is chosen, never keeping both', async () => {
  const user = userEvent.setup()
  …
  await user.click(within(group).getByRole('radio', { name: 'A document in this project' }))
  await user.click(within(group).getByRole('combobox', { name: 'Document' }))
  await user.click(screen.getByRole('option', { name: /support\/contact/ }))
  await user.click(screen.getByRole('button', { name: 'Save' }))
  const saved = state.documents.get('landing/spring@en-US')!.content as Record<string, unknown>
  expect(saved.cta).toEqual({ label: 'Shop now', ref: 'support/contact' })
})

it('reads a stored ref back as a document link', async () => {
  state.documents.get('landing/spring@en-US')!.content = {
    title: 'x',
    cta: { ref: 'support/contact' },
  }
  await renderRoute(path)
  const group = await screen.findByRole('group', { name: 'cta' })
  expect(within(group).getByRole('radio', { name: 'A document in this project' })).toBeChecked()
})

it('says which schemes an address may use, before the server does', async () => {
  const user = userEvent.setup()
  …
  await user.type(within(group).getByLabelText('Address'), 'javascript:alert(1)')
  expect(
    within(group).getByText('Use an http, https, mailto or tel address.'),
  ).toBeInTheDocument()
})

it('places the API’s link refusal under the field', async () => {
  …
  expect(await screen.findByText('A link needs either `href` or `ref`.')).toBeInTheDocument()
})
```

Create `apps/dashboard/test/schema-form/dates.test.tsx`:

```tsx
it('draws a date field as a date box and round-trips YYYY-MM-DD', async () => {
  const user = userEvent.setup()
  state.documents.get('_schemas/page@en-US')!.content = withField('publishOn', {
    type: 'string',
    format: 'date',
  })
  await renderRoute(path)
  const box = await screen.findByLabelText('publishOn')
  expect(box).toHaveAttribute('type', 'date')
  await user.type(box, '2026-09-12')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(state.documents.get('landing/spring@en-US')!.content).toMatchObject({
      publishOn: '2026-09-12',
    }),
  )
})

it('writes an RFC 3339 moment for a date and time', async () => {
  …
  expect(box).toHaveAttribute('type', 'datetime-local')
  await user.type(box, '2026-09-12T09:30')
  …
  expect(saved.publishAt).toBe('2026-09-12T09:30:00Z')
})

it('shows a stored moment in the box without shifting it', async () => {
  state.documents.get('landing/spring@en-US')!.content = { title: 'x', publishAt: '2026-09-12T09:30:00Z' }
  await renderRoute(path)
  expect(await screen.findByLabelText('publishAt')).toHaveValue('2026-09-12T09:30')
})

it('leaves a moment it cannot parse in a text box rather than rewriting it', async () => {
  state.documents.get('landing/spring@en-US')!.content = { title: 'x', publishAt: '2026-09-12T09:30:00+02:00' }
  await renderRoute(path)
  const box = await screen.findByLabelText('publishAt')
  expect(box).toHaveAttribute('type', 'text')
  expect(box).toHaveValue('2026-09-12T09:30:00+02:00')
  expect(
    screen.getByText('This moment has an offset a date box cannot hold; edit it as text.'),
  ).toBeInTheDocument()
})

it('draws url and email as their own input types', async () => {
  …
  expect(await screen.findByLabelText('site')).toHaveAttribute('type', 'url')
  expect(screen.getByLabelText('contact')).toHaveAttribute('type', 'email')
})

it('records which of the four formats the browser’s validator asserts', async () => {
  // `@cfworker/json-schema` *asserts* `format`, which ajv does not by default —
  // so a client-side problem can appear for a value the API accepts. Pinned as
  // a test rather than left as a surprise: if the library's behaviour changes,
  // this is the line that says so.
  const compiled = compileSchema({ type: 'string', format: 'date' })
  expect(validate(compiled, 'not-a-date')).toHaveLength(1)
  expect(validate(compiled, '2026-09-12')).toHaveLength(0)
  for (const [format, bad] of [
    ['date-time', 'not-a-moment'],
    ['uri', 'not a uri'],
    ['email', 'not-an-email'],
  ] as const) {
    expect(validate(compileSchema({ type: 'string', format }), bad)).toHaveLength(1)
  }
})
```

Run both — FAIL.

- [ ] **Step 12: GREEN — links and dates**

`src/components/schema-form/link-field.tsx`:

```tsx
/**
 * An outbound address or a pointer at a document — exactly one (§3.5, §8.4).
 *
 * A `radiogroup` and then one control, rather than two boxes and a rule: the
 * value may hold `href` **or** `ref` and never both, so offering both boxes
 * would be offering a body the API refuses. Choosing the other kind *removes*
 * the one that was there, which is why the swap is a single write rather than
 * two.
 *
 * A link's `ref` is a plain key and stays one: delivery leaves links exactly
 * as stored, because a link wants the target's key for the site to route with,
 * not its body inlined. So the control is the same combobox a reference uses —
 * `RefPicker` over any json document — and what it writes is a string at
 * `ref`, not a `{ $ref }` object.
 */
const KINDS = [
  { value: 'href', label: 'A web address' },
  { value: 'ref', label: 'A document in this project' },
] as const

/** The four schemes the API accepts (§8.4), said before the server says it. */
const SCHEMES = ['http:', 'https:', 'mailto:', 'tel:']
const BAD_SCHEME = 'Use an http, https, mailto or tel address.'
```

`src/components/schema-form/date-field.tsx`:

```tsx
/**
 * A date or a moment, in the browser's own control (§3.5).
 *
 * The v1 rule deliberately drew a *text* box for these, because a native date
 * control has an idea of its own about what a moment is and that is how a
 * timezone goes missing from a document nobody edited. §3.5 makes them types
 * with controls, so the reversal is explicit and the round trip is pinned:
 *
 * - `date` is `YYYY-MM-DD` both ways, which `<input type="date">` holds
 *   exactly. Nothing to convert and nothing to lose.
 * - `date-time` is RFC 3339, and `<input type="datetime-local">` holds a
 *   *local* moment with no zone at all. So the conversion is explicit and
 *   one-directional: the box's value is read as UTC and written with a `Z`,
 *   and a stored moment already in UTC shows unchanged.
 * - A stored moment with an **offset** — `…+02:00` — cannot be shown in that
 *   box without either shifting it or dropping the offset. Both are edits
 *   nobody made, so it is drawn as text with the sentence saying why, and
 *   whatever is typed is stored verbatim.
 */
const OFFSET_MOMENT =
  'This moment has an offset a date box cannot hold; edit it as text.'
```

`leaf-field.tsx` grows the dispatch — `richtext`, `code`, `asset`, `link`, and the `format`-driven branch of `string` — and `inputType`'s docblock is rewritten to say that `date` and `date-time` are now `DateField`'s business rather than a text box's.

Run: `npm test -w apps/dashboard -- test/schema-form` — PASS.

- [ ] **Step 13: RED — defaults on a new instance, and shared fields on a translation**

Create `apps/dashboard/test/editor/translations.test.tsx`:

```tsx
it('shows a default as the field’s value on a body that does not hold it, marked unsaved', async () => {
  state.documents.get('_schemas/page@en-US')!.content = withField('tone', {
    type: 'string',
    enum: ['calm', 'loud'],
    default: 'calm',
  })
  state.documents.get('landing/spring@en-US')!.content = { title: 'x' }
  await renderRoute(path)
  expect(await screen.findByRole('combobox', { name: 'tone' })).toHaveTextContent('calm')
  expect(screen.getByText('Not saved yet')).toBeInTheDocument()
})

it('hides a shared field on a translation, and says why', async () => {
  await renderRoute(`/p/${fx.project.slug}/docs/landing/spring?locale=de-DE`)
  const hero = await screen.findByRole('group', { name: 'hero' })
  expect(within(hero).queryByLabelText('sku')).toBeNull()
  expect(screen.getByText('Shared across locales.')).toBeInTheDocument()
})

it('draws a shared field in the default locale', async () => {
  await renderRoute(`/p/${fx.project.slug}/docs/landing/spring?locale=en-US`)
  const hero = await screen.findByRole('group', { name: 'hero' })
  expect(within(hero).getByLabelText('sku')).toBeInTheDocument()
})

it('collapses a group that holds nothing but shared fields', async () => {
  state.documents.get('_schemas/page@en-US')!.content = withField('meta', {
    type: 'object',
    properties: { sku: { type: 'string', 'x-quillet': { translatable: false } } },
    'x-quillet': { order: ['sku'] },
  })
  await renderRoute(`/p/${fx.project.slug}/docs/landing/spring?locale=de-DE`)
  const group = await screen.findByRole('group', { name: 'meta' })
  expect(within(group).getByText('Shared across locales.')).toBeInTheDocument()
  expect(within(group).queryByLabelText('sku')).toBeNull()
})

it('does not list a shared field in the inherited panel', async () => {
  await renderRoute(`/p/${fx.project.slug}/docs/landing/spring?locale=de-DE`)
  const panel = await screen.findByRole('region', { name: /inherited from en-US/ })
  expect(within(panel).queryByText('sku')).toBeNull()
})

it('places the API’s shared-field refusal in the banner, because there is no control', async () => {
  server.use(
    http.put('/api/v1/projects/:project/envs/:env/documents/*', () =>
      HttpResponse.json(
        {
          error: 'validation_failed',
          message: 'Could not save the document.',
          fields: { 'content.hero.sku': 'This field is shared across locales; edit it in `en-US`.' },
        },
        { status: 422 },
      ),
    ),
  )
  …
  expect(
    await screen.findByText('hero.sku — This field is shared across locales; edit it in `en-US`.'),
  ).toBeInTheDocument()
})

it('takes the base’s value at a shared path when checking a translation', async () => {
  // `sku` is required and shared; the de body does not hold it and must not be
  // reported as missing, because the merge takes it from en-US (§5).
  state.documents.get('_schemas/hero@en-US')!.content = {
    ...fx.heroSchema,
    required: ['headline', 'sku'],
  }
  await renderRoute(`/p/${fx.project.slug}/docs/landing/spring?locale=de-DE`)
  await screen.findByRole('group', { name: 'hero' })
  expect(screen.queryByText('Missing `sku`.')).toBeNull()
})
```

Run it — FAIL.

- [ ] **Step 14: GREEN — defaults and shared fields**

`use-editor-problems.ts` gains the shared paths and passes them down, and its merge honours them:

```ts
  // Which paths this component shares across locales (§5). Read from the same
  // closure the validation and the drawing already use, so there is one answer
  // rather than three.
  const sharedPaths = useMemo(
    () => (checked && isObject(schemaBody) ? sharedPathsOf(schemaBody, schemas) : new Set<string>()),
    [checked, schemaBody, schemas],
  )
```

and, in `clientProblems`, the merge takes the base at a shared path and does **not** report it as a fallback — which is the API's own rule (§5) and the reason a required shared field is not reported missing on a translation:

```ts
    const resolved = deepMergeWithFallbacks(defaultContent, content, { shared: sharedPaths })
```

`deepMergeWithFallbacks` gains that one option, whose docblock says what it changes:

```ts
 * `shared` is the set of dotted paths the effective component declares
 * non-translatable (§5). At one of those the **base's** value is the result
 * whatever the override holds — a body stored before the flag was set, say —
 * and the path is deliberately *not* reported in `fallbacks`: it is not
 * untranslated, it is shared, and a badge saying "inherited from en-US" on a
 * field nobody can translate would be an invitation to translate it.
```

`SchemaForm`'s `context` carries `{ sharedPaths, hideShared }`, where `hideShared` is `locale !== defaultLocale`; `FieldNode` skips a shared path; a group or component whose every visible child is gone draws `SharedNote` instead:

```tsx
/** What a field set with nothing translatable in it says (§5). */
export function SharedNote() {
  return <p className="text-sm text-muted-foreground">Shared across locales.</p>
}
```

`inherited-panel.tsx` filters the shared paths out of its list, for the reason the merge does not report them.

Defaults on the form: `FieldNode` passes `spec.default` down as the value when the body does not hold the property, and marks it:

```tsx
  // A default is the value the field *starts* with, so a body that does not
  // hold the property shows it — and says that it is not saved, because it is
  // not: delivery serves a body as stored and applies no defaults (§3.6). A
  // form that showed the default silently would be a form that lied about what
  // the site will render.
  const held = value !== undefined
  const shown = held ? value : spec.kind === 'blocks' || spec.kind === 'component' ? undefined : spec.default
```

with `Not saved yet` beside the control when `!held && spec.default !== undefined`.

`new-document-dialog.tsx`'s seed already calls `seedFor`, which Task 1 taught about defaults; its one change is to refuse a folder whose default component is a singleton, with the API's own sentence:

```tsx
/**
 * A singleton has one instance, and it is not here (§6.6).
 *
 * Said before the request, because the refusal is about the *folder* somebody
 * chose rather than about anything they typed, and the API's message is the
 * one that names the key it does belong at.
 */
function singletonRefusal(component: string): string {
  return `\`${component}\` is a singleton; its one instance is \`_singletons/${component}\`.`
}
```

Run: `npm test -w apps/dashboard` and `npm run lint` — PASS.

- [ ] **Step 15: Commit**

```bash
git add apps/dashboard/src apps/dashboard/test
git commit -m "feat(dashboard): draw components, blocks, rich text, code, media, links and dates

The form view could draw six kinds of property; a component is made of twenty-two
and holds other components. An embedded component is a nested fieldset, a block
list is a menu that writes _component, rich text is TipTap configured to the
list the API sanitises with, and each code language loads its own grammar and
no other. Media fields render the Media section's field where that section
exists and an asset-id box where it does not, so this slice builds on a branch
without it.

A field the component shares across locales is not drawn on a translation at
all — it is not untranslated, it is somebody else's field — and the merge takes
the default locale's value there without calling it a fallback."
```

---

### Task 5: Versions, and what changed between two of them

**Files:**
- Create: `src/lib/schema-diff.ts`, `src/components/components/{component-versions,schema-diff-view}.tsx`
- Modify: `src/components/builder/component-builder.tsx` (the Versions sheet in place of the plain history sheet), `src/routes/_app/p.$project/components/$name.tsx`
- Test: `test/lib/schema-diff.test.ts`, `test/components/versions.test.tsx`

**Interfaces:**
- Consumes: `useVersions(slug, env, key, locale, { enabled, bodies })` (already an infinite keyset query draining every page), `usePutDocument` for Restore, `parseSchema` and `BUILDER_TYPES` (Task 1) for the type labels the diff prints.
- Produces: `src/lib/schema-diff.ts` — `diffSchemas(older: unknown, newer: unknown): DiffResult`; `DiffResult = { describable: true; rows: DiffRow[] } | { describable: false }`; `DiffRow = { kind: 'added' | 'removed' | 'changed' | 'reordered' | 'settings'; name?: string; text: string; rows?: DiffRow[] }`.
- Produces: `ComponentVersions({ slug, env, documentKey, locale, name, version, open, onOpenChange })` — the sheet: one row per version with a `What changed` disclosure, a `Compare` pair at the head, and `Restore as new draft`.
- Produces: `SchemaDiffView({ result, older, newer, from, to })` — the rows, or the two bodies side by side with the sentence when the walker cannot describe them.

- [ ] **Step 1: RED — every row of §6.7's table**

Create `apps/dashboard/test/lib/schema-diff.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { diffSchemas } from '@/lib/schema-diff'

/** A component with the given properties, in the given order. */
const component = (properties: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  type: 'object',
  title: 'Hero',
  properties,
  additionalProperties: false,
  'x-quillet': { order: Object.keys(properties) },
  ...over,
})

function textsOf(older: unknown, newer: unknown): string[] {
  const result = diffSchemas(older, newer)
  if (!result.describable) throw new Error('not describable')
  return result.rows.map((row) => row.text)
}

describe('what changed between two versions of a component', () => {
  it('reports a property only the newer one has, with its type', () => {
    expect(
      textsOf(component({ headline: { type: 'string' } }), component({
        headline: { type: 'string' },
        cta: { $ref: 'cta' },
      })),
    ).toEqual(['Added `cta` (Component: cta)'])
  })

  it('reports a property only the older one has', () => {
    expect(
      textsOf(
        component({ headline: { type: 'string' }, subtitle: { type: 'string' } }),
        component({ headline: { type: 'string' } }),
      ),
    ).toEqual(['Removed `subtitle`'])
  })

  it.each([
    [
      { blurb: { type: 'string' } },
      { blurb: { type: 'string', 'x-quillet': { widget: 'textarea' } } },
      'Changed `blurb`: Text → Long text',
    ],
    [
      { sections: { type: 'array', items: { oneOf: [{ $ref: 'hero' }] } } },
      { sections: { type: 'array', items: { oneOf: [{ $ref: 'hero' }, { $ref: 'faq' }] } } },
      'Changed `sections`: blocks + faq',
    ],
    [
      { cta: { $ref: 'cta' } },
      { cta: { $ref: 'button' } },
      'Changed `cta`: Component cta → button',
    ],
    [
      { snippet: { type: 'string', 'x-quillet': { widget: 'code', language: 'json' } } },
      { snippet: { type: 'string', 'x-quillet': { widget: 'code', language: 'yaml' } } },
      'Changed `snippet`: language json → yaml',
    ],
    [
      { when: { type: 'string', format: 'date' } },
      { when: { type: 'string', format: 'date-time' } },
      'Changed `when`: Date → Date and time',
    ],
    [
      { related: { type: 'object', 'x-quillet': { ref: 'hero' } } },
      { related: { type: 'object', 'x-quillet': { ref: '*' } } },
      'Changed `related`: Reference hero → any component',
    ],
    [
      { tags: { type: 'array', items: { type: 'string' } } },
      { tags: { type: 'array', items: { type: 'number' } } },
      'Changed `tags`: items string → number',
    ],
  ])('reports a changed shape', (older, newer, text) => {
    expect(textsOf(component(older), component(newer))).toEqual([text])
  })

  it('reports required and translatable toggling', () => {
    expect(
      textsOf(
        component({ headline: { type: 'string' } }),
        component({ headline: { type: 'string', 'x-quillet': { translatable: false } } }, {
          required: ['headline'],
        }),
      ),
    ).toEqual(['Changed `headline`: now required · no longer translatable'])
  })

  it('reports a constraint and a default', () => {
    expect(
      textsOf(
        component({ headline: { type: 'string', maxLength: 80 } }),
        component({ headline: { type: 'string', maxLength: 120, default: 'Hello' } }),
      ),
    ).toEqual(['Changed `headline`: max length 80 → 120 · default "" → "Hello"'])
  })

  it('reports a label and a help change', () => {
    expect(
      textsOf(
        component({ headline: { type: 'string', 'x-quillet': { label: 'Title' } } }),
        component({ headline: { type: 'string', 'x-quillet': { label: 'Headline' } } }),
      ),
    ).toEqual(['Changed `headline`: label "Title" → "Headline"'])
  })

  it('reports options added and removed', () => {
    expect(
      textsOf(
        component({ size: { type: 'string', enum: ['xs', 's', 'm'] } }),
        component({ size: { type: 'string', enum: ['s', 'm', 'xl'] } }),
      ),
    ).toEqual(['Changed `size`: options + `xl`, − `xs`'])
  })

  it('reports a reorder on its own', () => {
    const properties = { headline: { type: 'string' }, blurb: { type: 'string' }, cta: { type: 'string' } }
    expect(
      textsOf(component(properties), {
        ...component(properties),
        'x-quillet': { order: ['headline', 'cta', 'blurb'] },
      }),
    ).toEqual(['Reordered: cta moved from 3 to 2'])
  })

  it('indents a group’s own fields under the group', () => {
    const result = diffSchemas(
      component({
        address: { type: 'object', properties: { city: { type: 'string' } }, 'x-quillet': { order: ['city'] } },
      }),
      component({
        address: {
          type: 'object',
          properties: { city: { type: 'string' }, street: { type: 'string' } },
          'x-quillet': { order: ['city', 'street'] },
        },
      }),
    )
    expect(result).toMatchObject({
      describable: true,
      rows: [{ text: 'Changed `address`', rows: [{ text: 'Added `street` (Text)' }] }],
    })
  })

  it('reports the component’s own settings', () => {
    expect(
      textsOf(component({}, { title: 'Hero' }), component({}, { title: 'Hero block', 'x-quillet': { order: [], singleton: true } })),
    ).toEqual(['Settings: title "Hero" → "Hero block" · now a singleton'])
  })

  it('says nothing changed when nothing did', () => {
    const one = component({ headline: { type: 'string' } })
    expect(textsOf(one, structuredClone(one))).toEqual([])
  })

  it('refuses to describe a body that is not a builder component', () => {
    expect(diffSchemas(component({}), { type: 'object', properties: { a: { oneOf: [] } } })).toEqual({
      describable: false,
    })
  })
})
```

Run: `npm test -w apps/dashboard -- test/lib/schema-diff.test.ts` — FAIL.

- [ ] **Step 2: GREEN — the diff**

`src/lib/schema-diff.ts`. One pure function over the two bodies, and the ordering rule that makes the list readable:

```ts
/**
 * What changed between two versions of a component, field by field (§6.7).
 *
 * Over the **builder model** rather than over the raw JSON: `parseSchema`
 * already turns a body into a list of typed fields, so the diff reads "Text →
 * Long text" rather than "`x-quillet.widget` added", which is the difference
 * between a sentence and a changelog entry nobody reads. A body the parser
 * cannot describe — a hand-written schema outside the grammar — is *not*
 * described here: `describable: false`, and the caller shows the two bodies.
 *
 * Ordered by the **newer** version's order, because that is the list somebody
 * is looking at: a field moved to the top should be discussed at the top, and
 * a removal is reported where the field used to sit relative to what is left.
 *
 * Pure, and deliberately: the sheet re-derives it on every disclosure and the
 * Compare pair re-derives it on every change of either end, so nothing here
 * may fetch, cache or remember.
 */
export function diffSchemas(older: unknown, newer: unknown): DiffResult {
  const before = parseSchema(older)
  const after = parseSchema(newer)
  if (!before.buildable || !after.buildable) return { describable: false }
  return { describable: true, rows: diffComponents(before.component, after.component) }
}
```

The field comparison is one function per group of facts, each returning clauses that are joined with ` · ` — so "now required · no longer translatable" is two clauses about one field rather than two rows:

```ts
/**
 * Every clause about one field that exists in both versions.
 *
 * Clauses joined with ` · ` on one row rather than a row each, because they are
 * all answers to "what happened to `headline`": three rows about one field is
 * three places to look for one change, and the reader is scanning names.
 *
 * The order is the order somebody cares: what the field *is*, then whether it
 * is demanded, then its bounds, then what it is called. A type change makes
 * the rest of them noise, so it is first.
 */
function diffField(before: BuilderField, after: BuilderField): string[] {
  const clauses: string[] = []
  if (before.type !== after.type) {
    clauses.push(`${typeLabel(before.type)} → ${typeLabel(after.type)}`)
  } else {
    clauses.push(...diffWithinType(before, after))
  }
  if (before.required !== after.required) {
    clauses.push(after.required ? 'now required' : 'no longer required')
  }
  if (before.translatable !== after.translatable) {
    clauses.push(after.translatable ? 'now translatable' : 'no longer translatable')
  }
  clauses.push(...diffConstraints(before, after))
  clauses.push(...diffText(before, after))
  return clauses
}
```

`diffWithinType` covers the six same-type shape changes the test pins — the code language, the format (through the type label, since `date` and `datetime` are different builder types), the reference target, the embedded component, the list's item kind and the block list's allowed set:

```ts
/** The allowed components of a block list, as a set difference. */
function diffBlocks(before: string[], after: string[]): string[] {
  const added = after.filter((name) => !before.includes(name))
  const removed = before.filter((name) => !after.includes(name))
  if (added.length === 0 && removed.length === 0) return []
  const parts = [
    ...added.map((name) => `+ ${name}`),
    ...removed.map((name) => `− ${name}`),
  ]
  return [`blocks ${parts.join(', ')}`]
}
```

and the reorder row, which is only reported when it is the *only* change:

```ts
/**
 * A reorder, said once and only when nothing else moved.
 *
 * Every addition and removal shifts every field after it, so reporting a
 * position change beside them would turn one insertion into a page of
 * "moved from 4 to 5". The row is therefore computed over the fields present
 * in *both* versions, and only emitted when no field was added or removed.
 */
function diffOrder(before: BuilderField[], after: BuilderField[]): DiffRow | null { … }
```

The settings row, and the type labels, which come from `BUILDER_TYPES` so the diff and the builder's select say the same words:

```ts
/** The label the builder's Type select shows, so both screens agree. */
function typeLabel(type: BuilderType): string {
  return BUILDER_TYPES.find((entry) => entry.value === type)?.label ?? type
}
```

Run: `npm test -w apps/dashboard -- test/lib/schema-diff.test.ts` — PASS.

- [ ] **Step 3: RED — the versions sheet**

Create `apps/dashboard/test/components/versions.test.tsx`:

```tsx
it('opens from the library’s Versions action and lists every version', async () => {
  await renderRoute(`/p/${fx.project.slug}/components/hero?versions=true`)
  const sheet = await screen.findByRole('dialog', { name: 'Versions of Hero' })
  expect(within(sheet).getByText('v2')).toBeInTheDocument()
  expect(within(sheet).getByText('v1')).toBeInTheDocument()
  expect(within(sheet).getByText('Published')).toBeInTheDocument()
})

it('says what changed between a version and the one before it', async () => {
  const user = userEvent.setup()
  state.versions.set('_schemas/hero@en-US', [
    fx.versionView({ number: 2, content: { ...fx.heroSchema, title: 'Hero block' } }),
    fx.versionView({ number: 1, content: fx.heroSchema }),
  ])
  await renderRoute(`/p/${fx.project.slug}/components/hero?versions=true`)
  const sheet = await screen.findByRole('dialog', { name: 'Versions of Hero' })
  await user.click(within(sheet).getByRole('button', { name: 'What changed in v2' }))
  expect(
    within(sheet).getByText('Settings: title "Hero" → "Hero block"'),
  ).toBeInTheDocument()
})

it('says a version is the first one', async () => {
  const user = userEvent.setup()
  …
  await user.click(within(sheet).getByRole('button', { name: 'What changed in v1' }))
  expect(within(sheet).getByText('First version.')).toBeInTheDocument()
})

it('compares any two versions', async () => {
  const user = userEvent.setup()
  state.versions.set('_schemas/hero@en-US', [
    fx.versionView({ number: 4, content: withField('cta', { $ref: 'cta' }) }),
    fx.versionView({ number: 3, content: fx.heroSchema }),
    fx.versionView({ number: 2, content: fx.heroSchema }),
    fx.versionView({ number: 1, content: { type: 'object', title: 'Hero', properties: {} } }),
  ])
  await renderRoute(`/p/${fx.project.slug}/components/hero?versions=true`)
  const sheet = await screen.findByRole('dialog', { name: 'Versions of Hero' })
  await user.click(within(sheet).getByRole('combobox', { name: 'From' }))
  await user.click(screen.getByRole('option', { name: 'v2' }))
  await user.click(within(sheet).getByRole('combobox', { name: 'To' }))
  await user.click(screen.getByRole('option', { name: 'v4' }))
  expect(within(sheet).getByText('From v2 to v4')).toBeInTheDocument()
  expect(within(sheet).getByText(/Added `cta`/)).toBeInTheDocument()
})

it('shows the two bodies when a version is not a builder component', async () => {
  const user = userEvent.setup()
  state.versions.set('_schemas/hero@en-US', [
    fx.versionView({ number: 2, content: { type: 'object', properties: { a: { oneOf: [] } } } }),
    fx.versionView({ number: 1, content: fx.heroSchema }),
  ])
  …
  expect(
    within(sheet).getByText('This version is not a builder component; compare the JSON.'),
  ).toBeInTheDocument()
  expect(within(sheet).getAllByRole('textbox', { name: /^v[12]$/ })).toHaveLength(2)
})

it('offers the JSON under every field diff too', async () => {
  const user = userEvent.setup()
  …
  await user.click(within(sheet).getByRole('button', { name: 'Show JSON' }))
  expect(within(sheet).getAllByRole('textbox', { name: /^v[12]$/ })).toHaveLength(2)
})

it('restores an old version as a new draft', async () => {
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/components/hero?versions=true`)
  const sheet = await screen.findByRole('dialog', { name: 'Versions of Hero' })
  const row = within(sheet).getByRole('listitem', { name: /v1/ })
  await user.click(within(row).getByRole('button', { name: 'Restore as new draft' }))
  await waitFor(() => expect(state.documents.get('_schemas/hero@en-US')!.version).toBe(3))
  expect(state.versions.get('_schemas/hero@en-US')![0].message).toBe('Restored v1')
  // And the builder is now on the restored body.
  expect(await screen.findByLabelText('Title')).toHaveValue('Hero')
})

it('shows a restore refusal inside the sheet', async () => {
  server.use(
    http.put('/api/v1/projects/:project/envs/:env/documents/*', () =>
      HttpResponse.json(
        {
          error: 'validation_failed',
          message: 'Could not save the document.',
          fields: { 'content.x-quillet.order': 'List every field: "cta" is missing.' },
        },
        { status: 422 },
      ),
    ),
  )
  …
  expect(
    await within(sheet).findByText(
      'Could not restore this version — x-quillet.order: List every field: "cta" is missing.',
    ),
  ).toBeInTheDocument()
})

it('has four states', async () => {
  // Loading, error + Retry, "No versions yet", and the list.
  …
})
```

Run it — FAIL.

- [ ] **Step 4: GREEN — the versions sheet**

`src/components/components/component-versions.tsx` is `history-sheet.tsx` + `version-list.tsx` with the bodies asked for and the diff added:

```tsx
/**
 * A component's history, with what changed between one version and the next
 * (§6.7).
 *
 * `bodies: true`, which is the one difference from the document editor's
 * history sheet: a diff needs the bodies, and the route's default omits them
 * because most histories are read for their dates. A component's history is
 * short — it is a file somebody edits by hand — so the extra weight is a few
 * kilobytes, and the alternative is a request per disclosure.
 *
 * The request waits for the sheet to open, as the editor's does. Restore is
 * the existing gesture, unchanged: a `PUT` of the old body with
 * `message: "Restored v<n>"`, which appends a version rather than rewinding to
 * one — history is append-only and a restore is an edit like any other.
 */
const RESTORE_FAILED = 'Could not restore this version'
```

`SchemaDiffView` draws the rows, and falls back to the two bodies:

```tsx
/**
 * The diff, or the two bodies when there is no diff to draw.
 *
 * Both, in fact: the JSON is offered under every field diff as **Show JSON**,
 * because a sentence about a change is a summary and somebody about to restore
 * a version wants to read the thing. Read-only CodeMirror, side by side at
 * 1280 and stacked at 1024 — two editors at 512 px each is two editors nobody
 * can read.
 */
const NOT_A_COMPONENT = 'This version is not a builder component; compare the JSON.'
const FIRST = 'First version.'
```

Nested rows are indented by a nested `<ul>` rather than by padding, so the structure is in the markup a screen reader walks. The row kinds carry their word — `Added`, `Removed`, `Changed`, `Reordered`, `Settings` — in a `<strong>`, so colour is never the sole carrier (§9.4).

`component-builder.tsx` swaps `HistorySheet` for `ComponentVersions` and drives its `open` from `?versions=`, so the library's Versions link opens it on arrival.

Run: `npm test -w apps/dashboard -- test/components/versions.test.tsx` and `npm run lint` — PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/dashboard/src apps/dashboard/test
git commit -m "feat(dashboard): say what changed between two versions of a component

A component's history was a list of dates and messages, which answers none of
the questions somebody about to restore one has. The diff reads the two bodies
as builder models and reports fields — added, removed, retyped, re-bounded,
reordered — so "Added \`cta\` (Component: cta)" replaces a JSON comparison
nobody was going to do. A version outside the grammar is not described at all;
the two bodies are shown instead, which is the honest answer."
```

---

### Task 6: Singletons in the tree and the editor

**Files:**
- Modify: `src/components/docs/tree-node.tsx`, `src/lib/tree.ts`, `src/components/docs/{rename-dialog,delete-document,row-menu}.tsx`, `src/components/editor/{document-editor,metadata-form}.tsx`
- Test: `test/docs/singletons.test.tsx`, `test/editor/singleton-editor.test.tsx`

**Interfaces:**
- Consumes: `SINGLETONS_SEGMENT`, `isSingletonKey` (Task 1); `DocumentView.schemaSource === 'singleton'` (the API contract).
- Produces: `tree-node.tsx` draws a `Pin` icon with the accessible name `Singleton` on a document under `_singletons/`, and the folder itself with the same icon.
- Produces: `metadata-form.tsx` shows no Schema select on a singleton's instance and one sentence in its place.
- Produces: `isReservedFolder(prefix): boolean` in `src/lib/tree.ts` — true for `_schemas/` and `_singletons/`, read by the tree's ordering and by the New document dialog's folder list.

- [ ] **Step 1: RED — the tree and the editor know a singleton**

Create `apps/dashboard/test/docs/singletons.test.tsx`:

```tsx
it('draws a singleton’s instance with a pin', async () => {
  state.documents.set(
    '_singletons/settings@en-US',
    fx.documentView({ key: '_singletons/settings', content: { siteName: 'Acme' } }),
  )
  await renderRoute(`/p/${fx.project.slug}/docs?prefix=_singletons/`)
  const tree = await screen.findByRole('tree', { name: 'Documents' })
  expect(within(tree).getByRole('img', { name: 'Singleton' })).toBeInTheDocument()
})

it('lists the singletons folder beside the components one, both reserved', async () => {
  …
  const folders = within(tree).getAllByRole('treeitem').map((row) => row.getAttribute('aria-label'))
  expect(folders.slice(0, 2)).toEqual(['_schemas', '_singletons'])
})

it('cannot be renamed or deleted from the tree', async () => {
  const user = userEvent.setup()
  …
  await user.click(within(row).getByRole('button', { name: 'Actions for settings' }))
  expect(screen.getByRole('menuitem', { name: 'Rename (F2)' })).toHaveAttribute(
    'aria-disabled',
    'true',
  )
  expect(
    screen.getByText('A singleton lives at a fixed key; delete its component to remove it.'),
  ).toBeInTheDocument()
})
```

Create `apps/dashboard/test/editor/singleton-editor.test.tsx`:

```tsx
it('says a singleton is bound to its component, with no select', async () => {
  state.documents.set(
    '_singletons/settings@en-US',
    fx.documentView({ key: '_singletons/settings', content: { siteName: 'Acme' } }),
  )
  await renderRoute(`/p/${fx.project.slug}/docs/_singletons/settings?locale=en-US`)
  expect(await screen.findByLabelText('siteName')).toHaveValue('Acme')
  expect(screen.queryByRole('combobox', { name: 'Schema' })).toBeNull()
  expect(
    screen.getByText('This is the one instance of the Settings component.'),
  ).toBeInTheDocument()
})

it('opens on the form view, because the binding is implicit', async () => {
  …
  expect(await screen.findByRole('tab', { name: 'Form' })).toHaveAttribute('aria-selected', 'true')
})

it('translates like any document', async () => {
  …
  await renderRoute(`/p/${fx.project.slug}/docs/_singletons/settings?locale=de-DE`)
  expect(await screen.findByText('This document has no de-DE translation yet.')).toBeInTheDocument()
})

it('shows the API’s refusal of a second instance under the Schema select', async () => {
  server.use(
    http.put('/api/v1/projects/:project/envs/:env/documents/*', () =>
      HttpResponse.json(
        {
          error: 'validation_failed',
          message: 'Could not save the document.',
          fields: {
            schema: '`settings` is a singleton; its one instance is `_singletons/settings`.',
          },
        },
        { status: 422 },
      ),
    ),
  )
  const user = userEvent.setup()
  await renderRoute(`/p/${fx.project.slug}/docs/landing/spring?locale=en-US`)
  await user.click(await screen.findByRole('combobox', { name: 'Schema' }))
  await user.click(screen.getByRole('option', { name: 'settings' }))
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(
    await screen.findByText('`settings` is a singleton; its one instance is `_singletons/settings`.'),
  ).toBeInTheDocument()
})
```

Run both — FAIL.

- [ ] **Step 2: GREEN — the tree, the row menu and the metadata form**

`src/components/docs/tree-node.tsx` gains one branch beside the schema one:

```tsx
/**
 * Which icon a row draws, which is a question about what the key *is*.
 *
 * Three answers rather than two now. A `_schemas/` document is a component,
 * and `Braces` says "this is a shape"; a `_singletons/` document is one
 * instance of one, and `Pin` says "this is the only one of these, and it lives
 * here". Both are named, because an icon with no accessible name is decoration
 * and neither of these is (§9.4).
 */
function iconFor(key: string): { Icon: typeof FileText; name: string } {
  if (isSchemaKey(key)) return { Icon: Braces, name: 'Schema' }
  if (isSingletonKey(key)) return { Icon: Pin, name: 'Singleton' }
  return { Icon: FileText, name: 'Document' }
}
```

`src/lib/tree.ts` gains the predicate the ordering and the folder lists share:

```ts
/**
 * Whether this folder is one the API reserves.
 *
 * `_schemas/` and `_singletons/` — the two holes in the key grammar, and the
 * two folders nobody creates a document in by hand. Both sort first in the
 * tree, so the folders somebody made are not below the ones the system did,
 * and both are left out of the New document dialog's Folder list: a document
 * created into either would be refused by the key rule or bound by the
 * singleton rule, and a dialog that offers a refusal is a dialog that wasted a
 * round trip.
 */
export function isReservedFolder(prefix: string): boolean {
  return prefix === `${SCHEMAS_SEGMENT}/` || prefix === `${SINGLETONS_SEGMENT}/`
}
```

`row-menu.tsx` disables Rename and Delete on a singleton's instance with one sentence:

```tsx
/**
 * Why a singleton's instance cannot be renamed or deleted from here.
 *
 * The key is the binding (§6.6): renamed, it is a document naming a component
 * that no longer has an instance at the key the API expects; deleted, the
 * library offers to create it again on the next Open instance, which is not a
 * deletion so much as a round trip. The operation somebody actually wants is
 * on the component, so the sentence points there.
 */
const SINGLETON_FIXED = 'A singleton lives at a fixed key; delete its component to remove it.'
```

`metadata-form.tsx`: `schemaSource === 'singleton'` draws no select — there is nothing to choose, and the API refuses a `schema` on the key — and one sentence in its place:

```tsx
/** What a singleton's instance says where the Schema select would be (§6.6). */
function singletonNote(label: string): string {
  return `This is the one instance of the ${label} component.`
}
```

The existing `schemaSource` switch — `folder` → "Inherited from folder: X", `document` → "Inherit from folder", `null` → "None" (ruling R9) — gains the fourth case and is otherwise untouched.

Run: `npm test -w apps/dashboard -- test/docs test/editor` and `npm run lint` — PASS.

- [ ] **Step 3: Commit**

```bash
git add apps/dashboard/src apps/dashboard/test
git commit -m "feat(dashboard): show a singleton for what it is

_singletons/ is content the tree lists and delivery serves, so the folder and
its one document need an icon and a name of their own — and the row's rename
and delete point at the component instead, because the key is the binding. The
editor drops the Schema select on it: there is nothing to choose, and the API
refuses a schema on that key."
```

---

### Task 7: The README

**Files:**
- Modify: `README.md`

**Interfaces:**
- Produces: a `## Components` section replacing the dashboard half of `## Schemas and references`, covering the builder, the JSON tab, `quillet/schemas/*.json`, `quillet/types.d.ts` and `quillet.config.ts`'s `schemas: true`; the walkthrough's schema steps rewritten around the builder; the verification table's row for `components.spec.ts`.

- [ ] **Step 1: Write the Components section**

After `## Schemas and references` — which keeps its `curl` walk, because that is the API's own story — add:

```markdown
## Components

A **component** is a reusable shape of content: a hero, a call to action, a page
made of sections. In the dashboard it is built with a form; underneath it is a
JSON Schema stored as the document `_schemas/<name>`, which is why the API, the
files and the generated types all keep saying *schema*.

**The builder.** **Components** in the sidebar lists every component in the
environment — its title, how many fields it has, what it embeds, its draft and
published versions, and how many instances exist. **New component** asks for a
name and opens the builder: add a field, name it, pick a type, mark it required,
and drag it (or press Alt+Up / Alt+Down) into place. A field is one of twenty-two
types, in five groups:

| Group | Types |
| --- | --- |
| Text | Text, Long text, Markdown, Rich text, Code |
| Values | Number, Integer, Boolean, Select, Date, Date and time, URL, Email |
| Media | Image, Video, File |
| Links | Link, Reference |
| Structure | List, Group, Component, Block list |

**Component** embeds another component's fields inline; **Block list** is a list
whose items may each be one of several components — which is how a page is made
of sections. Components may nest five levels deep and may not contain
themselves. **Reference** holds a pointer at another document, which delivery
inlines; **Link** holds a web address or a document key, which delivery leaves
alone.

Component-level settings sit above the field list: **Title** and
**Description** (the description becomes the doc comment in the generated
types), **Preview field** — the text field whose value labels an instance in
lists and pickers — and **Singleton**, which means the component has exactly one
instance, at `_singletons/<name>`.

**The JSON tab** is the same draft as the wire format. Anything the builder can
express round-trips between the two without loss. A component with a keyword the
builder has no control for — an `examples`, a `pattern`, a `oneOf` outside a
block list — opens in the JSON tab with the Builder tab unavailable and a
sentence naming the keyword and the field: the builder never rewrites a
component it could not open.

**Instances.** A component's row offers **New instance**, which asks for a
folder and a key and seeds the document from the component — every required
field at its default or the emptiest value of its type — so the first save is
not a refusal. The instance opens in the form view with every field drawn. A
singleton's row offers **Open instance** instead, and creates
`_singletons/<name>` the first time.

**Translations.** An instance is one document per locale with per-field
fallback. A field the component marks **not translatable** is *shared*: it
exists in the default locale only, is not drawn on a translation at all, and a
save that tried to set it in another locale is refused. Inside a List or a Block
list the flag does nothing — an array is translated whole — and the builder says
so.

**Versions.** **Versions** on a component's row lists every version with a
**What changed** disclosure — *Added `cta` (Component: cta)*, *Changed
`blurb`: Text → Long text*, *Reordered: cta moved from 3 to 2* — and a
**Compare** pair for any two. **Restore as new draft** appends the old body as
a new version.

**In the repository.** `quillet types` and the **Download types** menu write the
same file, and the sync layout puts everything in one place:

```
quillet.config.ts     sync: [...], schemas: true
quillet.lock
content/              documents, including content/_singletons/settings.en-US.json
quillet/
  schemas/
    page.json         the exact body of _schemas/page
    hero.json
    cta.json
  types.d.ts          GET …/types; `quillet types --draft` writes ?draft=1
```

`schemas: true` in `quillet.config.ts` is sugar for one scope entry —
`{ prefix: '_schemas/', locales: [<defaultLocale>] }` — whose files live under
`quillet/schemas/` and carry no locale suffix, because a component exists in the
default locale only. A file there is the body alone; on push the CLI sets the
document title from the body's root `title`, so a component written in code
needs no sidecar. `quillet/types.d.ts` is generated output: written on every
`pull` and on `quillet types`, never pushed.

The generated types name an embedded component, discriminate a block list, and
declare `Link` and `Asset`:

```ts
export type Link = { label?: string; href: string; ref?: never } | { label?: string; ref: string; href?: never }

export interface Page { title: string; sections?: Array<Hero | Cta> }
export interface Hero { _component?: "hero"; headline: string; image?: Asset; cta?: Cta }
export interface Cta { _component?: "cta"; label: string; link: Link }
```

so a site can `switch (section._component)`.
```

- [ ] **Step 2: Rewrite the walkthrough's schema steps**

Steps 16–24 of **Testing the prototype** currently type JSON into the New schema
dialog. Replace them with the builder, keeping the numbering and the
one-action-per-step shape, and add the §4.4 walk as new steps. Steps 16–19
become:

```markdown
16. **Press Components** in the sidebar — "No components yet" and a **New component** button. Press it: Name `cta`, **Create component** — the builder opens at `/p/handbook/components/cta` on an empty field list.
17. **Build the CTA:** Title `CTA`. **Add field** — Name `label`, Type **Text**, tick **Required**. **Add field** — Name `link`, Type **Link**, tick **Required**. Preview field `label`. **Save** — `v2` beside Save. **Publish** — **Published v2**.
18. **Build the hero:** **Components** → **New component** `hero`, Title `Hero`. **Add field** `headline` (Text, Required), `image` (Image, Accept `image/*`), `cta` (Component → **CTA**), `sku` (Text, **untick Translatable**). Preview field `headline`. **Save**, **Publish**.
19. **Build the page:** **New component** `page`, Title `Page`. **Add field** `title` (Text, Required), `sections` (Block list → **Hero**, **CTA**, Maximum items 20). Preview field `title`. **Save**, **Publish** — the library now lists three components, and the `page` row reads "Embeds cta, hero".
```

and steps 20–24 make the instance, translate it and read it through delivery:

```markdown
20. **Bind a folder:** **Documents** → **New document** `landing/_index` (Structured), type `{"defaultSchema": "page"}`, **Save**.
21. **New instance:** **Components** → the `page` row's ⋮ → **New instance** — Folder `landing/`, Key `spring`, **Create instance**. The editor opens on the form with a `title` box and an empty `sections` list; type `Spring sale` in `title`.
22. **Add two blocks:** press **Add block** → **Hero**. The block draws `headline`, `image`, `cta` and `sku`; type `Everything is 20% off`, press **Choose an image** and pick one, and fill the nested **cta** — `label` `Shop now`, Link **A web address** `https://shop.example/sale`. Press **Add block** → **CTA**, `label` `Questions?`, Link **A document in this project** → `support/contact`. **Save**, **Publish**.
23. **Translate it:** switch the locale to **de-DE**, **Start the de-DE translation** — `sku` is not drawn, and the hero block says nothing about it: it is shared from en-US. Type `Frühjahrsangebot` in `title`, **Save**, **Publish**.
24. **Read it through delivery:** `curl -s -u 'qk_…:qs_…' 'http://localhost:3000/d/v1/handbook/main/content/landing/spring?locale=de-DE'` — each section carries `_component`, the image is inlined with its `url` and `variants`, the CTA's `link.ref` is still the key `support/contact`, `title` is the German one, and `_meta.fallbacks` does **not** list `sections.0.sku`: a shared field is not a fallback.
```

The later steps keep their numbers; step 23's old "component slot" content is
now step 19's Block list, and the reference picker it demonstrated is step 22's
**A document in this project**.

- [ ] **Step 3: Update the verification table and the dashboard summary**

In **Browser verification**, `schemas.spec.ts` becomes:

```markdown
| `components.spec.ts`       | The Components library and the builder: three components built through the form, a page instance made of two blocks with an embedded component, an image and a link, translated and delivered; a reorder that survives a reload; the Builder tab refusing a hand-edited keyword; a cycle refused; Versions and Restore; Delete refused while something uses it; a singleton's one instance.                                    |
```

and "The suite is nine files" becomes "The suite is nine files" still — `schemas.spec.ts` is renamed rather than added — with the sentence about the shared seed gaining the components seeder:

```markdown
The worker's shared seed — two projects, an owner and an editor — is read-only
and binds no folder to a component. A spec that needs the form view, a
component's refusal or its instance count calls `bindLandingSchema(request,
slug, name)` from `e2e/seeders.ts` on a project of its own, or
`seedComponents(request, slug)` for the `cta`/`hero`/`page` set of the
component-builder design §4.4.
```

The **Testing the prototype** summary paragraph near line 512 gains one clause
about the builder, and the spec list in the verification preamble gains
`2026-09-12-quillet-component-builder-design.md`.

- [ ] **Step 4: Commit**

```bash
git add README.md
git commit -m "docs: the components section

The README explained schemas as JSON somebody curls, which is true of the API
and is not how anybody uses the dashboard. The Components section says what a
component is, what a field may be, how a page is made of blocks, what a shared
field means for a translation, and where all of it lands in a repository — and
the walkthrough builds the three components rather than typing a schema into a
dialog."
```

---

### Task 8: Migrate the e2e suite to Components

**Files:**
- Rename: `e2e/schemas.spec.ts` → `e2e/components.spec.ts` (rewritten)
- Modify: `e2e/component-states.spec.ts`, `e2e/a11y.spec.ts`, `e2e/form-view.spec.ts`, `e2e/flow.spec.ts`, `e2e/editor-schema.spec.ts`, `e2e/seeders.ts`, `e2e/helpers.ts`
- Modify: `apps/dashboard/playwright.config.ts` (nothing structural — the two projects stay; this task adds no third)

**Interfaces:**
- Produces: `e2e/seeders.ts` — `seedComponents(request, slug): Promise<void>`, writing and publishing `cta`, `hero` and `page` exactly as §4.4 defines them, plus `settings` as a singleton; `bindLandingSchema` keeps its signature.
- Produces: `e2e/helpers.ts` — `addBlock(page, kind)`, `openComponent(page, slug, name)` and `fieldRow(page, name)`, the three gestures every spec here repeats.

- [ ] **Step 1: Kill the stray servers and check the suite is green before touching it**

```bash
source ~/.nvm/nvm.sh && nvm use 26
docker compose up -d
lsof -ti tcp:3000 -ti tcp:5173 | xargs -r kill
npm run e2e -w apps/dashboard
```

Expected: green at both widths. Playwright reuses a dev server on either port, so a survivor from an earlier session would run this suite against a build nobody configured — which is why the kill is a step and not a note.

- [ ] **Step 2: The seeder**

`e2e/seeders.ts` gains the §4.4 set, written and published through the API so a spec starts from a working library:

```ts
/**
 * The three components of the component-builder design §4.4, plus a singleton.
 *
 * Written through the API rather than through the builder, because most specs
 * here are about something *else* — an instance, a translation, a delete
 * refusal — and building three components through the form first would be
 * three minutes per spec proving what `components.spec.ts` proves once.
 *
 * Published, because an instance cannot be published against an unpublished
 * component and a block list's `$ref`s must be live.
 */
export async function seedComponents(request: APIRequestContext, slug: string): Promise<void> {
  for (const [name, body] of [
    ['cta', CTA],
    ['hero', HERO],
    ['page', PAGE],
    ['settings', SETTINGS],
  ] as const) {
    await putDocument(request, { slug, key: `_schemas/${name}`, type: 'json', content: body })
  }
  // In dependency order: the API refuses to publish a component whose bare
  // `$ref`s are not live, so `cta` before `hero` before `page`.
  for (const name of ['cta', 'hero', 'page', 'settings']) {
    await publish(request, { slug, keys: [`_schemas/${name}`] })
  }
}
```

with the four bodies as constants in the file, region-qualified nowhere (a component has no locale) but written in the project's `en-US`.

`e2e/helpers.ts` gains the three repeated gestures:

```ts
/** Opens a component in the builder and waits for the field list. */
export async function openComponent(page: Page, slug: string, name: string): Promise<void> {
  await page.goto(`/p/${slug}/components/${name}`)
  await expect(page.getByRole('list', { name: 'Fields' })).toBeVisible()
}

/** One row of the builder's field list, by the field's name. */
export function fieldRow(page: Page, name: string): Locator {
  return page.getByRole('listitem', { name: new RegExp(`^${name}`) })
}

/** Appends a block of the named kind and waits for its fieldset. */
export async function addBlock(page: Page, kind: string): Promise<Locator> {
  const before = await page.getByRole('group', { name: new RegExp(`, block \\d+ of \\d+$`) }).count()
  await page.getByRole('button', { name: 'Add block' }).click()
  await page.getByRole('menuitem', { name: kind }).click()
  const block = page.getByRole('group', { name: new RegExp(`^${kind}, block ${before + 1} of `) })
  await expect(block).toBeVisible()
  return block
}
```

- [ ] **Step 3: Write `components.spec.ts`**

`e2e/components.spec.ts` replaces `schemas.spec.ts` and proves §12.1–§12.8 against the real API. Nine tests, each on a project of its own:

```ts
/**
 * What the Components library and the builder are *for* (design §3–§6).
 *
 * Driven through the screen rather than through the API, because every one of
 * these is a gesture — a field added and dragged, a tab that refuses itself, a
 * block chosen from a menu, a restore — and none is proven by the endpoint
 * answering. The screens' four states are photographed next door in
 * `component-states.spec.ts`.
 *
 * Every test creates a project of its own. The worker's shared seed is
 * read-only, and a component written into it is a component every other spec
 * assigned to that worker then sees — `component-states.spec.ts` counts icons
 * in exactly that tree.
 */

test('builds the three components of §4.4 through the form, and the JSON tab shows the emission', async ({ page }) => {
  const slug = await createProject(page.request, { slug: `builder-${unique()}`, name: 'Builder' })
  await page.goto(`/p/${slug}/components`)

  // cta
  await page.getByRole('button', { name: 'New component' }).click()
  await page.getByLabel('Name').fill('cta')
  await page.getByRole('button', { name: 'Create component' }).click()
  await page.getByLabel('Title').fill('CTA')
  await page.getByRole('button', { name: 'Add field' }).click()
  await page.getByLabel('Name').last().fill('label')
  await fieldRow(page, 'label').getByRole('checkbox', { name: 'Required' }).check()
  await page.getByRole('button', { name: 'Add field' }).click()
  await page.getByLabel('Name').last().fill('link')
  await fieldRow(page, 'link').getByRole('combobox', { name: 'Type' }).click()
  await page.getByRole('option', { name: 'Link' }).click()
  await fieldRow(page, 'link').getByRole('checkbox', { name: 'Required' }).check()
  await page.getByRole('combobox', { name: 'Preview field' }).click()
  await page.getByRole('option', { name: 'label' }).click()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved.')).toBeVisible()
  await page.getByRole('button', { name: 'Publish' }).click()

  // The JSON tab holds exactly §3.5's emission.
  await page.getByRole('tab', { name: 'JSON' }).click()
  const text = await page.getByRole('textbox', { name: 'Component' }).textContent()
  expect(JSON.parse(text!)).toEqual({
    type: 'object',
    title: 'CTA',
    properties: {
      label: { type: 'string' },
      link: { type: 'object', 'x-quillet': { widget: 'link' } },
    },
    required: ['label', 'link'],
    additionalProperties: false,
    'x-quillet': { preview: 'label', order: ['label', 'link'] },
  })

  // hero and page, the same way…
  await shot(page, 'builder-page')
})

test('a keyboard reorder survives the save and the reload', async ({ page }) => {
  const slug = await createProject(page.request, { slug: `order-${unique()}`, name: 'Order' })
  await seedComponents(page.request, slug)
  await openComponent(page, slug, 'hero')

  await fieldRow(page, 'image').getByRole('button', { name: 'Move image' }).focus()
  await page.keyboard.press('Alt+ArrowUp')
  await expect(page.getByText('image moved to position 1 of 4.')).toBeVisible()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved.')).toBeVisible()

  // The regression §2.2 exists for: `contentHash` canonicalises by sorted key,
  // so an order in key position would hash equal to the head and the save
  // would be a no-op. Reloaded, the order has to be the one that was set.
  await page.reload()
  const rows = page.getByRole('list', { name: 'Fields' }).getByRole('listitem')
  await expect(rows.first()).toHaveAccessibleName(/^image/)
})

test('a hand-edited keyword closes the builder tab and says which one', async ({ page }) => {
  …
  await page.getByRole('tab', { name: 'JSON' }).click()
  const editor = page.getByRole('textbox', { name: 'Component' })
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('{"type":"object","title":"Hero","properties":{"headline":{"type":"string","examples":["Hi"]}}}')

  const builder = page.getByRole('tab', { name: 'Builder' })
  await expect(builder).toHaveAttribute('aria-disabled', 'true')
  await expect(
    page.getByText(
      'This component uses `examples` on `headline`, which the builder has no control for. Edit it as JSON.',
    ),
  ).toBeVisible()
  await shot(page, 'builder-json-only')
})

test('refuses a component that would contain itself, under the target', async ({ page }) => {
  const slug = await createProject(page.request, { slug: `cycle-${unique()}`, name: 'Cycle' })
  await seedComponents(page.request, slug)
  await openComponent(page, slug, 'hero')

  await page.getByRole('button', { name: 'Add field' }).click()
  await page.getByLabel('Name').last().fill('self')
  const row = fieldRow(page, 'self')
  await row.getByRole('combobox', { name: 'Type' }).click()
  await page.getByRole('option', { name: 'Component' }).click()
  // The picker excludes this component, so a cycle has to be made through
  // another one: `page` embeds `hero`, so `hero` embedding `page` closes it.
  await row.getByRole('combobox', { name: 'Target' }).click()
  await page.getByRole('option', { name: 'Page' }).click()
  await page.getByRole('button', { name: 'Save' }).click()

  await expect(row.getByText('`hero` would contain itself through `self`.')).toBeVisible()
})

test('makes a page out of two blocks, publishes it, and delivery answers §4.4’s shape', async ({ page, request }) => {
  const slug = await createProject(page.request, { slug: `blocks-${unique()}`, name: 'Blocks' })
  await seedComponents(page.request, slug)
  await bindLandingSchema(page.request, slug, 'page')
  const asset = await uploadAsset(page.request, slug, 'one.png')
  await putDocument(page.request, { slug, key: 'support/contact', type: 'json', content: {} })

  await page.goto(`/p/${slug}/components`)
  await page.getByRole('row', { name: /^Page/ }).getByRole('button', { name: 'Actions for Page' }).click()
  await page.getByRole('menuitem', { name: 'New instance' }).click()
  await page.getByRole('combobox', { name: 'Folder' }).click()
  await page.getByRole('option', { name: 'landing/' }).click()
  await page.getByLabel('Key').fill('spring')
  await page.getByRole('button', { name: 'Create instance' }).click()

  await page.getByLabel('title').fill('Spring sale')
  const hero = await addBlock(page, 'Hero')
  await hero.getByLabel('headline').fill('Everything is 20% off')
  await hero.getByRole('button', { name: 'Choose an image' }).click()
  await page.getByRole('option', { name: /one\.png/ }).click()
  await page.getByRole('button', { name: 'Choose' }).click()
  const cta = hero.getByRole('group', { name: 'cta' })
  await cta.getByLabel('label').fill('Shop now')
  await cta.getByLabel('Address').fill('https://shop.example/sale')

  const second = await addBlock(page, 'CTA')
  await second.getByLabel('label').fill('Questions?')
  await second.getByRole('radio', { name: 'A document in this project' }).check()
  await second.getByRole('combobox', { name: 'Document' }).click()
  await page.getByRole('option', { name: /support\/contact/ }).click()

  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('button', { name: 'Publish' }).click()
  await expect(page.getByText(/^Published v/)).toBeVisible()
  await shot(page, 'instance-blocks')

  const key = await createDeliveryKey(page.request, slug)
  const delivered = await readDelivery(request, key, slug, 'landing/spring')
  expect(delivered.content.sections[0]).toMatchObject({
    _component: 'hero',
    headline: 'Everything is 20% off',
    image: { id: asset.id, mime: 'image/png' },
    cta: { label: 'Shop now', link: { href: 'https://shop.example/sale' } },
  })
  expect(delivered.content.sections[1]).toMatchObject({
    _component: 'cta',
    link: { ref: 'support/contact' },
  })
  expect(delivered._meta.assets).toContainEqual({ path: 'sections.0.image', id: asset.id })
  expect(delivered._meta.refs).toEqual([])
})

test('a shared field is hidden on a translation and served from the default locale', async ({ page, request }) => {
  …
  await page.goto(`/p/${slug}/docs/landing/spring?locale=de-DE`)
  await page.getByRole('button', { name: 'Start the de-DE translation' }).click()
  await page.getByLabel('title').fill('Frühjahrsangebot')
  // `hero.sku` is shared, so it is not drawn at the root of the hero; inside a
  // block list it is, because an array is translated whole.
  await expect(page.getByText('Shared across locales.')).toBeVisible()
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('button', { name: 'Publish' }).click()

  const delivered = await readDelivery(request, key, slug, 'landing/spring', 'de-DE')
  expect(delivered.content.title).toBe('Frühjahrsangebot')
  expect(delivered._meta.fallbacks).not.toContain('sku')
})

test('Versions says what changed and restores an old body as a new draft', async ({ page }) => {
  …
  await page.getByRole('button', { name: 'What changed in v3' }).click()
  await expect(page.getByText(/Added `cta`/)).toBeVisible()
  await page.getByRole('listitem', { name: /v2/ }).getByRole('button', { name: 'Restore as new draft' }).click()
  await expect(page.getByText('v4')).toBeVisible()
  await shot(page, 'component-versions')
})

test('Delete is refused while a component is embedded, and allowed once it is not', async ({ page }) => {
  const slug = await createProject(page.request, { slug: `delete-${unique()}`, name: 'Delete' })
  await seedComponents(page.request, slug)
  await page.goto(`/p/${slug}/components`)

  await page.getByRole('row', { name: /^Hero/ }).getByRole('button', { name: 'Actions for Hero' }).click()
  await expect(page.getByRole('menuitem', { name: 'Delete' })).toHaveAttribute('aria-disabled', 'true')
  await expect(page.getByText('Embedded by Page')).toBeVisible()
  await page.keyboard.press('Escape')

  // Delete `page` first, then `hero` is free.
  await page.getByRole('row', { name: /^Page/ }).getByRole('button', { name: 'Actions for Page' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByRole('button', { name: 'Delete component' }).click()
  await expect(page.getByRole('row', { name: /^Page/ })).toHaveCount(0)

  await page.getByRole('row', { name: /^Hero/ }).getByRole('button', { name: 'Actions for Hero' }).click()
  await expect(page.getByRole('menuitem', { name: 'Delete' })).not.toHaveAttribute('aria-disabled', 'true')
})

test('a singleton has one instance, and no way to make another', async ({ page }) => {
  const slug = await createProject(page.request, { slug: `single-${unique()}`, name: 'Single' })
  await seedComponents(page.request, slug)
  await page.goto(`/p/${slug}/components`)

  const row = page.getByRole('row', { name: /^Settings/ })
  await expect(row.getByText('Singleton · not created yet')).toBeVisible()
  await row.getByRole('button', { name: 'Actions for Settings' }).click()
  await expect(page.getByRole('menuitem', { name: 'New instance' })).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'Open instance' }).click()

  await expect(page).toHaveURL(new RegExp(`/p/${slug}/docs/_singletons/settings`))
  await expect(page.getByText('This is the one instance of the Settings component.')).toBeVisible()
  await page.getByLabel('siteName').fill('Acme')
  await page.getByRole('button', { name: 'Save' }).click()

  await page.goto(`/p/${slug}/components`)
  await expect(row.getByRole('link', { name: 'Singleton' })).toBeVisible()
})
```

`uploadAsset`, `createDeliveryKey` and `readDelivery` are `helpers.ts`'s existing helpers where they exist (the file-storage slice adds `uploadAsset`); where it has not merged, the image step is skipped with a comment naming the dependency, and the delivery assertion drops the `image` and `_meta.assets` clauses:

```ts
/**
 * Whether this build has the Media section (file storage §9).
 *
 * The plans are ordered, but a branch with this slice and not that one must
 * still run the suite: the block-list test's image step and the delivery
 * assertion about `_meta.assets` are skipped rather than failed, with the
 * dependency named in the skip reason so nobody mistakes a skip for a pass.
 */
const HAS_MEDIA = await fileExists('src/components/media/asset-field.tsx')
```

- [ ] **Step 4: Migrate `component-states.spec.ts`, `a11y.spec.ts` and the rest**

`component-states.spec.ts`: the `the schemas page` describe becomes `the components page` — the addresses become `/components`, `Loading schemas` becomes `Loading components`, `No schemas yet` becomes `No components yet`, the table's name becomes `Components`, and the shot names become `components-loading`, `components-empty`, `components-error`, `components-populated`. The New schema dialog's two shots (`schemas-new`, `schemas-new-invalid`) become the builder's: `builder-empty` (a new component, field list empty), `builder-field` (one field expanded), `builder-json` (the JSON tab with the problem list), `builder-blocked` (the Builder tab disabled with its sentence). Four new blocks photograph the screens this plan added, each in each state it has:

```ts
// --- The builder ------------------------------------------------------------
// --- The block editor -------------------------------------------------------
// --- The Instances sheet ----------------------------------------------------
// --- The Versions sheet -----------------------------------------------------
```

each with `stall`, `serverError` and the populated shot, and each audited with axe at both widths as the file already audits everything else. The tree test's `_schemas/` icon count keeps its number and gains `_singletons/`:

```ts
test('the components and singletons folders in the tree', async ({ page, seed }) => {
  await page.goto(`/p/${seed.full}/docs?prefix=_schemas/`)
  const tree = page.getByRole('tree', { name: 'Documents' })
  await expect(tree.getByRole('img', { name: 'Schema' })).toHaveCount(2)
  await page.goto(`/p/${seed.full}/docs?prefix=_singletons/`)
  await expect(tree.getByRole('img', { name: 'Singleton' })).toHaveCount(1)
  await shot(page, 'tree-reserved-folders')
})
```

`a11y.spec.ts`: the `/schemas` entry becomes

```ts
  {
    path: (seed) => `/p/${seed.full}/components`,
    ready: (page) => page.getByRole('table', { name: 'Components' }),
  },
```

with two entries added for the builder (`/components/hero`, ready on the field list) and the empty builder (`/components/new`, ready on the Name box), and the sidebar keyboard test's `Schemas` link becomes `Components`. The audits inside `components.spec.ts` cover what walking addresses cannot: the builder with a field expanded, the block editor with two blocks, and the Instances and Versions sheets — each `settle`d first, because axe reads computed colour and anything mid-animation is measured half-blended.

`form-view.spec.ts`: its "a schema no form can be drawn from" test keeps its shape with a v2 reason (a `pattern`, which §3.7 still refuses), and gains one test per new kind drawn against `seedComponents`' set — richtext, code, date, link — so the lazy chunks are exercised in a real browser.

`editor-schema.spec.ts`: unchanged except for the locale strings and the seed it reads.

`flow.spec.ts`: its `fallbacks: ["cta"]` assertion is unaffected; the locales become `en-US` and `de-DE`.

- [ ] **Step 5: Run the suite and commit**

```bash
source ~/.nvm/nvm.sh && nvm use 26
docker compose up -d
lsof -ti tcp:3000 -ti tcp:5173 | xargs -r kill
npm run e2e -w apps/dashboard
```

Expected: green at 1280 and 1024, with zero axe violations and no horizontal scrollbar on any populated screen at 1024.

```bash
git add apps/dashboard/e2e apps/dashboard/playwright.config.ts
git commit -m "test(dashboard): the components suite

schemas.spec.ts proved three gestures of a page that no longer exists. The
components suite builds the design's own three components through the form,
makes a page out of two blocks with an embedded component, an image and a link,
translates it, publishes it and reads it back through delivery — and pins the
reorder regression the content hash makes possible, the builder tab a
hand-edited keyword closes, the cycle refusal, the delete gate and the
singleton's one instance."
```

---

### Task 9: Browser verification

**Files:**
- Modify: `README.md` (the Browser verification walk)
- No source changes expected; anything this task finds is fixed in place with its own commit.

- [ ] **Step 1: Look at every screen, in every state, at both widths**

```bash
source ~/.nvm/nvm.sh && nvm use 26
docker compose up -d
lsof -ti tcp:3000 -ti tcp:5173 | xargs -r kill
npm run e2e -w apps/dashboard
open apps/dashboard/screenshots
```

The shots to look at, and what each has to show:

| Shot | What to check |
| --- | --- |
| `components-loading` / `-empty` / `-error` / `-populated` | The four states of §9.2; the empty one says what a component is for; the populated table fits 1024 with no horizontal scrollbar, and the Embeds line wraps rather than widening a column |
| `builder-empty` | The Name box focused, the five settings, "Add field" and nothing else |
| `builder-field` | One row expanded: name, label, help, type, required, translatable, and that type's own settings — and the collapsed rows around it still readable as one line each |
| `builder-page` | The §4.4 `page`: a block list row with two chips, a live JSON preview, the publish controls |
| `builder-json` | The editor, the sentence under it, the problem list, markers in the text |
| `builder-blocked` | The Builder tab dimmed with its sentence beside the tabs, the JSON tab selected |
| `instance-blocks` | Two blocks, a nested cta inside the hero, an image thumbnail, a link — and five levels of nesting still legible at 1024 |
| `component-versions` | The rows, a "What changed" disclosure open, the Compare pair |
| `instances-sheet` | Every instance labelled by its preview, the key in mono, Valid and "N problems" |
| `tree-reserved-folders` | The `_schemas` and `_singletons` folders with their icons, both above the folders somebody made |

Anything wrong is fixed with a commit of its own naming the shot that showed it — the fixes are what this task produces, not a report.

- [ ] **Step 2: Walk §4.4 by hand against the local stack**

Follow README steps 16–24 exactly as written in Task 7, on a fresh project, with the browser at 1280 and then at 1024. The three things to confirm that no test can:

1. A field dragged with the mouse lands where the insertion line said it would, and the keyboard path reaches the same place.
2. The rich text toolbar's thirteen buttons do what they say, a `<script>` pasted in is gone after the save, and the editor shows what came back rather than what was typed.
3. Five levels of nesting — `page` → `hero` → `cta` → a group → a leaf — is still a form somebody can fill in at 1024 px.

- [ ] **Step 3: Add the walkthrough to the verification section**

In `README.md`'s **Browser verification**, after the screenshots paragraph:

```markdown
**Build a page from components.** The one walk worth doing by hand, because it
is the slice's whole claim (design §12): on a fresh project, follow steps 16–24
of *Testing the prototype* — build `cta`, `hero` and `page` in the builder,
make a `landing/spring` instance out of a Hero and a CTA block, fill the hero's
embedded CTA and pick an image, translate it to `de-DE` and watch the shared
`sku` field disappear, publish both locales, and read the page through delivery.
What it proves that the suite cannot: that a drag lands where the insertion line
promised, that five levels of nesting is still a form somebody can fill in at
1024 px, and that the rich text a word processor pastes in comes back cleaned
rather than stored.
```

- [ ] **Step 4: Final green, then commit**

```bash
source ~/.nvm/nvm.sh && nvm use 26
npm test -w apps/dashboard
npm run lint
docker compose up -d
lsof -ti tcp:3000 -ti tcp:5173 | xargs -r kill
npm run e2e -w apps/dashboard
```

```bash
git add README.md
git commit -m "docs: the components walk in browser verification

The suite drives every gesture and photographs every state, and there are three
things it still cannot see: whether a drag lands where the insertion line
promised, whether five levels of nesting is a form anybody can fill in at 1024
px, and whether pasted rich text comes back cleaned. The walk is the twenty
minutes that answers those."
```

---

## Self-review

**1. Spec coverage.** Every §3–§7 bullet, mapped to the task that implements it:

| Spec | Task |
| --- | --- |
| §3.1 screens: New component, Edit component, the tablist, the `_schemas/` document's link | T3 (steps 1–2); the library's New component dialog is T2 (steps 5–6) |
| §3.2 layout: the five settings, the field list, Add field, the toolbar | T3 (steps 3–4 settings, 5–6 list) |
| §3.3 the field list: add, remove with the instance count, Alt+Arrow, native drag, the 100/50 bounds, no drag across a group | T3 (steps 5–6) |
| §3.4 a field's settings: name rules, label, help, type, required, translatable, default, constraints | T1 (`nameProblem`, `BUILDER_TYPES`, `OFFERS_DEFAULT`), T3 (steps 7–8) |
| §3.5 the emission table, every type | T1 (steps 7–8, one test per row), T3 (step 8 controls) |
| §3.6 defaults: the field's own control, the refusal, the seeds, the form's unsaved default | T1 (step 10 `seedFor`), T3 (step 8 `DefaultControl`), T4 (steps 13–14) |
| §3.7 the v2 form rule, every accepted shape and every refusal sentence | T1 (steps 4–6) |
| §3.8 round trips: buildable, the keyword sentence, the §3.7 sentence, the loading tab, never rewriting | T1 (steps 7–8 `parseSchema`), T3 (steps 1–2 the tab) |
| §3.9 validation: the client sentences, Save stays enabled, every 422 path placed, the name rules said early | T3 (steps 3–4 `placeBuilderProblems`, 7–8), T2 (steps 5–6 the reserved names) |
| §4.1 embedding: the bare `$ref`, the body shape, the library's "Embeds" line | T1 (step 5 `enter`), T2 (steps 1–2 the row), T4 (steps 1–2 the fieldset) |
| §4.2 block lists and `_component`: the emission, the menu, the discriminant, the compiled `const` | T1 (steps 7–10), T4 (steps 3–4) |
| §4.3 depth and cycles | T1 (step 5 `enter`), T3 (steps 7–8 the target's 422), T8 (step 3 the e2e refusal) |
| §4.4 the end-to-end page | T8 (step 3), T9 (step 2), T7 (the walkthrough) |
| §5 translations: the hidden field, the collapsed group, the refusal, the merge, arrays inert, the builder's sentence | T1 (steps 9–10 `sharedPathsOf`), T3 (steps 7–8 the sentence), T4 (steps 13–14) |
| §6.1 the Components page: heading, sentence, six columns, four states, the `/schemas` redirect | T2 (steps 1–4) |
| §6.2 New instance: the dialog, the seed, `schema: null`, the singleton's Open | T2 (steps 7–8) |
| §6.3 Duplicate | T2 (steps 9–10) |
| §6.4 the Instances sheet | T2 (steps 13–14) |
| §6.5 Delete: the three reasons, the 409 and its `usedBy` | T2 (steps 11–12) |
| §6.6 singletons: the key, the tree icon, the implicit binding, the two refusals | T1 (step 10 `key.ts`), T2 (steps 7–8), T6 |
| §6.7 versions and "what changed", Compare, Restore, the JSON fallback | T5 |
| §7.1 the sync layout, `schemas: true`, `quillet/types.d.ts`, the types relabel | T2 (step 11), T7 |
| §8 (consumed) | T1 (steps 1, 11–13) |
| §9 testing strategy: the unit list, the e2e list, the browser walk | T1–T7 (unit, every task), T8 (e2e), T9 (browser) |

No gap. Two things the spec asks for that are *deliberately* placed rather than implemented: §8's API rules are the sibling plan's (consumed in T1 step 1, with the stop condition), and the CLI is out of scope in the spec itself (§10) — T7 fixes the layout it will read.

**2. Placeholder scan.** No `TBD`, no "implement later", no "similar to Task N", no "add appropriate error handling". Every user-visible string is written out verbatim: the field-name refusals, the removal warning in both its forms, the reorder announcement, the bound sentences, the four Instances-column facts, the three delete reasons, the block-list sentences, the media fallback sentence, the link scheme sentence, the offset-moment sentence, the shared note, the singleton note, the diff rows, the JSON-tab explanation, the `Saved as quillet/types.d.ts in your repository.` label. Each code step carries real code; the four places marked `…` inside a test body are elisions of setup already spelled out in the test above them, never of an assertion.

**3. Type consistency.** Checked against §8's contracts and across tasks:
- `SchemaSummary.title | fields | embeds | singleton | documents | version | publishedVersion` — used by that spelling in T2's table, T2's delete gate and T3's instance count.
- `DocumentView.preview` and `ValidateResult.preview` — read only through `instanceLabel` (T2), which T2's sheet and T4's link picker both call.
- `schemaSource: 'singleton'` — read in T6 only.
- `FieldSpec`'s kinds — `string | number | boolean | richtext | code | array | ref | asset | link | group | component | blocks` — are the same twelve in T1's union, T4's `FieldNode` switch, T1's `slotsOf` walk and T5's `typeLabel` map. The v1 `'object'` kind is renamed `'group'` in T1 step 6, at every call site, and no later task says `'object'`.
- `BuilderType`'s twenty-two values are the same list in `BUILDER_TYPES`, `OFFERS_DEFAULT`, `LEAF_ONLY`, `emitField`'s switch, `retype` and T5's `typeLabel` — and `emitField` has a `default` branch, so a value added to the type without a branch is a lint error rather than a silent `{ type: 'string' }`.
- `emitSchema` / `parseSchema` / `newField` / `newComponent` / `nameProblem` are produced in T1 and consumed by that spelling in T2 (New component, Duplicate), T3 (the draft, the settings, the editor) and T5 (the diff).
- `sharedPathsOf` is produced in T1 and consumed in T4 (`use-editor-problems`) and by the msw double in T1 step 12 — one function, so the double refuses exactly the paths the form hides.
- `deepMergeWithFallbacks(base, override, { shared })` — T4 adds the option; T1's double calls the same function, so the browser's merge and the double's are one.
- `componentInUseMessage` (T1) is called only by T2's delete dialog.
- `singletonKeyOf` / `isSingletonKey` / `SINGLETONS_SEGMENT` (T1) are consumed in T2, T4 and T6.
- `instanceLabel` and `componentLabel` are produced in T2 and consumed in T2, T3 (`ComponentPicker`), T4 (the link picker) and T6 (the singleton note).
- `AssetField` is consumed structurally in T4 (`MediaModule`), never imported by path at build time, which is what lets this slice land before or after the file storage one.

## Not in this plan

- **The API deltas of §8** — meta-validation of `preview`, `order`, `singleton`, `translatable`, the new widgets and `language`; `default` validation; `_component` injection and the block-list `oneOf` rule; the depth and cycle checks; rich text sanitisation with `sanitize-html`; the shared-field refusal and the merge change; the link checks and `refs[]`; the 409 `in_use` for a bound component; the `_singletons/` grammar and the two singleton refusals; `preview` extraction; the `SchemaSummary` fields; the types generator's `_component`, `Array<Hero | Cta>` and `Link`. All of it is the sibling API plan's, and Task 1 step 1 stops if it has not merged.
- **The CLI itself** (spec §10). §7 fixes the layout it will pull and push, and Task 7 documents it; nothing here reads or writes `quillet.config.ts`.
- **Migrating instances when a field is renamed or removed** (§10). The builder warns with the instance count (§3.3, Task 3) and stops there.
- **Inline groups deeper than one level, conditional fields, field-level permissions, component inheritance (`allOf`)** (§10) — JSON-only, with the §3.7 sentence that says so.
- **Rich text as a block model, video by external URL, colour/tag/geo-point types, element-aligned translation inside lists** (§10).
- **A `oneOf` of inline objects in a block list, `patternProperties`, `if`/`then`, `const`, `pattern`** and the rest of §3.7's refusal list — JSON-only.
- **Renaming a component.** The Name box is disabled on an existing component (§3.2); a rename is a different operation with a different guard and no spec section.
- **The Media section itself** (file storage §9) — this plan renders its `AssetField` where it exists and an asset-id box where it does not.
- **Reference and link target *pickers* beyond what exists.** `RefPicker` is reused as built (ruling R16); no new picker behaviour is specified here.

## Definition of done

`npm test -w apps/dashboard`, `npm run lint` and `npm run e2e -w apps/dashboard` green (the last after `docker compose up -d` and killing anything on :3000 / :5173); axe clean at 1280 and 1024 on the Components page, the builder in both tabs, the block editor, the Instances sheet and the Versions sheet, in every state each has; no horizontal scrollbar at 1024 on any populated screen; the README's Components section, walkthrough steps 16–24 and Browser verification walk written; the §4.4 walk done by hand against the local stack; design §12.1–§12.8 and §12.10 demonstrable. Spec §3–§7 is amended where a ruling diverged from it, and the rulings file `docs/superpowers/plans/2026-09-12-quillet-component-builder-dashboard-rulings.md` records every decision taken while executing this plan.
