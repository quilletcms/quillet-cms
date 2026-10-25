# Quillet — Dashboard redesign

Status: drafted 2026-10-21 from the user's choices: shell **C** (sections as tabs under one header) out of four mocked-up layouts, with the left panel shown only where a section navigates by something, and **brand violet** as the primary colour out of three. It follows the sign-in and create-project redesign (`2026-10-20-quillet-auth-and-project-ui-design.md`, merged in #21) and reuses its pieces. Branch `feat/dashboard-redesign`.

**The approved mockups** are in [`2026-10-21-quillet-dashboard-redesign/`](2026-10-21-quillet-dashboard-redesign/), at 1440 × 900. Their HTML source is `source/shell.mjs` (with `source/head.html`), so exact Tailwind classes can be read off it.

| File | Shows |
|---|---|
| `content.png`, `content-dark.png` | The shell on the content index, light and dark |
| `editor.png` | The document editor |
| `media.png` | Media, folders in the left panel |
| `components.png` | The component library |
| `promote.png` | Promote, before a compare |
| `settings-project.png`, `settings-keys.png` | Settings: the project page as settings rows, and Keys |
| `projects.png`, `account.png` | The two pages outside a project |
| `colours-light.png`, `colours-dark.png` | The primary colour on buttons, the active tab, checkboxes and the sign-in button |
| `option-*.png` | The four shells that were compared; C was chosen |

Where this document and a mockup disagree, this document wins. Several decisions below were taken after the pictures, settling what a builder-check review of this document found in the code; each is marked **(ruling)**. The user approved the design with those rulings to be made on their behalf.

## 1. Why

The sign-in and create-project pages now share one system: a header, settings rows, cards and an action bar. The rest of the dashboard shares none of it. The screenshot tour on 2026-10-21 found four different page layouts, a sidebar that holds eleven unrelated things, editor top bars with up to eight equally weighted controls (the breadcrumb truncated to "Acme Marketi… / pag… / ho…"), settings that are one long form behind tabs, and no brand anywhere but the logo. The user's brief: the dashboard should match the new sign-in page, "structured and looks good". Asked what they reach for most inside a project, they said the document tree and moving between sections, and that the environment switcher can move to a header.

## 2. Goals, non-goals, anti-goals

**Goals**

- One shell for every project page: a header for context, a row of section tabs, a left panel only where it helps, and a page area.
- One page pattern everywhere: a heading with one line of explanation, actions on the right, then cards.
- The tree and the sections are the most prominent navigation; project, environment and account move to the header.
- Brand violet as the dashboard's accent, on primary actions only.
- No horizontal scroll at 390, 1024 and 1280 px on any project page (today the shell scrolls sideways on a phone).

**Non-goals**

- No API change. Everything here is presentation and navigation over data the dashboard already fetches.
- No change to what any screen does: the editor's save, publish, conflict and history behaviour; Promote's compare and confirm flow; Media's upload, details and delete; the builder; keys, webhooks, members and environments. Only layout, hierarchy, copy where stated, and where controls live.
- The schema-form, Markdown and JSON editors' internals are not restyled beyond the colour token.

**Anti-goals: this fails even if it technically works when**

- an accessible name, landmark or role the tests or a screen reader rely on disappears without a replacement (§7.1);
- the brand colour shows up on anything but the places §4 lists;
- a page scrolls sideways at phone width, or the header wraps into two lines on a laptop;
- moving a control (the environment switcher, Sign out, a settings tab) loses its behaviour: `?env=` handling, the sign-out failure message, owner-only hiding of Keys and Webhooks.

## 3. The shell

Applies to every route under `/p/$project`. Today: `components/shell/app-shell.tsx` (a 280 px `Sidebar` beside a `TopBar` and `main`), with routes filling `SidebarSlot`, `TopBarActions` and `useBreadcrumb`.

### 3.1 Header (56 px, `<header>`)

Left to right:

