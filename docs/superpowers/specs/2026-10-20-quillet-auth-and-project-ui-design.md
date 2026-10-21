# Quillet — Sign-in and create-project redesign

Status: drafted 2026-10-20 from the direction the user chose out of three mocked-up options: **B**, a split sign-in with a quiet dark panel, and long forms laid out as settings rows. The mockups this describes were rendered from the dashboard's own tokens, font and mark, and reviewed as screenshots. Branch `feat/auth-and-project-ui`.

**The approved mockups** are the PNGs in [`2026-10-20-quillet-auth-and-project-ui/`](2026-10-20-quillet-auth-and-project-ui/), all at 1280 px apart from the `-mobile` ones at 390 px:

| File | Shows |
|---|---|
| `signin.png`, `signin-dark.png` | Sign-in with both providers, registration open |
| `signin-invalid.png` | Empty submit |
| `signin-refused.png` | Wrong password |
| `signin-pending.png` | Request in flight |
| `signin-github-closed.png` | GitHub only, registration closed, a refused GitHub sign-in |
| `signin-mobile.png` | Phone width |
| `register.png` | Create account with a taken email |
| `project.png`, `project-dark.png` | Create-project filled in |
| `project-errors.png` | Create-project after an empty submit (but see §5.7: Default locale is marked too) |
| `project-mobile.png` | Phone width |
| `after-create.png` | The landing after creating a project. Its sidebar is a rough stand-in for the real one; only the content area is the design |

Where this document and a mockup disagree, this document wins: several decisions below were taken after the pictures.

## 1. Why

Version 1.0.0 is public at qlt.kozakov.dev, and the first two screens anybody sees there are the sign-in page and the create-project form. Both are correct but look unfinished. The sign-in is a 384 px column floating on white, with nothing saying what Quillet is. The create-project form is six fields in one column with no chrome, Cancel below the fold, and a stale red error that survives after it has been fixed (§5.6). After creating a project you land in an empty tree with no sign that anything happened.

This redesign is also the first instance of a **form style the user means to roll out across the whole dashboard later**. So the pieces built here are reusable, and the rules they follow are written down in §6. Rolling them out elsewhere is not part of this work (§3).

## 2. Goals

- The sign-in page reads as a product's front door: what it is, how to get in, and what went wrong, in that order.
- The create-project form reads as a settings page: each group says what it means beside the fields that set it, and the action is always in reach.
- Every state the screens can be in is designed, not just the happy path: providers on or off, registration open or closed, pending, refused, field errors, phone width, dark theme.
- The user knows the project was created, and what to do first, when they land in it.
- Form primitives that later screens can adopt without rework.

## 3. Non-goals and anti-goals

**Non-goals.** No new API endpoints, fields or behaviour. The request bodies, the responses, the redirect rules (`redirect`, `registered`, `error`, `provider`), the session handling and the closed-registration guard all stay exactly as they are. No new UI library. No restyle of other screens: the projects list body, Settings, dialogs and the editor keep their current look in this change.

