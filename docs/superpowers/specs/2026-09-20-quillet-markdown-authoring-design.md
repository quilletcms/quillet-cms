# Quillet — Markdown authoring (slice 8) design

Status: drafted 2026-09-20 from the options the user chose (TipTap with a Markdown parser and serialiser; Visual only when the document is fully representable; public assets only in Markdown; the API records asset references found in Markdown bodies). Extends `2026-09-09-quillet-cms-design.md` (v1: `md` documents are a string body, "Markdown with live preview") and `2026-09-12-quillet-file-storage-design.md` (slice 3: assets, the picker, the upload queue). The brief, from the user: the Markdown preview does not tell a heading from a paragraph and cannot be seen full width; writing Markdown should be possible in a WYSIWYG editor that still stores Markdown; inserting an image should offer the media library or an upload into it, by the same rules uploads already follow.

## 1. What this adds

A Markdown document opens in a **Visual** editor: a styled editing surface where headings, lists, quotes, code and tables look like what they are, with a toolbar, and where an image is inserted from the media library or uploaded into it. What is stored is Markdown, byte-for-byte what the CLI pulls and pushes and what the SDK renders. **Source** stays one click away (the existing CodeMirror view), and a document that uses Markdown the Visual editor cannot represent opens in Source with a notice and never loses a byte. The preview gains real typography and a **full-width** mode. The API learns which assets a Markdown body uses, so the media library's "Used by" and delete protection cover Markdown documents.

Out of scope: rich text fields (`x-quillet.widget: richtext`, HTML) — unchanged; collaborative editing; comments; Markdown extensions beyond GFM; private assets inside Markdown; changing what delivery serves for `md` (still the string).

## 2. Concepts

- **The Markdown contract.** GitHub-Flavored Markdown as `remark-parse` + `remark-gfm` read it and as `rehype-sanitize`'s default schema lets through (the SDK's `renderMarkdown`). The Visual editor reads and writes exactly that dialect: ATX headings (`#`–`######`), paragraphs, `**bold**`, `*italic*`, `~~strike~~`, inline `` `code` ``, links, images, ordered/unordered lists, task lists, fenced code blocks with a language, blockquotes, thematic breaks, GFM tables, hard breaks. Nothing else is emitted.
- **Representable.** A document is representable when parsing it with the editor's Markdown parser and serialising it back yields Markdown that renders identically (same HTML through the SDK pipeline) — the check the editor runs before offering Visual. Raw HTML, footnotes, math, definition lists, HTML comments, unknown directives, a bullet list that mixes task items with plain ones, a numbered list carrying checkboxes, a list item that opens with a code block, a quote, a heading or a table, and Markdown the visual editor would change — a body whose round trip renders a different page, which is the definition above asked literally rather than predicted from the source — make a document non-representable. The named ones are named because the editor's schema has one node for a list of tasks and none for a list that is half of one, and because a list item holds a paragraph first, so an item that opens with anything else gains one nobody typed; the last is the definition itself, and it catches whatever the names do not — a lone `~one~` GFM strikes and the editor's parser does not, a run of three or more tildes GFM leaves as text, and anything else the two dialects read differently.
- **Visual is a view of the Markdown, not a second format.** The document's `content` is always the Markdown string. Visual keeps a ProseMirror document in memory and serialises on every change; Source shows the string. Switching Visual→Source shows the serialised Markdown; Source→Visual re-parses (and re-checks representability).
- **An image in Markdown is a URL.** `![alt](https://<asset host>/d/v1/<project>/assets/<id>)`, the asset's public delivery URL, exactly as the API hands it out. Only a **public** asset can be inserted: a private asset's URL is signed and expires. Width variants (`?w=`) are not written into the body; the site decides how to scale.

## 3. Dashboard

### 3.1 The editor

`document-body.tsx`'s `md` branch renders a new `MarkdownDocumentEditor` with two modes and a toolbar:

