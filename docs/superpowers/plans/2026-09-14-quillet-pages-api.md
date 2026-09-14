# Quillet Pages — API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Teach the API two `x-quillet` keywords — `page` and `role` — and report `page` on the schema listing, so the dashboard can tell a page component from a listing row with no extra request.

**Architecture:** Both keywords are messages to the dashboard, exactly as `singleton` and `label` already are: they constrain no body, generate no type, and change no validation of any content. The work is therefore the shape gate (`x-quillet.ts`), the placement and fit rules (`meta-validation.ts`), one reader that mirrors `isSingletonSchema` (`pages.ts`), and one boolean on `SchemaSummary`. No new collection, no new route, no new delivery path, no migration.

**Tech Stack:** NestJS, Mongoose, Zod (the keyword gate and the view schemas), Ajv (the meta-schema), Jest.

**Spec:** `docs/superpowers/specs/2026-09-14-quillet-pages-design.md` — read §3.2, §3.3 and §4 before starting. The plan argues from the spec; where the two disagree, the spec wins and the plan is wrong.

## Global Constraints

- **Node 26**, pinned in `.nvmrc`. `nvm use` before anything.
- **`docker compose up -d` must be running** for `npm test`: the suite boots an in-memory Mongo per worker but uses the **real Redis** from `docker-compose.yml`, published on **6381**.
- **Two suite runs must not share one Redis.** Running from a worktree, pass `TEST_REDIS_URL` pointing at a Redis of your own, or at least a different database number. Sharing one produces spurious `401`s and `429`s in suites unrelated to either run.
- **British spelling** in prose and comments: `sanitise`, `behaviour`, `honours`.
- **No new dependency** is added by this plan.
- **Every exported constant carries a doc comment saying why**, not what. Match the density of the file you are editing — `x-quillet.ts` and `meta-validation.ts` are heavily commented, and a bare export in either will read as unfinished.
- **Messages are contract.** The exact sentences below are asserted in tests and read by a person with the schema open. Copy them verbatim.
- **Run `npm run format` before each commit**; `npm run lint` runs prettier in check mode and will fail the build on an unformatted file.

---

### Task 1: The keyword shapes — `page` and `role`

Teaches the gate that the two keywords exist and what values they may hold. Placement (`page` at the root, `role` on a field) is Task 2; this task is only "is this a value the keyword may carry at all".

