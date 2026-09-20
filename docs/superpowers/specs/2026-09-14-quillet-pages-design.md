# Quillet — Pages, and a preview that draws them

A page is content with SEO fields and a list of blocks, and a preview that
shows what it will look like before anybody publishes it. The same preview
draws a single component, so a component can be looked at before an instance of
it exists.

Almost all of the work is in `apps/dashboard`. The API change is two
`x-quillet` keywords and one boolean on a listing view — no new collection, no
new route, no new delivery path, no migration.

## 1. Relationship to what is already here

This builds on three designs and reverses none of them:

- `2026-09-11-quillet-components-design.md` — a component is a schema stored as
  the document `_schemas/<name>`; an instance is a document bound to one.
- `2026-09-14-quillet-components-in-content-design.md` — the block/reference
  distinction, and the `blocks` field a component may declare.
- `2026-09-14-quillet-content-index-design.md` — the sidebar split by kind, and
  the rule that a kind is decided from a listing row with no extra request.

It extends the last of those by one kind. It adds nothing to the vocabulary the
first two settled: a page is a document, a block is a component inline in one,
and neither word changes meaning here.

## 2. Vocabulary

- A **page component** is a component whose root carries
  `x-quillet.page: true`. It is a component in every other respect — a schema
  document under `_schemas/`, versioned and published like one.
- A **page** is a document bound to a page component. It is content: it lives
  under an ordinary key, is versioned, published, validated, referenced and
  delivered exactly as any other document is.
- A **role** is `x-quillet.role` on a field: a hint saying what the field is
  *for*, which the preview reads to decide how to draw it. It constrains no
  data and generates no types.
- The **dummy render** is the preview drawn from a component's schema with
  synthetic values, for a component that has no instance to draw.

There is no `Page` record and no `pages` collection. "Page" names a shape a
component declares, in the way "singleton" already does.

## 3. What a page is

### 3.1 A blessed component, not a new entity

A page is a document bound to a component marked `page: true`:

```
_schemas/landing-page          a component, x-quillet.page: true
  seo    — a group, x-quillet.role: "seo"
  blocks — a block list of hero | feature-grid | cta

pages/about                    a document bound to it
  { "seo": { … }, "blocks": [ { "_component": "hero", … } ] }

GET /d/v1/:project/:env/content/pages/about       unchanged
```

The alternative considered and rejected was a first-class `pages` collection
with its own routes, its own versioning and its own delivery path. It would
have made SEO and blocks columns rather than schema, at the cost of a second
implementation of everything `documents` already does — and a second case in
the CLI, in `sync/bulk`, in environment promotion, in webhooks and in the
publish transaction. Every roadmap slice would grow a page-shaped branch.

Building on documents means the opposite: publishing, locale fallback,
versioning, `refs[]`, the deletion guards, `If-Match` conditional saves, the
sanitiser and type generation all apply to pages on the day this ships,
because a page is content and none of them ever learn otherwise.

The cost is stated rather than hidden: **a page component can be written
without SEO and without blocks, and nothing refuses it.** §3.4 says what is
done about that.

### 3.2 `x-quillet.page`

Root only, literal `true`, exactly as `singleton` is:

```json
{
  "type": "object",
  "x-quillet": { "page": true },
  "properties": { … }
}
```

Refused below the root with `page is a setting of the component's root.`, the
sentence `SINGLETON_IS_ROOT` already models. Only `true` is meaningful — a
component that is not a page does not carry the key, and `false` would be a
second way to say nothing.

It is a message to the dashboard, like `singleton`. It changes no validation of
any body and appears in no generated type.

### 3.3 `x-quillet.role`

Optional, on any field. The values:

| Role | Where it is legal | What the preview does with it |
| --- | --- | --- |
| `heading` | a string field, whatever its widget, or richtext | a heading |
| `eyebrow` | the same | small caps above the heading |
| `body` | the same | prose |
| `media` | an asset field | the image, video poster or file chip |
| `action` | a link field, or a string with `format: uri` | a button |
| `meta` | any leaf | small muted text beside the rest |
| `hidden` | any field | nothing; the field is not drawn |
| `seo` | a group | the SERP and social cards of §6 |