1. **The mark**, a link to `/` named "All projects" (visually just the mark).
2. **Project switcher.** The project's initials tile and name with an up/down chevron. A menu lists the person's projects (`useProjects`), the current one checked, then "All projects" and "New project". Choosing one goes to that project's content index; choosing the open one again does nothing (Radix reports it as a change, and following it would drop `?env=` and the page).
3. **Environment switcher**, moved from the sidebar. A select showing the environment's name. Same behaviour as today's `EnvSwitcher` (`?env=`, the default environment, its accessible name "Environment"). **(ruling)** No coloured dot: an environment has no status to show (`EnvironmentView` carries only `isDefault` and `previewUrl`), and the mockups' green and amber dots would have meant nothing. The same goes for Promote's From and To.
4. **Quick open** (right side): a search field styled as a button, "Search content", with a `⌘K` hint (`Ctrl K` off macOS). It opens a command dialog (`ui/command.tsx`; cmdk is already a dependency) that lists the current environment's documents by title and key from the listing the content index already drains (`useAllDocuments`), plus the five sections. Enter opens the document's editor or the section, keeping `?env=`; a schema opens in the builder, as it does from the content index. One entry per key, titled by the default locale. The shortcut steps aside while focus is in a text field other than the dialog's own, and while another dialog is open. The dialog's description (read to screen readers) is "Find a document by its title or key, or go to a section.", its field is named "Search content" and its list "Documents and sections"; its groups are headed "Documents" and "Sections"; while the listing loads it says "Reading the documents…", if the listing fails "The documents could not be read. The sections are still here.", and when nothing matches "Nothing matches." This is new, and client-side only.
5. **Theme toggle**, as today.
6. **Account menu**: a round button with the person's initials, dark on the light theme as the mockups draw it, and in the dark theme a muted fill with a hairline ring rather than the near-white foreground (content-dark.png). Its menu shows the name and email, then "Account" and "Sign out" (today's `AccountLink` and `SignOutButton`, keeping the sign-out failure message).

The breadcrumb leaves the header (§3.4).

### 3.2 Section tabs (44 px)

