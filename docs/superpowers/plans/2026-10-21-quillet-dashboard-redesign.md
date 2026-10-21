# Dashboard Redesign — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the approved dashboard redesign: shell C (one header, section tabs, a left panel only where a section navigates by something, a page bar for the editor and builder), the brand-violet action colour, and every screen restyled to the shared page pattern.

**Architecture:** The shell keeps its slot mechanism (`SidebarSlot`, `TopBarActions`, `useBreadcrumb` in `components/shell`) and changes what renders the slots: a `ProjectHeader` and `SectionTabs` replace `Sidebar`'s top half, `ShellPanel` renders the sidebar slot only when something is mounted in it, and `PageBar` renders the actions slot inside `main`. Screens adopt a shared `PageHeader`, cards and `ContentStatus`. The violet is a new `--action` token used by the default `Button`, the checked `Checkbox` and the active tab only.

**Tech Stack:** React 19, TanStack Router/Query, react-hook-form + zod 4, Tailwind 4 with the tokens in `src/styles.css`, shadcn (Radix) primitives in `src/components/ui`, cmdk (`ui/command.tsx`), Lucide icons. Vitest + Testing Library + msw 2 (`test/`); Playwright browser suite (`e2e/`).

**Spec:** `docs/superpowers/specs/2026-10-21-quillet-dashboard-redesign-design.md`, with the approved mockups and their HTML source in `docs/superpowers/specs/2026-10-21-quillet-dashboard-redesign/`. Every **(ruling)** in the spec is binding. Where a mockup and the spec disagree, the spec wins.

## Global Constraints

