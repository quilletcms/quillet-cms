# Content Index and Sidebar Split Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An index of everything an environment holds at `/content`, and a sidebar of three kind-filtered trees.

**Architecture:** One pure `kindOf()` test decides Document / Instance / Schema from a listing row, and everything else reads it — the sidebar's three sections, the table's Type column, and the type filter. Routes move from `/docs` to `/content`. No API change: every column is already on a listing row, and search, filter and sort are client-side over the listing the dashboard already drains.

**Tech Stack:** React 19, TanStack Router (file-based routes — `routeTree.gen.ts` is generated, never hand-edited), TanStack Query, Vitest + Testing Library + `msw`, Playwright, Tailwind v4, shadcn primitives under `src/components/ui/` (prettier-ignored; do not reformat).

**Spec:** `docs/superpowers/specs/2026-09-14-quillet-content-index-design.md`

## Global Constraints

- **Working directory is `apps/dashboard`** for test and lint commands unless stated. Repo-wide checks (`npm test`, `npm run lint`, `npm run format:check`) run from the repository root.
- **The three kinds, in this order** (§2 — the order matters): `isSchemaKey(key)` → **Schema**; else `effectiveSchema !== null` → **Component instance**; else **Document**. A singleton's instance is a component instance.
- **A component *is* a schema.** `_schemas/button` is the component `button`. The kind is called "Schema" only because the column answers "what is this row".
- **URLs:** `/p/:project/docs/*` → `/p/:project/content/*`, **clean break** — nothing serves the old path. `?prefix=`, `?locale=` and `?env=` keep their meanings.
- **`?prefix=` stays a single shared value.** Documents and Component instances both follow it; Schemas ignores it and is always rooted at `_schemas/`.
- **One row per document** in the table, not per locale. `version`, `createdAt`, `updatedAt` come from the **project's default locale**; a Locales column lists the rest. The known understatement is in spec §5.1 — do not "fix" it with a cleverer rule.
- **A Schema row links to the builder** (`/p/:project/components/:name`), not to the document editor.
- **The real rename cost is 22 hand-written references across 11 files**, not the 53 the spec estimates — the rest were `routeTree.gen.ts` (regenerates) and `schema.d.ts` (generated, and its matches are API prose). The spec's figure was measured before those were excluded.
- **Tests are written first and watched to fail.** Red → green → commit.
- **Do not claim a suite passed without running it.** The Playwright suite needs :3000 and :5173; if held, say the suite is unrun.
- **Prettier:** `npx prettier --write <files>` before committing.

---

### Task 1: The kind test

One pure module, because four things read it: the three sidebar sections, the table's Type column, the type filter, and the row's link target.

**Files:**
- Create: `apps/dashboard/src/lib/content-kind.ts`
- Test: `apps/dashboard/test/lib/content-kind.test.ts`

**Interfaces:**
- Consumes: `isSchemaKey(key: string): boolean` from `@/lib/key`.
- Produces:
  - `type ContentKind = 'document' | 'instance' | 'schema'`
  - `kindOf(row: { key: string; effectiveSchema: string | null }): ContentKind`
  - `KIND_LABEL: Record<ContentKind, string>` — `{ document: 'Document', instance: 'Component instance', schema: 'Schema' }`; the sidebar's headings are these plus an `s`
  - `KINDS: readonly ContentKind[]` — in the order they are offered: `['document', 'instance', 'schema']`

- [ ] **Step 1: Write the failing test**

Create `apps/dashboard/test/lib/content-kind.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { kindOf, KIND_LABEL, KINDS } from '@/lib/content-kind'

describe('kindOf', () => {
  it('calls a `_schemas/` body a schema, whatever else is true of it', () => {
    // The order of the test matters: a schema answers to no component, but one
    // that somehow did would still be a schema.
    expect(kindOf({ key: '_schemas/button', effectiveSchema: null })).toBe('schema')
    expect(kindOf({ key: '_schemas/button', effectiveSchema: 'button' })).toBe('schema')
  })

  it('calls a document with a component an instance, wherever it lives', () => {
    expect(kindOf({ key: 'landing/spring', effectiveSchema: 'hero' })).toBe('instance')
    // A singleton's instance is an instance like any other: its key is a fact
    // about where it lives, not about what kind of thing it is.
    expect(kindOf({ key: '_singletons/settings', effectiveSchema: 'settings' })).toBe('instance')
  })

  it('calls everything else a document', () => {
    expect(kindOf({ key: 'home_page', effectiveSchema: null })).toBe('document')
    expect(kindOf({ key: 'notes/old_index', effectiveSchema: null })).toBe('document')
  })
})

describe('the offered kinds', () => {
  it('are in the order a reader meets them, and every one is named', () => {
    expect(KINDS).toEqual(['document', 'instance', 'schema'])
    expect(KINDS.map((kind) => KIND_LABEL[kind])).toEqual(['Document', 'Instance', 'Schema'])
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/dashboard && npx vitest run test/lib/content-kind.test.ts`
Expected: FAIL — `Failed to resolve import "@/lib/content-kind"`.

