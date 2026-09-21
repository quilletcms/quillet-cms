# Quillet Markdown authoring — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything in the Markdown authoring design: a `md` document opens in a **Visual** editor — TipTap over a ProseMirror document that is parsed from and serialised back to the stored Markdown string byte-for-byte — with **Source** (the existing CodeMirror view) one click away; a document whose Markdown the editor cannot represent opens in Source with a notice and loses nothing; images come from the media library or from an upload into it, public only, by the rules slice 3 already enforces; `@tailwindcss/typography` gives the preview, the Visual surface and the rich text field real typography, and the preview gains `rehype-sanitize` so it shows what the SDK will show; the editor gains **Expand** and **Preview only**; and the API learns which assets a Markdown body names, so `_meta.assets`, "Used by" and delete protection cover Markdown documents. Dashboard (`apps/dashboard`) and API (`apps/api`), plus `docs/feature-status.md` and `README.md`. Nothing changes on the wire: `md` bodies are strings, the CLI pulls and pushes them verbatim, and the SDK's `renderMarkdown` is untouched.

**Architecture:** Three layers, in the order they are built.

1. **`apps/dashboard/src/lib/markdown/`** — a pure round-trip module with no React in it: one TipTap-derived ProseMirror schema, a `markdown-it` parser wired into `prosemirror-markdown`'s `MarkdownParser`, a `MarkdownSerializer` whose every node and mark is written here (so the markers of §2 are pinned rather than inherited), and a representability check that runs the round trip and names the first construct the editor cannot hold. It is testable with `vitest` and a corpus, and it is what the editor is built on rather than the other way round.
2. **`apps/dashboard/src/components/editor/markdown-document-editor.tsx`** — the `md` branch of `document-body.tsx`. It owns the Visual/Source mode (remembered per document in local storage), the notice, the toolbar and the `onChange(markdown)` the draft already has. Visual is `markdown-visual.tsx`: TipTap with StarterKit, link, image, table, task list and a local `MarkdownIO` extension that hands the surface `getMarkdown()`/`setMarkdown()` from layer 1. Source is the existing `markdown-editor.tsx`, renamed internally to `MarkdownSource` and otherwise unchanged.
3. **`apps/api/src/assets/markdown-asset-references.ts`** — the URL walk. `AssetUrls.urlOf` already writes the one URL shape this deployment emits; the matcher is built *from* `urlOf` with a sentinel id, so the regex and the emitter cannot drift. `DocumentsService.assertAssets` loses its `type !== 'json'` early return and runs the URL walk for `md` and `text`, `AssetsService.references` runs it when it re-derives paths, and `ResolverService.inlineAssets` runs it so `_meta.assets` lists what an `md` body uses without touching the body.

The lazy boundary is unchanged and load-bearing: `document-body.tsx` reaches the Markdown editor through `React.lazy`, so ProseMirror, `markdown-it` and the CodeMirror Markdown grammar stay out of every other route's chunk. `apps/dashboard/eslint.config.mjs` already makes a static `@tiptap/*` import an error everywhere but `tiptap-surface.tsx`; this plan adds the new surface and `src/lib/markdown/**` to that exemption rather than weakening the rule.

**Tech Stack:** React 19, TanStack Router/Query, Tailwind 4, TipTap 3.31.3 (`@tiptap/react`, `@tiptap/starter-kit`, `@tiptap/pm` — already dependencies), vitest 5 + Testing Library + msw 2 (dashboard); NestJS 12, Mongoose 9, Jest 30 + supertest (API); Node 26, TypeScript 6.0.3.

New dashboard dependencies, versions read from `npm view <pkg> version` on 2026-09-20 and to be re-read before `npm i` (record any move in this header):

| Package | Version | Why |
| --- | --- | --- |
| `@tailwindcss/typography` | `0.5.20` | The `prose` classes three surfaces already carry produce nothing today, because the plugin was never installed. |
| `rehype-sanitize` | `6.0.0` | The preview must show what the SDK shows (§3.3). |
| `prosemirror-markdown` | `1.13.7` | `MarkdownParser` and `MarkdownSerializer` — the only library that lets every node and mark's output be written by hand, which §2's marker list requires. |
| `markdown-it` | `14.3.2` | **Not** the registry's latest (`15.0.2`): `prosemirror-markdown@1.13.7` depends on `markdown-it@^14.0.0`, and a second major would install a second copy and a second `@types/markdown-it`, so the parser the serialiser round-trips through would not be the parser the representability check runs. Pinned to the range `prosemirror-markdown` already resolves. |
| `@types/markdown-it` | `14.2.0` | `markdown-it` 14 ships no types; 14.2.0 is the latest of the matching major. |
| `@tiptap/extension-link` | `3.31.3` | |
| `@tiptap/extension-image` | `3.31.3` | |
| `@tiptap/extension-table`, `-table-row`, `-table-cell`, `-table-header` | `3.31.3` | |
| `@tiptap/extension-task-list`, `-task-item` | `3.31.3` | |

**The Markdown extension: none of the two wrappers.** Both exist and both fit TipTap 3 — the official `@tiptap/markdown@3.31.3` (peer-pinned to `@tiptap/core@3.31.3`) and the community `tiptap-markdown@0.9.0` (peer `@tiptap/core@^3.0.1`, built on `prosemirror-markdown@^1.11` and `markdown-it@^14`). Neither is used, and the reason is §2's last sentence — *"Nothing else is emitted."*

- `@tiptap/markdown@3.31.3` serialises through `marked`, an HTML-oriented pipeline with no `prosemirror-markdown`-style per-node/per-mark serialiser to configure. The emphasis character, the bullet marker, the fence style and the table padding are its choices, not ours, and a version bump could move any of them — which would rewrite every stored body on the next save.
- `tiptap-markdown@0.9.0` is the right shape (it *is* `prosemirror-markdown`) but ships no GFM table serialiser and falls back to emitting **raw HTML** for any node it cannot serialise. Raw HTML is exactly what §2 excludes and what §6 relies on never being emitted, and a silent HTML fallback would make a table round-trip into `<table>…</table>` in the stored body.

So the round trip is `prosemirror-markdown@1.13.7` + `markdown-it@14.3.2` driven by a ~40-line local TipTap `Extension` (`MarkdownIO`), with every token spec and every serialiser written in `src/lib/markdown/`. `markdown-it-task-lists@2.1.1` is **not** installed either: it injects `html_inline` checkbox tokens, which a `MarkdownParser` has no token spec for and which would be the same raw-HTML leak by another door. Task lists are a 30-line `markdown-it` core rule of our own (`src/lib/markdown/task-lists.ts`) that sets a `checked` attribute on the list item and emits no HTML at all.

**Spec:** `docs/superpowers/specs/2026-09-20-quillet-markdown-authoring-design.md` (binding) over `2026-09-12-quillet-file-storage-design.md` (slice 3: assets, the picker, the upload queue), `2026-09-14-quillet-private-assets-design.md` and `2026-09-09-quillet-cms-design.md` (v1: `md` is a string body). Rulings in `docs/superpowers/plans/*-rulings.md` apply — in particular 422 `fields` keyed by dotted request path with `_form` for the body as a whole, and `referenceField('')` = `content`.

**This plan runs after `docs/superpowers/plans/2026-09-20-quillet-draft-preview.md` has merged.** Its Task 6 lands in the same two files this plan's toolbar steps touch, and this plan builds on what it leaves:

- `apps/dashboard/src/components/editor/editor-toolbar.tsx` — `PreviewToggle`'s label is `{copy.contentPreview}` (`'Content preview'`), not `'Preview'`. This plan **adds** `ExpandToggle` and `PreviewOnlyToggle` to that file and changes nothing about `PreviewToggle`.
- `apps/dashboard/src/components/editor/document-editor.tsx` — `<WebsitePreviewButton slug env documentKey locale />` sits in `TopBarActions` between `<PublishControls>` and `<HistorySheet>`, and the narrow-layout `<TabsTrigger value="preview">` reads `{copy.contentPreview}`. This plan adds the `expanded` state and the `lg:grid-cols-…` switch in the same component and touches neither of those.
- `apps/dashboard/src/components/builder/use-builder-draft.ts` — untouched here.
- Draft preview's Task 6 explicitly leaves `markdown-editor.tsx`'s own `Preview` tab and `aria-label` alone; §3.4 of this plan's spec confirms that name. The `md` editor's preview stays **Preview**.

---

## Global Constraints

### The Markdown contract (spec §2, verbatim)

> GitHub-Flavored Markdown as `remark-parse` + `remark-gfm` read it and as `rehype-sanitize`'s default schema lets through (the SDK's `renderMarkdown`). The Visual editor reads and writes exactly that dialect: ATX headings (`#`–`######`), paragraphs, `**bold**`, `*italic*`, `~~strike~~`, inline `` `code` ``, links, images, ordered/unordered lists, task lists, fenced code blocks with a language, blockquotes, thematic breaks, GFM tables, hard breaks. Nothing else is emitted.

The exact markers the serialiser emits, which `src/lib/markdown/serialise.ts` holds as `MARKERS` and `test/markdown/serialise.test.ts` asserts one by one:

| Construct | Emitted as |
| --- | --- |
| Heading 1–6 | `#` … `######`, one space, the text, no closing hashes; never setext |
| Paragraph | the text, one blank line between blocks |
| Bold | `**text**` |
| Italic | `*text*` (never `_`) |
| Strikethrough | `~~text~~` |
| Inline code | `` `text` ``, backtick run widened only when the text itself holds backticks |
| Link | `[text](href)`, or `[text](href "title")` when a title is set |
| Image | `![alt](src)`, or `![alt](src "title")`; `alt` may be empty (`![](src)`) |
| Bullet list | `-` + one space; nested lists indented by two spaces |
| Ordered list | `1.` `2.` `3.` — incrementing, always `.`, never `)`; nested indented by three spaces |
| Task list item | `- [ ] ` unchecked, `- [x] ` checked (lower-case `x`) |
| Code block | three backticks, the language on the opening fence when the node has one, three backticks to close; never indented code |
| Blockquote | `> ` on every line, including blank ones inside the quote |
| Thematic break | `---` alone on its line |
| Table | leading and trailing `\|`; every cell padded with one space either side to the column's widest cell; the delimiter row `---`, `:--`, `:-:` or `--:` padded to the same width |
| Hard break | a single `\` at end of line, then the newline |
| Document | exactly one trailing `\n`, and no trailing spaces on any line; an empty document is `''` |

Escaping: a character that would otherwise open markup is escaped with `\` — `*`, `_`, `` ` ``, `[`, `]`, `<`, `&`, a leading `#`, a leading `-`/`+`/digit-dot at the start of a line, and `|` inside a table cell. Nothing else is escaped, so ordinary prose comes back out as it went in.

### The representability rule

A document is **representable** when every construct in it is one the editor's schema can hold. Raw HTML (`html_block`, `html_inline`), footnotes, math, definition lists, HTML comments and any `markdown-it` token with no entry in the parser's token spec make it non-representable, and the first one found names the notice.

A document is additionally **canonical** when `serialiseMarkdown(parseMarkdown(md)) === md` — byte for byte.

- **Non-representable** → the toggle is disabled on Visual and the document opens in Source under exactly this sentence, with `<what>` naming the first offending construct (`raw HTML`, `a footnote`, `math`, `a definition list`, `an HTML comment`):
  `This document uses Markdown the visual editor can't represent (<what>), so it opens in Source to keep it intact.`
- **Representable but not canonical** (`*` bullets, `_italic_`, a setext heading, an un-padded table) → Visual is offered, opening it changes nothing, and a one-line note sits under the toolbar:
  `Opening this in Visual will rewrite some Markdown spelling — list markers, emphasis, table padding — the first time you edit.`
  Resolved from the spec: §2 defines representable as "renders identically" while §3.1 wants a no-op open to be byte-identical. These are two different facts, so they are two flags; the byte guarantee below is what §3.1 actually needs, and it holds for both.
- **Representable and canonical** → Visual, silently.

### A no-op open never dirties

`onChange` is **never** called by mounting, parsing, serialising, switching mode or setting content. Three rules together, each with a test:

1. Content reaches the TipTap editor only through `setContent(doc, { emitUpdate: false })` and through the initial `content:` option.
2. `onUpdate` — the only place `onChange` is called — additionally compares: `if (next === lastValue.current) return`. So a transaction that re-serialises to the stored bytes (a cursor move, an undo back to the start) reports nothing.
3. `trailingNode: false` on StarterKit, as `tiptap-surface.tsx` already sets it and for the same reason: it appends an empty paragraph nobody typed, which would dirty the draft on open and add a blank line on save.

Switching Visual → Source hands Source the serialised Markdown; if the serialisation equals the value the editor was given (the canonical case) nothing is reported, and if it does not (the non-canonical case) nothing is reported either — the mode switch is a view change, not an edit. The body is renormalised on the first real transaction, which is an edit the writer made.

### Public-only images, and the private sentence

Only a **public** asset may be inserted: a private asset's URL is signed and expires, so a Markdown body holding one would rot. One sentence, written once per side and quoted in three places:

`Private files can't be used in Markdown; make it public or use a component field.`

- Dashboard: `copy.privateNotInMarkdown` — the accessible description of a private tile in the Markdown image picker, which is `aria-disabled` and cannot be chosen.
- API: `PRIVATE_IN_MARKDOWN` in `apps/api/src/assets/markdown-asset-references.ts` — a 422 on the field `content` when an `md` or `text` body names a private asset's URL.

The Upload tab inside the picker uploads `visibility: 'public'` and offers no privacy choice; a paste or a drop into Visual uploads public into the project's default folder. Everything else about an upload is slice 3's unchanged: the sniffed MIME allow-list, the byte cap, the quota, the rate limit, the duplicate detection and the visibility-mismatch question.

### The asset-URL regex

Anchored on the two URL forms the API emits, and **built from the emitter** so the two cannot drift. `AssetUrls.urlOf(slug, id)` is `${ASSET_PUBLIC_URL ?? BASE_URL.replace(/\/$/, '')}/d/v1/<slug>/assets/<id>`; the matcher calls it once with a sentinel id, splits on the sentinel, escapes the prefix, and appends the id grammar and the optional query:

```
new RegExp(escape(prefix) + '([a-z2-7]{26})(?![A-Za-z0-9-_])(?:\\?[^\\s)\\]"\'<>]*)?', 'g')
```

