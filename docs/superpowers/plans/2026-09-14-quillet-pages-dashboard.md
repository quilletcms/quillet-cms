# Quillet Pages — Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make a page a thing you can see, make and edit — a fourth content kind, an entry in New ▾, a seeded page component, SEO cards, and a preview pane beside the editor that redraws as you type.

**Architecture:** A page is a document bound to a component carrying `x-quillet.page: true`; nothing about a document changes. The renderer from the preview plan already draws it — a page is a component whose blocks are components, and the recursion is the whole of the difference. This plan is therefore surfaces, not machinery: one kind, one dialog branch, one seeded builder, two cards and one pane.

**Tech Stack:** React 19, TanStack Router + Query, TypeScript, Vitest + Testing Library, Playwright.

**Spec:** `docs/superpowers/specs/2026-09-14-quillet-pages-design.md` — read §3.4, §3.5, §6 and §7.2–§7.4 before starting.

**Depends on:**
- `docs/superpowers/plans/2026-09-14-quillet-pages-api.md` — **all four tasks.** Task 1 below reads `SchemaSummary.page`, which does not exist until the API plan's Task 4 has shipped and `schema.d.ts` has been regenerated.
- `docs/superpowers/plans/2026-09-14-quillet-pages-preview.md` — **all of it.** `RenderedPreview`, `PreviewFrame` and `placeholderBody` are what the pane in Task 6 draws with.

## Global Constraints

- **Node 26.** `nvm use` first.
- **Dashboard unit tests need no Docker**; the Playwright suite does, and from a worktree it wants its own ports and scratch databases — never the main checkout's 3000, 5173, 27017, 6381, 9002.
- **No new dependency.**
- **British spelling** in prose and comments.
- **URLs do not change.** A page lives at `/p/:project/content/<key>` like any other document. Nothing here adds a route for pages, and a task that finds itself creating `routes/_app/p.$project/pages.tsx` has misread §3.1.
- **The API is the authority on what a page component is.** Read `SchemaSummary.page`; never re-derive it by inspecting a schema body in the dashboard, and never guess from a key prefix.
- **Read before you write.** Several steps below say "follow the shape of X". That is not a shortcut — those files carry conventions (search-param contracts, shell slots, MSW fixtures) that a plausible-looking invention will not satisfy and the compiler will not catch.
- **`npm run format` before each commit.**

---

### Task 1: The fourth kind

**Files:**
- Modify: `apps/dashboard/src/lib/content-kind.ts`
- Modify: `apps/dashboard/src/components/content/content-rows.ts:39`
- Modify: `apps/dashboard/src/components/docs/tree.tsx:105`
- Test: `apps/dashboard/test/lib/content-kind.test.ts`

**Interfaces:**
- Consumes: `SchemaSummary.page` from the API plan.
- Produces:
  - `ContentKind` gains `'page'`; `KINDS` becomes `['page', 'document', 'instance', 'schema']`.
  - `kindOf(row: { key: string; effectiveSchema: string | null }, pages: ReadonlySet<string>): ContentKind`
  - `pageNamesOf(items: { name: string; page: boolean }[]): ReadonlySet<string>`

- [ ] **Step 1: Write the failing tests**

Add to `apps/dashboard/test/lib/content-kind.test.ts`:

```ts
import { kindOf, pageNamesOf, KINDS } from '@/lib/content-kind'

const PAGES = new Set(['landing-page'])

describe('kindOf, with pages', () => {
  it('calls an instance of a page component a page', () => {
    expect(kindOf({ key: 'pages/about', effectiveSchema: 'landing-page' }, PAGES)).toBe('page')
  })

  it('still calls an instance of any other component an instance', () => {
    expect(kindOf({ key: 'landing/hero', effectiveSchema: 'hero' }, PAGES)).toBe('instance')
  })

  it('calls a schema a schema even when its own name is a page component', () => {
    // The order is the rule: a key under `_schemas/` is a schema whatever else
    // is true of it.
    expect(kindOf({ key: '_schemas/landing-page', effectiveSchema: null }, PAGES)).toBe('schema')
  })

  it('is a document when nothing binds it', () => {
    expect(kindOf({ key: 'notes/plain', effectiveSchema: null }, PAGES)).toBe('document')
  })

  it('falls back to instance when the page set has not arrived', () => {
    // The listing is a separate query; until it answers, a page reads as the
    // instance it also is. Never as a document — that would move rows between
    // sidebar sections as a request settles.
    expect(kindOf({ key: 'pages/about', effectiveSchema: 'landing-page' }, new Set())).toBe(
      'instance',
    )
  })

  it('offers pages first', () => {
    expect(KINDS[0]).toBe('page')
  })
})

describe('pageNamesOf', () => {
  it('is the names the listing flagged, and no others', () => {
    expect(
      pageNamesOf([
        { name: 'landing-page', page: true },
        { name: 'hero', page: false },
      ]),
    ).toEqual(new Set(['landing-page']))
  })
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -w apps/dashboard -- content-kind`
Expected: FAIL — `kindOf` takes one argument and there is no `'page'`.