- [ ] **Step 3: Write minimal implementation**

Create `apps/dashboard/src/lib/content-kind.ts`:

```ts
import { isSchemaKey } from './key'

/**
 * What kind of thing a listing row is (spec §2).
 *
 * Three answers rather than the two the API has. To the API every row is a
 * document; to a person a schema is a rule, an instance is a page made from
 * one, and a document is neither — and the sidebar, the table's Type column
 * and its filter all have to agree about which is which.
 */
export type ContentKind = 'document' | 'instance' | 'schema'

/** In the order a reader meets them, which is the order the filter offers. */
export const KINDS: readonly ContentKind[] = ['document', 'instance', 'schema']

/** What each is called on screen. */
export const KIND_LABEL: Record<ContentKind, string> = {
  document: 'Document',
  instance: 'Instance',
  schema: 'Schema',
}

/**
 * The kind, from what every listing row already carries — no request of its
 * own, and no second opinion about a binding the API has already resolved.
 *
 * The order is the rule: a key under `_schemas/` is a schema whatever else is
 * true of it, because that is where the API keeps rules and nothing else.
 */
export function kindOf(row: { key: string; effectiveSchema: string | null }): ContentKind {
  if (isSchemaKey(row.key)) return 'schema'
  return row.effectiveSchema === null ? 'document' : 'instance'
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/dashboard && npx vitest run test/lib/content-kind.test.ts`
Expected: PASS, 4 tests.

- [ ] **Step 5: Commit**

```bash
cd /Users/iegorkozakov/orca/workspaces/quillet-cms/shrimp
npx prettier --write apps/dashboard/src/lib/content-kind.ts apps/dashboard/test/lib/content-kind.test.ts
git add apps/dashboard/src/lib/content-kind.ts apps/dashboard/test/lib/content-kind.test.ts
git commit -m "feat(dashboard): one answer to what kind of thing a row is"
```

---

### Task 2: The URL move

Mechanical and total. Everything after this is written in the new paths rather than moved twice.

**Files:**
- Rename: `src/routes/_app/p.$project/docs.tsx` → `content.tsx`
- Rename: `src/routes/_app/p.$project/docs.$.tsx` → `content.$.tsx`
- Rename: `src/routes/_app/p.$project/docs/index.tsx` → `content/index.tsx`
- Modify: the 22 hand-written references listed in Step 1
- Regenerate: `src/routeTree.gen.ts` (by running the dev server or `npx tsc` after the plugin runs — never by hand)
- Test: every suite that navigates to `/docs`

**Interfaces:**
- Produces: `documentPath(slug, key)` returns `/p/<slug>/content/<key>`. Every typed `to="/p/$project/docs"` becomes `to="/p/$project/content"`.

- [ ] **Step 1: List what moves**

Run: `cd apps/dashboard && grep -rn "/docs" src --include='*.ts' --include='*.tsx' | grep -v "routeTree.gen\|schema.d.ts"`
Expected: 22 lines across 11 files — `components/components/new-instance-dialog.tsx`, `components/docs/tree-node.tsx`, `components/docs/tree.tsx`, `components/shell/env-switcher.tsx`, `components/shell/project-nav.tsx`, `components/shell/top-bar.tsx`, `lib/schema-validate.ts`, `lib/tree.ts`, and the three route files plus `routes/_app/p.$project/index.tsx` and `routes/_app/projects.new.tsx`.

Record the list. Some are comments referring to the route by name; those change too, or the next reader is sent to a path that does not exist.

- [ ] **Step 2: Write the failing test**

In `apps/dashboard/test/shell/app-shell.test.tsx`, add:

```tsx
it('serves content at /content and nothing at the old path', async () => {
  const { router } = await renderRoute(`/p/${fx.project.slug}/content`)
  expect(router.state.location.pathname).toBe(`/p/${fx.project.slug}/content`)
  expect(await screen.findByRole('link', { name: 'Content' })).toBeInTheDocument()
})
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd apps/dashboard && npx vitest run test/shell/app-shell.test.tsx -t 'serves content at'`
Expected: FAIL — the router has no `/content` route, so it lands on the not-found boundary and no `Content` link renders.

- [ ] **Step 4: Move the files and the references**

```bash
cd apps/dashboard/src/routes/_app/p.\$project
git mv docs.tsx content.tsx
git mv docs.\$.tsx content.\$.tsx
git mv docs content
```

Then in each of the 22 places, `/p/$project/docs` → `/p/$project/content` and `/docs/` → `/content/`. In `lib/tree.ts`:

```ts
export function documentPath(slug: string, key: string): string {
  return `/p/${slug}/content/${encodeKey(key)}`
}
```

