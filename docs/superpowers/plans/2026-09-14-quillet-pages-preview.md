# Quillet Pages — Preview renderer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Draw a component — from its schema, with synthetic content or with a real instance — inside an isolated frame, and give the component builder a Preview tab that shows it.

**Architecture:** One pure renderer over `FieldSpec[] × body`, portalled into a same-origin `<iframe>` that cannot execute script. `field-spec.ts` already enumerates every shape a generated form can hold and the union is closed, so the renderer is an exhaustive switch the compiler checks rather than a pile of guesses about JSON Schema. Nothing here knows what a page is; that is the next plan.

**Tech Stack:** React 19, TypeScript, Vite, Vitest + Testing Library, `createPortal`, `DOMParser`. **No new dependency.**

**Spec:** `docs/superpowers/specs/2026-09-14-quillet-pages-design.md` — read §5 and §7.1 before starting, and §3.3 for the role vocabulary.

**Depends on:** `docs/superpowers/plans/2026-09-14-quillet-pages-api.md`, Tasks 1–2. The API must accept `x-quillet.role` before a schema carrying one can be saved. Task 1 below is what stops the dashboard *refusing* such a schema, and it can be written against the API plan's constants without the API being deployed.

## Global Constraints

- **Node 26**, pinned in `.nvmrc`. `nvm use` first.
- **Dashboard tests need no Docker.** `npm test -w apps/dashboard` is Vitest with MSW; it does not touch Mongo or Redis. The browser suite (`npm run e2e -w apps/dashboard`) does, and wants its own ports from a worktree — never the main checkout's 3000/5173/27017/6381/9002.
- **No new dependency.** In particular: no DOMPurify, no markdown library beyond what the dashboard already has, no iframe helper package. If a task seems to need one, stop — re-read §5.4 of the spec, which explains why the frame is sandboxed instead.
- **British spelling** in prose and comments: `sanitise`, `behaviour`, `honours`.
- **Every exported symbol carries a doc comment saying why.** `src/lib/schema-form/` is the neighbourhood this code lives in; match its comment density, which is high.
- **Roles are eight**, exactly as the API defines them: `heading`, `eyebrow`, `body`, `media`, `action`, `meta`, `hidden`, `seo`. Never a ninth without changing `apps/api/src/schemas/x-quillet.ts` first.
- **`npm run format` before each commit**; `npm run lint` checks prettier and will fail on an unformatted file.

---

### Task 1: The dashboard learns `role` and `page`

The coupling that breaks everything if it is missed. `simple-schema.ts` is closed on `x-quillet`: a keyword not on its allow-list makes the whole schema **not simple**, so a component carrying `role` would silently lose its form and fall back to the JSON view with "Schemas using … are not editable as a form yet."

**Files:**
- Modify: `apps/dashboard/src/lib/schema-form/field-spec.ts`
- Modify: `apps/dashboard/src/lib/schema-form/simple-schema.ts:154-165` (the allow-lists), `:300-306` (the `Named` construction)
- Test: `apps/dashboard/test/lib/simple-schema.test.ts` — if no such file exists, find the file that already tests `analyseSchema` (grep for `analyseSchema` under `apps/dashboard/test/`) and add to it rather than creating a second.

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `ROLES: readonly Role[]` and `type Role` exported from `field-spec.ts`.
  - `Named.role?: Role` — every `FieldSpec` may now carry one.
  - `roleOf(schema: Record<string, unknown>): Role | undefined`.

- [ ] **Step 1: Write the failing tests**

```ts
import { analyseSchema } from '@/lib/schema-form/simple-schema'

describe('x-quillet.role', () => {
  it('is carried onto the field it is written on', () => {
    const result = analyseSchema({
      type: 'object',
      properties: {
        headline: { type: 'string', 'x-quillet': { role: 'heading' } },
        blurb: { type: 'string' },
      },
    })
    expect(result.simple).toBe(true)
    if (!result.simple) return
    expect(result.fields.map((field) => [field.name, field.role])).toEqual([
      ['headline', 'heading'],
      ['blurb', undefined],
    ])
  })

  it('does not make a schema unbuildable', () => {
    // The whole point of this task: an unknown `x-quillet` key refuses the
    // form, so a role the analysis has not been taught costs a component its
    // Form view without ever saying the word "role".
    expect(
      analyseSchema({
        type: 'object',
        'x-quillet': { page: true },
        properties: { seo: { type: 'object', properties: { title: { type: 'string' } }, 'x-quillet': { role: 'seo' } } },
      }).simple,
    ).toBe(true)
  })

  it('ignores a role that is not one of the eight', () => {
    // Dropped rather than refused: the API is the gate, and a dashboard that
    // refused a form over a hint would be a second, stricter opinion about a
    // body the server accepted.
    const result = analyseSchema({
      type: 'object',
      properties: { headline: { type: 'string', 'x-quillet': { role: 'title' } } },
    })
    expect(result.simple).toBe(true)
    if (!result.simple) return
    expect(result.fields[0].role).toBeUndefined()
  })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -w apps/dashboard -- simple-schema`

Expected: FAIL — the first two because `role` and `page` are not on the allow-lists (the analysis returns `{ simple: false, reason: … }`), the third because `field.role` does not exist as a property.

- [ ] **Step 3: Add the role vocabulary to `field-spec.ts`**

Immediately after the `LANGUAGE_NAMES` block:

```ts
/**
 * What a field is *for*, as opposed to what it holds.
 *
 * The same eight the API gates in `apps/api/src/schemas/x-quillet.ts`, and the
 * two lists have to stay equal: a role the API accepts and this does not is a
 * component that saves and then loses its Form view, which is a bug nobody
 * would think to look for under "role".
 *
 * A widget chooses the control that edits a value; a role says what the value
 * means on the page. They are independent — a `textarea` may be a body or an
 * eyebrow — which is why they are two keywords and not one.
 */
export const ROLES = [
  'heading',
  'eyebrow',
  'body',
  'media',
  'action',
  'meta',
  'hidden',
  'seo',
] as const

export type Role = (typeof ROLES)[number]

/**
 * The role a schema node writes, or `undefined` for one that writes none.
 *
 * A value outside the list is dropped rather than refused. The API is the gate
 * — it answers 422 with `Choose one of: …` while the author has the schema open
 * — and a dashboard that refused to draw a form over an unrecognised hint would
 * be a second and stricter opinion about a body the server already accepted.
 */
export function roleOf(schema: Record<string, unknown>): Role | undefined {
  const role = extensionOf(schema).role
  return ROLES.includes(role as Role) ? (role as Role) : undefined
}
```

- [ ] **Step 4: Add `role` to `Named`**

In the same file, inside the `Named` interface, after `translatable`:

```ts
  /**
   * What this field is for, where the schema says (design §3.3).
   *
   * Read by the preview and by nothing else: the form does not change because a
   * field is a heading. `undefined` means the preview infers one (design §5.2),
   * which is the case for almost every field almost always.
   */
  role?: Role
```

- [ ] **Step 5: Allow both keywords in the analysis**

In `apps/dashboard/src/lib/schema-form/simple-schema.ts`, add `'role'` to `PROPERTY_EXTENSION` and `'page'` to the extras `ROOT_EXTENSION` adds:

```ts
const PROPERTY_EXTENSION: ReadonlySet<string> = new Set([
  'label',
  'help',
  'translatable',
  'widget',
  'language',
  'ref',
  'accept',
  'maxBytes',
  'order',
  'role',
])
const ROOT_EXTENSION: ReadonlySet<string> = new Set([
  ...PROPERTY_EXTENSION,
  'preview',
  'singleton',
  'page',
])
```

Extend the comment block above `PROPERTY_EXTENSION` — it currently explains why `preview` and `singleton` belong to a root and nowhere else — so it names `page` for the same reason: it describes the component and its instances, not a property.

- [ ] **Step 6: Carry it onto every field**

In the same file, inside `readField`, add to the `named` literal:

```ts
  const named: Named = {
    name,
    label: labelOf(name, property),
    help: helpOf(property),
    required,
    translatable: extensionOf(property).translatable !== false,
    role: roleOf(property),
  }
```

and add `roleOf` to the existing import from `./field-spec`.

- [ ] **Step 7: Run the tests to verify they pass**

Run: `npm test -w apps/dashboard -- simple-schema`

Expected: PASS.

- [ ] **Step 8: Run every schema-form test**

Run: `npm test -w apps/dashboard -- schema-form`

Expected: PASS. `Named` gained an optional property, so nothing should break; a failure here means a test asserts `toEqual` on a whole field object and now needs `role: undefined`.

- [ ] **Step 9: Commit**

```bash
npm run format
git add apps/dashboard/src/lib/schema-form/field-spec.ts apps/dashboard/src/lib/schema-form/simple-schema.ts apps/dashboard/test/lib/
git commit -m "feat(dashboard): a field may say what it is for"
```

---

### Task 2: Prove the frame — a throwaway spike