- Branch `feat/dashboard-redesign` in the worktree `.claude/worktrees/cranky-davinci-e7526d`. Do not push before Task 11.
- Node 26: prefix every command with `PATH="$HOME/.nvm/versions/node/v26.8.2/bin:$PATH"`.
- Ports 3000/5173 belong to the user's dev stack; never `docker compose up`; never run `npm run e2e` from a task (Task 11 runs it). A scratch stack runs on API 3001 / Vite 5174 from `.claude/launch.json` for looking at screens.
- **Before every commit:** `npm run lint`, `npm test -w apps/dashboard`, and `npx tsc -p apps/dashboard/tsconfig.json --noEmit` pass. A test that fails only while the machine is busy (`test/markdown/speed.test.ts`, `test/settings/webhook-deliveries.test.tsx`, the API suite's long files) is re-run alone before concluding anything.
- No API change. No new dependency.
- **Names that must survive** (spec §7.1): `nav` "Project sections" with `aria-current="page"`; `nav` "Settings sections"; `aside` "Project"; the skip link and `main#content`; combobox "Environment"; "Account", "Sign out"; editor "Save", "Publish", "History"; the locale switcher's name; the settings links' names and addresses; every `exact: true` lookup in `e2e/`. "Preview on website" becomes a menu item "On website" inside a "Preview" menu.
- **Behaviour that must not change:** `?env=` on every section link; the sign-out failure message; owner-only hiding of Keys and Webhooks; Save as the metadata form's submit (`form={METADATA_FORM}`) and Ctrl+S; the content preview's remembered choice and per-kind default; focus on `main` after a route change; the browser tab title from the breadcrumb trail.
- **Phone width (spec §3.6):** below 640 px every index-page table (content index, Components, Keys, Webhooks, Members, Environments) becomes stacked rows: the title, then its secondary values on one muted line. Each task that restyles a table owns this for its tables.
- Brand violet only on the default `Button`, the checked `Checkbox` and the active section tab (spec §4). `--primary` and `--ring` are unchanged.
- Copy is the spec's, verbatim. Docblocks say why, in the house voice. Spec paragraphs are amended in the same commit as the code they describe.
- Commits: conventional prefix, imperative subject, a why-body. **No AI attribution, no `Co-Authored-By`, ever.** One commit per task.

## Review Focus

1. **The environment switch from the header.** Changing environment on any page (Content, the editor, Media, Settings) keeps the person on the same page in the new environment, as the sidebar switcher did. Test in Task 3.
2. **A known viewer in Settings.** Keys and Webhooks are absent from the settings panel and refused by address, exactly as with the tabs. Test in Task 9.
3. **Save after the editor's layout change.** Save and Ctrl+S still submit the metadata form with the content preview open and with Expand on. Test in Task 6.
4. **Phone width.** No page scrolls sideways at 390 px, the left panel opens as a sheet below 1024 px, and the header never wraps at 1024 px. Checked in Task 11, and the shell test in Task 4 asserts the sheet trigger exists below 1024 px.
5. **Old index links.** `?sort=key`, `?sort=version` and `?sort=createdAt` (and `?dir=`) still sort the content index after the Key, Version and Created columns leave the table. Test in Task 5.

---

### Task 1: The action colour and status tokens

**Files:** `src/styles.css`; `src/components/ui/button.tsx`; `src/components/ui/checkbox.tsx`; tests `test/ui/action-colour.test.tsx` (new).

**Produces:** tokens `--action`, `--action-hover`, `--action-foreground`, `--status-live`, `--status-changed` (both themes the same), mapped in `@theme inline` as `--color-action`, `--color-action-hover`, `--color-action-foreground`, `--color-status-live`, `--color-status-changed`. The default `Button` variant becomes `bg-action text-action-foreground hover:bg-action-hover`. The checked `Checkbox` becomes `data-[state=checked]:bg-action data-[state=checked]:border-action data-[state=checked]:text-action-foreground`. The brand docblock names the action colour as the third place and why (spec §4).

- [ ] Write the failing test: render a default `Button` and a checked `Checkbox`; assert the button's class list contains `bg-action` and not `bg-primary`; the checked box's contains `data-[state=checked]:bg-action`; an `outline` button's does not contain `bg-action`.
- [ ] Run it; see it fail.
- [ ] Implement the tokens, the two variants and the docblock.
- [ ] Run the full gate; commit `feat(dashboard): brand violet as the action colour`.

### Task 2: Shell — header, account menu, project switcher

**Files:** `src/components/shell/project-header.tsx`, `src/components/shell/project-switcher.tsx`, `src/components/shell/account-menu.tsx` (new); `src/components/shell/env-switcher.tsx` (header variant); `src/components/shell/app-shell.tsx`; `src/components/shell/sidebar.tsx` (loses the logo, project block, env switcher and footer); tests `test/shell/project-header.test.tsx` (new), `test/shell/env-switcher.test.tsx`, `test/shell/app-shell.test.tsx`, and any test that clicks "Sign out" or "Account" (`git grep -ln "Sign out\|name: 'Account'" apps/dashboard/test`).

**Produces:** `ProjectHeader({ project, environments, env })`, a 56 px `<header>` per spec §3.1 (mark link "All projects", `ProjectSwitcher`, `EnvSwitcher`, a placeholder slot for Task 4's `QuickOpen`, `ThemeToggle`, `AccountMenu`). `ProjectSwitcher({ project })`: a dropdown of `useProjects()` with the current one checked, then "All projects" and "New project". `AccountMenu()`: a round initials button named "Account menu" opening a menu with name and email, "Account" (link) and "Sign out" (today's `SignOutButton` behaviour, failure message included). `EnvSwitcher` keeps its combobox name "Environment" (visually hidden label in the header). Below 640 px (spec §3.6) the header keeps the mark, the project switcher (name truncated) and the account menu; the environment switcher moves into the top of the account menu.

- [ ] Tests first: the header renders the project name and the environment; choosing another project in the switcher navigates to `/p/<slug>/content`; "All projects" goes to `/`; the account menu shows the email and its "Sign out" signs out and lands on `/login`; a refused sign-out shows today's message and stays; the environment combobox still changes `?env=`.
- [ ] Update the existing tests that click "Sign out" or "Account" to open "Account menu" first.
- [ ] Implement; the shell's grid becomes header row + body; the sidebar keeps the nav and the slot for now (Task 3 replaces them).
- [ ] Full gate; commit `feat(dashboard): one header for project, environment and account`.

### Task 3: Shell — section tabs, left panel, page bar

**Files:** `src/components/shell/section-tabs.tsx` (from `project-nav.tsx`), `src/components/shell/shell-panel.tsx`, `src/components/shell/page-bar.tsx` (from `top-bar.tsx`); `src/components/shell/app-shell.tsx`; `src/components/shell/slots.tsx`, `use-shell-slots.ts`; delete `sidebar.tsx` and `top-bar.tsx` once unused; tests `test/shell/project-nav.test.tsx` (renamed to section-tabs), `test/shell/app-shell.test.tsx`, `test/shell/shell-panel.test.tsx` (new).

**Consumes:** Task 2's `ProjectHeader`.

**Produces:**
- `SectionTabs({ slug, env })`: the `nav` "Project sections", horizontal tabs per spec §3.2, active link `aria-current="page"` with a 2 px `border-action` underline, `?env=` kept. Horizontally scrollable when it does not fit.
- `ShellPanel`: renders the sidebar slot's host element as `aside aria-label="Project"` (256 px, title row from a new optional `panelTitle` in the slots context, set by the route with `useShellPanel(title)`), and renders nothing when no `SidebarSlot` is mounted (track mounted children with a counter in the slots context). Below 1024 px (`useMediaQuery('(max-width: 1023px)')`) the same host renders inside a `Sheet` opened by a button at the start of `SectionTabs` named "Show ‹panelTitle›".
- `PageBar`: renders the actions slot inside `main` as a sticky 56 px bar with the breadcrumb on the left, drawn only when the actions slot has content (spec §3.4 ruling). Index pages keep `useBreadcrumb` for the tab title.

- [ ] Tests first: the tabs keep `?env=staging` on every link and mark the current section; on `/p/acme/components` there is no `aside "Project"`; on `/p/acme/content` there is one titled "Content"; with `matchMedia` answering the narrow query, the panel is reachable through "Show Content" and opens as a dialog; the page bar appears on a document's editor and not on `/p/acme/media`; the document title on `/p/acme/media` is still "Media · Acme · Quillet"; focus after navigation is still on `main`.
- [ ] **Review Focus 1:** changing the environment from the header on `/p/acme/content/landing/hero` keeps the pathname and sets `?env=staging`.
- [ ] Implement and delete the old `Sidebar` / `TopBar`.
- [ ] Full gate; commit `feat(dashboard): section tabs, a panel only where it helps, and a page bar`.

### Task 4: Quick open and the page header

**Files:** `src/components/shell/quick-open.tsx`, `src/components/page-header.tsx`, `src/components/content/content-status.tsx` (new); `project-header.tsx`; tests `test/shell/quick-open.test.tsx`, `test/content/content-status.test.tsx` (new).

**Produces:**
- `QuickOpen({ project, env })`: the header button "Search content" with a `⌘K` (`Ctrl K` off macOS) hint, and a `CommandDialog` named "Search content" listing the environment's documents (`useAllDocuments(slug, env.key, '')`, by title then key) and the five sections. Enter opens the editor (`/p/$project/content/$`) or the section, keeping `?env=`. The shortcut is registered on `window` while the shell is mounted and ignored while focus is in a text field that is not the dialog's own. Below 640 px the header button moves into the account menu as "Search content" (spec §3.6).
- `PageHeader({ title, description, actions })`: `h1` 24 px semibold, muted one-line description, actions on the right (spec §3.5).
- `contentStatus(row: { version: number | null; publishedVersion: number | null }): 'live' | 'changed' | 'draft'` and `ContentStatus({ status })`: a 6 px dot (`bg-status-live`, `bg-status-changed`, hollow for draft) and the word "Published" / "Changed" / "Draft".

- [ ] Tests first: `contentStatus` for (3, 3) → live, (3, 2) → changed, (1, null) → draft, (null, null) → draft; typing "pri" in quick open shows "Privacy policy" and Enter navigates to its editor with `?env=` kept; Ctrl+K opens the dialog; Ctrl+K inside a document's text field does not; choosing "Media" goes to the Media section.
- [ ] Implement.
- [ ] Full gate; commit `feat(dashboard): quick open, the page header and content status`.

### Task 5: Content index and tree

**Files:** `src/routes/_app/p.$project/content/index.tsx`; `src/components/content/content-table.tsx`, `content-rows.ts`; `src/components/docs/tree.tsx`, `tree-node.tsx` (restyle only); `src/routes/_app/p.$project/content.tsx` (panel title); tests `test/content/index.test.tsx`, `test/docs/tree.test.tsx`.

**Consumes:** `PageHeader`, `ContentStatus`, `contentStatus` (Task 4); `useShellPanel` (Task 3).

**Produces:** `ContentRow` gains `publishedVersion: number | null` (from the same row its `version` comes from). The index per spec §5.2: page header "Content" with "Everything in ‹environment name›: N documents, M components." and the "New" menu; filters search, type, a new status filter (Any, Published, Changed, Draft; `?status=` in `indexSearchSchema`), the View select, and a "Sort by" select covering title, key, version, createdAt, updatedAt (with direction). Table columns: Title (title, key below in mono; component definitions show their name), Type, Status, Locales ("N missing" only when some are missing), Updated. The folder summary and the work-queue views get the page header and card treatment only. The tree is restyled per the mockup with its behaviour unchanged; the panel title is "Content".

- [ ] Tests first: a row with `version 2`, `publishedVersion 1` shows "Changed"; `?status=draft` shows only drafts; **Review Focus 5:** `?sort=key&dir=asc` orders by key and the "Sort by" select shows "Key"; a component definition row shows its name, not "—"; the existing folder-summary and work-queue tests pass unchanged.
- [ ] Implement.
- [ ] Full gate; commit `feat(dashboard): the content index as a page, with status and sorting kept`.

### Task 6: Document editor

**Files:** `src/components/editor/document-editor.tsx`, `metadata-form.tsx`, `inherited-panel.tsx`, the website-preview button and history sheet components it renders, `publish-controls` (wherever `PublishControls` lives); tests under `test/routes/document*.test.tsx`, `test/editor/`, `test/preview/`.

**Consumes:** `PageBar` (Task 3), `ContentStatus` (Task 4).

**Produces:** the editor per spec §5.3 and its rulings: the page bar's left side shows the breadcrumb, a status pill and the locale switcher; the right side History (ghost), Preview (a menu: "Content preview" toggling today's `usePreviewChoice`, "On website" opening today's website preview with its disabled reason), the unchanged publishing-actions menu, a divider, Save (outline, still `type=submit form={METADATA_FORM}`) and Publish (primary). The version number moves into the status pill's tooltip. The details column becomes cards: InheritedPanel (when shown today), Translations, Details (title; order and tags side by side), Publishing (searchable, component), Change note (the message field), Used by (when referenced). The content preview stays the middle column with today's defaults.

- [ ] Tests first: the "Preview" menu holds "Content preview" and "On website"; "On website" is disabled with today's sentence when there is no preview URL; "Content preview" toggles the preview column and the choice survives a reload; the Change note field is still sent with a save; **Review Focus 3:** with the preview open and with Expand on, clicking Save and pressing Ctrl+S each send exactly one save.
- [ ] Update the tests that click "Preview on website" to open "Preview" and choose "On website".
- [ ] Implement. The Markdown editor keeps its toolbar and Visual/Source inside the card.
- [ ] Full gate; commit `feat(dashboard): the editor's page bar and details as cards`.

### Task 7: Media, Components and the builder

**Files:** `src/routes/_app/p.$project/media.tsx`, `src/components/media/folder-nav.tsx`, `asset-grid.tsx`, `asset-tile.tsx`; `src/routes/_app/p.$project/components/index.tsx`, `components/new.tsx`, `src/components/components/*` library table; `src/components/builder/component-builder.tsx`, `src/components/versions/version-mode.tsx`; tests `test/media/`, `test/components/library.test.tsx`, `test/builder/`.

**Consumes:** `PageHeader`, `ContentStatus`, `useShellPanel`, `PageBar`.

**Produces:** Media per spec §5.4 (panel title "Media", page header with the quota sentence and "Upload files", filters, 4:3 tiles in cards); Components per §5.5 (no panel, page header, "Download types" outline, "New" still the Component/Page menu, table with Component, Fields, Used by, Status, row menu); the builder and version mode render their actions through the page bar.

- [ ] Tests first: Media's panel is titled "Media" and holds "All files"; the Components table says "3 pages" / "2 instances" / "Not used yet" from the existing instance counts and shows each component's status; "New" still offers Component and Page.
- [ ] Implement.
- [ ] Full gate; commit `feat(dashboard): Media and Components in the new layout`.

### Task 8: Promote

**Files:** `src/routes/_app/p.$project/promote.tsx` and `src/components/promote/*` it renders; tests `test/promote/`.

**Produces:** Promote per spec §5.6: page header; the setup card as From → To and Folders with locales on a muted line and Compare bottom right; "Add folder" and per-folder locales kept; the sticky selection footer within the page's width, no longer covering content (give the scrolling area bottom padding equal to the footer's height while it is shown); recent promotions in a card.