**Files:**
- Modify: `apps/api/src/schemas/x-quillet.ts`
- Test: `apps/api/test/meta-validation.spec.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces:
  - `ROLES: readonly Role[]` — the eight role names, exported from `x-quillet.ts`.
  - `type Role = (typeof ROLES)[number]`.
  - `ROLE_CHOICES: string` — the sentence a bad `role` is told.
  - `xQuilletSchema` accepts `page?: true` and `role?: Role`.

- [ ] **Step 1: Write the failing tests**

Add to `apps/api/test/meta-validation.spec.ts`, inside the existing `describe('the component settings', …)` block. Add `PAGE_IS_ROOT` and `ROLE_CHOICES` to the import list at the top of the file (`PAGE_IS_ROOT` is used in Task 2; importing it now keeps the import block edited once).

```ts
  it('accepts a page component with roles on its fields', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        title: 'Landing page',
        properties: {
          headline: { type: 'string', 'x-quillet': { role: 'heading' } },
          blurb: { type: 'string', 'x-quillet': { widget: 'textarea', role: 'body' } },
        },
        'x-quillet': { page: true, order: ['headline', 'blurb'] },
      }),
    ).toBeNull()
  })

  it('takes only `true` for page', () => {
    for (const page of [false, 'yes']) {
      expect(
        validateSchemaDocument({
          type: 'object',
          properties: { headline: { type: 'string' } },
          'x-quillet': { order: ['headline'], page },
        }),
      ).toEqual({ 'content.x-quillet.page': 'Leave page out unless it is true.' })
    }
  })

  it('names the roles it knows', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { headline: { type: 'string', 'x-quillet': { role: 'title' } } },
        'x-quillet': { order: ['headline'] },
      }),
    ).toEqual({ 'content.properties.headline.x-quillet.role': ROLE_CHOICES })
  })
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -w apps/api -- meta-validation`

Expected: FAIL. The first two fail because `xQuilletSchema` is `.strict()` and has never heard of `page` — the message will be about an unrecognised key. The third fails on `role` for the same reason, and on `ROLE_CHOICES` not being exported.

- [ ] **Step 3: Add the role vocabulary**

In `apps/api/src/schemas/x-quillet.ts`, after the `CODE_LANGUAGES` / `CodeLanguage` block and before `ACCEPT_PATTERN`:

```ts
/**
 * What a field is *for*, as distinct from what it holds.
 *
 * A widget says which control edits a value; a role says what the value means
 * on the page it ends up on — and the preview is the only thing that reads it.
 * Two keywords rather than one because they are genuinely independent: a
 * `textarea` may be a body or an eyebrow, and an `image` may be the hero or a
 * logo in the corner.
 *
 * Every role is optional and every one has an inferred default (design §5.2),
 * so a schema that names none still previews. The keyword exists for the cases
 * inference gets wrong, which is why it ships with the inference rather than
 * after somebody complains about it.
 *
 * `hidden` is the one with no inferred counterpart: nothing is hidden by
 * default, and the keyword is the only way to say a field is not part of the
 * rendered page.
 *
 * Lives here beside `WIDGETS` and for the same reason: the gate below and the
 * dashboard's renderer read one list, and a list in two places is how a role
 * gets stored that nothing knows how to draw.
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

/** What a `role` outside the list is told. */
export const ROLE_CHOICES = `Choose one of: ${ROLES.join(', ')}.`
```

- [ ] **Step 4: Add both keywords to the Zod gate**

In the same file, inside `xQuilletSchema`'s object literal, immediately after the `singleton` entry:

```ts
    // A shape rather than a rule: `page: true` says this component describes a
    // page, which decides what the dashboard offers for it and nothing about
    // any body. Only `true` is meaningful, for the reason `singleton` gives —
    // a component that is not a page does not carry the key.
    page: z.literal(true, 'Leave page out unless it is true.').optional(),
    // Read by the preview and by nothing else: it constrains no data and
    // appears in no generated type, exactly as `label` and `help` do not.
    role: z.enum(ROLES, ROLE_CHOICES).optional(),
```

- [ ] **Step 5: Add both keywords to the Ajv meta-schema**

In the same file, inside `xQuilletKeyword.metaSchema.properties`, immediately after the `singleton` entry:

```ts
      page: { const: true },
      role: { enum: [...ROLES] },
```

This is not optional tidiness. `additionalProperties: false` on that meta-schema means a schema carrying `x-quillet.page` fails to *compile* without it, and the failure surfaces as a compile error on the schema rather than as the sentence Step 4 wrote.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npm test -w apps/api -- meta-validation`

Expected: PASS, all three new tests and every existing one.

- [ ] **Step 7: Commit**

```bash
npm run format
git add apps/api/src/schemas/x-quillet.ts apps/api/test/meta-validation.spec.ts
git commit -m "feat(api): x-quillet learns page and role"
```

---

### Task 2: Placement and fit

`page` belongs to the root and `role` to a field, and a role has to fit the field it is written on. Both are cross-keyword rules, which is why they live in `meta-validation.ts` and not in the Zod shape.

**Files:**
- Modify: `apps/api/src/schemas/meta-validation.ts`
- Test: `apps/api/test/meta-validation.spec.ts`

**Interfaces:**
- Consumes: `ROLES`, `Role`, `ROLE_CHOICES` from Task 1.
- Produces:
  - `PAGE_IS_ROOT: string`
  - `ROLE_IS_FIELD: string`
  - `roleNeedsText(role: string): string`
  - `ROLE_MEDIA_NEEDS_FILE: string`
  - `ROLE_ACTION_NEEDS_LINK: string`
  - `ROLE_SEO_NEEDS_GROUP: string`

- [ ] **Step 1: Write the failing tests**

Add to `apps/api/test/meta-validation.spec.ts` in the same `describe` block as Task 1's tests. Extend the import list with `ROLE_IS_FIELD`, `roleNeedsText`, `ROLE_MEDIA_NEEDS_FILE`, `ROLE_ACTION_NEEDS_LINK` and `ROLE_SEO_NEEDS_GROUP` (`PAGE_IS_ROOT` was imported in Task 1).