**Anti-goals: this fails even if it technically works when**
- an accessible name, label or role that a test or a screen reader relies on changes without reason (§7.1);
- a client-side validation failure starts showing a banner (today it shows only under the fields, on purpose: spec §9.3);
- the brand colour spreads beyond the places §4.1 allows;
- the layout scrolls horizontally at 1024 px or at phone width;
- providers or the register link flash in or out while `GET /auth/options` is in flight (today's rule: the register link stays until an answered `closed` removes it).

## 4. Sign-in and create account

Applies to `/login` and `/register`, which share one layout.

### 4.1 Layout

- **Two columns from `lg` (1024 px) up**: a dark panel on the left at roughly 5/11 of the width, the form on the right, vertically centred, at most 360 px wide.
- **The panel** is near-black (`oklch(0.17 0 0)`) in both themes, with white text. Top: the logo (mark plus wordmark). Middle: the headline "Structured content, written once and published in every language." and three short lines with check icons: "Schemas your editors fill in as forms", "Locales with fallbacks, per document", "Environments you promote between". Bottom: "Quillet 1.0.0 · Self-hosted", in white at 60%.
- **Two soft glows** sit behind the panel's content: `--brand` low on the left and `--brand-2` at the top right, both radial, blurred, at about 20–25% opacity, `aria-hidden`. **This bends the rule in `styles.css` that the brand is spent only on the mark.** The user chose the panel with the glows, so the rule's docblock is updated to name this panel as the second, and only other, place. Nothing else in the dashboard gains brand colour.
- **Below `lg`**, the panel is not rendered. The logo moves above the form's heading, and the form takes the full width with a 16 px gutter.
- The panel is decorative apart from its text. It is an `aside` with no interactive content, and the page's `<main>` is the form column, so landmarks stay as they are today.

### 4.2 Sign-in content, top to bottom

1. **Heading** "Sign in" (`h1`; the tab title stays "Sign in · Quillet"). **Subtitle** "Welcome back to Quillet."
2. **Page banners**, when there is something to say: "Account created — sign in to continue." (`?registered=1`, info tone) or the refused-provider sentence from `copy.oauthError` (`?error=`). They use the existing `Banner`, above the provider buttons.
3. **Provider buttons**, one per provider that is on, in the order GitHub, Google. Full-width outline buttons, 40 px tall, with the provider's logo and the existing text "Continue with GitHub" / "Continue with Google". They stay links to `/api/v1/auth/<provider>`, with the redirect carried as today. The logos are inline SVG, `aria-hidden`. GitHub's mark uses `currentColor`; Google's "G" keeps its four colours, which is how Google requires it to be shown.
4. **A divider** "or with email", only when at least one provider is on.
5. **The form**: Email, Password, then the submit button "Sign in", full width, 40 px tall. The API's refusal of the password form ("That email and password do not match.") still comes through `ApiForm`, so it keeps its `form-banner` test id and sits inside the form above Email, which is below the divider when providers are on. The mockup `signin-refused.png` has no providers on, so the two positions look the same there.
6. **"No account yet? Create one"**, unless the options call has answered `registration: 'closed'`. Nothing replaces it when closed.

### 4.3 Create account

The same layout and panel. Heading "Create account", subtitle "You will sign in with it straight afterwards." Fields Name, Email, Password; the password's help "At least 12 characters." sits under its control (§6.2). Button "Create account". Footer line "Already have an account? Sign in". No provider buttons: the page has none today, and adding them is out of scope. The closed-registration redirect in `beforeLoad` is unchanged.

### 4.4 States

| State | What shows |
|---|---|
| Options still loading | Password form and register link; no provider buttons, no divider. As today, nothing flashes away |
| Options failed | Same as loading, no error shown. As today |
| Providers on | Buttons and divider as in §4.2 |
| Registration closed | No "Create one" line |
| Empty submit | Each empty field is outlined in `destructive` with its message under it, with an alert icon: "Enter your email address.", "Enter your password." |
| Wrong credentials | Banner "That email and password do not match." above the fields; neither field is marked (the API does not say which) |
| Pending | Submit button disabled, showing a spinner and "Signing in…" ("Creating account…" on register). Its accessible name while pending is decided in §7.1 |
| Refused provider | The `copy.oauthError` sentence as a banner above the provider buttons |
| Dark theme | Form column on `--background`; inputs and outline buttons use their existing dark variants; the panel is unchanged |

### 4.5 Show password

The password input gains a toggle at its right edge: an icon button (eye / eye-off), `type="button"`, 28 px, that switches the input between `password` and `text`. Its accessible name must not contain the word "password", so it cannot collide with the field's label in a substring match (Playwright's `getByLabel('Password')` is a substring match). Use `aria-label="Show"` / `"Hide"` with `aria-pressed`, and `aria-controls` pointing at the input. The toggle leaves `autoComplete` alone.

## 5. Create a project

Applies to `/projects/new`.

### 5.1 Page chrome