Directly under the header: Content, Media, Components, Promote, Settings, each with its icon. The active one has a 2 px brand-violet underline and full-strength text; the rest are muted. It stays the `nav` named "Project sections" with `aria-current="page"` on the active link (today's `ProjectNav`), and keeps carrying `?env=` on every link.

### 3.3 Left panel (256 px)

Shown only when the route puts something in it (`SidebarSlot`, as today; the panel is absent, not empty, when nothing is mounted). It has a title row (the section's name) and scrolls on its own.

- **Content:** the document tree, restyled to the mockup: uppercase group labels, folders with counts, components with braces. Its four sections, its one-level-at-a-time navigation through `?prefix=` and its keyboard model (`use-tree-keyboard.ts`) are unchanged. **(ruling)** The mockups' "Filter the tree" box is left out: the tree has no filter today, and quick open (§3.1) already finds a document by name.
- **Media:** the folder list (`components/media/folder-nav.tsx`) and "New folder".
- **Settings:** the five settings pages as a vertical list, replacing today's tabs (§5.7). Keys and Webhooks stay hidden from a known non-owner, as today.
- **Components, Promote:** no panel; the page takes the full width.

It stays a complementary landmark named "Project" (`aside aria-label="Project"`), so the skip link and the tree's keyboard model are unaffected.

### 3.4 Page bar

The editor, the component builder and version mode put a breadcrumb and actions in the top bar today (`useBreadcrumb`, `TopBarActions`). They now render a **page bar**: a sticky, 56 px row at the top of `main` (background at 90% with a backdrop blur, bottom border), holding the breadcrumb on the left and the actions on the right. **(ruling)** It is drawn only when a route puts **actions** in it (the editor, the builder, version mode). Index pages keep calling `useBreadcrumb`, because that trail is what names the browser tab (`ShellDocumentTitle`; "Media · Acme · Quillet"), but they draw no page bar: they use the page header instead (§3.5). The slots keep their names and contracts so the editor and builder change only where §5 says.

**(ruling, final review)** The breadcrumb is the route's trail and nothing before it: the bar does not open with the project's name. The header's project switcher already names the project a few pixels above, and at 1024 px with the panel open that extra crumb squeezed the editor's trail to "A… / / H…". The tab title still names the project, because `ShellDocumentTitle` reads the trail and the project separately ("Hero · Acme · Quillet"). For the same width, History, Preview and Versions show only their icons below 1280 px (`xl`), not only below 768 px; their names stay on the buttons and show as tooltips on that same breakpoint (`IconNameTip`, which always renders the tooltip and only gates its opening on the width, so crossing 1280 px never remounts the button under the keyboard's focus).

### 3.5 Page area

Index pages (content index, Media, Components, Promote, the settings pages, Projects, Account) start with a **page header**: `h1` (24 px, semibold), one line of muted explanation under it, and the page's actions on the right with the primary one last. From 640 px the actions keep that place beside however long an explanation, which wraps its own lines instead; only on a phone do they drop under the title. Content then sits in cards (`rounded-xl border bg-card`). Tables live inside a card with a muted header row. Every index table takes its card, its header row and its wide-only cell class from one module, `components/table-card.tsx` (`TableCard`, `TableHead`, `WIDE_CELL`), so the phone rule below is written once; the colour of the header's words and per-cell extras stay with each table. Narrow-content pages (Components, Promote, Settings, Projects, Account) cap their width, centred: `max-w-5xl` for Components, Promote, Settings and Projects, and the narrower `max-w-4xl` for Account; Content and Media use the full width.

### 3.6 Narrow widths

- **Below 1024 px:** the left panel collapses behind a button at the start of the section tabs, named after the panel's title ("Show Content", "Show Media", "Show Settings"), and opens as a sheet over the page (`ui/sheet.tsx`); at exactly 1024 px it is still beside the page. **(ruling)** The sheet closes when the page changes under it (opening a document from the tree), and focus goes to the page as after any other change of page; opening a folder is the same page, so the sheet stays open to go on browsing. The tabs row scrolls horizontally if it does not fit, never the page.
- **Below 640 px:** the header keeps the mark, the project switcher (name truncated), the environment switcher (capped narrower, name truncated), the theme toggle and the account menu; quick open moves into the account menu's top section. The menu renders it only below 640 px (by media query, `BELOW_SM`) rather than hiding it with CSS above it, so a wider window's menu has no invisible item for typeahead to land on. **(ruling)** The theme toggle stays because nothing else offers the theme: hiding it would take the choice away from a phone rather than move it. Index-page tables become stacked rows (title, then the key, status and date on one muted line).
  - **Amended 2026-10-25.** As first written, the environment switcher moved into the account menu too, as radio items under an "Environment" label. On a phone nobody found it there — the user reported being unable to switch environments at all — so it stays in the header at every width, and the project's and the environment's names share the room and truncate. The menu's "Environment" group is gone.
- No page scrolls sideways at 390 px. This fixes the existing overflow.

## 4. Colour

**(ruling)** The violet gets a token of its own instead of replacing `--primary`. Today `--primary` also colours Markdown links (`--tw-prose-links`), Promote's "added" badge, line-diff highlights, drag-and-drop tints, progress bars, the asset picker's selection ring, checked field labels and two Badge variants. Turning it violet would spread the colour well past the places below, and violet text on the dark background is about 3.7:1, which axe flags.

- New tokens, the same in both themes: `--action: #5559E6`, `--action-hover: color-mix(in oklch, var(--action), black 12%)`, `--action-foreground: #fff`, mapped in `@theme inline` as `--color-action`, `--color-action-hover` and `--color-action-foreground`. White on `#5559E6` is 5.31:1. A lighter dark-theme variant was refused: `#6D70F0` with white text is under 4.5:1.
- **Where the violet goes, and nowhere else:** the default `Button` variant (every primary button, including the sign-in and create-account submits), the checked `Checkbox`, and the active section tab's underline (§3.2). `--primary` and everything that reads it are unchanged, and so is `--ring`: focus rings stay neutral.
- **The brand rule in `styles.css` changes.** Its docblock says the brand is spent only on the mark and the auth panel's glows; it now names the action colour as the third place, and says why: the user asked for it on 2026-10-21, as one accent for the one action per screen that moves work forward. Nothing else gains colour: no violet text links, headings, badges or backgrounds.
- **Status colours** for content state get tokens of their own: `--status-live` (green, `oklch(0.65 0.15 150)`) and `--status-changed` (amber, `oklch(0.75 0.15 75)`), used only as 6 px dots beside a word. Draft is a hollow muted dot. The word always carries the meaning; the dot is a second cue. They are for content state only (§3.1's ruling).

## 5. Screens

### 5.1 Projects (`/`)

Header without a project: the mark and "Quillet", then theme and the account menu (the shared `AppHeader` from #21, restyled). Page header "Projects", "Each project is one site: its own documents, environments and keys.", and "New project" (primary). Projects as cards in a grid of three (two below 1024 px, one below 640 px): initials tile, name, slug, then the locales and "Created …". The whole card is the link, named by the project's name. The empty state stays as today. **(ruling)** The mockup's Documents, Environments and "Updated" are left out: `ProjectView` carries `createdAt` but no update time, document count or environments, and fetching them per project, or changing the API, is out of scope.

- **Builder's choices (Task 10).** `AppHeader` is the project header's row without the project: 56 px, the mark as the link "All projects" (as in §3.1) with the word "Quillet" beside it as plain text, then the theme toggle and the account menu, which holds only the person here since there is no environment or quick open to carry. Projects, Account and the create-project page share an `AppFrame`: the skip link, `AppHeader` as a landmark above the content, and `main#content`, which takes focus on arriving from another page (not on a first load), as the shell's does on a change of route. A card's link is named by `aria-labelledby` on the name and described by the slug, the locales and "Created ‹relative date›"; the initials tile is the project switcher's (`ProjectTile`), larger. Projects is `max-w-5xl`, Account `max-w-4xl`.

### 5.2 Content index (`/p/$project/content`)

Page header "Content", with "Everything in ‹environment›: N documents, M components." and the "New" menu (primary). Filters: search, type and a new **status** filter (Any, Published, Changed, Draft) beside the existing View select. The table: Title (title above, key below in mono), Type badge, Status (dot and word: Published when `publishedVersion` equals the current version, Changed when it is lower, Draft when it is `null`), Locales (the locales it exists in; "2 missing" only when the project has locales it lacks), Updated (relative time). Component definitions keep their own type and show their name instead of "—". The "ready" banner and "Start here" from #21 stay above the table.

- **(ruling) Status per row** comes from the same locale the row's version does today: `contentRows` folds a key's locales into one row by the default locale (or the first locale that exists). A translation's own unpublished edits show in the editor's Translations card, not in the index.
- **(ruling) Sorting.** Key, Version and Created leave the table as columns, but every sort `?sort=` accepts today (title, key, version, created, updated) stays, through a "Sort by" select beside the filters, so remembered index addresses and old links keep working.
- **(ruling) The other two states keep their behaviour.** The folder summary (`?prefix=`) and the work-queue views (`?view=`, filtered on the server, with their Locale and Content type filters) get the page header and the card treatment; what they show and how they filter does not change.
- **Builder's choices (Task 5).** The status filter writes `?status=published|changed|draft` and Any is the absence of it, as All content is for View; it narrows client-side, like search and type, and an empty result names it ("Nothing matches … the status Draft."). The "Sort by" select offers Updated, Title, Key, Version and Created; beside it a toggle button named "Ascending" (`aria-pressed`) turns the order round, and choosing another sort keeps the direction. A row without a title is titled by its key, as in quick open, and the title is the row's link with the key under it. The folder summary's page header is the folder's `_index` title (or its name) and description with "New" as its action; its path stays in the count, now in a card. A view's page header is the view's name, with no action.

### 5.3 Document editor (`/p/$project/content/$`)

- **Page bar:** breadcrumb (folder, then the document's title; no project crumb, §3.4); a status pill ("Published", "Changed since published" or "Draft", with the dot); the locale switcher; then, on the right, History (ghost), Preview (ghost), the publishing actions menu, a divider, Save (outline) and Publish (primary). Today's separate "Preview on website" button folds into **Preview**, a menu with "Content preview" and "On website" (the website item disabled with the existing reason when there is no preview URL).
- **(ruling) The "…" menu** is today's "Publishing actions" menu (Unpublish), unchanged: shown only when the document is published, shared with the builder and version mode through `PublishControls`. Nothing new goes in it.
- **(ruling) Save stays one click.** It is still the metadata form's submit button (`form={METADATA_FORM}`), Ctrl+S still submits that form, and the optional "Message" stays a field of that form. It moves into its own small card at the bottom of the details column, titled "Change note", so it sits next to the other things a save carries. No popover.
- **Body:** the form or editor (left, in a card) and a 320 px details column (right).
- **(ruling) Content preview keeps its behaviour.** It stays the column it is today, between the editor and the details, with the same per-document remembered choice, the same default (on for pages, `usePreviewChoice(..., kind === 'page')`), click-through and narrow-width tabs. Only its switch moves, from the "Content preview" button beside Form/JSON to Preview → "Content preview". The details column is never unmounted while the preview is open, because Save and Ctrl+S submit the form inside it.
- **Details column** becomes cards: **Translations** (each locale with its state), **Details** (title, order and tags, with order and tags side by side), **Publishing** (searchable, component), and **Change note** (the message). **Used by** stays as a card only when the document is referenced, and **(ruling)** the inherited-fields panel (`InheritedPanel`, with its Apply action) stays, as a card at the top of the column whenever it shows today.

The Markdown editor keeps its Visual/Source toggle and toolbar, inside the card. Conflict, history, version mode, Expand and the unsaved-changes guard work exactly as today.

- **Builder's choices (Task 6).** The pill says "Changed since published" where the index says "Changed" (`ContentStatus` takes the longer word as a `label`); it is a tab stop whose tooltip reads "Version N", or "Version N · version M is published" when changed, and it is not drawn in version mode. The document route draws it with the locale switcher in a second page-bar slot, `PageBarMeta`, which draws the bar as `TopBarActions` does, so the locale switcher keeps its bar on the missing-translation screen. The breadcrumb's last crumb, and so the browser tab, is the document's title, read from the same cached query, and falls back to the key's last segment while that loads or when there is no title; earlier crumbs shrink four times as fast as the last. In the Preview menu, "Content preview" is a checkbox item. Without a preview URL, "On website" is `aria-disabled` rather than disabled, so the arrow keys still reach it and choosing it does nothing. The reason is written under it in the menu, and is its description, since a menu item has no tooltip; a failed mint is announced beside the button, because the menu has closed by then. The column's order is the inherited fields, Translations, Used by, Details, Publishing, Change note; the fields keep their labels (Schema, Message). Used by is still drawn while it loads or after it fails and goes once the answer is "nothing". The form or the editor sits in a `rounded-xl border bg-card` card, and the editors keep their own bordered surfaces inside it. `PublishControls` puts its menu before Publish everywhere, so Publish is last on the builder's bar too, and the conflict panel's "Save resolved version" is outline, so the editor keeps one violet button. Below 1280 px History and Preview show only their icons, keep their names, and show those names as tooltips (768 px originally; moved to `xl` in the final review, §3.4). Below 640 px the page bar wraps instead of overflowing: the breadcrumb has the first row to itself, the status pill (keeping its words) and the locale come next, and the actions follow, beside them when they fit and on their own row when they do not. Empty slot hosts take no row. Below 1024 px, where the details column stacks under the body, the body keeps a 384 px floor, and the narrow Edit / Content preview tabs a 448 px one, so the body and the column stack rather than overlap, and the page scrolls.

### 5.4 Media (`/p/$project/media`)

Folders in the left panel (§3.3). Page header "Media", "Files shared by every environment. ‹used› of ‹quota› used.", and "Upload files" (primary). Filters: search and type; the "Show" filter and the grid/list toggle stay, on the right. The grid's tiles get a 4:3 preview area with the name and size underneath, one card each. The detail sheet, upload dialog and picker are unchanged apart from the colour token.

- **Builder's choices (Task 7).** The usage finishes the header's sentence, held by a placeholder of its width while the listing loads and left out if the listing fails. The filters keep their visible labels (Search by name, Type, Show), as the content index's do, and Show and the layout toggle are grouped on the right. A tile is a card with the picture running to its edges and the name and size under it, in wider columns than the picker's (two on a phone, at least 14rem each from 640 px); the picker, its folder tile and the upload row keep their inset frame. The folder list has no heading of its own, since the panel's title says Media; the open folder is lifted as a card (`bg-background`, a shadow and a hairline ring), and "New folder" is a quiet button under the list. The upload queue's "Use existing … file" is outline, so Upload files stays the one primary. The list layout is an index table in a card with a muted header; below 640 px a row is the file's name with its type, size, dimensions (when it has them) and upload date on one muted line.
- **Builder's choices (file preview).** A file opens at full size in a dialog, `FilePreviewDialog`: 95% of the window up to `max-w-6xl` and 90% of its height, the whole screen below 640 px. Its title is the file's name, its description the type and size ("image/jpeg · 10 KB"), and its header holds "Open in new tab" and "Download", both outline links to the file's own (for a private file, signed) URL; nothing in it is violet, and it opens with focus on Close. Which element draws a file is one function, `previewKind`, shared with the sheet. An image is the original, `object-contain` on `bg-muted`; TIFF and HEIC, which most browsers cannot draw and the API makes no variants of, are shown like any other type without a preview. A PDF is an `<object>` whose fallback reads "Use Open in new tab to read it.", since the sheet's "Open the URL below" has no URL below it here; video and audio are the native players. A picture or a player that fails to load says "This file could not be loaded here." and "Try Open in new tab, or Download it." A text file (`text/*`, JSON, XML, JavaScript, YAML and the `+json`/`+xml` types) is fetched through the query cache, which aborts the read when the dialog closes, and only its first 200 KB is read (the stream is cancelled there), with "Showing the first 200 KB of ‹size›." under it; the wait says "Loading the file…", and a failed fetch or a refusal says "This file could not be loaded here." with "Use Download to save it and read it on your computer.", because delivery serves text as an attachment and a new tab would only download it. The text is a `<pre>` that wraps and scrolls and is a tab stop. Anything else is its type glyph, "No preview for this type." and a second Download beside it. Download relies on the `download` attribute, which browsers ignore across origins (the file then opens instead); a signed `?download=1` that answers `Content-Disposition: attachment` would be the server-side fix later. The dialog lives in the Media page's state, not the address, so the sheet under it is untouched; focus goes back to the button that opened it, handed over from the click rather than read off the active element, which Safari and Firefox never move to a clicked button. Each tile has a "Preview ‹name›" chip (solid `bg-background/90`, a border and a shadow, so it reads on any picture in both themes) at the bottom right of its picture, clear of the private badge; it is a sibling of the tile's own button laid over it, shown on hover and focus and always where nothing can hover, and the tile keeps its hover tint while the pointer is on the chip. In the list layout the same chip ends the name cell rather than taking a column, so a phone keeps it. In the sheet, a picture has a button named "Open preview of ‹name›" laid over it, with an expand mark in its corner, rather than wrapped round it, so the picture stays an image with its alt text; a PDF, a video or an audio track keeps its own controls and has the button beside it; a text file shows its glyph with "Open the preview to read it." and the button beside it; any other type has no button, since the dialog would show the same glyph. The e2e lookups of a file's tile by name are now `exact: true`, since "Preview ‹name›" contains the name.

### 5.5 Components (`/p/$project/components`)

No panel. Page header "Components", "Reusable shapes of content. An instance is a document made from one; a page component makes pages.", "Download types" (outline) and **(ruling)** "New" (primary), still the menu it is today with Component and Page. The table: Component (name, key below; "makes pages" for a page component), Fields, Used by ("3 pages", "2 instances", "Not used yet"), Status (dot and word), and the row menu. The builder (`/components/$name`) gets the page bar (§3.4) and otherwise keeps its layout.

- **Builder's choices (Task 7).** Status uses the index's words (Published, Changed, Draft), not the editor pill's longer "Changed since published". Used by counts pages for a page component ("1 page", "3 pages") and instances otherwise, says "2000+ …" at the scan's bound, and "Not used yet" at zero, muted but still the link to the Instances tab; a singleton keeps "Singleton" and "Singleton · not created yet". Fields keeps its words ("5 fields", "No fields") so the phone's line reads on its own. The name cell's "Embeds …", "Singleton" and "Page" lines go, and so do the Draft and Published version columns: the version numbers are the builder's to show. Below 640 px a row is the name, then one muted line holding the mono name (and "makes pages") followed by the fields, the use and the status (words, so a row keeps one link to its instances), and the row menu. The builder's page bar is the editor's: its status is the same dot pill in `PageBarMeta` after the breadcrumb, with the version in its tooltip and no bare `vN`; on the right Versions is quiet (ghost, the History icon, its name as a tooltip below 1280 px, §3.4), then the "…" menu, a divider, Save (outline) and Publish (primary). On New component, where there is nothing to publish yet, there is no pill and Save is the primary. A field row's own Save and the Instances tab's "New instance" are outline. Version mode's bar keeps its one action (Versions, or History in the editor), and Restore stays its primary.

### 5.6 Promote (`/p/$project/promote`)

No panel. Page header "Promote", "Compare two environments, then move the documents you choose from one into the other." The setup card reads as a sentence: From (environment) → To, then Folders, with the locales on a muted line and Compare (primary) bottom right. "Add folder" and per-folder locales stay, under the first folder field. The compare table, row diff, confirmation and results keep their behaviour. The selection footer stays sticky but sits **inside** the page's width and no longer covers the content under it (today it overlaps). Recent promotions stay below, in a card.

- **Builder's choices (Task 8).** The page is `max-w-5xl`, as the mockup has it, and reads top to bottom as the setup card, the comparison, then Recent promotions. The setup card puts From → To beside the folders from 1024 px and above them below that. The column is headed "Folders". Each folder's field keeps its own visually hidden label, "Folder", and the placeholder "Everything, or a folder like landing/" replaces the old help line, which said the same. Each folder's locales sit on one muted line under it ("Locales", then the boxes). "Add folder" follows the last folder, and Compare sits alone at the bottom right under a rule. The comparison (refusals, results, the table and the selection footer) is a section of its own. The footer appears only once a comparison has been asked for, since before one there is nothing to select. It is `sticky bottom-0` and the last child of that section, so it stays in reach down a long table, comes to rest in the flow under the last row, and never rides over Recent promotions. Everything in the table's body keeps a bottom scroll margin taller than the footer (10rem, 16rem below 640 px), so a row reached with Tab is scrolled clear of it. **One violet button:** Compare is primary until the footer is up with its Promote button. From then on the footer's button is the primary and Compare is outline. While a promotion runs, nothing is violet, because the run is the next step. A viewer's footer is a sentence, so for a viewer Compare stays primary. Recent promotions is headed with the environment's name ("Recent promotions into Prod"), as the switcher shows it, and keeps its fold-away header as the card's header row.

### 5.7 Settings (`/p/$project/settings/*`)

The settings sections move from tabs to the left panel (§3.3). Each page gets a page header and settings rows (the `SettingsRow` and `ActionBar` from #21):

- **Project:** rows General (name, slug read-only with "Cannot be changed.") and Locales (the token-field picker and the default), inside one form whose save bar is the `ActionBar` with "Save changes" (primary), disabled until something changes, with "No unsaved changes." on the left. **(ruling)** Search is a third row **outside** that form: its checkbox keeps saving the moment it changes, through its own mutation, with the confirmation before turning search off, and "Rebuild search index" stays its own action. The row says "Saves as soon as you change it." so it does not read as part of the form above.
- **Environments, Keys, Webhooks, Members:** page header with the page's explanation (today's sentences) and its primary action ("New environment", "New key", "New webhook", "Add member"), then the list as a table card. Row actions stay where they are; destructive ones (Revoke, Delete) use the destructive text colour.

The settings routes and their addresses do not change.

**(ruling)** All five settings pages share one width, the settings layout's `max-w-5xl`. Project has no narrower cap of its own, so the page header stays in the same place when somebody moves between the sections.

- **Builder's choices (Task 9).** The panel's list is the `nav` "Settings sections", one row per page, the current one lifted as a card the way Media marks its open folder; in a narrow window following a link changes the page, so the sheet closes. Every page draws its page header in every state, loading, failing and refused included, so the page is named whatever it goes on to say; a header action appears only where the page offered it before (Keys, Environments and Members once their list has loaded, Webhooks always for an owner). The header buttons are the default size; "Compare & promote" stays outline beside "New environment". Project's header says "The name, the languages and how sites find this project's content."; General says "The name people see in the dashboard. The slug is permanent." and shows the slug read-only in mono, never sent; Locales says "Every locale this project is written in. Documents fall back to the default when a translation is missing.", which replaces the Locales field's own help. "Saved." stays a banner above the rows. The save bar is the form's last child, under Locales, and the Search row follows the form, so at the end of the page the bar rests between them. The bar's note reads "No unsaved changes." when clean and "Unsaved changes." when not. Search's row description is "Lets sites ask the delivery API which published pages answer a question. Saves as soon as you change it." The explanations: Keys keeps today's sentence after the mockup's "Keys let a site or a pipeline read and write this project."; Webhooks keeps its own; Environments, which had none, takes the create form's "Each one is a separate copy of the content with its own delivery URL."; Members, which had none, says "Everybody who can open this project, and what their role lets them do." Environments and Members move from lists to tables: Environments shows the name with its Default badge, the key under it, and a "Website preview" column ("Not set" when there is none); Members shows the name with the email under it and a Role column. Remove is destructive like Revoke and Delete, so it takes the same red text, which stays red on hover. Keys names a bound environment by its display name ("Prod"), as the switcher and Promote do, and by its key only if the project has no environment with that key. Environments, like Members, draws its actions column only for somebody who may act on a row. Below 640 px the header rows go and so do the secondary columns, leaving the name cell and the row's actions: Keys puts the kind, the scopes, the environment and the last use on one muted line (Created stays a wide window's), Webhooks the status and the last delivery (the URL, events and environments are a wide window's, since the name opens the deliveries that answer "is it working?"), Members the email and the role, and Environments its key and the website preview URL ("No website preview" when there is none).

### 5.8 Account (`/account`)

The same header as Projects: **(ruling)** both pages move onto the shared `AppHeader` (Account draws its own header today). Page header "Account", "Signed in as ‹email›." Personal access tokens as a settings row: the explanation on the left, the token list or the empty state ("No tokens yet", with "New token" primary) in a card on the right.

- **Builder's choices (Task 10).** The tokens row keeps today's explanation and empty-state sentence. New token is the one violet button and is in one place at a time: in the empty card, or above the table once there is one, and not while the list loads or has failed. The dialog wraps the list rather than its button, so minting the first token, which swaps the empty card for the table, does not take the secret with it. The table runs to the card's edges with a muted header row; Revoke is the destructive text colour; below 640 px a row is the name and token id, then "used …" and "expires …" on one muted line.

## 6. Pieces

New or reshaped components, so the screens share them:

- `ProjectHeader` (the header in §3.1), with `ProjectSwitcher`, the moved `EnvSwitcher`, `QuickOpen` and `AccountMenu`.
- `SectionTabs` (from `ProjectNav`).
- `ShellPanel` (the left panel and its narrow-width sheet).
- `PageBar` (from `TopBar`, now inside `main`).
- `PageHeader` (title, description, actions).
- `ContentStatus` (dot plus word, from the three states in §5.2).
- `SettingsRow` and `ActionBar` from #21, reused.

`Sidebar` and `TopBar` go once nothing renders them.

## 7. Constraints

### 7.1 Names, roles and landmarks that must survive

The unit tests (Vitest + Testing Library) and the browser suite (Playwright) find things by these. Where §3 moves something, it keeps its name.

- The `nav` "Project sections" with `aria-current="page"`; the `aside` "Project"; the skip link and the content `main` with its id.
- The combobox "Environment" (now in the header) and its behaviour.
- "Sign out" and "Account" (now inside the account menu: tests that click them open the menu first, and are updated to do so).
- The editor's "Save", "Publish", "History" and the locale switcher's name. "Preview on website" becomes a menu item "On website" inside "Preview"; tests that use it are updated.
- Settings links' names and addresses ("Project", "Environments", "Keys", "Webhooks", "Members"), now in the panel.
- Every `exact: true` lookup the browser suite already uses (#21 and #24).

### 7.2 Accessibility

- The header's menus are Radix menus (`ui/dropdown-menu.tsx`) with keyboard support; the account button is named "Account menu".
- Quick open is a dialog named "Search content", reachable by `⌘K`/`Ctrl K` and by its button.
- **(ruling)** Focus on route change stays as `useRouteFocus` does it today: on `<main>` (asserted by `test/shell/app-shell.test.tsx`).
- Contrast: violet with white text 5.31:1; status dots always carry a word beside them.
- The browser suite's axe pass covers every screen in both themes and must stay clean.

### 7.3 Conventions

Existing tokens, `ui/*` primitives, `cn`, Lucide icons and Tailwind utilities only; no new dependency (cmdk is already one). House-style docblocks that say why. Spec amendments in the same commit as the code they describe.

## 8. Tests

- Unit tests are updated for moved controls (account menu, environment switcher in the header, settings in the panel, the editor's page bar and Preview menu) and added for what is new: the project switcher, quick open (filtering, Enter opens a document, the shortcut), the content status (all three states), the status filter, the settings panel hiding owner-only pages from a known non-owner, the "Sort by" select keeping every `?sort=`, and the Preview menu opening the content preview and the website preview.
- The browser suite is updated where locators move, and its narrow-width checks (`expectFitsWhenNarrow`) gain a 390 px check on the content index, the editor and Settings.
- Run in full before every push: `npm run lint` and both unit suites, plus the browser suite when the user's dev servers are stopped.
- **Builder's choices (Task 11).** The 390 px check is `expectFitsWhenNarrow(page, { phone: true })`: in the narrow project only, on the populated content index, each editor and Settings' Project page, the window is set to 390 × 844, the panel's leaving is awaited as the sign the phone layout has rendered, the page must not scroll sideways, and the window is put back. `expectToFit` now tells the project shell by its "Project sections" tabs, since Projects, Account and the create-project page have a `main#content` of their own. The locale and reference pickers keep their popup in view (`useKeepInView`, `scrollIntoView({ block: 'nearest' })` on opening and whenever the number of options changes, not after every render; each list is capped at `max-h-60` with its own scrolling, so `nearest` never pushes the field out of sight): with the header, the tabs and a page header above every form, a field low in a 768 px window opened its list past the bottom edge.

## 9. Left to the builder

- Component file layout, within §6.
- Exact spacing and type sizes, within the mockups' source.
- The quick-open dialog's ranking (title matches first is enough).
- The order of work. The shell (§3, §4) is the first, standalone step; the screens follow, each a step of its own.

## 10. Done

Every screen in §5 matches its mockup in light and dark, at 1440, 1024 and 390 px, with no sideways scroll. The user approves them from screenshots of the running dashboard. Lint and both unit suites pass; the browser suite passes, including its axe checks. The work is committed on `feat/dashboard-redesign` with conventional commits and no AI attribution, and a pull request is open against `main` on `quilletcms/quillet-cms`.
