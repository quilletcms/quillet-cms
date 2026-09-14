# Quillet — Components in content design

Making a component usable from the content that holds it. Five slices, shipped
in order, all in `apps/dashboard`; no API change is required by any of them.

The problem this answers, in the words it was reported in: *"I created
components, but I cannot insert them in a document"*, *"the process of creating
component instances is not clear"*, *"we are not able to see all instances of a
component"*. Every one of those is true today, and none of them is a bug in a
single screen — they are a workflow that was never joined up.

## 1. Goals and vocabulary

### 1.1 Goals

- A component can be put into a page with nothing set up first.
- Where a component's instances are is a question with an answer you can link
  to.
- Creating an instance is offered where content is created, not only from a
  row menu on another screen.
- The tree shows content, and says what each row is.

Explicitly not goals: any change to the API, to delivery, to the stored shape
of a document, or to the URLs the dashboard uses.

### 1.2 Vocabulary

Unchanged from the components design, and repeated because two of these are
routinely confused:

- A **component** is a schema, stored as the document `_schemas/<name>`. There
  is no separate "component" record; the Components screen is a view of those
  documents. "Component" and "schema" name one thing.
- An **instance** is a document bound to a component — by its own `schema`, by
  its folder's `defaultSchema`, or by being a singleton's fixed key.
- A **block** is a component *inline* in another document's body: an object
  carrying `_component: "<name>"` and that component's fields. It is not a
  document and has no key.
- A **reference** is `{ "$ref": "<key>" }` — a pointer to an instance, which
  delivery inlines.

The block/reference distinction is the whole of §2 and most of the confusion
this design removes. Both already work; neither was reachable from where
people looked.

## 2. Slice 1 — Insert, two ways

### 2.1 What exists

| | Form view | JSON view |
|---|---|---|
| Inline block | "Add block" on a block-list field | — |
| Reference | the picker on an `x-quillet.ref` field | "Insert component…" |

The form view only appears for a document whose schema a form can be generated
from, so a document with **no** schema — which is where most people start —
has neither affordance. The JSON view is the one view every `json` document
has, and it can reference but cannot block.

### 2.2 The dialog

"Insert component…" keeps its name and gains a mode switch: **New block** and
**Reference**. New block opens first, and the choice is not remembered — it is
the mode that works with nothing set up, and a dialog that behaves differently
for two people looking at the same screen is worse than one that is
predictable.

**New block** lists the environment's components from `useSchemas`, labelled by
`componentLabel` — title where there is one, name in mono beside it, the rule
every other screen uses. Choosing one inserts the component's own shape at the
cursor:

```json
{
  "_component": "button",
  "label": "",
  "href": ""
}
```

The body is `seedFor(body, schemas)` — the seed "New instance" already uses, so
a component that embeds another seeds both levels. The closure comes from
`useDocumentSchema({ name: chosen, enabled: chosen !== null })`, the hook that
already walks a component's `$ref` closure for the instance dialog and the row
menu. Not an imperative fetch: the walk reads the cache across renders, so a
one-shot `fetchQuery` would have to reimplement it. Choosing a component
therefore sets `chosen`, the row shows as pending while the closure arrives,
and the dialog closes — inserting — once the seed is ready. Listing the
components costs nothing; only the chosen one's closure is read.

`_component` is written on every block, not only where a multi-component block
list requires it. That is what the form view's "Add block" writes, and a block
that says what it is can be moved into a slot later without an edit.

**Reference** is the behaviour shipped in `insert-component-button.tsx` today,
unchanged: every `json` document a `$ref` can resolve to, never an `_index`,
never a `_schemas/` body, never the document being edited.

### 2.3 Indentation

A reference is one line, so today's insert can ignore the cursor's column. A
seeded block cannot: pretty-printed and inserted verbatim it lands ragged
against the JSON around it. The insert pretty-prints, then re-indents every
line after the first by the column the cursor sits at.

### 2.4 Files and tests