```ts
  it('keeps page at the root', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { headline: { type: 'string', 'x-quillet': { page: true } } },
        'x-quillet': { order: ['headline'] },
      }),
    ).toEqual({ 'content.properties.headline.x-quillet.page': PAGE_IS_ROOT })
  })

  it('keeps role off the root', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { headline: { type: 'string' } },
        'x-quillet': { order: ['headline'], role: 'heading' },
      }),
    ).toEqual({ 'content.x-quillet.role': ROLE_IS_FIELD })
  })

  it('wants a text field for heading, eyebrow and body', () => {
    for (const role of ['heading', 'eyebrow', 'body']) {
      expect(
        validateSchemaDocument({
          type: 'object',
          properties: { count: { type: 'number', 'x-quillet': { role } } },
          'x-quillet': { order: ['count'] },
        }),
      ).toEqual({ 'content.properties.count.x-quillet.role': roleNeedsText(role) })
    }
  })

  it('wants a file field for media', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { headline: { type: 'string', 'x-quillet': { role: 'media' } } },
        'x-quillet': { order: ['headline'] },
      }),
    ).toEqual({ 'content.properties.headline.x-quillet.role': ROLE_MEDIA_NEEDS_FILE })
  })

  it('takes media on each of the three file widgets', () => {
    for (const widget of ['image', 'video', 'file']) {
      expect(
        validateSchemaDocument({
          type: 'object',
          properties: { art: { type: 'object', 'x-quillet': { widget, role: 'media' } } },
          'x-quillet': { order: ['art'] },
        }),
      ).toBeNull()
    }
  })

  it('takes action on a link, and on a uri string', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { cta: { type: 'object', 'x-quillet': { widget: 'link', role: 'action' } } },
        'x-quillet': { order: ['cta'] },
      }),
    ).toBeNull()
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { href: { type: 'string', format: 'uri', 'x-quillet': { role: 'action' } } },
        'x-quillet': { order: ['href'] },
      }),
    ).toBeNull()
  })

  it('refuses action on a plain string', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { label: { type: 'string', 'x-quillet': { role: 'action' } } },
        'x-quillet': { order: ['label'] },
      }),
    ).toEqual({ 'content.properties.label.x-quillet.role': ROLE_ACTION_NEEDS_LINK })
  })

  it('wants a group for seo', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { seo: { type: 'string', 'x-quillet': { role: 'seo' } } },
        'x-quillet': { order: ['seo'] },
      }),
    ).toEqual({ 'content.properties.seo.x-quillet.role': ROLE_SEO_NEEDS_GROUP })
  })

  it('takes seo on a group', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          seo: {
            type: 'object',
            properties: { title: { type: 'string' } },
            'x-quillet': { role: 'seo' },
          },
        },
        'x-quillet': { order: ['seo'] },
      }),
    ).toBeNull()
  })

  it('takes meta and hidden on any field', () => {
    for (const role of ['meta', 'hidden']) {
      expect(
        validateSchemaDocument({
          type: 'object',
          properties: { count: { type: 'number', 'x-quillet': { role } } },
          'x-quillet': { order: ['count'] },
        }),
      ).toBeNull()
    }
  })
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -w apps/api -- meta-validation`

Expected: FAIL — the message constants do not exist, so the file will not compile.

- [ ] **Step 3: Add the messages**

In `apps/api/src/schemas/meta-validation.ts`, beside `SINGLETON_IS_ROOT` (around line 119):

```ts
/** What a `page` below the root is told. */
export const PAGE_IS_ROOT = "page is a setting of the component's root."

/**
 * What a `role` on the root is told.
 *
 * The mirror of `PAGE_IS_ROOT`, and the pair is the point: `page` describes the
 * component and `role` describes one of its fields, so each is wrong in exactly
 * the place the other is right.
 */
export const ROLE_IS_FIELD = 'role is a setting of a field.'

/**
 * What `heading`, `eyebrow` or `body` on something that is not text is told.
 *
 * Named after the role rather than sharing one sentence, because the author is
 * looking at the word they wrote: "A heading field must be a text field." says
 * which of the three they should be reconsidering.
 */
export const roleNeedsText = (role: string): string => `A ${role} field must be a text field.`

/** What `media` on a field that holds no file is told. */
export const ROLE_MEDIA_NEEDS_FILE = 'A media field must be an image, video or file field.'

/** What `action` on something that is neither a link nor a URL is told. */
export const ROLE_ACTION_NEEDS_LINK =
  'An action field must be a link field, or a text field with format "uri".'

/** What `seo` on anything but a group is told. */
export const ROLE_SEO_NEEDS_GROUP = 'An seo field must be a group of fields.'
```

