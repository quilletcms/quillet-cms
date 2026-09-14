# Components in Content Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make a component usable from the content that holds it — insertable into a page with nothing set up, with its instances findable and creatable from where content is made.

**Architecture:** Five dashboard slices, no API change. The JSON view's insert dialog grows a second mode that writes a component **inline** (`_component` plus seeded fields) beside the **reference** mode it already has. The component page grows a linkable Instances tab replacing a sheet. "Documents" becomes "Content" with a New ▾ menu offering a document or a component instance. The tree drops the two reserved folders and names each row's component.

**Tech Stack:** React 19, TanStack Router (file-based routes, `routeTree.gen.ts` is generated — never hand-edit), TanStack Query, Vitest + Testing Library + `msw`, Playwright for the browser suite, Tailwind v4, shadcn primitives under `src/components/ui/` (prettier-ignored; do not reformat).

**Spec:** `docs/superpowers/specs/2026-09-14-quillet-components-in-content-design.md`

## Global Constraints

- **Working directory is `apps/dashboard`** for every test and lint command unless stated otherwise. Repo-wide checks (`npm test`, `npm run lint`, `npm run format:check`) run from the repository root.
- **A component *is* a schema**, stored as the document `_schemas/<name>`. There is no separate record.
- **Block vs reference:** a *block* is `{ "_component": "<name>", …fields }` inline in a body. A *reference* is `{ "$ref": "<key>" }` and nothing else — an object with a `$ref` plus any sibling is not a reference.
- **`COMPONENT_KEY`** is `'_component'`, exported from `@/lib/schema-form/field-spec`. Import it; never write the literal.
- **Component label rule:** `componentLabel(item)` from `@/lib/components` — title where there is one, else name. **Instance label rule:** `instanceLabel(row)` — `preview ?? title ?? key`.
- **Binding rule:** `bindingFor(component, folderDefault)` from `@/lib/components` — returns `null` when the folder already defaults to that component, so the document keeps inheriting.
- **URLs do not change.** `/p/:project/docs/…` stays. Only labels become "Content".
- **Ordering constraint:** Task 5 (Instances tab reachable) must be complete before Task 9 (tree drops `_singletons/`), or a singleton's instance has no route at all.
- **Tests are written first and watched to fail.** Every task follows red → green → commit.
- **Do not claim a suite passed without running it.** The Playwright suite needs ports 3000 and 5173; if they are held, say the suite is unrun rather than implying a pass.
- **Prettier:** run `npx prettier --write <files>` on touched files before committing; `src/components/ui/` and `routeTree.gen.ts` are ignored by config.

---

### Task 1: The inline-block text builder

A pure module so the dialog stays a dialog. Building the block object and rendering it indented at a cursor column are the two things this owns.

**Files:**
- Create: `apps/dashboard/src/lib/insert-block.ts`
- Test: `apps/dashboard/test/lib/insert-block.test.ts`

**Interfaces:**
- Consumes: `seedFor(schema: unknown, refs?: Record<string, unknown>): object` from `@/lib/schema-seed`; `COMPONENT_KEY` from `@/lib/schema-form/field-spec`.
- Produces:
  - `blockFor(name: string, body: unknown, schemas: Record<string, unknown>): Record<string, unknown>`
  - `blockText(name: string, body: unknown, schemas: Record<string, unknown>, column: number): string`

- [ ] **Step 1: Write the failing test**

Create `apps/dashboard/test/lib/insert-block.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { blockFor, blockText } from '@/lib/insert-block'

const BUTTON = {
  type: 'object',
  properties: { label: { type: 'string' }, href: { type: 'string' } },
  required: ['label'],
  additionalProperties: false,
}

const CARD = {
  type: 'object',
  properties: { heading: { type: 'string' }, cta: { $ref: 'button' } },
  required: ['heading', 'cta'],
}

describe('blockFor', () => {
  it('says which component it is, before the fields', () => {
    const block = blockFor('button', BUTTON, { button: BUTTON })
    // First, so a reader meets the name before the body it belongs to.
    expect(Object.keys(block)[0]).toBe('_component')
    expect(block).toEqual({ _component: 'button', label: '', href: '' })
  })

  it('seeds a component that embeds another, both levels', () => {
    const block = blockFor('card', CARD, { card: CARD, button: BUTTON })
    expect(block).toEqual({ _component: 'card', heading: '', cta: { label: '', href: '' } })
  })

  it('is the marker alone for a component whose body has not arrived', () => {
    expect(blockFor('button', undefined, {})).toEqual({ _component: 'button' })
  })
})

describe('blockText', () => {
  it('indents every line after the first to the cursor column', () => {
    const text = blockText('button', BUTTON, { button: BUTTON }, 4)
    expect(text).toBe(
      '{\n      "_component": "button",\n      "label": "",\n      "href": ""\n    }',
    )
  })

  it('writes flat JSON at column zero', () => {
    const text = blockText('button', BUTTON, { button: BUTTON }, 0)
    expect(text).toBe('{\n  "_component": "button",\n  "label": "",\n  "href": ""\n}')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/dashboard && npx vitest run test/lib/insert-block.test.ts`