`insert-component-button.tsx` grows the mode switch and the components list;
seeding and indenting go in a module of their own so the dialog stays a dialog.
`ref-candidates.ts` is untouched.

Tests, through the route as the existing insert tests are: a block carries
`_component` and the seeded fields; a component that embeds another seeds both
levels; the block lands indented under its cursor; each mode keeps its own
keyboard behaviour; the mode switch does not lose a search.

## 3. Slice 2 — Instances on the component page

### 3.1 Why the sheet goes

`instances-sheet.tsx` argues for itself: *"a list is consulted and dismissed…
a screen of its own would mean leaving that list to find out."* That was
reasonable and it is being reversed deliberately. A dismissable panel reachable
only by clicking a number that is **not a link when it is zero** is exactly the
"cannot find instances" that was reported. The list is not glanced at against
the library; it is a place you go.

### 3.2 The tab

The component page already has a tablist — Builder | JSON. It gains
**Instances**, showing the count. The panel is the sheet's body moved across:
each instance by `preview ?? title ?? key`, the key in mono, a validation
badge, the Draft/Published toggle, and the 500-row cap notice. Plus **+ New
instance** on the panel, or **Open instance** for a singleton.

### 3.3 The tab must be linkable

The Builder/JSON choice lives in `localStorage` today. The tab is promoted to a
search parameter — `?tab=instances` — falling back to the remembered
Builder/JSON preference when the URL says nothing. The URL says where you are;
storage says where you land by default.

`use-builder-draft` forces the tab to JSON while the draft will not parse. That
force applies only between Builder and JSON. Instances is not a view of the
draft, and being unable to reach it because the schema text is mid-edit would
be a new dead end in place of the old one.

### 3.4 Zero is a way in

In the Components table the instance count becomes a link at **every** count,
"No instances" included. The panel's empty state says what an instance is and
puts **+ New instance** under it. The dead end is closed at both ends.

### 3.5 Files and tests

`$name.tsx` (search parameter), `use-builder-draft.ts` (third tab, scoped
force), `component-builder.tsx` (tab and panel), `instances-sheet.tsx` splits —
the body becomes `instances-list.tsx`, the sheet wrapper goes — and
`components-table.tsx` (count is a link at every count).

Tests: the tab lists instances with their badges; `?tab=instances` lands there
directly; a zero-instance row links through and offers New instance; a
singleton offers Open instance; the cap notice; Draft/Published; and that an
unparseable draft still lets you reach Instances.

## 4. Slice 3 — Content, and one dialog that adapts

### 4.1 The rename

"Documents" becomes **Content** in the nav, the heading, the breadcrumb and the
buttons. URLs do not change: `/p/:project/docs/…` stays. The segment is not
something anybody reads, and moving it costs 53 call sites in `src` and 81 in
the browser suite for no gain a person can see.

The word is not an invention. Delivery already serves these at
`/d/v1/:project/:env/content/:key`. The management API and the CLI go on saying
"documents", which is what they store.

### 4.2 New ▾

The single "New document" button becomes a menu with two entries: **Document**
and **Component instance**. One dialog, whose fields follow the kind:

| Document | Component instance |
|---|---|
| Key | Component |
| Type (json / md / text) | Folder |
| Locale | Key |
| Title | Title |

The Document branch is today's dialog, unchanged. The Component instance branch
is today's `NewInstanceDialog`, now reachable from where content is made rather
than only from a row menu on the Components screen.

### 4.3 The Component field

Lists every component in the environment, plus **Create a component…** as its
last entry. Choosing one seeds the body from it and writes the binding through
`bindingFor(name, folderDefault)` — the rule that already exists. That rule
matters more than it looks: picking the component the folder *already* defaults
to writes `null` rather than pinning it, so the document still follows the
folder if the folder is re-bound later. One answer, reused, rather than a
second opinion in a second dialog.

A **singleton** gets the sentence the dashboard already owns — its one instance
lives at `_singletons/<name>` — and the dialog offers to go there rather than
create a second.

### 4.4 Create a component…