Regenerate the route tree by starting the dev server once (`npx vite` in `apps/dashboard`, then stop it) or by running `npx vitest run` — the TanStack plugin runs under both. Never edit `routeTree.gen.ts`.

- [ ] **Step 5: Run the whole suite and follow the failures**

Run: `cd apps/dashboard && npx vitest run`
Expected: many failures, all of the form "navigated to `/p/acme/docs…` and found nothing". Change each test's path to `/content`. These are the same rename, not a behaviour change — do not weaken an assertion to make one pass.

Then: `grep -rn "/docs" test e2e` — update the browser suite the same way.

- [ ] **Step 6: Verify green and commit**

Run: `cd apps/dashboard && npx vitest run && npx tsc -p tsconfig.json --noEmit && npx tsc -p tsconfig.e2e.json --noEmit`
Expected: PASS, clean.

```bash
cd /Users/iegorkozakov/orca/workspaces/quillet-cms/shrimp
npx prettier --write apps/dashboard/src apps/dashboard/test apps/dashboard/e2e
git add -A apps/dashboard
git commit -m "feat(dashboard): content lives at /content"
```

---

### Task 3: Three sidebar sections

**Files:**
- Modify: `apps/dashboard/src/components/docs/tree.tsx` (the tree takes a kind)
- Create: `apps/dashboard/src/components/docs/content-sections.tsx`
- Modify: `apps/dashboard/src/routes/_app/p.$project/content.tsx` (renders the sections into the sidebar slot)
- Test: `apps/dashboard/test/docs/sections.test.tsx`

**Interfaces:**
- Consumes: `kindOf`, `KIND_LABEL`, `KINDS` from Task 1; `SCHEMAS_SEGMENT` from `@/lib/key`.
- Produces: `DocumentTree` gains `kind: ContentKind` and `rootPrefix?: string` (when given, the tree ignores `?prefix=` and is rooted there). `ContentSections` takes the same props `DocumentTree` takes today and renders the three.

- [ ] **Step 1: Write the failing test**

Create `apps/dashboard/test/docs/sections.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fx } from '../msw/fixtures'
import { renderRoute } from '../render'

const path = `/p/${fx.project.slug}/content`
const section = (name: string) => screen.getByRole('tree', { name })

describe('the sidebar’s three sections', () => {
  it('files every row under the kind it is', async () => {
    await renderRoute(path)
    await screen.findByRole('tree', { name: 'Documents' })

    // `_schemas/` is rooted, so its rows are the components themselves.
    expect(within(section('Schemas')).getByRole('treeitem', { name: 'hero' })).toBeInTheDocument()
    // A folder appears in a section exactly when it holds something of that
    // kind: `landing/` holds instances, `notes/` holds plain documents.
    expect(
      within(section('Component instances')).getByRole('treeitem', { name: /landing/ }),
    ).toBeInTheDocument()
    expect(within(section('Documents')).getByRole('treeitem', { name: /notes/ })).toBeInTheDocument()
    // And no section holds another's rows.
    expect(within(section('Documents')).queryByRole('treeitem', { name: 'hero' })).toBeNull()
    // §4.4: the library keeps its own way in. The Schemas tree is for jumping
    // to one; Components is for looking at all of them.
    expect(screen.getByRole('link', { name: 'Components' })).toBeInTheDocument()
  })

  it('re-scopes Documents and Instances together, and leaves Schemas alone', async () => {
    const { router } = await renderRoute(path)
    await screen.findByRole('tree', { name: 'Documents' })

    await userEvent.click(
      within(section('Component instances')).getByRole('treeitem', { name: /landing/ }),
    )
    // One `?prefix=` drives both: a folder seen through two lenses.
    expect(router.state.location.search).toEqual(expect.objectContaining({ prefix: 'landing/' }))
    // Schemas is rooted at `_schemas/` and does not move.
    expect(within(section('Schemas')).getByRole('treeitem', { name: 'hero' })).toBeInTheDocument()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/dashboard && npx vitest run test/docs/sections.test.tsx`
Expected: FAIL — there is one tree, named `Content`, not three.

- [ ] **Step 3: Write minimal implementation**

In `tree.tsx`, filter the listing before `buildTree` and label the tree by its kind:

```tsx
// Filtering the listing rather than the built tree, so each section's folders
// and their counts are of that kind and no other — `buildTree` derives both
// from the rows it is given, so a filter here is the whole of it.
const mine = useMemo(() => documents.items.filter((item) => kindOf(item) === kind), [documents.items, kind])
const { folders, documents: leaves } = useMemo(() => buildTree(mine, at), [mine, at])
```

where `at` is `rootPrefix ?? prefix` — `rootPrefix` is what makes Schemas ignore `?prefix=`. Give the tree `aria-label={KIND_LABEL[kind] + 's'}` so the three are told apart.