The two forms are the bare URL and the same URL followed by `?…` (the signed form's `?exp=&sig=`, or a width variant). `[a-z2-7]{26}` is `ASSET_ID_PATTERN` without its anchors. The negative look-ahead is why `…/assets/<id>extra` is not a match. A URL on another host, or naming another project's slug, does not match the prefix and is left alone — it is just a link. The walk is one `matchAll` over the string, linear in the body size, and bounded by the same `MAX_CONTENT_BYTES` the JSON walk is bounded by; the ids are deduplicated before anything is looked up.

### Repo rules

- **Repo/branch:** `~/projects/Quillet/quillet-cms`, branch `feat/markdown-authoring` from `main` **after `feat/draft-preview` has merged**. **Never push mid-plan.** Merge locally when the final review is clean (standing authorisation).
- **Node 26** (`source ~/.nvm/nvm.sh && nvm use 26`); TypeScript 6.0.3; `docker compose up -d` for the API suites.
- **No AI/Claude attribution or session trailers in commit messages — ever.**
- **`npm run openapi` regenerates `openapi.json` and is committed with any contract change** (the drift test is byte-for-byte), followed by `npm run api:types` for `apps/dashboard/src/api/schema.d.ts`. Task 6 changes no schema — `_meta.assets` and `AssetReferencesView` already have the shapes it fills — so it runs `npm run openapi` and expects **no diff**; if there is one, it is committed.
- **Never two Jest runs at once**: `npm test -w apps/api` claims a Redis database per worker, and a second run would flush another's.
- **An API watcher is already running on port 3000 in this checkout.** Do not start, stop or restart it. Every dashboard command is workspace-scoped — `npm test -w apps/dashboard`, `npm run lint -w apps/dashboard`, `npm run build -w apps/dashboard`, `npm run e2e -w apps/dashboard` — never the turbo-wide `npm test` / `npm run build`, which would start a second API. Playwright's `webServer` reuses an existing server (`reuseExistingServer`), so `:3000` is left alone and only a stale `:5173` is ever killed.
- **Prettier** `{ semi: false, singleQuote: true, printWidth: 100, trailingComma: 'all' }`; comment voice matches the surrounding code — short docblocks that say *why*, never *what*.
- Spec paragraphs amended in the same commit as the code they describe.

---

## File Structure

```
apps/dashboard/src/lib/markdown/
  extensions.ts        MARKDOWN_EXTENSIONS — the TipTap extension list, and markdownSchema (getSchema of it)
  task-lists.ts        taskLists: a markdown-it core rule — `[ ]`/`[x]` become a `checked` attr, never HTML
  parse.ts             markdownIt(), TOKENS, markdownParser, parseMarkdown(md) → Node
  serialise.ts         MARKERS, NODE_SERIALISERS, MARK_SERIALISERS, serialiseTable(), serialiseMarkdown(doc) → string
  representable.ts     Representability, representabilityOf(md), UNREPRESENTABLE_NAMES, unrepresentableNotice(what)
  round-trip.ts        roundTrip(md) — parse + serialise in one call, for the check and the tests
apps/dashboard/src/components/editor/
  markdown-document-editor.tsx   MarkdownDocumentEditor — the md branch: mode, notice, toolbar, Expand, Preview only
  markdown-visual.tsx            MarkdownVisual — TipTap + MarkdownIO; the only module that imports @tiptap/*
  markdown-io.ts                 MarkdownIO — the TipTap Extension carrying getMarkdown()/setMarkdown()
  markdown-toolbar.tsx           MarkdownToolbar — the WAI-ARIA toolbar of §3.1
  markdown-image-button.tsx      MarkdownImageButton — the picker (public, image/*) with its Upload tab
  image-attributes-popover.tsx   ImageAttributesPopover — alt and title on a selected image
  use-markdown-mode.ts           useMarkdownMode(slug, key, locale, representable) — the remembered mode
  use-image-paste.ts             useImagePaste({ slug, onInserted }) — paste and drop through the upload queue
  markdown-editor.tsx            MODIFIED: exports MarkdownSource; previewOnly and sanitised preview
  editor-toolbar.tsx             MODIFIED: + ExpandToggle, + PreviewOnlyToggle
  document-body.tsx              MODIFIED: the md branch renders MarkdownDocumentEditor; expanded props
  document-editor.tsx            MODIFIED: expanded state; the grid drops the aside while expanded; Escape
apps/dashboard/src/components/media/
  asset-picker.tsx               MODIFIED: `chooseOnly`/`refusal` so a tile can be listed and not choosable
  upload-dialog.tsx              MODIFIED: `lockVisibility` hides the privacy toggle and pins public
apps/dashboard/src/lib/copy.ts   MODIFIED: privateNotInMarkdown, markdownRespelling
apps/dashboard/src/styles.css    MODIFIED: @plugin "@tailwindcss/typography"; @utility prose-quillet
apps/dashboard/eslint.config.mjs MODIFIED: the @tiptap/* exemption covers markdown-visual.tsx, markdown-io.ts, src/lib/markdown/**
apps/dashboard/test/
  markdown/corpus.ts             CANONICAL — the dialect written as the serialiser writes it, read by three files
  markdown/round-trip.test.ts    the canonical corpus — serialise(parse(md)) === md
  markdown/serialise.test.ts     the markers of §2, one assertion each
  markdown/representable.test.ts raw HTML, footnotes, math, comments; canonical vs representable
  markdown/render-equal.test.tsx the wider corpus — render(serialise(parse(md))) === render(md)
  editor/markdown-visual.test.tsx        mode toggle, notice, toolbar actions, the no-op guarantee
  editor/markdown-images.test.tsx        picker (public only), Upload tab, paste, the private refusal
  editor/markdown-expand.test.tsx        Expand, Preview only, Escape
  editor/markdown-editor.test.tsx        MODIFIED: still the Source view's own test
  setup.ts                               MODIFIED: markdown-visual joins the preloaded lazy chunks
apps/dashboard/e2e/
  markdown-authoring.spec.ts     the browser walk: Visual → Source → save → publish
  component-states.spec.ts       MODIFIED: the Visual surface and its toolbar at 1280 and 1024
  a11y.spec.ts                   MODIFIED: the Visual surface, the image picker, the expanded layout
apps/api/src/assets/
  markdown-asset-references.ts   assetUrlMatcher(), collectMarkdownAssetReferences(), PRIVATE_IN_MARKDOWN
  asset-urls.ts                  MODIFIED: matcherFor(slug) built from urlOf with a sentinel
  assets.service.ts              MODIFIED: references() walks a string body too
apps/api/src/documents/
  documents.service.ts           MODIFIED: assertAssets loses `type !== 'json'`; the URL walk for md/text
  resolver.service.ts            MODIFIED: inlineAssets reports a string body's ids in _meta.assets
apps/api/src/import/
  import-commit.service.ts       MODIFIED: an imported md body records its ids in assets[] too
apps/api/test/
  markdown-asset-references.spec.ts   the matcher and the walk, as units
  assets-markdown.e2e-spec.ts         the save, the refusal, the foreign URL, references, delete, _meta
apps/dashboard/src/components/media/asset-used-by.tsx   MODIFIED: an empty path draws no line
docs/feature-status.md            MODIFIED: a "Markdown authoring" row
README.md                         MODIFIED: step 10 of the walk-through, and the editor section
docs/superpowers/specs/2026-09-20-quillet-markdown-authoring-design.md   amended where a ruling settles a gap
```

---

### Task 1: Typography, and a preview that shows what the site will show

The smallest visible improvement, first: the `prose` classes three surfaces already carry start working, and the preview stops showing markup the SDK strips.

**Files:**
- Modify: `apps/dashboard/package.json`, `apps/dashboard/src/styles.css`, `apps/dashboard/src/components/editor/markdown-editor.tsx`
- Test: `apps/dashboard/test/editor/markdown-editor.test.tsx`

**Interfaces:**
- Consumes: `ReactMarkdown`, `remarkGfm` (already imported by `markdown-editor.tsx`).
- Produces: the `prose-quillet` utility; a sanitised `Preview`.

- [ ] **Step 1: Branch and dependencies**

```bash
cd ~/projects/Quillet/quillet-cms && git checkout main && git pull --ff-only && git checkout -b feat/markdown-authoring
source ~/.nvm/nvm.sh && nvm use 26
npm view @tailwindcss/typography version && npm view rehype-sanitize version   # confirm 0.5.20 / 6.0.0
npm i -w apps/dashboard @tailwindcss/typography@0.5.20 rehype-sanitize@6.0.0
```

If either number has moved, install the number the registry gives and correct this plan's Tech Stack table in the same commit.

- [ ] **Step 2: The failing test**

Add to `apps/dashboard/test/editor/markdown-editor.test.tsx`:

```tsx
  it('previews what the site will render, not what the body says', () => {
    // The dashboard's preview and the SDK's renderMarkdown must agree, or a
    // `<script>` previews here and vanishes there — which is the worst way to
    // find out that the two pipelines were never the same one.
    render(
      <MarkdownEditor
        value={'# Title\n\n<script>alert(1)</script>\n\n<em>kept</em>\n'}
        onChange={() => {}}
      />,
    )
    const preview = screen.getByRole('region', { name: 'Preview' })

    expect(preview.querySelector('script')).toBeNull()
    expect(preview.textContent).not.toContain('alert(1)')
    // The default schema keeps ordinary markup: sanitising is not escaping.
    expect(preview.querySelector('em')).not.toBeNull()
  })
```

```bash
npm test -w apps/dashboard -- editor/markdown-editor    # fails: the script survives
```

- [ ] **Step 3: The plugin and the tokens**

`apps/dashboard/src/styles.css`, after the `@import` block and before `@custom-variant`:

```css
@plugin "@tailwindcss/typography";
```

And after the `--on-muted` block, before `@layer base`:

```css
/**
 * The dashboard's own typography, as a `prose` modifier.
 *
 * The plugin ships a grey scale of its own, which is a second palette beside
 * the one every other surface is painted from: a heading in a Markdown preview
 * would be a different black from the heading beside it, and neither theme
 * would be the one the tokens describe. So the variables the plugin reads are
 * pointed at the tokens, once, and `prose-quillet` is what every prose surface
 * carries — the preview, the Visual editor and the rich text field.
 *
 * `--tw-prose-invert-*` as well, because `dark:prose-invert` swaps the whole
 * set: without them the dark theme falls back to the plugin's greys and the
 * work above is undone by one class.
 */
@utility prose-quillet {
  --tw-prose-body: var(--foreground);
  --tw-prose-headings: var(--foreground);
  --tw-prose-lead: var(--muted-foreground);
  --tw-prose-links: var(--primary);
  --tw-prose-bold: var(--foreground);
  --tw-prose-counters: var(--muted-foreground);
  --tw-prose-bullets: var(--muted-foreground);
  --tw-prose-hr: var(--border);
  --tw-prose-quotes: var(--foreground);
  --tw-prose-quote-borders: var(--border);
  --tw-prose-captions: var(--muted-foreground);
  --tw-prose-code: var(--foreground);
  --tw-prose-pre-code: var(--foreground);
  --tw-prose-pre-bg: var(--muted);
  --tw-prose-th-borders: var(--border);
  --tw-prose-td-borders: var(--border);
  --tw-prose-invert-body: var(--foreground);
  --tw-prose-invert-headings: var(--foreground);
  --tw-prose-invert-lead: var(--muted-foreground);
  --tw-prose-invert-links: var(--primary);
  --tw-prose-invert-bold: var(--foreground);
  --tw-prose-invert-counters: var(--muted-foreground);
  --tw-prose-invert-bullets: var(--muted-foreground);
  --tw-prose-invert-hr: var(--border);
  --tw-prose-invert-quotes: var(--foreground);
  --tw-prose-invert-quote-borders: var(--border);
  --tw-prose-invert-captions: var(--muted-foreground);
  --tw-prose-invert-code: var(--foreground);
  --tw-prose-invert-pre-code: var(--foreground);
  --tw-prose-invert-pre-bg: var(--muted);
  --tw-prose-invert-th-borders: var(--border);
  --tw-prose-invert-td-borders: var(--border);
}
```

- [ ] **Step 4: The sanitised preview, and the class on all three surfaces**

`markdown-editor.tsx` — the import and the `Preview` component:

```tsx
import rehypeSanitize from 'rehype-sanitize'
```

```tsx
/**
 * The preview, as a landmark of its own.
 *
 * Named and labelled rather than a bare `<div>`: it is a second copy of the
 * same document, and a screen reader moving through the page has to be able to
 * tell which of the two it has landed in.
 *
 * Sanitised with the default schema, which is the SDK's `renderMarkdown`
 * pipeline and not a precaution: without it a `<script>` in a body previews
 * here and vanishes on the site, so the one screen whose job is to say what
 * the reader will see would be the one screen that lies about it.
 */
function Preview({ value, className }: { value: string; className?: string }) {
  return (
    <div
      aria-label="Preview"
      role="region"
      className={cn(
        'prose prose-sm prose-quillet dark:prose-invert h-full max-w-none overflow-auto rounded-lg border p-4',
        className,
      )}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]}>
        {value}
      </ReactMarkdown>
    </div>
  )
}
```

(`import { cn } from 'cn'` at the top; the `className` parameter is what Task 5's **Preview only** widens with.)

`tiptap-surface.tsx` — the editor's `class` attribute gains the modifier beside the classes it already has:

```tsx
        class: 'prose prose-sm prose-quillet dark:prose-invert min-h-32 max-w-none p-3 focus:outline-none',
```

- [ ] **Step 5: Verify and commit**

```bash
npm test -w apps/dashboard -- editor/markdown-editor
npm test -w apps/dashboard -- schema-form/richtext
npm run lint -w apps/dashboard
npm run build -w apps/dashboard
```

```bash
git add apps/dashboard
git commit -m "feat: real typography, and a preview that sanitises like the site

The prose classes three surfaces carried produced nothing: the typography
plugin was never installed. prose-quillet points the plugin's variables at the
dashboard's own tokens in both themes, so a heading in a preview is the same
black as the heading beside it. The preview also gains rehype-sanitize with the
default schema, which is the SDK's pipeline — a script in a body used to
preview in the dashboard and vanish on the site."
```

---

### Task 2: The Markdown round trip — parser, serialiser, representability

Pure modules, no React, no TipTap React. Written test-first against a corpus, because every later task trusts the byte guarantee this one establishes.

**Files:**
- Create: `apps/dashboard/src/lib/markdown/{extensions.ts, task-lists.ts, parse.ts, serialise.ts, representable.ts, round-trip.ts}`
- Modify: `apps/dashboard/package.json`, `apps/dashboard/eslint.config.mjs`
- Test: `apps/dashboard/test/markdown/{round-trip.test.ts, serialise.test.ts, representable.test.ts, render-equal.test.tsx}`

**Interfaces:**
- Consumes: `@tiptap/core`'s `getSchema` and `Extension`; `@tiptap/starter-kit`; the six extension packages; `prosemirror-markdown`'s `MarkdownParser` / `MarkdownSerializer` / `MarkdownSerializerState`; `markdown-it`.
- Produces:
  - `MARKDOWN_EXTENSIONS: Extensions` and `markdownSchema: Schema`
  - `parseMarkdown(markdown: string): Node`
  - `serialiseMarkdown(doc: Node): string`
  - `MARKERS` — the frozen record the marker test reads
  - `roundTrip(markdown: string): string`
  - `type Representability = { representable: true; canonical: boolean } | { representable: false; what: string }`
  - `representabilityOf(markdown: string): Representability`
  - `unrepresentableNotice(what: string): string`

- [ ] **Step 1: Dependencies and the lint exemption**

```bash
for p in prosemirror-markdown markdown-it @types/markdown-it \
  @tiptap/extension-link @tiptap/extension-image \
  @tiptap/extension-table @tiptap/extension-table-row \
  @tiptap/extension-table-cell @tiptap/extension-table-header \
  @tiptap/extension-task-list @tiptap/extension-task-item; do
  echo "$p $(npm view "$p" version)"
done
npm i -w apps/dashboard prosemirror-markdown@1.13.7 markdown-it@14.3.2 \
  @tiptap/extension-link@3.31.3 @tiptap/extension-image@3.31.3 \
  @tiptap/extension-table@3.31.3 @tiptap/extension-table-row@3.31.3 \
  @tiptap/extension-table-cell@3.31.3 @tiptap/extension-table-header@3.31.3 \
  @tiptap/extension-task-list@3.31.3 @tiptap/extension-task-item@3.31.3
npm i -w apps/dashboard -D @types/markdown-it@14.2.0
npm ls markdown-it -w apps/dashboard     # one copy, at 14.x — the reason 15 was not taken
```

`apps/dashboard/eslint.config.mjs` — the last block's `files` list grows, and its docblock gains a sentence:

```js
  {
    // The files the rule above exists to create.
    //
    // A guard that says "reach TipTap through `React.lazy`" has to allow the
    // modules on the other side of that `lazy()` to import it: the rich text
    // boundary is `tiptap-surface.tsx`, and the Markdown one is
    // `markdown-visual.tsx` plus the round-trip library it is built on —
    // `src/lib/markdown/` derives its ProseMirror schema from the same
    // extension list the editor mounts, so the two can never describe
    // different documents. `document-body.tsx` reaches all of it through one
    // `lazy()`, so it is already a chunk of its own. Every other module under
    // `src/` is still an error.
    files: [
      'src/components/schema-form/tiptap-surface.tsx',
      'src/components/editor/markdown-visual.tsx',
      'src/components/editor/markdown-io.ts',
      'src/lib/markdown/**/*.ts',
    ],
    rules: { 'no-restricted-imports': 'off' },
  },
```

- [ ] **Step 2: The failing corpus test**

`apps/dashboard/test/markdown/corpus.ts` — the corpus is its own module because three test files read it and a second copy would be a second contract (fenced here with five backticks, because the corpus itself holds fences):

`````ts
/**
 * The canonical corpus: Markdown written exactly as the serialiser writes it.
 *
 * `serialise(parse(md)) === md` for every entry, which is the guarantee the
 * whole feature stands on — a document that opens in Visual and is closed
 * without an edit is byte-for-byte the document that was stored, so autosave
 * has nothing to save and no version is invented (spec §3.1, §8.2).
 */
export const CANONICAL: Record<string, string> = {
  headings: '# One\n\n## Two\n\n### Three\n\n#### Four\n\n##### Five\n\n###### Six\n',
  paragraphs: 'First paragraph.\n\nSecond paragraph.\n',
  marks: 'A **bold** and an *italic* and a ~~strike~~ and a `code` word.\n',
  nestedMarks: '***Both*** at once, and **bold with *italic* inside**.\n',
  link: 'See [the docs](https://example.com/docs).\n',
  linkTitle: 'See [the docs](https://example.com/docs "The docs").\n',
  image: '![A dot](https://cdn.example.com/d/v1/acme/assets/aaaaaaaaaaaaaaaaaaaaaaaaaa)\n',
  imageNoAlt: '![](https://cdn.example.com/dot.png)\n',
  imageTitle: '![A dot](https://cdn.example.com/dot.png "A dot")\n',
  bullets: '- One\n- Two\n- Three\n',
  nestedBullets: '- One\n  - One a\n  - One b\n- Two\n',
  ordered: '1. One\n2. Two\n3. Three\n',
  nestedOrdered: '1. One\n   1. One a\n   2. One b\n2. Two\n',
  mixedNesting: '- One\n  1. One a\n  2. One b\n- Two\n',
  tasks: '- [ ] Not done\n- [x] Done\n',
  tasksNested: '- [ ] Parent\n  - [x] Child\n',
  quote: '> A quotation.\n>\n> Its second paragraph.\n',
  quoteNested: '> Outer.\n>\n> > Inner.\n',
  code: '```ts\nconst a = 1\n```\n',
  codeNoLanguage: '```\nplain\n```\n',
  codeWithBackticks: '````\n```\n````\n',
  rule: 'Above.\n\n---\n\nBelow.\n',
  table:
    '| Name  | Size | Note  |\n| :---- | ---: | :---: |\n| One   |    1 | first |\n| Two   |   22 | next  |\n',
  tableDefaultAlign: '| A | B |\n| --- | --- |\n| 1 | 2 |\n',
  hardBreak: 'One line\\\nand the next.\n',
  escapes: 'A literal \\*star\\*, a \\[bracket\\] and a \\`tick\\`.\n',
  leadingHash: '\\# Not a heading.\n',
  everything:
    '# Guide\n\nAn *intro* paragraph with [a link](https://example.com).\n\n' +
    '## Steps\n\n1. First\n2. Second\n\n- [ ] Check this\n- [x] Checked\n\n' +
    '> A note.\n\n```sh\nnpm run build\n```\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n---\n\nDone.\n',
}
`````

`apps/dashboard/test/markdown/round-trip.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { roundTrip } from '@/lib/markdown/round-trip'
import { CANONICAL } from './corpus'

describe('the Markdown round trip', () => {
  for (const [name, markdown] of Object.entries(CANONICAL)) {
    it(`is byte-identical for ${name}`, () => {
      expect(roundTrip(markdown)).toBe(markdown)
    })
  }

  it('is idempotent on a body it has already normalised', () => {
    // A non-canonical spelling settles in one pass, never oscillating between
    // two — which is what makes "rewritten once, on the first edit" true.
    const once = roundTrip('* One\n* Two\n\n_italic_\n')
    expect(roundTrip(once)).toBe(once)
    expect(once).toBe('- One\n- Two\n\n*italic*\n')
  })

  it('ends every document in exactly one newline, however it arrived', () => {
    expect(roundTrip('Text')).toBe('Text\n')
    expect(roundTrip('Text\n\n\n')).toBe('Text\n')
  })

  it('leaves no trailing whitespace on any line', () => {
    const out = roundTrip(CANONICAL.everything)
    for (const line of out.split('\n')) expect(line).toBe(line.replace(/[ \t]+$/, ''))
  })
})
```

```bash
npm test -w apps/dashboard -- markdown/round-trip     # fails: no module
```

- [ ] **Step 3: The schema**

`apps/dashboard/src/lib/markdown/extensions.ts`:

```ts
import { getSchema, type Extensions } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import Link from '@tiptap/extension-link'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import { TaskItem, TaskList } from '@tiptap/extension-task-list'

/**
 * Exactly the dialect of §2, as ProseMirror nodes and marks.
 *
 * One list, read twice: the editor mounts it and the round trip derives its
 * schema from it. Two lists would eventually describe two different documents
 * — a node the editor can make and the serialiser cannot write is a body that
 * saves as something else — so there is one, and it lives beside the parser
 * rather than beside the React component.
 *
 * `trailingNode: false` for the reason `tiptap-surface.tsx` gives: it appends
 * an empty paragraph nobody typed, which would dirty the draft on open and add
 * a blank line to every body on save.
 *
 * `codeBlock` keeps its `language` attribute because a fence carries one;
 * `underline` is off because Markdown has no underline and StarterKit's would
 * be a mark with nothing to serialise it to. `Link` is `openOnClick: false`:
 * this is an editor, and following a link out of a half-written document is
 * never what a click in one meant.
 */
export const MARKDOWN_EXTENSIONS: Extensions = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3, 4, 5, 6] },
    codeBlock: { languageClassPrefix: 'language-' },
    link: false,
    underline: false,
    trailingNode: false,
  }),
  Link.configure({ openOnClick: false, protocols: ['http', 'https', 'mailto', 'tel'] }),
  Image.configure({ inline: false, allowBase64: false }),
  Table.configure({ resizable: false }),
  TableRow,
  TableHeader,
  TableCell,
  TaskList,
  TaskItem.configure({ nested: true }),
]