- **A header** like the projects list's: logo, then a breadcrumb "Projects / New" where "Projects" links to `/`, and on the right the person's email, Account, the theme toggle and Sign out. The projects list and this page use one shared header component, so they cannot drift. The projects list must look the same as today apart from gaining the breadcrumb slot (empty there).
- **Page heading** "Create a project" with the existing `copy.whatAProjectIs` under it, then a hairline.

### 5.2 Settings rows

Three rows. Each has a left column, 220 px from `md` up, holding the section title and a short description in muted text. The right column holds a bordered card (`rounded-xl border bg-card p-5`) with the fields. Rows are separated by hairlines. Below `md` the description sits above the card.

| Row | Description | Fields |
|---|---|---|
| General | "The name people see in the dashboard, and the slug URLs and the CLI use." | Name and Slug side by side from `sm` up |
| Locales | "Every locale this project is written in. Documents fall back to the default when a translation is missing." | Locales (full width), then Default locale (at most 320 px wide) |
| Environments | "Each one is a separate copy of the content with its own delivery URL. The default is the one the dashboard opens." | Environments (full width), then Default environment (at most 320 px wide) |

The existing per-field help strings move under their controls (§6.2). Where a row's description already says what a field's help said, the help is dropped from that field, so nothing is said twice. Which help strings go is the builder's call. The slug's help is kept as specified in §5.4.

### 5.3 Action bar

A bar stuck to the bottom of the viewport (`sticky bottom-0`, `bg-background/90` with a backdrop blur, top hairline). Left: "Name, locales and environments can change later in Settings." (hidden below `sm`). Right: Cancel (ghost, links to `/`) and "Create project" (primary). The submit button stays inside the `<form>`, or is wired to it with `form=`, so Enter-to-submit and the existing tests keep working. While pending the button shows a spinner and "Creating…".

### 5.4 Slug

- **A `/p/` prefix** is drawn inside the input's border as a muted addon. The addon is not part of the value or the label.
- **Filled in from the name** until the person edits the slug themselves. The derivation: lowercase; letters with diacritics folded to ASCII; every run of anything else becomes one hyphen; leading and trailing hyphens trimmed; cut to 64 characters, then trailing hyphens trimmed again. A name that derives to nothing leaves the slug empty. Once the slug has been typed in, it stops following the name for the rest of the visit. Clearing the slug back to empty makes it follow the name again.
- Help under it: "Filled in from the name. It cannot be changed later." It changes to "Cannot be changed later." once the person has edited it.
- The value stays a plain text input in monospace. Validation and the API's 422 under `slug` are unchanged.

### 5.5 Locale and environment pickers

The chips move **inside** the input's border, before the search or key box, wrapping onto more lines as needed. This is the "token field" look in the mockups. The behaviour, roles, names, keyboard handling and messages of `LocalePicker` and `EnvironmentPicker` are unchanged. That includes the combobox name "Locales", the "Remove …" buttons, the `Environment key` box with its Add button, and Enter adding a key. The mockups leave out the Add button; it stays, as an outline button to the right of the token field, outside its border.

The two pickers are also used by Settings › Project, which will pick up the new look. That is accepted: it is one screen, and it should match. The token field's minimum height is the existing input height (32 px, `h-8`), so it lines up with the inputs beside it on both screens.

### 5.6 The stale default-locale error

Today, submitting with no locales chosen puts "Choose the locale documents are written in first." under Default locale. Picking locales afterwards fills the default in, but the error stays until the next submit. Fix: once the form has been submitted, any programmatic change to `defaultLocale` or `defaultEnvironment` re-validates the field it changed (`setValue(…, { shouldValidate: form.formState.isSubmitted })`), so a fixed error goes away the moment it is fixed. Same for the environment default.

### 5.7 States