Create `content-sections.tsx` rendering three `DocumentTree`s under headings: Documents (`kind="document"`), Component instances (`kind="instance"`), Schemas (`kind="schema"` with `rootPrefix={`${SCHEMAS_SEGMENT}/`}`). Point `content.tsx`'s `SidebarSlot` at it.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/dashboard && npx vitest run test/docs`
Expected: PASS. Existing tree tests query `role="tree", name: "Content"` — retarget each at the section it is really about, most often Documents. A test about ordering or keyboard movement belongs to Documents; one about a schema's icon belongs to Schemas.

- [ ] **Step 5: Commit**

```bash
cd /Users/iegorkozakov/orca/workspaces/quillet-cms/shrimp
npx prettier --write apps/dashboard/src/components/docs apps/dashboard/test/docs apps/dashboard/src/routes
git add -A apps/dashboard
git commit -m "feat(dashboard): the sidebar says what kind each thing is"
```

---

### Task 4: The index's rows

The collapse rule on its own, before any markup.

**Files:**
- Create: `apps/dashboard/src/components/content/content-rows.ts`
- Test: `apps/dashboard/test/content/content-rows.test.ts`

**Interfaces:**
- Consumes: `kindOf`, `ContentKind` from Task 1.
- Produces:
  - `interface ContentRow { key: string; title: string | null; locales: string[]; kind: ContentKind; component: string | null; version: number | null; createdAt: string; updatedAt: string }`
  - `contentRows(items: DocumentView[], defaultLocale: string): ContentRow[]`

- [ ] **Step 1: Write the failing test**

Create `apps/dashboard/test/content/content-rows.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { contentRows } from '@/components/content/content-rows'
import { fx } from '../msw/fixtures'

const EN = fx.documentView({
  key: 'landing/hero',
  locale: 'en-US',
  title: 'Hero',
  version: 3,
  createdAt: '2026-09-01T00:00:00.000Z',
  updatedAt: '2026-09-10T00:00:00.000Z',
})
const DE = fx.documentView({
  key: 'landing/hero',
  locale: 'de-DE',
  title: 'Held',
  version: 1,
  createdAt: '2026-09-02T00:00:00.000Z',
  updatedAt: '2026-09-12T00:00:00.000Z',
})

describe('contentRows', () => {
  it('is one row per document, numbered by the default locale', () => {
    const rows = contentRows([DE, EN], 'en-US')
    expect(rows).toHaveLength(1)
    const [row] = rows
    expect(row.title).toBe('Hero')
    // The default locale's numbers, even though de-DE was edited later — the
    // known understatement of spec §5.1, asserted so it stays deliberate.
    expect(row.version).toBe(3)
    expect(row.updatedAt).toBe('2026-09-10T00:00:00.000Z')
    expect(row.locales).toEqual(['de-DE', 'en-US'])
  })

  it('falls back to whichever locale exists when the default does not', () => {
    const rows = contentRows([DE], 'en-US')
    expect(rows[0]?.title).toBe('Held')
    expect(rows[0]?.version).toBe(1)
  })

  it('carries the kind and the component an instance answers to', () => {
    const rows = contentRows(
      [fx.documentView({ key: 'landing/spring', schema: 'page', effectiveSchema: 'page' })],
      'en-US',
    )
    expect(rows[0]?.kind).toBe('instance')
    expect(rows[0]?.component).toBe('page')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/dashboard && npx vitest run test/content/content-rows.test.ts`
Expected: FAIL — `Failed to resolve import "@/components/content/content-rows"`.

- [ ] **Step 3: Write minimal implementation**

```ts
import { kindOf, type ContentKind } from '@/lib/content-kind'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

/** One document in the index, whatever locales it exists in. */
export interface ContentRow {
  key: string
  title: string | null
  /** Every locale it exists in, sorted. */
  locales: string[]
  kind: ContentKind
  /** The component an instance answers to, or `null`. */
  component: string | null
  version: number | null
  createdAt: string
  updatedAt: string
}

/**
 * The listing as one row per document (spec §5.1).
 *
 * `version`, `createdAt` and `updatedAt` are per locale in the API, so a
 * collapsed row has to choose one: the project's default locale, or the first
 * locale that exists when there is no default-locale row at all — a document
 * written only as a translation is still a document.
 *
 * The known cost is in the spec: a translation edited more recently than its
 * default locale makes the row understate its Updated time. The Locales column
 * is what says so; a cleverer rule would make two columns describe two
 * different locales, which is worse.
 */
export function contentRows(items: DocumentView[], defaultLocale: string): ContentRow[] {
  const byKey = new Map<string, { row: ContentRow; pinned: boolean }>()
  for (const item of items) {
    const pinned = item.locale === defaultLocale
    const held = byKey.get(item.key)
    if (held === undefined) {
      byKey.set(item.key, {
        pinned,
        row: {
          key: item.key,
          title: item.title,
          locales: [item.locale],
          kind: kindOf(item),
          component: kindOf(item) === 'instance' ? item.effectiveSchema : null,
          version: item.version,
          createdAt: item.createdAt,
          updatedAt: item.updatedAt,
        },
      })
      continue
    }
    held.row.locales = [...held.row.locales, item.locale].sort()
    if (held.pinned || !pinned) continue
    // The default locale arrived second: its numbers replace the stand-in's.
    held.pinned = true
    held.row.title = item.title
    held.row.version = item.version
    held.row.createdAt = item.createdAt
    held.row.updatedAt = item.updatedAt
  }
  return [...byKey.values()].map((held) => held.row)
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/dashboard && npx vitest run test/content/content-rows.test.ts`
Expected: PASS, 3 tests.