/** The same list as a ProseMirror schema, for the parser and the serialiser. */
export const markdownSchema = getSchema(MARKDOWN_EXTENSIONS)
```

(If `@tiptap/extension-table` 3.31.3 does not export `TableCell`/`TableHeader`/`TableRow` from its root, import each from its own package — `@tiptap/extension-table-row` etc. — which is why all four are installed. Check the package's `exports` before writing the import; do not guess.)

- [ ] **Step 4: The task-list rule**

`apps/dashboard/src/lib/markdown/task-lists.ts`:

```ts
import type MarkdownIt from 'markdown-it'
import type Token from 'markdown-it/lib/token.mjs'

/**
 * GFM task lists, without a single byte of HTML.
 *
 * The plugin everyone reaches for (`markdown-it-task-lists`) turns a checkbox
 * into `html_inline` tokens, and a `MarkdownParser` has no token spec for
 * those — so the checkbox would either crash the parse or arrive as raw HTML
 * in a dialect that forbids it (§2). This rule does the other thing: it takes
 * the `[ ] ` or `[x] ` off the front of the item's first paragraph and records
 * the answer as an attribute on the item, which the parser maps to a
 * `taskItem` node and the serialiser writes back out.
 *
 * Only ever the *first* inline child of a list item in a bullet list, and only
 * when the marker is followed by a space: `- [x]` with nothing after it is a
 * link reference somebody is half-way through typing, and `- a [ ] b` is prose.
 */
const MARKER = /^\[([ xX])\] /

export function taskLists(md: MarkdownIt): void {
  md.core.ruler.after('inline', 'quillet_task_lists', (state) => {
    const tokens = state.tokens
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type !== 'list_item_open') continue
      // paragraph_open, inline — the shape of an item whose first block is a
      // paragraph. Anything else (a nested list first, a code block) is not a
      // task item however it starts.
      const inline = tokens[i + 2]
      if (tokens[i + 1]?.type !== 'paragraph_open' || inline?.type !== 'inline') continue
      const match = MARKER.exec(inline.content)
      if (!match) continue
      const first = inline.children?.[0]
      if (!first || first.type !== 'text' || !MARKER.test(first.content)) continue

      first.content = first.content.slice(match[0].length)
      inline.content = inline.content.slice(match[0].length)
      tokens[i].attrSet('data-checked', match[1] === ' ' ? 'false' : 'true')
      // The list itself, so the parser can tell a task list from a bullet one:
      // a list whose first item is checked is a task list, which is the rule
      // GFM renders by.
      const list = openListBefore(tokens, i)
      if (list) list.attrSet('data-task-list', 'true')
    }
    return false
  })
}

/** The `bullet_list_open` this item belongs to, by matching nesting backwards. */
function openListBefore(tokens: Token[], from: number): Token | null {
  let depth = 0
  for (let i = from - 1; i >= 0; i--) {
    const token = tokens[i]
    if (token.type === 'list_item_close') depth++
    else if (token.type === 'list_item_open') {
      if (depth === 0) continue
      depth--
    } else if (token.type === 'bullet_list_open' && depth === 0) return token
  }
  return null
}
```

- [ ] **Step 5: The parser**

`apps/dashboard/src/lib/markdown/parse.ts`:

```ts
import MarkdownIt from 'markdown-it'
import { MarkdownParser, type ParseSpec } from 'prosemirror-markdown'
import type { Node } from '@tiptap/pm/model'
import { markdownSchema } from './extensions'
import { taskLists } from './task-lists'

/**
 * The one `markdown-it` this feature parses with, GFM-shaped.
 *
 * `html: false` is the contract rather than a setting: a dialect that never
 * emits raw HTML must never *read* it either, or a paste would round-trip
 * markup the SDK's sanitiser strips. With it off, `markdown-it` hands raw HTML
 * back as ordinary text, and `representabilityOf` catches it before the editor
 * is offered at all.
 *
 * `linkify: false` because a bare URL is a bare URL: turning it into a link
 * would be the parser inventing a mark the body never carried, and the
 * serialiser would then write brackets nobody typed.
 *
 * Tables and strikethrough are markdown-it's own GFM defaults; task lists are
 * ours (`task-lists.ts`).
 */
export function markdownIt(): MarkdownIt {
  return new MarkdownIt('commonmark', { html: false, linkify: false, typographer: false })
    .enable(['table', 'strikethrough'])
    .use(taskLists)
}

/**
 * Every token the dialect has, and nothing else.
 *
 * The absence of an entry is the representability check: `MarkdownParser`
 * throws on a token it has no spec for, and `html_block`, `html_inline`,
 * `footnote_ref` and the rest are exactly the tokens that are missing here.
 */
export const TOKENS: Record<string, ParseSpec> = {
  paragraph: { block: 'paragraph' },
  heading: { block: 'heading', getAttrs: (token) => ({ level: Number(token.tag.slice(1)) }) },
  blockquote: { block: 'blockquote' },
  hr: { node: 'horizontalRule' },
  hardbreak: { node: 'hardBreak' },
  softbreak: { ignore: true },
  fence: {
    block: 'codeBlock',
    getAttrs: (token) => ({ language: token.info.trim() || null }),
    noCloseToken: true,
  },
  code_block: { block: 'codeBlock', getAttrs: () => ({ language: null }), noCloseToken: true },
  bullet_list: {
    block: 'bulletList',
    getAttrs: (token) => ({ 'data-task-list': token.attrGet('data-task-list') }),
  },
  ordered_list: {
    block: 'orderedList',
    getAttrs: (token) => ({ start: Number(token.attrGet('start') ?? 1) }),
  },
  list_item: { block: 'listItem' },
  image: {
    node: 'image',
    getAttrs: (token) => ({
      src: token.attrGet('src'),
      title: token.attrGet('title'),
      alt: token.children?.[0]?.content ?? '',
    }),
  },
  table: { block: 'table' },
  tr: { block: 'tableRow' },
  th: { block: 'tableHeader', getAttrs: (token) => ({ alignment: alignmentOf(token.attrGet('style')) }) },
  td: { block: 'tableCell', getAttrs: (token) => ({ alignment: alignmentOf(token.attrGet('style')) }) },
  em: { mark: 'italic' },
  strong: { mark: 'bold' },
  s: { mark: 'strike' },
  link: {
    mark: 'link',
    getAttrs: (token) => ({ href: token.attrGet('href'), title: token.attrGet('title') }),
  },
  code_inline: { mark: 'code', noCloseToken: true },
}

/** `text-align:right` → `right`, and nothing → `null` (the default column). */
function alignmentOf(style: string | null): 'left' | 'center' | 'right' | null {
  if (style === null) return null
  const match = /text-align:\s*(left|center|right)/.exec(style)
  return match ? (match[1] as 'left' | 'center' | 'right') : null
}

const parser = new MarkdownParser(markdownSchema, markdownIt(), TOKENS)

/**
 * The stored string as a ProseMirror document.
 *
 * Throws where `representabilityOf` would have said no, so every caller checks
 * first: this is the parse the editor mounts, and a throw here is a document
 * the editor was never supposed to be offered for.
 */
export function parseMarkdown(markdown: string): Node {
  return parser.parse(markdown)
}
```

The `bulletList` / `taskList` split: `TOKENS.bullet_list` cannot produce two different node types from one entry, so `parse.ts` post-processes — a `bulletList` carrying `data-task-list` and whose items carry `data-checked` becomes a `taskList` of `taskItem`s. Write that as a small `asTaskLists(doc: Node): Node` in `parse.ts`, applied inside `parseMarkdown` before the node is returned, with a docblock saying why it is a second pass (ProseMirror's token spec maps a token to one node type, and the list's type is decided by its items).

- [ ] **Step 6: The serialiser**

`apps/dashboard/src/lib/markdown/serialise.ts` — `MARKERS` frozen at the top so the marker test reads the source of truth, `NODE_SERIALISERS` and `MARK_SERIALISERS` covering every node and mark of `markdownSchema`, a hand-written `serialiseTable` that measures each column and pads it, and:

```ts
/**
 * The exact syntax of §2, in one place.
 *
 * Every one of these is a decision the contract makes rather than a default
 * the library happens to have: `prosemirror-markdown` writes `_italic_` and
 * `*` bullets out of the box, both of which are valid GFM and neither of which
 * is what a Quillet body holds. A library upgrade that changed one would
 * rewrite every stored document on its next save, so the values are written
 * here and asserted one by one in `serialise.test.ts`.
 */