Opens a step inside the same dialog: name and title, nothing else. It creates
the component as a draft with no fields and returns with it chosen. Not the
full builder — nesting the builder in a dialog, or navigating away and losing
the half-typed key, are both worse than naming the thing now and shaping it
after.

This is a legal draft state. The API refuses to **publish** a document whose
component was never published (`publishSchemaFirst`, in
`documents/publishing.service.ts`); it does not refuse to save one. The cost is
that an empty component seeds an empty body, so the document starts at `{}` —
where a schema-less document starts today — and Publish says to publish the
component first when you get there.

### 4.5 Files and tests

`new-document-dialog.tsx` becomes kind-aware and absorbs the instance branch;
`use-document-seed.ts` gains an override, since today it can only ask the
folder; the shell's nav and the Content header carry the new word.

Tests: the menu offers both kinds; the Document branch is unchanged; the
instance branch seeds the body and sends `schema`; choosing the folder's own
default sends `schema: null`; a singleton gets its sentence; the create step
makes the component and binds to it; the Component field is absent for `md` and
`text`.

## 5. Slices 4 and 5 — the tree

One section, because they are one screen.

### 5.1 Content only

`_schemas/` and `_singletons/` leave the tree, and the sort rule that pinned
them above everything leaves with them — content then orders purely by
`byOrderThen`, the rule delivery lists by, with no exception carved into it.
The Content header's count goes content-only too, so "3 documents" stops
counting two schema bodies nobody thinks of as documents.

Two consequences, named rather than discovered:

- **A singleton's instance is content and stops being browsable.**
  `_singletons/<name>` becomes reachable only through its component's Instances
  tab. Coherent — a singleton belongs to its component — but it means slice 2
  must land before or with this one, or there would be content with no route to
  it at all.
- **A schema's raw document editor becomes URL-only.** The builder, with its
  JSON tab, is the way in, and is the better editor for a schema anyway.

`use-taken-keys.ts` reads the raw listing rather than the tree, so hiding the
reserved folders does not weaken the uniqueness check. It is deliberately
untouched.

### 5.2 Every row says its component

The listing already carries `effectiveSchema`, so this costs no request: a row
shows the component's label — title where there is one — in muted text, where
the locale sits today. Nothing for a document with no component.

All four `schemaSource` values (`document`, `folder`, `key`, `singleton`) draw
the same. What a row *is* is the question the tree answers; where the binding
was written is one the editor's Schema select already answers, and two greys
for "hero" would be a distinction nobody asked the tree.

### 5.3 Files and tests

`tree.tsx` (filter, drop the pin rule), `tree-node.tsx` (the component label),
the Content header count.

Tests: the tree omits both reserved folders and the count matches; ordering
matches delivery's with the exception gone; a bound row names its component and
an unbound one does not; a folder-inherited binding draws like a written one;
creating `_schemas/x` is still refused as a taken key.

## 6. Order and why

1. **Insert, two ways** — the only slice that unblocks a project with zero
   instances, which is the state this was reported from.
2. **Instances tab** — must precede slice 5, which removes the tree's route to
   a singleton's instance.
3. **Content and New ▾** — the creation flow, once there is somewhere for an
   instance to be seen.
4. **Content-only tree** — safe once 2 has shipped.
5. **Rows name their component** — independent; last because it is the
   smallest.

Slices 4 and 5 are one branch of work on one file pair and may land together.

## 7. Verification

Each slice carries its own Vitest coverage as listed above. Beyond that:

- **Browser (Playwright)**: one flow per slice — a block inserted into a
  schema-less document; the Instances tab reached from a zero-instance row and
  an instance created on it; a component instance created from Content's New ▾;
  the tree showing content only with each row named. Every new screen is
  `axeIsClean` and `expectToFit` at 1024, as `references.spec.ts` already
  requires.
- **Unrun suites are reported as unrun.** The browser suite wants :3000 and
  :5173; a worktree that cannot hold those ports says so rather than claiming a
  pass.