- [ ] **Step 5: Commit**

```bash
cd /Users/iegorkozakov/orca/workspaces/quillet-cms/shrimp
npx prettier --write apps/dashboard/src/components/content apps/dashboard/test/content
git add apps/dashboard/src/components/content apps/dashboard/test/content
git commit -m "feat(dashboard): the listing as one row per document"
```

---

### Task 5: Narrowing and ordering

Search, type and sort as pure functions, before the table that uses them.

**Files:**
- Modify: `apps/dashboard/src/components/content/content-rows.ts`
- Test: `apps/dashboard/test/content/content-rows.test.ts`

**Interfaces:**
- Consumes: `ContentRow` from Task 4.
- Produces:
  - `type SortKey = 'title' | 'key' | 'version' | 'createdAt' | 'updatedAt'`
  - `type SortDir = 'asc' | 'desc'`
  - `narrow(rows: ContentRow[], q: string, type: ContentKind | null): ContentRow[]`
  - `order(rows: ContentRow[], sort: SortKey, dir: SortDir): ContentRow[]`
  - `DEFAULT_SORT: SortKey` = `'updatedAt'`, `DEFAULT_DIR: SortDir` = `'desc'`

- [ ] **Step 1: Write the failing test**

Append to `test/content/content-rows.test.ts`:

```ts
import { narrow, order, type ContentRow } from '@/components/content/content-rows'

// Typed, not `as const`: `as const` would make `locales` a readonly tuple,
// which is not assignable to `ContentRow['locales']`.
const rows: ContentRow[] = [
  { key: 'home_page', title: 'Home page', kind: 'document', component: null, version: 1,
    locales: ['en-US'], createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z' },
  { key: 'landing/spring', title: 'Spring', kind: 'instance', component: 'hero', version: 3,
    locales: ['en-US'], createdAt: '2026-09-02T00:00:00.000Z', updatedAt: '2026-09-12T00:00:00.000Z' },
  { key: '_schemas/hero', title: null, kind: 'schema', component: null, version: 2,
    locales: ['en-US'], createdAt: '2026-09-03T00:00:00.000Z', updatedAt: '2026-09-05T00:00:00.000Z' },
]

describe('narrow', () => {
  it('searches the title and the key, and takes everything for an empty needle', () => {
    expect(narrow([...rows], '', null)).toHaveLength(3)
    expect(narrow([...rows], 'spring', null).map((r) => r.key)).toEqual(['landing/spring'])
    // By key: `_schemas/hero` has no title at all, so the key is the only
    // thing there is to search.
    expect(narrow([...rows], '_schemas/', null).map((r) => r.key)).toEqual(['_schemas/hero'])
  })

  it('narrows to one kind, and combines with the search', () => {
    expect(narrow([...rows], '', 'instance').map((r) => r.key)).toEqual(['landing/spring'])
    expect(narrow([...rows], 'home', 'instance')).toEqual([])
  })
})

describe('order', () => {
  it('puts the most recently updated first by default', () => {
    expect(order([...rows], 'updatedAt', 'desc').map((r) => r.key)).toEqual([
      'landing/spring',
      '_schemas/hero',
      'home_page',
    ])
  })

  it('sorts by key, and by title with the untitled last', () => {
    expect(order([...rows], 'key', 'asc').map((r) => r.key)).toEqual([
      '_schemas/hero',
      'home_page',
      'landing/spring',
    ])
    // An untitled row sorts last whichever way the column points: it has no
    // title, rather than one that sorts early.
    expect(order([...rows], 'title', 'asc').map((r) => r.key).at(-1)).toBe('_schemas/hero')
    expect(order([...rows], 'title', 'desc').map((r) => r.key).at(-1)).toBe('_schemas/hero')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/dashboard && npx vitest run test/content/content-rows.test.ts`
Expected: FAIL — `narrow` and `order` are not exported.

- [ ] **Step 3: Write minimal implementation**

Append to `content-rows.ts`:

