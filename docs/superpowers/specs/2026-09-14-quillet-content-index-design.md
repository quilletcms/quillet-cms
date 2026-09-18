# Quillet — Content index and a sidebar split by kind

An index of everything an environment holds, and a sidebar that says what kind
each thing is. All in `apps/dashboard`; no API change.

## 1. Relationship to the components-in-content design

This builds on `2026-09-14-quillet-components-in-content-design.md` and
deliberately reverses two of its decisions. Both are written down here so the
reversal is a decision somebody made rather than drift:

- **§4.1 said URLs do not change.** They do now: `/p/:project/docs/*` becomes
  `/p/:project/content/*`. The earlier call was made on cost — five strings
  against a hundred and thirty call sites — and the cost has not changed. What
  changed is that the word is now wanted in the address bar too.
- **§5.1 said the tree holds content only.** It holds three kinds now, under
  three headings. `_schemas/` and `_singletons/` come back to the sidebar, no
  longer filed beside somebody's pages but named for what they are.

One decision it keeps and narrows: **§5.2**, a row naming its component, now
applies only inside the Component instances section. In a Documents section every row
answers to no component by definition, and in Schemas every row *is* one.

## 2. Vocabulary

Three kinds, decided from a listing row with no extra request:

| Kind | Test | Example |
| --- | --- | --- |
| **Schema** | `isSchemaKey(key)` | `_schemas/button` |
| **Component instance** | `effectiveSchema !== null` | `landing/spring`, `_singletons/settings` |
| **Document** | neither | `home_page` |

The order matters: a schema's key is under `_schemas/`, and it is a schema
whatever else is true of it. A singleton's instance is a component instance like
any other — its key is fixed, which is a fact about where it lives rather than
about what kind of thing it is.

The middle one is called **Component instance** in full wherever the other two
are beside it — the sidebar heading, the Type column, the filter — because an
unqualified "instance" there does not say what it is an instance of, and the
New menu already calls it that. On a component's own page the short word stays:
everything there is about that one component, so "New instance" and "No
instances yet" have nothing to be confused with.

"Component" and "schema" remain one thing (§1.2 of the components design). The
kind is called **Schema** here because the table's other two rows are documents
and the column is answering "what is this row".

## 3. The URL move

`/p/:project/docs/*` → `/p/:project/content/*`. A clean break: nothing serves
the old path and a saved link to one 404s. Defensible only because nothing is
released; it is written down here so nobody reads the 404 as a bug.

Three route files rename — `docs.tsx`, `docs.$.tsx`, `docs/index.tsx` — and
`routeTree.gen.ts` regenerates from them (it is generated; never hand-edited).
`documentPath()` in `lib/tree.ts` is the one place a document's path is built,
so it is the one place the segment appears as a string; the rest are typed
`to="/p/$project/docs"` literals that the compiler will find. Twenty-two
hand-written references across eleven files — an earlier draft said 53, which
counted `routeTree.gen.ts` (generated) and `schema.d.ts` (generated, and its
matches are API prose, not paths).

Two traps, both met: `@/components/docs/…` is a source directory rather than a
route, and `docs/` is a legitimate content folder, so `docs/getting-started` is
a document key. The replacement is over `/p/<project>/docs` alone; a
URL-encoded `%2Fdocs` and a `stringContaining('/docs/…')` are the two it cannot
see.

`?prefix=`, `?locale=` and `?env=` are unchanged.

## 4. The sidebar

Three sections, each a tree of one kind, all visible at once.

### 4.1 One folder, two lenses

`?prefix=` stays a single value and stays in the URL, which is the property the
tree's own code defends: the folder in view is linkable, and a reload or a
shared link opens where it left off.

**Documents** and **Component instances** both follow it. At the root each lists the
root's folders and its own files; click `landing/` in either and both re-scope
to `landing/`, showing that one folder through two lenses. Which is also why
the sections are not an accordion: seeing a folder's documents and its
instances at once is the reason for splitting them at all.

### 4.2 Schemas is rooted, not scoped

**Schemas** ignores `?prefix=` and always lists `_schemas/` directly, flat.

Every schema lives under `_schemas/` and nowhere else. A Schemas section that
followed `?prefix=` would be empty the moment somebody stepped into `landing/`,
and at the root it would draw a single `_schemas` folder to click through for
nothing. Rooted, it is a constant list beside the two that move.

### 4.3 Filtering costs nothing

`buildTree` derives folders, their counts and their documents from a flat
listing. Filtering the listing by kind *before* building it gives each section
correct folders and correct counts with no new logic — a folder appears in a
section exactly when it holds something of that kind, at any depth, and its
count is of that kind only.

The listing is the one the tree already drains, so Documents and Component
instances are two filters over one query. Schemas is rooted elsewhere (§4.2) and
so asks for `_schemas/` itself: two requests for three sections, not three.

### 4.4 What stays

**Components** keeps its nav item and its screen: the library table carries
field counts, instance counts, Download types and New component, none of which
fits in a tree. The Schemas section is for jumping to one; the library is for
looking at all of them.

## 5. The content index