- [ ] Tests first: the setup still compares Staging → Prod with the chosen folders and locales (existing tests); the footer's container is inside the page's max width; the last row of a long compare is not covered when scrolled to the end (assert the scroll container's bottom padding equals the footer height while the footer is shown).
- [ ] Implement.
- [ ] Full gate; commit `feat(dashboard): Promote as a page, with the footer clear of the table`.

### Task 9: Settings

**Files:** `src/routes/_app/p.$project/settings.tsx` and `settings/*.tsx`; `src/components/settings/project-form.tsx`, `search-panel.tsx`, `environments-panel.tsx`, `keys-panel.tsx`, `webhooks-panel.tsx`, `members-panel.tsx`; tests `test/settings/*`, `test/routes/` settings tests.

**Consumes:** `SettingsRow`, `ActionBar`, `PageHeader`, `useShellPanel`.

**Produces:** the settings sections as a vertical `nav` "Settings sections" in the left panel (titled "Settings"), Keys and Webhooks absent for a known non-owner as today; each page with a page header; Project per spec §5.7 and its ruling (General and Locales in one form with the `ActionBar` "Save changes", disabled until dirty, "No unsaved changes." when clean; Search as its own row outside the form, saving on change with the confirmation, plus "Rebuild search index", with "Saves as soon as you change it."); Environments, Keys, Webhooks and Members with their primary action in the page header and their list as a table card.

- [ ] Tests first: the panel's "Settings sections" holds the five links for an owner; **Review Focus 2:** for `state.role = 'viewer'` it holds no Keys or Webhooks, and `/p/acme/settings/keys` still says "You can't manage API keys"; "Save changes" is disabled until the name changes; toggling Search still asks before turning off and saves without "Save changes".
- [ ] Implement.
- [ ] Full gate; commit `feat(dashboard): Settings in the panel, as pages of settings rows`.

### Task 10: Projects and Account

**Files:** `src/routes/_app/index.tsx`, `src/routes/_app/account.tsx`, `src/components/shell/app-header.tsx`; tests `test/routes/projects.test.tsx`, `test/routes/account.test.tsx`.

**Consumes:** `AccountMenu` (Task 2), `PageHeader`.

**Produces:** `AppHeader` per spec §5.1 (the mark and "Quillet", theme, `AccountMenu`), used by both pages. Projects: page header with "New project"; cards in a responsive grid (initials tile, name, slug, locales, "Created …"), each card a link named by the project's name; the empty state as today. Account: page header "Account", "Signed in as ‹email›.", tokens as a settings row.

- [ ] Tests first: each project card is a link to `/p/<slug>` named by the project; "Created" shows a relative date; Account shows the email in its description and still lists and creates tokens; both pages reach "Sign out" through "Account menu".
- [ ] Implement.
- [ ] Full gate; commit `feat(dashboard): Projects and Account under the shared header`.

### Task 11: Browser suite, verification and the PR

**Files:** `apps/dashboard/e2e/*.spec.ts`, `e2e/helpers.ts`.

- [ ] Update locators that moved: "Sign out"/"Account" behind "Account menu"; "Preview on website" → "Preview" › "On website"; settings links now in the panel (`nav` "Settings sections" keeps its name); anything that read the old sidebar. Extend `expectFitsWhenNarrow` with a 390 px check on the content index, an editor and Settings.
- [ ] Type-check: `npx tsc -p apps/dashboard/tsconfig.e2e.json --noEmit`.
- [ ] With ports 3000 and 5173 free (ask the user to stop `npm run dev` if they hold them), run `npm run e2e -w apps/dashboard` from a checkout of this branch. Every test must pass. Fix and re-run until it does.
- [ ] Run the full gate again, plus `npm test -w apps/api`.
- [ ] Screenshot every screen on the scratch stack at 1440, 1024 and 390, light and dark; compare with the mockups; assert no horizontal overflow; send them to the user.
- [ ] When everything passes, push and open a PR against `main` on `quilletcms/quillet-cms` describing the change, the rulings and the verification. No AI attribution.