Checked on save the way every cross-keyword rule already is, in
`meta-validation.ts`: a `media` on a string, an `action` on a number or a `seo`
on a leaf is a 422 at that field's path while the author still has the schema
open. A role is a promise about how a field will be drawn, and one the renderer
cannot keep is worth refusing at the moment it is written.

**Several `heading`s in one object are legal.** A two-column feature block has
two, and refusing would invent a constraint nobody asked for. The renderer
draws each, in declared order.

**`hidden` is never inferred, only written.** Everything else has a default
(§5.2); this one exists precisely to say what the default would otherwise get
wrong.

### 3.4 SEO is schema

The SEO fields are a group the page component declares, carrying
`x-quillet.role: "seo"`. Conventionally:

| Field | Type |
| --- | --- |
| `title` | string |
| `description` | textarea |
| `ogImage` | asset, `widget: "image"` |
| `canonical` | string, `format: "uri"` |
| `noIndex` | boolean |

None of that is enforced. A project that wants `twitterCard` adds one; a
project that does not want `canonical` removes it. The preview draws whatever
the group holds and falls back where a conventional field is absent.

This is the direct consequence of §3.1: SEO as schema costs no API model change
and no migration, and the price is that a page component could have no SEO at
all. Two things are done about it, neither of them a refusal:

- **The New page component flow seeds the group** (§7.4), so the normal way of
  making one produces it.
- **The builder says so** when a page component declares no `seo` group or no
  block list — a notice on the Builder tab, not a blocked save. A page of pure
  SEO with no blocks is legitimate, and so is a page whose SEO a framework
  supplies elsewhere.

### 3.5 The fourth kind

The content index decides a row's kind from a listing row. Pages slot in as a
fourth, tested before component instance:

| Kind | Test |
| --- | --- |
| Schema | `isSchemaKey(key)` |
| **Page** | its `effectiveSchema` names a component with `page: true` |
| Component instance | `effectiveSchema !== null` |
| Document | neither |

The order matters for the same reason it does in the content-index design: a
page *is* a component instance, and is the more specific answer to "what is
this row". A singleton page — a page component marked `singleton: true` — is a
page; the flags are orthogonal and neither overrides the other.

## 4. The API change

Three edits, and they are the whole of it.

### 4.1 `x-quillet.ts`

`page` and `role` join `xQuilletSchema` and `xQuilletKeyword`'s meta-schema:

```
page: z.literal(true, 'Leave page out unless it is true.').optional()
role: z.enum(ROLES, ROLE_CHOICES).optional()
```

`ROLES` is exported from the same module for the reason `WIDGETS` is: the gate
and the dashboard's renderer read one list, and a list in two places is how a
role gets stored that nothing draws.

### 4.2 `meta-validation.ts`

- `page` outside the root → `PAGE_IS_ROOT`.
- `role` on a field whose kind it does not fit → one sentence per mismatch,
  naming the kinds it does fit. `seo` is checked against a group specifically.
- `role` on the root → refused; the root is a component, not a field.

### 4.3 `views.ts`

`SchemaSummary` gains `page: boolean`, derived from the draft body's root
`x-quillet` exactly as `singleton` already is. That is what lets the dashboard
tell a page from a listing row with no extra request, which §3.5 depends on.

Nothing else moves. `types.generator.ts` ignores both keywords, as it ignores
`label` and `help`. The sanitiser, the validator, the publish path, delivery
and `sync/bulk` are untouched.

## 5. The renderer

A new `apps/dashboard/src/lib/preview/`.

```
roles.ts        the Role union; roleOf(field) — written role, else inferred
placeholder.ts  synthetic values from FieldSpec[] — the dummy render
render.tsx      FieldSpec[] × body → ReactNode, exhaustive over kind
richtext.tsx    allow-listed HTML → React elements
frame.tsx       the iframe, the portal, the width toggle
preview.css     a small neutral stylesheet, injected into the frame
```

