# Quillet v1 Follow-ups — Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close Notion **Quillet 17** (dashboard follow-ups) in full, plus the dashboard halves of **Quillet 14** (caller role, `If-Match`, `_form`, the msw PUT double) and **Quillet 22** (a non-default locale validated against its *resolved* content) — so the dashboard consumes the contract Plan A shipped, places every message where §9.2/§9.3 say it goes, is keyboard- and screen-reader-correct, and is tested against a double that no longer lies about pagination, concurrency or validation.

**Architecture:** Plan A is merged first, so the work starts by regenerating `src/api/schema.d.ts` from the new `openapi.json`; everything after it is ordinary dashboard work against real types. Four contract consumers change (`useMyRole` reads `project.role`; the editor's save sends `If-Match`; `useApiForm` places `fields._form`; `useVersions` drains a keyset page), and the msw double is brought up to the same contract in the same task so every later task is tested against it. The remaining six tasks are themed batches — UX/state copy, tree keyboard and focus, accessibility, code health, test fidelity, browser verification — each ending with `npm test -w apps/dashboard` green and one conventional commit.

**Tech Stack:** Node 26; Vite 8 + React 19 + TanStack Router (file-based) + TanStack Query 5 + Tailwind 4 + shadcn + react-hook-form + zod 4 + CodeMirror 6 + `@cfworker/json-schema`; Vitest 5 + Testing Library + msw 2; Playwright 1.63 + `@axe-core/playwright`; TypeScript 6.0.3.

**Spec:** `docs/superpowers/specs/2026-09-09-quillet-cms-design.md` §9.1–§9.5 (screens, layout and text placement, field-scoped errors, accessibility, verification) and `docs/superpowers/specs/2026-09-11-quillet-components-design.md` §6 (the components/schemas dashboard surface these follow-ups touch). Tickets: Notion **Quillet 17**, **Quillet 14** (dashboard halves), **Quillet 22** (dashboard side). Binding decisions: the controller's follow-up rulings 1, 2, 4, 14 (dashboard side) and 18. Prior rulings this plan must not contradict: `docs/superpowers/plans/2026-09-10-quillet-v1-dashboard-rulings.md` and `docs/superpowers/plans/2026-09-11-quillet-components-dashboard-rulings.md` (R27 parked six of these items here by name).

## Global Constraints

- **Repo/branch:** `quillet-cms`, branch `feat/v1-followups-dashboard` cut from `main` **after `feat/v1-followups-api` (Plan A) has merged**. Nothing here is startable before that: the first step regenerates types from the merged contract.
- **Node 26.** Every command in this plan runs after `source ~/.nvm/nvm.sh && nvm use 26`.
- **Consumes (from Plan A — exact contract, already merged):**
  - `ProjectView.role: 'owner' | 'editor' | 'viewer'` — the caller's own membership on the project (ruling 1). No separate `me` block.
  - `PUT …/documents/{key}` accepts optional `If-Match: W/"<contentHash>"`; when present and different from the current version's hash the API answers **409** `{ error: 'conflict', message }`. Absent header = today's behaviour (ruling 2).
  - 422 `fields` may carry the key **`_form`**: messages for issues whose zod path is empty (an array or scalar body refused as a whole). Documented in OpenAPI (ruling 4).
  - `GET …/versions/{key}` → `{ items, nextCursor }`, keyset on `number` descending, `limit` 1..100 default 50, **bodies omitted by default**, `?bodies=1` includes `content` (ruling 3).
  - Save and publish of a **non-default locale** validate `merge(defaultBody, localeBody)` with delivery's per-field rule; the default locale validates its raw body (ruling 14).
- **Regenerate types first.** The repo script is `npm run api:types` at the root (→ `openapi-typescript ../../openapi.json -o src/api/schema.d.ts` in `apps/dashboard`); `openapi.json` itself is regenerated from the API with `npm run openapi` at the root. Both are run in Task 1 step 1.
- **Latest versions verified against the registry.** Any dependency added or bumped is checked with `npm view <pkg> version` in the same step and pinned as `^<that version>`. Never a remembered number.
- **Form contract (§9.2/§9.3):** every input goes through `Field`/`FieldLayout` (label → help → control → error, `aria-describedby`/`aria-invalid` wired); a validation error sits under the input that caused it; only page-level problems go in a `Banner`; destructive confirmations name the exact target; no toasts for actionable errors.
- **Four states on every screen** (loading, empty, error, populated) — exercised deliberately in tests, not just the happy path (§9.2, §9.5). `RouteStatusPage` for route-level states.
- **Accessibility (§9.4):** keyboard reachable throughout, visible focus rings, labels tied to controls, errors announced via `aria-live`/`role=alert`, colour never the sole carrier. axe clean (`wcag2a`, `wcag2aa`) on every changed screen at **1280** and **1024**.
- **Copy is specific and free of jargon.** Every user-visible string in this plan is written out verbatim; none is to be improvised at implementation time.
- **Prettier** as configured (`npm run format:check` at the root is part of `npm run lint`).
- **Verification per task:** `npm test -w apps/dashboard` and `npm run lint` (root). Tasks that touch e2e additionally run `npm run e2e -w apps/dashboard` — before which: `docker compose up -d`, and **kill anything already listening on :3000 or :5173** (`lsof -ti tcp:3000 -ti tcp:5173 | xargs -r kill`), because Playwright's `reuseExistingServer` will otherwise run the suite against a server nobody configured.
- **Commits:** conventional prefix, imperative subject, and a body saying *why*. **No AI/Claude attribution, no `Co-Authored-By`, no session trailers — ever.**

---

## File Structure

```
apps/dashboard/src/api/schema.d.ts                    regenerated from the merged openapi.json
apps/dashboard/src/api/hooks/members.ts               useMyRole reads project.role; members-derived path deleted
apps/dashboard/src/api/hooks/documents.ts             useAllDocuments options (staleTime); drain guard; usePutDocument takes ifMatch
apps/dashboard/src/api/hooks/publishing.ts            versionsQuery → infinite keyset query, bodies flag
apps/dashboard/src/api/hooks/auth.ts                  useLogout clears the cache on settle
apps/dashboard/src/components/form/use-api-form.ts    _form placement; reportError around onSuccess; Control typing doc
apps/dashboard/src/components/editor/use-document-draft.ts   If-Match from the loaded contentHash; banner hoisting hook-side
apps/dashboard/src/components/editor/use-editor-problems.ts  NEW — schema closure, compile, client+server problems, resolved merge
apps/dashboard/src/components/editor/use-editor-view.ts      NEW — form/json view decision, panels, unavailable reason
apps/dashboard/src/components/editor/document-editor.tsx     shrunk to layout + banners
apps/dashboard/src/components/editor/metadata-form.tsx       banner reported upward, not rendered in the 320px aside
apps/dashboard/src/components/editor/json-editor.tsx         plain-words parse message
apps/dashboard/src/components/editor/not-translated.tsx      FallbackBadge on the md/text branch
apps/dashboard/src/components/editor/unsaved-guard.tsx       copy split by what is actually dirty
apps/dashboard/src/lib/json-parse-error.ts            NEW — V8 SyntaxError → line/column + a sentence
apps/dashboard/src/lib/merge.ts                       NEW — deepMerge port of the API's merge.ts (resolved content)
apps/dashboard/src/lib/json-path.ts                   __proto__ as own data property, documented
apps/dashboard/src/lib/relative-time.ts               truncation instead of rounding across units
apps/dashboard/src/components/docs/{tree,tree-node,use-tree-keyboard,row-menu}.tsx  focus, active, aria-current, menu
apps/dashboard/src/components/settings/{keys-panel,members-panel,new-key-form}.tsx  role states, fieldset error
apps/dashboard/src/components/shell/{app-shell,sidebar,env-switcher,skip-link}.tsx  landmarks, skip link, label
apps/dashboard/src/routes/{__root,_app/p.$project/docs.$}.tsx  single <main>, unknown ?locale=
apps/dashboard/src/components/ui/checkbox.tsx         normalised to the file conventions
apps/dashboard/src/api/errors.ts                      duplicate paragraph removed
apps/dashboard/test/msw/{handlers,state,fixtures}.ts  role, If-Match, _form, pagination, resolved validation, hygiene
apps/dashboard/test/{setup,render}.tsx                restorable scrollTo, warm lazy chunks
apps/dashboard/e2e/{helpers,a11y.spec,states.spec,seeders}.ts  baseURL, opt-in schema seeder, signed-out audits
apps/dashboard/tsconfig.e2e.json                      @/* paths
```

---

### Task 1: Consume the merged contract, and make the double tell the truth

**Files:**
- Modify: `openapi.json` (regenerated), `apps/dashboard/src/api/schema.d.ts` (regenerated)
- Modify: `src/api/hooks/members.ts`, `src/api/hooks/documents.ts`, `src/api/hooks/publishing.ts`, `src/components/editor/use-document-draft.ts`, `src/components/editor/document-editor.tsx`, `src/components/versions/{history-sheet,version-mode}.tsx`, `src/components/form/use-api-form.ts`, `src/components/settings/{keys-panel,members-panel}.tsx`, `src/routes/_app/p.$project/settings/{keys,members,environments,index}.tsx`, `src/routes/_app/p.$project/settings.tsx`
- Modify: `test/msw/{fixtures,state,handlers}.ts`
- Test: `test/api/{documents,handlers}.test.ts`, `test/routes/document-versions.test.tsx`, `test/settings/{keys,members}.test.tsx`, `test/form/api-form.test.tsx`, `test/api/errors.test.ts`

**Interfaces:**
- Produces: `useMyRole(slug) → { role: Role | undefined; isPending: boolean; isError: boolean; error: unknown; canManage: boolean; refetch: () => void }` — no `refused` field any more.
- Produces: `usePutDocument(slug, env)` mutation variables gain `ifMatch?: string | null` (the raw `contentHash`; the hook wraps it as `W/"<hash>"`).
- Produces: `versionsQuery(slug, env, key, locale, { bodies }: { bodies: boolean })` as an **infinite** query keyed `qk.versions(slug, env, key, locale, bodies)`; `useVersions(slug, env, key, locale, { enabled?, bodies? })` → `{ items: VersionView[]; isPending; isError; error; refetch }` draining every page exactly like `useAllDocuments`.
- Produces: msw `state.role` still drives `refuse()`, and is now also echoed as `ProjectView.role` by every project view.

- [ ] **Step 1: Regenerate the contract**

```bash
source ~/.nvm/nvm.sh && nvm use 26
npm run openapi          # apps/api → openapi.json
npm run api:types        # openapi.json → apps/dashboard/src/api/schema.d.ts
git diff --stat openapi.json apps/dashboard/src/api/schema.d.ts
```

Expected: `ProjectView.role`, the `If-Match` parameter on `documents.put`, a 409 `conflict` response on it, `VersionPage` with `items`/`nextCursor` and a `bodies` query parameter. If any of those is missing, Plan A is not merged — stop.

- [ ] **Step 2: RED — the role comes from the project, and viewers are told which role they need**

In `test/settings/members.test.tsx` and `test/settings/keys.test.tsx`:

```tsx
it('reads the role off the project rather than the member list', async () => {
  state.role = 'viewer'
  const requests: string[] = []
  server.events.on('request:start', ({ request }) => requests.push(new URL(request.url).pathname))
  await renderRoute(`/p/${fx.project.slug}/settings/members`)
  expect(
    await screen.findByText('You need the editor role to see who is on this project.'),
  ).toBeInTheDocument()
  expect(requests.some((path) => path.endsWith('/members'))).toBe(false)
})

it('tells a viewer which role the keys screen needs, with nothing to retry', async () => {
  state.role = 'viewer'
  await renderRoute(`/p/${fx.project.slug}/settings/keys`)
  expect(await screen.findByText('You need the owner role to manage API keys.')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: copy.tryAgain })).toBeNull()
})
```

Run: `npm test -w apps/dashboard -- test/settings` — FAIL (the member listing is still requested; the keys panel still renders `ErrorState`).

- [ ] **Step 3: GREEN — `useMyRole` off `project.role`, and role states on both panels**

`src/api/hooks/members.ts` — delete the `useMe` + `useMembers` derivation and the `refused` field:

```ts
export function useMyRole(slug: string): MyRole {
  const project = useQuery(projectQuery(slug))
  return {
    role: project.data?.role,
    isPending: project.isPending,
    isError: project.isError,
    error: project.error,
    // The API is still the authority on what is *allowed*; this decides only
    // what to offer. A project that could not be read at all leaves the
    // controls up, so a failed read never hides an owner's own buttons.
    canManage: project.data?.role === 'owner' || project.isError,
    refetch: () => void project.refetch(),
  }
}
```

`src/components/settings/keys-panel.tsx` takes `role: Role | undefined` and, before it reads `useKeys`, answers a known non-owner:

```tsx
if (role !== undefined && role !== 'owner') {
  return (
    <EmptyState
      title="You can't manage API keys"
      description="You need the owner role to manage API keys."
    />
  )
}
```

`src/components/settings/members-panel.tsx` gains the same shape for a known `viewer` (the listing is editor-and-above — that is the API's own rule, and ruling 18's "you need the *owner* role" wording belongs to the keys panel):

```tsx
if (role === 'viewer') {
  return (
    <EmptyState
      title="You can't see the member list"
      description="You need the editor role to see who is on this project."
    />
  )
}
```

The existing 403 branches stay as the backstop for a role the client could not work out. `settings.tsx`, `settings/keys.tsx`, `settings/members.tsx`, `settings/environments.tsx` and `settings/index.tsx` pass `role` down from the one `useMyRole` call.

- [ ] **Step 4: RED — the double puts the role on the project and honours `If-Match`**

In `test/api/handlers.test.ts`:

```ts
it('reports the caller role on every project view', async () => {
  state.role = 'editor'
  const project = (await api.GET('/api/v1/projects/{project}', {
    params: { path: { project: fx.project.slug } },
  })).data!
  expect(project.role).toBe('editor')
})

it('refuses a PUT whose If-Match names a hash that is no longer the head', async () => {
  const put = api.PUT('/api/v1/projects/{project}/envs/{env}/documents/{key}', {
    params: { path: { project: 'acme', env: 'main', key: 'landing/hero' }, query: { locale: 'en' } },
    headers: { 'If-Match': 'W/"stale"' },
    body: { type: 'json', content: { title: 'Nope' } },
  })
  await expect(put).rejects.toMatchObject({ status: 409, code: 'conflict' })
})

it('carries root-level refusals under _form', async () => {
  state.documents.get('landing/hero@en')!.schema = 'requires-array'
  // …the double answers 422 { fields: { _form: 'This document must be a list.' } }
})

it('pages versions and never sends bodies unless asked', async () => {
  const first = (await api.GET('/api/v1/projects/{project}/envs/{env}/versions/{key}', {
    params: { path: { project: 'acme', env: 'main', key: 'docs/intro' }, query: { locale: 'en', limit: 1 } },
  })).data!
  expect(first.items).toHaveLength(1)
  expect(first.items[0].content).toBeUndefined()
  expect(first.nextCursor).not.toBeNull()
})
```

Run: `npm test -w apps/dashboard -- test/api/handlers.test.ts` — FAIL.

- [ ] **Step 5: GREEN — the double**

`test/msw/fixtures.ts`: `fx.project` gains `role: 'owner'`. `fx.versionView` keeps `content`; a new `withoutBodies(versions)` strips it.

`test/msw/handlers.ts`:
- every place that answers a `ProjectView` spreads `{ ...project, role: state.role }` (one helper `projectView(project)`);
- the `PUT …/documents/*` handler, **before** the type check, reads `request.headers.get('If-Match')`, strips `W/"`…`"`, and when the value is present and `existing.contentHash !== value` answers `HttpResponse.json({ error: 'conflict', message: CONFLICT }, { status: 409 })` with `const CONFLICT = 'This document was changed by somebody else. Reload it and reapply your change.'`;
- the no-op-PUT branch (unchanged `contentHash`) keeps calling `applyMetadata` — it already does, and a regression test now pins it (Task 7);
- the `GET …/versions/*` handler reads `limit` (1..100, default 50), `cursor` (the `number` to page after) and `bodies`, slices the newest-first list and answers `{ items, nextCursor }` where `nextCursor` is the last item's `number` as a string, or `null`;
- a `PUT` to a non-default locale validates `deepMerge(defaultBody, body.content)` against the effective schema rather than `body.content` (the merge helper is built in Task 2 and imported here); the default locale validates its raw body;
- a body the schema refuses at the root (`type` mismatch on an array/scalar body) answers `fields: { _form: <message> }`.

- [ ] **Step 6: RED — the editor sends `If-Match`, and `_form` lands in the banner**

`test/routes/document.test.tsx`:

```tsx
it('sends the loaded content hash so a moved-on document is refused', async () => {
  await renderRoute(`/p/acme/docs/landing/hero`)
  // Somebody else saves in between.
  state.documents.get('landing/hero@en')!.contentHash = 'moved-on'
  await typeInto(screen.getByRole('textbox', { name: 'Document content' }), '{"title":"Mine"}')
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByText(CONFLICT_MESSAGE)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
})
```

`test/form/api-form.test.tsx`:

```tsx
it('puts a _form message in the banner, ahead of every orphan', async () => {
  const mutate = vi.fn().mockRejectedValue(
    new ApiError(422, 'validation_failed', 'Could not save.', {
      zzz: 'Second sentence.',
      _form: 'First sentence.',
    }),
  )
  render(<Harness mutate={mutate} />)
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByTestId('form-banner')).toHaveTextContent('First sentence. Second sentence.')
})
```

- [ ] **Step 7: GREEN — `If-Match`, `_form`, drained versions**

`usePutDocument` takes `ifMatch?: string | null` and sends `headers: { 'If-Match': `W/"${ifMatch}"` }` only when it is a non-empty string. `useDocumentDraft.save` passes `ifMatch: document.contentHash` — the hash of the document the editor loaded — so the existing `CONFLICT_CODE` branch, the Reload button and the Restore banner stop being unreachable code and become the real flow. `reload()` re-reads and the next save carries the fresh hash because the editor is keyed on the document.

`use-api-form.ts` — `placeErrors` pulls `_form` out first so the banner is deterministic:

```ts
/** The key a root-level refusal arrives under: a body refused as a whole. */
const FORM = '_form'

const messages = rewrite ? rewrite(err.fields) : err.fields
const { [FORM]: formMessage, ...rest } = messages
const orphans: string[] = formMessage === undefined ? [] : [formMessage]
for (const [path, message] of Object.entries(rest)) { /* …unchanged… */ }
```

`_form` is never offered to `setError`: no form has an input called `_form`, and a message about the whole body belongs above the fields (§9.2).

`publishing.ts` — `versionsQuery` becomes `infiniteQueryOptions` with `getNextPageParam: (last) => last.nextCursor ?? undefined` and `query: { locale, limit: 50, ...(bodies ? { bodies: 1 } : {}) }`; `useVersions` drains with the same effect `useAllDocuments` uses. `HistorySheet` asks with `bodies: false` (it renders numbers, authors and messages); `VersionMode` asks with `bodies: true`, because restoring writes `found.content`.

- [ ] **Step 8: Run the suite**

Run: `npm test -w apps/dashboard && npm run lint`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add -A
git commit -m "feat(dashboard): consume the role, If-Match, _form and paged versions contract

Plan A exposes the caller's role on the project, optimistic concurrency on
PUT, root-level refusals under _form and a keyset version list. Reading the
role off the project drops a GET /members per settings tab, sending the
loaded content hash makes the editor's Reload/Restore flow real instead of
unreachable, and the version sheet no longer assumes one page. The msw
double is moved to the same contract in the same commit so every test after
this one is measured against it."
```

---

### Task 2: Validate a translation against its resolved content (Quillet 22, dashboard side)

**Files:**
- Create: `src/lib/merge.ts`, `test/lib/merge.test.ts`
- Modify: `src/components/editor/document-editor.tsx` (until Task 6 splits it), `src/routes/_app/p.$project/docs.$.tsx` (pass `defaultContent` for json in every locale, not only where the panel wants it)
- Test: `test/routes/document-locale.test.tsx`, `e2e/editor-schema.spec.ts`

**Interfaces:**
- Produces: `deepMerge(base: unknown, override: unknown): unknown` — the API's `deepMergeWithFallbacks(...).merged`, without the fallback bookkeeping the dashboard already gets from `fallbackPaths`.
- Consumes: `defaultContent` (already loaded by `OpenDocument` for a non-default locale) and `draft.content` from `useDocumentDraft`.

- [ ] **Step 1: RED — the merge, as a unit**

`test/lib/merge.test.ts`:

```ts
describe('deepMerge', () => {
  it('lets the override win field by field', () => {
    expect(deepMerge({ a: 1, b: 2 }, { b: 3 })).toEqual({ a: 1, b: 3 })
  })
  it('keeps a deliberately blanked field blank', () => {
    expect(deepMerge({ a: 'hi' }, { a: '' })).toEqual({ a: '' })
    expect(deepMerge({ a: 'hi' }, { a: null })).toEqual({ a: null })
  })
  it('takes one array or the other, never a splice of both', () => {
    expect(deepMerge({ xs: [1, 2, 3] }, { xs: [9] })).toEqual({ xs: [9] })
  })
  it('recurses into an object both sides have', () => {
    expect(deepMerge({ h: { t: 'T', s: 'S' } }, { h: { t: 'Ü' } })).toEqual({ h: { t: 'Ü', s: 'S' } })
  })
  it('keeps a literal __proto__ field as data', () => {
    const merged = deepMerge({}, JSON.parse('{"__proto__":{"x":1}}')) as Record<string, unknown>
    expect(Object.hasOwn(merged, '__proto__')).toBe(true)
    expect(({} as Record<string, unknown>).x).toBeUndefined()
  })
  it('hands back the override when the two are not both objects', () => {
    expect(deepMerge({ a: 1 }, 'text')).toBe('text')
  })
})
```

Run: `npm test -w apps/dashboard -- test/lib/merge.test.ts` — FAIL, module missing.

- [ ] **Step 2: GREEN — port the API's rule**

`src/lib/merge.ts` is the merge half of `apps/api/src/delivery/merge.ts`, kept deliberately identical (including the `Object.defineProperty` write, for exactly the `__proto__` reason the API documents):

```ts
const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

export function deepMerge(base: unknown, override: unknown): unknown {
  if (!isPlainObject(base) || !isPlainObject(override)) return override === undefined ? base : override
  const merged: Record<string, unknown> = {}
  for (const key of new Set([...Object.keys(base), ...Object.keys(override)])) {
    const value = deepMerge(
      Object.hasOwn(base, key) ? base[key] : undefined,
      Object.hasOwn(override, key) ? override[key] : undefined,
    )
    Object.defineProperty(merged, key, { value, enumerable: true, writable: true, configurable: true })
  }
  return merged
}
```

Its docblock says why it is a second copy: "The API validates and delivery resolves with `deepMergeWithFallbacks`; the dashboard has to answer the same question a keystroke at a time, and a round trip per keystroke is not an editor. Diverging here means the browser and the server disagree about whether a translation is valid, so this is a port and not a reinterpretation."

- [ ] **Step 3: RED — a translation is checked against what a reader would get**

`test/routes/document-locale.test.tsx`:

```tsx
it('does not report a required field that the default locale supplies', async () => {
  // `hero` requires `title`; the German draft is `{}` and inherits it.
  await renderRoute('/p/acme/docs/landing/hero?locale=de')
  preferJsonView('landing/hero')
  await typeIntoEditor('{}')
  expect(screen.queryByText('This field is required.')).toBeNull()
})

it('still reports a field the translation itself gets wrong', async () => {
  await renderRoute('/p/acme/docs/landing/hero?locale=de')
  preferJsonView('landing/hero')
  await typeIntoEditor('{"title": 7}')
  expect(await screen.findByText('This must be text.')).toBeInTheDocument()
})

it('checks the default locale against its own body, unmerged', async () => {
  await renderRoute('/p/acme/docs/landing/hero')
  preferJsonView('landing/hero')
  await typeIntoEditor('{}')
  expect(await screen.findByText('This field is required.')).toBeInTheDocument()
})
```

- [ ] **Step 4: GREEN — validate the resolved body**

In the editor, the body handed to `validate()` is the resolved one for a non-default locale:

```ts
// What a reader would actually be served (spec §4.9): the translation over the
// default locale's draft. Validating the raw body here would report every
// untranslated required field as missing — which is precisely the document the
// "Start the translation" button creates, and the API stopped refusing it once
// it started validating the resolved content too (ruling 14).
const checkedContent =
  doc.locale === defaultLocale || defaultContent === undefined
    ? draft.content
    : deepMerge(defaultContent, draft.content)
```

`clientProblems` is computed from `checkedContent`. Problem *paths* are unchanged, so a problem about an inherited field still points at the path the person can fix. `docs.$.tsx` already fetches the default locale for every non-default locale; nothing changes there beyond passing `defaultContent` for json documents whether or not the inherited panel is drawn.

- [ ] **Step 5: e2e — starting a translation inside a schema-bound folder succeeds**

`e2e/editor-schema.spec.ts`:

```ts
test('starting a translation under a schema with required fields is accepted', async ({ page, seed }) => {
  await signIn(page.request, seed.owner)
  await page.goto(`/p/${seed.full}/docs/landing/hero?locale=de`)
  await page.getByRole('button', { name: 'Start the de translation' }).click()
  await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()
  await expect(page.getByText('Could not start the translation')).toHaveCount(0)
  await expect(page.getByText('1 problem')).toHaveCount(0)
})
```

- [ ] **Step 6: Run**

Run: `npm test -w apps/dashboard && npm run lint`, then `docker compose up -d && npm run e2e -w apps/dashboard -- editor-schema` (after killing :3000/:5173).
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat(dashboard): validate a translation against its resolved content

A non-default locale is served merged over the default one, so checking its
raw body reported every untranslated required field as missing - including on
the empty document the Start-the-translation button creates. The browser now
asks the same question the API asks, with the same merge rule."
```

---

### Task 3: The UX and state batch (Quillet 17, UX/states)

**Files:**
- Modify: `src/components/sign-out-button.tsx`, `src/api/hooks/auth.ts`, `src/routes/_app/p.$project/docs.$.tsx`, `src/components/editor/{json-editor,not-translated,metadata-form,document-editor,unsaved-guard}.tsx`, `src/components/shell/env-switcher.tsx`, `src/components/confirm-dialog.tsx`, `src/lib/relative-time.ts`, `src/lib/copy.ts`
- Create: `src/lib/json-parse-error.ts`
- Test: `test/{app,confirm-dialog}.test.tsx`, `test/editor/{json-editor,metadata-form}.test.tsx`, `test/routes/{document,document-locale,document-versions}.test.tsx`, `test/lib/{relative-time,json-parse-error}.test.ts`, `test/shell/env-switcher.test.tsx`

- [ ] **Step 1: RED — write every assertion first**

```tsx
// test/app.test.tsx
it('says what the server said when signing out fails', async () => {
  server.use(http.post('/api/v1/auth/logout', () =>
    HttpResponse.json({ error: 'internal', message: 'The session store is unreachable.' }, { status: 503 })))
  await renderRoute('/')
  await userEvent.click(await screen.findByRole('button', { name: copy.signOut }))
  expect(await screen.findByRole('alert')).toHaveTextContent('The session store is unreachable.')
})

it('clears the cache even when signing out failed', async () => {
  // The cookie may be gone regardless; the next person at this browser must not
  // see the last one's projects.
  const { queryClient } = await renderRoute('/')
  server.use(http.post('/api/v1/auth/logout', () => HttpResponse.json({ error: 'internal', message: 'No.' }, { status: 500 })))
  await userEvent.click(await screen.findByRole('button', { name: copy.signOut }))
  await waitFor(() => expect(queryClient.getQueryData(qk.projects())).toBeUndefined())
})

// test/routes/document-locale.test.tsx
it('does not open a document in a locale the project does not have', async () => {
  const { router } = await renderRoute('/p/acme/docs/landing/hero?locale=fr')
  expect(await screen.findByText('This project has no fr locale.')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('link', { name: 'Open the en version' }))
  expect(router.state.location.search).not.toContain('locale=fr')
})

// test/lib/json-parse-error.test.ts
it.each([
  ['{"a": 1,}', 'Line 1, column 9: a property name was expected here.'],
  ['{"a" 1}', 'Line 1, column 6: a colon was expected after the property name.'],
  ['{', 'The document ends before it is finished — a bracket or brace is still open.'],
  ['{"a": 1 "b": 2}', 'Line 1, column 9: a comma or a closing brace was expected here.'],
])('says %j in plain words', (text, expected) => {
  expect(describeJsonError(text)!.message).toBe(expected)
})

// test/editor/json-editor.test.tsx
it('shows the plain-words message rather than the V8 sentence', async () => {
  render(<JsonEditor value={'{"a": 1,}'} onChange={() => {}} onValidity={() => {}} />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Line 1, column 9: a property name was expected here.')
  expect(screen.queryByText(/JSON\.parse|SyntaxError|position \d+/)).toBeNull()
})

// test/routes/document-locale.test.tsx
it('marks a whole untranslated markdown document as inherited', async () => {
  await renderRoute('/p/acme/docs/docs/intro?locale=de')
  expect(await screen.findByText(copy.inheritedFrom('en'))).toBeInTheDocument()
})

// test/editor/metadata-form.test.tsx  (via the route, where the slot exists)
it('puts a failed metadata save in the editor banner, not in the aside', async () => {
  server.use(/* PUT answers 403 with a message and no fields */)
  await renderRoute('/p/acme/docs/landing/hero')
  await userEvent.type(screen.getByLabelText('Title'), 'x')
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  const banner = await screen.findByRole('alert')
  expect(banner).toHaveTextContent('This needs the editor role.')
  expect(banner.closest('aside')).toBeNull()
})

// test/shell/env-switcher.test.tsx
it('labels the environment picker visibly', async () => {
  await renderRoute('/p/acme/docs')
  expect(await screen.findByText('Environment')).toBeVisible()
  expect(screen.getByRole('combobox', { name: 'Environment' })).toBeInTheDocument()
})

// test/routes/document.test.tsx
it('says only the metadata is unsaved when only the metadata changed', async () => {
  await renderRoute('/p/acme/docs/landing/hero')
  await userEvent.type(await screen.findByLabelText('Title'), '!')
  await userEvent.click(screen.getByRole('link', { name: 'All projects' }))
  expect(await screen.findByText(
    'The title, tags and other details of this document have unsaved changes. Leaving now discards them.',
  )).toBeInTheDocument()
})

// test/lib/relative-time.test.ts
it.each([
  [23.6 * 3600e3, '23 hours ago'],
  [6.9 * 86400e3, '6 days ago'],
  [29 * 86400e3, '4 weeks ago'],
  [45 * 86400e3, '1 month ago'],
])('never rounds up into the next unit', (ms, expected) => {
  expect(relativeTime(new Date(NOW_MS - ms).toISOString(), new Date(NOW_MS))).toBe(expected)
})

// test/confirm-dialog.test.tsx
it('renders no banner for an empty error string', () => {
  render(<ConfirmDialog open error="" title="t" target="x" confirmLabel="Do" onConfirm={() => {}} />)
  expect(screen.queryByRole('alert')).toBeNull()
})

// test/routes/document-versions.test.tsx
it('keeps a refused unpublish out of the page banner while its dialog is open', async () => {
  // …unpublish answers 403; the dialog says so and the page banner stays absent.
  expect(screen.queryByText('Could not change what is published')).toBeNull()
})
```

Run: `npm test -w apps/dashboard` — FAIL, each of the above.

- [ ] **Step 2: GREEN — sign-out and the logout cache**

`sign-out-button.tsx` renders `errorMessage(logout.error)` instead of `copy.somethingWentWrong`. `useLogout` moves `queryClient.clear()` from `onSuccess` to `onSettled`, with the reason in the docblock: "On settle rather than on success. A logout the server refused may still have destroyed the session — a 500 from the session store is exactly that case — so keeping another person's projects in the cache is a risk taken for no benefit. The button still refuses to navigate; that is what `onSuccess` is for."

- [ ] **Step 3: GREEN — an unknown `?locale=`**

`docs.$.tsx` validates the search locale against `project.locales` before anything is fetched:

```tsx
if (urlLocale !== undefined && !project.locales.includes(urlLocale)) {
  return (
    <EmptyState
      title={`This project has no ${urlLocale} locale.`}
      description={`Its locales are ${project.locales.join(', ')}. Add it in Settings, or open a locale that exists.`}
      action={
        <Button asChild variant="outline">
          <Link to="." search={(previous) => ({ ...previous, locale: undefined })}>
            {`Open the ${project.defaultLocale} version`}
          </Link>
        </Button>
      }
    />
  )
}
```

A state rather than a silent redirect: the address is wrong and rewriting it hides a broken link somebody is about to send again.

- [ ] **Step 4: GREEN — the JSON parse message in plain words**

`src/lib/json-parse-error.ts` exports `describeJsonError(text: string): { message: string; pos: number } | null`. It runs `JSON.parse`, and on the throw reads the position out of V8's message (`/position (\d+)/`, the only place it is), converts it to line and column by counting newlines in `text.slice(0, pos)`, and maps the engine's sentence onto one of four of our own:

```ts
const PHRASES: [RegExp, string][] = [
  [/Unexpected end|Unterminated/, 'The document ends before it is finished — a bracket or brace is still open.'],
  [/Expected property name|after '\{'/, 'a property name was expected here.'],
  [/Expected ':'/, 'a colon was expected after the property name.'],
  [/Expected ',' or/, 'a comma or a closing brace was expected here.'],
]
```

Anything unmatched becomes `Line L, column C: this is not valid JSON.` The first phrase has no position and is returned whole. `json-editor.tsx`'s `parse` calls it for both the toolbar sentence and the gutter diagnostic, so the marker and the line above the editor can never say two different things.

- [ ] **Step 5: GREEN — the md/text fallback badge**

`not-translated.tsx` puts a `FallbackBadge` on the read-only body for a non-structured source, beside the label, so the "whole document is inherited" case carries the same icon-plus-words marking §9.4 requires of the per-field case:

```tsx
{structured ? null : (
  <div className="flex items-center gap-2">
    <FallbackBadge locale={locale} defaultLocale={defaultLocale} />
  </div>
)}
```

- [ ] **Step 6: GREEN — hoist the metadata banner**

`MetadataForm` gains `onBanner?: (message: string | null) => void`, reports `banner` through a `useEffect`, and passes `banner={null}` to `ApiForm`. `DocumentEditor` holds `const [metadataBanner, setMetadataBanner] = useState<string | null>(null)` and renders it in the banner stack above the grid, with the title `Could not save this document`. Field-scoped 422 messages are untouched — they stay under their inputs in the aside, which is where §9.3 puts them; only the page-level message moves, because a 320px column is not where a person looks for "the save was refused".

- [ ] **Step 7: GREEN — the environment switcher and the leave dialog**

`EnvSwitcher` renders a real label above the trigger and drops the `aria-label`:

```tsx
<div className="flex flex-col gap-1">
  <label htmlFor={id} className="text-xs font-medium text-muted-foreground">Environment</label>
  <Select …><SelectTrigger id={id} className="w-full">…</SelectTrigger>…</Select>
</div>
```

`UnsavedGuard` takes `what: 'content' | 'metadata' | 'both'` from the editor (`draft.dirty`, `metadataDirty`) and picks its description:

- content: `'This document has unsaved changes to its content. Leaving now discards them.'`
- metadata: `'The title, tags and other details of this document have unsaved changes. Leaving now discards them.'`
- both: `'This document has unsaved changes to its content and its details. Leaving now discards them.'`

- [ ] **Step 8: GREEN — version history**

`relativeTime` truncates towards zero instead of rounding, so a gap never reports as the next unit up: `const count = Math.trunc(difference / size)` (and the loop's `Math.abs(difference) >= size` guard already keeps `count` non-zero). `ConfirmDialog` renders its banner on `{error ? … : null}` rather than `error === null`, so an empty message is not an empty red box. `document-editor.tsx` narrows the page banner to `const publishError = publish.error` — an unpublish failure is already answered inside the confirmation that caused it (`unpublishError`), and duplicating it into a banner *behind* the modal is a message nobody can read.

- [ ] **Step 9: Run and commit**

Run: `npm test -w apps/dashboard && npm run lint` — PASS.

```bash
git add -A
git commit -m "fix(dashboard): put every message where a person will read it

Ten small placement and copy failures from the v1 review: a discarded server
sentence on sign-out, a cache kept past a failed logout, a blank locale
select for an address nobody can act on, a raw V8 SyntaxError in an editor,
an unmarked whole-document fallback, a page-level banner inside a 320px
aside, an unlabelled switcher, a leave dialog claiming content was edited
when only the title was, and a version list that rounded 23 hours up to a
day and drew empty banners."
```

---

### Task 4: The document tree — focus, level state and a visible row menu

**Files:**
- Modify: `src/components/docs/{tree,tree-node,use-tree-keyboard,rename-dialog,delete-document}.tsx`, `src/api/hooks/documents.ts`, `src/components/docs/use-taken-keys.ts`, `src/components/editor/document-editor.tsx`
- Create: `src/components/docs/row-menu.tsx`
- Test: `test/docs/{tree,rename,delete}.test.tsx`, `test/routes/document.test.tsx`, `e2e/a11y.spec.ts`

**Interfaces:**
- Produces: `useTreeKeyboard({ level, count, isFolder, onOpenFolder, onLeave })` → `{ active: number, focusFirst: () => void, itemProps: (index: number) => TreeItemProps }`. `TreeItemProps` no longer carries `tabIndex`; rows take `active: boolean` instead, so a per-index props object is referentially stable and only the two rows whose `active` flipped re-render.
- Produces: `RowMenu` — a `DropdownMenu` with `Rename` and `Delete` items, `aria-label={`Actions for ${name}`}`, rendered in the row and reachable by Tab-into-row + Enter as well as by F2/Delete.
- Produces: `useAllDocuments(slug, env, prefix, options?: { staleTime?: number })`.

- [ ] **Step 1: RED**

```tsx
// test/docs/tree.test.tsx
it('keeps focus in the tree after opening a folder with the right arrow', async () => {
  await renderRoute('/p/acme/docs')
  const row = await screen.findByRole('treeitem', { name: 'landing' })
  row.focus()
  await userEvent.keyboard('{ArrowRight}')
  await waitFor(() => expect(document.activeElement).toHaveAttribute('role', 'treeitem'))
  expect(document.activeElement).toHaveAccessibleName('hero')
})

it('starts each level at its first row', async () => {
  await renderRoute('/p/acme/docs')
  const rows = await screen.findAllByRole('treeitem')
  rows[1].focus()                       // second row of the root level
  await userEvent.keyboard('{ArrowRight}')  // …which is a folder
  const inner = await screen.findAllByRole('treeitem')
  expect(inner[0]).toHaveAttribute('tabindex', '0')
})

it('marks the open document as the current row', async () => {
  await renderRoute('/p/acme/docs/landing/hero?prefix=landing/')
  expect(await screen.findByRole('treeitem', { name: 'hero' })).toHaveAttribute('aria-current', 'page')
  expect(screen.getAllByRole('treeitem').filter((r) => r.hasAttribute('aria-current'))).toHaveLength(1)
})

it('offers rename and delete from a menu anybody can see', async () => {
  await renderRoute('/p/acme/docs?prefix=landing/')
  await userEvent.click(await screen.findByRole('button', { name: 'Actions for hero' }))
  expect(await screen.findByRole('menuitem', { name: 'Rename (F2)' })).toBeInTheDocument()
  expect(screen.getByRole('menuitem', { name: 'Delete (Del)' })).toBeInTheDocument()
})

it('re-renders only the two rows whose tab stop moved', async () => {
  // DocumentRow is wrapped in memo; a render counter on the row body counts 1
  // per row on mount and 1 more only for the row losing and the row gaining
  // the tab stop.
})

// test/docs/rename.test.tsx
it('does not re-read the whole environment on a second open', async () => {
  const listings: string[] = []
  server.events.on('request:start', ({ request }) => {
    const url = new URL(request.url)
    if (url.pathname.endsWith('/documents')) listings.push(url.search)
  })
  await renderRoute('/p/acme/docs?prefix=landing/')
  await openRenameFor('hero'); await closeDialog()
  const before = listings.length
  await openRenameFor('hero')
  expect(listings.length).toBe(before)
})

// test/routes/document.test.tsx
it('moves focus to the confirmation after a save', async () => {
  await renderRoute('/p/acme/docs/landing/hero')
  await userEvent.type(await screen.findByLabelText('Title'), '!')
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByText('Saved.')).toHaveFocus()
})
```

- [ ] **Step 2: GREEN — level-scoped active row and focus on a hop**

`useTreeKeyboard` takes `level: string` (the tree's `prefix`) and resets on a change, and exposes `focusFirst`:

```ts
const [active, setActive] = useState(0)
const [level, setLevel] = useState(options.level)
const [claimFocus, setClaimFocus] = useState(false)
if (level !== options.level) {
  // During render rather than in an effect: the rows below belong to the new
  // level already, and a tab stop clamped from the old one would be a frame of
  // the wrong row being focusable.
  setLevel(options.level)
  setActive(0)
}
useEffect(() => {
  if (!claimFocus) return
  setClaimFocus(false)
  rows.current[0]?.focus()
}, [claimFocus, level])
```

`ArrowRight` and `ArrowLeft` call `setClaimFocus(true)` before navigating, so a keyboard hop lands on the first row of the level it opened rather than dropping focus to `<body>`. A pointer click on a folder link sets nothing, and focus follows the link as it always did.

- [ ] **Step 3: GREEN — `aria-current` on the open row**

`DocumentTree` takes `openKey: string | null` (from the route's splat, `null` on `/docs`), `DocumentRow` takes `current?: boolean`, and `Row` renders `aria-current={current ? 'page' : undefined}`. Exactly one row can carry it, because a key is unique in a level.

- [ ] **Step 4: GREEN — the row menu**

`row-menu.tsx` renders one `DropdownMenuTrigger` (`EllipsisVertical`, `aria-label={`Actions for ${name}`}`, `tabIndex={-1}`, `data-row-action="menu"`, `className="opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 focus-visible:opacity-100"`) with two items: `Rename (F2)` and `Delete (Del)`, each opening the dialog the tree already renders. The bare pencil and bin buttons go; `data-row-action="rename"`/`"delete"` move onto hidden buttons the dialogs are still triggered from, so `useTreeKeyboard`'s F2/Delete path is unchanged. The shortcuts are now visible in the menu as well as announced by the sr-only hint, which is R18(c)'s rule applied to the whole row rather than to the in-use hint alone. The docblocks on `use-tree-keyboard.ts` and the comments in `tree.tsx` that describe "two buttons per row" are rewritten in this step to describe the menu — they are the stale ones Quillet 17 names.

- [ ] **Step 5: GREEN — per-row render cost**

`TreeItemProps` drops `tabIndex`; `itemProps(index)` is memoised per index in a `Map` held in a ref, and its handlers read `activeRef.current` rather than closing over `current`. `FolderRow` and `DocumentRow` are wrapped in `memo`. `tabIndex` comes in as `active: boolean` alongside, so an arrow press re-renders two rows instead of forty.

- [ ] **Step 6: GREEN — one drain per environment, not one per dialog**

`useAllDocuments` takes `options.staleTime` and spreads it into the infinite query; `useTakenKeys` passes `staleTime: 30_000`. Reopening the rename dialog within that window re-renders from the cache instead of refetching every page of the listing. The reason goes in `useTakenKeys`'s docblock: "An infinite query refetches *every* page when it goes stale, so a zero `staleTime` made each open of this dialog a full drain of the environment. Thirty seconds is long enough that opening, closing and reopening costs nothing, and short enough that a key created in another tab is refused rather than waved through."

- [ ] **Step 7: GREEN — focus after Save**

The `Saved.` banner in `DocumentEditor` gets `tabIndex={-1}` and a ref; an effect focuses it when `draft.saved` turns true. Save disables itself the moment it succeeds (nothing left to save), so without this the focus ring lands on `<body>` and a keyboard user is returned to the top of the document.

- [ ] **Step 8: e2e — the keyboard walk still holds**

`e2e/a11y.spec.ts`'s tree-walk test is updated: Tab into the tree still costs one stop, the row menu is skipped by Tab and reachable by F2/Delete or by pointer, and `activeElement().isRowAction` now matches `data-row-action="menu"` too.

- [ ] **Step 9: Run and commit**

Run: `npm test -w apps/dashboard && npm run lint`; then the e2e a11y project.

```bash
git add -A
git commit -m "fix(dashboard): keep the keyboard in the tree, and show the row actions

Opening a folder with the arrow keys dropped focus to the body, the tab stop
carried across levels, the open document was not marked current, and rename
and delete were invisible buttons only F2 and Delete reached. The tab stop is
now per level, a hop claims focus, the open row carries aria-current, and the
two actions live in a visible menu that names its own shortcuts. Rows are
memoised so an arrow press re-renders two of them rather than the whole
level, and the rename dialog no longer re-drains the environment per open."
```

---

### Task 5: The accessibility batch

**Files:**
- Modify: `src/components/settings/new-key-form.tsx`, `src/components/shell/{app-shell,sidebar}.tsx`, `src/routes/__root.tsx`, `src/components/states/error-state.tsx`, `src/components/editor/document-editor.tsx`, `src/components/docs/{rename-dialog,delete-document}.tsx`, `src/components/versions/publish-controls.tsx`
- Create: `src/components/shell/skip-link.tsx`, `src/components/shell/use-route-focus.ts`
- Test: `test/settings/keys.test.tsx`, `test/shell/app-shell.test.tsx`, `test/states.test.tsx`, `test/docs/rename.test.tsx`, `e2e/a11y.spec.ts`

- [ ] **Step 1: RED**

```tsx
it('describes the scopes group with its own error', async () => {
  await renderRoute('/p/acme/settings/keys')
  await userEvent.click(await screen.findByRole('button', { name: 'New key' }))
  await userEvent.click(screen.getByRole('button', { name: 'Create key' }))
  expect(screen.getByRole('group', { name: 'Scopes' })).toHaveAccessibleDescription(
    'Choose at least one scope.',
  )
})

it('offers a skip link that lands in the content', async () => {
  await renderRoute('/p/acme/docs')
  await userEvent.tab()
  const link = screen.getByRole('link', { name: 'Skip to content' })
  expect(link).toHaveFocus()
  await userEvent.keyboard('{Enter}')
  expect(document.activeElement).toBe(screen.getByRole('main'))
})

it('moves focus to the content on a route change', async () => {
  await renderRoute('/p/acme/docs')
  await userEvent.click(await screen.findByRole('link', { name: 'landing' }))
  await waitFor(() => expect(screen.getByRole('main')).toHaveFocus())
})

it('has exactly one main landmark in every route state', async () => {
  await renderRoute('/p/nope/docs')     // route-level not found
  expect(screen.getAllByRole('main')).toHaveLength(1)
})

it('names the document aside', async () => {
  await renderRoute('/p/acme/docs/landing/hero')
  expect(await screen.findByRole('complementary', { name: 'About this document' })).toBeInTheDocument()
})

it('keeps the alert region to the message alone', async () => {
  render(<ErrorState error={new ApiError(500, 'internal', 'No.', {})} onRetry={() => {}} action={<a href="/">Home</a>} />)
  const alert = screen.getByRole('alert')
  expect(alert).toHaveTextContent('No.')
  expect(within(alert).queryByRole('button')).toBeNull()
})

it('returns focus to something focusable after Escape', async () => {
  await renderRoute('/p/acme/docs?prefix=landing/')
  await userEvent.click(await screen.findByRole('button', { name: 'Actions for hero' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Rename (F2)' }))
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(document.activeElement).toHaveAttribute('role', 'treeitem'))
})
```

- [ ] **Step 2: GREEN — the scopes fieldset**

The `Controller` around `scopes` uses `FieldLayout`'s wiring on the `FieldSet` itself: the fieldset gets `aria-describedby={errorId}` and `aria-invalid`, the `FieldError` gets that `id`, and the `FieldLegend` names the group. The group, not any one checkbox, is what the message is about — "choose at least one" belongs to the set.

- [ ] **Step 3: GREEN — skip link, one `<main>`, route focus**

`skip-link.tsx` renders `<a href="#content" className="sr-only focus:not-sr-only …">Skip to content</a>` as the first child of `AppShell`; `AppShell`'s `<main>` gets `id="content"` and `tabIndex={-1}`. `use-route-focus.ts` watches `useRouterState({ select: (s) => s.location.pathname })` and focuses `#content` on a change (skipping the very first render, which would steal focus on load). `__root.tsx`'s `RootErrorBoundary` and `RootNotFound` render through `RouteStatusPage` instead of their own `<main>`, so no route state ever has two.

- [ ] **Step 4: GREEN — the named aside and the alert region**

The editor's `<aside>` becomes `<aside aria-label="About this document">`. `ErrorState` moves `role="alert"` off the wrapper and onto the `<p>` that holds the message, so the live region announces one sentence instead of re-announcing two controls every time it mounts.

- [ ] **Step 5: GREEN — focus return after Escape**

The rename and delete dialogs and the unpublish confirmation are opened from a `DropdownMenuItem` inside a `RowMenu` whose trigger is `tabIndex={-1}`, so Radix's focus return lands on an unfocusable element. Each dialog takes `onCloseAutoFocus` and puts focus back on the row (`role="treeitem"`, which `useTreeKeyboard` already keeps focusable):

```tsx
onCloseAutoFocus={(event) => {
  event.preventDefault()
  triggerRow.current?.focus()
}}
```

- [ ] **Step 6: e2e — audit the changed screens**

`e2e/a11y.spec.ts` gains the editor with the row menu open and the new-key dialog with a refused submit, audited after `settle()`.

- [ ] **Step 7: Run and commit**

Run: `npm test -w apps/dashboard && npm run lint`; e2e a11y at both widths.

```bash
git add -A
git commit -m "fix(dashboard): landmarks, live regions and focus that goes somewhere

A group error nothing pointed at, no way past the sidebar, focus left behind
on every navigation, an unnamed aside, two main landmarks in the route error
states, an alert region that re-announced its own buttons, and Radix
returning focus to a tabIndex=-1 trigger. Each is a §9.4 requirement the
suite now asserts."
```

---

### Task 6: The code-health batch

**Files:**
- Modify: `src/lib/json-path.ts`, `src/components/docs/new-document-dialog.tsx`, `src/api/hooks/documents.ts`, `src/components/form/{use-api-form.ts,field.tsx}`, `src/components/confirm-dialog.tsx`, `src/components/ui/checkbox.tsx`, `src/api/errors.ts`, `apps/dashboard/package.json`, `src/lib/schema-validate.ts`
- Create: `src/components/editor/use-editor-problems.ts`, `src/components/editor/use-editor-view.ts`
- Modify: `src/components/editor/document-editor.tsx`, `src/components/schemas/new-schema-dialog.tsx`
- Test: `test/lib/json-path.test.ts`, `test/form/{api-form,field.types}.test.tsx`, `test/confirm-dialog.test.tsx`, `test/api/documents.test.ts`, `test/routes/document-schema.test.tsx`

- [ ] **Step 1: RED**

```ts
// test/lib/json-path.test.ts
it('stores a literal __proto__ as data and never touches Object.prototype', () => {
  const next = setAtPath({}, '__proto__', { polluted: true }) as Record<string, unknown>
  expect(Object.hasOwn(next, '__proto__')).toBe(true)
  expect(getAtPath(next, '__proto__')).toEqual({ polluted: true })
  expect(({} as Record<string, unknown>).polluted).toBeUndefined()
})

// test/form/api-form.test.tsx  (replacing the current rethrow assertion)
it('reports a throwing onSuccess without blaming the save', async () => {
  const report = vi.spyOn(globalThis, 'reportError').mockImplementation(() => {})
  const onSuccess = vi.fn(() => { throw new Error('navigation exploded') })
  render(<Harness mutate={vi.fn().mockResolvedValue(undefined)} onSuccess={onSuccess} expose={(s) => { submit = s }} />)
  await act(() => submit())
  expect(report).toHaveBeenCalledWith(expect.objectContaining({ message: 'navigation exploded' }))
  expect(screen.queryByTestId('form-banner')).toBeNull()
})

// test/confirm-dialog.test.tsx
it('will not confirm against a target that is only whitespace', () => {
  render(<ConfirmDialog open title="t" target="   " confirmLabel="Delete" onConfirm={() => {}} />)
  expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled()
})

// test/api/documents.test.ts
it('drains a listing once even when two components are watching it', async () => {
  // Two mounted useAllDocuments over the same key; count GET /documents with a
  // cursor: one per page, not two.
})
```

- [ ] **Step 2: GREEN — `json-path.ts`**

`setAtPath` writes with `Object.defineProperty` and says why, in the same words the API's `merge.ts` uses: a plain `here[segment] = …` goes through `Object.prototype`'s `__proto__` accessor, so a literal `"__proto__"` field — which `JSON.parse` accepts and stores as ordinary data — was silently dropped instead of being written. Defining the property never consults the prototype chain, so the field survives as data and nothing is written to `Object.prototype`.

- [ ] **Step 3: GREEN — the small ones**

- `new-document-dialog.tsx`: `TYPES` loses its `help` field; nothing rendered it.
- `useAllDocuments`: the drain effect guards on `!query.isFetching` rather than `!isFetchingNextPage`, so two components mounted on the same key do not both start the next page (the tree and `useTakenKeys` both mount the root listing).
- `use-api-form.ts`: `onSuccess` is wrapped in `try { … } catch (error) { reportError(error) }` — the save succeeded, so the submit promise must resolve, and a throw on the way out must still reach the console and `window.onerror` rather than becoming an unhandled rejection from a `<form onSubmit>`. The `Options.schema` docblock's `z.coerce` claim is corrected to describe what the code does (`TIn` is what the inputs hold, `TOut` what the schema parses them into — a transform, not necessarily a coercion), and `Control<T, unknown, TOut>` gets one sentence in `field.tsx` saying the middle parameter is react-hook-form's context slot, which this codebase never uses.
- `field.tsx`: `FieldProps.help` stays `string` (it lands inside a `<p>`, where a `ReactNode` could legally nest block content) and `FieldProps` gains an explicit comment that it deliberately does **not** spread arbitrary DOM props — a field's markup is this component's business, and a caller reaching past it is how an error ends up somewhere other than under its control.
- `confirm-dialog.tsx`: `setTargetShown(node !== null && target.trim().length > 0)`.
- `ui/checkbox.tsx`: normalised to the file conventions used by every other `ui/*` file — single quotes, no `import * as React`, `React.ComponentProps` via the named import, the self-closing `<CheckIcon />` on one line, and a two-line docblock saying it is shadcn output kept close to source.
- `api/errors.ts`: the paragraph duplicated between `inUseMessage` and `nameKeys` ("Five, then a count…") is written once, on `nameKeys`, and `inUseMessage` refers to it.
- `schema-validate.ts:220`: `mergeProblems` sorts by `<`/`>` on the path string (byte order), not `localeCompare` — the parked R14 minor; the comment already claims byte order.
- `package.json`: `shadcn` moves from `dependencies` to `devDependencies` (it is a CLI, not a runtime import — `grep -rn "from 'shadcn'" src/` finds nothing), and `@tanstack/react-router-devtools` is checked with `npm view @tanstack/react-router-devtools version`: as of writing the registry's latest **is** `1.167.1`, which is what is pinned, so if that still holds, record it on Quillet 17 and change nothing.

- [ ] **Step 4: GREEN — `@cfworker` behind the lazy boundary**

`@cfworker/json-schema` is imported statically by `src/lib/schema-validate.ts` and `src/lib/meta-schema.ts`, both reached statically from the documents route, so the validator ships in that route's chunk. Both modules stay as they are; their *consumers* load them lazily:

- `use-editor-problems.ts` (below) holds `const [lib, setLib] = useState<typeof import('@/lib/schema-validate') | null>(null)` and loads it in an effect only when `checked` is true, producing no problems until it arrives — which is already the contract (a schema still loading produces no advice).
- `new-schema-dialog.tsx` loads `@/lib/meta-schema` the same way, behind the dialog being open.

Verified by `npm run build -w apps/dashboard` and checking that the chunk naming `documents` in the Vite output no longer grows by the validator's size, with `@cfworker` in a chunk of its own.

- [ ] **Step 5: GREEN — one skeleton on the way into the form view**

While `undecided` (the schema closure has not arrived), `DocumentEditor` renders `<LoadingState label="Loading the editor" rows={4} />` rather than the JSON body — otherwise a document that opens as a form mounts CodeMirror, loads its chunk, draws it, and then throws it away, which is the two-phase mount R27 parked as M13.

- [ ] **Step 6: GREEN — split `document-editor.tsx`**

`use-editor-problems.ts` takes `{ slug, env, doc, defaultLocale, defaultContent, content, valid, serverProblems }` and returns `{ problems, fields, undecided, unreadable, retry, analysis }` — the schema closure, the lazy validator load, the compile memo, the resolved-content merge from Task 2, and `mergeProblems`. `use-editor-view.ts` takes `{ slug, env, key, fields, valid, analysis }` and returns `{ view, choose, show, unavailable, panelIds }`. `document-editor.tsx` keeps the layout, the banners, the top bar, Ctrl+S and the two panels, and drops from ~483 lines to under 250. No behaviour changes; `test/routes/document-schema.test.tsx` is the regression net and is not edited.

- [ ] **Step 7: Run and commit**

Run: `npm test -w apps/dashboard && npm run lint && npm run build -w apps/dashboard`

```bash
git add -A
git commit -m "refactor(dashboard): pay off the v1 review's code-health findings

A silently dropped __proto__ field, a dead help string, a drain two mounted
components both started, an onSuccess throw that became an unhandled
rejection, a confirmation armed by whitespace, raw shadcn output, a
duplicated doc paragraph, a validator in the documents chunk, a two-phase
mount on the form view, and a 483-line editor component now split into the
two hooks it was really made of."
```

---

### Task 7: Test fidelity — the double, the fixtures and the e2e harness

**Files:**
- Modify: `test/msw/{fixtures,state,handlers}.ts`, `test/setup.ts`, `test/render.tsx`, `test/form/api-form.test.tsx`
- Create: `e2e/seeders.ts`
- Modify: `e2e/{helpers,a11y.spec,states.spec,schemas.spec,form-view.spec,references.spec}.ts`, `tsconfig.e2e.json`
- Test: `test/api/handlers.test.ts` and the suites named per bullet below

- [ ] **Step 1: GREEN — fixture and double hygiene**

- **Pagination:** the `GET …/documents` handler honours `limit` (default 100) and `cursor` and answers a real `nextCursor`, so `useAllDocuments`'s drain is exercised rather than assumed. A test seeds 150 documents and asserts the tree shows all of them after two pages. (Versions pagination landed in Task 1.)
- **`_index` lookalikes:** the seed gains `landing/_index_old` (a plain json document) and `notes/_indexing`, and a test asserts both appear in the tree while `landing/_index` does not — proving the filter is the regex `/(^|\/)_index$/` and not a substring match.
- **`state.members`:** seeded through the same copy-on-seed helper as everything else — `structuredClone(fx.member)` rather than `{ ...fx.member }` — so a handler writing a nested field cannot reach the fixture.
- **Deep copies:** `seed()` uses `structuredClone` for `fx.project` (whose `locales` array and `settings` object are shared by a spread), `fx.environments` and `fx.keyView` (whose `scopes` array is shared).
- **Byte-order sort:** the documents listing sorts with `<`/`>` on `key` then `locale`, not `localeCompare` — the API pages a Mongo index, which is byte order, and `localeCompare` puts `Z` before `a`.
- **`keyOf`:** `pathname.indexOf(after)` finds the *first* occurrence, so a key containing `/documents/` addresses the wrong document. It becomes `lastIndexOf` for the wildcard suffix, with a test for the key `docs/documents/intro`.
- **`fx.project` as a clock:** the handlers write `createdAt: fx.project.createdAt` and `updatedAt: fx.project.createdAt` for "now". A named `export const NOW` already exists in `fixtures.ts`; the handlers use it, and `fx.project.createdAt` goes back to being one project's timestamp.

- [ ] **Step 2: GREEN — the unasserted list**

One test each, in the suite that owns the behaviour:

```tsx
// test/routes/document.test.tsx
it('takes Ctrl+S away from the browser even with nothing to save', async () => {
  await renderRoute('/p/acme/docs/landing/hero')
  const event = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true })
  window.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(true)
})

// test/routes/document-versions.test.tsx
it('keeps the title and tags when a version is restored', async () => { /* PUT body carries doc.title, doc.order, doc.tags */ })
it('sends the document and locale in the unpublish body', async () => { /* { documents: [{ key, locale }] } */ })

// test/docs/tree.test.tsx
it('treats an invalid ?prefix= as the root rather than crashing', async () => { /* ?prefix=/nope */ })

// test/settings/keys.test.tsx
it('refuses a cli key with no scope, and accepts a future expiry', async () => { /* both, via the dialog */ })

// test/editor/fallback-badge.test.tsx  (new file)
it('reaches the fallback explanation with the keyboard', async () => {
  render(<FallbackBadge locale="de" defaultLocale="en" />)
  await userEvent.tab()
  expect(await screen.findByRole('tooltip')).toHaveTextContent('readers get the en value')
})

// test/form/api-form.test.tsx
it('puts the banner above the fields and turns off native validation', () => {
  const { container } = render(<Harness mutate={vi.fn()} />)
  const form = container.querySelector('form')!
  expect(form).toHaveAttribute('novalidate')
  expect(form.firstElementChild).toHaveAttribute('data-testid', 'form-banner')
})
```

- [ ] **Step 3: GREEN — the unit harness**

- `test/setup.ts` installs `window.scrollTo` with `Object.defineProperty(window, 'scrollTo', { value: () => {}, writable: true, configurable: true })`, so a test can spy on it and put it back.
- `test/form/api-form.test.tsx`'s `Harness` calls `expose` from a `useEffect` rather than during render — a side effect in a render body is exactly what React 19's strict double-render turns into a flake.
- **Cold-cache flake** (R28's ten timing-shaped tests): `test/setup.ts` warms the lazily-imported editor chunks once, before any test runs, so the first test that opens an editor is not also paying for a module graph:

```ts
// The editors are lazy chunks (`document-body.tsx`). On a cold run the first
// test to mount one pays for the import inside its own timeout, which is what
// made ten timing-shaped tests fail on a first run and pass on a second.
await Promise.all([
  import('@/components/editor/json-editor'),
  import('@/components/editor/markdown-editor'),
  import('@/lib/schema-validate'),
  import('@/lib/meta-schema'),
])
```

- [ ] **Step 4: GREEN — the e2e harness**

- `STALL_MS` rises to `2_000` and `stall()` additionally waits for the loading state to be *visible* before the caller photographs it — 800 ms raced the screenshot on a loaded machine. Callers that only want the state (not a shot) are unaffected.
- `helpers.ts`'s worker fixture takes the base URL from Playwright rather than hardcoding it: `async ({ playwright }, use, workerInfo) => { const baseURL = workerInfo.project.use.baseURL! … }`.
- `tsconfig.e2e.json` gains the same path mapping the app uses, so an e2e helper may import a shared constant:

```json
"baseUrl": ".",
"paths": { "@/*": ["src/*"] }
```

- `/login` and `/register` are audited **signed out**: the blanket `test.beforeEach(signIn)` in `a11y.spec.ts` is replaced by a `signedIn` flag on each `SCREENS` entry, and the two auth screens set it to `false`.
- `e2e/seeders.ts` exports `bindLandingSchema(request, slug)`, and the worker `seed` stops writing `landing/_index`'s `defaultSchema`. The three specs that need the binding (`schemas.spec.ts`, `form-view.spec.ts`, `editor-schema.spec.ts`) call it against a project of their own, so the shared seed stops schema-binding `landing/` for every spec in the suite (R27 M15, and the structural half of R26's I1).

- [ ] **Step 5: Run**

Run: `npm test -w apps/dashboard && npm run lint`, then `docker compose up -d && npm run e2e -w apps/dashboard` (kill :3000/:5173 first), twice, to prove the cold-run flake is gone.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "test(dashboard): make the doubles and the harness tell the truth

The listing double never paged, sorted by locale rules the API does not use
and resolved keys with indexOf; the seed shared arrays between tests and
doubled one project's timestamp as a clock; eight behaviours were implemented
and never asserted; the e2e seed schema-bound landing/ for every spec, the
stall raced the screenshot, the base URL was hardcoded and the signed-out
screens were audited signed in."
```

---

### Task 8: Browser verification and the README

**Files:**
- Modify: `README.md`
- Run: `apps/dashboard/e2e` at both widths

- [ ] **Step 1: Every changed screen, in all four states, at both widths**

`docker compose up -d`, kill :3000/:5173, then `npm run e2e -w apps/dashboard`. Screens to look at in `apps/dashboard/screenshots/` (gitignored, as before), wide and narrow:

| Screen | States to see |
| --- | --- |
| Settings → Keys | viewer role state, loading, empty, error, populated |
| Settings → Members | viewer role state, populated with and without the add button |
| Document editor (json) | loading (one skeleton, not two), populated form view, populated JSON view with problems, conflict banner + Reload, Restore banner, metadata-save banner |
| Document editor (md/text) | untranslated with the fallback badge, populated |
| Document tree | root level, inside a folder, row menu open, `aria-current` on the open row, empty |
| Unknown `?locale=` | the "This project has no fr locale." state |
| Version history sheet | loading, empty, populated across two pages |
| New key dialog | the scopes group with its error |

- [ ] **Step 2: axe clean**

`npm run e2e -w apps/dashboard -- a11y` for both projects. Expected: zero `wcag2a`/`wcag2aa` violations on every screen in `SCREENS`, including the two signed-out ones.

- [ ] **Step 3: README**

Under **In the dashboard**, add the behaviour that changed: the caller's role now comes from the project (so a viewer sees "you need the … role" rather than a failed request); saves carry `If-Match` so a document changed elsewhere is refused with a Reload/Restore banner instead of being overwritten; a non-default locale is validated against the content a reader would resolve to; version history pages. Under **Browser verification**, add the opt-in `bindLandingSchema` seeder and the note that the shared seed no longer binds `landing/`.

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "docs: record the dashboard behaviour the v1 follow-ups changed

Role gating, optimistic concurrency on save, resolved-content validation for
translations and a paged version history are all visible behaviour; the
browser-verification section gains the opt-in schema seeder that replaced the
shared seed's landing/ binding."
```

---

## Self-review

**Quillet 17 → task.** UX/states: keys-panel 403 → T1 (the role state replaces it; the 403 branch stays as the backstop); sign-out message, `useLogout`, unknown `?locale=`, JSON parse words, md/text `FallbackBadge`, metadata banner, `EnvSwitcher` label + leave copy, `relativeTime`, empty `error=""`, `publishError` → T3; tree focus/active/save-focus/F2 affordance → T4. Accessibility: `aria-current` → T4; scopes fieldset, skip link + route focus, `<aside>` label, single `<main>`, `role=alert` with two controls, Radix focus return → T5. Code health: `json-path` `__proto__`, dead `TYPES.help`, drain mounted twice, `useApiForm` (throwing `onSuccess`, docblock, `Control`), `Field` props, `targetShown`, `shadcn`, devtools version, `errors.ts` duplicate, `ui/checkbox.tsx`, `@cfworker` chunk, one skeleton, `document-editor.tsx` split → T6; `use-tree-keyboard` docblock and `tree.tsx` comments → T4 (where the behaviour they describe changes); `rename-dialog` drain per open → T4; `useMyRole` cost → T1. Test fidelity: pagination, `_index` lookalikes, `state.members`, deep copies, byte order, `keyOf`, `fx.project` clock, the eight unasserted behaviours, `scrollTo`, `expose`, cold-cache flake, e2e stall/baseURL/signed-out audits/`tsconfig.e2e.json`/opt-in seeder → T7. **Quillet 14 dashboard halves:** role → T1, `If-Match` → T1, `_form` → T1, msw no-op-PUT metadata → T1 (the double already applies it; T7 adds the assertion that keeps it that way). **Quillet 22 dashboard side:** faithful msw PUT double → T1, client-side resolved validation → T2.

**Placeholder scan.** No "TBD", no "add appropriate error handling", no "similar to Task N". Every user-visible string is written out; every new symbol is named with its signature in the task that produces it.

**Name consistency.** `useMyRole` → `{ role, isPending, isError, error, canManage, refetch }` in T1, consumed by T1's panels only. `deepMerge` (T2) is consumed by T1's double and T6's `use-editor-problems.ts`. `describeJsonError` (T3) is consumed only by `json-editor.tsx`. `useTreeKeyboard`'s `{ active, focusFirst, itemProps }` (T4) is consumed by `tree.tsx` and by `tree-node.tsx`'s new `active` prop. `useVersions(…, { enabled, bodies })` (T1) is consumed by `HistorySheet` and `VersionMode`. `useAllDocuments(slug, env, prefix, options)` (T1/T4) is consumed by `tree.tsx`, `useTakenKeys` and `ref-picker.tsx` (which passes no options and is unchanged).

## Not in this plan

- **`renderRoute` omits `{ router }`** — already returns it (`test/render.tsx:61`); the ticket bullet is stale. Nothing to do beyond noting it on Quillet 17.
- **msw no-op-PUT metadata divergence** — the double already applies metadata on an unchanged-hash PUT (`test/msw/handlers.ts`, the `applyMetadata` branch). Only the missing assertion is added (T7).
- **`dashboard.module.ts` static fallback allowlist** — ruling 16, API side, Plan A.
- **Deep-link fallback `Cache-Control`** — the same API-side behaviour; it is asserted where the header is set, not in the dashboard suite.
- **ReDoS heuristic** — ruling 15, deferred by the controller, recorded on Quillet 16.
- **Quillet 13, 15, 16 and the rest of 14** — Plan A.

## Definition of done

`npm test -w apps/dashboard`, `npm run lint`, `npm run build -w apps/dashboard` and `npm run e2e -w apps/dashboard` (both projects, twice from cold) green; axe clean at 1280 and 1024 on every screen in `SCREENS`; screenshots reviewed against §9.2 in all four states; README updated; Notion **Quillet 17** and the dashboard halves of **Quillet 14** and **Quillet 22** moved to Done.