```ts
export type SortKey = 'title' | 'key' | 'version' | 'createdAt' | 'updatedAt'
export type SortDir = 'asc' | 'desc'

/** An index is read to find what changed (spec §5.4). */
export const DEFAULT_SORT: SortKey = 'updatedAt'
export const DEFAULT_DIR: SortDir = 'desc'

/** The rows a search and a kind leave, in the order they came. */
export function narrow(rows: ContentRow[], q: string, type: ContentKind | null): ContentRow[] {
  const needle = q.trim().toLowerCase()
  return rows.filter((row) => {
    if (type !== null && row.kind !== type) return false
    if (needle === '') return true
    return (
      row.key.toLowerCase().includes(needle) ||
      (row.title ?? '').toLowerCase().includes(needle)
    )
  })
}

/**
 * The rows in one column's order.
 *
 * An untitled row sorts last whichever way the Title column points: it has no
 * title, rather than one that happens to sort early, and flipping the column
 * must not make emptiness the answer to "which is first".
 */
export function order(rows: ContentRow[], sort: SortKey, dir: SortDir): ContentRow[] {
  const sign = dir === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    if (sort === 'title') {
      if ((a.title ?? '') === '' || (b.title ?? '') === '') {
        if ((a.title ?? '') === '' && (b.title ?? '') === '') return a.key.localeCompare(b.key)
        return (a.title ?? '') === '' ? 1 : -1
      }
      return sign * (a.title ?? '').localeCompare(b.title ?? '')
    }
    if (sort === 'key') return sign * a.key.localeCompare(b.key)
    if (sort === 'version') return sign * ((a.version ?? 0) - (b.version ?? 0))
    return sign * a[sort].localeCompare(b[sort])
  })
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/dashboard && npx vitest run test/content/content-rows.test.ts`
Expected: PASS, 7 tests.

- [ ] **Step 5: Commit**

```bash
cd /Users/iegorkozakov/orca/workspaces/quillet-cms/shrimp
npx prettier --write apps/dashboard/src/components/content apps/dashboard/test/content
git add apps/dashboard/src/components/content apps/dashboard/test/content
git commit -m "feat(dashboard): search, filter and order the index's rows"
```

---

### Task 6: The index screen

**Files:**
- Create: `apps/dashboard/src/components/content/content-table.tsx`
- Modify: `apps/dashboard/src/routes/_app/p.$project/content/index.tsx`
- Test: `apps/dashboard/test/content/index.test.tsx`

**Interfaces:**
- Consumes: `contentRows`, `narrow`, `order`, `DEFAULT_SORT`, `DEFAULT_DIR` from Tasks 4–5; `KIND_LABEL`, `KINDS` from Task 1; `useAllDocuments(slug, env, '')` from `@/api/hooks/documents`; `relativeTime(iso)` from `@/lib/relative-time`; `documentPath`, `componentPath` from `@/lib/tree`; `schemaNameOf` — if absent, derive with `key.slice(SCHEMAS_SEGMENT.length + 1)`.
- Produces: the route's `validateSearch` gains `q`, `type`, `sort`, `dir`, all optional.

- [ ] **Step 1: Write the failing test**