export const MARKERS = Object.freeze({
  bold: '**',
  italic: '*',
  strike: '~~',
  code: '`',
  bullet: '-',
  orderedDelimiter: '.',
  fence: '```',
  quote: '> ',
  rule: '---',
  hardBreak: '\\',
  taskUnchecked: '- [ ] ',
  taskChecked: '- [x] ',
  bulletIndent: '  ',
  orderedIndent: '   ',
} as const)

/**
 * The document as the string that will be stored.
 *
 * `tightLists: true` and one trailing newline: a Markdown body is a file, and
 * a file ends in a newline exactly once. Trailing spaces are stripped line by
 * line at the end rather than avoided construct by construct — a hard break is
 * `\` here precisely so that no construct depends on invisible whitespace
 * surviving an editor, a linter or a copy-paste.
 */
export function serialiseMarkdown(doc: Node): string {
  const out = serializer.serialize(doc, { tightLists: true })
  return `${out.split('\n').map((line) => line.replace(/[ \t]+$/, '')).join('\n').replace(/\n+$/, '')}\n`
}
```

`round-trip.ts` is three lines: `export const roundTrip = (markdown: string) => serialiseMarkdown(parseMarkdown(markdown))`, with a docblock naming it as the representability check's engine and the corpus test's subject.

Iterate on the node and mark serialisers until every entry of `CANONICAL` passes. Table padding, nested-list indentation and the escape set are where the work is; the corpus is written to force each one.

- [ ] **Step 7: The marker test**

`apps/dashboard/test/markdown/serialise.test.ts` asserts `MARKERS` field by field against the literals above (so a library upgrade that changes a default is a red test, not a silent rewrite of every body), and asserts one serialisation per marker by building the node with `markdownSchema` and calling `serialiseMarkdown`. Include the two that a default would get wrong:

```ts
  it('writes italics with a star and bullets with a dash, whatever the library prefers', () => {
    // prosemirror-markdown's defaults are `_` and `*`. Both are valid GFM and
    // neither is the contract, so both are pinned — a change here would
    // rewrite every stored body on its next save.
    expect(MARKERS.italic).toBe('*')
    expect(MARKERS.bullet).toBe('-')
    expect(roundTrip('_a_\n')).toBe('*a*\n')
    expect(roundTrip('* a\n')).toBe('- a\n')
  })
```

- [ ] **Step 8: Representability**

`apps/dashboard/src/lib/markdown/representable.ts`:

```ts
import { markdownIt } from './parse'
import { roundTrip } from './round-trip'

/**
 * What a construct is called in the notice, in the words §3.1 uses.
 *
 * Keyed by the `markdown-it` token the parse produced, so the sentence names
 * what is actually in the document rather than a guess from a regular
 * expression over the source.
 */
export const UNREPRESENTABLE_NAMES: Record<string, string> = {
  html_block: 'raw HTML',
  html_inline: 'raw HTML',
  footnote_ref: 'a footnote',
  footnote_block: 'a footnote',
  footnote_open: 'a footnote',
  math_inline: 'math',
  math_block: 'math',
  dl_open: 'a definition list',
  dd_open: 'a definition list',
  dt_open: 'a definition list',
}

export type Representability =
  | { representable: true; canonical: boolean }
  | { representable: false; what: string }

/** The notice §3.1 words, with the offending construct named in it. */
export const unrepresentableNotice = (what: string): string =>
  `This document uses Markdown the visual editor can't represent (${what}), so it opens in Source to keep it intact.`

/**
 * Whether this body can be edited visually, and whether doing so would leave
 * it byte-identical.
 *
 * Two answers rather than one because §2 and §3.1 ask two different questions.
 * §2 asks whether the document *renders* the same after a round trip, which is
 * what decides whether Visual is offered at all; §3.1 asks whether the round
 * trip is byte-identical, which is what decides whether the writer is warned
 * that their `*` bullets will become `-` the first time they type. A document
 * that is representable but not canonical still opens in Visual and still
 * changes nothing until it is edited — the no-op guarantee is about `onChange`,
 * not about the parse.
 *
 * Raw HTML is caught by the token scan rather than by the parse throwing:
 * `html: false` turns it into text, which would round-trip as escaped literal
 * characters — a body that is quietly *changed* rather than one that fails
 * loudly, which is the one outcome this whole check exists to prevent.
 */
export function representabilityOf(markdown: string): Representability {
  const tokens = markdownIt().parse(markdown, {})
  const offender = firstUnrepresentable(tokens)
  if (offender !== null) return { representable: false, what: offender }
  // An HTML comment survives `html: false` as text that starts with `<!--`,
  // which no token type reports.
  if (/<!--/.test(markdown)) return { representable: false, what: 'an HTML comment' }
  try {
    return { representable: true, canonical: roundTrip(markdown) === markdown }
  } catch {
    // A token with no spec, which is the same answer in different words: the
    // parser could not hold it, so the editor must not be offered.
    return { representable: false, what: 'Markdown this editor does not know' }
  }
}
```

`firstUnrepresentable` walks the token list and its `children`, returns the first `UNREPRESENTABLE_NAMES` hit, and also returns `'raw HTML'` for any inline `text` token containing `<` immediately followed by a letter or `/` — the shape `html: false` leaves behind.

- [ ] **Step 9: The representability and render-equality tests**

`apps/dashboard/test/markdown/representable.test.ts`:

```ts
describe('representability', () => {
  it.each([
    ['raw HTML block', '<div>hi</div>\n', 'raw HTML'],
    ['raw HTML inline', 'A <span>word</span>.\n', 'raw HTML'],
    ['an HTML comment', '<!-- a note -->\n', 'an HTML comment'],
    ['a footnote', 'Text[^1]\n\n[^1]: The note.\n', 'a footnote'],
    ['math', 'Let $x = 1$ be.\n', 'math'],
  ])('refuses %s', (_name, markdown, what) => {
    const answer = representabilityOf(markdown)
    expect(answer.representable).toBe(false)
    if (!answer.representable) expect(answer.what).toBe(what)
  })

  it('accepts every construct of the contract, canonically', () => {
    const answer = representabilityOf(CANONICAL.everything)
    expect(answer).toEqual({ representable: true, canonical: true })
  })

  it('accepts another spelling of the same document, and says it is not canonical', () => {
    // `*` bullets and `_` emphasis render identically and are not what the
    // serialiser writes: Visual is offered, and the writer is told the spelling
    // moves the first time they edit.
    expect(representabilityOf('* One\n* Two\n\n_italic_\n')).toEqual({
      representable: true,
      canonical: false,
    })
  })

  it('words the notice as the spec does', () => {
    expect(unrepresentableNotice('raw HTML')).toBe(
      "This document uses Markdown the visual editor can't represent (raw HTML), so it opens in Source to keep it intact.",
    )
  })
})
```

Math: `markdown-it` in `commonmark` mode does not emit `math_inline` without a plugin, so `$x = 1$` parses as text and round-trips unchanged — which would make the case above pass for the wrong reason. Add an explicit `MATH = /(?<!\\)\$\$?[^$\n]+\$\$?/` check beside the HTML-comment one, in the same style and with a docblock saying the same thing: a construct another renderer treats as markup is a construct this editor must not silently claim.

`apps/dashboard/test/markdown/render-equal.test.tsx` renders both sides through the preview's own pipeline and compares the HTML:

```tsx
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeSanitize from 'rehype-sanitize'
import { roundTrip } from '@/lib/markdown/round-trip'

/** The SDK's pipeline, which is also the preview's (§2, §3.3). */
const html = (markdown: string) =>
  renderToStaticMarkup(
    <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]}>
      {markdown}
    </ReactMarkdown>,
  )

/**
 * The wider corpus: Markdown that is *not* how the serialiser writes it.
 *
 * Byte equality is the wrong question for these — the round trip is meant to
 * normalise them — so the question is the one §2 actually asks: does it still
 * render the same thing?
 */
const WIDER = [
  '* One\n* Two\n',
  '+ One\n+ Two\n',
  '1) One\n2) Two\n',
  'Setext\n======\n',
  '_italic_ and __bold__\n',
  '  - indented item\n',
  'A | B\n--- | ---\n1 | 2\n',
  '- [ ]  Extra space after the box\n',
  '~~~js\nconst a = 1\n~~~\n',
  'Trailing spaces  \nhard break\n',
]

describe('a normalised body renders the same as the body it came from', () => {
  for (const markdown of WIDER) {
    it(JSON.stringify(markdown), () => {
      expect(html(roundTrip(markdown))).toBe(html(markdown))
    })
  }
})
```

- [ ] **Step 10: Verify and commit**

```bash
npm test -w apps/dashboard -- markdown/
npm run lint -w apps/dashboard
npm run build -w apps/dashboard
```

```bash
git add apps/dashboard
git commit -m "feat: a Markdown round trip with the markers pinned

parse and serialise through prosemirror-markdown and a GFM markdown-it, with
every node, mark and marker written here rather than inherited: the library
writes _italic_ and * bullets by default, and a version bump that changed
either would rewrite every stored body on its next save. The corpus asserts
byte identity for the dialect the editor emits, and render equality for the
spellings it normalises. Representability is two answers, not one — whether
the editor can hold the document at all, and whether holding it is byte-
identical — because the spec asks both questions and they have different
consequences. Neither @tiptap/markdown nor tiptap-markdown is used: one
serialises through marked with no per-node control, the other emits raw HTML
for anything it cannot write, and raw HTML is what the contract excludes."
```

---

### Task 3: The Visual editor

**Files:**
- Create: `apps/dashboard/src/components/editor/{markdown-document-editor.tsx, markdown-visual.tsx, markdown-io.ts, markdown-toolbar.tsx, use-markdown-mode.ts}`
- Modify: `apps/dashboard/src/components/editor/{document-body.tsx, markdown-editor.tsx}`, `apps/dashboard/src/lib/copy.ts`, `apps/dashboard/test/setup.ts`
- Test: `apps/dashboard/test/editor/markdown-visual.test.tsx`

**Interfaces:**
- Consumes: `MARKDOWN_EXTENSIONS`, `parseMarkdown`, `serialiseMarkdown`, `representabilityOf`, `unrepresentableNotice`; `EditorToolbar`; `Tabs` primitives; `useEditor`, `EditorContent` (`@tiptap/react`).
- Produces:
  - `MarkdownDocumentEditor(props: MarkdownDocumentEditorProps)` — the same `{ value, onChange, readOnly, label }` `MarkdownEditor` takes, plus `slug`, `documentKey`, `locale`, `expanded`, `onExpandedChange`.
  - `MarkdownVisual({ value, onChange, readOnly, label, slug, contentAttributes })`
  - `MarkdownIO` — a TipTap `Extension` adding `editor.storage.markdown.get()` and the `setMarkdown` command.
  - `useMarkdownMode(slug, documentKey, locale, representable) → { mode, setMode, remembered }`
  - `MarkdownSource` — `markdown-editor.tsx`'s existing component, exported under its own name (the old `MarkdownEditor` export stays, because `markdown-field.tsx` uses it for a `x-quillet.widget: markdown` field and that widget is out of scope).

- [ ] **Step 1: The failing component test**

`apps/dashboard/test/editor/markdown-visual.test.tsx` — the whole of §7's "Component" bullet that is not about images or the expand toggles:

```tsx
import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MarkdownDocumentEditor } from '@/components/editor/markdown-document-editor'

const DOC = '# Guide\n\nAn intro.\n\n- One\n- Two\n'

function open(value: string, onChange = vi.fn()) {
  render(
    <MarkdownDocumentEditor
      slug="acme"
      documentKey="guides/intro"
      locale="en-US"
      value={value}
      onChange={onChange}
      expanded={false}
      onExpandedChange={() => {}}
    />,
  )
  return onChange
}