Expected: FAIL — `Failed to resolve import "@/lib/insert-block"`.

- [ ] **Step 3: Write minimal implementation**

Create `apps/dashboard/src/lib/insert-block.ts`:

```ts
import { COMPONENT_KEY } from './schema-form/field-spec'
import { seedFor } from './schema-seed'

/**
 * A component, inline in a body (spec §2.2).
 *
 * The marker first, so a reader meets the name before the fields it belongs
 * to — and written on every block rather than only where a multi-component
 * block list requires it, which is what the form view's "Add block" does. A
 * block that says what it is can be moved into a slot later without an edit.
 *
 * A body that has not arrived yields the marker alone rather than nothing:
 * the component is what the person chose, and the fields are what the seed
 * would have added.
 */
export function blockFor(
  name: string,
  body: unknown,
  schemas: Record<string, unknown>,
): Record<string, unknown> {
  return { [COMPONENT_KEY]: name, ...(body === undefined ? {} : seedFor(body, schemas)) }
}

/**
 * The same block as text, indented to sit where the cursor is.
 *
 * A reference is one line and can ignore the column it lands in. A block
 * cannot: pretty-printed and inserted verbatim it lands ragged against the
 * JSON around it. Every line after the first is pushed out by the cursor's
 * column; the first is not, because the editor is already there.
 */
export function blockText(
  name: string,
  body: unknown,
  schemas: Record<string, unknown>,
  column: number,
): string {
  const json = JSON.stringify(blockFor(name, body, schemas), null, 2)
  if (column === 0) return json
  const pad = ' '.repeat(column)
  return json.split('\n').join(`\n${pad}`)
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/dashboard && npx vitest run test/lib/insert-block.test.ts`
Expected: PASS, 5 tests.

If `blockFor('card', …)` does not seed `cta`, read `src/lib/schema-seed.ts`: `seedFor` skips a property carrying `x-quillet.ref` (a *reference* field), but follows a bare `$ref` (an *embedded* component). `CARD.cta` is a bare `$ref`, so it must be seeded.

- [ ] **Step 5: Commit**

```bash
cd /Users/iegorkozakov/projects/Quillet/quillet-cms
npx prettier --write apps/dashboard/src/lib/insert-block.ts apps/dashboard/test/lib/insert-block.test.ts
git add apps/dashboard/src/lib/insert-block.ts apps/dashboard/test/lib/insert-block.test.ts
git commit -m "feat(dashboard): build a component block for insertion at a cursor"
```

---

### Task 2: The insert dialog's two modes

**Files:**
- Modify: `apps/dashboard/src/components/editor/insert-component-button.tsx`
- Modify: `apps/dashboard/src/components/editor/json-editor.tsx` (the API gains the cursor column)
- Test: `apps/dashboard/test/routes/document-json-insert.test.tsx`

**Interfaces:**
- Consumes: `blockText` from Task 1; `useSchemas(slug, env)` from `@/api/hooks/schemas` (returns a `useQuery` whose `data` is `{ items: SchemaSummary[] }`); `useDocumentSchema({ slug, env, locale, name, enabled })` from `@/components/editor/use-document-schema` (returns `{ schemas: Record<string, unknown>, … }`); `componentLabel` from `@/lib/components`.
- Produces: `JsonEditorApi` gains `columnAtCursor: () => number`. `InsertComponentButtonProps` gains `onInsertBlock: (name: string, schemas: Record<string, unknown>) => void` alongside the existing `onInsert: (key: string) => void`.

- [ ] **Step 1: Write the failing test**

Append to `apps/dashboard/test/routes/document-json-insert.test.tsx`:

```ts
describe('inserting a component as a block', () => {
  it('offers every component and writes its seeded shape at the cursor', async () => {
    preferJsonView('landing/hero')
    await renderRoute('/p/acme/docs/landing/hero')
    const editor = await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(editor)
    await userEvent.keyboard('{Control>}{End}{/Control}')

    await userEvent.click(screen.getByRole('button', { name: 'Insert component…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose a document' })
    // New block is the mode that opens: it is the one that works with nothing
    // set up, which is the state a project with no instances is in.
    const blocks = within(dialog).getByRole('listbox', { name: 'Components' })
    await userEvent.click(await within(blocks).findByRole('option', { name: /hero/ }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(editor).toHaveTextContent('"_component": "hero"'))
    await waitFor(() => expect(editor).toHaveFocus())
  })

  it('switches to the reference mode and back, each keeping its own list', async () => {
    preferJsonView('landing/hero')
    await renderRoute('/p/acme/docs/landing/hero')
    await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(screen.getByRole('button', { name: 'Insert component…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose a document' })
    expect(within(dialog).getByRole('listbox', { name: 'Components' })).toBeInTheDocument()

    await userEvent.click(within(dialog).getByRole('tab', { name: 'Reference' }))
    const documents = await within(dialog).findByRole('listbox', { name: 'Documents' })
    expect(within(documents).getAllByRole('option').length).toBeGreaterThan(0)

    await userEvent.click(within(dialog).getByRole('tab', { name: 'New block' }))
    expect(within(dialog).getByRole('listbox', { name: 'Components' })).toBeInTheDocument()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/dashboard && npx vitest run test/routes/document-json-insert.test.tsx`