Create `apps/dashboard/test/content/index.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fx } from '../msw/fixtures'
import { documentId, state } from '../msw/state'
import { renderRoute } from '../render'

const path = `/p/${fx.project.slug}/content`
const table = () => screen.getByRole('table', { name: 'Content' })
const rowFor = (key: string) => within(table()).getByRole('row', { name: new RegExp(key) })

describe('the content index', () => {
  it('lists everything the environment holds, with what each row is', async () => {
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Content' })

    // A plain document, an instance naming its component, and a schema.
    expect(within(rowFor('docs/intro')).getByText('Document')).toBeInTheDocument()
    const spring = rowFor('landing/spring')
    expect(within(spring).getByText('Component instance')).toBeInTheDocument()
    expect(within(spring).getByText('page')).toBeInTheDocument()
    expect(within(rowFor('_schemas/hero')).getByText('Schema')).toBeInTheDocument()
  })

  it('sends a schema row to the builder and everything else to the editor', async () => {
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Content' })

    expect(within(rowFor('_schemas/hero')).getByRole('link', { name: /hero/ })).toHaveAttribute(
      'href',
      expect.stringContaining(`/p/${fx.project.slug}/components/hero`),
    )
    expect(within(rowFor('docs/intro')).getByRole('link', { name: /intro/ })).toHaveAttribute(
      'href',
      expect.stringContaining(`/p/${fx.project.slug}/content/docs/intro`),
    )
  })

  it('narrows by search and by type, and says so in the URL', async () => {
    const { router } = await renderRoute(path)
    await screen.findByRole('table', { name: 'Content' })

    await userEvent.type(screen.getByLabelText('Search'), 'spring')
    await waitFor(() =>
      expect(router.state.location.search).toEqual(expect.objectContaining({ q: 'spring' })),
    )
    await waitFor(() => expect(within(table()).getAllByRole('row')).toHaveLength(2)) // header + 1
  })

  it('opens filtered when the URL says so', async () => {
    await renderRoute(`${path}?type=schema`)
    await screen.findByRole('table', { name: 'Content' })
    const rows = within(table()).getAllByRole('row').slice(1)
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(within(row).getByText('Schema')).toBeInTheDocument()
  })

  it('says which filter emptied it, rather than that there is nothing', async () => {
    await renderRoute(`${path}?q=nothingmatchesthis`)
    // Named, because a search and a type are two different reasons to be
    // empty, and neither means the environment is.
    expect(await screen.findByText(/No content matches/)).toBeInTheDocument()
    expect(screen.getByText(/nothingmatchesthis/)).toBeInTheDocument()
  })

  it('draws the first page and offers the rest, rather than every row at once', async () => {
    // 260 documents: past the 200 cap, so Show more is the only way to the
    // tail and the first render is bounded.
    for (let n = 0; n < 260; n += 1) {
      const doc = fx.documentView({ key: `bulk/d${String(n).padStart(3, '0')}`, title: `Bulk ${n}` })
      state.documents.set(documentId(doc.key, doc.locale), doc)
    }
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Content' })
    expect(within(table()).getAllByRole('row')).toHaveLength(201) // header + 200

    await userEvent.click(screen.getByRole('button', { name: 'Show more' }))
    await waitFor(() =>
      expect(within(table()).getAllByRole('row').length).toBeGreaterThan(201),
    )
  })

  it('offers New on the index, since the index is the root now', async () => {
    // §5.7: the menu lives on the folder summary today, and the table is what
    // the root shows instead of it.
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Content' })
    await userEvent.click(screen.getByRole('button', { name: 'New' }))
    expect(screen.getByRole('menuitem', { name: 'Document' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Component instance' })).toBeInTheDocument()
  })

  it('says an empty environment is empty, not that a filter emptied it', async () => {
    state.documents.clear()
    await renderRoute(path)
    // Read off the unfiltered count rather than off the rendered rows, which
    // are empty for both reasons.
    expect(await screen.findByText(/No content yet/)).toBeInTheDocument()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/dashboard && npx vitest run test/content/index.test.tsx`
Expected: FAIL — no table named Content.

- [ ] **Step 3: Write minimal implementation**

`content-table.tsx`, following `components-table.tsx`'s plain-`<table>` shape:

```tsx
/** The columns of spec §5.2, and which of them a click can order by. */
const COLUMNS: { key: SortKey | null; label: string }[] = [
  { key: 'title', label: 'Title' },
  { key: 'key', label: 'Key' },
  { key: null, label: 'Locales' },
  { key: null, label: 'Type' },
  { key: 'version', label: 'Version' },
  { key: 'updatedAt', label: 'Updated' },
  { key: 'createdAt', label: 'Created' },
]

function SortHeader({ column, sort, dir, onSort }: SortHeaderProps) {
  if (column.key === null) return <th className="px-3 py-2 font-medium">{column.label}</th>
  const on = sort === column.key
  return (
    // `aria-sort` on the cell, the button inside it: the cell is what carries
    // the state and the button is what changes it.
    <th aria-sort={on ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'} className="px-3 py-2">
      <button
        type="button"
        className="font-medium underline-offset-4 hover:underline"
        onClick={() => onSort(column.key!, on && dir === 'desc' ? 'asc' : 'desc')}
      >
        {column.label}
        {on ? <span aria-hidden="true">{dir === 'asc' ? ' ↑' : ' ↓'}</span> : null}
      </button>
    </th>
  )
}

function Row({ row, slug, urlEnv }: { row: ContentRow; slug: string; urlEnv: string | undefined }) {
  // A schema's editor is the builder (§5.3); everything else opens in the
  // document editor.
  const href =
    row.kind === 'schema'
      ? componentPath(slug, row.key.slice(SCHEMAS_SEGMENT.length + 1))
      : documentPath(slug, row.key)
  return (
    <tr className="border-t">
      <td className="px-3 py-2">{row.title ?? <span className="text-muted-foreground">—</span>}</td>
      <td className="px-3 py-2">
        <Link to={href} search={{ env: urlEnv }} className="font-mono text-xs hover:underline">
          {row.key}
        </Link>
      </td>
      <td className="px-3 py-2 text-xs text-muted-foreground">{row.locales.join(', ')}</td>
      <td className="px-3 py-2">
        <Badge variant="secondary">{KIND_LABEL[row.kind]}</Badge>
        {row.component === null ? null : (
          <span className="ml-2 font-mono text-xs text-muted-foreground">{row.component}</span>
        )}
      </td>
      <td className="px-3 py-2 font-mono text-xs">{row.version === null ? '—' : `v${row.version}`}</td>
      <td className="px-3 py-2 text-xs text-muted-foreground">
        <time dateTime={row.updatedAt} title={row.updatedAt}>{relativeTime(row.updatedAt)}</time>
      </td>
      <td className="px-3 py-2 text-xs text-muted-foreground">
        <time dateTime={row.createdAt} title={row.createdAt}>{relativeTime(row.createdAt)}</time>
      </td>
    </tr>
  )
}
```