describe('a Markdown document', () => {
  it('opens in Visual, drawing structure rather than markup', async () => {
    open(DOC)
    expect(await screen.findByRole('tab', { name: 'Visual' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    const surface = screen.getByRole('textbox', { name: 'Document content' })
    // A heading is a heading: the `#` is gone and an `<h1>` is there.
    expect(within(surface).getByRole('heading', { level: 1, name: 'Guide' })).toBeInTheDocument()
    expect(surface.textContent).not.toContain('#')
    expect(within(surface).getAllByRole('listitem')).toHaveLength(2)
  })

  it('never reports a change for a document nobody edited', async () => {
    // Success criterion 2, and the reason the round trip is byte-identical:
    // mounting, parsing, serialising and switching mode are all views of the
    // same string, and none of them is an edit.
    const onChange = open(DOC)
    await screen.findByRole('tab', { name: 'Visual' })
    await userEvent.click(screen.getByRole('tab', { name: 'Source' }))
    await userEvent.click(screen.getByRole('tab', { name: 'Visual' }))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('serialises a toolbar action into the Markdown the contract names', async () => {
    const onChange = open('Plain.\n')
    const surface = await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(surface)
    await userEvent.keyboard('{Control>}a{/Control}')
    await userEvent.click(screen.getByRole('button', { name: 'Bold' }))

    expect(onChange).toHaveBeenLastCalledWith('**Plain.**\n')
  })

  it('turns typed Markdown into structure, and stores it as Markdown', async () => {
    const onChange = open('')
    const surface = await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(surface)
    await userEvent.keyboard('## Steps{Enter}- One{Enter}Two')

    expect(within(surface).getByRole('heading', { level: 2, name: 'Steps' })).toBeInTheDocument()
    expect(onChange).toHaveBeenLastCalledWith('## Steps\n\n- One\n- Two\n')
  })

  it('opens a document it cannot represent in Source, and says why', async () => {
    open('# Title\n\n<div>raw</div>\n')
    const source = await screen.findByRole('tab', { name: 'Source' })
    expect(source).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Visual' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('status')).toHaveTextContent(
      "This document uses Markdown the visual editor can't represent (raw HTML), so it opens in Source to keep it intact.",
    )
  })

  it('loses nothing in a document it cannot represent', async () => {
    const body = '# Title\n\n<div>raw</div>\n'
    const onChange = open(body)
    await screen.findByRole('tab', { name: 'Source' })
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('textbox', { name: 'Document content' }).textContent).toContain('<div>raw</div>')
  })

  it('warns before rewriting a spelling it will normalise', async () => {
    open('* One\n* Two\n')
    expect(await screen.findByRole('tab', { name: 'Visual' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      'Opening this in Visual will rewrite some Markdown spelling',
    )
  })

  it('remembers the mode per document', async () => {
    open(DOC)
    await userEvent.click(await screen.findByRole('tab', { name: 'Source' }))
    expect(window.localStorage.getItem('quillet.markdown-mode.acme.guides/intro.en-US')).toBe(
      'source',
    )

    cleanup()
    open(DOC)
    expect(await screen.findByRole('tab', { name: 'Source' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  it('shows a read-only body without a toolbar', async () => {
    render(
      <MarkdownDocumentEditor
        slug="acme"
        documentKey="guides/intro"
        locale="de-DE"
        value={DOC}
        onChange={() => {}}
        readOnly
        label={readOnlyLabel('en-US')}
        expanded={false}
        onExpandedChange={() => {}}
      />,
    )
    expect(await screen.findByRole('textbox', { name: 'en-US content, read-only' })).toHaveAttribute(
      'contenteditable',
      'false',
    )
    expect(screen.queryByRole('toolbar', { name: 'Formatting' })).toBeNull()
  })
})
```

(`cleanup` is imported from `@testing-library/react` at the top of the file — the same function `test/setup.ts` calls in its `afterEach` — so the second `open(DOC)` mounts a fresh editor against the `localStorage` the first one wrote.)

```bash
npm test -w apps/dashboard -- editor/markdown-visual     # fails: no module
```

- [ ] **Step 2: `MarkdownIO`**

`apps/dashboard/src/components/editor/markdown-io.ts` — a TipTap `Extension` with a `name: 'markdownIo'`, `addStorage()` returning `{ get: () => '' }` filled in `onCreate`, and `addCommands()` giving `setMarkdown(markdown: string)` which replaces the document with `parseMarkdown(markdown)` through a transaction marked `addToHistory: false`. Docblock: why the string conversion lives in an extension rather than in the component (the surface is one place, the editor may be recreated, and a command is what the mode switch and the outside-value effect both need).

- [ ] **Step 3: `MarkdownVisual`**

`apps/dashboard/src/components/editor/markdown-visual.tsx` — the only React module that imports `@tiptap/*`, and the one the lint exemption names. Shape it on `tiptap-surface.tsx`, which already solved the two hard parts:

```tsx
/**
 * A Markdown document, edited as what it means (spec §3.1).
 *
 * **What is stored is Markdown.** This editor keeps a ProseMirror document in
 * memory and serialises it on every transaction into the same
 * `onChange(markdown)` the CodeMirror view has always called — so autosave,
 * `If-Match` conflict detection and the version message flow are untouched, and
 * the bytes the CLI pulls are the bytes this editor wrote.
 *
 * **A no-op never dirties.** Three rules, each with a test. Content arrives
 * only through `content:` and `setMarkdown`, neither of which emits an update.
 * `onUpdate` compares its serialisation with the last value this editor was
 * given and says nothing when they match, so a cursor move or an undo back to
 * the start reports nothing. And `trailingNode` is off, for the reason
 * `tiptap-surface.tsx` gives: it appends a paragraph nobody typed.
 *
 * **The value coming home.** As in the rich text field, an incoming `value`
 * this editor produced is ignored however old it is — the draft echoes it back
 * a render or two later, and setting content from a stale echo throws away
 * every keystroke in between. Only a value it has never produced (a reload, a
 * conflict resolution, an edit made in Source) replaces what is on screen.
 *
 * It answers to `CONTENT_LABEL` — the same name the JSON, Markdown and text
 * surfaces already carry, from `content-label.ts`: which editor is on screen
 * is a consequence of the document's type and not something the person chose,
 * so the control they are typing into must not change its name underneath
 * them. A read-only body takes `readOnlyLabel(locale)` from the same module,
 * because a textbox called "Document content" that refuses every keystroke is
 * a bug to anybody who cannot see it.
 */
```

The editor:

```tsx
  const emitted = useRef<string[]>([])
  const last = useRef(value)
  const editor = useEditor({
    extensions: [...MARKDOWN_EXTENSIONS, MarkdownIO],
    content: parseMarkdown(value).toJSON(),
    editable: !readOnly,
    editorProps: {
      attributes: {
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': label ?? CONTENT_LABEL,
        class: 'prose prose-sm prose-quillet dark:prose-invert min-h-64 max-w-none p-4 focus:outline-none',
        ...(contentAttributes ?? {}),
      },
    },
    onUpdate: ({ editor: current }) => {
      const markdown = serialiseMarkdown(current.state.doc)
      if (markdown === last.current) return
      last.current = markdown
      emitted.current = [markdown, ...emitted.current].slice(0, REMEMBERED)
      onChange(markdown)
    },
    immediatelyRender: false,
  })
```

…plus the `useEffect` that calls `editor.commands.setMarkdown(value)` when `value` is neither the current serialisation nor one of `emitted.current`, clearing `emitted` and setting `last` when it does.

- [ ] **Step 4: `MarkdownToolbar`**

`apps/dashboard/src/components/editor/markdown-toolbar.tsx` — `role="toolbar"`, `aria-label="Formatting"`, one tab stop with arrow keys, exactly the pattern `tiptap-surface.tsx`'s `Toolbar` already implements (roving `tabIndex`, `Home`/`End`, `aria-pressed`). Lift the roving-focus logic into a small `useRovingToolbar(count)` hook in `markdown-toolbar.tsx` and have `tiptap-surface.tsx` import it, rather than a second copy: two toolbars with two implementations of the same WAI-ARIA pattern is how one of them drifts.

The controls, in §3.1's order: a paragraph/heading `NativeSelect` (Paragraph, Heading 1–6), Bold, Italic, Strikethrough, Code, Link (the same `LinkDialog` `tiptap-surface.tsx` has — lift it into `components/editor/link-dialog.tsx` and import it from both, for the same reason), Image (Task 4's `MarkdownImageButton`, passed in as a `ReactNode` prop so this file does not import the media library), Bulleted list, Numbered list, Task list, Quote, Code block, Table, Divider, Undo, Redo.

The table bubble menu: `BubbleMenu` from `@tiptap/react`, shown only when `editor.isActive('table')`, offering Add row above/below, Add column before/after, Delete row, Delete column, Delete table. Insert is `insertTable({ rows: 3, cols: 3, withHeaderRow: true })`.

Input rules are StarterKit's own and are on by default (`# `, `- `, `1. `, `> `, ` ``` `); add nothing for them. `TaskItem` brings `- [ ] `. Assert the typed-Markdown case in the test above rather than configuring anything.

- [ ] **Step 5: `useMarkdownMode`**

`apps/dashboard/src/components/editor/use-markdown-mode.ts`:

```ts
/** Where the remembered mode lives — one key per document, per locale. */
const keyFor = (slug: string, documentKey: string, locale: string) =>
  `quillet.markdown-mode.${slug}.${documentKey}.${locale}`
```

Default `visual` when representable and nothing is remembered; forced `source` and the toggle disabled on Visual when not. A remembered `visual` on a document that has since become non-representable (somebody pasted raw HTML in Source and saved) is overridden by the representability answer, never by the storage — the storage is a preference and the check is a fact. `useEditorView`'s `localStorage` handling in the same folder is the pattern to follow; `test/setup.ts` already clears `localStorage` after every test.

- [ ] **Step 6: `MarkdownDocumentEditor`, and the `md` branch**

`markdown-document-editor.tsx` holds the `Tabs` (`Visual` / `Source`), the `EditorToolbar` above them, the notice (`role="status"`, one of the two sentences or nothing) and the two panels. Visual is behind its own `React.lazy` inside this file, so a document that opens in Source never fetches ProseMirror; Source is the existing `MarkdownSource`.

`document-body.tsx`'s `md` branch:

```tsx
      ) : type === 'md' ? (
        <MarkdownDocumentEditor
          slug={slug}
          documentKey={documentKey}
          locale={locale}
          value={value}
          onChange={onChange}
          readOnly={readOnly}
          label={label}
          expanded={expanded}
          onExpandedChange={onExpandedChange}
        />
      ) : (
```

`DocumentBodyProps` gains `slug`, `documentKey`, `locale`, `expanded` and `onExpandedChange`, each documented as "Markdown only" in the style the existing "JSON only" props are, and `document-editor.tsx` passes them (`slug`, `doc.key`, `doc.locale`, and Task 5's state). The not-yet-translated screen passes them too — find it with `grep -rn "<DocumentBody" apps/dashboard/src` and give it `expanded={false}` and a no-op setter, since a read-only default-locale body has no toolbar to expand from.

`copy.ts` gains:

```ts
  /** What a body whose Markdown the Visual editor will renormalise is told (§3.1). */
  markdownRespelling:
    'Opening this in Visual will rewrite some Markdown spelling — list markers, emphasis, table padding — the first time you edit.',
```

- [ ] **Step 7: The preloaded chunk**

`apps/dashboard/test/setup.ts` — `markdown-visual` joins the list, for the reason the docblock there already gives:

```ts
    import('@/components/editor/markdown-visual'),
```

- [ ] **Step 8: Verify and commit**

```bash
npm test -w apps/dashboard -- editor/markdown
npm test -w apps/dashboard -- schema-form/richtext     # the lifted toolbar and link dialog
npm run lint -w apps/dashboard
npm run build -w apps/dashboard
```

```bash
git add apps/dashboard
git commit -m "feat: write a Markdown document in a visual editor

TipTap over the round trip of the previous commit: the document on screen is a
ProseMirror document and the document in the database is the same Markdown
string it always was, serialised into the onChange the editor already had — so
autosave, If-Match and the version flow are untouched. Source is one tab away
and unchanged. A body the editor cannot represent opens in Source under the
spec's sentence with the Visual tab disabled, and nothing is parsed, rewritten
or reported for it. Opening and closing a document without editing it calls
onChange zero times, which is the guarantee the byte-identical round trip was
built for. The roving toolbar and the link dialog are lifted out of
tiptap-surface rather than copied: two implementations of one WAI-ARIA pattern
is how one of them drifts."
```

---

### Task 4: Images — the picker, the Upload tab, paste and drop

**Files:**
- Create: `apps/dashboard/src/components/editor/{markdown-image-button.tsx, image-attributes-popover.tsx, use-image-paste.ts}`
- Modify: `apps/dashboard/src/components/media/{asset-picker.tsx, upload-dialog.tsx}`, `apps/dashboard/src/lib/copy.ts`, `apps/dashboard/src/components/editor/{markdown-toolbar.tsx, markdown-visual.tsx}`
- Test: `apps/dashboard/test/editor/markdown-images.test.tsx`, `apps/dashboard/test/media/asset-picker.test.tsx`

**Interfaces:**
- Consumes: `AssetPicker`, `useUploadQueue`, `UploadDialog`, `refuseUpload`, `rowName`, `useAssetMaxBytes`, `isPrivate`; `AssetView`.
- Produces:
  - `MarkdownImageButton({ slug, onInsert })` where `onInsert(asset: AssetView)` receives the whole view, so `src` is `asset.url` and `alt` is `asset.alt ?? ''` (§3.2).
  - `ImageAttributesPopover({ editor })` — alt and title on the selected image node.
  - `useImagePaste({ slug, editor })` — the paste/drop handler and the rows the panel draws.
  - `AssetPickerProps.refusal?: (asset: AssetView) => string | null` — a tile a caller will not accept, listed and not choosable.
  - `UploadDialogProps.lockVisibility?: 'public'`.

- [ ] **Step 1: The failing test**

`apps/dashboard/test/editor/markdown-images.test.tsx`, over the msw double (the asset handlers at `test/msw/handlers.ts:1989-2360` sniff real bytes, dedup by hash and answer the visibility mismatch, so nothing here needs a bespoke handler):

```tsx
import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fx } from '../msw/fixtures'
import { state } from '../msw/state'
import { renderWithClient } from '../render'
import { MarkdownDocumentEditor } from '@/components/editor/markdown-document-editor'
import { copy } from '@/lib/copy'

const url = (id: string) => `${window.location.origin}/d/v1/${fx.project.slug}/assets/${id}`

function open(onChange = vi.fn()) {
  renderWithClient(
    <MarkdownDocumentEditor
      slug={fx.project.slug}
      documentKey="guides/intro"
      locale="en-US"
      value={'Intro.\n'}
      onChange={onChange}
      expanded={false}
      onExpandedChange={() => {}}
    />,
  )
  return onChange
}

describe('an image in a Markdown document', () => {
  it('inserts the library file as its public delivery URL, with the file’s alt', async () => {
    const asset = fx.storedAsset({ name: 'hero.png', alt: 'A hero', visibility: 'public' })
    state.assets.push(asset)
    const onChange = open()

    await userEvent.click(await screen.findByRole('button', { name: 'Image' }))
    const dialog = await screen.findByRole('dialog', { name: /Choose an image/ })
    await userEvent.click(within(dialog).getByRole('option', { name: 'hero.png' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Choose' }))

    // The URL the API hands out, with no `?w=`: the site decides how to scale
    // (§2).
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(`Intro.\n\n![A hero](${url(asset.id)})\n`),
    )
  })

  it('lists a private file and refuses it, in the sentence the API uses', async () => {
    state.assets.push(fx.storedAsset({ name: 'secret.png', visibility: 'private' }))
    open()

    await userEvent.click(await screen.findByRole('button', { name: 'Image' }))
    const dialog = await screen.findByRole('dialog', { name: /Choose an image/ })
    const tile = within(dialog).getByRole('option', { name: /secret\.png/ })
    // Listed rather than filtered away: somebody who knows the file is there
    // has to learn why it cannot be used, not be told it does not exist.
    expect(tile).toHaveAttribute('aria-disabled', 'true')
    expect(tile).toHaveAccessibleDescription(copy.privateNotInMarkdown)

    await userEvent.click(tile)
    expect(within(dialog).getByRole('button', { name: 'Choose' })).toBeDisabled()
  })

  it('offers only images', async () => {
    state.assets.push(fx.storedAsset({ name: 'brochure.pdf', mime: 'application/pdf' }))
    state.assets.push(fx.storedAsset({ name: 'hero.png' }))
    open()

    await userEvent.click(await screen.findByRole('button', { name: 'Image' }))
    const dialog = await screen.findByRole('dialog', { name: /Choose an image/ })
    expect(within(dialog).queryByRole('option', { name: /brochure\.pdf/ })).toBeNull()
    expect(within(dialog).getByRole('option', { name: /hero\.png/ })).toBeInTheDocument()
  })

  it('uploads from the picker and inserts what landed, public and without asking', async () => {
    const onChange = open()
    await userEvent.click(await screen.findByRole('button', { name: 'Image' }))
    const dialog = await screen.findByRole('dialog', { name: /Choose an image/ })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Upload' }))

    const upload = await screen.findByRole('dialog', { name: 'Upload files' })
    // Public is the only answer a Markdown image can have, so there is nothing
    // to choose and nothing to get wrong (§3.2).
    expect(within(upload).queryByRole('radiogroup', { name: /visib/i })).toBeNull()
    await userEvent.upload(
      within(upload).getByLabelText(/Add files/),
      new File([fx.pngBytes2x2], 'fresh.png', { type: 'image/png' }),
    )
    await userEvent.click(within(upload).getByRole('button', { name: /^Upload/ }))

    await waitFor(() => {
      const [markdown] = onChange.mock.calls.at(-1) ?? []
      expect(markdown).toMatch(/!\[\]\(http.+\/assets\/[a-z2-7]{26}\)\n$/)
    })
    expect(state.assets.at(-1)!.visibility).toBe('public')
  })

  it('uploads a pasted image through the same queue and inserts it when it lands', async () => {
    const onChange = open()
    const surface = await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(surface)
    await userEvent.paste({
      files: [new File([fx.pngBytes2x2], 'pasted.png', { type: 'image/png' })],
    } as unknown as DataTransfer)

    await waitFor(() => {
      const [markdown] = onChange.mock.calls.at(-1) ?? []
      expect(markdown).toMatch(/!\[\]\(http.+\/assets\/[a-z2-7]{26}\)/)
    })
  })

  it('inserts nothing when an upload is refused, and says what the API said', async () => {
    state.uploadsUntilRateLimited = 0
    const onChange = open()
    const surface = await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(surface)
    await userEvent.paste({
      files: [new File([fx.pngBytes2x2], 'pasted.png', { type: 'image/png' })],
    } as unknown as DataTransfer)

    expect(await screen.findByText(/Too many uploads at once/)).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('edits the alt and the title of an image already in the body', async () => {
    const asset = fx.storedAsset({ name: 'hero.png', alt: 'A hero' })
    state.assets.push(asset)
    const onChange = vi.fn()
    renderWithClient(
      <MarkdownDocumentEditor
        slug={fx.project.slug}
        documentKey="guides/intro"
        locale="en-US"
        value={`![A hero](${url(asset.id)})\n`}
        onChange={onChange}
        expanded={false}
        onExpandedChange={() => {}}
      />,
    )
    await userEvent.click(await screen.findByRole('img', { name: 'A hero' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Image description' }))

    const alt = await screen.findByRole('textbox', { name: 'Alt text' })
    await userEvent.clear(alt)
    await userEvent.type(alt, 'A better hero')
    await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), 'Shown on hover')
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))

    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        `![A better hero](${url(asset.id)} "Shown on hover")\n`,
      ),
    )
  })
})
```

(Match `renderWithClient` and the picker's dialog title to what the existing `test/media/asset-picker.test.tsx` and `test/render.tsx` actually export and assert — read them first rather than trusting the names above.)

```bash
npm test -w apps/dashboard -- editor/markdown-images     # fails: no Image button
```

- [ ] **Step 2: A picker tile that can be listed and not chosen**

`asset-picker.tsx` gains one optional prop, threaded to `PickerBody`:

```tsx
  /**
   * Why this caller will not take a given file, or `null` — a file that is
   * *listed* and not choosable.
   *
   * The opposite of `accept`, deliberately. `accept` narrows the listing at the
   * API, which is right when a file of the wrong type is simply not what the
   * field is for; this is for a file that is the right kind and still cannot be
   * used, where a shorter list would read as a missing file. A Markdown image
   * is the case it exists for: a private file's URL is signed and expires, so
   * it cannot go in a body — and somebody who uploaded it five minutes ago has
   * to be told that rather than left looking for it (§3.2).
   */
  refusal?: (asset: AssetView) => string | null
```

In `PickerBody`, the option gains `aria-disabled`, an `aria-describedby` pointing at a visually hidden span holding the sentence, a `choose` that returns early for a refused file, a `Choose` button disabled when the highlighted file is refused, and `hover:border-ring/40` dropped for a refused tile. Keyboard navigation still reaches it — a disabled option a screen reader cannot land on cannot explain itself.

Add a case to `test/media/asset-picker.test.tsx` asserting the general behaviour (a `refusal` that names a file makes its tile `aria-disabled`, describes it, and refuses `Choose` and Enter), so the prop is covered where the picker is tested rather than only where Markdown uses it.

- [ ] **Step 3: An upload with nothing to decide about privacy**

`upload-dialog.tsx` gains `lockVisibility?: 'public'`. When set, `VisibilityToggle` is not rendered and `visibility` is the locked value; the `DialogDescription` becomes `Choose where these files go. They are uploaded as public files, because a Markdown body can only use a public file.` Everything else — the cap, the `accept`, the per-file alt, the refusals — is unchanged.

`copy.ts`:

```ts
  /**
   * What a private file in a Markdown image picker, and a private file's URL
   * in a saved Markdown body, are both told (§3.2, §4).
   *
   * One sentence on both sides of the wire: the API refuses the save with
   * exactly this, and a picker that refused with different words would read as
   * a second, unrelated rule.
   */
  privateNotInMarkdown:
    "Private files can't be used in Markdown; make it public or use a component field.",
```

- [ ] **Step 4: `MarkdownImageButton`**

Shaped on `insert-asset-button.tsx`, including its `returnFocus` trick — the editor takes focus with the image it inserts, and a focus scope on its way out would otherwise put the person back on the toolbar button:

```tsx
/**
 * The way to a picture (spec §3.2): the project's media library, or an upload
 * into it, by exactly the rules an upload already follows.
 *
 * `widget="image"` is what pins the listing to `image/*` — the picker already
 * derives the family from the widget, so there is no second filter here to
 * disagree with it. `refusal` is what makes a private file visible and
 * unusable rather than absent: its URL is signed and expires, so a body
 * holding one would work until it did not.
 *
 * What is inserted is the asset's `url` exactly as `AssetView` carries it — the
 * public delivery URL, no `?w=` variant, because the site decides how to scale
 * (§2) — and the file's own `alt` as the image's, which the popover then lets
 * this *use* of the file override.
 */
```

It renders a toolbar button (a `ReactNode` the toolbar places at the Image position) and the `AssetPicker` with `widget="image"`, `refusal={(asset) => (isPrivate(asset) ? copy.privateNotInMarkdown : null)}` and `uploadDefaults={{ lockVisibility: 'public' }}` (thread that through `PickerBody` to its `UploadDialog`, one more optional prop with a docblock).

- [ ] **Step 5: `useImagePaste`**

`use-image-paste.ts` — one hook holding a `useUploadQueue({ slug, onUploaded })` and returning `{ rows, summary, dismiss, retry, useExisting, handlePaste, handleDrop }`:

```ts
/**
 * A picture dropped or pasted into the text (spec §3.2).
 *
 * The same queue the picker and the Media page use, with the same client
 * pre-checks and the same `POST /assets` rules — because "by the same rules
 * uploads already follow" is the requirement, and a second upload path is how
 * one of them ends up missing the quota check.
 *
 * The insert waits for the upload to land: a placeholder node would be a body
 * naming a file that does not exist yet, and a failure would leave it there.
 * So a refusal inserts nothing and shows the API's own sentence in the panel,
 * which is where every other upload failure in the dashboard is already read.
 *
 * Only image files are taken. A pasted `.docx` is not an image and not this
 * editor's business; a paste carrying both text and a file is text, because
 * that is what every other editor does with it.
 */
```

`handlePaste` and `handleDrop` are wired into `MarkdownVisual`'s `editorProps.handlePaste` / `handleDrop`, returning `true` only when they took the event. `onUploaded(asset)` runs `editor.chain().focus().setImage({ src: asset.url, alt: asset.alt ?? '' }).run()`. `MarkdownVisual` renders `UploadPanel` below the surface with the queue's rows, exactly as `PickerBody` does, and the same `reviewHref`.

- [ ] **Step 6: `ImageAttributesPopover`**

A `Popover` opened from a toolbar button labelled `Image description`, enabled only while an image node is selected, with `Alt text` and `Title` inputs prefilled from `editor.getAttributes('image')` and an `Apply` that runs `updateAttributes('image', { alt, title })`. An empty title is `null`, not `''`, so the serialiser writes `![alt](src)` rather than `![alt](src "")`. Its docblock says why alt lives on the *use* and not only on the file: one photo in two documents is two descriptions, which is the same rule `AssetUse.alt` encodes for JSON bodies.

- [ ] **Step 7: Verify and commit**

```bash
npm test -w apps/dashboard -- editor/markdown-images
npm test -w apps/dashboard -- media/asset-picker
npm test -w apps/dashboard -- media/upload-queue
npm run lint -w apps/dashboard
```

```bash
git add apps/dashboard
git commit -m "feat: put a picture in a Markdown document

The media library picker, pinned to images, with the project's upload dialog
behind an Upload tab and the same queue, pre-checks and POST /assets rules
every other upload follows — no second path that could miss the quota. A
pasted or dropped image goes up the same way and is inserted when it lands,
never before: a placeholder naming a file that does not exist yet is a body
that is wrong until it is right, and a failure would leave it wrong. A private
file is listed and refused rather than filtered away, in the sentence the API
refuses the save with, because somebody who uploaded it five minutes ago has
to learn why it cannot be used instead of hunting for it."
```

---

### Task 5: Expand, and Preview only

**Files:**
- Modify: `apps/dashboard/src/components/editor/{editor-toolbar.tsx, document-editor.tsx, document-body.tsx, markdown-document-editor.tsx, markdown-editor.tsx}`
- Test: `apps/dashboard/test/editor/markdown-expand.test.tsx`

**Interfaces:**
- Consumes: `EditorToolbar`; `Maximize2`/`Minimize2` and `Eye` from `lucide-react`.
- Produces: `ExpandToggle({ expanded, onToggle })`, `PreviewOnlyToggle({ open, onToggle })`; `DocumentEditor`'s `expanded` state.

- [ ] **Step 1: The failing test**

`apps/dashboard/test/editor/markdown-expand.test.tsx` renders the real route (`renderRoute`) on a `md` document so the aside is in the tree:

```tsx
  it('gives the content the whole width, and puts the aside back', async () => {
    await openMarkdownDocument()
    const expand = await screen.findByRole('button', { name: 'Expand' })
    expect(expand).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('complementary', { name: 'About this document' })).toBeVisible()

    await userEvent.click(expand)
    const collapse = await screen.findByRole('button', { name: 'Collapse' })
    expect(collapse).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('complementary', { name: 'About this document' })).toBeNull()

    await userEvent.click(collapse)
    expect(screen.getByRole('complementary', { name: 'About this document' })).toBeVisible()
  })

  it('collapses on Escape, and gives focus back to the toggle', async () => {
    await openMarkdownDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'Expand' }))
    await userEvent.keyboard('{Escape}')

    const expand = await screen.findByRole('button', { name: 'Expand' })
    expect(expand).toHaveAttribute('aria-pressed', 'false')
    expect(expand).toHaveFocus()
  })

  it('offers Preview only in Source, and shows the rendered Markdown alone', async () => {
    await openMarkdownDocument('# Guide\n')
    await userEvent.click(await screen.findByRole('tab', { name: 'Source' }))

    const previewOnly = await screen.findByRole('button', { name: 'Preview only' })
    await userEvent.click(previewOnly)

    expect(previewOnly).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('region', { name: 'Preview' })).toBeVisible()
    // The source pane is gone, not merely narrow: "alone" is the point.
    expect(screen.queryByRole('textbox', { name: 'Document content' })).toBeNull()
  })

  it('does not offer Preview only in Visual, where the surface is the preview', async () => {
    await openMarkdownDocument()
    await screen.findByRole('tab', { name: 'Visual' })
    expect(screen.queryByRole('button', { name: 'Preview only' })).toBeNull()
  })

  it('forgets both when the document is left', async () => {
    // Per session, not stored (§3.3): a width is about the screen somebody is
    // looking at now, not a preference about a document.
    await openMarkdownDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'Expand' }))
    cleanup()
    await openMarkdownDocument()
    expect(await screen.findByRole('button', { name: 'Expand' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })
```

- [ ] **Step 2: The two toggles**

`editor-toolbar.tsx`, beside `PreviewToggle` (which draft-preview's Task 6 already relabelled to `{copy.contentPreview}` — leave it exactly as it is):

```tsx
/**
 * Hides the aside and gives the body the whole width (design §3.3).
 *
 * A pressed button rather than a mode: the aside is still what it was, and the
 * person is asking for room rather than for a different screen. The label is
 * the verb for what pressing it does, so it reads the same to somebody who
 * hears it as to somebody who sees the icon — and `aria-pressed` carries the
 * state, which is what a toggle owes a screen reader beyond its name.
 */
export function ExpandToggle({ expanded, onToggle }: { expanded: boolean; onToggle: () => void }) {
```

```tsx
/**
 * The rendered Markdown, alone and full width (design §3.3).
 *
 * Offered only in Source, where there are two panes to choose between. In
 * Visual the surface *is* the rendered document, and a button offering to show
 * it instead of itself would be a button that does nothing.
 */
export function PreviewOnlyToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
```

Both follow `PreviewToggle`'s markup exactly — a `<button type="button">` with `aria-pressed`, the same class pair for the pressed and unpressed states — plus a `lucide-react` icon with `aria-hidden="true"`.

- [ ] **Step 3: The layout**

`document-editor.tsx`:

```tsx
  // How wide the body is allowed to be, for this visit only (§3.3). Held here
  // rather than in the Markdown editor because what it hides is the aside, and
  // the aside is this component's. Not stored anywhere: a width is about the
  // screen somebody is looking at now, not a preference about a document —
  // which is also why `Escape` is enough to undo it and nothing has to be
  // cleaned up when the route changes.
  const [expanded, setExpanded] = useState(false)
```

The grid line becomes:

```tsx
      <div
        className={
          expanded
            ? 'grid min-h-0 flex-1 gap-6'
            : 'grid min-h-0 flex-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]'
        }
      >
```

and the `<aside>` is `{expanded ? null : (<aside …>)}`. The `Escape` listener lives in `markdown-document-editor.tsx` beside the toggle that owns the focus — a `keydown` on the window that calls `onExpandedChange(false)` and focuses the toggle's ref — rather than here, so the key does nothing on a JSON document where nothing is expanded. Guard it: `if (!expanded) return`, and do not `preventDefault`, because Escape also closes whatever dialog is open and the dialog is on top.

- [ ] **Step 4: Preview only**

`markdown-document-editor.tsx` holds `previewOnly` state, resets it to `false` whenever the mode leaves `source`, and passes it to `MarkdownSource`. `markdown-editor.tsx`'s wide branch becomes:

```tsx
  if (previewOnly) return <Preview value={value} className="col-span-full" />
```

before the existing two-column grid, and the narrow branch is untouched (tabs already give the preview the whole width). The `Preview only` toggle sits in `MarkdownDocumentEditor`'s `EditorToolbar`, rendered only when `mode === 'source'`.

- [ ] **Step 5: Verify and commit**

```bash
npm test -w apps/dashboard -- editor/markdown-expand
npm test -w apps/dashboard -- editor/
npm test -w apps/dashboard -- routes/document
npm run lint -w apps/dashboard
npm run build -w apps/dashboard
```

```bash
git add apps/dashboard
git commit -m "feat: give a Markdown document the whole width

Expand hides the 320px aside and hands the body the width; in Source the
preview then takes half of it, and Preview only takes all of it. Both are per
session and stored nowhere: a width is about the screen somebody is looking at
now, not a preference about a document — which is why Escape is enough to undo
it. Preview only is offered in Source alone, because in Visual the surface is
the rendered document and a button offering to show it instead of itself would
do nothing."
```

---

### Task 6: The API — asset references in `md` and `text` bodies

**Files:**
- Create: `apps/api/src/assets/markdown-asset-references.ts`, `apps/api/test/markdown-asset-references.spec.ts`, `apps/api/test/assets-markdown.e2e-spec.ts`
- Modify: `apps/api/src/assets/{asset-urls.ts, assets.service.ts}`, `apps/api/src/documents/{documents.service.ts, resolver.service.ts}`, `apps/api/src/import/import-commit.service.ts`, `apps/dashboard/src/components/media/asset-used-by.tsx`
- Test: the two above, plus `apps/api/test/{assets-references.e2e-spec.ts, delivery.e2e-spec.ts}` where an existing case now covers more

**Interfaces:**
- Consumes: `AssetUrls.urlOf`, `ASSET_ID_PATTERN`, `AssetReference`, `assetIdsOf`, `referenceField`, `FieldValidationException`, `COULD_NOT_SAVE`, `AssetsService.byIds`.
- Produces:
  - `assetUrlMatcher(prefix: string): RegExp` and `AssetUrls.matcherFor(projectSlug: string): RegExp`
  - `collectMarkdownAssetReferences(content: unknown, matcher: RegExp): AssetReference[]`
  - `PRIVATE_IN_MARKDOWN: string`
  - `MARKDOWN_TYPES: ReadonlySet<string>` = `{ 'md', 'text' }`

- [ ] **Step 1: The failing unit test**

`apps/api/test/markdown-asset-references.spec.ts`:

```ts
import {
  assetUrlMatcher,
  collectMarkdownAssetReferences,
} from '../src/assets/markdown-asset-references'

const PREFIX = 'https://cdn.example.com/d/v1/acme/assets/'
const A = 'aaaaaaaaaaaaaaaaaaaaaaaaaa'
const B = 'bbbbbbbbbbbbbbbbbbbbbbbbbb'
const matcher = () => assetUrlMatcher(PREFIX)

const ids = (body: string) => collectMarkdownAssetReferences(body, matcher()).map((r) => r.id)

describe('assets named by a Markdown body', () => {
  it('finds an image, a link and a bare mention of this deployment’s URL', () => {
    expect(
      ids(`![a](${PREFIX}${A})\n\n[b](${PREFIX}${B})\n\nOr just ${PREFIX}${A} on its own.\n`),
    ).toEqual([A, B])
  })

  it('finds the signed form too, and the query is not part of the id', () => {
    expect(ids(`![a](${PREFIX}${A}?exp=1789204445&sig=deadbeef)\n`)).toEqual([A])
    expect(ids(`![a](${PREFIX}${A}?w=640)\n`)).toEqual([A])
  })

  it('deduplicates, keeping walk order', () => {
    expect(ids(`![a](${PREFIX}${B}) ![b](${PREFIX}${A}) ![c](${PREFIX}${B})`)).toEqual([B, A])
  })

  it('leaves a URL on another host or in another project alone — it is just a link', () => {
    expect(ids(`![a](https://elsewhere.example/d/v1/acme/assets/${A})`)).toEqual([])
    expect(ids(`![a](https://cdn.example.com/d/v1/other/assets/${A})`)).toEqual([])
    expect(ids(`![a](https://cdn.example.com/assets/${A})`)).toEqual([])
  })

  it('refuses a near miss rather than guessing', () => {
    // The grammar is 26 characters of [a-z2-7]; anything longer is a different
    // path, and a short one is not an id at all.
    expect(ids(`${PREFIX}${A}extra`)).toEqual([])
    expect(ids(`${PREFIX}${A.slice(0, 25)}`)).toEqual([])
    expect(ids(`${PREFIX}${A.toUpperCase()}`)).toEqual([])
  })

  it('reports the body as a whole, which the 422 keys as `content`', () => {
    // A Markdown body has no paths: it is one string, and `referenceField('')`
    // is the field the editor shows a refusal under.
    expect(collectMarkdownAssetReferences(`![a](${PREFIX}${A})`, matcher())[0]).toMatchObject({
      path: '',
      segments: [],
      id: A,
    })
  })

  it('answers nothing for a body that is not a string', () => {
    expect(collectMarkdownAssetReferences({ hero: { $asset: A } }, matcher())).toEqual([])
    expect(collectMarkdownAssetReferences(null, matcher())).toEqual([])
  })
})
```

```bash
npm test -w apps/api -- markdown-asset-references     # fails: no module
```

- [ ] **Step 2: The matcher and the walk**

`apps/api/src/assets/markdown-asset-references.ts`:

```ts
import { ASSET_ID_PATTERN } from './asset-id'
import type { AssetReference } from './asset-references'

/** The document types whose body is a string an author can put a URL in. */
export const MARKDOWN_TYPES: ReadonlySet<string> = new Set(['md', 'text'])

/** What a private file's URL in a Markdown body is refused with (§3.2, §4). */
export const PRIVATE_IN_MARKDOWN =
  "Private files can't be used in Markdown; make it public or use a component field."

/** Everything a regular expression would otherwise read as syntax. */
const escape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The URLs this deployment emits for this project's assets, as a pattern.
 *
 * Built from a *prefix* the caller derives from `AssetUrls.urlOf`, never from
 * `BASE_URL` read a second time: `urlOf` is where the shape is decided — the
 * CDN origin or the base URL, the trailing slash, `/d/v1/<slug>/assets/` — and
 * a regular expression assembled from the same ingredients by different hands
 * is a regular expression that will one day disagree with it.
 *
 * Two forms, which is all the API ever writes: the bare URL, and the same URL
 * with a query (`?exp=&sig=` on a signed one, `?w=` on a variant). The id
 * grammar is `ASSET_ID_PATTERN` without its anchors, and the look-ahead is why
 * `…/assets/<id>extra` is a different path rather than a match — 26 characters
 * followed by a 27th is not an id that happens to be long.
 *
 * The query stops at whitespace, `)`, `]`, a quote or an angle bracket, so a
 * Markdown image's closing parenthesis is not swallowed into it.
 */
export function assetUrlMatcher(prefix: string): RegExp {
  const id = ASSET_ID_PATTERN.source.replace(/^\^/, '').replace(/\$$/, '')
  return new RegExp(`${escape(prefix)}(${id})(?![A-Za-z0-9_-])(?:\\?[^\\s)\\]"'<>]*)?`, 'g')
}

/**
 * Every asset this deployment owns that a string body names, once each.
 *
 * `path: ''` for all of them — a Markdown body is one string and has no paths,
 * and `referenceField('')` is `content`, which is the field a refusal has to
 * be keyed by and the field the editor shows it under. Deduplicated by id in
 * walk order, so a photo used three times is one reference: "Used by" is a
 * question about documents, and three identical rows would be three copies of
 * one answer.
 *
 * One linear pass, bounded by the body size the upsert already caps. A URL on
 * another host or in another project does not match the prefix and is left
 * exactly as written — it is a link, and nothing here is entitled to an
 * opinion about somebody else's.
 */
export function collectMarkdownAssetReferences(
  content: unknown,
  matcher: RegExp,
): AssetReference[] {
  if (typeof content !== 'string' || content === '') return []
  const seen = new Set<string>()
  const found: AssetReference[] = []
  for (const match of content.matchAll(matcher)) {
    const id = match[1]
    if (seen.has(id)) continue
    seen.add(id)
    found.push({ path: '', segments: [], id, use: {}, raw: { $asset: id } })
  }
  return found
}
```

`asset-urls.ts` gains, with a docblock saying the sentinel is what keeps the two in step:

```ts
  /**
   * The pattern that recognises this project's asset URLs in a text body.
   *
   * Derived from `urlOf` with a sentinel id rather than reassembled from the
   * configuration: there is one place that decides what an asset URL looks
   * like, and this is a reader of it.
   */
  matcherFor(projectSlug: string): RegExp {
    const sentinel = 'a'.repeat(26)
    return assetUrlMatcher(this.urlOf(projectSlug, sentinel).slice(0, -sentinel.length))
  }
```

- [ ] **Step 3: The failing e2e**

`apps/api/test/assets-markdown.e2e-spec.ts`, shaped on `assets-references.e2e-spec.ts` (the same `withTestApp`, `registerAndLogin`, `createProject`, `docs`, `assets` helpers):

```ts
describe('assets named by a Markdown body', () => {
  it('records the reference, guards the delete and names the document in "Used by"', async () => {
    const { prod, media, slug } = await fixture()
    const hero = await media.upload('hero.png')
    const url = `${BASE_URL}/d/v1/${slug}/assets/${hero.id}`

    await prod.put('guides/intro', 'en-US', { type: 'md', content: `# Guide\n\n![A hero](${url})\n` }).expect(200)

    const references = await media.references(hero.id).expect(200)
    expect(references.body.usedBy).toEqual([
      { env: 'prod', key: 'guides/intro', locale: 'en-US', path: '' },
    ])
    // The delete guard reads `documents.assets[]`, which the save filled: the
    // same protection a JSON pointer has, for free.
    const refused = await media.remove(hero.id).expect(409)
    expect(refused.body.error).toBe('asset_in_use')
    expect(refused.body.usedBy).toContainEqual({ env: 'prod', key: 'guides/intro', locale: 'en-US' })
  })

  it('refuses a private file, on `content`, in the dashboard’s own sentence', async () => {
    const { prod, media, slug } = await fixture()
    const secret = await media.upload('secret.png', { visibility: 'private' })
    const url = `${BASE_URL}/d/v1/${slug}/assets/${secret.id}`

    const refused = await prod
      .put('guides/intro', 'en-US', { type: 'md', content: `![x](${url})\n` })
      .expect(422)
    expect(refused.body.fields).toEqual({ content: PRIVATE_IN_MARKDOWN })
    expect(refused.body.message).toBe(COULD_NOT_SAVE)
  })

  it('refuses a URL of this deployment naming nothing', async () => {
    const { prod, slug } = await fixture()
    const url = `${BASE_URL}/d/v1/${slug}/assets/${'z'.repeat(26)}`
    const refused = await prod.put('guides/intro', 'en-US', { type: 'md', content: `![x](${url})` }).expect(422)
    expect(refused.body.fields.content).toMatch(/^No asset "/)
  })

  it('leaves a foreign URL alone, and records nothing', async () => {
    const { prod, media } = await fixture()
    const hero = await media.upload('hero.png')
    await prod
      .put('guides/intro', 'en-US', {
        type: 'md',
        content: `![a](https://elsewhere.example/d/v1/acme/assets/${hero.id})\n`,
      })
      .expect(200)
    expect((await media.references(hero.id).expect(200)).body.usedBy).toEqual([])
    await media.remove(hero.id).expect(204)
  })

  it('lists the image in `_meta.assets` on delivery, and leaves the body a string', async () => {
    const { prod, media, slug, deliver } = await fixture()
    const hero = await media.upload('hero.png')
    const body = `![A hero](${BASE_URL}/d/v1/${slug}/assets/${hero.id})\n`
    await prod.put('guides/intro', 'en-US', { type: 'md', content: body }).expect(200)
    await prod.publish('guides/intro', 'en-US')

    const served = await deliver.content('guides/intro', 'en-US').expect(200)
    // Still the string the CLI pushed, byte for byte: `md` delivery is
    // unchanged (§5), and `_meta` is a report beside it rather than a rewrite
    // of it.
    expect(served.body.content).toBe(body)
    expect(served.body._meta.assets).toEqual([{ path: '', id: hero.id }])
  })

  it('does the same for a plain-text body', async () => {
    const { prod, media, slug } = await fixture()
    const hero = await media.upload('hero.png')
    await prod
      .put('notes/links', 'en-US', {
        type: 'text',
        content: `See ${BASE_URL}/d/v1/${slug}/assets/${hero.id}\n`,
      })
      .expect(200)
    expect((await media.references(hero.id).expect(200)).body.usedBy).toHaveLength(1)
  })

  it('drops the reference when the URL is taken out again', async () => {
    const { prod, media, slug } = await fixture()
    const hero = await media.upload('hero.png')
    await prod
      .put('guides/intro', 'en-US', { type: 'md', content: `![a](${BASE_URL}/d/v1/${slug}/assets/${hero.id})` })
      .expect(200)
    await prod.put('guides/intro', 'en-US', { type: 'md', content: '# Guide\n' }).expect(200)
    expect((await media.references(hero.id).expect(200)).body.usedBy).toEqual([])
    await media.remove(hero.id).expect(204)
  })
})
```

Read `test/helpers/factory.ts` for the real `AssetsClient` / `DocumentsClient` method names and the delivery client before writing this; `BASE_URL` comes from the harness's configuration, not a literal.

- [ ] **Step 4: `assertAssets`**

`documents.service.ts` — the early return becomes a branch, and the docblock gains a paragraph:

```ts
    if (MARKDOWN_TYPES.has(input.type)) return this.assertMarkdownAssets(ctx, input)
    if (input.type !== 'json') return []
```

```ts
  /**
   * The assets a Markdown or plain-text body names, by URL (§4).
   *
   * A string body has no schema and no paths, so none of the JSON walk's
   * questions apply: nothing marks a slot, nothing says what a slot may hold,
   * and there is no key to refuse under but `content`. Two things are still
   * true of it — the file has to exist in this project, and it has to be
   * public, because a private file's URL is signed and expires and a body
   * holding one would work until it did not.
   *
   * The ids are what `assets[]` holds, which is what the delete guard and the
   * references route read: a Markdown document that uses a photo protects it
   * exactly as a JSON one does, and neither had to be told about the other.
   *
   * A URL on another host or in another project never reaches here — the
   * matcher is anchored on what this deployment emits for this project — so a
   * link to somebody else's image is a link, and stays one.
   */
  private async assertMarkdownAssets(ctx: ContentContext, input: UpsertInput): Promise<string[]> {
    const references = collectMarkdownAssetReferences(
      input.content,
      this.assetUrls.matcherFor(ctx.project.slug),
    )
    if (references.length === 0) return []
    const rows = await this.assets.byIds(ctx.project._id, references.map((r) => r.id))
    const byId = new Map(rows.map((row) => [row._id, row]))
    for (const { id } of references) {
      const asset = byId.get(id)
      // One sentence, under `content`, and the first one found wins: there is
      // one field, so a list of five would be five messages in one box.
      const reason =
        asset === undefined ? noAsset(id) : asset.visibility === 'private' ? PRIVATE_IN_MARKDOWN : null
      if (reason !== null) {
        throw new FieldValidationException({ [referenceField('')]: reason }, COULD_NOT_SAVE)
      }
    }
    return assetIdsOf(references)
  }
```

`DocumentsService` gains `private readonly assetUrls: AssetUrls` in its constructor; `DocumentsModule` already imports `AssetsModule` for `AssetsService`, so check `AssetUrls` is exported from it and add it to the `exports` if not.

- [ ] **Step 5: `references()` and `_meta.assets`**

`assets.service.ts` — `references()` selects `type` beside what it already selects, and the inner loop reads both walks:

```ts
      const matcher = this.urls.matcherFor(ctx.project.slug)
      …
      const found = MARKDOWN_TYPES.has(row.type)
        ? collectMarkdownAssetReferences(content, matcher)
        : collectAssetReferences(content)
      for (const reference of found) {
```

with a docblock on the branch: the row is already known to name the asset (`documents.assets` is what the `find` matched); this walk is only re-deriving *where*, and a string body's answer is the body itself.

`resolver.service.ts` — `inlineAssets` gains a first branch, before the JSON walk:

```ts
    // A string body is reported, never rewritten: `md` delivery serves the
    // exact bytes the CLI pushed (§5), and `_meta.assets` is a list beside it
    // so an SDK can preload the images a page uses without the API touching
    // the text.
    if (typeof resolved.content === 'string') {
      const references = collectMarkdownAssetReferences(
        resolved.content,
        this.assetUrls.matcherFor(ctx.projectSlug),
      )
      const rows = await this.assets.byIds(ctx.projectId, references.map((r) => r.id))
      const present = new Set(rows.map((row) => row._id))
      return {
        ...resolved,
        _meta: {
          ...resolved._meta,
          assets: references.map(({ path, id }) =>
            present.has(id) ? { path, id } : { path, id, missing: true as const },
          ),
        },
      }
    }
```

If `ResolveContext` carries no project slug, add it where the context is built (it already carries `projectId`) rather than looking the project up here — one read per delivery request for a string that the caller already has is a read for nothing.

`import-commit.service.ts` — the `assets:` line becomes:

```ts
              assets: derivable ? this.assetIdsIn(scope, row.type, bodyOf(newest)) : [],
```

with `assetIdsIn` a two-line private that picks the walk by type, so an imported Markdown document's images are protected the moment the import commits rather than the next time somebody saves it.

- [ ] **Step 6: The dashboard's "Used by" line**

`apps/dashboard/src/components/media/asset-used-by.tsx` — a reference with no path draws no path:

```tsx
                {referrer.paths.filter(Boolean).map((path) => (
```

with a comment: a Markdown body is one string and its reference's path is the body itself, which the API reports as `''` — and an empty monospace line under the document's name is furniture.

- [ ] **Step 7: Verify and commit**

```bash
docker compose up -d
npm test -w apps/api -- markdown-asset-references
npm test -w apps/api -- assets-markdown
npm test -w apps/api -- assets-references
npm test -w apps/api -- delivery
npm test -w apps/api -- import
npm test -w apps/api
npm run openapi          # expect no diff: _meta.assets and AssetReferencesView already have these shapes
git diff --stat openapi.json
npm run lint
```

If `openapi.json` did move, commit it and run `npm run api:types` before the dashboard suite.

```bash
git add apps/api apps/dashboard/src/components/media/asset-used-by.tsx
git commit -m "feat: the API knows which assets a Markdown body uses

collectAssetReferences walks JSON for { \$asset }, which a string body has none
of — so a Markdown document could name a photo and the media library would
say the photo was unused and let somebody delete it. A second collector reads
the URLs this deployment emits for this project, anchored on a pattern built
from AssetUrls.urlOf itself so the reader and the writer cannot drift, and
feeds the same assets[] the JSON walk does: the delete guard and the
references route need no change at all. A private file's URL is refused on
save, on content, in the sentence the picker refuses it with — signed URLs
expire, and a body holding one works until it does not. A URL on another host
or in another project is a link, and stays one."
```

---

### Task 7: The browser walk, the documentation and the final verification

**Files:**
- Create: `apps/dashboard/e2e/markdown-authoring.spec.ts`
- Modify: `apps/dashboard/e2e/{component-states.spec.ts, a11y.spec.ts, helpers.ts}`, `docs/feature-status.md`, `README.md`, `docs/superpowers/specs/2026-09-20-quillet-markdown-authoring-design.md`

- [ ] **Step 1: The browser suite**

`apps/dashboard/e2e/markdown-authoring.spec.ts` — §7's last bullet, against the real API on `:3000`:

```ts
test.describe('Markdown authoring', () => {
  test('a writer builds a document in Visual, checks the Markdown and publishes it', async ({
    page,
  }) => {
    await signIn(page.request, seed.owner)
    const slug = await createProject(page.request, { slug: `md-${unique()}`, name: 'Markdown' })
    const asset = await uploadAsset(page.request, { slug, name: 'hero.png' })
    await putDocument(page.request, { slug, key: 'guides/intro', type: 'md', content: '', title: 'Intro' })

    await page.goto(`/p/${slug}/c/guides/intro?env=prod&locale=en-US`)
    const surface = page.getByRole('textbox', { name: 'Document content' })
    await expect(page.getByRole('tab', { name: 'Visual' })).toHaveAttribute('aria-selected', 'true')

    // Typed as Markdown, drawn as structure: the input rules are the half of
    // this feature a writer who already knows Markdown never has to unlearn.
    await surface.click()
    await page.keyboard.type('# Guide\n')
    await page.keyboard.type('An intro paragraph.\n')
    await page.keyboard.type('- One\nTwo\n')
    await page.keyboard.press('Enter')

    await page.getByRole('button', { name: 'Table' }).click()
    await page.getByRole('button', { name: 'Image' }).click()
    const picker = page.getByRole('dialog', { name: /Choose an image/ })
    await picker.getByRole('option', { name: /hero\.png/ }).click()
    await picker.getByRole('button', { name: 'Choose' }).click()

    await expect(surface.getByRole('heading', { level: 1, name: 'Guide' })).toBeVisible()
    await expect(surface.getByRole('table')).toBeVisible()
    await expect(surface.getByRole('img')).toBeVisible()

    // The same document as the bytes that will be stored.
    await page.getByRole('tab', { name: 'Source' }).click()
    const source = page.getByRole('textbox', { name: 'Document content' })
    await expect(source).toContainText('# Guide')
    await expect(source).toContainText('- One')
    await expect(source).toContainText(`/assets/${asset.id}`)

    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('Saved.')).toBeVisible()
    await publishFromEditor(page)

    // What delivery serves is the string, and `_meta.assets` names the image.
    const served = await deliverContent(page.request, { slug, key: 'guides/intro', locale: 'en-US' })
    expect(served.content).toContain('# Guide')
    expect(served.content).toContain(`/assets/${asset.id}`)
    expect(served._meta.assets).toContainEqual({ path: '', id: asset.id })
  })

  test('a document with raw HTML opens in Source and keeps every byte', async ({ page }) => {
    await signIn(page.request, seed.owner)
    const slug = await createProject(page.request, { slug: `mdraw-${unique()}`, name: 'Raw' })
    const body = '# Title\n\n<div class="callout">Raw</div>\n'
    await putDocument(page.request, { slug, key: 'guides/raw', type: 'md', content: body, title: 'Raw' })

    await page.goto(`/p/${slug}/c/guides/raw?env=prod&locale=en-US`)
    await expect(page.getByRole('tab', { name: 'Source' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('tab', { name: 'Visual' })).toHaveAttribute('aria-disabled', 'true')
    await expect(page.getByRole('status')).toContainText("the visual editor can't represent (raw HTML)")
    await expect(page.getByRole('textbox', { name: 'Document content' })).toContainText('<div class="callout">Raw</div>')
    // Nothing to save: opening it changed nothing.
    await expect(page.getByRole('button', { name: 'Save' })).toHaveAttribute('aria-disabled', 'true')
  })
})
```

Match `seed`, `signIn`, `createProject`, `putDocument`, `publishFromEditor` and the editor's route shape to `e2e/flow.spec.ts` and `e2e/media.spec.ts` rather than trusting the names above; add `uploadAsset` and `deliverContent` to `e2e/helpers.ts` only if they are not already there.

`e2e/component-states.spec.ts` gains the Visual surface with its toolbar, the image picker open, and the expanded layout, at **1280** and **1024**; `e2e/a11y.spec.ts` gains the Visual surface, the image picker, the attributes popover and the expanded layout. Both follow the file's existing per-screen helper rather than a new one.

```bash
lsof -ti tcp:5173 | xargs -r kill     # :3000 is this checkout's API watcher; Playwright reuses it
npm run e2e -w apps/dashboard -- markdown-authoring.spec.ts
npm run e2e -w apps/dashboard -- component-states.spec.ts a11y.spec.ts
```

- [ ] **Step 2: `docs/feature-status.md`**

A new row, after the assets row:

```
| Markdown authoring | Write a Markdown document in a visual editor, insert pictures from the media library, and store plain GFM | implemented | implemented | [Markdown authoring](superpowers/specs/2026-09-20-quillet-markdown-authoring-design.md) | `apps/api/test/markdown-asset-references.spec.ts`, `assets-markdown.e2e-spec.ts` (the URL walk, the private refusal, references, delete protection, `_meta.assets`); `apps/dashboard/test/markdown/` (the round trip byte for byte, the markers, representability, render equality), `test/editor/markdown-visual.test.tsx`, `markdown-images.test.tsx`, `markdown-expand.test.tsx`; `apps/dashboard/e2e/markdown-authoring.spec.ts` (Visual → Source → save → publish in a browser), and the surface, its toolbar and the picker at 1280 and 1024 in `e2e/component-states.spec.ts` and `e2e/a11y.spec.ts` | Markdown extensions beyond GFM, private assets in Markdown, collaborative editing and comments are out of scope by the design; a document whose Markdown the editor cannot represent still opens in Source only |
```

- [ ] **Step 3: `README.md`**

Step 10 of the walk-through is now wrong — a Markdown document no longer opens on a **Write** pane. Rewrite it:

```
10. **A Markdown document:** press **Up one level**, then **New document**: Key `guides/intro`, Type **Markdown**, **Create document** — a **Visual** editor with a formatting toolbar, and a **Source** tab beside it. Type `# Introduction` and press Enter: the `#` becomes a heading as you type. Press **Image** to put a picture in from the media library or to upload one into it. Switch to **Source** to see the Markdown that will be stored — a **Preview** pane sits beside it (two tabs of the same names on a window 1024 px wide or narrower), and **Expand** gives either the whole width. **Save**.
```

And a paragraph in the editor section, beside the one about the three CodeMirror surfaces:

```
A Markdown document is edited as what it means rather than as what it says. The
Visual editor keeps a ProseMirror document in memory and serialises it into the
Markdown string on every keystroke, so what is stored is plain GitHub-Flavored
Markdown — the bytes the CLI pulls and pushes, and the bytes the SDK renders —
and never a second format. Source is one tab away and is the same CodeMirror
view it always was. A document that uses Markdown the visual editor cannot
represent — raw HTML, footnotes, math — opens in Source with a sentence saying
so, and loses nothing: it is never parsed, never rewritten and never reported as
changed. An image inserted from the media library is written as the asset's
public delivery URL, which the API then records as a reference, so deleting a
file a Markdown document uses is refused and "Used by" names the document.
Private files cannot be used: their URLs are signed and expire.
```

- [ ] **Step 4: The spec amendments**

Three rulings this plan settled, written into the spec in the same commit:

- §2, after the **Representable** bullet: the two-level answer — *representable* (the editor can hold every construct, which is what decides whether Visual is offered) and *canonical* (`serialise(parse(md)) === md`, which is what decides whether the writer is warned that their spelling will move). A document that is representable and not canonical opens in Visual, changes nothing, and is renormalised on the first real edit.
- §3.2, after the picker sentence: the picker's listing is narrowed to `image/*` at the API and **not** to `visibility: public` — a private file is listed and refused in place, because a shorter list reads as a missing file to somebody who uploaded it five minutes ago.
- §4, after the `assets[]` sentence: a Markdown body's reference has the path `''`, which `referenceField` keys as `content` — the field the 422 uses and the field the editor shows a refusal under — and the ids are deduplicated, so a photo used three times is one reference.

Add a `## 9. Confirmed at implementation` section in the style the other specs use, and record there: the Markdown extension decision (neither `@tiptap/markdown` nor `tiptap-markdown`, with the two reasons), `markdown-it` pinned to 14 to match `prosemirror-markdown`, and the hard break written as `\` rather than two trailing spaces.

- [ ] **Step 5: Final verification**

```bash
source ~/.nvm/nvm.sh && nvm use 26 && docker compose up -d
npm run lint
npm test -w apps/dashboard
npm test -w apps/api
npm run build -w apps/dashboard
lsof -ti tcp:5173 | xargs -r kill
npm run e2e -w apps/dashboard -- markdown-authoring.spec.ts
npm run e2e -w apps/dashboard
```

Every one of these has to be green and its output read, not assumed. The two Jest-shaped runs (`-w apps/api`) never overlap with each other; the dashboard's vitest run may.

- [ ] **Step 6: Commit**

```bash
git add apps/dashboard/e2e docs README.md
git commit -m "docs: the Markdown authoring walk, the status row and the spec rulings

The browser suite writes a document in Visual with a heading, a list, a table
and a picture from the library, reads the Markdown in Source, saves, publishes
and asks delivery for the result — the whole claim of the feature in one test,
against the real API. The README's walk-through no longer describes a Write
pane that is not there. The spec records the three things implementation
settled: representable and canonical are two questions, a private file is
listed and refused rather than hidden, and a Markdown body's reference path is
the body itself."
```

---

## Self-review

**Every section of the spec has a task.**

| Spec | Task |
| --- | --- |
| §1 What this adds | 1–7 |
| §2 The Markdown contract, representable, Visual is a view, an image is a URL | 2 (the round trip, the markers, representability), 4 (the URL), Global Constraints (verbatim) |
| §3.1 The editor: mode toggle, Visual, Source, dirty and save | 3 |
| §3.2 Images: picker, Upload tab, alt/title, private, paste/drop | 4 |
| §3.3 Preview and typography: the plugin, `prose-quillet`, Expand, Preview only, `rehype-sanitize` | 1 (typography, sanitising), 5 (Expand, Preview only, Escape) |
| §3.4 Labels | Header (what draft-preview's Task 6 leaves), 3 and 5 (the `md` preview stays **Preview**) |
| §4 API: asset references in Markdown | 6 |
| §5 CLI and SDK | 6 (delivery still serves the string; `_meta.assets` fills), 7 (the e2e asserts both) |
| §6 Security | 2 (`html: false`, nothing else emitted), 1 (the preview sanitises), 4 (uploads keep slice 3's rules) |
| §7 Testing: unit, component, API e2e, browser e2e, feature-status | 2, 3, 4, 5, 6, 7 |
| §8 Success criteria 1–5 | 1: task 3+4; 2: task 3's no-op test and task 7's browser case; 3: task 3; 4: tasks 1 and 5; 5: task 6 |

**No placeholders.** Every version is a number read from `npm view` on 2026-09-20; every sentence a screen shows is written out; every file path is real. Three places say "read the neighbouring file before writing this" — the picker's dialog title, the e2e fixture helpers, and `@tiptap/extension-table`'s export shape — and each says what to read and why, rather than leaving a name to be invented.

**Names are consistent.** `MarkdownDocumentEditor` (the `md` branch), `MarkdownVisual` (the TipTap surface), `MarkdownSource` (the CodeMirror view, the existing component under its own name), `MarkdownIO` (the extension), `MarkdownToolbar`, `MarkdownImageButton`, `ImageAttributesPopover`, `useMarkdownMode`, `useImagePaste`; `parseMarkdown` / `serialiseMarkdown` / `roundTrip` / `representabilityOf` / `MARKERS` / `UNREPRESENTABLE_NAMES` / `unrepresentableNotice`; `assetUrlMatcher` / `matcherFor` / `collectMarkdownAssetReferences` / `PRIVATE_IN_MARKDOWN` / `MARKDOWN_TYPES`. `ExpandToggle` and `PreviewOnlyToggle` join `PreviewToggle` in `editor-toolbar.tsx` and none of the three is renamed. The private sentence is one string with one spelling on both sides of the wire, and the unrepresentable notice is one function with one test asserting its exact words.

**What this plan deliberately does not do.** Rich text fields (`x-quillet.widget: richtext`) keep their HTML and their own surface — this plan only lifts the roving toolbar and the link dialog out of it so there is one implementation of each. The `x-quillet.widget: markdown` *field* keeps the plain `MarkdownEditor` export, because a field is not a document and §3 is about the `md` branch of `document-body.tsx`. Delivery for `md` is unchanged: the string goes out as it came in.

## Definition of done

1. `npm run lint`, `npm test -w apps/dashboard`, `npm test -w apps/api`, `npm run build -w apps/dashboard` and `npm run e2e -w apps/dashboard` are all green, and their output was read.
2. `openapi.json` is byte-identical to what `npm run openapi` produces, and `apps/dashboard/src/api/schema.d.ts` to what `npm run api:types` produces.
3. A Markdown document opens in Visual, is written with headings, lists, tables and images without typing Markdown, and the stored body is plain GFM.
4. Opening a Markdown document in Visual and leaving it calls `onChange` zero times, and Save stays disabled.
5. A document with raw HTML opens in Source under the spec's sentence and is byte-identical after being opened and closed.
6. Deleting an asset a Markdown document uses is refused, and "Used by" names the document.
7. `docs/feature-status.md` has its row, `README.md` describes the editor that exists, and the spec carries the three rulings.
8. No commit carries an AI attribution or session trailer, and nothing was pushed.