Expected: FAIL — `Unable to find an accessible element with the role "listbox" and name "Components"`.

- [ ] **Step 3: Write minimal implementation**

Three edits.

**(a)** In `json-editor.tsx`, add to the `JsonEditorApi` interface and its `useCallback` set:

```ts
  /** The column the cursor sits at, so an inserted block can be indented to it. */
  columnAtCursor: () => number
```

```ts
  const columnAtCursor = useCallback(() => {
    const view = viewRef.current
    if (!view) return 0
    const head = view.state.selection.main.head
    return head - view.state.doc.lineAt(head).from
  }, [])
```

Add `columnAtCursor` to the `api` memo and its dependency array.

**(b)** In `insert-component-button.tsx`, add the mode switch. `PickerBody` becomes a `role="tablist"` of two tabs — `New block` and `Reference` — over two panels. The Reference panel is the existing body, unchanged. The new panel:

```tsx
function BlockList({ slug, env, defaultLocale, onInsert }: BlockListProps) {
  const library = useSchemas(slug, env)
  const items = library.data?.items ?? []
  const [chosen, setChosen] = useState<string | null>(null)
  // The closure, not one body: a component that embeds another has to seed
  // both levels, and the hook is what walks the `$ref` chain across renders.
  const { schemas } = useDocumentSchema({
    slug,
    env,
    locale: defaultLocale,
    name: chosen,
    enabled: chosen !== null,
  })

  // Chosen, and the closure has landed: the insert is the caller's, because
  // the text is theirs.
  useEffect(() => {
    if (chosen === null) return
    if (schemas[chosen] === undefined) return
    onInsert(chosen, schemas)
  }, [chosen, schemas, onInsert])

  const [at, setAt] = useState<number | null>(null)
  const active = at === null ? null : Math.min(at, items.length - 1)
  const optionId = (index: number) => `${listId}-${index}`

  function onKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (items.length === 0) return
      const step = event.key === 'ArrowDown' ? 1 : -1
      if (active === null) setAt(step > 0 ? 0 : items.length - 1)
      else setAt(Math.max(0, Math.min(items.length - 1, active + step)))
      return
    }
    if (event.key === 'Enter' && active !== null) {
      event.preventDefault()
      const item = items[active]
      if (item) setChosen(item.name)
    }
  }

  return (
    <ul
      id={listId}
      role="listbox"
      aria-label="Components"
      // The same shape the documents list has: one tab stop, arrows to move,
      // Enter to take, and nothing armed until somebody moves.
      tabIndex={0}
      aria-activedescendant={active === null ? undefined : optionId(active)}
      onKeyDown={onKeyDown}
      className="min-h-0 flex-1 overflow-y-auto rounded-md border p-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      {items.map((item, index) => (
        <li
          key={item.name}
          id={optionId(index)}
          role="option"
          aria-selected={index === active}
          className={cn(
            'flex cursor-default items-baseline gap-2 rounded-sm px-2 py-1.5',
            index === active && 'bg-muted',
          )}
          onMouseMove={() => setAt(index)}
          onClick={() => setChosen(item.name)}
        >
          <span className="min-w-0 flex-1 truncate text-sm">{componentLabel(item)}</span>
          <span className="shrink-0 font-mono text-xs text-muted-foreground">{item.name}</span>
        </li>
      ))}
    </ul>
  )
}
```

**(c)** In `document-editor.tsx`, pass the block insert alongside the reference one:

```tsx
<InsertComponentButton
  slug={slug}
  env={env}
  defaultLocale={defaultLocale}
  documentKey={doc.key}
  onInsert={(key) => editor.current?.insertText(`{ "$ref": "${key}" }`)}
  onInsertBlock={(name, schemas) =>
    editor.current?.insertText(
      blockText(name, schemas[name], schemas, editor.current.columnAtCursor()),
    )
  }
/>
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/dashboard && npx vitest run test/routes/document-json-insert.test.tsx`
Expected: PASS — the four existing reference tests plus the two new ones.