The table itself is `<table aria-label="Content">` with a `<caption className="sr-only">` naming what is filtered, `COLUMNS.map(SortHeader)` in its `<thead>`, and `visible.map(Row)` in its `<tbody>`.

`content/index.tsx` gains the search params and renders the table when `prefix` is empty, the existing folder summary otherwise:

```tsx
const search = z.object({
  prefix: z.string().optional(),
  env: z.string().optional(),
  q: z.string().optional(),
  type: z.enum(['document', 'instance', 'schema']).optional(),
  sort: z.enum(['title', 'key', 'version', 'createdAt', 'updatedAt']).optional(),
  dir: z.enum(['asc', 'desc']).optional(),
})
```

The 200-row cap and Show more:

```tsx
// The listing is drained already, so the rows are free; drawing them is not.
const [shown, setShown] = useState(PAGE)
const visible = ordered.slice(0, shown)
```

with `const PAGE = 200` and a Show more button when `ordered.length > shown`.

Four states as §5.6: skeleton while `documents.isPending`; `ErrorState` with Retry on `isError`; `EmptyState` titled "No content yet" when the *unfiltered* rows are empty and "No content matches" when a filter emptied them, naming the search and the type; otherwise the table.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/dashboard && npx vitest run test/content`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
cd /Users/iegorkozakov/orca/workspaces/quillet-cms/shrimp
npx prettier --write apps/dashboard/src apps/dashboard/test
git add -A apps/dashboard
git commit -m "feat(dashboard): an index of everything the environment holds"
```

---

### Task 7: The browser suite

**Files:**
- Create: `apps/dashboard/e2e/content-index.spec.ts`

- [ ] **Step 1: Check the ports**

Run: `lsof -nP -iTCP:3000 -iTCP:5173 -sTCP:LISTEN`
If anything is listening from another checkout, **stop**: `reuseExistingServer` would run the specs against that checkout. Report the collision and leave the spec unrun.

- [ ] **Step 2: Write the flow**

```ts
test('indexes everything, narrows it, and opens the right editor', async ({ page }) => {
  test.slow()
  const slug = await aProjectWithHeroes(page.request)
  await page.goto(`/p/${slug}/content`)
  const table = page.getByRole('table', { name: 'Content' })
  await expect(table).toBeVisible()

  // One row of each kind, each saying what it is.
  await expect(table.getByRole('row', { name: /_schemas\/hero/ })).toContainText('Schema')
  await expect(table.getByRole('row', { name: /heroes\/spring/ })).toContainText('Component instance')
  await expectToFit(page)
  await axeIsClean(page)

  // Narrowed by the search, and the URL says so.
  await page.getByLabel('Search').fill('spring')
  await expect(page).toHaveURL(/q=spring/)
  await expect(table.getByRole('row')).toHaveCount(2) // header + 1

  // A schema row opens the builder, not the document editor.
  await page.getByLabel('Search').fill('_schemas/hero')
  await table.getByRole('link', { name: '_schemas/hero' }).click()
  await expect(page).toHaveURL(new RegExp(`/p/${slug}/components/hero`))
})
```

`aProjectWithHeroes`, `expectToFit` and `axeIsClean` are the helpers at the top of `references.spec.ts`; import them from `./helpers` and copy `aProjectWithHeroes` across, or export it from `seeders.ts` if it is wanted in two files.

- [ ] **Step 3: Run**

Run: `cd apps/dashboard && npm run e2e -- content-index`
Expected: PASS. If Step 1 found a collision, record the spec as **written but unrun** and say so in the commit body.

- [ ] **Step 4: Commit**

```bash
cd /Users/iegorkozakov/orca/workspaces/quillet-cms/shrimp
npx prettier --write apps/dashboard/e2e
git add apps/dashboard/e2e
git commit -m "test(dashboard): a browser flow for the content index"
```

---

## Final verification

- [ ] From the repository root: `npm test`, `npm run lint`, `npm run format:check`.
- [ ] `cd apps/dashboard && npx tsc -p tsconfig.json --noEmit && npx tsc -p tsconfig.e2e.json --noEmit`.
- [ ] `grep -rn "/p/\$project/docs\|/docs/" apps/dashboard/src --include='*.tsx' --include='*.ts' | grep -v routeTree.gen` returns nothing.
- [ ] Drive it once in a browser against a real API, on ports the main checkout does not hold, and report what you saw.