**This task produces no code that is kept.** Its output is an answer: does a React portal work into a same-origin iframe that cannot execute script? Everything after it is built on the assumption that it does, so it is settled first and cheaply.

If the answer is no, **stop and report** rather than redesigning: the fallback is `sandbox="allow-same-origin allow-scripts"` plus a real sanitiser dependency, and that is a decision for the person who owns the spec, not for the implementer.

**Files:**
- Create, then delete: `apps/dashboard/test/lib/portal-spike.test.tsx`

**Interfaces:**
- Consumes: nothing. Produces: nothing. This task's deliverable is a recorded finding.

- [ ] **Step 1: Write the probe**

```tsx
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

function Probe({ onPress }: { onPress: () => void }) {
  const ref = useRef<HTMLIFrameElement>(null)
  const [body, setBody] = useState<HTMLElement | null>(null)
  useEffect(() => {
    setBody(ref.current?.contentDocument?.body ?? null)
  }, [])
  return (
    <>
      <iframe ref={ref} title="Preview" sandbox="allow-same-origin" />
      {body === null ? null : createPortal(<button onClick={onPress}>Press me</button>, body)}
    </>
  )
}

describe('a portal into a script-free frame', () => {
  it('renders, and its handler fires', async () => {
    const onPress = vi.fn()
    render(<Probe onPress={onPress} />)
    const button = await screen.findByRole('button', { name: 'Press me' })
    await userEvent.click(button)
    expect(onPress).toHaveBeenCalledOnce()
  })
})
```

- [ ] **Step 2: Run it**

Run: `npm test -w apps/dashboard -- portal-spike`

- [ ] **Step 3: Record the finding, in the browser too**

jsdom is not a browser and its iframe is not a real sandbox, so a pass here is necessary and not sufficient. Confirm in a real engine before trusting it: start the dashboard (`npm run dev` from the repo root, with your own ports per the worktree note), open any page, and paste the equivalent into the devtools console —

```js
const f = document.createElement('iframe')
f.sandbox = 'allow-same-origin'
document.body.append(f)
// The frame must not run its own script:
f.contentDocument.body.innerHTML = '<img src=x onerror="window.__pwned = true">'
// And the parent must still be able to drive its DOM:
const b = f.contentDocument.createElement('button')
b.textContent = 'hi'
b.addEventListener('click', () => console.log('handler ran'))
f.contentDocument.body.append(b)
b.click()
setTimeout(() => console.log('pwned?', window.__pwned, '— expect undefined'), 100)
```

Expected: `handler ran`, then `pwned? undefined`.

- [ ] **Step 4: Delete the spike and report**

```bash
rm apps/dashboard/test/lib/portal-spike.test.tsx
```

Report which of the two it was:

- **Both passed** → continue to Task 3 unchanged.
- **Either failed** → **stop.** Report exactly what failed and what the console printed. Do not start Task 3, and do not quietly add `allow-scripts` — that trade (a sanitiser dependency, and an execution context inside the preview) is the spec author's call.

Nothing is committed by this task.

---

### Task 3: `roles.ts` — what each field is drawn as

The inference of spec §5.2, as a pure function over one object's fields.

**Files:**
- Create: `apps/dashboard/src/lib/preview/roles.ts`
- Test: `apps/dashboard/test/lib/preview/roles.test.ts`

**Interfaces:**
- Consumes: `FieldSpec`, `Role` from `@/lib/schema-form/field-spec` (Task 1).
- Produces:
  - `type RoleAssignment = { field: FieldSpec; role: Role | null }`
  - `rolesIn(fields: FieldSpec[]): RoleAssignment[]`

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, expect, it } from 'vitest'
import { rolesIn } from '@/lib/preview/roles'
import type { FieldSpec } from '@/lib/schema-form/field-spec'

/** A field with the parts every kind carries, so a case states only its own. */
function field(over: Partial<FieldSpec> & Pick<FieldSpec, 'kind' | 'name'>): FieldSpec {
  return { label: over.name, required: false, translatable: true, ...over } as FieldSpec
}

/** The roles assigned to a list, by name, which is what every case asserts. */
function roles(fields: FieldSpec[]): [string, string | null][] {
  return rolesIn(fields).map(({ field: f, role }) => [f.name, role])
}