- [ ] **Step 4: Add the fit check**

In the same file, immediately after the `checkPreview` function:

```ts
/**
 * A role fits the field it is written on (design §3.3).
 *
 * The check is about the *field's* kind rather than the role's spelling, so it
 * reads the same three things the rest of this file does: the JSON Schema
 * `type`, the widget, and — for `action` — the `format`. A role the renderer
 * cannot honour is refused while the author still has the schema open, which is
 * the same bargain `widget` and `preview` already strike.
 *
 * `meta` and `hidden` fit anything: one is "draw this small" and the other is
 * "do not draw this", and neither is a claim about what the field holds.
 */
function checkRole(
  role: Role,
  object: Record<string, unknown>,
  keyword: { widget?: Widget; ref?: string },
  path: string[],
  fields: FieldErrors,
): void {
  const type = object.type
  const widget = keyword.widget
  switch (role) {
    // Richtext and markdown are widgets on a string, so `type` alone answers
    // for all three of them.
    case 'heading':
    case 'eyebrow':
    case 'body':
      if (type !== 'string') at(fields, path, roleNeedsText(role))
      return
    case 'media':
      if (widget === undefined || !isFileWidget(widget)) {
        at(fields, path, ROLE_MEDIA_NEEDS_FILE)
      }
      return
    case 'action':
      if (widget !== 'link' && !(type === 'string' && object.format === 'uri')) {
        at(fields, path, ROLE_ACTION_NEEDS_LINK)
      }
      return
    // A group is an inline object with properties of its own: not a reference,
    // not an asset, not a link. All three of those are objects too, which is
    // why the widget and the ref are ruled out rather than assumed absent.
    case 'seo':
      if (type !== 'object' || widget !== undefined || keyword.ref !== undefined) {
        at(fields, path, ROLE_SEO_NEEDS_GROUP)
      }
      return
    case 'meta':
    case 'hidden':
      return
  }
}
```

- [ ] **Step 5: Wire it into the placement block**

In `checkXQuillet`, immediately after the existing `if (keyword.preview !== undefined) { … }` block and before the `order` line:

```ts
  if (keyword.page !== undefined && !isRoot) {
    at(fields, [...path, 'page'], PAGE_IS_ROOT)
  }
  if (keyword.role !== undefined) {
    if (isRoot) at(fields, [...path, 'role'], ROLE_IS_FIELD)
    else checkRole(keyword.role, object, keyword, [...path, 'role'], fields)
  }
```

Extend the comment above `if (keyword.translatable !== undefined && isRoot)` — which currently says "Two of these are settings of the component and one is a setting of a field" — to read "Three of these are settings of the component and two are settings of a field", so the prose does not go stale against the code under it.

- [ ] **Step 6: Extend the imports**

At the top of `meta-validation.ts`, add `type Role` and `type Widget` to the existing import from `./x-quillet` if they are not already there. `isFileWidget` is already imported (it is used by the `accept`/`maxBytes` check).

- [ ] **Step 7: Run the tests to verify they pass**

Run: `npm test -w apps/api -- meta-validation`

Expected: PASS.

- [ ] **Step 8: Run the whole schema surface**

Run: `npm test -w apps/api -- schema`

Expected: PASS — `schema-shapes`, `schema-key`, `schema-paths` and `schemas.e2e` all untouched by this change, and a failure here means the placement block broke an existing rule.

- [ ] **Step 9: Commit**

```bash
npm run format
git add apps/api/src/schemas/meta-validation.ts apps/api/test/meta-validation.spec.ts
git commit -m "feat(api): page belongs to a component, role to a field"
```

---

### Task 3: `isPageSchema`

One reader for every surface that has to agree about what a page component is. Mirrors `singletons.ts` deliberately: the two questions have the same shape and should have the same answer written the same way.

**Files:**
- Create: `apps/api/src/schemas/pages.ts`
- Test: `apps/api/test/pages.spec.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `isPageSchema(body: unknown): boolean`.

- [ ] **Step 1: Write the failing test**

Create `apps/api/test/pages.spec.ts`:

```ts
import { isPageSchema } from '../src/schemas/pages'