Then the whole file's neighbours: `npx vitest run test/editor test/routes`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
cd /Users/iegorkozakov/projects/Quillet/quillet-cms
npx prettier --write apps/dashboard/src/components/editor/ apps/dashboard/test/routes/document-json-insert.test.tsx
git add apps/dashboard/src/components/editor apps/dashboard/test/routes/document-json-insert.test.tsx
git commit -m "feat(dashboard): insert a component as a block, beside as a reference"
```

---

### Task 3: Extract the instances list from its sheet

A refactor with no behaviour change, so the existing sheet tests are the proof.

**Files:**
- Create: `apps/dashboard/src/components/components/instances-list.tsx`
- Modify: `apps/dashboard/src/components/components/instances-sheet.tsx`
- Test: `apps/dashboard/test/components/instances-sheet.test.tsx` (unchanged — it must stay green)

**Interfaces:**
- Produces: `InstancesList` taking `{ slug: string; env: string; urlEnv: string | undefined; name: string; label: string }` and rendering the rows, the Draft/Published toggle, the cap notice and the four states. `InstancesSheet` keeps its current props and renders `InstancesList` inside its `SheetContent`.

- [ ] **Step 1: Run the existing tests to establish green**

Run: `cd apps/dashboard && npx vitest run test/components/instances-sheet.test.tsx`
Expected: PASS. Record the number of tests; it must not change.

- [ ] **Step 2: Move the body**

Cut everything inside `<SheetContent>` below the `SheetHeader` into `instances-list.tsx` as `InstancesList`, together with the `useValidateSchema` call, the mode state and the helpers it uses. `instances-sheet.tsx` keeps the `Sheet`, `SheetHeader`, `SheetTitle`, `SheetDescription`, and renders `<InstancesList …/>` under them. Export both.

- [ ] **Step 3: Run the tests to verify nothing moved**

Run: `cd apps/dashboard && npx vitest run test/components/instances-sheet.test.tsx`
Expected: PASS, same count as Step 1. A failure here is a real regression, not a test to adjust.

- [ ] **Step 4: Commit**

```bash
cd /Users/iegorkozakov/projects/Quillet/quillet-cms
npx prettier --write apps/dashboard/src/components/components/
git add apps/dashboard/src/components/components
git commit -m "refactor(dashboard): the instances list is a list, not a sheet"
```

---

### Task 4: An Instances tab on the component page

**Files:**
- Modify: `apps/dashboard/src/components/builder/use-builder-draft.ts`
- Modify: `apps/dashboard/src/components/builder/component-builder.tsx`
- Modify: `apps/dashboard/src/routes/_app/p.$project/components/$name.tsx`
- Test: `apps/dashboard/test/builder/tabs.test.tsx`

**Interfaces:**
- Consumes: `InstancesList` from Task 3.
- Produces: `BuilderTab` becomes `'builder' | 'json' | 'instances'`; `BUILDER_TABS` gains `{ value: 'instances', label: 'Instances' }`; `BUILDER_PANELS` gains an `instances` id. The route gains a `tab` search parameter validated to those three values, optional.

- [ ] **Step 1: Write the failing test**

Append to `apps/dashboard/test/builder/tabs.test.tsx`:

```tsx
describe('the Instances tab', () => {
  it('lists the component’s instances beside its fields', async () => {
    await renderRoute(`/p/${fx.project.slug}/components/hero`)
    await userEvent.click(screen.getByRole('tab', { name: /Instances/ }))
    const panel = await screen.findByRole('tabpanel', { name: /Instances/ })
    expect(await within(panel).findByText('landing/spring')).toBeInTheDocument()
  })

  it('is landed on directly from the URL', async () => {
    await renderRoute(`/p/${fx.project.slug}/components/hero?tab=instances`)
    const tab = await screen.findByRole('tab', { name: /Instances/ })
    expect(tab).toHaveAttribute('aria-selected', 'true')
  })

  it('stays reachable while the draft will not parse', async () => {
    await renderRoute(`/p/${fx.project.slug}/components/hero`)
    await userEvent.click(screen.getByRole('tab', { name: 'JSON' }))
    const json = await screen.findByRole('textbox', { name: 'Component' })
    await userEvent.click(json)
    await userEvent.keyboard('{Control>}a{/Control}not json')

    // Builder is forced shut by an unparseable draft; Instances is not a view
    // of the draft and must not be.
    expect(screen.getByRole('tab', { name: 'Builder' })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(screen.getByRole('tab', { name: /Instances/ }))
    expect(await screen.findByRole('tabpanel', { name: /Instances/ })).toBeInTheDocument()
  })
})
```

If the existing file's imports differ, match them — read the top of `test/builder/tabs.test.tsx` first and reuse its helpers rather than inventing new ones.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/dashboard && npx vitest run test/builder/tabs.test.tsx`
Expected: FAIL — no tab named Instances.

- [ ] **Step 3: Write minimal implementation**

In `use-builder-draft.ts`: widen `BuilderTab`, add the entry to `BUILDER_TABS` and a panel id to `BUILDER_PANELS`. The `blocked` force currently reads:

```ts
const tab: BuilderTab = blocked !== null ? 'json' : chosen
```

Scope it so the force applies only when the chosen tab is a view of the draft:

```ts
// The force is between Builder and JSON only. Instances is not a view of the
// draft, and being unable to reach it because the schema text is mid-edit
// would be a new dead end in place of the old one.
const tab: BuilderTab = blocked !== null && chosen === 'builder' ? 'json' : chosen
```

In `$name.tsx`, add a `validateSearch` entry for `tab` (optional, one of the three) and pass it down. In `component-builder.tsx`, render the third `role="tabpanel"` holding `<InstancesList …/>`, and make the tab choice prefer the search parameter over the remembered one.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/dashboard && npx vitest run test/builder`
Expected: PASS, including the existing tab tests.

- [ ] **Step 5: Commit**

```bash
cd /Users/iegorkozakov/projects/Quillet/quillet-cms
npx prettier --write apps/dashboard/src/components/builder/ apps/dashboard/src/routes apps/dashboard/test/builder/tabs.test.tsx
git add apps/dashboard/src/components/builder apps/dashboard/src/routes apps/dashboard/test/builder/tabs.test.tsx
git commit -m "feat(dashboard): a component's instances are a tab, not a sheet"
```

---

### Task 5: Zero is a way in, and the sheet goes

**Files:**
- Modify: `apps/dashboard/src/components/components/components-table.tsx`
- Delete: `apps/dashboard/src/components/components/instances-sheet.tsx`
- Modify: `apps/dashboard/test/components/instances-sheet.test.tsx` → rename to `instances.test.tsx` and retarget at the tab
- Test: `apps/dashboard/test/components/library.test.tsx`

**Interfaces:**
- Consumes: the `?tab=instances` route from Task 4.
- Produces: nothing new; `InstancesSheet` ceases to exist and every import of it must be gone.

- [ ] **Step 1: Write the failing test**

Append to `apps/dashboard/test/components/library.test.tsx`:

```tsx
describe('the instances cell', () => {
  it('links to the tab even when there are none', async () => {
    const { router } = await renderRoute(`/p/${fx.project.slug}/components`)
    const table = await screen.findByRole('table', { name: 'Components' })
    const row = within(table).getByRole('row', { name: /^cta/ })
    // `cta` has no instances in the seed: the dead end this closes.
    await userEvent.click(within(row).getByRole('link', { name: 'No instances' }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual(expect.objectContaining({ tab: 'instances' })),
    )
  })
})
```

Check the seed first: open `test/msw/state.ts` and confirm which component has zero instances. If `cta` has some, use one that has none, and name it in the test.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/dashboard && npx vitest run test/components/library.test.tsx`
Expected: FAIL — no link named "No instances".

- [ ] **Step 3: Write minimal implementation**

In `components-table.tsx`, `InstancesCell` currently returns plain text at zero and a `Button` above it. Make every branch a `Link` to `documentPath`-style component route with `search={{ env: urlEnv, tab: 'instances' }}`, keeping the three texts ("No instances", the count, "Singleton · not created yet" / "Singleton"). Delete the `onOpen` prop and the `InstancesSheet` state that fed it, and delete `instances-sheet.tsx`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/dashboard && npx vitest run test/components`
Expected: PASS. Then `npx vitest run` for the whole suite — nothing may still import `instances-sheet`.

- [ ] **Step 5: Commit**

```bash
cd /Users/iegorkozakov/projects/Quillet/quillet-cms
npx prettier --write apps/dashboard/src/components/components/ apps/dashboard/test/components/
git add -A apps/dashboard/src/components/components apps/dashboard/test/components
git commit -m "feat(dashboard): a component with no instances is a way in, not a full stop"
```

---

### Task 6: Documents becomes Content

**Files:**
- Modify: `apps/dashboard/src/components/shell/` (the nav item)
- Modify: `apps/dashboard/src/routes/_app/p.$project/docs.tsx` and `docs/index.tsx` (heading, count sentence, button)
- Test: `apps/dashboard/test/shell/app-shell.test.tsx`, `apps/dashboard/test/docs/tree-renders.test.tsx`

**Interfaces:**
- Produces: no new exports. The strings "Documents" and "New document" become "Content" and "New" in the nav, heading, breadcrumb and button. URLs are untouched.

- [ ] **Step 1: Find every visible occurrence**

Run: `cd apps/dashboard && grep -rEn '>Documents<|"Documents"|New document|Documents</' src`
Expected: about five hits. Record them; each becomes an edit and each has a test that names it.

- [ ] **Step 2: Write the failing test**

In `apps/dashboard/test/shell/app-shell.test.tsx`, change the assertion that finds the nav link named `Documents` to `Content`, and add:

```tsx
it('calls the content section Content, as delivery does', async () => {
  await renderRoute(`/p/${fx.project.slug}/docs`)
  expect(await screen.findByRole('link', { name: 'Content' })).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Documents' })).toBeNull()
})
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd apps/dashboard && npx vitest run test/shell/app-shell.test.tsx`
Expected: FAIL — no link named Content.

- [ ] **Step 4: Rename and run the whole suite**

Change the five strings. Then run `cd apps/dashboard && npx vitest run`.
Expected: several unrelated tests fail because they query `Documents`. Update each to `Content` — these are the same rename, not a behaviour change.

- [ ] **Step 5: Commit**

```bash
cd /Users/iegorkozakov/projects/Quillet/quillet-cms
npx prettier --write apps/dashboard/src apps/dashboard/test
git add apps/dashboard
git commit -m "feat(dashboard): the content section is called Content, as delivery calls it"
```

---

### Task 7: New ▾ — one dialog, two kinds

**Files:**
- Modify: `apps/dashboard/src/components/docs/new-document-dialog.tsx`
- Modify: `apps/dashboard/src/components/components/new-instance-dialog.tsx` (its form becomes reusable)
- Modify: `apps/dashboard/src/components/docs/use-document-seed.ts`
- Test: `apps/dashboard/test/docs/new-document.test.tsx`

**Interfaces:**
- Consumes: `bindingFor`, `singletonRefusal` from `@/lib/components`; `useSchemas`.
- Produces: `NewInstanceForm` is exported from `new-instance-dialog.tsx` so the Content dialog can render it under its own header. `useDocumentSeed` gains `component?: string | null` in its options — when given, it seeds from that component instead of from the folder's default.

- [ ] **Step 1: Write the failing test**

Append to `apps/dashboard/test/docs/new-document.test.tsx`:

```tsx
describe('the New menu', () => {
  it('offers a document or a component instance', async () => {
    await renderRoute(`/p/${fx.project.slug}/docs`)
    await userEvent.click(screen.getByRole('button', { name: 'New' }))
    expect(screen.getByRole('menuitem', { name: 'Document' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Component instance' })).toBeInTheDocument()
  })

  it('creates an instance from Content, seeded and bound', async () => {
    await renderRoute(`/p/${fx.project.slug}/docs`)
    await userEvent.click(screen.getByRole('button', { name: 'New' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Component instance' }))
    const dialog = await screen.findByRole('dialog', { name: 'New component instance' })

    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Component' }))
    await userEvent.click(await screen.findByRole('option', { name: /hero/ }))
    const key = within(dialog).getByLabelText('Key')
    await userEvent.clear(key)
    await userEvent.type(key, 'from-content')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create instance' }))

    await waitFor(() => {
      const written = state.documents.find((row) => row.key === 'from-content')
      expect(written?.schema).toBe('hero')
      // Seeded rather than empty: the API measures every write against the
      // component in force, so `{}` for a component with a required field
      // would be refused.
      expect(written?.content).not.toEqual({})
    })
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/dashboard && npx vitest run test/docs/new-document.test.tsx`
Expected: FAIL — no button named "New".

- [ ] **Step 3: Write minimal implementation**

Replace the single "New document" button with a `DropdownMenu` whose trigger is "New" and whose items are "Document" and "Component instance". Each opens the one dialog with a `kind` state:

- `kind === 'document'` — today's form, title "New document", unchanged.
- `kind === 'instance'` — title "New component instance", body is the exported `NewInstanceForm`, with its `item` coming from a **Component** combobox at the top instead of from a table row.

`NewInstanceForm` currently takes `item: SchemaSummary`. Give it the same prop and have the Content dialog hold the chosen summary in state, rendering the form only once one is chosen.

- [ ] **Step 4: Cover the singleton rule (spec §4.3)**

Add, and make pass:

```tsx
it('sends a singleton to its one fixed key rather than creating a second', async () => {
  await renderRoute(`/p/${fx.project.slug}/docs`)
  await userEvent.click(screen.getByRole('button', { name: 'New' }))
  await userEvent.click(screen.getByRole('menuitem', { name: 'Component instance' }))
  const dialog = await screen.findByRole('dialog', { name: 'New component instance' })

  await userEvent.click(within(dialog).getByRole('combobox', { name: 'Component' }))
  // `settings` is the seed's singleton — confirm in test/msw/state.ts.
  await userEvent.click(await screen.findByRole('option', { name: /settings/ }))

  // The sentence the dashboard already owns, not a second one written here.
  expect(await within(dialog).findByText(/singleton/i)).toBeInTheDocument()
  expect(within(dialog).getByText('_singletons/settings')).toBeInTheDocument()
  expect(within(dialog).getByRole('button', { name: 'Create instance' })).toBeDisabled()
})
```

The sentence comes from `singletonRefusal(name)` in `@/lib/components`; render it, do not retype it.

- [ ] **Step 5: Run test to verify it passes**

Run: `cd apps/dashboard && npx vitest run test/docs test/components`
Expected: PASS — including the existing New instance tests, which must keep working from the Components screen.

- [ ] **Step 6: Commit**

```bash
cd /Users/iegorkozakov/projects/Quillet/quillet-cms
npx prettier --write apps/dashboard/src/components apps/dashboard/test/docs
git add apps/dashboard/src/components apps/dashboard/test/docs
git commit -m "feat(dashboard): make a document or a component instance from Content"
```

---

### Task 8: Create a component… inside the dialog

**Files:**
- Modify: `apps/dashboard/src/components/docs/new-document-dialog.tsx`
- Test: `apps/dashboard/test/docs/new-document.test.tsx`

**Interfaces:**
- Consumes: `usePutDocument(slug, env)` from `@/api/hooks/documents`; `SCHEMAS_SEGMENT` from `@/lib/key`; the component-name check in `@/components/components/component-name.ts`, which the New component dialog already uses — reuse it rather than writing a second grammar.
- Produces: nothing exported.

- [ ] **Step 1: Write the failing test**

```tsx
it('creates a component and its first instance together', async () => {
  await renderRoute(`/p/${fx.project.slug}/docs`)
  await userEvent.click(screen.getByRole('button', { name: 'New' }))
  await userEvent.click(screen.getByRole('menuitem', { name: 'Component instance' }))
  const dialog = await screen.findByRole('dialog', { name: 'New component instance' })

  await userEvent.click(within(dialog).getByRole('combobox', { name: 'Component' }))
  await userEvent.click(await screen.findByRole('option', { name: 'Create a component…' }))
  await userEvent.type(within(dialog).getByLabelText('Name'), 'pricing-card')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Create component' }))

  // The component exists as a draft, and the dialog comes back with it chosen.
  await waitFor(() =>
    expect(state.documents.some((row) => row.key === '_schemas/pricing-card')).toBe(true),
  )
  expect(await within(dialog).findByRole('combobox', { name: 'Component' })).toHaveTextContent(
    'pricing-card',
  )
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/dashboard && npx vitest run test/docs/new-document.test.tsx -t 'creates a component'`
Expected: FAIL — no option named "Create a component…".

- [ ] **Step 3: Write minimal implementation**

Add the option as the last entry of the Component combobox. Choosing it swaps the dialog's body for a two-field step — **Name** (the component's key segment) and **Title** — and a **Create component** button that `PUT`s `_schemas/<name>` with a bare body:

```ts
await put.mutateAsync({
  key: `${SCHEMAS_SEGMENT}/${name}`,
  locale: project.defaultLocale,
  // Empty on purpose: fields are shaped in the builder. A draft component is
  // enough to bind and to save against — the API only refuses to *publish* a
  // document whose component was never published.
  body: { type: 'json', content: { type: 'object', properties: {} }, title, message: 'Created' },
})
```

Then set it as the chosen component and return to the instance form.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/dashboard && npx vitest run test/docs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
cd /Users/iegorkozakov/projects/Quillet/quillet-cms
npx prettier --write apps/dashboard/src/components/docs apps/dashboard/test/docs
git add apps/dashboard/src/components/docs apps/dashboard/test/docs
git commit -m "feat(dashboard): name a component where you first need one"
```

---

### Task 9: The tree shows content only

**Do not start until Task 5 is merged** — it removes the tree's only route to a singleton's instance.

**Files:**
- Modify: `apps/dashboard/src/components/docs/tree.tsx`
- Modify: the Content header's count (`routes/_app/p.$project/docs/index.tsx` or the component it renders — find it with `grep -rn 'documents in' src`)
- Test: `apps/dashboard/test/docs/tree.test.tsx`, `apps/dashboard/test/docs/singletons.test.tsx`

**Interfaces:**
- Consumes: `isReservedFolder(prefix)` from `@/lib/tree`.
- Produces: no new exports.

- [ ] **Step 1: Write the failing test**

```tsx
it('shows content and not the system’s own folders', async () => {
  await renderRoute(`/p/${fx.project.slug}/docs`)
  const tree = await screen.findByRole('tree')
  expect(within(tree).queryByText('_schemas')).toBeNull()
  expect(within(tree).queryByText('_singletons')).toBeNull()
  expect(within(tree).getByText('landing')).toBeInTheDocument()
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/dashboard && npx vitest run test/docs/tree.test.tsx`
Expected: FAIL — `_schemas` is found.

- [ ] **Step 3: Write minimal implementation**

Filter reserved folders out where the tree builds its rows, and delete the sort clause that pins them first:

```ts
// Gone with them: content now orders purely by `byOrderThen`, the rule
// delivery lists by, with no exception carved into it.
```

Update the count so it says how many content documents there are.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/dashboard && npx vitest run test/docs`
Expected: PASS. `singletons.test.tsx` will have cases that reach a singleton through the tree — retarget them at the component's Instances tab, which is the route that now exists. Do not delete a case without replacing its coverage.

- [ ] **Step 5: Commit**

```bash
cd /Users/iegorkozakov/projects/Quillet/quillet-cms
npx prettier --write apps/dashboard/src/components/docs apps/dashboard/test/docs
git add apps/dashboard/src/components/docs apps/dashboard/test/docs apps/dashboard/src/routes
git commit -m "feat(dashboard): the tree holds content, and only content"
```

---

### Task 10: Every row says its component

**Files:**
- Modify: `apps/dashboard/src/components/docs/tree-node.tsx`
- Test: `apps/dashboard/test/docs/tree-renders.test.tsx`

**Interfaces:**
- Consumes: `effectiveSchema` on each listing item (already fetched — no new request); `componentLabel` from `@/lib/components`.
- Produces: no new exports.

- [ ] **Step 1: Write the failing test**

```tsx
it('names the component a row is an instance of, and nothing when it is none', async () => {
  await renderRoute(`/p/${fx.project.slug}/docs`)
  const tree = await screen.findByRole('tree')
  // `landing/spring` is bound to `page` by its own row in the seed.
  const bound = within(tree).getByRole('treeitem', { name: /Spring/ })
  expect(within(bound).getByText('page')).toBeInTheDocument()
  // `notes/old_index` answers to no component.
  const unbound = within(tree).getByRole('treeitem', { name: /Old index/ })
  expect(within(unbound).queryByText('page')).toBeNull()
})
```

Open `test/msw/state.ts` first and confirm those two keys and their bindings; if the seed has changed, use two rows that are genuinely bound and unbound and name them in the test.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/dashboard && npx vitest run test/docs/tree-renders.test.tsx`
Expected: FAIL — no text `page` inside the row.

- [ ] **Step 3: Write minimal implementation**

In the row, beside where the locale is drawn:

```tsx
{/* What a row *is*, from the listing the tree already has — no request of its
    own. All four `schemaSource` values draw the same: where the binding was
    written is a question the editor's Schema select answers. */}
{item.effectiveSchema === null ? null : (
  <span className="shrink-0 font-mono text-xs text-muted-foreground">
    {item.effectiveSchema}
  </span>
)}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/dashboard && npx vitest run test/docs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
cd /Users/iegorkozakov/projects/Quillet/quillet-cms
npx prettier --write apps/dashboard/src/components/docs apps/dashboard/test/docs
git add apps/dashboard/src/components/docs apps/dashboard/test/docs
git commit -m "feat(dashboard): a tree row says which component it is"
```

---

### Task 11: The browser suite

One Playwright flow per slice. The suite needs ports 3000 and 5173.

**Files:**
- Modify: `apps/dashboard/e2e/references.spec.ts` (the block flow, beside the reference flow already there)
- Modify: `apps/dashboard/e2e/components.spec.ts` (Instances tab, Content's New menu)
- Modify: `apps/dashboard/e2e/flow.spec.ts` or `states.spec.ts` (content-only tree)

- [ ] **Step 1: Check the ports**

Run: `lsof -nP -iTCP:3000 -iTCP:5173 -sTCP:LISTEN`
If anything is listening from another checkout, **stop**: the suite reuses an existing server (`reuseExistingServer: !process.env.CI`) and would test that checkout's code instead. Report the collision and leave the specs unrun rather than reporting a false pass.

- [ ] **Step 2: Write the flows**

Each mirrors the existing `'the JSON view inserts a reference at the cursor'` test in `references.spec.ts`: seed with the helpers at the top of the file, drive it, and finish with `await expectToFit(page)` and `await axeIsClean(page)` on every new screen.

Flows: a block inserted into a schema-less document and read back through delivery with `_component` intact; the Instances tab reached from a zero-instance row and an instance created on it; a component instance created from Content's New ▾; the tree showing content only with each row named.

- [ ] **Step 3: Run**

Run: `cd apps/dashboard && npm run e2e`
Expected: PASS. If Step 1 found a collision, record the specs as **written but unrun** and say so in the commit body.

- [ ] **Step 4: Commit**

```bash
cd /Users/iegorkozakov/projects/Quillet/quillet-cms
npx prettier --write apps/dashboard/e2e
git add apps/dashboard/e2e
git commit -m "test(dashboard): browser flows for components in content"
```

---

## Final verification

- [ ] From the repository root: `npm test` — every suite, API included.
- [ ] `npm run lint` and `npm run format:check` — both clean.
- [ ] `cd apps/dashboard && npx tsc -p tsconfig.json --noEmit && npx tsc -p tsconfig.e2e.json --noEmit`.
- [ ] `grep -rn 'instances-sheet' apps/dashboard/src apps/dashboard/test` returns nothing.
- [ ] `grep -rEn '>Documents<|New document' apps/dashboard/src` returns nothing.
- [ ] Drive it once in a browser against a real API, on ports the main checkout does not hold, and report what you saw.