### 5.1 Why this is tractable

`field-spec.ts` already enumerates every shape a generated form can hold, and
the union is *closed* — a schema the analysis cannot express is refused as
not-simple with a sentence saying why, long before it reaches here. So the
renderer is an exhaustive switch the compiler checks rather than a pile of
guesses about JSON Schema, and a field kind added later fails to compile here
until it is drawn.

It renders `FieldSpec[]` against a body. It does not read schemas, fetch
anything, or know what a page is. The page preview is the same function applied
to a page component's specs; the component preview is the same function applied
to one component's specs. There is one renderer.

### 5.2 Inference

What a field is drawn as when it carries no `role`:

| Field | Inferred role | Drawn as |
| --- | --- | --- |
| `asset`, `media: "image"` | `media` | the asset; a dashed box when empty |
| `asset`, `media: "video"` / `"file"` | `media` | poster block / file chip |
| `link`, or `string` with `format: "uri"` | `action` | a button |
| `richtext`, or `string` with widget `markdown` or `textarea` | `body` | prose |
| the **first** plain `string` of its object whose `maxLength` is absent or ≤ 120 | `heading` | `h1` at the top of a page, `h2` in a block |
| any later plain `string` | `body` | a paragraph |
| a `string` with an `enum` or a `format` other than `uri` | `meta` | small muted text |
| `number`, `boolean`, `code`, an array of primitives | `meta` | text, a pill, a code block, chips |
| `ref` | — | a card naming the target instance |
| `group` | — | a sub-section, its fields in declared order |
| `component` | — | inlined, its fields in declared order |
| `blocks` | — | each item drawn as its component, stacked |

**Plain** means a `string` carrying no `enum` and no `format` — a field whose
value is prose rather than a choice, a date or an address. A `format: "uri"` is
already an `action` a row above, and every other `format` is `meta`: a date is
not a heading however early it is declared.

"First" and "declared order" both mean the order the form uses — which honours
`x-quillet.order` where the component wrote one, so reordering fields in the
builder reorders the preview.

The heading rule is one sentence on purpose. A rule an author cannot say out
loud is one they cannot predict, and a preview that surprises is worse than one
that is plain.

### 5.3 An empty field is a marked gap

In real-content mode a field the body has no value for draws a dashed outline
naming it, rather than collapsing to nothing. A hero with no headline should
look wrong in the preview; if it looks the same as a tight design, the preview
has not told anybody anything.

In placeholder mode (§5.5) there is no such thing as an empty field — every one
gets synthetic content.

### 5.4 The frame, and why it is sandboxed

The renderer portals into a same-origin `<iframe>` rather than drawing into the
dashboard's DOM. Three reasons, in order of weight:

1. **Style isolation.** The dashboard's Tailwind and `prose` rules would
   otherwise reach into the preview, and a preview that looks like more
   dashboard UI is not a preview of a web page.
2. **A real width toggle.** Desktop, tablet and phone widths driven by real
   media queries inside the frame, rather than a container query approximating
   them.
3. **It stays React.** A portal renders from the parent's tree into the child's
   DOM, so the preview↔form interactions of §7.2 are ordinary React and not
   message passing.

The frame carries `sandbox="allow-same-origin"` and **omits `allow-scripts`**.

That is a security decision, not a tidiness one. Rich text in an *unsaved*
draft has never met `sanitise.ts` — the API sanitises on save, and the live
preview draws what is on screen now. The dashboard today has no client-side
sanitiser and uses `dangerouslySetInnerHTML` nowhere, and this design does not
want to be the thing that introduces the first unguarded HTML injection. A
frame that cannot execute script cannot execute an injected `<script>` or an
`onerror=` either, whatever reaches it. The parent's React still drives the
child's DOM, because the code doing the driving runs in the parent.