describe('rolesIn', () => {
  it('makes the first plain string the heading and the rest body', () => {
    expect(
      roles([
        field({ kind: 'string', name: 'headline' }),
        field({ kind: 'string', name: 'blurb' }),
      ]),
    ).toEqual([
      ['headline', 'heading'],
      ['blurb', 'body'],
    ])
  })

  it('does not make a long string the heading', () => {
    expect(roles([field({ kind: 'string', name: 'essay', maxLength: 5000 })])).toEqual([
      ['essay', 'body'],
    ])
  })

  it('reads markdown and textarea as body, whatever their position', () => {
    expect(
      roles([
        field({ kind: 'string', name: 'intro', widget: 'textarea' }),
        field({ kind: 'string', name: 'headline' }),
      ]),
    ).toEqual([
      ['intro', 'body'],
      // Still the heading: `intro` is not plain, so it never took it.
      ['headline', 'heading'],
    ])
  })

  it('reads a choice, a date and an address as what they are', () => {
    expect(
      roles([
        field({ kind: 'string', name: 'size', enum: ['s', 'm'] }),
        field({ kind: 'string', name: 'published', format: 'date' }),
        field({ kind: 'string', name: 'href', format: 'uri' }),
      ]),
    ).toEqual([
      ['size', 'meta'],
      ['published', 'meta'],
      ['href', 'action'],
    ])
  })

  it('reads the non-string kinds', () => {
    expect(
      roles([
        field({ kind: 'asset', name: 'art', media: 'image' }),
        field({ kind: 'link', name: 'cta' }),
        field({ kind: 'richtext', name: 'prose' }),
        field({ kind: 'code', name: 'snippet', language: 'json' }),
        field({ kind: 'number', name: 'count', integer: true }),
        field({ kind: 'boolean', name: 'featured' }),
      ]),
    ).toEqual([
      ['art', 'media'],
      ['cta', 'action'],
      ['prose', 'body'],
      ['snippet', 'meta'],
      ['count', 'meta'],
      ['featured', 'meta'],
    ])
  })

  it('gives the structural kinds no role of their own', () => {
    expect(
      roles([
        field({ kind: 'group', name: 'seo', fields: [] }),
        field({ kind: 'blocks', name: 'blocks', blocks: [] }),
        field({ kind: 'ref', name: 'author', target: 'person' }),
      ]),
    ).toEqual([
      ['seo', null],
      ['blocks', null],
      ['author', null],
    ])
  })

  it('lets a written role win over every inference', () => {
    expect(
      roles([
        field({ kind: 'string', name: 'eyebrow', role: 'eyebrow' }),
        field({ kind: 'group', name: 'seo', fields: [], role: 'seo' }),
        field({ kind: 'number', name: 'internal', integer: true, role: 'hidden' }),
      ]),
    ).toEqual([
      ['eyebrow', 'eyebrow'],
      ['seo', 'seo'],
      ['internal', 'hidden'],
    ])
  })

  it('still infers a heading where an explicit one sits later', () => {
    // Two headings is legal (design §3.3) and this is the predictable reading:
    // inference does not look ahead at what somebody wrote further down.
    expect(
      roles([
        field({ kind: 'string', name: 'first' }),
        field({ kind: 'string', name: 'second', role: 'heading' }),
      ]),
    ).toEqual([
      ['first', 'heading'],
      ['second', 'heading'],
    ])
  })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -w apps/dashboard -- preview/roles`

Expected: FAIL — `Cannot find module '@/lib/preview/roles'`.

- [ ] **Step 3: Write the implementation**

Create `apps/dashboard/src/lib/preview/roles.ts`:

```ts
import type { FieldSpec, Role } from '../schema-form/field-spec'

/** One field of an object, and the role the preview draws it as. */
export type RoleAssignment = {
  field: FieldSpec
  /**
   * `null` for a field that has no role of its own: a group, a block list, an
   * embedded component or a reference. Those are structure — the preview goes
   * *into* them rather than drawing them as something — so a role would be an
   * answer to a question nobody asked.
   */
  role: Role | null
}

/**
 * Whether a string is prose rather than a choice, a date or an address.
 *
 * The word "plain" carries the heading rule, so it is defined once here: no
 * `enum` and no `format`. A widget is not part of it because the cascade in
 * `infer` settles `markdown` and `textarea` a step earlier.
 */
function isPlain(field: Extract<FieldSpec, { kind: 'string' }>): boolean {
  return field.enum === undefined && field.format === undefined
}

/**
 * What a field is drawn as when it says nothing (design §5.2).
 *
 * A cascade rather than a lookup, because two of the rules are about position
 * and one is about the field beside it: the first plain string of an object is
 * its heading and every later one is body. `headingUsed` is that memory, and it
 * is the only state in the whole module.
 *
 * Exhaustive over `FieldSpec['kind']` on purpose — no `default` branch. A kind
 * added to the union later fails to compile here until somebody decides how it
 * is drawn, which is the entire reason the union is closed.
 */
function infer(field: FieldSpec, headingUsed: boolean): Role | null {
  switch (field.kind) {
    case 'asset':
      return 'media'
    case 'link':
      return 'action'
    case 'richtext':
      return 'body'
    case 'code':
    case 'number':
    case 'boolean':
    case 'array':
      return 'meta'
    case 'ref':
    case 'group':
    case 'component':
    case 'blocks':
      return null
    case 'string': {
      // Before the plain test: a `uri` is an address wherever it sits, and a
      // textarea is prose even where it is the first field of the object.
      if (field.format === 'uri') return 'action'
      if (field.widget === 'markdown' || field.widget === 'textarea') return 'body'
      if (!isPlain(field)) return 'meta'
      const short = field.maxLength === undefined || field.maxLength <= 120
      return !headingUsed && short ? 'heading' : 'body'
    }
  }
}

/**
 * Each field of one object, paired with the role it is drawn as.
 *
 * Over a list rather than over a field, because the heading rule is positional:
 * "the first plain string" is not a fact about a field, it is a fact about a
 * field's place among its siblings. A per-field function would have to be given
 * that context anyway, and would invite being called without it.
 *
 * A written role always wins, and never consumes the heading: inference does
 * not look ahead at what an author put further down, so a component whose
 * third field is an explicit `heading` still infers one for its first. Two
 * headings is legal (design §3.3), and a rule that quietly changed the first
 * field's role because of the third would be one nobody could predict.
 */
export function rolesIn(fields: FieldSpec[]): RoleAssignment[] {
  let headingUsed = false
  return fields.map((field) => {
    if (field.role !== undefined) return { field, role: field.role }
    const role = infer(field, headingUsed)
    if (role === 'heading') headingUsed = true
    return { field, role }
  })
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test -w apps/dashboard -- preview/roles`

Expected: PASS, eight tests.

- [ ] **Step 5: Commit**

```bash
npm run format
git add apps/dashboard/src/lib/preview/roles.ts apps/dashboard/test/lib/preview/roles.test.ts
git commit -m "feat(dashboard): what a field is drawn as, written or inferred"
```

---

### Task 4: `placeholder.ts` — the dummy content

Synthetic values from the specs, so a component with no instance still draws something.

**Files:**
- Create: `apps/dashboard/src/lib/preview/placeholder.ts`
- Test: `apps/dashboard/test/lib/preview/placeholder.test.ts`

**Interfaces:**
- Consumes: `FieldSpec` from `@/lib/schema-form/field-spec`; `rolesIn` from Task 3.
- Produces: `placeholderBody(fields: FieldSpec[]): Record<string, unknown>`.

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, expect, it } from 'vitest'
import { placeholderBody } from '@/lib/preview/placeholder'
import type { FieldSpec } from '@/lib/schema-form/field-spec'

function field(over: Partial<FieldSpec> & Pick<FieldSpec, 'kind' | 'name'>): FieldSpec {
  return { label: over.name, required: false, translatable: true, ...over } as FieldSpec
}

describe('placeholderBody', () => {
  it('takes the schema default before inventing anything', () => {
    expect(
      placeholderBody([field({ kind: 'string', name: 'headline', default: 'Ship it' })]),
    ).toEqual({ headline: 'Ship it' })
  })

  it('takes an enum first entry before inventing anything', () => {
    expect(placeholderBody([field({ kind: 'string', name: 'size', enum: ['small', 'large'] })])).toEqual({
      size: 'small',
    })
  })

  it('writes a heading from the label and a body from filler', () => {
    const body = placeholderBody([
      field({ kind: 'string', name: 'headline', label: 'product headline' }),
      field({ kind: 'string', name: 'blurb', widget: 'textarea', label: 'Blurb' }),
    ])
    expect(body.headline).toBe('Product Headline')
    expect(typeof body.blurb).toBe('string')
    expect((body.blurb as string).length).toBeGreaterThan(40)
  })

  it('writes each format as something of that format', () => {
    const body = placeholderBody([
      field({ kind: 'string', name: 'when', format: 'date' }),
      field({ kind: 'string', name: 'who', format: 'email' }),
      field({ kind: 'string', name: 'where', format: 'uri' }),
    ])
    expect(body.when).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(body.who).toBe('name@example.com')
    expect(body.where).toBe('https://example.com')
  })

  it('writes a link as a label and an href', () => {
    expect(placeholderBody([field({ kind: 'link', name: 'cta', label: 'Call to action' })])).toEqual({
      cta: { label: 'Call to action', href: 'https://example.com' },
    })
  })

  it('leaves an asset out, because the renderer draws its own box', () => {
    // Design §5.5: there is no such thing as a plausible fake asset id, so
    // placeholder mode draws a generated box rather than pointing at nothing.
    expect(placeholderBody([field({ kind: 'asset', name: 'art', media: 'image' })])).toEqual({})
  })

  it('goes into a group and an embedded component', () => {
    expect(
      placeholderBody([
        field({
          kind: 'group',
          name: 'seo',
          fields: [field({ kind: 'string', name: 'title' })] as never,
        }),
      ]),
    ).toEqual({ seo: { title: 'Title' } })
  })

  it('writes one block of each kind the list allows', () => {
    // So an author sees what their list can hold, not only its first entry.
    const body = placeholderBody([
      field({
        kind: 'blocks',
        name: 'blocks',
        blocks: [
          { component: 'hero', label: 'Hero', fields: [field({ kind: 'string', name: 'headline' })] },
          { component: 'cta', label: 'CTA', fields: [field({ kind: 'string', name: 'label' })] },
        ],
      }),
    ])
    expect(body.blocks).toEqual([
      { _component: 'hero', headline: 'Headline' },
      { _component: 'cta', label: 'Label' },
    ])
  })

  it('honours a maxItems of one', () => {
    const body = placeholderBody([
      field({
        kind: 'blocks',
        name: 'blocks',
        maxItems: 1,
        blocks: [
          { component: 'hero', label: 'Hero', fields: [] },
          { component: 'cta', label: 'CTA', fields: [] },
        ],
      }),
    ])
    expect(body.blocks).toEqual([{ _component: 'hero' }])
  })

  it('writes nothing for a hidden field', () => {
    expect(
      placeholderBody([field({ kind: 'string', name: 'internal', role: 'hidden' })]),
    ).toEqual({})
  })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -w apps/dashboard -- preview/placeholder`

Expected: FAIL — `Cannot find module '@/lib/preview/placeholder'`.

- [ ] **Step 3: Write the implementation**

Create `apps/dashboard/src/lib/preview/placeholder.ts`:

```ts
import { COMPONENT_KEY, type FieldSpec, type PrimitiveSpec } from '../schema-form/field-spec'
import { rolesIn } from './roles'

/**
 * The filler a body field gets.
 *
 * Long enough to wrap on a narrow frame and to show what a paragraph does to a
 * layout — which is the only thing a body placeholder is for. Latin rather than
 * English so nobody mistakes it for content somebody wrote.
 */
const BODY_TEXT =
  'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor ' +
  'incididunt ut labore et dolore magna aliqua.'

/** A label as a heading reads: "product headline" → "Product Headline". */
function titleCase(label: string): string {
  return label
    .split(/[\s_-]+/)
    .filter((word) => word.length > 0)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ')
}

/** Today, as a `date` field stores it. */
function today(): string {
  return new Date().toISOString().slice(0, 10)
}

/** A value of the right shape for one of the three primitive kinds. */
function primitive(spec: PrimitiveSpec, label: string): unknown {
  if (spec.kind === 'number') return spec.minimum ?? (spec.integer ? 3 : 1.5)
  if (spec.kind === 'boolean') return true
  if (spec.enum !== undefined && spec.enum.length > 0) return spec.enum[0]
  return titleCase(label)
}

/**
 * A plausible value for one field, or `undefined` to leave it out.
 *
 * The order is the contract of design §5.5: what the schema itself declares
 * comes before anything invented, so a component that names a default previews
 * with the value its instances will actually start from.
 */
function valueFor(field: FieldSpec, role: string | null): unknown {
  // Nothing is drawn for it, so nothing is written: a hidden field with filler
  // in it would show up the moment somebody took the role off.
  if (role === 'hidden') return undefined

  switch (field.kind) {
    case 'string': {
      if (field.default !== undefined) return field.default
      if (field.enum !== undefined && field.enum.length > 0) return field.enum[0]
      if (field.format === 'date') return today()
      if (field.format === 'date-time') return `${today()}T09:00:00Z`
      if (field.format === 'email') return 'name@example.com'
      if (field.format === 'uri') return 'https://example.com'
      if (role === 'heading') return titleCase(field.label)
      if (role === 'eyebrow') return field.label.toUpperCase()
      if (role === 'body') return BODY_TEXT
      return titleCase(field.label)
    }
    case 'richtext':
      return `<p>${BODY_TEXT}</p>`
    case 'code':
      return `// ${field.label}`
    case 'number':
      return field.default ?? field.minimum ?? (field.integer ? 3 : 1.5)
    case 'boolean':
      return field.default ?? true
    case 'array':
      return field.default ?? [1, 2, 3].map(() => primitive(field.items, field.label))
    case 'link':
      return { label: field.label, href: 'https://example.com' }
    // No id could point at a real file, and one that pointed at nothing would
    // draw as a broken image. The renderer draws its own box in placeholder
    // mode instead (design §5.5), so the field is simply absent here.
    case 'asset':
      return undefined
    // A reference resolves against an environment this function has never seen.
    // The renderer draws a card naming the target, which needs no value.
    case 'ref':
      return undefined
    case 'group':
    case 'component':
      return placeholderBody(field.fields)
    case 'blocks': {
      // One of each kind the list allows, so an author sees the whole menu
      // rather than only its first entry — bounded by whatever the list says
      // it can hold.
      const allowed = field.maxItems ?? field.blocks.length
      return field.blocks.slice(0, allowed).map((block) => ({
        [COMPONENT_KEY]: block.component,
        ...placeholderBody(block.fields),
      }))
    }
  }
}

/**
 * A body that fills every field of a component, for a preview with no instance
 * to draw (design §5.5).
 *
 * Deterministic: the same specs produce the same body every time. A placeholder
 * that changed between renders would make the preview flicker on every
 * keystroke in the builder, and would make a test of it impossible to write.
 */
export function placeholderBody(fields: FieldSpec[]): Record<string, unknown> {
  const body: Record<string, unknown> = {}
  for (const { field, role } of rolesIn(fields)) {
    const value = valueFor(field, role)
    if (value !== undefined) body[field.name] = value
  }
  return body
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test -w apps/dashboard -- preview/placeholder`

Expected: PASS, ten tests.

- [ ] **Step 5: Commit**

```bash
npm run format
git add apps/dashboard/src/lib/preview/placeholder.ts apps/dashboard/test/lib/preview/placeholder.test.ts
git commit -m "feat(dashboard): dummy content for a component with no instance"
```

---

### Task 5: `richtext.tsx` — HTML that cannot bite

Rich text in an unsaved draft has never met the API's `sanitise.ts`. The frame of Task 7 is what makes that safe; this module is what makes it *honest* — the preview shows what will survive the save, so a pasted `<table>` disappears now rather than on publish.

**Files:**
- Create: `apps/dashboard/src/lib/preview/richtext.tsx`
- Test: `apps/dashboard/test/lib/preview/richtext.test.tsx`

**Interfaces:**
- Consumes: nothing.
- Produces: `RichText({ html }: { html: string }): ReactNode`.

- [ ] **Step 1: Write the failing tests**

```tsx
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { RichText } from '@/lib/preview/richtext'

describe('RichText', () => {
  it('draws the tags the API keeps', () => {
    const { container } = render(
      <RichText html="<h2>Title</h2><p>Some <strong>bold</strong> text.</p><ul><li>One</li></ul>" />,
    )
    expect(container.querySelector('h2')?.textContent).toBe('Title')
    expect(container.querySelector('strong')?.textContent).toBe('bold')
    expect(container.querySelector('li')?.textContent).toBe('One')
  })

  it('drops a tag the API strips, and keeps its text', () => {
    // The same bargain `sanitise.ts` strikes: the markup goes, the words stay.
    const { container } = render(<RichText html="<table><tr><td>Kept</td></tr></table>" />)
    expect(container.querySelector('table')).toBeNull()
    expect(container.textContent).toContain('Kept')
  })

  it('renders no script element, whatever it is handed', () => {
    const { container } = render(
      <RichText html={'<p>before</p><script>window.__pwned = true</script><p>after</p>'} />,
    )
    expect(container.querySelector('script')).toBeNull()
    expect(container.textContent).toContain('before')
    expect(container.textContent).toContain('after')
  })

  it('keeps no event handler attribute', () => {
    const { container } = render(<RichText html={'<p onclick="boom()">text</p>'} />)
    expect(container.querySelector('p')?.getAttribute('onclick')).toBeNull()
  })

  it('keeps a link on an allowed scheme and drops one on any other', () => {
    render(
      <>
        <RichText html={'<a href="https://example.com">safe</a>'} />
        <RichText html={'<a href="javascript:boom()">unsafe</a>'} />
      </>,
    )
    expect(screen.getByRole('link', { name: 'safe' })).toHaveAttribute(
      'href',
      'https://example.com',
    )
    // The words survive; the link does not.
    expect(screen.queryByRole('link', { name: 'unsafe' })).toBeNull()
    expect(screen.getByText('unsafe')).toBeInTheDocument()
  })

  it('is empty for empty input', () => {
    const { container } = render(<RichText html="" />)
    expect(container.textContent).toBe('')
  })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -w apps/dashboard -- preview/richtext`

Expected: FAIL — `Cannot find module '@/lib/preview/richtext'`.

- [ ] **Step 3: Write the implementation**

Create `apps/dashboard/src/lib/preview/richtext.tsx`:

```tsx
import { createElement, type ReactNode } from 'react'

/**
 * The tags the API's sanitiser keeps, and so the tags a preview may show.
 *
 * Copied from `apps/api/src/schemas/sanitise.ts` deliberately rather than
 * imported: the dashboard cannot import from the API workspace, and the two
 * lists answer different questions. The API's decides what is *stored*; this
 * one decides what is *drawn* before anything is stored. They are equal today,
 * and where they drift the API is right — this one showing a tag the API strips
 * is a preview that lies, which is a bug, not a breach.
 */
const ALLOWED = new Set([
  'p', 'br', 'strong', 'em', 'u', 's', 'a',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'hr',
])

/** The tags that take no children, which React insists on knowing about. */
const VOID_TAGS = new Set(['br', 'hr'])

/** The schemes a link may use, as the API allows them. */
const SCHEMES = ['http:', 'https:', 'mailto:', 'tel:']

/** Whether an `href` is one a link may keep. */
function isSafeHref(href: string): boolean {
  try {
    // A relative href resolves against the base and comes out `http(s):`, which
    // is the answer we want for it anyway.
    return SCHEMES.includes(new URL(href, window.location.origin).protocol)
  } catch {
    return false
  }
}

/** One DOM node as React, or `null` for one with nothing to show. */
function convert(node: Node, key: number): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent
  if (node.nodeType !== Node.ELEMENT_NODE) return null

  const element = node as Element
  const tag = element.tagName.toLowerCase()
  const children = [...element.childNodes].map(convert)

  // Not on the list: the element goes and its text stays, which is what the
  // API does. A `<script>`'s "text" is its source, so it is dropped whole —
  // the one tag whose contents are not words.
  if (!ALLOWED.has(tag)) {
    if (tag === 'script' || tag === 'style') return null
    return <span key={key}>{children}</span>
  }

  if (VOID_TAGS.has(tag)) return createElement(tag, { key })

  if (tag === 'a') {
    const href = element.getAttribute('href') ?? ''
    const title = element.getAttribute('title')
    // An unusable scheme loses the link and keeps the words, rather than
    // rendering an anchor a click would follow.
    if (!isSafeHref(href)) return <span key={key}>{children}</span>
    return (
      <a key={key} href={href} title={title ?? undefined} rel="noreferrer">
        {children}
      </a>
    )
  }

  // Every other allowed tag takes no attributes at all. That is stricter than
  // the API, which keeps none on these either — and it is what makes an
  // `onclick`, a `style` or a `srcset` impossible to write here by omission
  // rather than by a deny-list somebody has to keep current.
  return createElement(tag, { key }, ...children)
}

/**
 * Stored rich text, drawn as React elements against an allow-list.
 *
 * A walk rather than `dangerouslySetInnerHTML`, and the difference is the whole
 * point: there is no string of HTML anywhere in this path, so there is nothing
 * for a `<script>` or an `onerror=` to be smuggled through. The frame it draws
 * into cannot execute script either (design §5.4); this is the layer that makes
 * the preview *truthful*, and that one is what makes it safe.
 */
export function RichText({ html }: { html: string }): ReactNode {
  if (html === '') return null
  const parsed = new DOMParser().parseFromString(html, 'text/html')
  return <>{[...parsed.body.childNodes].map(convert)}</>
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test -w apps/dashboard -- preview/richtext`

Expected: PASS, six tests.

- [ ] **Step 5: Commit**

```bash
npm run format
git add apps/dashboard/src/lib/preview/richtext.tsx apps/dashboard/test/lib/preview/richtext.test.tsx
git commit -m "feat(dashboard): rich text drawn against an allow-list, never as HTML"
```

---

### Task 6: `render.tsx` — the renderer

The exhaustive switch. One function for a component, a block and a page alike.

**Files:**
- Create: `apps/dashboard/src/lib/preview/render.tsx`
- Test: `apps/dashboard/test/lib/preview/render.test.tsx`

**Interfaces:**
- Consumes: `rolesIn` (Task 3), `RichText` (Task 5), `FieldSpec`/`COMPONENT_KEY` from `@/lib/schema-form/field-spec`, `useAsset` from `@/api/hooks/assets`.
- Produces:
  - `type PreviewMode = 'placeholder' | 'content'`
  - `interface RenderedPreviewProps { fields: FieldSpec[]; body: Record<string, unknown>; mode: PreviewMode; slug: string }`
  - `RenderedPreview(props: RenderedPreviewProps): ReactNode`

- [ ] **Step 1: Write the failing tests**

```tsx
import { describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import { renderWithProviders } from '../../render'
import { RenderedPreview } from '@/lib/preview/render'
import type { FieldSpec } from '@/lib/schema-form/field-spec'
import { fx } from '../../msw/fixtures'

function field(over: Partial<FieldSpec> & Pick<FieldSpec, 'kind' | 'name'>): FieldSpec {
  return { label: over.name, required: false, translatable: true, ...over } as FieldSpec
}

function draw(fields: FieldSpec[], body: Record<string, unknown>) {
  return renderWithProviders(
    <RenderedPreview fields={fields} body={body} mode="content" slug={fx.project.slug} />,
  )
}

describe('RenderedPreview', () => {
  it('draws the first plain string as a heading', () => {
    draw([field({ kind: 'string', name: 'headline' })], { headline: 'Ship it' })
    expect(screen.getByRole('heading', { name: 'Ship it' })).toBeInTheDocument()
  })

  it('draws a link as a link', () => {
    draw([field({ kind: 'link', name: 'cta' })], {
      cta: { label: 'Buy now', href: 'https://example.com' },
    })
    expect(screen.getByRole('link', { name: 'Buy now' })).toHaveAttribute(
      'href',
      'https://example.com',
    )
  })

  it('marks a field the body has no value for', () => {
    // Design §5.3: a hero with no headline must look wrong, not look tight.
    draw([field({ kind: 'string', name: 'headline', label: 'Headline' })], {})
    expect(screen.getByText('Headline')).toBeInTheDocument()
    expect(screen.getByTestId('preview-empty-headline')).toBeInTheDocument()
  })

  it('draws nothing at all for a hidden field', () => {
    draw([field({ kind: 'string', name: 'internal', label: 'Internal', role: 'hidden' })], {
      internal: 'secret',
    })
    expect(screen.queryByText('secret')).toBeNull()
    expect(screen.queryByTestId('preview-empty-internal')).toBeNull()
  })

  it('goes into a group', () => {
    draw(
      [
        field({
          kind: 'group',
          name: 'seo',
          fields: [field({ kind: 'string', name: 'title' })] as never,
        }),
      ],
      { seo: { title: 'About us' } },
    )
    expect(screen.getByText('About us')).toBeInTheDocument()
  })

  it('draws each block of a list as its own component', () => {
    draw(
      [
        field({
          kind: 'blocks',
          name: 'blocks',
          blocks: [
            {
              component: 'hero',
              label: 'Hero',
              fields: [field({ kind: 'string', name: 'headline' })],
            },
            {
              component: 'cta',
              label: 'CTA',
              fields: [field({ kind: 'string', name: 'label' })],
            },
          ],
        }),
      ],
      {
        blocks: [
          { _component: 'hero', headline: 'First' },
          { _component: 'cta', label: 'Second' },
        ],
      },
    )
    expect(screen.getByText('First')).toBeInTheDocument()
    expect(screen.getByText('Second')).toBeInTheDocument()
  })

  it('says so for a block whose component the list no longer allows', () => {
    draw(
      [field({ kind: 'blocks', name: 'blocks', blocks: [] })],
      { blocks: [{ _component: 'ghost' }] },
    )
    expect(screen.getByText(/ghost/)).toBeInTheDocument()
  })

  it('draws a generated box for an asset in placeholder mode', () => {
    renderWithProviders(
      <RenderedPreview
        fields={[field({ kind: 'asset', name: 'art', media: 'image' })]}
        body={{}}
        mode="placeholder"
        slug={fx.project.slug}
      />,
    )
    // No request is made and nothing is broken: design §5.5.
    expect(screen.getByTestId('preview-placeholder-art')).toBeInTheDocument()
  })

  it('draws rich text through the allow-list', () => {
    draw([field({ kind: 'richtext', name: 'prose' })], {
      prose: '<p>Kept</p><script>window.__pwned = true</script>',
    })
    expect(screen.getByText('Kept')).toBeInTheDocument()
    expect(document.querySelector('script')).toBeNull()
  })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -w apps/dashboard -- preview/render`

Expected: FAIL — `Cannot find module '@/lib/preview/render'`.

- [ ] **Step 3: Write the implementation**

Create `apps/dashboard/src/lib/preview/render.tsx`. Every class name is prefixed `qp-` (quillet preview) and styled by `preview.css` in Task 7 — the frame has none of the dashboard's Tailwind, so these are the only styles the preview has.

```tsx
import type { ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { useAsset } from '@/api/hooks/assets'
import { isObject } from '@/lib/json-schema-problems'
import { COMPONENT_KEY, type FieldSpec } from '@/lib/schema-form/field-spec'
import { RichText } from './richtext'
import { rolesIn } from './roles'

/**
 * Where the body being drawn came from.
 *
 * `placeholder` is a component with no instance, filled by `placeholderBody`;
 * `content` is a real body. The renderer needs to know because two things
 * differ: an asset is a generated box rather than a request, and an absent
 * field is a marked gap rather than nothing (design §5.3, §5.5).
 */
export type PreviewMode = 'placeholder' | 'content'

export interface RenderedPreviewProps {
  fields: FieldSpec[]
  body: Record<string, unknown>
  mode: PreviewMode
  /** The project an asset is fetched from; unused in placeholder mode. */
  slug: string
}

/** How deep in the component tree a heading sits, which decides its level. */
type Depth = number

/** What a field with no value draws, so a missing one is visible (§5.3). */
function EmptyMark({ field }: { field: FieldSpec }) {
  return (
    <p className="qp-empty" data-testid={`preview-empty-${field.name}`}>
      {field.label}
    </p>
  )
}

/** A grey box standing in for an image nobody has chosen (§5.5). */
function PlaceholderBox({ field }: { field: FieldSpec }) {
  return (
    <div
      className="qp-media qp-media-placeholder"
      data-testid={`preview-placeholder-${field.name}`}
      role="img"
      aria-label={`${field.label} placeholder`}
    />
  )
}

/**
 * A real asset, fetched by id.
 *
 * A component of its own so the hook is called once per asset rather than in a
 * loop — which is the rule React has, and also the shape that lets one missing
 * asset draw as a gap without the rest of the page waiting on it.
 */
function AssetMark({ slug, id, field }: { slug: string; id: string; field: FieldSpec }) {
  const asset = useAsset(slug, id)
  if (asset.data === undefined) return <div className="qp-media qp-media-loading" />
  return <img className="qp-media" src={asset.data.url} alt={asset.data.alt ?? field.label} />
}

/** The value at a field, or `undefined` where the body says nothing. */
function valueAt(body: Record<string, unknown>, name: string): unknown {
  const value = body[name]
  return value === null || value === '' ? undefined : value
}

/** One field, drawn as its role says (§5.2). */
function Field({
  field,
  role,
  body,
  mode,
  slug,
  depth,
}: {
  field: FieldSpec
  role: string | null
  body: Record<string, unknown>
  mode: PreviewMode
  slug: string
  depth: Depth
}): ReactNode {
  if (role === 'hidden') return null

  // Structure first: these go *into* something rather than drawing a value.
  if (field.kind === 'group' || field.kind === 'component') {
    const inner = valueAt(body, field.name)
    return (
      <section className="qp-group">
        <Fields
          fields={field.fields}
          body={isObject(inner) ? inner : {}}
          mode={mode}
          slug={slug}
          depth={depth + 1}
        />
      </section>
    )
  }

  if (field.kind === 'blocks') {
    const items = valueAt(body, field.name)
    if (!Array.isArray(items)) return mode === 'content' ? <EmptyMark field={field} /> : null
    return (
      <div className="qp-blocks">
        {items.map((item, index) => {
          const named = isObject(item) ? item[COMPONENT_KEY] : undefined
          const block = field.blocks.find((entry) => entry.component === named)
          if (block === undefined) {
            return (
              <section className="qp-block qp-block-unknown" key={index}>
                <p className="qp-empty">
                  {typeof named === 'string'
                    ? `A ${named} block, which this list no longer allows.`
                    : 'A block that does not say which component it is.'}
                </p>
              </section>
            )
          }
          return (
            <section className="qp-block" key={index} data-block={String(index)}>
              <Fields
                fields={block.fields}
                body={isObject(item) ? item : {}}
                mode={mode}
                slug={slug}
                depth={depth + 1}
              />
            </section>
          )
        })}
      </div>
    )
  }

  if (field.kind === 'ref') {
    const value = valueAt(body, field.name)
    const key = isObject(value) && typeof value.$ref === 'string' ? value.$ref : null
    return (
      <p className="qp-ref">{key === null ? field.label : `→ ${key}`}</p>
    )
  }

  if (field.kind === 'asset') {
    if (mode === 'placeholder') return <PlaceholderBox field={field} />
    const value = valueAt(body, field.name)
    const id = isObject(value) && typeof value.$asset === 'string' ? value.$asset : null
    if (id === null) return <EmptyMark field={field} />
    return <AssetMark slug={slug} id={id} field={field} />
  }

  const value = valueAt(body, field.name)
  if (value === undefined) return mode === 'content' ? <EmptyMark field={field} /> : null

  if (field.kind === 'richtext') return <div className="qp-prose"><RichText html={String(value)} /></div>
  if (field.kind === 'code') return <pre className="qp-code"><code>{String(value)}</code></pre>
  if (field.kind === 'link') {
    const label = isObject(value) && typeof value.label === 'string' ? value.label : 'Learn more'
    const href = isObject(value) && typeof value.href === 'string' ? value.href : undefined
    return (
      <p className="qp-actions">
        <a className="qp-action" href={href}>{label}</a>
      </p>
    )
  }
  if (field.kind === 'array') {
    const items = Array.isArray(value) ? value : []
    return (
      <ul className="qp-chips">
        {items.map((item, index) => <li key={index}>{String(item)}</li>)}
      </ul>
    )
  }
  if (field.kind === 'boolean') {
    return <p className="qp-meta"><span className="qp-pill">{field.label}</span></p>
  }

  const text = String(value)
  switch (role) {
    case 'heading':
      // `h1` only at the very top: a block's heading is a heading *within* a
      // page, and a document with six `h1`s is one no screen reader can outline.
      return depth === 0 ? <h1 className="qp-h1">{text}</h1> : <h2 className="qp-h2">{text}</h2>
    case 'eyebrow':
      return <p className="qp-eyebrow">{text}</p>
    case 'action':
      return <p className="qp-actions"><a className="qp-action" href={text}>{text}</a></p>
    case 'meta':
      return <p className="qp-meta">{text}</p>
    default:
      // Markdown is the one widget whose body is not the text it stores.
      if (field.kind === 'string' && field.widget === 'markdown') {
        return (
          <div className="qp-prose">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
          </div>
        )
      }
      return <p className="qp-body">{text}</p>
  }
}

/** Every field of one object, in the order the form draws them. */
function Fields({
  fields,
  body,
  mode,
  slug,
  depth,
}: {
  fields: FieldSpec[]
  body: Record<string, unknown>
  mode: PreviewMode
  slug: string
  depth: Depth
}): ReactNode {
  return (
    <>
      {rolesIn(fields).map(({ field, role }) => (
        <Field
          key={field.name}
          field={field}
          role={role}
          body={body}
          mode={mode}
          slug={slug}
          depth={depth}
        />
      ))}
    </>
  )
}

/**
 * A component's body, drawn as a page would show it.
 *
 * One function for a component, a block and a page alike: a page is a component
 * whose blocks are components, and the recursion is the whole of the difference
 * between them. Nothing here knows what a page is.
 */
export function RenderedPreview({ fields, body, mode, slug }: RenderedPreviewProps): ReactNode {
  return (
    <article className="qp-root">
      <Fields fields={fields} body={body} mode={mode} slug={slug} depth={0} />
    </article>
  )
}
```

- [ ] **Step 4: Check `useAsset`'s answer shape**

Before running, open `apps/dashboard/src/api/hooks/assets.ts:112` and confirm `useAsset(slug, id)`'s data carries `url` and `alt`. If the field is named differently — check `apps/dashboard/src/components/media/asset-preview.tsx`, which already draws one — use the name that file uses. **Do not invent a field.** If the hook needs an `{ enabled }` third argument to avoid firing on an empty id, pass it.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm test -w apps/dashboard -- preview/render`

Expected: PASS, nine tests.

- [ ] **Step 6: Commit**

```bash
npm run format
git add apps/dashboard/src/lib/preview/render.tsx apps/dashboard/test/lib/preview/render.test.tsx
git commit -m "feat(dashboard): draw a component's body as a page would show it"
```

---

### Task 7: `frame.tsx` and `preview.css` — the isolated frame

**Files:**
- Create: `apps/dashboard/src/lib/preview/frame.tsx`
- Create: `apps/dashboard/src/lib/preview/preview.css`
- Test: `apps/dashboard/test/lib/preview/frame.test.tsx`

**Interfaces:**
- Consumes: nothing from Tasks 3–6 — the frame takes children and knows nothing about fields.
- Produces:
  - `PREVIEW_WIDTHS: readonly { value: PreviewWidth; label: string; px: number | null }[]`
  - `type PreviewWidth = 'desktop' | 'tablet' | 'phone'`
  - `PreviewFrame({ width, children }: { width: PreviewWidth; children: ReactNode }): ReactNode`

- [ ] **Step 1: Write the failing tests**

```tsx
import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import { render } from '@testing-library/react'
import { PreviewFrame } from '@/lib/preview/frame'

describe('PreviewFrame', () => {
  it('is a labelled frame that cannot run script', () => {
    render(<PreviewFrame width="desktop">{null}</PreviewFrame>)
    const frame = screen.getByTitle('Preview') as HTMLIFrameElement
    // The security decision of design §5.4, asserted rather than assumed: a
    // regression here is silent, and it is what lets an unsanitised draft be
    // drawn at all.
    expect(frame.getAttribute('sandbox')).toBe('allow-same-origin')
    expect(frame.getAttribute('sandbox')).not.toContain('allow-scripts')
  })

  it('portals its children into the frame', async () => {
    render(
      <PreviewFrame width="desktop">
        <p>Inside</p>
      </PreviewFrame>,
    )
    const frame = screen.getByTitle('Preview') as HTMLIFrameElement
    await waitFor(() => {
      expect(frame.contentDocument?.body.textContent).toContain('Inside')
    })
  })

  it('narrows the frame for a phone', () => {
    render(<PreviewFrame width="phone">{null}</PreviewFrame>)
    const frame = screen.getByTitle('Preview') as HTMLIFrameElement
    expect(frame.style.width).toBe('390px')
  })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -w apps/dashboard -- preview/frame`

Expected: FAIL — `Cannot find module '@/lib/preview/frame'`.

- [ ] **Step 3: Write the stylesheet**

Create `apps/dashboard/src/lib/preview/preview.css`. Import it with Vite's `?raw` suffix in the next step, so it arrives as a string to inject rather than as a stylesheet on the dashboard.

```css
/*
 * The preview's whole stylesheet.
 *
 * The frame has none of the dashboard's Tailwind — that is the point of it —
 * so everything the preview looks like is here. Deliberately plain: it stands
 * in for somebody's site, and a preview with opinions of its own would be
 * showing them their content wearing our design.
 */
:root {
  color-scheme: light;
  --qp-ink: #18181b;
  --qp-muted: #71717a;
  --qp-line: #e4e4e7;
  --qp-ghost: #f4f4f5;
  --qp-accent: #2563eb;
}

* { box-sizing: border-box; }

body {
  margin: 0;
  padding: 2rem 1.5rem;
  font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  line-height: 1.6;
  color: var(--qp-ink);
  background: #fff;
}

.qp-root { max-width: 48rem; margin: 0 auto; }

.qp-h1 { font-size: 2.5rem; line-height: 1.15; margin: 0 0 0.5rem; letter-spacing: -0.02em; }
.qp-h2 { font-size: 1.75rem; line-height: 1.2; margin: 0 0 0.5rem; letter-spacing: -0.01em; }
.qp-eyebrow {
  font-size: 0.75rem; letter-spacing: 0.08em; text-transform: uppercase;
  color: var(--qp-muted); margin: 0 0 0.25rem;
}
.qp-body { margin: 0 0 1rem; }
.qp-meta { font-size: 0.875rem; color: var(--qp-muted); margin: 0 0 0.5rem; }
.qp-prose > :first-child { margin-top: 0; }

.qp-pill {
  display: inline-block; padding: 0.125rem 0.5rem; border-radius: 999px;
  background: var(--qp-ghost); font-size: 0.75rem;
}
.qp-chips { display: flex; flex-wrap: wrap; gap: 0.375rem; list-style: none; padding: 0; margin: 0 0 1rem; }
.qp-chips li { padding: 0.125rem 0.5rem; border-radius: 999px; background: var(--qp-ghost); font-size: 0.75rem; }

.qp-actions { margin: 0 0 1.5rem; }
.qp-action {
  display: inline-block; padding: 0.625rem 1.25rem; border-radius: 0.5rem;
  background: var(--qp-accent); color: #fff; text-decoration: none; font-weight: 500;
}

.qp-media { display: block; width: 100%; border-radius: 0.75rem; margin: 0 0 1.5rem; }
.qp-media-placeholder,
.qp-media-loading {
  aspect-ratio: 16 / 9;
  background:
    repeating-linear-gradient(45deg, var(--qp-ghost) 0 12px, #fff 12px 24px);
  border: 1px solid var(--qp-line);
}

.qp-group { margin: 0 0 1.5rem; }
.qp-blocks { display: flex; flex-direction: column; gap: 3rem; }
.qp-block { scroll-margin-top: 1rem; }
.qp-block-unknown { border: 1px dashed var(--qp-line); border-radius: 0.75rem; padding: 1rem; }

.qp-ref { font-size: 0.875rem; color: var(--qp-muted); margin: 0 0 1rem; }
.qp-code {
  background: var(--qp-ghost); padding: 1rem; border-radius: 0.5rem;
  overflow-x: auto; font-size: 0.8125rem; margin: 0 0 1rem;
}

/* A field the body says nothing for — visible on purpose (design §5.3). */
.qp-empty {
  border: 1px dashed var(--qp-line); border-radius: 0.5rem;
  padding: 0.5rem 0.75rem; color: var(--qp-muted);
  font-size: 0.8125rem; margin: 0 0 1rem;
}

@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
    --qp-ink: #fafafa;
    --qp-muted: #a1a1aa;
    --qp-line: #3f3f46;
    --qp-ghost: #27272a;
  }
  body { background: #09090b; }
  .qp-media-placeholder,
  .qp-media-loading {
    background: repeating-linear-gradient(45deg, var(--qp-ghost) 0 12px, #18181b 12px 24px);
  }
}
```

- [ ] **Step 4: Write the frame**

Create `apps/dashboard/src/lib/preview/frame.tsx`:

```tsx
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import previewCss from './preview.css?raw'

/** The three widths the preview offers, and how wide each one is. */
export type PreviewWidth = 'desktop' | 'tablet' | 'phone'

/**
 * `null` for desktop: it takes whatever room the pane has, which is the honest
 * answer for "the widest this will be drawn". The other two are the widths the
 * devices themselves report, not round numbers.
 */
export const PREVIEW_WIDTHS: readonly { value: PreviewWidth; label: string; px: number | null }[] =
  [
    { value: 'desktop', label: 'Desktop', px: null },
    { value: 'tablet', label: 'Tablet', px: 768 },
    { value: 'phone', label: 'Phone', px: 390 },
  ]

/**
 * An isolated document to draw a preview in (design §5.4).
 *
 * Three things the dashboard's own DOM cannot give: no Tailwind reaching in, a
 * width toggle that real media queries answer, and — the one that matters — a
 * document that **cannot execute script**. `sandbox="allow-same-origin"` with
 * no `allow-scripts` is what makes it safe to draw rich text from a draft the
 * API has never sanitised: an injected `<script>` or `onerror=` is inert.
 *
 * The parent's React still drives it, because a portal renders from the
 * parent's tree into the child's DOM and the code doing the rendering runs out
 * here, in a document that is not sandboxed.
 */
export function PreviewFrame({
  width,
  children,
}: {
  width: PreviewWidth
  children: ReactNode
}): ReactNode {
  const ref = useRef<HTMLIFrameElement>(null)
  const [body, setBody] = useState<HTMLElement | null>(null)

  useEffect(() => {
    const doc = ref.current?.contentDocument
    if (doc === null || doc === undefined) return
    // Injected rather than linked: a `<link>` would be a request the sandbox
    // has to be allowed to make, and the stylesheet is small enough that one
    // string is cheaper than one round trip.
    if (doc.getElementById('qp-style') === null) {
      const style = doc.createElement('style')
      style.id = 'qp-style'
      style.textContent = previewCss
      doc.head.append(style)
    }
    setBody(doc.body)
  }, [])

  const px = PREVIEW_WIDTHS.find((entry) => entry.value === width)?.px ?? null

  return (
    <div className="flex min-h-0 flex-1 justify-center overflow-auto bg-muted/30 p-4">
      <iframe
        ref={ref}
        title="Preview"
        sandbox="allow-same-origin"
        className="h-full min-h-0 rounded-lg border bg-background shadow-sm"
        style={{ width: px === null ? '100%' : `${px}px` }}
      />
      {body === null ? null : createPortal(children, body)}
    </div>
  )
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm test -w apps/dashboard -- preview/frame`

Expected: PASS, three tests.

If the portal test fails in jsdom because `contentDocument` is null until load, add an `onLoad` handler that re-runs the same effect body, and keep the effect for the already-loaded case. Do **not** reach for `allow-scripts` to fix it — see Task 2.

- [ ] **Step 6: Commit**

```bash
npm run format
git add apps/dashboard/src/lib/preview/frame.tsx apps/dashboard/src/lib/preview/preview.css apps/dashboard/test/lib/preview/frame.test.tsx
git commit -m "feat(dashboard): an isolated frame the preview cannot escape"
```

---

### Task 8: The builder's Preview tab

The first surface. Everything before it is a library nothing calls.

**Files:**
- Modify: `apps/dashboard/src/components/builder/use-builder-draft.ts:28` (the tab union), `:37-49` (panels and tabs), `:271` (the force)
- Modify: `apps/dashboard/src/components/builder/component-builder.tsx` (the panel)
- Modify: `apps/dashboard/src/routes/_app/p.$project/components/$name.tsx:32` (the search enum)
- Create: `apps/dashboard/src/components/builder/preview-tab.tsx`
- Test: `apps/dashboard/test/builder/preview-tab.test.tsx`

**Interfaces:**
- Consumes: `RenderedPreview` (Task 6), `PreviewFrame`/`PREVIEW_WIDTHS` (Task 7), `placeholderBody` (Task 4), `analyseSchema` from `@/lib/schema-form/simple-schema`.
- Produces: `BuilderTab` gains `'preview'`.

- [ ] **Step 1: Write the failing tests**

```tsx
import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
import { fx } from '../msw/fixtures'

/** The component page, at whichever tab the URL asks for. */
function open(name: string, tab?: string) {
  const query = tab === undefined ? '' : `?tab=${tab}`
  return renderRoute(`/p/${fx.project.slug}/components/${name}${query}`)
}

describe('the Preview tab', () => {
  it('is offered beside Builder, JSON and Instances', async () => {
    await open('hero')
    expect(await screen.findByRole('tab', { name: 'Preview' })).toBeInTheDocument()
  })

  it('lands there directly from the URL', async () => {
    await open('hero', 'preview')
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: 'Preview' })).toHaveAttribute(
        'aria-selected',
        'true',
      )
    })
  })

  it('draws placeholder content by default', async () => {
    await open('hero', 'preview')
    const frame = (await screen.findByTitle('Preview')) as HTMLIFrameElement
    await waitFor(() => {
      // `hero`'s first plain string is its heading, filled from its label.
      expect(frame.contentDocument?.body.textContent).not.toBe('')
    })
    expect(screen.getByRole('combobox', { name: 'Preview data' })).toHaveTextContent('Placeholder')
  })

  it('offers the component instances as preview data', async () => {
    await open('hero', 'preview')
    await userEvent.click(await screen.findByRole('combobox', { name: 'Preview data' }))
    expect(await screen.findByRole('option', { name: /Placeholder/ })).toBeInTheDocument()
  })

  it('offers a width for each device', async () => {
    await open('hero', 'preview')
    expect(await screen.findByRole('radio', { name: 'Phone' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Tablet' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Desktop' })).toBeInTheDocument()
  })

  it('is blocked while the draft will not parse, as the Builder tab is', async () => {
    // Design §7.1: Preview is a view of the draft, so the rule that already
    // exists for a draft that will not parse applies to it unchanged.
    await open('hero', 'json')
    const editor = await screen.findByRole('textbox')
    await userEvent.clear(editor)
    await userEvent.type(editor, '{{ not json')
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: 'Preview' })).toBeDisabled()
    })
  })
})
```

Adjust the fixture name `hero` to a component the MSW fixtures actually define — check `apps/dashboard/test/msw/fixtures.ts` and use one with at least one string field. Do not add a fixture unless none fits.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -w apps/dashboard -- preview-tab`

Expected: FAIL — there is no Preview tab.

- [ ] **Step 3: Add the tab to the draft hook**

In `apps/dashboard/src/components/builder/use-builder-draft.ts`:

```ts
export type BuilderTab = 'builder' | 'json' | 'preview' | 'instances'
```

```ts
export const BUILDER_PANELS: Record<BuilderTab, string> = {
  builder: 'component-builder',
  json: 'component-json',
  preview: 'component-preview',
  instances: 'component-instances',
}

export const BUILDER_TABS: readonly { value: BuilderTab; label: string }[] = [
  { value: 'builder', label: 'Builder' },
  { value: 'json', label: 'JSON' },
  { value: 'preview', label: 'Preview' },
  { value: 'instances', label: 'Instances' },
]
```

Extend the force at line 271 so Preview falls back the way Builder does, and rewrite the comment above it — it currently says the force is "between Builder and JSON only", which stops being true here:

```ts
  // The force covers the two tabs that are views of the draft: a preview of a
  // schema that will not parse has nothing to draw, exactly as the builder has
  // nothing to populate. Instances is not a view of the draft and is left
  // alone — being unable to reach it because the schema text is mid-edit would
  // be a new dead end in place of the old one.
  const tab: BuilderTab =
    blocked !== null && (chosen === 'builder' || chosen === 'preview') ? 'json' : chosen
```

In `chooseTab`, handle `'preview'` beside `'instances'` — it is entered without converting anything, because it reads whichever source is authoritative rather than holding state of its own:

```ts
      if (next === 'preview' || next === 'instances') {
        // Neither is somewhere to land by default on a screen whose point is
        // the fields, so neither is remembered. Preview reads the draft through
        // whichever source is authoritative, so there is nothing to serialise.
        setChosen(next)
        return
      }
```

Delete the old `if (next === 'instances') { … }` block that this replaces.

- [ ] **Step 4: Let the URL name it**

In `apps/dashboard/src/routes/_app/p.$project/components/$name.tsx`:

```ts
  tab: z.enum(['builder', 'json', 'preview', 'instances']).optional(),
```

- [ ] **Step 5: Write the panel**

Create `apps/dashboard/src/components/builder/preview-tab.tsx`:

```tsx
import { useMemo, useState } from 'react'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { PreviewFrame, PREVIEW_WIDTHS, type PreviewWidth } from '@/lib/preview/frame'
import { placeholderBody } from '@/lib/preview/placeholder'
import { RenderedPreview } from '@/lib/preview/render'
import { analyseSchema } from '@/lib/schema-form/simple-schema'

/** What the preview is drawn from: synthetic content, or one instance. */
const PLACEHOLDER = '__placeholder__'

export interface PreviewTabProps {
  /** The draft schema as it stands, whichever tab is authoritative. */
  schema: unknown
  /** The embedded components the analysis resolves `$ref`s against. */
  refs: Record<string, unknown>
  slug: string
  /** One entry per instance: its key, and the body to draw. */
  instances: { key: string; label: string; body: Record<string, unknown> }[]
}

/**
 * The component, drawn as a page would show it (design §7.1).
 *
 * Reads the draft rather than the saved schema, so adding or reordering a field
 * redraws it. That is the tab's value: the alternative is saving, navigating to
 * an instance, and looking.
 */
export function PreviewTab({ schema, refs, slug, instances }: PreviewTabProps) {
  const [source, setSource] = useState<string>(PLACEHOLDER)
  const [width, setWidth] = useState<PreviewWidth>('desktop')

  const analysis = useMemo(() => analyseSchema(schema, refs), [schema, refs])
  const fields = analysis.simple === true ? analysis.fields : []

  const chosen = instances.find((instance) => instance.key === source)
  const body = useMemo(
    () => (chosen === undefined ? placeholderBody(fields) : chosen.body),
    [chosen, fields],
  )

  if (analysis.simple === false) {
    return (
      <p className="text-muted-foreground text-sm">
        {analysis.reason} The preview draws the fields a form can hold, so there is nothing to
        show for this one.
      </p>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-2">
          <Label htmlFor="preview-data">Preview data</Label>
          <Select value={source} onValueChange={setSource}>
            <SelectTrigger id="preview-data" className="w-56" aria-label="Preview data">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={PLACEHOLDER}>Placeholder</SelectItem>
              {instances.map((instance) => (
                <SelectItem key={instance.key} value={instance.key}>
                  {instance.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <ToggleGroup
          type="single"
          value={width}
          onValueChange={(next) => next !== '' && setWidth(next as PreviewWidth)}
          aria-label="Preview width"
        >
          {PREVIEW_WIDTHS.map((entry) => (
            <ToggleGroupItem key={entry.value} value={entry.value} aria-label={entry.label}>
              {entry.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <PreviewFrame width={width}>
        <RenderedPreview
          fields={fields}
          body={body}
          mode={chosen === undefined ? 'placeholder' : 'content'}
          slug={slug}
        />
      </PreviewFrame>
    </div>
  )
}
```

Check that `ToggleGroup` and `Select` exist under `apps/dashboard/src/components/ui/` before importing them; if `ToggleGroup` is absent, use the same `Tabs`-style control `BuilderTabs` uses in `component-builder.tsx` rather than adding a UI primitive.

- [ ] **Step 6: Mount the panel**

In `apps/dashboard/src/components/builder/component-builder.tsx`, add a panel beside the existing three, following the exact shape of the `instances` panel at `:287-294`:

```tsx
      <div
        id={BUILDER_PANELS.preview}
        role="tabpanel"
        hidden={tab !== 'preview'}
        className={tab === 'preview' ? 'flex min-h-0 flex-1 flex-col' : undefined}
      >
        {tab === 'preview' ? (
          <PreviewTab
            schema={draft.source === 'model' ? emitSchema(draft.component) : draft.parsed}
            refs={schemas.data ?? {}}
            slug={slug}
            instances={[]}
          />
        ) : null}
      </div>
```

Match the prop names to what `component-builder.tsx` actually has in scope — read `:222-300` and use the same `draft`, `schemas` and `slug` identifiers it already uses. If the draft does not expose a parsed body for the text source, derive it the way `blocked` does at `use-builder-draft.ts:256-266`.

`instances={[]}` ships the picker empty for now; Step 7 fills it.

- [ ] **Step 7: Fill the instance picker**

The Instances tab already lists a component's instances — read `apps/dashboard/src/components/components/instances-list.tsx` and reuse the hook it calls rather than writing a second listing. Map each row to `{ key, label: row.preview ?? row.title ?? row.key, body }`, where `body` is that instance's current body. If the listing carries no bodies, fetch the chosen one only — a picker that fetched every instance's body to fill a dropdown would be the fan-out `preview` exists to avoid.

- [ ] **Step 8: Run the tests to verify they pass**

Run: `npm test -w apps/dashboard -- preview-tab`

Expected: PASS, six tests.

- [ ] **Step 9: Run the whole builder surface**

Run: `npm test -w apps/dashboard -- builder`

Expected: PASS. `BuilderTab` gained a member, so any exhaustive switch over it now fails to compile — that is the union doing its job, and each site needs a `preview` branch.

- [ ] **Step 10: Run everything**

Run: `npm test -w apps/dashboard && npm run lint && npm run build`

Expected: PASS. Report any suite you cannot run as unrun.

- [ ] **Step 11: Commit**

```bash
npm run format
git add apps/dashboard/src/components/builder/ apps/dashboard/src/routes/_app/p.\$project/components/\$name.tsx apps/dashboard/test/builder/
git commit -m "feat(dashboard): a component can be looked at, not only described"
```

---

### Task 9: The browser flow

One Playwright flow, as `references.spec.ts` requires of every new screen.

**Files:**
- Create: `apps/dashboard/e2e/preview.spec.ts`

- [ ] **Step 1: Write the flow**

Model it on an existing spec — read `apps/dashboard/e2e/references.spec.ts` for the fixture helpers, the `axeIsClean` helper and `expectToFit`, and reuse them rather than writing new ones.

The flow: sign in, open a component, press **Preview**, assert the frame draws its placeholder heading, switch **Preview data** to an instance and assert the instance's text appears, press **Phone** and assert the frame narrows. Then `axeIsClean` and `expectToFit` at 1024.

- [ ] **Step 2: Run it**

Run: `npm run e2e -w apps/dashboard -- preview`

This needs an API and a dashboard running. From a worktree, give them ports and scratch databases of your own — never the main checkout's 3000, 5173, 27017, 6381 and 9002.

- [ ] **Step 3: If you cannot run it, say so**

A worktree that cannot hold the ports reports the suite as **unrun**. Do not mark this task done on a suite that did not execute, and do not delete the spec to make the run green.

- [ ] **Step 4: Commit**

```bash
npm run format
git add apps/dashboard/e2e/preview.spec.ts
git commit -m "test(dashboard): a browser flow for the component preview"
```

---

## Done when

- [ ] `npm test -w apps/dashboard` passes; `npm run lint` passes; `npm run build` passes.
- [ ] The Playwright flow passes, **or** is reported as unrun with the reason.
- [ ] A component with no instances shows a filled preview at `?tab=preview`.
- [ ] A schema carrying `x-quillet.role` still opens as a **form** — the Task 1 regression, and the one most worth checking by hand.
- [ ] The preview frame's `sandbox` is `allow-same-origin` and nothing else.
- [ ] No dependency was added to `apps/dashboard/package.json`.

## What this plan deliberately does not do

Spec §3.5, §6, §7.2, §7.3 and §7.4 — Pages as a content kind, the SEO cards, the page editor's live pane, the sidebar section, New ▾ and the seeded page component — are the next plan. **Nothing here knows what a page is**, and `grep -ri "page" apps/dashboard/src/lib/preview/` should turn up nothing but the word in a comment. If a task here finds itself reading `x-quillet.page`, it has taken work from the plan after this one.