- [ ] **Step 3: Widen the kind**

In `apps/dashboard/src/lib/content-kind.ts`:

```ts
export type ContentKind = 'page' | 'document' | 'instance' | 'schema'

/** In the order a reader meets them, which is the order the filter offers. */
export const KINDS: readonly ContentKind[] = ['page', 'document', 'instance', 'schema']

export const KIND_LABEL: Record<ContentKind, string> = {
  page: 'Page',
  document: 'Document',
  instance: 'Component instance',
  schema: 'Schema',
}

/**
 * The components that describe pages, from the schema listing.
 *
 * A set rather than a repeated scan: `kindOf` is asked once per row of a
 * listing that can hold five hundred, and the answer is the same question every
 * time. Built from `SchemaSummary.page`, which the API derives — the dashboard
 * never reads a schema body to decide this.
 */
export function pageNamesOf(items: { name: string; page: boolean }[]): ReadonlySet<string> {
  return new Set(items.filter((item) => item.page).map((item) => item.name))
}

/**
 * What kind of thing a listing row is (design §3.5).
 *
 * The order is the rule, and it now has four steps rather than three. A key
 * under `_schemas/` is a schema whatever else is true of it. A page is a
 * component instance too — it is the *more specific* answer to "what is this
 * row", which is why it is asked first.
 *
 * `pages` empty is a real state, not an error: the schema listing is its own
 * query, and until it answers a page reads as the instance it also is. Never as
 * a document — that would move rows between sidebar sections as a request
 * settles, which looks like the page jumping under the cursor.
 */
export function kindOf(
  row: { key: string; effectiveSchema: string | null },
  pages: ReadonlySet<string>,
): ContentKind {
  if (isSchemaKey(row.key)) return 'schema'
  if (row.effectiveSchema === null) return 'document'
  return pages.has(row.effectiveSchema) ? 'page' : 'instance'
}
```

- [ ] **Step 4: Feed the two callers**

Both call sites already live inside a project and environment, so both can call `useSchemas(slug, env)` and pass `pageNamesOf(schemas.data?.items ?? [])`.

- `apps/dashboard/src/components/content/content-rows.ts:39` — this is a plain module, not a hook. Take `pages: ReadonlySet<string>` as a parameter of whichever function wraps line 39 and thread it from the component that calls it. **Do not** call a hook from this file.
- `apps/dashboard/src/components/docs/tree.tsx:105` — it is a component; call `useSchemas` there and memoise `pageNamesOf(...)` beside the existing `useMemo`.

Read both files before editing; each has a surrounding contract about what re-renders when.

- [ ] **Step 5: Run to verify they pass, then the surfaces**

Run: `npm test -w apps/dashboard -- content-kind`
Then: `npm test -w apps/dashboard -- content tree`
Expected: PASS. `ContentKind` gained a member, so any exhaustive `Record<ContentKind, …>` now fails to compile until it has a `page` entry — that is the union doing its job.

- [ ] **Step 6: Commit**

```bash
npm run format
git add apps/dashboard/src/lib/content-kind.ts apps/dashboard/src/components/content/content-rows.ts apps/dashboard/src/components/docs/tree.tsx apps/dashboard/test/lib/content-kind.test.ts
git commit -m "feat(dashboard): a page is a kind of its own"
```

---

### Task 2: Pages in the sidebar and the index

With Task 1 done this is mostly free — `content-sections.tsx` and `content/index.tsx` both map over `KINDS`.

**Files:**
- Modify: `apps/dashboard/src/components/docs/content-sections.tsx`
- Modify: `apps/dashboard/src/routes/_app/p.$project/content/index.tsx`
- Modify: `apps/dashboard/src/components/content/content-table.tsx` (nothing, if the badge is `KIND_LABEL[row.kind]` — verify)
- Test: `apps/dashboard/test/docs/content-sections.test.tsx`, `apps/dashboard/test/routes/content-index.test.tsx` (use whatever these are actually called — list `apps/dashboard/test/docs/` and `apps/dashboard/test/routes/` first)