`richtext.tsx` then walks the HTML into React elements against the same
allow-list the API enforces — the tags `p br strong em u s a h1–h6 ul ol li
blockquote pre code hr`, `href` and `title` on a link, the schemes `http https
mailto tel`. Here that is a **fidelity** measure: the preview shows what will
survive the save, so a pasted `<table>` visibly disappears now rather than on
publish. It is deliberately the second layer and not the first.

**This is the one part of the design that is unproven in this codebase**, and
it is the first task of the implementation. A throwaway spike portals a button
into such a frame and confirms its click handler fires. If React portals turn
out not to work into a script-free frame, the fallback is `allow-scripts` plus
a real sanitiser dependency — the same renderer, a different frame, and no
redesign. The spike happens before anything is built on top of it.

### 5.5 Placeholder mode

Synthetic values built from the specs, in this order: the schema's own
`default`; an `enum`'s first entry; then filler derived from the field's label
and role — a heading gets a title-cased phrase from its label, a body two
sentences, an image an inline SVG grey box at a plausible aspect ratio for its
role, a date today, a number a small round one.

This is the dummy render: it is what a component with no instances is drawn
with, and it is the default for the builder's preview tab.

## 6. The SEO preview

The group marked `role: "seo"` is drawn as two cards — a Google result and an
Open Graph card — wherever the group sits in the form, and again at the top of
a page's preview.

**The URL shown** is `canonical` where the group has one and it is filled, and
otherwise a neutral `example.com/<key>`. There is no project site-URL setting
and this design does not add one: a real address belongs with the external
preview URL of §9, and inventing half of that setting here would mean
migrating it there.

**Length counters warn; they never refuse.** About 60 characters for the title
and about 155 for the description, drawn as a warning beside the field and as
visible truncation in the card. Those two numbers are Google's current
behaviour rather than a fact about the content, so the schema's own `maxLength`
stays the only hard limit. A counter that refused a save would be this product
asserting something it does not know.

**`noIndex: true`** greys the SERP card and says the page is excluded from
search, so a page nobody will find says so where somebody is looking at it.

A page component with no `seo` group simply has no cards, and the builder's
notice (§3.4) is the place that mentions it.

## 7. The surfaces

### 7.1 The component builder gains a Preview tab

`Builder | JSON | Instances` becomes `Builder | JSON | Preview | Instances`,
carried in the `?tab=` search parameter the instances tab established, so it is
linkable.

A **Preview data** control chooses **Placeholder** — the default — or one of
the component's instances, listed as the Instances tab lists them. A component
with no instances offers only Placeholder, which is the case the dummy render
exists for.

It renders off the builder **draft**, so adding or reordering a field redraws
the preview as the change is made. That is the tab's value: the alternative is
saving, navigating to an instance, and looking.

When the draft will not parse, Preview is blocked exactly as the Builder tab
is, with the same sentence. `use-builder-draft`'s existing `blocked` rule is
extended to it rather than copied: Preview is a view of the draft, and the rule
about a draft that will not parse is already written.

### 7.2 The page editor gains a live pane

`document-editor.tsx` is already `grid lg:grid-cols-[minmax(0,1fr)_320px]`. The
preview splits the **main** column and leaves the aside alone; below the
breakpoint it collapses to Form and Preview tabs — the pattern
`markdown-editor.tsx` already established for this exact problem, reused rather
than re-invented.

A toolbar toggle controls it, remembered per document in `localStorage` beside
the Form/JSON choice, and guarded the same way — a remembered preference must
never be why an editor fails to open.

It redraws from the draft as it is typed, debounced at 150ms.

**Click a block in the preview and the form scrolls to it and highlights it;
hover one in the form and it outlines in the preview.** A block list of twelve
items is otherwise a scroll-hunt, and this is what the portal of §5.4 was for.

**The pane is offered for any document with a component**, not only for pages.
The renderer does not care, and withholding it from an ordinary component
instance would be a line drawn for no reason. It defaults to open for a page
and closed elsewhere.

### 7.3 Pages in the shell

- The sidebar gains a **Pages** section, the fourth kind of §3.5.
- **New ▾** gains **Page**, beside Document and Component instance. The branch
  is the component-instance branch with its component list narrowed to page
  components.