| State | What shows |
|---|---|
| Fresh | Name and slug empty; Locales empty with "Search by name or tag"; Default locale "Choose the locales first"; Environments holding Prod; Default environment Prod |
| Filled | As in the mockup: slug following the name, chips inside the boxes, defaults filled |
| Empty submit | Name, Slug, Locales and Default locale outlined with their messages ("Choose the locale documents are written in first." under Default locale, as today); nothing else marked; no banner. Picking a locale then clears the Default locale error at once (§5.6) |
| Slug taken (422) | "That slug is already taken." under the slug, as today; no banner |
| Refusal the form cannot place | The existing `ApiForm` banner above the first row |
| Pending | Button disabled with a spinner, "Creating…" |
| Phone width | Rows stack, General's two fields stack, the action bar keeps its buttons |

## 6. The form rules this introduces

Written so the later rollout can follow them. In this change they apply only to the screens above.

1. **Controls are 40 px tall on the auth pages, and keep the existing 32 px (`h-8`) everywhere else**, the create-project page included. The mockups drew that page at 36 px; it stays at 32 px so the shared pickers match Settings › Project. Inputs keep the existing `Input` styling apart from height and padding.
2. **Help goes under the control, errors go under the help's place.** The order in the DOM is label, control, error, help. Visually the error shows directly under the control and the help under that. The help is still wired into `aria-describedby`, and the error first. `FieldLayout` gains an opt-in for this order (a prop, defaulting to today's label–help–control–error order), and the screens in this change opt in. The default flips later, when the rollout happens, so the 30-odd other forms are not changed by this work.
3. **Errors carry an icon** (`CircleAlert`, 14 px, `aria-hidden`) before the sentence, in the same opt-in.
4. **Field errors are only under fields.** A banner is for what no field can hold.
5. **Pending is shown on the button that started it**: spinner plus a present-participle label, button disabled.
6. **Long forms are settings rows** (§5.2) with a sticky action bar (§5.3). The row, the row's card and the action bar are reusable components, named for what they are, not for this screen.
7. **The brand is the mark, plus the auth panel's glows** (§4.1). Nothing else.

## 7. Constraints

### 7.1 Names and roles that must not change

Tests, the browser suite and screen-reader users depend on these:

- Headings: "Sign in", "Create account", "Create a project".
- Labels: "Email", "Password", "Name", "Slug", "Default locale", "Default environment", "Environment key"; the combobox "Locales".
- Buttons: "Sign in", "Create account", "Create project", "Add", "Remove <name>".
- Links: "Continue with GitHub", "Continue with Google", "Create one", "Sign in" (on register), "Create a project" (projects list empty state).
- The `form-banner` test id.
- The tab titles.

**The pending label.** A button whose accessible name changes from "Sign in" to "Signing in…" while pending breaks any test that holds a reference to it by name. The builder chooses one of two options and records which. Either keep the visible text change and update the tests that query the button mid-flight. Or keep the accessible name fixed with `aria-busy="true"` and put the participle in a visually hidden live region. The first is simpler, and nothing in the current suites queries the button mid-flight.

### 7.2 Tokens and conventions

- Only the existing tokens in `styles.css`, the existing `ui/*` primitives, `cn`, Lucide icons and Tailwind utilities. No new dependency.
- The auth panel's colour may be a new token (for example `--auth-panel`) or a literal in the component, but there is one definition of it.
- The version in the panel's footer comes from the dashboard's `package.json`, injected at build time with Vite's `define`. The dashboard and API share the release version.
- Comments follow the house style: docblocks that say why.

### 7.3 Accessibility

- AA contrast for all text, including the panel's 60% footer (white at 60% on `oklch(0.17 0 0)` is above 4.5:1; check it in the browser).
- Focus rings stay visible on every control, including the provider buttons and the password toggle, on both backgrounds.
- `prefers-reduced-motion`: the spinner may still spin (it is a state indicator), but nothing else animates.
- The browser suite's axe pass on `/login`, `/register` and `/projects/new` must stay clean.

### 7.4 Widths

No horizontal scroll at 375, 768, 1024 and 1280 px. The browser suite's narrow project (1024 px) asserts this on `/projects/new`.

## 8. After creating a project

Today `onSuccess` navigates to `/p/<slug>/content`, which shows "No content yet". This keeps the navigation and changes what is there on arrival.