- [ ] **Step 1: Write the failing tests**

```tsx
it('gives pages a section of their own, above the rest', async () => {
  await renderRoute(`/p/${fx.project.slug}/content`)
  const headings = await screen.findAllByRole('heading', { level: 2 })
  expect(headings.map((heading) => heading.textContent)).toEqual([
    'Pages',
    'Documents',
    'Component instances',
    'Schemas',
  ])
})

it('filters the index to pages', async () => {
  await renderRoute(`/p/${fx.project.slug}/content?type=page`)
  const rows = await screen.findAllByRole('row')
  // Header row plus the pages, and nothing bound to any other component.
  expect(rows.length).toBeGreaterThan(1)
  expect(screen.queryByText('landing/hero')).toBeNull()
})
```

The second test needs the MSW fixtures to contain a page component and an instance of it. **Add them to `apps/dashboard/test/msw/fixtures.ts`** — one schema named `landing-page` with `page: true` on its summary row and a `seo` group plus a `blocks` field in its body, and one document `pages/about` bound to it. Read the file first and follow exactly how the existing `hero` fixture is shaped; several suites read these, so a malformed addition breaks tests that have nothing to do with pages.

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -w apps/dashboard -- content-sections content-index`
Expected: FAIL — no Pages section, and `?type=page` is refused by the route's search schema.

- [ ] **Step 3: Widen the search parameter**

In `apps/dashboard/src/routes/_app/p.$project/content/index.tsx`, find the `type` search parameter's enum and add `'page'`. It is almost certainly `z.enum([...])` over the old three; if it is built from `KINDS`, this step is already done — check rather than assume.

- [ ] **Step 4: Let the sections render**

`content-sections.tsx:35` maps `KINDS`, so the section appears with no edit. Verify the heading reads **Pages** and not "Pages" pluralised twice — line 45 is `{KIND_LABEL[kind]}s`, which gives "Pages", "Documents", "Component instances", "Schemas". All four are correct English; no special case is needed.

- [ ] **Step 5: Run to verify they pass**

Run: `npm test -w apps/dashboard -- content`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
npm run format
git add apps/dashboard/src/routes/_app/p.\$project/content/index.tsx apps/dashboard/src/components/docs/content-sections.tsx apps/dashboard/test/
git commit -m "feat(dashboard): pages have a section and a filter"
```

---

### Task 3: New ▾ gains Page

**Files:**
- Modify: `apps/dashboard/src/components/docs/new-document-dialog.tsx`
- Test: `apps/dashboard/test/docs/new-document-dialog.test.tsx`

**Interfaces:**
- Consumes: `pageNamesOf` (Task 1).
- Produces: the dialog's kind union gains `'page'`.

Read `new-document-dialog.tsx` in full first. It is already kind-aware — the components-in-content design made it so — with a Document branch and a Component instance branch. **Page is a third branch that is the instance branch with its component list narrowed**, not a new dialog.

- [ ] **Step 1: Write the failing tests**

```tsx
it('offers Page in the New menu', async () => {
  await renderRoute(`/p/${fx.project.slug}/content`)
  await userEvent.click(await screen.findByRole('button', { name: /New/ }))
  expect(await screen.findByRole('menuitem', { name: 'Page' })).toBeInTheDocument()
})

it('offers only page components when the kind is Page', async () => {
  await renderRoute(`/p/${fx.project.slug}/content`)
  await userEvent.click(await screen.findByRole('button', { name: /New/ }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Page' }))
  await userEvent.click(await screen.findByRole('combobox', { name: 'Component' }))
  expect(await screen.findByRole('option', { name: /landing-page/ })).toBeInTheDocument()
  // `hero` is a component, not a page component.
  expect(screen.queryByRole('option', { name: /hero/ })).toBeNull()
})

it('seeds the body from the page component, as the instance branch does', async () => {
  // The binding rule is `bindingFor`, unchanged: this branch reuses it rather
  // than holding a second opinion about how a document is bound.
  await renderRoute(`/p/${fx.project.slug}/content`)
  // …fill Component, Folder and Key, submit, assert the POST body carries
  // `schema: 'landing-page'` and a body with `seo` and `blocks` seeded.
})
```