describe('isPageSchema', () => {
  it('is true only for a root that says page: true', () => {
    expect(isPageSchema({ type: 'object', 'x-quillet': { page: true } })).toBe(true)
  })

  it('is false for a component that says nothing', () => {
    expect(isPageSchema({ type: 'object', properties: {} })).toBe(false)
    expect(isPageSchema({ type: 'object', 'x-quillet': { singleton: true } })).toBe(false)
  })

  /**
   * The body may be a schema straight off a request, so every shape a caller
   * could be holding has to answer rather than throw.
   */
  it('is false for anything that is not an object with an object keyword', () => {
    for (const body of [null, undefined, 'page', 42, [], { 'x-quillet': null }, { 'x-quillet': [] }]) {
      expect(isPageSchema(body)).toBe(false)
    }
  })

  it('is false for a page that is not literally true', () => {
    for (const page of ['true', 1, {}]) {
      expect(isPageSchema({ 'x-quillet': { page } })).toBe(false)
    }
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm test -w apps/api -- pages`

Expected: FAIL — `Cannot find module '../src/schemas/pages'`.

- [ ] **Step 3: Write the implementation**

Create `apps/api/src/schemas/pages.ts`:

```ts
/**
 * Whether the component declares the shape of a page (design §3.2).
 *
 * `unknown` rather than a body type, for the reason `isSingletonSchema` takes
 * one: a caller may be holding the schema *being written*, straight off a
 * request, and a cast at that call site would be the only place this question
 * was asked of something unchecked.
 *
 * One reader rather than an inline `body['x-quillet']?.page === true` wherever
 * it is needed. There are three surfaces that have to agree — the listing's
 * `page` flag, the dashboard's fourth content kind, and whatever asks next —
 * and a second spelling is how two of them come to disagree about a component
 * somebody is looking at.
 *
 * Deliberately says nothing about `seo` or about a block list. A page component
 * may have neither (design §3.4): the flag is the author's statement about what
 * they are building, and the dashboard's notice is what points out that the
 * statement is not yet backed by any fields.
 */
export function isPageSchema(body: unknown): boolean {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return false
  const keyword = (body as Record<string, unknown>)['x-quillet']
  if (keyword === null || typeof keyword !== 'object' || Array.isArray(keyword)) return false
  return (keyword as { page?: unknown }).page === true
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npm test -w apps/api -- pages`

Expected: PASS, four tests.

- [ ] **Step 5: Commit**

```bash
npm run format
git add apps/api/src/schemas/pages.ts apps/api/test/pages.spec.ts
git commit -m "feat(api): one reader for whether a component is a page"
```

---

### Task 4: `page` on the schema listing

The contract change. `SchemaSummary` gains a boolean, which is what lets the dashboard decide the fourth content kind from a listing row it already has.

**Files:**
- Modify: `apps/api/src/schemas/views.ts`
- Modify: `apps/api/src/schemas/views.schema.ts`
- Modify: `apps/api/src/schemas/schema-validation.service.ts:241`
- Modify: `apps/api/src/schemas/schemas.controller.ts:85`
- Modify: `openapi.json` (regenerated, never hand-edited)
- Modify: `apps/dashboard/src/api/schema.d.ts` (regenerated, never hand-edited)
- Test: `apps/api/test/schemas.e2e-spec.ts`

**Interfaces:**
- Consumes: `isPageSchema` from Task 3.
- Produces: `SchemaSummary.page: boolean` on `GET /api/v1/projects/{project}/environments/{env}/schemas`.

- [ ] **Step 1: Write the failing test**

Find the existing test in `apps/api/test/schemas.e2e-spec.ts` that asserts on a listing row's `singleton` flag and add this beside it. Adjust the helper names to the ones that file already uses for creating a schema — do not invent new helpers.

```ts
  it('says which components are pages', async () => {
    await putSchema('landing-page', {
      type: 'object',
      properties: { headline: { type: 'string' } },
      'x-quillet': { page: true, order: ['headline'] },
    })
    await putSchema('button', {
      type: 'object',
      properties: { label: { type: 'string' } },
      'x-quillet': { order: ['label'] },
    })

    const { body } = await listSchemas().expect(200)
    const rows = Object.fromEntries(
      body.items.map((item: { name: string; page: boolean }) => [item.name, item.page]),
    )
    expect(rows).toEqual({ 'landing-page': true, button: false })
  })
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm test -w apps/api -- schemas.e2e`

Expected: FAIL — every `page` is `undefined`, so the assertion sees `{ 'landing-page': undefined, button: undefined }`.

- [ ] **Step 3: Add the field to the view type**

In `apps/api/src/schemas/views.ts`, inside `SchemaSummary`, immediately after the `singleton` line:

```ts
  /** Whether it describes a page: `x-quillet.page` (design §3.2). */
  page: boolean
```

- [ ] **Step 4: Add the field to the response schema**

In `apps/api/src/schemas/views.schema.ts`, inside `schemaSummarySchema`, immediately after the `singleton` entry:

```ts
    /** `x-quillet.page`: the component describes a page, with SEO and blocks. */
    page: z.boolean(),
```

The object is a `strictObject`, so a field returned and not declared here is stripped from the answer rather than sent — which is why this step cannot be skipped and why skipping it fails as an absent field rather than as an error.

- [ ] **Step 5: Derive it**

In `apps/api/src/schemas/schema-validation.service.ts`, add the import beside the existing `isSingletonSchema` one:

```ts
import { isPageSchema } from './pages'
```

and in the object literal returned by `list`, immediately after `singleton: isSingletonSchema(body),`:

```ts
          page: isPageSchema(body),
```

`bodies` is already read for this listing — the comment above the `Promise.all` says so — so this costs no extra query.

- [ ] **Step 6: Document it on the route**

In `apps/api/src/schemas/schemas.controller.ts`, extend the `description` string's final clause. It currently ends:

```ts
      '`singleton` is `x-quillet.singleton`.',
```

Replace with:

```ts
      '`singleton` is `x-quillet.singleton`, and `page` is `x-quillet.page` — a ' +
      'component whose instances are pages, carrying SEO fields and a list of blocks.',
```

- [ ] **Step 7: Run the test to verify it passes**

Run: `npm test -w apps/api -- schemas.e2e`

Expected: PASS.

- [ ] **Step 8: Regenerate the contract**

```bash
npm run openapi
npm run api:types
```

The first rewrites `openapi.json` from the running route decorators; the second rewrites `apps/dashboard/src/api/schema.d.ts` from it. **Neither file is ever hand-edited.** Confirm both changed and that the diff is confined to the schema summary and the route description:

```bash
git diff --stat openapi.json apps/dashboard/src/api/schema.d.ts
```

- [ ] **Step 9: Verify the contract test agrees**

Run: `npm test -w apps/api -- openapi`

Expected: PASS. This suite asserts the committed `openapi.json` matches what the decorators produce, so a forgotten Step 8 fails here.

- [ ] **Step 10: Run the full API suite**

Run: `npm test -w apps/api`

Expected: PASS. If you cannot run it — no Docker, or no Redis of your own — **say so and report it as unrun**. Do not record it as passing.

- [ ] **Step 11: Commit**

```bash
npm run format
git add apps/api/src/schemas/views.ts apps/api/src/schemas/views.schema.ts \
  apps/api/src/schemas/schema-validation.service.ts \
  apps/api/src/schemas/schemas.controller.ts \
  apps/api/test/schemas.e2e-spec.ts \
  openapi.json apps/dashboard/src/api/schema.d.ts
git commit -m "feat(api): the schema listing says which components are pages"
```

---

## Done when

- [ ] `npm test -w apps/api` passes, or any unrun suite is reported as unrun.
- [ ] `npm run lint` passes.
- [ ] `npm run build` passes.
- [ ] `openapi.json` and `apps/dashboard/src/api/schema.d.ts` are regenerated and committed, never hand-edited.
- [ ] A schema carrying `x-quillet.page: true` saves, and the listing reports `page: true` for it.
- [ ] A `role` on a field whose kind it does not fit is refused with the sentence from Task 2, at that field's own path.

## What this plan deliberately does not do

Everything in spec §5, §6 and §7 — the renderer, the SEO cards, the preview surfaces and Pages as a content kind — is `docs/superpowers/plans/2026-09-14-quillet-pages-dashboard.md`. Nothing here renders anything.

It also changes no validation of any content body, no delivery path, no publish rule and no stored shape, and adds no migration. If a task here finds itself editing `sanitise.ts`, `publishing.service.ts`, `resolver.service.ts` or anything under `src/delivery/`, the task has gone wrong — stop and re-read §4 of the spec.
