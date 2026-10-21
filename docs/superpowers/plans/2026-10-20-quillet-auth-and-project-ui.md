# Sign-in and Create-project Redesign — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the approved design: the split sign-in and create account pages, create-project as settings rows with a sticky action bar, and the "ready" banner plus "Start here" cards after creating a project.

**Architecture:** Presentation only, in `apps/dashboard`. New reusable pieces live under `src/components/auth/` (the split layout and provider buttons) and `src/components/form/` (password input, submit button, settings row, action bar, token field). The shared `Field` gains an opt-in help-below order. The create-project route keeps its schema and API call, and gains slug derivation, immediate re-validation of programmatic default changes, and a history-state flag that the content index reads once to show the ready banner.

**Tech Stack:** React 19, TanStack Router/Query, react-hook-form + zod 4, Tailwind 4 with the tokens in `src/styles.css`, shadcn primitives in `src/components/ui`, Lucide icons. Vitest + Testing Library + msw 2 (`test/msw/state.ts`, `renderRoute` in `test/render.tsx`). Playwright for the browser suite (`e2e/`).

**Spec:** `docs/superpowers/specs/2026-10-20-quillet-auth-and-project-ui-design.md`. The mockups beside it are in `docs/superpowers/specs/2026-10-20-quillet-auth-and-project-ui/`. Where a mockup and the spec disagree, the spec wins.

## Global Constraints