`/p/:project/content` with no `?prefix=` is a table of everything the
environment holds. Step into a folder and the folder summary is what it is
today — the index is the *root* page, not a replacement for browsing.

### 5.1 Rows

One row per document, not per locale. `version`, `createdAt` and `updatedAt`
are per locale in the API, so a collapsed row has to choose: it shows the
**project's default locale's** numbers, and a **Locales** column lists which
locales the document exists in.

**A known limitation, stated rather than discovered:** a document whose
translation was edited more recently than its default locale understates its
Updated time. The alternative — a row per locale — is exact and makes a
three-locale document three rows; it was weighed and not taken. If the
understatement turns out to matter, the fix is the Locale column, not a
cleverer rule.

### 5.2 Columns

| Column | What it holds |
| --- | --- |
| Title | `title`, falling back to the key when there is none |
| Key | the key, in mono, and the link to the thing |
| Locales | every locale the document exists in |
| Type | Document / Component instance / Schema; an instance also names its component |
| Version | `version` |
| Updated | `relativeTime(updatedAt)`, exact timestamp in `title` |
| Created | `relativeTime(createdAt)`, the same |

### 5.3 Where a row goes

Title and Key link to the document editor — except a **Schema** row, which
links to the builder at `/p/:project/components/:name`. The builder is the
better editor for a schema and the one the rest of the dashboard sends people
to; a raw JSON editor over a schema body is reachable by URL and is not what a
row should offer.

### 5.4 Search, filter and sort

- **Search** over title and key, client-side over the drained listing, deferred
  with `useDeferredValue` so a keystroke never waits on a re-filter of a large
  environment.
- **Type** narrows to one kind.
- **Sort** on Title, Key, Version, Created or Updated. The default is Updated,
  newest first: an index is read to find what changed.

All four live in the URL — `?q=`, `?type=`, `?sort=`, `?dir=` — so a filtered
view is a link somebody can send. Each is optional: a bare `/content` is every
row, unsearched and unfiltered, in the default order of §5.4. A parameter
appears in the URL only once it differs from that, so the plain address stays
plain.

> **Amendment, 2026-09-18** ([work-queue plan](../plans/2026-09-18-quillet-editorial-work-queue.md)).
> The index also carries a **View** — All content, Unpublished changes, Missing
> translations, Partial translations, Needs review — in `?view=`, with `?locale=`
> and `?schema=` beside it. All content is the absence of `?view=` and is the
> screen described above, unchanged. The four other views are answered by
> `GET …/work-queue` and filtered on the server, so the search box and Type of
> this section are drawn for All content only: narrowing a server-filtered page
> in the browser would say something about the page rather than about the
> environment. The index also remembers its last address per project and
> environment in `sessionStorage`, which is what the editor's "Back to list"
> follows.

### 5.5 Size

The listing is drained already, so the rows are free; drawing them is not. The
first **200** matches are rendered with a "Show more" under them, the shape the
media grid uses. A big environment opens fast, and search is how somebody
reaches past the first page rather than scrolling to it.

### 5.6 States

Four, as every listing screen in this dashboard has: a skeleton while the
listing drains, the table, "No content matches" when a filter emptied it —
naming which filter, since a search and a type are two different reasons — and
the error state with Retry. An environment holding nothing at all says so
differently from one whose filter matched nothing, read off the unfiltered
count rather than off the rendered rows.

### 5.7 New ▾

The menu from the components-in-content design moves onto this screen's header
as well. The root is the table now, and the button lives today on the folder
summary the table replaced there.

## 6. What this does not change

- No API change. Every column is already on a listing row.
  > **Amendment, 2026-09-18** ([work-queue plan](../plans/2026-09-18-quillet-editorial-work-queue.md)).
  > Superseded for the views of §5.4's amendment only: they are answered by a new
  > read route, `GET /api/v1/projects/{project}/envs/{env}/work-queue`. All
  > content still needs no API change, and every column of §5.2 is still read off
  > a listing row.
- `?prefix=`, `?locale=` and `?env=` keep their meanings.
- The document editor, the builder, Media, Settings and the Components library
  are untouched beyond the path they are linked by.
- `useTakenKeys` goes on reading the raw listing, so hiding nothing and
  filtering nothing weakens the uniqueness check.

## 7. Order

1. **The URL move.** Mechanical and total; everything after it is written in
   the new paths rather than moved twice.
2. **The sidebar's three sections.** The kind test lands here and the index
   reuses it.
3. **The index**, which is the largest piece and the one that benefits from
   the kind test already existing.

## 8. Verification

- **Vitest** per piece: the kind test over every seeded key; each section's
  filtering, its folder counts, and that Documents and Component instances re-scope
  together while Schemas does not; the table's columns, the default-locale
  rule and the Locales column; search, type, sort and their URL round trip;
  the 200-row cap and Show more; all four states; a Schema row linking to the
  builder rather than the editor.
- **Playwright**: one flow — open `/content`, search, filter to Component instances,
  sort by Updated, open a row — plus `axeIsClean` and `expectToFit` at 1024 on
  the new screen and on the three-section sidebar.
- **Unrun suites are reported as unrun.** The browser suite wants :3000 and
  :5173; a worktree that cannot hold those says so rather than claiming a pass.