- The Components table badges a page component, as it marks a singleton.

### 7.4 New page component

Components → New gains a Component/Page choice. Choosing Page seeds the schema
with `x-quillet.page: true`, an `seo` group carrying the five conventional
fields of §3.4, and an empty block list.

This is not decoration. §3.1's accepted cost is that a page component can be
written without SEO or blocks; the seeded flow is what makes the normal way of
making one produce both, and without it the convention is discoverable only by
reading this document.

## 8. Slices

| # | Slice | Why here |
| --- | --- | --- |
| 1 | **The keywords** — §4 in full | The only API work. Nothing else starts without it, and `role` ships now rather than when somebody complains that inference guessed wrong |
| 2 | **The renderer** — §5, no surface | The substance. The portal spike is its first task. Unit-testable against `FieldSpec` fixtures with no UI at all |
| 3 | **Builder Preview tab** — §7.1 | The cheapest surface, and it gives the renderer a feedback loop against real schemas before anything depends on it |
| 4 | **Pages as a kind** — §3.5, §7.3, §7.4 | Turns a renderer into the feature |
| 5 | **The live pane** — §7.2 | The payoff, and the most fiddly layout work |
| 6 | **SEO preview** — §6 | Independent of 5; last only because it is smallest |

Slice 6 may land before slice 5; nothing in it depends on the pane.

**If it runs long, two things are cut**: the preview↔form click-through (the
second half of slice 5) and the instance picker in slice 3. Both are additive
and neither changes a stored shape, so cutting them costs nothing later.

## 9. Not in this design

- **An external preview URL** — a per-environment address on the customer's own
  frontend opened with a draft token, so the preview is the real site. The
  truest preview there is, and it shows nothing until the customer builds that
  route. **Built as slice 7:** `2026-09-20-quillet-draft-preview-design.md` and
  `plans/2026-09-20-quillet-draft-preview.md`. It is a new tab rather than the
  iframe imagined here — an iframe beside the editor is still out of scope —
  and the per-environment `previewUrl` it adds is also the place the project
  site URL of §6 belongs.
- **A layout chosen per component** — mapping a component's fields into slots
  of a fixed set of layouts. Considered and rejected for this slice: it is a
  second modelling job per component, and a wrong mapping is silent. Inference
  plus `role` gets most of the way with nothing to configure.
- **A page tree or URL routing** — a page's address is its document key, and
  delivery already serves it. Nothing here invents a second path model.
- **Any change to delivery.** A page is delivered as the document it is.

## 10. Verification

**Vitest, the renderer:** one case per `FieldSpec` kind; the §5.2 inference
table as a table test; placeholder generation; the empty-field marker; and the
rich-text allow-list — a `<script>` and an `onerror=` attribute must come
through inert.

**Vitest, the surfaces:** the Preview tab renders placeholder data and then an
instance; `?tab=preview` lands there; an unparseable draft blocks it with the
existing sentence; the pane redraws on a keystroke; the SEO cards warn past 60
and 155 characters and grey under `noIndex`; New ▾ offers Page and the seeded
component carries `page: true`, an `seo` group and a block list.

**API specs:** `page` at the root and refused below it; each `role` on a field
whose kind fits and on one that does not; `seo` on a group and refused on a
leaf; `SchemaSummary.page` true for a page component and false otherwise.

**Playwright:** one flow per surface — a component previewed with placeholder
data and then against an instance; a page created from New ▾ whose pane redraws
as it is typed; an SEO card warning past 60 characters. Every new screen is
`axeIsClean` and `expectToFit` at 1024, as `references.spec.ts` requires, and
the preview frame carries a `title` so it is not an unlabelled landmark.

**Ports.** The browser suite wants an API and a dashboard of its own. Run from
a worktree it takes its own ports and scratch databases rather than the main
checkout's 3000, 5173, 27017, 6381 and 9002.

**An unrun suite is reported as unrun**, never as a pass.