- **Branch** `feat/auth-and-project-ui` in the worktree `.claude/worktrees/cranky-davinci-e7526d`. Do not push until Task 8.
- **Node 26.** Prefix every command with `PATH="$HOME/.nvm/versions/node/v26.8.2/bin:$PATH"`.
- **Ports.** The main checkout holds 3000, 5173, 27017, 6381 and 9002. Never run `docker compose up` here. Never run `npm run e2e` from this worktree: Playwright would reuse the main checkout's servers. For a live look, run the API on 3001 against the scratch database `quillet-scratch-signin-redesign` and Redis database 5, and Vite on 5174 (`.claude/launch.json` already holds both configurations).
- **Suites.** `npm test -w apps/dashboard` and `npm run lint` (root; includes `format:check`, which covers `**/*.md`) must pass at the end of every task.
- **No new dependency.** Only existing tokens, `ui/*` primitives, `cn`, Lucide icons and Tailwind utilities.
- **Names that must not change** (spec §7.1): headings "Sign in", "Create account", "Create a project"; labels "Email", "Password", "Name", "Slug", "Default locale", "Default environment", "Environment key"; combobox "Locales"; buttons "Sign in", "Create account", "Create project", "Add", "Remove <name>"; links "Continue with GitHub", "Continue with Google", "Create one", "Sign in" (register), "Create a project"; test id `form-banner`; tab titles.
- **Pending label** (spec §7.1, builder's choice, recorded here): the **visible text changes** ("Signing in…", "Creating account…", "Creating…") and the button is disabled. No current test queries a submit button mid-flight.
- **Brand colour** only in the mark and the auth panel's two glows.
- **Copy** is the spec's, verbatim. Comments follow the house voice: short docblocks that say why.
- **Commits:** conventional prefix, imperative subject, a why-body. **No AI attribution, no `Co-Authored-By`, no session trailers, ever.** One commit per task.

## Review Focus

1. **Double submit on create.** A second click while the first `POST /projects` is in flight must not send a second request. Test in Task 5.
2. **A name with no Latin letters** ("Проект", "日本語") derives an empty slug: the slug stays empty, its help still shows, and the person can type one. Tests in Task 1 and Task 5.
3. **Reload or Back after creating** must not show the ready banner again. Test in Task 6.
4. **The password toggle is not a submit.** Pressing it keeps the typed value, sends no request, and moves no focus out of the form. Test in Task 2.
5. **Many locales or environments at narrow widths.** Eight locale chips in the token field at 1024 px and at 390 px wrap inside the box, and the page never scrolls sideways. Checked in Task 8 Step 2 with a filled form of eight locales.

---

### Task 1: Slug derivation

**Files:**
- Create: `apps/dashboard/src/lib/slug.ts`
- Test: `apps/dashboard/test/lib/slug.test.ts`

**Interfaces:**
- Produces: `slugFromName(name: string): string` — spec §5.4's derivation. `SLUG_MAX = 64`.

- [ ] **Step 1: Write the failing tests**

```ts
describe('slugFromName', () => {
  it.each([
    ['Acme Marketing', 'acme-marketing'],
    ['  Acme   Marketing  ', 'acme-marketing'],
    ['Café Crème', 'cafe-creme'],
    ['Zürich & Genève!', 'zurich-geneve'],
    ['ACME---Site', 'acme-site'],
    ['--Acme--', 'acme'],
    ['2026 Launch', '2026-launch'],
    ['Проект', ''],
    ['日本語', ''],
    ['!!!', ''],
    ['', ''],
  ])('derives %j as %j', (name, slug) => expect(slugFromName(name)).toBe(slug))

  it('cuts to 64 characters and never ends on a hyphen', () => {
    const slug = slugFromName(`${'a'.repeat(63)} b`)
    expect(slug).toBe('a'.repeat(63))
    expect(slugFromName('x'.repeat(80))).toHaveLength(64)
  })

  it('only produces what the create form accepts', () => {
    for (const name of ['Acme', 'Café 2', 'a b c', 'Ünïcödé Ñame']) {
      expect(slugFromName(name)).toMatch(/^[a-z0-9][a-z0-9-]*$/)
    }
  })
})
```

- [ ] **Step 2: Run them and see them fail**

Run: `npm test -w apps/dashboard -- test/lib/slug.test.ts`
Expected: FAIL, cannot resolve `@/lib/slug`.

- [ ] **Step 3: Implement `slugFromName` in `src/lib/slug.ts`**

Use `normalize('NFKD')`, strip combining marks (`\p{M}`), lowercase, replace runs of `[^a-z0-9]+` with `-`, trim hyphens, `slice(0, SLUG_MAX)`, trim trailing hyphens again.

- [ ] **Step 4: Run them and see them pass**

Run: `npm test -w apps/dashboard -- test/lib/slug.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/dashboard/src/lib/slug.ts apps/dashboard/test/lib/slug.test.ts
git commit -m "feat(dashboard): derive a project slug from its name"
```

### Task 2: Form primitives

**Files:**
- Modify: `apps/dashboard/src/components/form/field.tsx` (`Field`, `FieldLayout`)
- Create: `apps/dashboard/src/components/form/password-input.tsx`
- Create: `apps/dashboard/src/components/form/submit-button.tsx`
- Test: `apps/dashboard/test/form/field.test.tsx`, `apps/dashboard/test/form/password-input.test.tsx`, `apps/dashboard/test/form/submit-button.test.tsx`

**Interfaces:**
- Produces:
  - `Field` and `FieldLayout` take `helpPlacement?: 'above' | 'below'`, default `'above'` (today's order, unchanged). With `'below'`: DOM order label, control, error, help; the error gets a 14 px `CircleAlert` (`aria-hidden`) before its sentence; `aria-describedby` lists the error id first, then the help id.
  - `PasswordInput(props: ComponentProps<typeof Input>)` — an `Input` whose `type` toggles between `password` and `text`, with a ghost icon button inside its right edge: `type="button"`, `aria-label` "Show" / "Hide", `aria-pressed`, `aria-controls` = the input's id. Forwards `ref` (react-hook-form registers through it). Eye / EyeOff icons.
  - `SubmitButton({ pending, idle, busy, className, ...buttonProps }: { pending: boolean; idle: string; busy: string } & ComponentProps<typeof Button>)` — `type="submit"`, disabled while pending, shows `Loader2` spinning plus `busy` while pending, else `idle`.

- [ ] **Step 1: Write the failing tests**

In `field.test.tsx`, keep every existing test and add:

```ts
it('orders label, control, error, help when help goes below', () => {
  // A harness like `Harness` with helpPlacement="below" and an error set
  const input = screen.getByLabelText('Email')
  const error = screen.getByRole('alert')
  const help = screen.getByText('You sign in with this.')
  expect(input.compareDocumentPosition(error) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(error.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(input.getAttribute('aria-describedby')?.split(' ')[0]).toBe(error.id)
})
```

`password-input.test.tsx`:
- `'shows and hides what was typed'`: type `secret value`; the input has `type="password"`; click the button named "Show"; `type="text"`, button now named "Hide" with `aria-pressed="true"`; value still `secret value`.
- `'is not a submit button'`: render inside a `<form onSubmit={spy}>`; click "Show"; `spy` not called.
- `'keeps the field labelled Password'`: with `<label htmlFor>` "Password", `getByLabelText('Password')` returns the input, not the button.

`submit-button.test.tsx`:
- idle: a submit button named "Sign in", enabled.
- pending: named "Signing in…", disabled.

- [ ] **Step 2: Run them and see them fail**

Run: `npm test -w apps/dashboard -- test/form`
Expected: the new tests FAIL; the existing field tests PASS.

- [ ] **Step 3: Implement the three changes**

- [ ] **Step 4: Run them and see them pass**

Run: `npm test -w apps/dashboard -- test/form`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/dashboard
git commit -m "feat(dashboard): help-below fields, a password toggle and a pending submit button"
```

### Task 3: Sign-in and create account

**Files:**
- Create: `apps/dashboard/src/components/auth/auth-layout.tsx`
- Create: `apps/dashboard/src/components/auth/provider-buttons.tsx`
- Create: `apps/dashboard/src/components/auth/provider-icons.tsx`
- Create: `apps/dashboard/src/lib/version.ts`
- Modify: `apps/dashboard/src/routes/login.tsx`, `apps/dashboard/src/routes/register.tsx`
- Modify: `apps/dashboard/src/styles.css` (new token; the brand docblock)
- Modify: `apps/dashboard/vite.config.ts`, `apps/dashboard/vitest.config.ts` (`define`)
- Create: `apps/dashboard/src/globals.d.ts`
- Test: `apps/dashboard/test/routes/login.test.tsx`, `apps/dashboard/test/routes/register.test.tsx`

**Interfaces:**
- Consumes: `PasswordInput`, `SubmitButton`, `helpPlacement="below"` (Task 2).
- Produces:
  - `AuthLayout({ children }: { children: ReactNode })` — spec §4.1. From `lg` up, a two-column grid (`minmax(0,5fr) minmax(0,6fr)`): the `aside` panel, then `<main>` holding a column at most 360 px wide. Below `lg`, no panel, and `QuilletLogo` above `children`.
  - `ProviderButtons({ options, redirect }: { options: AuthOptionsView | undefined; redirect?: string })` — renders nothing while `options` is undefined or both providers are off. Otherwise one 40 px outline link per provider (GitHub first), then the divider "or with email". Hrefs exactly as today's `ProviderLink`.
  - `GitHubIcon`, `GoogleIcon` — inline SVG components, `aria-hidden`, `className` prop. The paths are the ones in the mockup source `build.mjs` (GitHub octicon mark on `currentColor`; Google "G" in `#4285F4`, `#34A853`, `#FBBC05`, `#EA4335`).
  - `APP_VERSION: string` from `src/lib/version.ts`, read from the `__APP_VERSION__` define. Both configs define it from `apps/dashboard/package.json`'s `version`; `src/globals.d.ts` declares `const __APP_VERSION__: string`.
  - `--auth-panel: oklch(0.17 0 0)` in the `:root, .dark` brand block of `styles.css`, with `--color-auth-panel` mapped in `@theme inline`. The brand docblock gains a paragraph naming the auth panel's two glows as the one other place the brand appears, and why.

**Panel copy** (verbatim): headline "Structured content, written once and published in every language."; list "Schemas your editors fill in as forms", "Locales with fallbacks, per document", "Environments you promote between"; footer `Quillet ${APP_VERSION} · Self-hosted` in white at 60%. Glows: radial `--brand` bottom-left and `--brand-2` top-right, `blur-3xl`, opacity 25% and 20%, `aria-hidden`, `pointer-events-none`.

**Login order** (spec §4.2): `h1` "Sign in", subtitle "Welcome back to Quillet."; page banners (`registered`, `error`) above the providers; `ProviderButtons`; `ApiForm` with Email, then Password in `PasswordInput`; `SubmitButton` idle "Sign in", busy "Signing in…", `h-10 w-full`; "No account yet? Create one" unless `options?.registration === 'closed'`. Inputs `h-10`.

**Register:** the same layout; `h1` "Create account"; subtitle "You will sign in with it straight afterwards."; Name, Email, Password (`PasswordInput`, help "At least 12 characters." with `helpPlacement="below"`); `SubmitButton` idle "Create account", busy "Creating account…"; "Already have an account? Sign in". No providers.

- [ ] **Step 1: Write the failing tests**

Keep every existing test in both files; they pin the names that must not change. Add to `login.test.tsx`:
- `'shows the divider only when a provider is on'`: default options, no text "or with email"; with `github: true`, the text is present.
- `'puts a refused provider sign-in above the provider buttons'`: `?error=oauth_denied&provider=github` with GitHub on; the alert precedes the "Continue with GitHub" link in document order.
- `'says which version is running'`: `screen.getByText(/Quillet \d+\.\d+\.\d+ · Self-hosted/)`. The panel is hidden below `lg` with CSS only, so it is in the DOM under jsdom.
- `'reveals the password on request'`: type into Password, click "Show", the input's `type` is `text`.

Add to `register.test.tsx`:
- `'puts the password help under the field'`: the Password input's accessible description contains "At least 12 characters."; the help element follows the input in document order.

- [ ] **Step 2: Run them and see them fail**

Run: `npm test -w apps/dashboard -- test/routes/login.test.tsx test/routes/register.test.tsx`
Expected: the new tests FAIL; the existing ones PASS.

- [ ] **Step 3: Implement the token, the define, the components and both routes**

- [ ] **Step 4: Run them and see them pass, then the whole suite**

Run: `npm test -w apps/dashboard`
Expected: PASS. Fix `test/brand.test.tsx` or `test/states.test.tsx` only where they assert markup this task changed.

- [ ] **Step 5: Commit**

```bash
git add apps/dashboard
git commit -m "feat(dashboard): the split sign-in and create account pages"
```

### Task 4: Page header, settings rows and token-field pickers

**Files:**
- Create: `apps/dashboard/src/components/shell/app-header.tsx`
- Create: `apps/dashboard/src/components/form/settings-row.tsx`
- Create: `apps/dashboard/src/components/form/action-bar.tsx`
- Create: `apps/dashboard/src/components/form/token-field.tsx`
- Modify: `apps/dashboard/src/routes/_app/index.tsx` (use `AppHeader`)
- Modify: `apps/dashboard/src/components/settings/locale-picker.tsx`, `apps/dashboard/src/components/settings/environment-picker.tsx`
- Test: `apps/dashboard/test/routes/projects.test.tsx`, `apps/dashboard/test/form/token-field.test.tsx`, and the existing picker tests (`grep -rl "LocalePicker\|Environment key" apps/dashboard/test`)

**Interfaces:**
- Produces:
  - `AppHeader({ crumbs }: { crumbs?: ReactNode })` — the projects list's current header, lifted unchanged: logo, then `crumbs` after it when given, then email, `AccountLink`, `ThemeToggle`, `SignOutButton`. The list renders it with no crumbs and must look as it does today.
  - `SettingsRow({ title, description, children }: { title: string; description: string; children: ReactNode })` — spec §5.2: a `section` labelled by its `h2` title; left column 220 px from `md` up; right column a `rounded-xl border bg-card p-5` card with `gap-5`; hairline between rows.
  - `ActionBar({ note, children }: { note?: string; children: ReactNode })` — spec §5.3: `sticky bottom-0`, `border-t bg-background/90 backdrop-blur`, `h-16`, note on the left (hidden below `sm`), `children` on the right.
  - `TokenField({ tokens, invalid, children }: { tokens: ReactNode; invalid?: boolean; children: ReactNode })` — one bordered box (min height `h-8`, `rounded-lg border border-input`, wraps) holding `tokens` (the existing chip `ul`) and then `children` (the borderless text input). It draws the focus ring with `focus-within:` and the invalid ring when `invalid`. Clicking empty space in the box focuses the input.
- Pickers: chips move into `TokenField`. The text input loses its own border, ring and height (`border-0 bg-transparent shadow-none focus-visible:ring-0 h-7 min-w-24 flex-1`) and keeps every attribute it has today. `invalid` comes from `wiring['aria-invalid']` (plus the environment picker's own `problem`). The locale popup stays positioned under the whole box. The environment picker's Add button stays an outline button to the right of the box, outside its border.

- [ ] **Step 1: Write the failing tests**

`token-field.test.tsx`:
- `'focuses the input when the box is clicked'`.
- `'marks the box invalid'`: with `invalid`, the box has `data-invalid="true"`.

`projects.test.tsx`: add `'keeps the header the list has always had'`, asserting the email, the "Account" link, the theme button and "Sign out" are present on `/`.

- [ ] **Step 2: Run them and see them fail**

Run: `npm test -w apps/dashboard -- test/form/token-field.test.tsx test/routes/projects.test.tsx`
Expected: the token-field tests FAIL; the header test PASSES already (it pins today's header before the move).

- [ ] **Step 3: Implement the four components, move the list's header, restyle both pickers**

- [ ] **Step 4: Run the whole suite**

Run: `npm test -w apps/dashboard`
Expected: PASS, including every existing picker test and the Settings › Project tests, unchanged.

- [ ] **Step 5: Commit**

```bash
git add apps/dashboard
git commit -m "feat(dashboard): settings rows, an action bar and token-field pickers"
```

### Task 5: The create-project page

**Files:**
- Modify: `apps/dashboard/src/routes/_app/projects.new.tsx`
- Create: `apps/dashboard/src/lib/project-created.ts`
- Test: `apps/dashboard/test/routes/projects.test.tsx`

**Interfaces:**
- Consumes: `slugFromName` (Task 1); `SubmitButton`, `helpPlacement` (Task 2); `AppHeader`, `SettingsRow`, `ActionBar` (Task 4).
- Produces, in `src/lib/project-created.ts`:
  - A TanStack Router `HistoryState` augmentation: `declare module '@tanstack/react-router' { interface HistoryState { projectCreated?: true } }`.
  - `PROJECT_CREATED = { projectCreated: true } as const`, the state `onSuccess` navigates with. The navigation is otherwise as today: `navigate({ to: '/p/$project/content', params: { project: project.slug }, state: PROJECT_CREATED })`.

**Layout** (spec §5.1–5.3): `AppHeader` with crumbs "Projects" (a link to `/`) "/" "New". `h1` "Create a project" and `copy.whatAProjectIs`. Then rows:

| Row title | Description (verbatim) | Fields |
|---|---|---|
| General | The name people see in the dashboard, and the slug URLs and the CLI use. | Name and Slug, two columns from `sm` |
| Locales | Every locale this project is written in. Documents fall back to the default when a translation is missing. | Locales; Default locale (`max-w-xs`) |
| Environments | Each one is a separate copy of the content with its own delivery URL. The default is the one the dashboard opens. | Environments; Default environment (`max-w-xs`) |

Every `Field` on the page uses `helpPlacement="below"`. Keep Default locale's help "The locale every other one falls back to." and Default environment's help. Drop the Locales and Environments field help, since the row descriptions say it. `ActionBar` note "Name, locales and environments can change later in Settings."; Cancel (ghost link to `/`); `SubmitButton` idle "Create project", busy "Creating…". The submit stays inside the `<form>`, so `ApiForm` wraps the rows and the bar.

**Slug** (spec §5.4): an addon `/p/` inside the border (muted, monospace, `border-r`, not part of the label), and the input in monospace. Track `slugEdited` in component state. While it is false, a Name change sets `slug` to `slugFromName(name)`. A typed Slug change sets `slugEdited` to true, unless the new value is `''`, which sets it back to false. Help: "Filled in from the name. It cannot be changed later." while following, "Cannot be changed later." once edited.

**Re-validation** (spec §5.6): every programmatic `form.setValue` of `defaultLocale` or `defaultEnvironment` passes `{ shouldValidate: form.formState.isSubmitted }`.

- [ ] **Step 1: Update the existing tests and write the failing ones**

Existing tests type a name and then a slug. With the slug following the name, typing would append. In every test that types into Slug, call `userEvent.clear(screen.getByLabelText('Slug'))` first. Then add:

```ts
it('fills the slug in from the name until it is typed in', async () => {
  await renderRoute('/projects/new')
  await userEvent.type(screen.getByLabelText('Name'), 'Acme Marketing')
  expect(screen.getByLabelText('Slug')).toHaveValue('acme-marketing')
  expect(screen.getByLabelText('Slug')).toHaveAccessibleDescription(/Filled in from the name/)
  await userEvent.clear(screen.getByLabelText('Slug'))
  await userEvent.type(screen.getByLabelText('Slug'), 'acme')
  await userEvent.type(screen.getByLabelText('Name'), ' Two')
  expect(screen.getByLabelText('Slug')).toHaveValue('acme')
  expect(screen.getByLabelText('Slug')).toHaveAccessibleDescription('Cannot be changed later.')
})

it('follows the name again once the slug is cleared', async () => { /* clear Slug, type in Name, Slug follows */ })

it('leaves the slug empty for a name with nothing to derive', async () => {
  // type 'Проект' into Name; Slug is ''; typing 'proekt' into Slug works and submits
})

it('clears the default-locale error as soon as a locale is picked', async () => {
  await renderRoute('/projects/new')
  await userEvent.click(screen.getByRole('button', { name: 'Create project' }))
  await waitFor(() =>
    expect(screen.getByLabelText('Default locale')).toHaveAttribute('aria-invalid', 'true'),
  )
  await pick('en-US', 'engl')
  await waitFor(() =>
    expect(screen.getByLabelText('Default locale')).not.toHaveAttribute('aria-invalid'),
  )
})

it('sends one request however many times the button is pressed', async () => {
  // gate POST /projects with test/msw/gate.ts so it stays in flight; fill the form;
  // click 'Create project'; the button is now named 'Creating…' and disabled;
  // click it again; release; exactly one body in `sent`
})

it('arrives in the new project carrying the created flag', async () => {
  // fill and submit; router.state.location.pathname is '/p/beta/content'
  // and router.state.location.state.projectCreated is true
})
```

- [ ] **Step 2: Run them and see the new ones fail**

Run: `npm test -w apps/dashboard -- test/routes/projects.test.tsx`
Expected: the new tests FAIL; the updated existing ones PASS.

- [ ] **Step 3: Rebuild the page**

- [ ] **Step 4: Run the whole suite**

Run: `npm test -w apps/dashboard`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/dashboard
git commit -m "feat(dashboard): create-project as settings rows, with a slug that follows the name"
```

### Task 6: After creating a project

**Files:**
- Create: `apps/dashboard/src/components/content/project-ready.tsx`
- Create: `apps/dashboard/src/components/content/start-here.tsx`
- Modify: `apps/dashboard/src/components/docs/new-document-dialog.tsx` (one optional prop)
- Modify: `apps/dashboard/src/routes/_app/p.$project/content/index.tsx` (`AllContent`)
- Test: `apps/dashboard/test/content/index.test.tsx`, `apps/dashboard/test/content/start-here.test.tsx`

**Interfaces:**
- Consumes: `PROJECT_CREATED` and the `HistoryState` augmentation (Task 5); `useMyRole(slug)` from `src/api/hooks/members.ts`; `Banner` with `tone="success"`.
- Produces:
  - `useProjectCreated(): { shown: boolean; dismiss: () => void }` in `project-ready.tsx`. On mount, read `router.state.location.state.projectCreated` into local state. If it was set, immediately `router.history.replace(location.href, {})` with the flag dropped. That way a reload or Back does not see it again, and nothing appears in the URL.
  - `ProjectReady({ project, environments, onDismiss })` — a `Banner tone="success"` with title "<name> is ready" and body "<n> locales (<tags>) and <n> environments (<names>). The CLI calls it `<slug>`." Use "locale"/"environment" for a count of 1. Its action slot holds a ghost icon button "Dismiss".
  - `NewDocumentDialog` gains `renderTrigger?: (openPage: () => void) => ReactNode`. When given, it replaces the dropdown. `openPage` does exactly what the menu's Page item does.
  - `StartHere({ project, env, urlEnv, isOwner })` — three cards in spec §8's order and copy, a grid of three from `md`, stacked below. Card 1 links to `/p/$project/components/new`, carrying `?env` as the rest of the shell does. Card 2 is `NewDocumentDialog` with `renderTrigger` drawing the card's button "New page". Card 3 links to `/p/$project/settings/keys` and renders only when `isOwner`.
- `AllContent`: the banner sits above the heading row when `shown`. Start here replaces the "No content yet" empty state when the documents have loaded, no row has `kind` other than `'schema'`, and `role` is `'owner'` or `'editor'`. Any schema rows are still listed in the table under it. Otherwise everything is as today.

**Card copy** (verbatim):
1. "Describe your content" — "A component is a schema your editors fill in as a form. Pages are built from them." — action "New component".
2. "Write the first page" — "A page is a document with a URL. Start with the home page." — action "New page".
3. "Connect your site" — "An API key lets the site read published content." — action "Create a key".

- [ ] **Step 1: Write the failing tests**

`index.test.tsx`: the existing `'says an empty environment is empty…'` sets `state.role = 'viewer'` first and keeps its assertion. Add:
- `'offers a way to start in an empty environment'`: `state.documents.clear()`, owner; heading "Start here"; links "New component" and "Create a key"; a button "New page".
- `'shows editors no key card'`: `state.role = 'editor'`; no "Create a key".
- `'still offers a way to start when only components exist'`: keep only `_schemas/` documents in `state.documents`; "Start here" is present and the schema row is listed.
- `'gets out of the way once there is a page or a document'`: the default fixtures; no "Start here".

`start-here.test.tsx`:
- `'opens the new-page dialog from its card'`: click "New page"; a dialog named "New page" opens.

Ready banner, in `index.test.tsx`:
- `'says the project is ready on arrival from the create form'`: drive `/projects/new` to a successful create; `findByRole('status')` contains "Beta is ready" and "The CLI calls it beta".
- `'does not say it again after a reload'`: after arriving, call `router.load()` on the same location. It is not enough to re-render a fresh router at the URL, since that would pass without the clearing. Assert the banner is gone. Also assert `router.state.location.state.projectCreated` is undefined.
- `'is dismissed by its button'`.
- `'is not shown on a direct visit'`: `renderRoute('/p/acme/content')`; no "is ready".

- [ ] **Step 2: Run them and see them fail**

Run: `npm test -w apps/dashboard -- test/content`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run the whole suite**

Run: `npm test -w apps/dashboard`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/dashboard
git commit -m "feat(dashboard): say a new project is ready, and where to start"
```

### Task 7: The browser suite

**Files:**
- Modify: `apps/dashboard/e2e/flow.spec.ts`
- Check: `apps/dashboard/e2e/a11y.spec.ts`, `apps/dashboard/e2e/project-settings.spec.ts`, `apps/dashboard/e2e/helpers.ts`

These cannot be run from this worktree (Global Constraints). Change them by reading the code, and type-check them.

- [ ] **Step 1: Repair `flow.spec.ts` from the create step to the first document**

- Replace the `'No documents yet'` expectation with expectations on the status banner "Acme is ready" and the heading "Start here". Keep the `flow-docs-empty` shot.
- Replace the click on a "New document" button with the button "New", then the menu item "Document", matching `NewDocumentDialog`.
- Leave the rest of the spec as it is.

- [ ] **Step 2: Check the other specs against the changed markup**

- `page.getByLabel('Password')` is a substring match. The toggle is named "Show" / "Hide", so it does not collide; confirm no spec uses `getByLabel(/password/i)` in a way that would.
- `project-settings.spec.ts` fills Slug with `fill`, which replaces the derived value. No change needed; confirm.
- `a11y.spec.ts` waits on the headings "Sign in" and "Create a project", which are unchanged.

- [ ] **Step 3: Type-check the e2e files**

Run: `npx tsc -p apps/dashboard/tsconfig.e2e.json --noEmit`
Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add apps/dashboard
git commit -m "test(e2e): follow the main journey through the ready banner and the New menu"
```

### Task 8: Verify, show, ship

- [ ] **Step 1: Full checks**

Run: `npm run lint && npm test -w apps/dashboard && npm run build -w apps/dashboard`
Expected: all pass.

- [ ] **Step 2: Screenshots against the scratch stack**

Start the `api` and `dashboard` configurations from `.claude/launch.json`, or reuse them if they are running. With Playwright from the root `node_modules`, capture `/login` (both providers on; refused; pending caught by gating the route; dark), `/register`, `/projects/new` (filled; filled with eight locales; empty submit; dark), and the arrival after creating. Capture each at 1280 × 800, 1024 × 768 and 390 × 844. On each page, assert `document.documentElement.scrollWidth <= innerWidth`. Compare each against the mockup of the same name. Fix anything that differs in a way the spec does not explain, and commit the fix with the task it belongs to.

- [ ] **Step 3: Send the screenshots to the user for approval.** Wait for their answer before pushing.

- [ ] **Step 4: After approval, push and open the PR**

```bash
git push -u origin feat/auth-and-project-ui
gh pr create --repo quilletcms/quillet-cms --base main --title "Redesign sign-in and create-project" --body-file <body>
```

The body summarises the design, links the spec, lists what was verified, and says plainly that `e2e/flow.spec.ts` was repaired by reading and not run. No AI attribution.

- [ ] **Step 5: Clean up the scratch stack**

Stop both servers. Drop `quillet-scratch-signin-redesign` (`docker exec quillet-cms-mongo-1 mongosh --quiet --eval 'db.getSiblingDB("quillet-scratch-signin-redesign").dropDatabase()'`). Flush Redis database 5 (`docker exec quillet-cms-redis-1 redis-cli -n 5 FLUSHDB`). Delete the scratch asset directory.