- **Mode toggle** `Visual | Source`, remembered per document in local storage, default Visual when representable. When the document is not representable the toggle is disabled on Visual with the notice: `This document uses Markdown the visual editor can't represent (<what>), so it opens in Source to keep it intact.` where `<what>` names the first offending construct (`raw HTML`, `an HTML comment`, `a footnote`, `math`, `a definition list`, `a list that mixes tasks and plain items`, `a numbered task list`, `a list item that starts with a code block or quote`, or `Markdown the visual editor would change` where no name fits and the round trip simply renders a different page). The mode is decided when the document opens and changes afterwards only when the writer clicks a tab — the body as it is being typed may enable or disable the Visual tab, and may never move anybody into or out of a mode mid-keystroke. A body the editor did not write arriving in place of the one on screen — a reload, a conflict resolved, a version restored — is a document opening, and the check is made again for it, but it moves nobody between editors unless it must: the mode on screen carries across, and only a body the editor cannot represent forces Source, under the notice and with the Visual tab disabled. So a reader of a refused body stays in Source when a clean one is restored, with the tab now available to them, and a writer in Visual is taken out of it only by a body Visual cannot hold. The respelling note is about the body as it stands, so it goes as soon as the edit it warned about has been made. A body written in Visual that later reads as math, a footnote or anything else §2 excludes opens in Source next time, under that same notice.
- **Visual** — TipTap (`@tiptap/react`, already a dependency) with StarterKit (headings 1–6, bold, italic, strike, code, code block, blockquote, lists, horizontal rule, hard break, history), `@tiptap/extension-link`, `@tiptap/extension-image`, `@tiptap/extension-table` (+ row/cell/header), `@tiptap/extension-task-list`/`task-item`, and a Markdown extension that parses and serialises through `prosemirror-markdown` with a GFM-capable `markdown-it` (tables, strikethrough, task lists). The serialiser is configured to emit the exact syntax of §2 (`**` for bold, `*` for italic, `-` list markers, fenced code with three backticks, `|` tables padded). The editing surface carries the `prose` typography (§3.3). Toolbar: paragraph/heading level select, bold, italic, strike, code, link, image, bullet list, numbered list, task list, quote, code block, table (insert 3×3; row/column add/remove via a small bubble menu on a table), horizontal rule, undo, redo. Keyboard shortcuts as TipTap's defaults; Markdown input rules on (`# `, `- `, `1. `, `> `, ``` ``` ```) so a writer who types Markdown gets structure.
- **Source** — the existing CodeMirror editor, unchanged, with its live preview beside it (§3.3).
- **A body with no document behind it** — a past version being read, a conflict being merged, a schema being diffed — is drawn by the same `DocumentBody` with no key to remember a mode under, and keeps the Source editor. A visual editor there would renormalise the very bytes those screens exist to compare.
- **Dirty and save** — Visual serialises on every transaction into the same `onChange(markdown)` the editor already has, so autosave, conflict detection (`If-Match`) and the version message flow are untouched. A no-op edit must not dirty the document: the serialiser's output for an unchanged parse equals the stored string (the representability check guarantees this for documents that open in Visual).

### 3.2 Images