Fill the third test's body by copying the assertion style of the existing "the instance branch seeds the body and sends `schema`" test in the same file — do not invent a new way of asserting a request.

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -w apps/dashboard -- new-document-dialog`
Expected: FAIL — no Page entry.

- [ ] **Step 3: Add the branch**

Add `'page'` to the dialog's kind union and a `Page` entry to the New menu, placed **first** — it is the thing most people are coming to make. The branch renders exactly the Component instance branch's fields (Component, Folder, Key, Title), with the component list filtered to `pageNamesOf(schemas.data?.items ?? [])`.

Two rules it must reuse rather than restate:
- `bindingFor(name, folderDefault)` decides what `schema` is sent. Picking the component the folder already defaults to sends `null`, not the name.
- `seedFor(body, schemas)` seeds the body, so a page component with a `blocks` field starts with the field present.

If the environment has **no** page components, the Page entry stays in the menu and the branch says so, with a link to **New page component** (Task 4). A menu that hides the entry is a feature nobody can find their way into; §3.4 makes the same argument for the seeded flow.

- [ ] **Step 4: Run to verify they pass**

Run: `npm test -w apps/dashboard -- new-document-dialog`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
npm run format
git add apps/dashboard/src/components/docs/new-document-dialog.tsx apps/dashboard/test/docs/new-document-dialog.test.tsx
git commit -m "feat(dashboard): make a page from where content is made"
```

---

### Task 4: New page component, seeded

Without this the convention of §3.4 is discoverable only by reading the spec.

**Files:**
- Modify: `apps/dashboard/src/routes/_app/p.$project/components/new.tsx`
- Modify: `apps/dashboard/src/components/builder/component-builder.tsx` (accept a seed)
- Create: `apps/dashboard/src/components/builder/page-seed.ts`
- Modify: `apps/dashboard/src/components/components/components-table.tsx` (the badge)
- Test: `apps/dashboard/test/builder/page-seed.test.ts`, and a route test for `/components/new?kind=page`

**Interfaces:**
- Produces: `pageSeedSchema(): Record<string, unknown>` — the JSON Schema a new page component starts from.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest'
import { pageSeedSchema } from '@/components/builder/page-seed'
import { analyseSchema } from '@/lib/schema-form/simple-schema'