- **A "ready" banner** at the top of the content area: a success check, "**Acme Marketing is ready**", and one line saying what was created: "2 locales (en-US, de-DE) and 2 environments (Prod, Staging). The CLI calls it `acme-marketing`." It is `role="status"` and has a dismiss button. It shows on the arrival that follows creation only: not after a reload, not on a later visit, not when someone else opens the project. The mechanism is the builder's call, with one constraint: nothing visible is added to the URL. A search flag that is stripped on arrival with `replace` is acceptable, and so is router history state that is cleared on dismiss and ignored on reload.
- **"Start here"**: replaces the "No content yet" empty state of the content index while the environment holds **no page, document or component instance**, and the caller is an editor or owner. Component definitions (the `_schemas/` rows the index lists as `schema`) do not count, because a page needs a page component before it can exist, so making one is the first step rather than the end of the checklist. While Start here shows, any schema rows the index would list are still listed under it. Three cards in a row (stacked below `md`), in this order, each with an icon, a title, a sentence and an action:
  1. "Describe your content" — "A component is a schema your editors fill in as a form. Pages are built from them." — links to `/p/<slug>/components/new`.
  2. "Write the first page" — "A page is a document with a URL. Start with the home page." — opens the existing new-document dialog. The dialog already explains when there is no page component yet and links to making one, so the card needs no special case.
  3. "Connect your site" — "An API key lets the site read published content." — links to `/p/<slug>/settings/keys`. Shown to owners only, since Keys is owner-only.
  For a viewer, or once there is a page, document or instance, the content index is exactly as today.
- **The browser suite's `flow.spec.ts` is already broken after the create step**, independently of this change: it expects "No documents yet" (removed in bfc55ff; the tree says "None here") and clicks a "New document" button (now a "New" menu with "Document"). Repair the part between creating the project and the first document by reading the code: assert the ready banner and Start here instead, and drive the "New" menu. Leave the rest of the spec alone, and say in the PR that the repair is unrun.

## 9. Tests

Update the unit tests under `apps/dashboard/test` for the changed markup, and add tests for what is new. `npm run lint` and `npm test -w apps/dashboard` must pass. The browser suite cannot be run from a worktree while the main checkout holds ports 3000 and 5173, so its specs are updated by reading them, and running them is left to the main checkout. The PR says so.

Known effects on existing tests:

- `test/routes/projects.test.tsx` types into Name and then into Slug. With the slug following the name, typing appends to the derived value. Those tests clear the slug first, or assert the derived value where that is the point.
- `test/form/field.test.tsx` pins label–help–control–error. It keeps doing so for the default order, and gains a test for the opt-in order.

New tests, at least:

- Slug derivation: diacritics, punctuation runs, leading digits, 64-character cut, an underivable name, the stop after a manual edit, and the restart after clearing.
- The stale default-locale error clears when locales are picked after a failed submit.
- The password toggle switches the type, and its name and pressed state are right.
- Provider rendering: none, one, both; divider only with at least one.
- The ready banner shows once after creation and not on a direct visit; it dismisses.
- "Start here" shows for an environment with no page, document or instance and an editor or owner, including one that already holds component definitions; the key card only for an owner; neither for a viewer nor once a page, document or instance exists.

## 10. Left to the builder

- Component names and file layout, within the house conventions.
- The exact Tailwind classes, spacing and breakpoints, within §4.1, §5.2 and §7.4.
- The slugify implementation, within §5.4.
- The ready-banner mechanism, within §8.
- Which per-field help strings the row descriptions make redundant (§5.2).
- The pending-label option (§7.1), recorded in the PR.

## 11. Done

Both screens, the create account page and the after-create landing match the approved mockups in light and dark, at 1280, 1024 and phone width. The user approves them from fresh screenshots of the running dashboard. Lint and unit tests pass. The work is committed on `feat/auth-and-project-ui` with conventional commits and no AI attribution, and a pull request is open against `main` on `quilletcms/quillet-cms`.