The toolbar's **Image** button opens the media library picker (`AssetPicker`, the one `AssetField` uses) filtered to `visibility: public` and `mime: image/*`, with an **Upload** tab that hosts the existing upload dialog/queue (`useUploadQueue`, the same client pre-checks and the same `POST /assets` rules — sniffed type, byte cap, quota, duplicate detection, folder, alt). A picked or uploaded asset becomes an image node whose `src` is the asset's `url` from `AssetView` and whose `alt` is the asset's `alt` (editable in a small popover, title too). A private asset in the picker is shown disabled with `Private files can't be used in Markdown; make it public or use a component field.` Pasting or dropping an image file into Visual uploads it through the same queue (folder: the project's default, visibility public) and inserts it on completion; a failure shows the API's sentence and inserts nothing.

### 3.3 Preview and typography

- Install `@tailwindcss/typography` and add `@plugin "@tailwindcss/typography";` to `apps/dashboard/src/styles.css`, so the `prose prose-sm dark:prose-invert` classes already on the Markdown preview, the richtext surface and the new Visual surface produce real typography (heading scale, list markers, code blocks, quotes, tables). A `prose-quillet` variant tunes colours to the dashboard's tokens.
- **Full width.** The editor toolbar gains an **Expand** toggle (icon + `Expand`/`Collapse`, `aria-pressed`) that hides the 320-px aside and lets the content column take the whole width; in Source mode the preview pane then takes half of the full width, and a second toggle inside the Markdown editor (**Preview only**) shows the rendered Markdown alone at full width. `Escape` collapses. The state is per session (not stored).
- The preview keeps `react-markdown` + `remark-gfm` but gains `rehype-sanitize` with the default schema so it shows what the SDK will show (today the dashboard preview does not sanitise; a `<script>` in a body previews in the dashboard and vanishes on the site).

### 3.4 Labels

The `md` editor's preview is called **Preview**; the field-role page preview stays **Content preview** (slice 7's naming); the website preview is **Preview on website**.

## 4. API: asset references in Markdown

`collectAssetReferences` today walks JSON bodies for `{ "$asset": id }`. For `type: 'md'` (and `text`) bodies, `DocumentsService.assertAssets` gains a second collector: every URL in the body that matches this deployment's asset URL shape — `${ASSET_PUBLIC_URL ?? BASE_URL}/d/v1/<this project's slug>/assets/<id>` optionally followed by `?…` — yields the id, deduplicated. The ids are validated as the JSON path validates them (the asset must exist in the project; a private asset is refused on save with `Private files can't be used in Markdown; make it public or use a component field.` on `content`), recorded in the document's `assets[]` and therefore in `_meta.assets`, in `assets/:id/references` ("Used by") and in the delete protection. A URL on another host, or to another project, is left alone (it is just a link). The regex is anchored on the two URL forms the API itself emits; the walk is linear in the body size and capped by the same limits the JSON walk has.

## 5. CLI and SDK

Nothing changes on the wire: `md` bodies are strings. The CLI pulls and pushes them verbatim. The SDK's `renderMarkdown` renders the emitted dialect unchanged. `_meta.assets` on an `md` read now lists the images the body uses, which the SDK already surfaces.

## 6. Security

Visual never emits raw HTML, so nothing an editor types can reach a reader as markup the sanitiser would strip. The preview sanitises like the SDK. Image URLs come from the API's own asset URLs; pasting an arbitrary URL into an image node is allowed (it is a Markdown image) but is not recorded as an asset reference. Uploads keep every rule of slice 3 (sniffed MIME allow-list, size, quota, rate limit).

## 7. Testing

- Unit (dashboard): the Markdown round trip on a corpus (every §2 construct, nested lists, tables with alignment, code with a language, task lists) asserting `serialise(parse(md)) === md` for the canonical corpus and `render(serialise(parse(md))) === render(md)` for a wider one; representability detection on raw HTML, footnotes and math; the serialiser's exact markers.
- Component: mode toggle and notice; toolbar actions produce the expected Markdown; image insertion from the picker (public only) and from an upload (msw double); paste-upload; the Expand and Preview-only toggles; `onChange` not called for a no-op.
- API e2e: an `md` save with an asset URL records the reference (`references` lists the document; delete refused); a private asset URL is refused; a foreign URL is ignored; `_meta.assets` on delivery lists the image.
- e2e (browser): write a document in Visual with a heading, a list, a table and an image from the library; switch to Source and see the Markdown; save; publish; the SDK renders it (the consumer is the documentation site).
- `docs/feature-status.md` gains a "Markdown authoring" row.

## 8. Success criteria

1. A writer produces a Markdown document with headings, lists, tables and images without typing Markdown, and the stored body is plain GFM the CLI and the SDK accept unchanged.
2. Opening and closing a document in Visual without edits changes nothing.
3. A document the editor cannot represent opens in Source with a notice; nothing is lost.
4. The preview and the Visual surface show real typography; the preview can fill the width.
5. Deleting an asset used by a Markdown document is refused, and "Used by" names the document.