describe('pageSeedSchema', () => {
  it('marks the component as a page', () => {
    expect(pageSeedSchema()['x-quillet']).toMatchObject({ page: true })
  })

  it('seeds the five SEO fields in a group that says it is SEO', () => {
    const seo = (pageSeedSchema().properties as Record<string, any>).seo
    expect(seo['x-quillet'].role).toBe('seo')
    expect(Object.keys(seo.properties)).toEqual([
      'title',
      'description',
      'ogImage',
      'canonical',
      'noIndex',
    ])
  })

  it('seeds an empty block list', () => {
    const blocks = (pageSeedSchema().properties as Record<string, any>).blocks
    expect(blocks.type).toBe('array')
  })

  it('is a schema a form can be drawn from', () => {
    // The seed is what somebody opens the builder on; one the analysis refuses
    // would drop them straight into the JSON view on a component they did not
    // write.
    expect(analyseSchema(pageSeedSchema()).simple).toBe(true)
  })
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -w apps/dashboard -- page-seed`
Expected: FAIL — no module.

- [ ] **Step 3: Write the seed**

Create `apps/dashboard/src/components/builder/page-seed.ts`. The shape below is the spec's §3.4 table; keep the `order` complete, because the meta-validator requires every property to be listed exactly once.

```ts
/**
 * What a new page component starts from (design §3.4, §7.4).
 *
 * Not enforced anywhere: a page component may have no SEO and no blocks, and
 * the API refuses neither. This is what makes the *normal* way of making one
 * produce both — the mitigation §3.4 names for the cost §3.1 accepts.
 *
 * An empty block list rather than a seeded one: which components a page may
 * hold is the author's first real decision, and guessing it would be a
 * component shaped like whatever happened to exist on the day.
 */
export function pageSeedSchema(): Record<string, unknown> {
  return {
    type: 'object',
    title: 'Page',
    properties: {
      seo: {
        type: 'object',
        title: 'SEO',
        'x-quillet': {
          role: 'seo',
          order: ['title', 'description', 'ogImage', 'canonical', 'noIndex'],
        },
        properties: {
          title: { type: 'string', 'x-quillet': { label: 'Title' } },
          description: {
            type: 'string',
            'x-quillet': { label: 'Description', widget: 'textarea' },
          },
          ogImage: {
            type: 'object',
            'x-quillet': { label: 'Social image', widget: 'image' },
          },
          canonical: {
            type: 'string',
            format: 'uri',
            'x-quillet': { label: 'Canonical URL' },
          },
          noIndex: {
            type: 'boolean',
            'x-quillet': { label: 'Hide from search engines' },
          },
        },
        additionalProperties: false,
      },
      blocks: {
        type: 'array',
        title: 'Blocks',
        items: { oneOf: [] },
      },
    },
    additionalProperties: false,
    'x-quillet': { page: true, order: ['seo', 'blocks'] },
  }
}
```

- [ ] **Step 4: Check the empty block list is legal**

`simple-schema.ts:367` throws `NotSimple(REASONS.blockListItems)` for `items.oneOf.length === 0`. So the seed above **fails** the fourth test as written.

Decide, and write the decision into the seed's comment:
- **Preferred:** seed `blocks` as a plain array of nothing — omit it entirely, and have the builder add the block list when the author adds their first block. The seed then has `order: ['seo']` and one property.
- **Alternative:** seed it with the environment's first component, which is a guess this plan has already argued against.

Take the preferred one: drop `blocks` from `properties` and from `order`, and change the third test to assert the seed has **no** `blocks` property and that the builder offers **Add a block list** — assert against what the builder actually calls that control; read `field-editor.tsx:54` (`ITEM_KINDS`) and `schema-builder.ts:47` (`BUILDER_TYPES`) for the real label.

- [ ] **Step 5: Open the builder on it**

In `components/new.tsx`, add a `kind` search parameter (`z.enum(['page']).optional()`), and pass the seed to `ComponentBuilder` when it is `page`. Follow how `$name.tsx` declares `validateSearch` — the route conventions live there.

`ComponentBuilder` currently takes `name={null} doc={null}` for a new component; give it an optional `seed?: Record<string, unknown>` that `use-builder-draft` starts from instead of an empty component. Read `use-builder-draft.ts:154-200` — the `initial` / `opening` logic is where a seed belongs, and it must not break the "unbuildable body opens in JSON" rule.

- [ ] **Step 6: Offer it, and badge it**

- Components → **New** becomes a menu: **Component** and **Page**, the second linking to `/p/$project/components/new?kind=page`.
- `components-table.tsx` badges a row whose `page` is true, beside however it already marks a singleton. Read the file and match that badge's markup exactly.

- [ ] **Step 7: The builder says when a page component is not yet one**

The other half of §3.4's mitigation, and the half that covers a page component
somebody wrote *before* the seeded flow existed — or edited down afterwards.

On the Builder tab, for a component whose root carries `page: true` only, show a
notice naming what is missing:

- no field with `role: "seo"` → **"This page has no SEO fields. Add a group and
  set its role to SEO, or make a new page component to start from the usual
  five."**
- no block list → **"This page has no blocks. Add a block list to choose which
  components it can hold."**
- neither → both sentences, in that order.

**A notice, never a blocked save.** A page of pure SEO with no blocks is
legitimate, and so is a page whose SEO a framework supplies elsewhere (§3.4).
Use the dashboard's existing inline-notice treatment — grep the builder for how
it already tells an author something about their draft rather than inventing a
banner.

Tests:

```tsx
it('says a page component has no SEO fields yet', async () => {
  await renderRoute(`/p/${fx.project.slug}/components/bare-page`)
  expect(await screen.findByText(/no SEO fields/)).toBeInTheDocument()
})

it('says nothing of the sort about an ordinary component', async () => {
  await renderRoute(`/p/${fx.project.slug}/components/hero`)
  expect(screen.queryByText(/no SEO fields/)).toBeNull()
})

it('does not stop the component being saved', async () => {
  await renderRoute(`/p/${fx.project.slug}/components/bare-page`)
  expect(await screen.findByRole('button', { name: 'Save' })).toBeEnabled()
})
```

Add a `bare-page` fixture — `page: true`, one string field, no `seo`, no block
list — beside the `landing-page` one from Task 2.

- [ ] **Step 8: Run the tests**

Run: `npm test -w apps/dashboard -- page-seed builder components-table`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
npm run format
git add apps/dashboard/src/components/builder/ apps/dashboard/src/components/components/components-table.tsx apps/dashboard/src/routes/_app/p.\$project/components/ apps/dashboard/test/
git commit -m "feat(dashboard): a page component you can make in one step"
```

---

### Task 5: The SEO cards

**Files:**
- Create: `apps/dashboard/src/lib/preview/seo.ts` (the reading and the counters)
- Create: `apps/dashboard/src/components/preview/seo-cards.tsx`
- Test: `apps/dashboard/test/lib/preview/seo.test.ts`, `apps/dashboard/test/preview/seo-cards.test.tsx`

**Interfaces:**
- Produces:
  - `SEO_TITLE_LIMIT = 60`, `SEO_DESCRIPTION_LIMIT = 155`
  - `type Seo = { title: string | null; description: string | null; ogImage: string | null; canonical: string | null; noIndex: boolean }`
  - `readSeo(fields: FieldSpec[], body: Record<string, unknown>): Seo | null`
  - `SeoCards({ seo, documentKey, slug }): ReactNode`

- [ ] **Step 1: Write the failing tests for the reading**

```ts
import { describe, expect, it } from 'vitest'
import { readSeo, SEO_TITLE_LIMIT, SEO_DESCRIPTION_LIMIT } from '@/lib/preview/seo'

describe('readSeo', () => {
  it('is null for a component with no seo group', () => {
    expect(readSeo([], {})).toBeNull()
  })

  it('reads the group the schema marked, whatever it is called', () => {
    // The role is the marker, not the property name: a project that calls it
    // `meta` gets the cards too.
    const fields = [
      {
        kind: 'group',
        name: 'meta',
        label: 'Meta',
        required: false,
        translatable: true,
        role: 'seo',
        fields: [
          { kind: 'string', name: 'title', label: 'Title', required: false, translatable: true },
        ],
      },
    ] as never
    expect(readSeo(fields, { meta: { title: 'About us' } })?.title).toBe('About us')
  })

  it('is null where a conventional field is absent', () => {
    const fields = [
      { kind: 'group', name: 'seo', label: 'SEO', required: false, translatable: true, role: 'seo', fields: [] },
    ] as never
    expect(readSeo(fields, { seo: {} })).toEqual({
      title: null,
      description: null,
      ogImage: null,
      canonical: null,
      noIndex: false,
    })
  })

  it('states the two limits', () => {
    expect(SEO_TITLE_LIMIT).toBe(60)
    expect(SEO_DESCRIPTION_LIMIT).toBe(155)
  })
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -w apps/dashboard -- preview/seo`

- [ ] **Step 3: Write `seo.ts`**

```ts
import { isObject } from '../json-schema-problems'
import type { FieldSpec } from '../schema-form/field-spec'
import { rolesIn } from './roles'

/**
 * Where a search result stops showing a title, and a description.
 *
 * Google's current behaviour rather than a fact about the content, which is why
 * these warn and never refuse (design §6). The schema's own `maxLength` is the
 * only hard limit there is; a counter that blocked a save would be this product
 * asserting something it does not know.
 */
export const SEO_TITLE_LIMIT = 60
export const SEO_DESCRIPTION_LIMIT = 155

/** The five conventional fields, as the cards read them. */
export type Seo = {
  title: string | null
  description: string | null
  /** An asset id, or `null`. */
  ogImage: string | null
  canonical: string | null
  noIndex: boolean
}

/** A string at `name`, or `null` for absent, empty or the wrong type. */
function text(body: Record<string, unknown>, name: string): string | null {
  const value = body[name]
  return typeof value === 'string' && value !== '' ? value : null
}

/**
 * The SEO group's contents, or `null` for a component that declares none.
 *
 * Found by the role rather than by the property name, so a project that calls
 * its group `meta` gets the cards too — the role is what the schema says it
 * means, and the name is what somebody happened to type.
 *
 * Every field is optional. §3.4 makes SEO schema rather than columns, so the
 * cards have to draw with any subset of the five present and say nothing about
 * the rest.
 */
export function readSeo(fields: FieldSpec[], body: Record<string, unknown>): Seo | null {
  const group = rolesIn(fields).find(({ role }) => role === 'seo')
  if (group === undefined) return null
  const inner = body[group.field.name]
  const held = isObject(inner) ? inner : {}
  const image = held.ogImage
  return {
    title: text(held, 'title'),
    description: text(held, 'description'),
    ogImage: isObject(image) && typeof image.$asset === 'string' ? image.$asset : null,
    canonical: text(held, 'canonical'),
    noIndex: held.noIndex === true,
  }
}
```

- [ ] **Step 4: Write the cards**

Create `apps/dashboard/src/components/preview/seo-cards.tsx`. Requirements, each of which is a test:

- A **Google result** card: the URL line, the title in Google's blue, the description. The URL is `canonical` where it is filled, else `example.com/<documentKey>` (§6 — there is no project site-URL setting and this task does not add one).
- An **Open Graph** card: the image (via the same `useAsset` the renderer uses), the domain, the title, the description.
- A counter under each of title and description: `48 / 60`. Past the limit it gains a warning — use the dashboard's existing warning treatment; grep for an existing character counter before inventing one.
- `noIndex: true` greys the Google card and adds the sentence **"Excluded from search results."**
- An absent title shows the document key in the card's title slot, muted, so an empty SEO group looks empty rather than looking finished.

- [ ] **Step 5: Write and run the card tests**

```tsx
it('warns past the title limit but does not refuse', async () => {
  render(<SeoCards seo={{ ...EMPTY, title: 'x'.repeat(64) }} documentKey="pages/about" slug={fx.project.slug} />)
  expect(screen.getByText('64 / 60')).toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent(/cut/i)
})

it('says a noIndex page is excluded', () => {
  render(<SeoCards seo={{ ...EMPTY, noIndex: true }} documentKey="pages/about" slug={fx.project.slug} />)
  expect(screen.getByText('Excluded from search results.')).toBeInTheDocument()
})

it('shows the canonical URL where there is one', () => {
  render(<SeoCards seo={{ ...EMPTY, canonical: 'https://acme.com/about' }} documentKey="pages/about" slug={fx.project.slug} />)
  expect(screen.getByText(/acme\.com/)).toBeInTheDocument()
})
```

Run: `npm test -w apps/dashboard -- seo`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
npm run format
git add apps/dashboard/src/lib/preview/seo.ts apps/dashboard/src/components/preview/seo-cards.tsx apps/dashboard/test/
git commit -m "feat(dashboard): a page says how it will look in a search result"
```

---

### Task 6: The live pane

**Files:**
- Modify: `apps/dashboard/src/components/editor/document-editor.tsx:408` (the grid)
- Modify: `apps/dashboard/src/components/editor/editor-toolbar.tsx` (the toggle)
- Create: `apps/dashboard/src/components/editor/preview-pane.tsx`
- Create: `apps/dashboard/src/components/editor/use-preview-choice.ts`
- Test: `apps/dashboard/test/editor/preview-pane.test.tsx`

**Interfaces:**
- Consumes: `RenderedPreview`, `PreviewFrame` (preview plan); `readSeo`, `SeoCards` (Task 5).
- Produces: `usePreviewChoice(slug, env, key, defaultOpen)` — the same remembered-choice shape as `use-view-choice.ts`.

- [ ] **Step 1: Read the two precedents**

Before writing anything, read:
- `apps/dashboard/src/components/editor/use-view-choice.ts` in full. `usePreviewChoice` is the same module with a different key and a boolean instead of a union, **including the guarded `localStorage` reads** — a remembered preference must never be why an editor fails to open.
- `apps/dashboard/src/components/editor/markdown-editor.tsx:100-135`. That is the split-pane-above / tabs-below pattern this pane reuses rather than re-invents.

- [ ] **Step 2: Write the failing tests**

```tsx
it('opens for a page and not for an ordinary instance', async () => {
  await renderRoute(`/p/${fx.project.slug}/content/pages/about`)
  expect(await screen.findByTitle('Preview')).toBeInTheDocument()

  await renderRoute(`/p/${fx.project.slug}/content/landing/hero`)
  expect(screen.queryByTitle('Preview')).toBeNull()
})

it('is offered for any document with a component', async () => {
  await renderRoute(`/p/${fx.project.slug}/content/landing/hero`)
  // Offered, closed: the renderer does not care, so withholding it would be a
  // line drawn for no reason (design §7.2).
  expect(await screen.findByRole('button', { name: 'Preview' })).toBeInTheDocument()
})

it('redraws as the form is typed in', async () => {
  await renderRoute(`/p/${fx.project.slug}/content/pages/about`)
  const frame = (await screen.findByTitle('Preview')) as HTMLIFrameElement
  const field = await screen.findByLabelText('Headline')
  await userEvent.clear(field)
  await userEvent.type(field, 'Brand new')
  await waitFor(() => {
    expect(frame.contentDocument?.body.textContent).toContain('Brand new')
  })
})

it('draws the SEO cards above the page', async () => {
  await renderRoute(`/p/${fx.project.slug}/content/pages/about`)
  const frame = (await screen.findByTitle('Preview')) as HTMLIFrameElement
  await waitFor(() => {
    expect(frame.contentDocument?.body.textContent).toContain('example.com/pages/about')
  })
})
```

- [ ] **Step 3: Write `use-preview-choice.ts`**

A copy of `use-view-choice.ts`'s shape: `previewStorageKey(slug, env, key)`, guarded `readChoice`/`writeChoice`, and a hook returning `{ open, toggle }` whose default is the `defaultOpen` argument when nothing is remembered. The caller passes `defaultOpen = kind === 'page'`.

- [ ] **Step 4: Write `preview-pane.tsx`**

It takes the document's `FieldSpec[]`, the **draft** body, the slug and the document key. It:
- debounces the body at **150ms** before rendering, so typing stays smooth;
- draws `SeoCards` above `RenderedPreview` when `readSeo` returns non-null;
- renders both inside one `PreviewFrame` with the width toggle;
- memoises each block's subtree on the block's identity, so a twenty-block page does not redraw whole on every keystroke.

- [ ] **Step 5: Split the main column**

At `document-editor.tsx:408` the grid is `lg:grid-cols-[minmax(0,1fr)_320px]`. The pane splits the **first** column and leaves the 320px aside alone. Below `lg`, Form and Preview become tabs — copy `markdown-editor.tsx`'s approach exactly.

- [ ] **Step 6: Run the tests**

Run: `npm test -w apps/dashboard -- preview-pane editor`
Expected: PASS. The whole editor suite runs because the grid changed, and a layout regression there is worse than a missing preview.

- [ ] **Step 7: Commit**

```bash
npm run format
git add apps/dashboard/src/components/editor/ apps/dashboard/test/editor/
git commit -m "feat(dashboard): see the page while you write it"
```

---

### Task 7: Click-through — **cuttable**

§8 of the spec names this as the first thing to cut if the work runs long. It is additive and changes no stored shape, so cutting it costs nothing later. **If Tasks 1–6 have taken longer than expected, skip this and say so** rather than half-doing it.

- [ ] **Step 1:** Clicking a `.qp-block` in the preview scrolls the form to that block and highlights it. The renderer already writes `data-block={index}` on each block section (preview plan, Task 6) — that index is the handle.
- [ ] **Step 2:** Hovering a block in the form outlines it in the preview.
- [ ] **Step 3:** A test for each direction.
- [ ] **Step 4:** Commit as `feat(dashboard): the preview and the form point at each other`.

---

### Task 8: Browser flows

**Files:**
- Create: `apps/dashboard/e2e/pages.spec.ts`

- [ ] **Step 1: Write the flows**

Follow `apps/dashboard/e2e/references.spec.ts` for helpers. Three flows:
1. **New page component** from Components → New → Page: the builder opens seeded, with an SEO group; save it.
2. **New page** from Content → New ▾ → Page: the component list offers only page components; create `pages/about`; the editor opens with the preview pane **open**, and typing a headline redraws the frame.
3. **The SEO card** warns past 60 characters and says a `noIndex` page is excluded.

Every new screen: `axeIsClean` and `expectToFit` at 1024.

- [ ] **Step 2: Run**

Run: `npm run e2e -w apps/dashboard -- pages`

From a worktree, with your own ports and scratch databases.

- [ ] **Step 3: If you cannot run it, report it as unrun.** Do not delete the spec to make a run green.

- [ ] **Step 4: Commit**

```bash
npm run format
git add apps/dashboard/e2e/pages.spec.ts
git commit -m "test(dashboard): browser flows for pages"
```

---

## Done when

- [ ] `npm test -w apps/dashboard` passes; `npm run lint` passes; `npm run build` passes.
- [ ] Playwright passes, **or** is reported as unrun with the reason.
- [ ] A page component can be made in one step and a page made from it in one more.
- [ ] The sidebar shows Pages, Documents, Component instances and Schemas, in that order.
- [ ] A page's editor opens with the preview pane; an ordinary component instance's does not, but offers it.
- [ ] The SEO cards warn past 60 and 155 characters and **refuse nothing**.
- [ ] A page component with no SEO group says so on the Builder tab, and still saves.
- [ ] No dependency was added.

## Two things to watch

**`ContentKind` gaining a member is a compile-time fan-out.** Every `Record<ContentKind, …>` and every exhaustive switch now needs a `page` arm. That is the union doing its job — work through them rather than widening a type to silence it.

**The page set is a second query.** `kindOf` is called with whatever `useSchemas` has answered so far, and its documented fallback is `instance`. If a row ever flickers between sections as a listing settles, that is the bug — not a reason to change the fallback to `document`.
