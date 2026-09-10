# Quillet v1 — Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `apps/dashboard` — the login-gated editor UI for the Quillet CMS API that shipped in Plan 1: projects, environments, the document tree, JSON/Markdown/text editors, locale switching with fallback marking, version history and publishing, keys and members — held to the layout, copy, state and accessibility contract in spec §9.

**Architecture:** A Vite + React 19 single-page app with TanStack Router (file-based routes, zod-validated search params) and TanStack Query for server state. All data goes through one `openapi-fetch` client typed from the committed `openapi.json`, so the UI cannot drift from the API. Forms are shadcn/ui `Form` primitives over react-hook-form + zod, with one hook that maps the API's field-scoped 422 onto the failing inputs. In development Vite proxies `/api` and `/d` to the Nest API; in production the Nest API serves the built assets from the same origin, so the session cookie needs no CORS.

**Tech Stack:** Node 26, TypeScript 6, Vite 8, React 19, TanStack Router 1.170 + Query 5, Tailwind 4 (`@tailwindcss/vite`), shadcn/ui (CLI 4.21, `radix-ui`), react-hook-form 7 + `@hookform/resolvers` + zod 4, `openapi-typescript` 7 + `openapi-fetch` 0.17, CodeMirror 6 via `@uiw/react-codemirror`, `react-markdown` + `remark-gfm`, Vitest 5 + Testing Library + jsdom + msw 2, Playwright 1.63 + `@axe-core/playwright` for §9.5 verification, `@nestjs/serve-static` 12 on the API side.

**Spec:** `docs/superpowers/specs/2026-09-09-quillet-cms-design.md` — §9 (all subsections), §3.1 (stack), §12.1 (single image serves the dashboard). Read `docs/superpowers/plans/2026-09-09-quillet-v1-api-rulings.md` too: the API's routes, envelopes and authorization differ from the spec's first draft in the ways recorded there.

## Versions

Verified against the registry on 2026-09-10. Pin as caret ranges.

| Package | Version | Notes |
|---|---|---|
| vite | ^8.2.2 | |
| @vitejs/plugin-react | ^6.1.1 | |
| react, react-dom | ^19.3.0 | `@types/react`, `@types/react-dom` ^19.3.0 |
| @tanstack/react-router | ^1.170.34 | `@tanstack/router-plugin` ^1.168.37 (file-based routes), `@tanstack/react-router-devtools` ^1.167.1, `@tanstack/zod-adapter` ^1.167.0 |
| @tanstack/react-query | ^5.102.8 | |
| tailwindcss, @tailwindcss/vite | ^4.3.3 | Tailwind 4: CSS-first config, no `tailwind.config.js` |
| shadcn (CLI) | 4.21.0 | Run with `npx shadcn@4.21.0`; components are copied into the repo |
| radix-ui | ^1.6.7 | The unified package shadcn 4 installs |
| class-variance-authority ^0.7.1, clsx ^2.1.1, tailwind-merge ^3.6.0, lucide-react ^1.44.0, tw-animate-css ^1.4.0 | | shadcn dependencies |
| react-hook-form | ^7.87.0 | `@hookform/resolvers` ^5.9.1 |
| zod | ^4.6.1 | |
| openapi-typescript | ^7.13.0 | dev; generates `src/api/schema.d.ts` |
| openapi-fetch | ^0.17.0 | |
| @uiw/react-codemirror | ^4.25.11 | with `@codemirror/lang-json` ^6.0.2, `@codemirror/lang-markdown` ^6.5.2, `@codemirror/lint` ^6.9.7, `@codemirror/state` ^6.7.4, `@codemirror/view` ^6.43.11, `codemirror` ^6.0.2 |
| react-markdown | ^10.1.0 | `remark-gfm` ^4.0.1 |
| vitest | ^5.0.0 | `jsdom` ^30.0.1, `@testing-library/react` ^16.3.3, `@testing-library/jest-dom` ^7.0.1, `@testing-library/user-event` ^14.6.7, `msw` ^2.15.0 |
| @playwright/test | ^1.63.0 | `@axe-core/playwright` ^4.13.0 |
| eslint-plugin-react-hooks ^7.1.1, eslint-plugin-react-refresh ^0.5.6, globals ^17.12.0 | | added to the shared config for `.tsx` |
| @nestjs/serve-static | ^12.0.0 | API side, Task 11 |

**Latest-versions rule:** before adding any dependency not in this table, run `npm view <pkg> version` and pin what it prints.

## Global Constraints

Copied from the spec. Every task's requirements implicitly include this section.

- **Layout contract (§9.2):** fixed left sidebar (project, environment switcher, document tree), top bar (breadcrumb of the current key, locale switcher, save/publish actions), content area. Actions that affect the open document live in the top bar and nowhere else.
- **Forms (§9.2):** label above the control; help text directly under the label; the control; the inline error directly under the control it belongs to. Never a floating label, never a field-level problem reported in a page-level banner.
- **Banners (§9.2)** are reserved for genuinely page-level failures: a failed save, a lost connection, a permission denial.
- **Destructive actions (§9.2)** require confirmation naming the exact thing being destroyed.
- **Four states (§9.2):** every screen defines loading, empty, error, and populated. Empty states say what the thing is and offer the action that creates one. No screen is finished with only its populated state built.
- **Copy (§9.2):** specific and free of jargon — "This document has no German translation yet", never "No data". Buttons name the action, not the outcome.
- **Field-scoped errors are an API contract (§9.3):** the server returns `{ error: 'validation_failed', message, fields: { <path>: <message> } }` with 422; the dashboard maps `fields` onto inputs and renders `message` as a banner only when there is no field to attach the problem to.
- **Accessibility (§9.4):** keyboard reachable throughout, visible focus rings, labels tied to controls, errors announced via `aria-live`, colour never the sole carrier of meaning — inherited (fallback) fields get an icon and text, not just a tint. Usable from 1280px down to a narrow laptop; phone layouts are not a target.
- **Verification (§9.5):** component tests assert that an error message renders as the accessible description of the specific input that failed; each screen is reviewed in all four states with screenshots at wide and narrow widths before it is done.
- **Same origin (§12.1):** the dashboard is static output served by the API; no second runtime.
- **Commit style:** conventional commits (`feat:`, `fix:`, `test:`, `chore:`, `docs:`, `style:`). Never mention AI assistance in commit messages.

## The API as it shipped (read before any task)

Base URL is the same origin. Management routes are under `/api/v1`, authenticated by the signed `quillet_session` cookie (sent automatically; `fetch` must use `credentials: 'same-origin'`). Every error body is `{ error: <snake_code>, message, ...extras }`: `validation_failed` (422, `fields`), `unauthorized` (401), `forbidden` (403), `not_found` (404), `conflict` (409), `payload_too_large` (413), `rate_limited` (429), `rate_limit_unavailable` (503), `internal` (500).

| operationId | Method + path | Notes |
|---|---|---|
| `auth.register` | `POST /api/v1/auth/register` `{ email, password (≥12), name }` → 201 `UserView` | throttled |
| `auth.login` | `POST /api/v1/auth/login` `{ email, password }` → 200 `UserView` + cookie | wrong creds → 401 same message |
| `auth.logout` | `POST /api/v1/auth/logout` → 204 | |
| `auth.me` | `GET /api/v1/auth/me` → `UserView { id, email, name }` | 401 when not signed in |
| `projects.list` / `projects.create` | `GET|POST /api/v1/projects` — create `{ slug, name, defaultLocale, locales[], settings? }` → `ProjectView { id, slug, name, defaultLocale, locales, settings, createdAt }` | |
| `projects.get` / `projects.update` | `GET|PATCH /api/v1/projects/{project}` — patch `{ name?, defaultLocale?, locales?, settings? }` | non-member → 404 |
| `environments.list` / `environments.create` | `GET|POST .../environments` — `{ key, name }` → `EnvironmentView { id, key, name, isDefault, createdAt }` | owner creates |
| `members.list` / `members.add` / `members.remove` | `GET .../members` (session only, editor+) → `MemberView { userId, email, name, role }`; `POST { email, role }` (owner); `DELETE .../members/{userId}` (owner; last owner → 422) | |
| `keys.list` / `keys.create` / `keys.revoke` | `GET|POST .../keys` (owner) — `{ name, kind: 'cli'|'delivery', scopes[], env?, expiresAt? }` → `MintedKeyView` (has `secret`, once); `DELETE .../keys/{keyId}` → 204 | delivery keys need `env` and only `content:read` |
| `documents.list` | `GET .../envs/{env}/documents?prefix=&locale=&type=&limit=&cursor=` → `DocumentPage { items: DocumentView[] (no content), nextCursor }` | `_index` docs excluded from items |
| `documents.get` / `documents.put` / `documents.delete` | `GET|PUT|DELETE .../documents/{key}?locale=` — put `{ type, content, title?, order?, tags?, searchable?, message? }` → `DocumentView { key, locale, type, title, order, tags, searchable, searchableSource, version, contentHash, publishedVersion, createdBy, createdAt, updatedAt, content }` | key is a slash path; the client must URL-encode segments but keep `/`; `locale` defaults to the project default; a `_index` key must be `json` |
| `documents.versions` | `GET .../envs/{env}/versions/{key}?locale=` → `VersionView[] { number, contentHash, message, createdBy, createdAt, publishedAt, unpublishedAt, content }` newest first (unpaginated) | |
| `publishing.publish` / `publishing.unpublish` | `POST .../publish` / `.../unpublish` `{ documents: [{ key, locale? }] }` → `PublishResponse { results: [{ key, locale, version, publishedAt, status: 'published'|'unchanged'|'unpublished' }] }` | scope `content:publish`; session users need editor+ |

`syncSource` enforcement: a folder whose `_index` says `syncSource: "cli"` rejects dashboard writes with 403 `forbidden` naming the folder — except an **owner** editing the `_index` itself. The dashboard shows that 403 as a page-level banner (it is a permission denial).

---

## File Structure

```
apps/dashboard/
  package.json                      @quillet/dashboard — private
  vite.config.ts                    react, tailwind, router plugin, /api + /d proxy
  tsconfig.json                     extends packages/typescript-config/react.json (new)
  eslint.config.mjs                 shared config + react-hooks/react-refresh
  components.json                   shadcn config (Tailwind 4, radix-ui, src/components/ui)
  index.html
  vitest.config.ts                  jsdom, setupFiles, css: false
  playwright.config.ts              Task 12
  src/
    main.tsx                        root render, RouterProvider
    styles.css                      @import "tailwindcss"; shadcn tokens
    routeTree.gen.ts                generated by the router plugin (committed)
    router.tsx                      createRouter with QueryClient in context
    api/
      schema.d.ts                   GENERATED from ../../openapi.json — never hand-edited
      client.ts                     openapi-fetch client + error middleware
      errors.ts                     ApiError, toApiError, isApiError
      keys.ts                       query keys (one place)
      hooks/                        one file per resource: auth.ts, projects.ts, environments.ts,
                                    documents.ts, publishing.ts, keys.ts, members.ts
      encode.ts                     encodeKey(key) — segment-wise encodeURIComponent
    lib/
      utils.ts                      cn() (shadcn)
      fallback.ts                   fallbackPaths(defaultContent, localeContent): string[]
      tree.ts                       buildTree(items, prefix) → folders + documents for one level
      copy.ts                       all user-facing strings that are reused (see Task 3)
    components/
      ui/                           shadcn primitives (button, input, label, form, dialog,
                                    alert, select, tabs, badge, tooltip, separator, skeleton,
                                    dropdown-menu, textarea, sheet, command)
      form/
        api-form.tsx                <ApiForm> — Form + banner + field-error mapping
        use-api-form.ts             useApiForm({ schema, mutation, onSuccess })
        field.tsx                   <Field name label help> composing shadcn Form slots
      states/
        loading-state.tsx  empty-state.tsx  error-state.tsx  banner.tsx
      confirm-dialog.tsx            destructive confirmation naming the target
      shell/
        app-shell.tsx  sidebar.tsx  top-bar.tsx  breadcrumb.tsx
        env-switcher.tsx  locale-switcher.tsx
      docs/
        tree.tsx  tree-node.tsx  new-document-dialog.tsx  rename-dialog.tsx
      editor/
        json-editor.tsx  markdown-editor.tsx  text-editor.tsx  editor-toolbar.tsx
        metadata-form.tsx  fallback-badge.tsx  unsaved-guard.tsx
      versions/
        version-list.tsx  version-viewer.tsx  publish-controls.tsx
      settings/
        project-form.tsx  environments-panel.tsx  keys-panel.tsx  new-key-dialog.tsx
        secret-reveal.tsx  members-panel.tsx
    routes/
      __root.tsx                    providers, <Outlet/>, devtools in dev
      login.tsx  register.tsx
      _app.tsx                      auth guard layout (beforeLoad → /login)
      _app/index.tsx                project list
      _app/projects.new.tsx
      _app/p.$project.tsx           project shell (loads project + envs; search { env })
      _app/p.$project/index.tsx     → redirect to docs
      _app/p.$project/docs.tsx      tree layout (search { prefix })
      _app/p.$project/docs.$.tsx    editor for key = splat (search { locale, version? })
      _app/p.$project/settings.tsx  settings layout (tabs)
      _app/p.$project/settings/index.tsx  environments.tsx  keys.tsx  members.tsx
  test/
    setup.ts                        jest-dom, msw server lifecycle
    msw/
      handlers.ts                   default handlers for every route, built from fixtures
      fixtures.ts                   typed fixtures (UserView, ProjectView, DocumentView…)
    render.tsx                      renderWithProviders(ui, { router?, queryClient })
    *.test.tsx                      one per component/screen
  e2e/                              Playwright (Task 12)
packages/typescript-config/react.json   new: DOM lib, jsx react-jsx, bundler resolution
packages/eslint-config/index.js         add a .tsx block
apps/api/src/dashboard/dashboard.module.ts   Task 11: serve the built SPA
```

Split by responsibility, not layer: everything that changes when the API changes is under `src/api/`; everything that changes when the layout contract changes is under `components/form`, `components/states`, `components/shell`.

---

## Task 1: Scaffold `apps/dashboard`

**Files:**
- Create: `apps/dashboard/package.json`, `vite.config.ts`, `tsconfig.json`, `eslint.config.mjs`, `index.html`, `vitest.config.ts`, `components.json`, `src/main.tsx`, `src/styles.css`, `src/router.tsx`, `src/routes/__root.tsx`, `src/routes/index.tsx` (temporary, replaced in Task 5), `src/lib/utils.ts`, `test/setup.ts`, `test/render.tsx`
- Create: `packages/typescript-config/react.json`
- Modify: `packages/eslint-config/index.js`, `packages/eslint-config/package.json`, root `turbo.json`, root `.prettierignore`
- Test: `apps/dashboard/test/app.test.tsx`

**Interfaces:**
- Produces: a bootable SPA at `http://localhost:5173` proxying `/api` and `/d` to `http://localhost:3000`; `npm test -w apps/dashboard` runs Vitest; `renderWithProviders(ui)` for later tests; `cn()`.

- [ ] **Step 1: Shared TypeScript config for React**

`packages/typescript-config/react.json`:

```json
{
  "$schema": "https://json.schemastore.org/tsconfig",
  "display": "Quillet React",
  "compilerOptions": {
    "target": "ES2023",
    "lib": ["ES2023", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "isolatedModules": true,
    "allowImportingTsExtensions": true,
    "noEmit": true,
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "skipLibCheck": true,
    "esModuleInterop": true,
    "forceConsistentCasingInFileNames": true,
    "types": ["vite/client"]
  }
}
```

- [ ] **Step 2: Package and Vite config**

`apps/dashboard/package.json`:

```json
{
  "name": "@quillet/dashboard",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc -p tsconfig.json && vite build",
    "preview": "vite preview",
    "test": "vitest run",
    "test:watch": "vitest",
    "lint": "eslint .",
    "api:types": "openapi-typescript ../../openapi.json -o src/api/schema.d.ts"
  }
}
```

Install (exact versions from the table): `react react-dom @tanstack/react-router @tanstack/react-query openapi-fetch zod react-hook-form @hookform/resolvers class-variance-authority clsx tailwind-merge lucide-react radix-ui tw-animate-css` as dependencies; `vite @vitejs/plugin-react @tailwindcss/vite tailwindcss @tanstack/router-plugin @tanstack/react-router-devtools @tanstack/zod-adapter typescript @types/react @types/react-dom vitest jsdom @testing-library/react @testing-library/jest-dom @testing-library/user-event msw openapi-typescript eslint-plugin-react-hooks eslint-plugin-react-refresh` as devDependencies.

`apps/dashboard/vite.config.ts`:

```ts
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import path from 'node:path'

const api = process.env.VITE_API_ORIGIN ?? 'http://localhost:3000'

export default defineConfig({
  plugins: [
    // Order matters: the router plugin must run before react so route files are
    // generated before the React plugin transforms them.
    tanstackRouter({ target: 'react', autoCodeSplitting: true }),
    react(),
    tailwindcss(),
  ],
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: api, changeOrigin: false },
      '/d': { target: api, changeOrigin: false },
    },
  },
  build: { outDir: 'dist', sourcemap: true },
})
```

`changeOrigin: false` keeps the `Host` header as `localhost:5173`; the API's session cookie has no `Domain` attribute so it is scoped to the browser's origin, and the proxy forwards `Set-Cookie` unchanged. That is what makes login work in development without CORS.

`apps/dashboard/tsconfig.json`:

```json
{
  "extends": "@quillet/typescript-config/react.json",
  "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"] } },
  "include": ["src", "test", "vite.config.ts", "vitest.config.ts"]
}
```

`apps/dashboard/index.html`:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Quillet</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

- [ ] **Step 3: Tailwind 4 + shadcn init**

`src/styles.css`:

```css
@import 'tailwindcss';
@import 'tw-animate-css';
@custom-variant dark (&:is(.dark *));
```

Run `npx shadcn@4.21.0 init` inside `apps/dashboard` choosing: style *new-york*, base colour *neutral*, CSS variables *yes*, Tailwind CSS v4, `src/styles.css`, alias `@/components`, `@/lib/utils`. It writes `components.json`, `src/lib/utils.ts` (`cn`), and the token block into `styles.css`. Then add the primitives every later task uses in one go:

```bash
npx shadcn@4.21.0 add button input label form dialog alert select tabs badge tooltip separator skeleton dropdown-menu textarea sheet command
```

Commit the generated `src/components/ui/*` — they are owned in-repo (spec §3.1).

- [ ] **Step 4: Router, root route, and the app entry**

`src/router.tsx`:

```tsx
import { createRouter } from '@tanstack/react-router'
import { QueryClient } from '@tanstack/react-query'
import { routeTree } from './routeTree.gen'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, staleTime: 5_000, refetchOnWindowFocus: false },
  },
})

export const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPreload: 'intent',
  scrollRestoration: true,
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
```

`src/routes/__root.tsx`:

```tsx
import { createRootRouteWithContext, Outlet } from '@tanstack/react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TanStackRouterDevtools } from '@tanstack/react-router-devtools'

export interface RouterContext {
  queryClient: QueryClient
}

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
})

function RootLayout() {
  const { queryClient } = Route.useRouteContext()
  return (
    <QueryClientProvider client={queryClient}>
      <Outlet />
      {import.meta.env.DEV ? <TanStackRouterDevtools position="bottom-right" /> : null}
    </QueryClientProvider>
  )
}
```

`src/routes/index.tsx` (temporary — Task 5 replaces it):

```tsx
import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/')({
  component: () => <h1 className="p-6 text-xl font-semibold">Quillet</h1>,
})
```

`src/main.tsx`:

```tsx
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from '@tanstack/react-router'
import { router } from './router'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
```

Run `npm run dev -w apps/dashboard` once so the plugin generates `src/routeTree.gen.ts`; commit it (it is regenerated on every dev/build, and committing it keeps `tsc` and CI deterministic).

- [ ] **Step 5: Test harness**

`vitest.config.ts`:

```ts
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'node:path'

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  test: {
    environment: 'jsdom',
    globals: false,
    setupFiles: ['./test/setup.ts'],
    css: false,
    include: ['test/**/*.test.{ts,tsx}'],
  },
})
```

`test/setup.ts`:

```ts
import '@testing-library/jest-dom/vitest'
import { afterAll, afterEach, beforeAll } from 'vitest'
import { cleanup } from '@testing-library/react'
import { server } from './msw/server'

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => {
  server.resetHandlers()
  cleanup()
})
afterAll(() => server.close())
```

`test/msw/server.ts`:

```ts
import { setupServer } from 'msw/node'
import { handlers } from './handlers'

export const server = setupServer(...handlers)
```

`test/msw/handlers.ts` starts empty (`export const handlers = []`); Task 2 fills it. `onUnhandledRequest: 'error'` is deliberate — a component that calls an endpoint no test declared fails loudly instead of rendering an unexplained error state.

`test/render.tsx`:

```tsx
import type { ReactElement } from 'react'
import { render } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

export function renderWithProviders(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return {
    queryClient,
    ...render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>),
  }
}
```

Task 4 extends this with a memory-history router.

- [ ] **Step 6: Write the failing smoke test**

`test/app.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import { renderWithProviders } from './render'
import { cn } from '@/lib/utils'

describe('scaffold', () => {
  it('renders a heading through the providers', () => {
    renderWithProviders(<h1>Quillet</h1>)
    expect(screen.getByRole('heading', { name: 'Quillet' })).toBeInTheDocument()
  })

  it('merges tailwind classes with the last one winning', () => {
    expect(cn('p-2', 'p-4')).toBe('p-4')
  })
})
```

- [ ] **Step 7: Run it to verify it fails**

Run: `npm test -w apps/dashboard`
Expected: FAIL — `test/render` / `@/lib/utils` cannot be resolved until Steps 3–5 are complete. If you did them first, it passes; the point is that the harness resolves aliases and jsdom is wired.

- [ ] **Step 8: ESLint for `.tsx`, Turbo, Prettier**

`packages/eslint-config/index.js` — add after the `.ts` block:

```js
  {
    files: ['**/*.tsx'],
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    languageOptions: { globals: globals.browser },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  },
```

with `import reactHooks from 'eslint-plugin-react-hooks'` and `import reactRefresh from 'eslint-plugin-react-refresh'` at the top and both added to `packages/eslint-config/package.json` dependencies. `apps/dashboard/eslint.config.mjs`:

```js
import config from '@quillet/eslint-config'
export default [...config, { ignores: ['src/routeTree.gen.ts', 'src/api/schema.d.ts', 'dist/**'] }]
```

Root `turbo.json`: add `"api:types": { "cache": false, "outputs": [] }` to `tasks`, and make `build` outputs include `"dist/**"` (already). Root `.prettierignore`: add `apps/dashboard/src/routeTree.gen.ts` and `apps/dashboard/src/api/schema.d.ts`.

- [ ] **Step 9: Run everything**

Run: `npm test -w apps/dashboard && npm run lint && npm run build`
Expected: 2 tests pass; lint clean (the API workspace unaffected); `vite build` emits `apps/dashboard/dist/index.html`.

- [ ] **Step 10: Commit**

```bash
git add -A
git commit -m "feat(dashboard): scaffold vite, tanstack router, tailwind and shadcn"
```

---

## Task 2: Typed API client, error normalisation, and MSW fixtures

**Files:**
- Create: `src/api/schema.d.ts` (generated), `src/api/client.ts`, `src/api/errors.ts`, `src/api/keys.ts`, `src/api/encode.ts`
- Create: `test/msw/fixtures.ts`, modify `test/msw/handlers.ts`
- Test: `test/api/errors.test.ts`, `test/api/client.test.ts`, `test/api/encode.test.ts`

**Interfaces:**
- Produces:
  - `api` — an `openapi-fetch` client typed from `paths`; every call returns `{ data }` or throws `ApiError`.
  - `class ApiError extends Error { status: number; code: string; fields: Record<string, string>; message }`
  - `isApiError(e: unknown): e is ApiError`
  - `encodeKey('docs/guides/intro') === 'docs/guides/intro'`, `encodeKey('a b/c') === 'a%20b/c'`
  - `qk` — query-key factory: `qk.me()`, `qk.projects()`, `qk.project(slug)`, `qk.environments(slug)`, `qk.documents(slug, env, params)`, `qk.document(slug, env, key, locale)`, `qk.versions(slug, env, key, locale)`, `qk.keys(slug)`, `qk.members(slug)`.
  - Fixtures: `fx.user`, `fx.project`, `fx.environments`, `fx.documentView(overrides)`, `fx.versionView(overrides)`, `fx.keyView`, `fx.member`; `handlers` covering every management route with in-memory state reset per test via `resetFixtures()`.

- [ ] **Step 1: Generate the schema**

Run: `npm run api:types -w apps/dashboard`
Expected: `src/api/schema.d.ts` exists and exports `paths` and `components`. Commit it; the API's contract test keeps `openapi.json` current, and this file is regenerated by `npm run api:types` whenever it changes. Add a root script `"api:types": "npm run api:types -w apps/dashboard"`.

- [ ] **Step 2: Write the failing error tests**

`test/api/errors.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { ApiError, isApiError, toApiError } from '@/api/errors'

describe('toApiError', () => {
  it('reads the snake-case envelope the API serves', async () => {
    const res = new Response(
      JSON.stringify({ error: 'validation_failed', message: 'Could not save.', fields: { key: 'Taken.' } }),
      { status: 422, headers: { 'content-type': 'application/json' } },
    )
    const err = await toApiError(res)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(422)
    expect(err.code).toBe('validation_failed')
    expect(err.message).toBe('Could not save.')
    expect(err.fields).toEqual({ key: 'Taken.' })
  })

  it('never throws on a non-JSON body and still carries the status', async () => {
    const res = new Response('<html>Bad Gateway</html>', { status: 502 })
    const err = await toApiError(res)
    expect(err.status).toBe(502)
    expect(err.code).toBe('http_502')
    expect(err.fields).toEqual({})
    expect(err.message).toMatch(/502/)
  })

  it('narrows unknown values', () => {
    expect(isApiError(new ApiError(404, 'not_found', 'Nope', {}))).toBe(true)
    expect(isApiError(new Error('x'))).toBe(false)
  })
})
```

- [ ] **Step 3: Run to verify failure, then implement `errors.ts`**

```ts
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string>,
  ) {
    super(message)
    this.name = 'ApiError'
  }

  get hasFieldErrors() {
    return Object.keys(this.fields).length > 0
  }
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError
}

export async function toApiError(res: Response): Promise<ApiError> {
  let body: unknown = null
  try {
    body = await res.json()
  } catch {
    body = null
  }
  const b = (body ?? {}) as { error?: unknown; message?: unknown; fields?: unknown }
  const code = typeof b.error === 'string' ? b.error : `http_${res.status}`
  const message =
    typeof b.message === 'string' ? b.message : `The server answered ${res.status}.`
  const fields =
    b.fields && typeof b.fields === 'object' ? (b.fields as Record<string, string>) : {}
  return new ApiError(res.status, code, message, fields)
}
```

- [ ] **Step 4: The client, with a throwing middleware**

`src/api/client.ts`:

```ts
import createClient, { type Middleware } from 'openapi-fetch'
import type { paths } from './schema'
import { toApiError } from './errors'

const throwOnError: Middleware = {
  async onResponse({ response }) {
    if (response.ok) return response
    throw await toApiError(response.clone())
  },
}

export const api = createClient<paths>({
  baseUrl: '/',
  credentials: 'same-origin',
  headers: { accept: 'application/json' },
})
api.use(throwOnError)
```

`openapi-fetch` resolves `{ data, error }` by default; throwing from the middleware means every call site can `await` and rely on TanStack Query's error channel instead of checking two fields. Test it in `test/api/client.test.ts` with msw: a handler returning 422 → `await api.GET('/api/v1/auth/me')` rejects with an `ApiError` whose `code` is `validation_failed`; a 200 → `data` typed as `UserView`.

- [ ] **Step 5: Key encoding**

Keys are slash paths and `openapi-fetch` percent-encodes path params wholesale, which would turn `docs/intro` into `docs%2Fintro` and 404. `src/api/encode.ts`:

```ts
/** Encode a document key segment by segment so `/` survives and everything else is safe. */
export function encodeKey(key: string): string {
  return key.split('/').map(encodeURIComponent).join('/')
}
```

and every document call passes `{ params: { path: { project, env, key: encodeKey(key) } } }` with the client created using `pathSerializer` that does **not** re-encode (`openapi-fetch`'s `createClient({ ..., pathSerializer: (path, params) => ... })` — check the 0.17 API; if it always encodes, build the URL string yourself for the four document routes via `api.GET('/api/v1/projects/{project}/envs/{env}/documents/{key}', { params: { path }, ...})` with `querySerializer` untouched and the key passed **pre-split** using `{ key: key.split('/') }` if the schema declares it as an array — read `schema.d.ts` to see how the `{key}` param was typed and pick the approach that type-checks). Test in `test/api/encode.test.ts`: `encodeKey('docs/guides/intro')` unchanged; `encodeKey('a b/ü')` → `a%20b/%C3%BC`; and a client test asserting the request URL msw receives for `documents.get` is `/api/v1/projects/acme/envs/main/documents/docs/intro?locale=en`.

- [ ] **Step 6: Query keys and fixtures**

`src/api/keys.ts`:

```ts
export const qk = {
  me: () => ['me'] as const,
  projects: () => ['projects'] as const,
  project: (slug: string) => ['project', slug] as const,
  environments: (slug: string) => ['environments', slug] as const,
  documents: (slug: string, env: string, params: { prefix?: string; locale?: string }) =>
    ['documents', slug, env, params] as const,
  document: (slug: string, env: string, key: string, locale: string) =>
    ['document', slug, env, key, locale] as const,
  versions: (slug: string, env: string, key: string, locale: string) =>
    ['versions', slug, env, key, locale] as const,
  keys: (slug: string) => ['keys', slug] as const,
  members: (slug: string) => ['members', slug] as const,
}
```

`test/msw/fixtures.ts` exports typed fixtures built from `components['schemas']` (import the type from `@/api/schema`) — `fx.user = { id: 'u1', email: 'igor@example.com', name: 'Igor' }`, `fx.project = { id: 'p1', slug: 'acme', name: 'Acme', defaultLocale: 'en', locales: ['en', 'de'], settings: {}, createdAt: '2026-09-10T00:00:00.000Z' }`, `fx.environments = [{ id: 'e1', key: 'main', name: 'Main', isDefault: true, createdAt }]`, `fx.documentView(o)` defaulting to `{ key: 'landing/hero', locale: 'en', type: 'json', title: 'Hero', order: 0, tags: [], searchable: true, searchableSource: 'folder', version: 1, contentHash: 'abc', publishedVersion: null, createdBy: 'user:u1', createdAt, updatedAt, content: { title: 'Hello' } }`, `fx.versionView(o)`, `fx.keyView`, `fx.mintedKey`, `fx.member`.

`test/msw/handlers.ts` implements every route in the table against an in-memory `state` (`documents: Map<'key@locale', DocumentView>`, `versions`, `keys`, `members`, `me: UserView | null`) with `resetFixtures()` called from `test/setup.ts`'s `afterEach`. Behaviours later tests rely on: `GET /api/v1/auth/me` → 401 `{ error: 'unauthorized', message: 'Sign in to continue.' }` when `state.me` is null; `POST /auth/login` with password `'correct horse battery'` sets `state.me`; `PUT documents/{key}` increments `version` and stores content; `POST publish` sets `publishedVersion`; `DELETE members/{userId}` for the last owner → 422 `{ fields: { userId: 'A project needs at least one owner.' } }`; `POST keys` returns `fx.mintedKey` with `secret: 'qs_once'`.

- [ ] **Step 7: Run, then commit**

Run: `npm test -w apps/dashboard`
Expected: errors 3, client 2, encode 2 — all pass.

```bash
git add -A
git commit -m "feat(dashboard): add typed api client, error normalisation and msw fixtures"
```

---

## Task 3: The form contract — `Field`, `ApiForm`, `useApiForm`, states, and copy

> **Superseded during execution (2026-09-10).** shadcn 4.21 ships no `form` primitive; its `field.tsx` (`Field`, `FieldLabel`, `FieldDescription`, `FieldError`, …) does **no** id/aria wiring. The shipped `Field` (commit `c96e831`) is built on those primitives plus react-hook-form's `Controller`, generates ids with `useId`, and sets `htmlFor`, description/error ids, `aria-describedby`, `aria-invalid` and `data-invalid` itself. Its signature is `Field<T extends FieldValues, TOut = T>({ control: Control<T, unknown, TOut>, name: Path<T>, label, help?, children })` — **`control={form.control}` is required** so `T` infers and `name` is type-checked. `ApiForm` wraps `FormProvider` directly. `useApiForm<TIn, TOut>` accepts transforming schemas (`z.ZodType<TOut, TIn>`, `useForm<TIn, unknown, TOut>`) and hands `mutate` the transformed values. The tests in this task are unchanged as the contract; the code blocks below are the original sketch and are kept for the record.

This task exists before any screen, because the layout contract (§9.2) and the field-error contract (§9.3) are enforced by these components and by nothing else.

**Files:**
- Create: `src/components/form/field.tsx`, `use-api-form.ts`, `api-form.tsx`; `src/components/states/loading-state.tsx`, `empty-state.tsx`, `error-state.tsx`, `banner.tsx`; `src/components/confirm-dialog.tsx`; `src/lib/copy.ts`
- Test: `test/form/field.test.tsx`, `test/form/api-form.test.tsx`, `test/states.test.tsx`, `test/confirm-dialog.test.tsx`

**Interfaces:**
- Produces:
  - `<Field control={form.control} name="email" label="Email" help="You sign in with this.">{(field) => <Input {...field} />}</Field>` — renders label → help → control → error in that DOM order; wires `aria-describedby` to the help and, when present, the error; error has `role="alert"` (implicit `aria-live="assertive"`).
  - `useApiForm<TSchema>({ schema, defaultValues, mutate, onSuccess })` → `{ form, submit, banner, pending }` — on `ApiError` with `fields`, calls `form.setError(path, { type: 'server', message })` for each and sets no banner; otherwise sets `banner = error.message`. Unknown field paths (not in the form) fall back to the banner.
  - `<ApiForm form={form} onSubmit={submit} banner={banner}>` — renders the banner (if any) **above** the fields with `role="alert"`, then children.
  - `<LoadingState label="Loading projects" />`, `<EmptyState title description action />`, `<ErrorState error onRetry />`, `<Banner tone="error|info|success">`.
  - `<ConfirmDialog trigger title description confirmLabel target onConfirm destructive />` — the body must include `target` verbatim (the exact thing being destroyed); the confirm button is disabled until the dialog has rendered the target.
  - `copy` — reused strings: `copy.signIn`, `copy.somethingWentWrong`, `copy.tryAgain`, `copy.noTranslationYet(locale)`, `copy.inheritedFrom(locale)`, `copy.unpublishedChanges`, `copy.secretShownOnce`.

- [ ] **Step 1: Write the failing `Field` test — the §9.5 assertion**

`test/form/field.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { useForm } from 'react-hook-form'
import { Form } from '@/components/ui/form'
import { Field } from '@/components/form/field'
import { Input } from '@/components/ui/input'

function Harness({ error }: { error?: string }) {
  const form = useForm({ defaultValues: { email: '' } })
  if (error) form.setError('email', { type: 'server', message: error })
  return (
    <Form {...form}>
      <Field name="email" label="Email" help="You sign in with this.">
        {(field) => <Input {...field} />}
      </Field>
    </Form>
  )
}

describe('Field', () => {
  it('orders label, help, control, error in the DOM', () => {
    render(<Harness error="This email is already registered." />)
    const input = screen.getByLabelText('Email')
    const help = screen.getByText('You sign in with this.')
    const error = screen.getByRole('alert')
    expect(help.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(input.compareDocumentPosition(error) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('renders the error as the accessible description of the failing input', () => {
    render(<Harness error="This email is already registered." />)
    const input = screen.getByLabelText('Email')
    expect(input).toHaveAccessibleDescription(/This email is already registered\./)
    expect(input).toHaveAttribute('aria-invalid', 'true')
  })

  it('keeps the help text as description when there is no error', () => {
    render(<Harness />)
    expect(screen.getByLabelText('Email')).toHaveAccessibleDescription('You sign in with this.')
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
```

`toHaveAccessibleDescription` is the machine-checkable form of "the error is in the right place": it passes only if the input's `aria-describedby` points at the element containing the message.

- [ ] **Step 2: Run to verify it fails, then implement `Field`**

`src/components/form/field.tsx`:

```tsx
import type { ReactNode } from 'react'
import { useFormContext, type ControllerRenderProps, type FieldValues, type Path } from 'react-hook-form'
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'

interface FieldProps<T extends FieldValues> {
  name: Path<T>
  label: string
  help?: string
  children: (field: ControllerRenderProps<T, Path<T>>) => ReactNode
}

/**
 * The one way a form field is laid out: label, help, control, error — in that order,
 * with the error wired as the control's accessible description (spec §9.2, §9.3).
 */
export function Field<T extends FieldValues>({ name, label, help, children }: FieldProps<T>) {
  const form = useFormContext<T>()
  return (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          {help ? <FormDescription>{help}</FormDescription> : null}
          <FormControl>{children(field)}</FormControl>
          <FormMessage role="alert" />
        </FormItem>
      )}
    />
  )
}
```

shadcn's `FormControl` already sets `aria-describedby` to the description id and, when there is an error, appends the message id, and sets `aria-invalid`. Verify by reading `src/components/ui/form.tsx`; if the copied version does not append the message id, fix it there — it is owned code.

- [ ] **Step 3: Write the failing `useApiForm` test**

`test/form/api-form.test.tsx`:

```tsx
import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { z } from 'zod'
import { ApiError } from '@/api/errors'
import { ApiForm } from '@/components/form/api-form'
import { useApiForm } from '@/components/form/use-api-form'
import { Field } from '@/components/form/field'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'

const schema = z.object({ email: z.string().min(1, 'Enter your email.') })

function Harness({ mutate }: { mutate: (v: { email: string }) => Promise<unknown> }) {
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { email: 'igor@example.com' },
    mutate,
  })
  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field name="email" label="Email">{(f) => <Input {...f} />}</Field>
      <Button type="submit" disabled={pending}>Save</Button>
    </ApiForm>
  )
}

describe('useApiForm', () => {
  it('attaches a 422 field error to its input and shows no banner', async () => {
    const mutate = vi.fn().mockRejectedValue(
      new ApiError(422, 'validation_failed', 'Could not save.', { email: 'Already registered.' }),
    )
    render(<Harness mutate={mutate} />)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(screen.getByLabelText('Email')).toHaveAccessibleDescription(/Already registered\./),
    )
    expect(screen.queryByTestId('form-banner')).toBeNull()
  })

  it('shows a banner for a page-level failure and no field errors', async () => {
    const mutate = vi.fn().mockRejectedValue(
      new ApiError(403, 'forbidden', 'Folder blog/ accepts changes only from the CLI.', {}),
    )
    render(<Harness mutate={mutate} />)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    const banner = await screen.findByTestId('form-banner')
    expect(banner).toHaveTextContent('Folder blog/ accepts changes only from the CLI.')
    expect(banner).toHaveAttribute('role', 'alert')
    expect(screen.getByLabelText('Email')).not.toHaveAttribute('aria-invalid', 'true')
  })

  it('routes a field error for a field the form does not have to the banner', async () => {
    const mutate = vi.fn().mockRejectedValue(
      new ApiError(422, 'validation_failed', 'Could not save.', { slug: 'Taken.' }),
    )
    render(<Harness mutate={mutate} />)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByTestId('form-banner')).toHaveTextContent('Taken.')
  })

  it('does not call mutate when client validation fails', async () => {
    const mutate = vi.fn()
    render(<Harness mutate={mutate} />)
    await userEvent.clear(screen.getByLabelText('Email'))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter your email.')
    expect(mutate).not.toHaveBeenCalled()
  })
})
```

- [ ] **Step 4: Implement `useApiForm` and `ApiForm`**

`src/components/form/use-api-form.ts`:

```ts
import { useState } from 'react'
import { useForm, type DefaultValues, type FieldValues, type Path } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import type { z } from 'zod'
import { isApiError } from '@/api/errors'

interface Options<S extends z.ZodType<FieldValues>> {
  schema: S
  defaultValues: DefaultValues<z.infer<S>>
  mutate: (values: z.infer<S>) => Promise<unknown>
  onSuccess?: () => void
}

export function useApiForm<S extends z.ZodType<FieldValues>>({
  schema,
  defaultValues,
  mutate,
  onSuccess,
}: Options<S>) {
  type V = z.infer<S>
  const form = useForm<V>({ resolver: zodResolver(schema), defaultValues, mode: 'onSubmit' })
  const [banner, setBanner] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  const submit = form.handleSubmit(async (values) => {
    setBanner(null)
    setPending(true)
    try {
      await mutate(values)
      onSuccess?.()
    } catch (err) {
      if (!isApiError(err)) {
        setBanner('Something went wrong. Try again in a moment.')
        return
      }
      const known = new Set(Object.keys(form.getValues()))
      const orphans: string[] = []
      for (const [path, message] of Object.entries(err.fields)) {
        if (known.has(path.split('.')[0])) form.setError(path as Path<V>, { type: 'server', message })
        else orphans.push(message)
      }
      if (orphans.length || !err.hasFieldErrors) setBanner([...orphans, err.hasFieldErrors ? '' : err.message].filter(Boolean).join(' '))
    } finally {
      setPending(false)
    }
  })

  return { form, submit, banner, pending }
}
```

`src/components/form/api-form.tsx`:

```tsx
import type { FormEventHandler, ReactNode } from 'react'
import type { FieldValues, UseFormReturn } from 'react-hook-form'
import { Form } from '@/components/ui/form'
import { Banner } from '@/components/states/banner'

interface Props<T extends FieldValues> {
  form: UseFormReturn<T>
  onSubmit: FormEventHandler<HTMLFormElement>
  banner: string | null
  children: ReactNode
}

export function ApiForm<T extends FieldValues>({ form, onSubmit, banner, children }: Props<T>) {
  return (
    <Form {...form}>
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        {banner ? (
          <Banner tone="error" data-testid="form-banner">
            {banner}
          </Banner>
        ) : null}
        {children}
      </form>
    </Form>
  )
}
```

`noValidate` is required — otherwise the browser's own tooltip validation fires first and the zod message never shows.

- [ ] **Step 5: States, confirm dialog, copy**

`src/components/states/*`: each is a small presentational component with a `role`: `LoadingState` renders `<div role="status" aria-live="polite">` with a `Skeleton` and the visually-hidden `label`; `EmptyState` renders a heading, the description, and the `action` node; `ErrorState` renders `role="alert"`, the `ApiError.message` (or the generic copy for non-API errors) and a "Try again" button calling `onRetry`; `Banner` renders shadcn `Alert` with `role="alert"` for `error`, `role="status"` otherwise.

`src/components/confirm-dialog.tsx` wraps shadcn `Dialog`: title, description that interpolates `target` inside `<strong>`, Cancel and a destructive confirm button (`variant="destructive"` when `destructive`), `onConfirm` awaited with a pending state. Test (`test/confirm-dialog.test.tsx`): opening shows the target text verbatim; Cancel closes without calling `onConfirm`; confirm calls it once.

`src/lib/copy.ts`:

```ts
export const copy = {
  signIn: 'Sign in',
  somethingWentWrong: 'Something went wrong. Try again in a moment.',
  tryAgain: 'Try again',
  noTranslationYet: (locale: string) => `This document has no ${locale} translation yet.`,
  inheritedFrom: (locale: string) => `Inherited from ${locale}`,
  unpublishedChanges: 'Unpublished changes',
  secretShownOnce:
    'Copy this secret now. It is shown once and cannot be retrieved again — revoke the key and mint a new one if you lose it.',
} as const
```

- [ ] **Step 6: Run and commit**

Run: `npm test -w apps/dashboard`
Expected: field 3, api-form 4, states 4, confirm-dialog 3 — all pass.

```bash
git add -A
git commit -m "feat(dashboard): add the form contract, screen states and confirm dialog"
```

---

## Task 4: Session, login, register, and the auth guard

**Files:**
- Create: `src/api/hooks/auth.ts`, `src/routes/login.tsx`, `src/routes/register.tsx`, `src/routes/_app.tsx`
- Modify: `test/render.tsx` (router support), `src/routes/index.tsx` → move under `_app/`
- Test: `test/routes/login.test.tsx`, `test/routes/register.test.tsx`, `test/routes/auth-guard.test.tsx`

**Interfaces:**
- Consumes: `api`, `qk`, `useApiForm`, `Field`, `ApiForm`, msw handlers.
- Produces:
  - `meQuery()` — `queryOptions({ queryKey: qk.me(), queryFn })` returning `UserView`; throws `ApiError(401)` when signed out.
  - `useMe()`, `useLogin()`, `useRegister()`, `useLogout()` (mutations invalidate `qk.me()`; logout clears the whole cache).
  - Route `_app` with `beforeLoad` that `ensureQueryData(meQuery())` and on 401 throws `redirect({ to: '/login', search: { redirect: location.href } })`.
  - `renderRoute(path, { router })` in `test/render.tsx` — builds a router from the real `routeTree` over a memory history at `path` and renders it with providers.

- [ ] **Step 1: Router-aware test renderer**

`test/render.tsx` gains:

```tsx
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { routeTree } from '@/routeTree.gen'

export async function renderRoute(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createRouter({
    routeTree,
    context: { queryClient },
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await router.load()
  return { router, queryClient, ...utils }
}
```

- [ ] **Step 2: Write the failing login test**

`test/routes/login.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'

describe('/login', () => {
  it('signs in and lands on the project list', async () => {
    const { router } = await renderRoute('/login')
    await userEvent.type(screen.getByLabelText('Email'), 'igor@example.com')
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
  })

  it('shows the API message as a banner when the credentials are wrong', async () => {
    await renderRoute('/login')
    await userEvent.type(screen.getByLabelText('Email'), 'igor@example.com')
    await userEvent.type(screen.getByLabelText('Password'), 'wrong password here')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByTestId('form-banner')).toHaveTextContent(/do not match/)
  })

  it('returns to the page the user was sent from', async () => {
    const { router } = await renderRoute('/login?redirect=%2Fp%2Facme%2Fdocs')
    await userEvent.type(screen.getByLabelText('Email'), 'igor@example.com')
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/p/acme/docs'))
  })
})
```

- [ ] **Step 3: Run to verify failure, then implement auth hooks and routes**

`src/api/hooks/auth.ts`:

```ts
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'

export const meQuery = () =>
  queryOptions({
    queryKey: qk.me(),
    queryFn: async () => (await api.GET('/api/v1/auth/me')).data!,
    staleTime: 60_000,
  })

export const useMe = () => useQuery(meQuery())

export function useLogin() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (body: { email: string; password: string }) =>
      (await api.POST('/api/v1/auth/login', { body })).data!,
    onSuccess: (user) => qc.setQueryData(qk.me(), user),
  })
}

export function useRegister() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (body: { email: string; password: string; name: string }) =>
      (await api.POST('/api/v1/auth/register', { body })).data!,
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.me() }),
  })
}

export function useLogout() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      await api.POST('/api/v1/auth/logout')
    },
    onSuccess: () => qc.clear(),
  })
}
```

`src/routes/login.tsx`:

```tsx
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { zodValidator } from '@tanstack/zod-adapter'
import { useLogin } from '@/api/hooks/auth'
import { useApiForm } from '@/components/form/use-api-form'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'

const search = z.object({ redirect: z.string().optional() })
const schema = z.object({
  email: z.string().min(1, 'Enter your email address.'),
  password: z.string().min(1, 'Enter your password.'),
})

export const Route = createFileRoute('/login')({
  validateSearch: zodValidator(search),
  component: LoginPage,
})

function LoginPage() {
  const { redirect } = Route.useSearch()
  const navigate = useNavigate()
  const login = useLogin()
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { email: '', password: '' },
    mutate: (v) => login.mutateAsync(v),
    onSuccess: () => navigate({ to: redirect ?? '/' }),
  })
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 p-6">
      <h1 className="text-2xl font-semibold">{copy.signIn}</h1>
      <ApiForm form={form} onSubmit={submit} banner={banner}>
        <Field control={form.control} name="email" label="Email">{(f) => <Input type="email" autoComplete="email" {...f} />}</Field>
        <Field control={form.control} name="password" label="Password">
          {(f) => <Input type="password" autoComplete="current-password" {...f} />}
        </Field>
        <Button type="submit" disabled={pending} className="w-full">{copy.signIn}</Button>
      </ApiForm>
      <p className="text-sm text-muted-foreground">
        No account yet? <a className="underline" href="/register">Create one</a>
      </p>
    </main>
  )
}
```

`register.tsx` is the same shape with `name`, `email`, `password` (`min(12, 'Use at least 12 characters.')`) and `useRegister`, navigating to `/login` on success with a `?registered=1` search flag that the login page renders as an info banner ("Account created — sign in to continue.").

`src/routes/_app.tsx` — the guard layout:

```tsx
import { createFileRoute, Outlet, redirect } from '@tanstack/react-router'
import { isApiError } from '@/api/errors'
import { meQuery } from '@/api/hooks/auth'

export const Route = createFileRoute('/_app')({
  beforeLoad: async ({ context, location }) => {
    try {
      const me = await context.queryClient.ensureQueryData(meQuery())
      return { me }
    } catch (err) {
      if (isApiError(err) && err.status === 401) {
        throw redirect({ to: '/login', search: { redirect: location.href } })
      }
      throw err
    }
  },
  component: () => <Outlet />,
})
```

Move the placeholder index to `src/routes/_app/index.tsx` (`/` is now guarded). Task 5 fills it.

- [ ] **Step 4: Auth-guard test**

`test/routes/auth-guard.test.tsx`: with `state.me = null`, `renderRoute('/')` ends at `/login?redirect=%2F`; with a signed-in fixture, `renderRoute('/')` stays at `/`.

- [ ] **Step 5: Run and commit**

Run: `npm test -w apps/dashboard`
Expected: login 3, register 2, auth-guard 2 pass.

```bash
git add -A
git commit -m "feat(dashboard): add login, registration and the session guard"
```

---

## Task 5: App shell, project list, create project, environment switcher

**Files:**
- Create: `src/api/hooks/projects.ts`, `src/api/hooks/environments.ts`, `src/components/shell/app-shell.tsx`, `sidebar.tsx`, `top-bar.tsx`, `breadcrumb.tsx`, `env-switcher.tsx`, `src/routes/_app/index.tsx`, `src/routes/_app/projects.new.tsx`, `src/routes/_app/p.$project.tsx`, `src/routes/_app/p.$project/index.tsx`
- Test: `test/routes/projects.test.tsx`, `test/shell/env-switcher.test.tsx`

**Interfaces:**
- Produces:
  - `projectsQuery()`, `projectQuery(slug)`, `environmentsQuery(slug)`; `useCreateProject()`, `useUpdateProject(slug)`, `useCreateEnvironment(slug)`.
  - Route `/_app/p/$project` with `validateSearch` `{ env?: string }` and `loaderDeps: ({ search }) => ({ env: search.env })`; loader ensures project + environments; **`env` resolves to the `isDefault` environment when absent**; the resolved environment is exposed through `Route.useLoaderData()` as `{ project, environments, env }`. Child routes read it with `getRouteApi('/_app/p/$project')`.
  - `<AppShell project environments env>` renders sidebar (project name, `EnvSwitcher`, slot for the tree) and `TopBar` (breadcrumb slot, actions slot) around `<Outlet />`; `TopBar` exposes `TopBarActions` via a small context so the editor route can mount Save/Publish into it (spec §9.2: document actions live in the top bar and nowhere else).
  - `EnvSwitcher` changes only the `env` search param (`navigate({ search: (s) => ({ ...s, env }) })`), preserving the path — so switching environments on `/p/acme/docs/landing/hero` stays on that document.

- [ ] **Step 1: Write the failing tests**

`test/routes/projects.test.tsx`:

```tsx
describe('project list', () => {
  it('shows the empty state with a create action when there are no projects', async () => {
    state.projects = []
    await renderRoute('/')
    expect(await screen.findByRole('heading', { name: 'No projects yet' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Create a project' })).toHaveAttribute('href', '/projects/new')
  })

  it('lists projects and links to their documents', async () => {
    await renderRoute('/')
    expect(await screen.findByRole('link', { name: /Acme/ })).toHaveAttribute('href', '/p/acme')
  })

  it('shows the loading state first', async () => {
    const p = renderRoute('/')
    expect(screen.getByRole('status', { name: 'Loading projects' })).toBeInTheDocument()
    await p
  })

  it('creates a project and attaches a duplicate-slug error to the slug field', async () => {
    const { router } = await renderRoute('/projects/new')
    await userEvent.type(screen.getByLabelText('Name'), 'Acme')
    await userEvent.type(screen.getByLabelText('Slug'), 'acme')          // fixture already has 'acme'
    await userEvent.type(screen.getByLabelText('Default locale'), 'en')
    await userEvent.type(screen.getByLabelText('Locales'), 'en, de')
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))
    await waitFor(() => expect(screen.getByLabelText('Slug')).toHaveAccessibleDescription(/already taken/))
    await userEvent.clear(screen.getByLabelText('Slug'))
    await userEvent.type(screen.getByLabelText('Slug'), 'acme-2')
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/p/acme-2/docs'))
  })
})
```

`test/shell/env-switcher.test.tsx`: rendering `/p/acme/docs?env=main` and choosing "Staging" navigates to `/p/acme/docs?env=staging` (path unchanged); rendering `/p/acme/docs` with no `env` shows the default environment selected.

- [ ] **Step 2: Run to verify failure, then implement**

`src/api/hooks/projects.ts` — `queryOptions` for list/get, mutations for create/update that invalidate `qk.projects()` and `qk.project(slug)`; `environments.ts` likewise. The project shell route:

```tsx
export const Route = createFileRoute('/_app/p/$project')({
  validateSearch: zodValidator(z.object({ env: z.string().optional() })),
  loaderDeps: ({ search }) => ({ env: search.env }),
  loader: async ({ context, params, deps }) => {
    const [project, environments] = await Promise.all([
      context.queryClient.ensureQueryData(projectQuery(params.project)),
      context.queryClient.ensureQueryData(environmentsQuery(params.project)),
    ])
    const env =
      environments.find((e) => e.key === deps.env) ??
      environments.find((e) => e.isDefault) ??
      environments[0]
    if (!env) throw notFound()
    return { project, environments, env }
  },
  errorComponent: ProjectError,
  notFoundComponent: () => <ErrorState error={new ApiError(404, 'not_found', 'This project does not exist, or you are not a member of it.', {})} />,
  component: ProjectLayout,
})
```

`ProjectLayout` renders `<AppShell project environments env><Outlet /></AppShell>`. `p.$project/index.tsx` redirects to `/p/$project/docs` preserving search. The create-project form's `locales` field is a single text input parsed as a comma-separated list by a zod `transform` (`'en, de'` → `['en', 'de']`), with `defaultLocale` validated against it client-side (`refine` with the message the API uses: "must be one of the locales").

`AppShell` layout: `grid grid-cols-[280px_1fr] h-screen`; sidebar `border-r overflow-y-auto`; main column `grid grid-rows-[56px_1fr]`; top bar `border-b flex items-center gap-4 px-4`; content `overflow-auto p-6`. Focus rings come from shadcn's tokens (`focus-visible:ring-2`); do not remove them.

- [ ] **Step 3: Run and commit**

Run: `npm test -w apps/dashboard`
Expected: projects 4, env-switcher 2 pass.

```bash
git add -A
git commit -m "feat(dashboard): add the app shell, project list and environment switcher"
```

---

## Task 6: Document tree — list, create, rename, delete

**Files:**
- Create: `src/api/hooks/documents.ts`, `src/lib/tree.ts`, `src/components/docs/tree.tsx`, `tree-node.tsx`, `new-document-dialog.tsx`, `rename-dialog.tsx`, `src/routes/_app/p.$project/docs.tsx`
- Test: `test/lib/tree.test.ts`, `test/docs/tree.test.tsx`, `test/docs/new-document.test.tsx`, `test/docs/rename.test.tsx`

**Interfaces:**
- Consumes: `documents.list` (paginated by `nextCursor`), `documents.get` for `_index`, `documents.put`, `documents.delete`.
- Produces:
  - `documentsQuery(slug, env, { prefix, locale })` — an `infiniteQuery` following `nextCursor` until exhausted; the tree needs the whole subtree under `prefix`, so `useAllDocuments()` drains all pages.
  - `buildTree(items: DocumentView[], prefix: string): { folders: { path, name, count }[], documents: DocumentView[] }` — one level: direct children of `prefix`, folders derived from the next key segment, documents deduplicated by key (locale sets collapsed; carries `locales: string[]`).
  - `folderMeta(slug, env, path)` — reads `<path>_index` in the project default locale (404 → null) for `title`, `order`, `defaultType`.
  - `<DocumentTree>` renders folders first (sorted by `_index.order` then name) then documents (sorted by `order` then key); each node is a `<Link>`; folders expand in place by navigating `?prefix=`; keyboard: arrow keys move, Enter opens (a `role="tree"` with `role="treeitem"` and `aria-expanded`).
  - `NewDocumentDialog` — fields: key (validated with the API key grammar, `_index` allowed only as the final segment), type (`json|md|text`, defaulting to the folder's `defaultType`), locale (project locales, default locale preselected); creates via `PUT` with an empty body of the right shape (`{}` / `''`) and navigates to the editor.
  - `RenameDialog` — **rename is implemented as copy + delete** because the API has no rename: for each locale of the document, `GET` old → `PUT` new key with the same `type/content/title/order/tags/searchable` and `message: 'Renamed from <old>'` → `DELETE` old. The dialog says so: "Renaming creates **new-key** with the current content of every locale and deletes **old-key**. Version history stays with the old key and is not carried over." A failure mid-way leaves both keys; the dialog reports which locales were moved.

- [ ] **Step 1: Write the failing pure test**

`test/lib/tree.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { buildTree } from '@/lib/tree'
import { fx } from '../msw/fixtures'

const d = (key: string, locale = 'en', order = 0) => fx.documentView({ key, locale, order })

describe('buildTree', () => {
  it('derives one level of folders and documents under a prefix', () => {
    const { folders, documents } = buildTree(
      [d('docs/intro'), d('docs/guides/a'), d('docs/guides/b'), d('landing/hero')],
      'docs/',
    )
    expect(folders).toEqual([{ path: 'docs/guides/', name: 'guides', count: 2 }])
    expect(documents.map((x) => x.key)).toEqual(['docs/intro'])
  })

  it('collapses locale sets into one document carrying its locales', () => {
    const { documents } = buildTree([d('landing/hero', 'en'), d('landing/hero', 'de')], 'landing/')
    expect(documents).toHaveLength(1)
    expect(documents[0].locales).toEqual(['de', 'en'])
  })

  it('sorts documents by order then key', () => {
    const { documents } = buildTree([d('a/z', 'en', 0), d('a/y', 'en', 1), d('a/x', 'en', 0)], 'a/')
    expect(documents.map((x) => x.key)).toEqual(['a/x', 'a/z', 'a/y'])
  })

  it('ignores _index documents as items', () => {
    const { documents } = buildTree([d('docs/_index'), d('docs/intro')], 'docs/')
    expect(documents.map((x) => x.key)).toEqual(['docs/intro'])
  })
})
```

- [ ] **Step 2: Run to verify failure, then implement `tree.ts`**

```ts
import type { components } from '@/api/schema'
type DocumentView = components['schemas']['DocumentView']

export interface TreeFolder { path: string; name: string; count: number }
export interface TreeDocument extends DocumentView { locales: string[] }

export function buildTree(items: DocumentView[], prefix: string) {
  const folders = new Map<string, TreeFolder>()
  const docs = new Map<string, TreeDocument>()
  for (const item of items) {
    if (!item.key.startsWith(prefix)) continue
    const rest = item.key.slice(prefix.length)
    const slash = rest.indexOf('/')
    if (slash >= 0) {
      const name = rest.slice(0, slash)
      const path = `${prefix}${name}/`
      const f = folders.get(path) ?? { path, name, count: 0 }
      f.count += 1
      folders.set(path, f)
      continue
    }
    if (rest === '_index') continue
    const existing = docs.get(item.key)
    if (existing) {
      existing.locales = [...existing.locales, item.locale].sort()
    } else {
      docs.set(item.key, { ...item, locales: [item.locale] })
    }
  }
  return {
    folders: [...folders.values()].sort((a, b) => a.name.localeCompare(b.name)),
    documents: [...docs.values()].sort((a, b) => a.order - b.order || a.key.localeCompare(b.key)),
  }
}
```

Folder ordering by `_index.order` is applied in the component after `folderMeta` resolves (the pure function has no I/O).

- [ ] **Step 3: Tree route and component tests**

`test/docs/tree.test.tsx`: with fixtures `docs/_index` (`{ title: 'Documentation', order: 1 }`), `docs/intro`, `docs/guides/a`, `landing/hero`: rendering `/p/acme/docs` shows top-level folders "Documentation" and "landing" and no documents; clicking "Documentation" navigates to `?prefix=docs%2F` and shows "intro" and folder "guides"; the empty state for an empty project says "No documents yet" with a "New document" button; loading state `role="status"`; a 403 folder policy on create shows a banner in the dialog.

`test/docs/new-document.test.tsx`: opens the dialog, key `docs/getting-started`, type defaults to `md` because `docs/_index.defaultType === 'md'`; submit → `PUT` with `{ type: 'md', content: '' }` and navigation to `/p/acme/docs/docs/getting-started?locale=en`; an invalid key (`Docs/X`) shows the grammar error under the key input.

`test/docs/rename.test.tsx`: renaming `landing/hero` (en + de) to `landing/hero-2` issues 2×GET, 2×PUT, 2×DELETE in that order per locale, and the dialog body contains both keys verbatim.

- [ ] **Step 4: Implement hooks, route, components**

`documents.ts` hooks: `useAllDocuments(slug, env, prefix)` (`useInfiniteQuery` + `useEffect` that calls `fetchNextPage` while `hasNextPage`), `useDocument(slug, env, key, locale)`, `useFolderMeta(slug, env, path)`, `usePutDocument(slug, env)`, `useDeleteDocument(slug, env)` — mutations invalidate `qk.documents(slug, env, {})` by prefix (`invalidateQueries({ queryKey: ['documents', slug, env] })`) and the affected `qk.document`.

`docs.tsx` route: `validateSearch` `{ prefix: z.string().default('') }` (must be `''` or end with `/`); renders the tree in the sidebar slot (`AppShell` exposes a `SidebarSlot` context like the top bar) and, in the content area when no document is open, the folder's own empty/populated summary: "**n** documents in `<prefix>`" with a "New document" button and the `_index` description if any.

- [ ] **Step 5: Run and commit**

Run: `npm test -w apps/dashboard`
Expected: tree (pure) 4, tree 5, new-document 3, rename 2 pass.

```bash
git add -A
git commit -m "feat(dashboard): add the document tree with create, rename and delete"
```

---

## Task 7: Editors — JSON, Markdown, text — and the metadata form

**Files:**
- Create: `src/components/editor/json-editor.tsx`, `markdown-editor.tsx`, `text-editor.tsx`, `editor-toolbar.tsx`, `metadata-form.tsx`, `unsaved-guard.tsx`, `src/routes/_app/p.$project/docs.$.tsx`
- Test: `test/editor/json-editor.test.tsx`, `test/editor/markdown-editor.test.tsx`, `test/editor/metadata-form.test.tsx`, `test/routes/document.test.tsx`

**Interfaces:**
- Consumes: `useDocument`, `usePutDocument`, `TopBarActions`, `Field`, `useApiForm`.
- Produces:
  - `<JsonEditor value onChange onValidity />` — CodeMirror with `json()` language and a linter that reports `JSON.parse` errors at the failing offset; `onValidity(valid: boolean, parsed?: unknown)`; toolbar button "Pretty-print" reformats with 2-space indent when valid.
  - `<MarkdownEditor value onChange />` — split view: CodeMirror `markdown()` left, `react-markdown` + `remark-gfm` preview right, with a "Preview" toggle for narrow widths (≤1024px collapses to tabs).
  - `<TextEditor value onChange />` — a plain `Textarea` with monospace font.
  - `<MetadataForm document onSave />` — `title`, `order`, `tags` (comma-separated → array, lowercase slugs), `searchable` as a three-way select (`Inherit (currently on/off from folder)`, `On`, `Off`) mapping to `null|true|false`, `message` ("Describe this change (optional)").
  - Route `/_app/p/$project/docs/$` — `$` is the splat = document key; `validateSearch` `{ locale?: string, version?: number }`; loads the document; mounts **Save** and **Publish** (Task 9) into `TopBarActions`; Save is disabled until the content is valid and dirty; `Ctrl/Cmd+S` saves.
  - `useUnsavedGuard(dirty)` — blocks in-app navigation with a `ConfirmDialog` ("Leave without saving? Your changes to **key** will be lost.") via `useBlocker`, and sets `beforeunload` for tab close.

- [ ] **Step 1: Write the failing JSON editor test**

`test/editor/json-editor.test.tsx`:

```tsx
describe('JsonEditor', () => {
  it('reports invalid JSON and blocks pretty-print', async () => {
    const onValidity = vi.fn()
    render(<JsonEditor value='{"a": 1,' onChange={() => {}} onValidity={onValidity} />)
    await waitFor(() => expect(onValidity).toHaveBeenLastCalledWith(false, undefined))
    expect(screen.getByRole('button', { name: 'Pretty-print' })).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent(/Unexpected end|Expected/)
  })

  it('pretty-prints valid JSON with two-space indentation', async () => {
    const onChange = vi.fn()
    render(<JsonEditor value='{"a":1,"b":[1,2]}' onChange={onChange} onValidity={() => {}} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Pretty-print' }))
    expect(onChange).toHaveBeenCalledWith('{\n  "a": 1,\n  "b": [\n    1,\n    2\n  ]\n}')
  })
})
```

jsdom has no layout, so CodeMirror renders but does not measure; that is fine for these assertions. If `@uiw/react-codemirror` throws on missing `getClientRects` in jsdom, add the two-line stub to `test/setup.ts` (`Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as never`).

- [ ] **Step 2: Implement the editors**

`json-editor.tsx`:

```tsx
import CodeMirror from '@uiw/react-codemirror'
import { json } from '@codemirror/lang-json'
import { linter, type Diagnostic } from '@codemirror/lint'
import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'

function parse(text: string): { ok: true; value: unknown } | { ok: false; message: string; pos: number } {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch (e) {
    const message = (e as Error).message
    const m = /position (\d+)/.exec(message)
    return { ok: false, message, pos: m ? Number(m[1]) : 0 }
  }
}

export function JsonEditor({ value, onChange, onValidity }: {
  value: string
  onChange: (v: string) => void
  onValidity: (valid: boolean, parsed?: unknown) => void
}) {
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const r = parse(value)
    setError(r.ok ? null : r.message)
    onValidity(r.ok, r.ok ? r.value : undefined)
  }, [value, onValidity])

  const jsonLinter = useMemo(
    () =>
      linter((view) => {
        const r = parse(view.state.doc.toString())
        if (r.ok) return []
        const d: Diagnostic = { from: r.pos, to: r.pos, severity: 'error', message: r.message }
        return [d]
      }),
    [],
  )

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={error !== null}
          onClick={() => onChange(JSON.stringify(JSON.parse(value), null, 2))}
        >
          Pretty-print
        </Button>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      </div>
      <CodeMirror value={value} onChange={onChange} extensions={[json(), jsonLinter]} height="100%" />
    </div>
  )
}
```

`markdown-editor.tsx` uses `markdown()` from `@codemirror/lang-markdown` and renders `<ReactMarkdown remarkPlugins={[remarkGfm]}>{value}</ReactMarkdown>` in a `prose` container; preview toggles with a shadcn `Tabs` below 1024px (`useMediaQuery('(max-width: 1024px)')`, a 10-line hook in `src/lib/use-media-query.ts`).

- [ ] **Step 3: Metadata form and the document route**

`metadata-form.tsx` uses `useApiForm` with schema `{ title: z.string().max(200).nullable(), order: z.coerce.number().int(), tags: z.string().transform(split), searchable: z.enum(['inherit','on','off']), message: z.string().max(500).optional() }`; the `searchable` select's "Inherit" label reads `Inherit (currently ${doc.searchable ? 'on' : 'off'} from folder)` when `searchableSource === 'folder'`.

`docs.$.tsx` route:

```tsx
export const Route = createFileRoute('/_app/p/$project/docs/$')({
  validateSearch: zodValidator(z.object({ locale: z.string().optional(), version: z.number().int().optional() })),
  loaderDeps: ({ search }) => ({ locale: search.locale }),
  loader: async ({ context, params, deps }) => {
    const shell = await context.queryClient.ensureQueryData(projectQuery(params.project))
    const locale = deps.locale ?? shell.defaultLocale
    return { key: params._splat!, locale }
  },
  component: DocumentPage,
})
```

`DocumentPage` reads `{ project, env }` via `getRouteApi('/_app/p/$project').useLoaderData()`, calls `useDocument(project.slug, env.key, key, locale)`; on 404 for a non-default locale it renders the **not-yet-translated** state (Task 8), on 404 for the default locale the `ErrorState`; keeps a local `draft` string (JSON is edited as text, parsed on save), `valid`, `dirty = draft !== serialise(doc.content)`; mounts into `TopBarActions`: `<Button onClick={save} disabled={!dirty || !valid || saving}>Save</Button>`; `save` calls `usePutDocument` with `{ type, content: type === 'json' ? parsed : draft, ...metadata, message }`; a 409 shows a banner "Someone else saved this document — reload to see their version, then reapply your change." with a Reload button that refetches; success shows a `Banner tone="success"` for 3 s and resets `dirty`.

- [ ] **Step 4: Route test**

`test/routes/document.test.tsx`: renders `/p/acme/docs/landing/hero?locale=en`; the JSON editor shows the fixture content; editing to invalid JSON disables Save and shows the parse error; fixing it and clicking Save issues `PUT` with parsed content and the body's `version` bumps to 2 in the top bar ("v2"); a 409 from the handler renders the conflict banner; navigating away while dirty opens the leave-confirmation naming `landing/hero`.

- [ ] **Step 5: Run and commit**

Run: `npm test -w apps/dashboard`
Expected: json-editor 2, markdown-editor 2 (renders preview HTML for `# Title`; toggles at narrow width), metadata-form 3, document 5 pass.

```bash
git add -A
git commit -m "feat(dashboard): add json, markdown and text editors with metadata and save"
```

---

## Task 8: Locale switcher and fallback marking

**Files:**
- Create: `src/lib/fallback.ts`, `src/components/shell/locale-switcher.tsx`, `src/components/editor/fallback-badge.tsx`
- Modify: `src/routes/_app/p.$project/docs.$.tsx`
- Test: `test/lib/fallback.test.ts`, `test/routes/document-locale.test.tsx`

**Interfaces:**
- Produces:
  - `fallbackPaths(defaultContent: unknown, localeContent: unknown): string[]` — dotted paths present in the default locale's JSON and **absent** from the requested locale's; `null` and `''` count as present; arrays are compared wholesale (a missing array is one path, never its elements). This is the draft-side twin of the API's `_meta.fallbacks` (spec §4.9) — the management API returns raw per-locale drafts, and the dashboard needs to mark inheritance on drafts, which the delivery resolver cannot see.
  - `LocaleSwitcher` — a select in the top bar over `project.locales`, changing only the `locale` search param; each option shows a check when that locale has a document (from the tree's collapsed `locales`), and "(not translated)" when it does not.
  - `<FallbackBadge locale />` — an icon (`lucide-react` `ArrowDownToLine`) **and** the text `Inherited from en` (§9.4: never colour alone), with a tooltip explaining "This field has no de value; readers get the en value until you add one."
  - In the JSON editor, inherited paths are listed in a panel beside the editor ("3 fields inherited from en: `cta`, `hero.subtitle`, …") — each a button that inserts the path with the default-locale value into the draft so the editor can translate it. Markdown/text documents show a single whole-document badge when the locale document does not exist.
  - The **not-yet-translated** state: when `GET` for a non-default locale is 404, the page shows `copy.noTranslationYet('de')`, the default-locale content read-only, and a "Start de translation from en" button that creates the locale document by `PUT` with the default locale's content (JSON) or empty (md/text — copying prose would look translated when it is not).

- [ ] **Step 1: Write the failing pure test**

`test/lib/fallback.test.ts`:

```ts
describe('fallbackPaths', () => {
  it('lists fields the locale lacks, dotted', () => {
    expect(fallbackPaths({ title: 'A', hero: { sub: 'B', cta: 'C' } }, { title: 'X', hero: { sub: 'Y' } }))
      .toEqual(['hero.cta'])
  })
  it('treats null and empty string as present', () => {
    expect(fallbackPaths({ a: 'x', b: 'y' }, { a: null, b: '' })).toEqual([])
  })
  it('treats a missing array as one path', () => {
    expect(fallbackPaths({ items: [1, 2] }, {})).toEqual(['items'])
  })
  it('returns every path when the locale content is empty', () => {
    expect(fallbackPaths({ a: 1, b: { c: 2 } }, {})).toEqual(['a', 'b'])
  })
  it('returns nothing for non-object content', () => {
    expect(fallbackPaths('# md', '# de')).toEqual([])
  })
})
```

- [ ] **Step 2: Implement `fallback.ts`**

```ts
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

export function fallbackPaths(base: unknown, override: unknown, path = ''): string[] {
  if (!isObj(base) || !isObj(override)) return []
  const out: string[] = []
  for (const key of Object.keys(base)) {
    const p = path ? `${path}.${key}` : key
    if (!Object.hasOwn(override, key)) {
      out.push(p)
      continue
    }
    if (isObj(base[key]) && isObj(override[key])) out.push(...fallbackPaths(base[key], override[key], p))
  }
  return out
}
```

Note the deliberate difference from a merge: an object present in both is recursed, so `b: {}` in the locale yields `b.c`, while a wholly absent `b` yields `b` — the panel lists exactly what the API's resolver would fall back on.

- [ ] **Step 3: Route test for the locale flow**

`test/routes/document-locale.test.tsx`: fixtures `landing/hero` en `{ title, cta, hero: { sub, alt } }` and de `{ title, hero: { sub } }`; rendering `?locale=de` shows the inherited panel with `cta` and `hero.alt` and two `FallbackBadge`s containing the text "Inherited from en"; clicking `cta` inserts it into the draft and the panel drops to one; switching the locale select to `uk` (no document) shows "This document has no uk translation yet." and the start-translation button; clicking it issues `PUT …?locale=uk` with the en content and navigates to `?locale=uk`.

- [ ] **Step 4: Run and commit**

Run: `npm test -w apps/dashboard`
Expected: fallback 5, document-locale 4 pass.

```bash
git add -A
git commit -m "feat(dashboard): add the locale switcher and fallback marking"
```

---

## Task 9: Versions, publish, unpublish

**Files:**
- Create: `src/api/hooks/publishing.ts`, `src/components/versions/version-list.tsx`, `version-viewer.tsx`, `publish-controls.tsx`
- Modify: `src/routes/_app/p.$project/docs.$.tsx`
- Test: `test/versions/publish-controls.test.tsx`, `test/routes/document-versions.test.tsx`

**Interfaces:**
- Consumes: `documents.versions`, `publishing.publish`, `publishing.unpublish`.
- Produces:
  - `versionsQuery(slug, env, key, locale)`; `usePublish(slug, env)`, `useUnpublish(slug, env)` — both invalidate the document and versions queries.
  - `<PublishControls document onPublish onUnpublish />` in the top bar: a status pill — **Draft** (never published), **Published v3** (`publishedVersion === version`), **Published v2 · unpublished changes** (`publishedVersion !== version`, with the `copy.unpublishedChanges` text and an icon) — plus **Publish** (disabled while dirty: "Save first") and, via a dropdown, **Unpublish** behind a `ConfirmDialog` naming the key ("Unpublish **landing/hero** (de)? Readers will get the en version, or a 404 if there is none.").
  - `<VersionList>` in a right-hand `Sheet` opened from a "History" top-bar button: newest first, each row `v{number}`, relative time, `createdBy` rendered as "you"/"key qk_…"/"user …", `message`, a **Published** badge on the row where `publishedAt` is set and `unpublishedAt` is null, and "View" → `?version=n`.
  - `<VersionViewer version onRestore />` — read-only editor of `version.content` with a banner "Viewing v2 — the current draft is v4" and **Restore as new draft**, which `PUT`s that content with `message: 'Restored v2'` (versions are immutable; restore appends).

- [ ] **Step 1: Write the failing controls test**

`test/versions/publish-controls.test.tsx`:

```tsx
describe('PublishControls', () => {
  it('shows Draft for a never-published document', () => {
    render(<PublishControls document={fx.documentView({ version: 1, publishedVersion: null })} dirty={false} onPublish={vi.fn()} onUnpublish={vi.fn()} />)
    expect(screen.getByText('Draft')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Unpublish' })).toBeNull()
  })
  it('flags unpublished changes with text, not only colour', () => {
    render(<PublishControls document={fx.documentView({ version: 4, publishedVersion: 2 })} dirty={false} onPublish={vi.fn()} onUnpublish={vi.fn()} />)
    expect(screen.getByText(/Published v2/)).toBeInTheDocument()
    expect(screen.getByText('Unpublished changes')).toBeInTheDocument()
  })
  it('disables Publish while there are unsaved edits', () => {
    render(<PublishControls document={fx.documentView()} dirty onPublish={vi.fn()} onUnpublish={vi.fn()} />)
    const b = screen.getByRole('button', { name: 'Publish' })
    expect(b).toBeDisabled()
    expect(b).toHaveAccessibleDescription('Save first')
  })
})
```

- [ ] **Step 2: Implement, then the route test**

`publishing.ts`:

```ts
export function usePublish(slug: string, env: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (documents: { key: string; locale?: string }[]) =>
      (await api.POST('/api/v1/projects/{project}/envs/{env}/publish', {
        params: { path: { project: slug, env } },
        body: { documents },
      })).data!,
    onSuccess: (_r, docs) => {
      for (const d of docs) {
        qc.invalidateQueries({ queryKey: ['document', slug, env, d.key] })
        qc.invalidateQueries({ queryKey: ['versions', slug, env, d.key] })
      }
      qc.invalidateQueries({ queryKey: ['documents', slug, env] })
    },
  })
}
```

`test/routes/document-versions.test.tsx`: publish from the top bar → `POST publish` with `[{ key, locale }]` and the pill becomes "Published v1"; editing + saving → "Published v1 · Unpublished changes"; History sheet lists v2 (no badge) and v1 (Published); `?version=1` shows the viewer banner and Restore → `PUT` with v1's content and `message: 'Restored v1'`; Unpublish confirms with the key in the dialog and the pill returns to "Draft" (fixture clears `publishedVersion`).

- [ ] **Step 3: Run and commit**

Run: `npm test -w apps/dashboard`
Expected: publish-controls 3, document-versions 5 pass.

```bash
git add -A
git commit -m "feat(dashboard): add version history, publish and unpublish"
```

---

## Task 10: Settings — project, environments, keys, members

**Files:**
- Create: `src/api/hooks/keys.ts`, `src/api/hooks/members.ts`, `src/components/settings/project-form.tsx`, `environments-panel.tsx`, `keys-panel.tsx`, `new-key-dialog.tsx`, `secret-reveal.tsx`, `members-panel.tsx`, `src/routes/_app/p.$project/settings.tsx`, `settings/index.tsx`, `settings/environments.tsx`, `settings/keys.tsx`, `settings/members.tsx`
- Test: `test/settings/keys.test.tsx`, `test/settings/members.test.tsx`, `test/settings/project.test.tsx`

**Interfaces:**
- Produces:
  - `useKeys(slug)`, `useCreateKey(slug)`, `useRevokeKey(slug)`; `useMembers(slug)`, `useAddMember(slug)`, `useRemoveMember(slug)`.
  - Settings layout with shadcn `Tabs` as links (`/settings`, `/settings/environments`, `/settings/keys`, `/settings/members`); non-owners see the tabs but owner-only actions are hidden and the API's 403 (if reached) renders as a banner.
  - `ProjectForm` — name, default locale, locales (comma list) with the client-side rule that the default must be in the list; a locale removal that would drop the default is refused before submit with the API's own wording.
  - `EnvironmentsPanel` — list with the default badge; create dialog (`key`, `name`).
  - `KeysPanel` — table (name, kind, scopes, env, last used, created, revoked); **New key** dialog with `kind` radio that toggles: `delivery` shows an `env` select and fixes scopes to `content:read`; `cli` shows the three scope checkboxes and no env; optional `expiresAt` date; on success the dialog becomes `SecretReveal`.
  - `SecretReveal` — the secret in a read-only input with a **Copy** button (`navigator.clipboard.writeText`), the `copy.secretShownOnce` warning in a `Banner tone="info"` with `role="status"`, and the only close action labelled "I have copied the secret" — the highest-stakes copy in the dashboard (spec §9.1 notes).
  - Revoke behind `ConfirmDialog` naming the key's name and `keyId`.
  - `MembersPanel` — list (name, email, role); add by email + role (owner only); remove behind a confirm naming the person; the last-owner 422 lands on `userId`'s field error → since there is no input for it, it surfaces as the banner via `useApiForm`'s orphan rule — assert that.

- [ ] **Step 1: Write the failing keys test**

`test/settings/keys.test.tsx`:

```tsx
describe('/settings/keys', () => {
  it('mints a delivery key and shows the secret once with the warning', async () => {
    await renderRoute('/p/acme/settings/keys')
    await userEvent.click(await screen.findByRole('button', { name: 'New key' }))
    await userEvent.type(screen.getByLabelText('Name'), 'Website')
    await userEvent.click(screen.getByRole('radio', { name: 'Delivery' }))
    await userEvent.selectOptions(screen.getByLabelText('Environment'), 'main')
    expect(screen.getByRole('checkbox', { name: 'content:read' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'content:read' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }))
    expect(await screen.findByDisplayValue('qs_once')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(/shown once/)
    expect(screen.getByRole('button', { name: 'I have copied the secret' })).toBeInTheDocument()
  })

  it('revokes a key after confirming its name', async () => {
    await renderRoute('/p/acme/settings/keys')
    await userEvent.click(await screen.findByRole('button', { name: /Revoke CI/ }))
    expect(screen.getByRole('dialog')).toHaveTextContent('CI')
    expect(screen.getByRole('dialog')).toHaveTextContent(fx.keyView.keyId)
    await userEvent.click(screen.getByRole('button', { name: 'Revoke key' }))
    await waitFor(() => expect(screen.getByText('Revoked')).toBeInTheDocument())
  })
})
```

- [ ] **Step 2: Implement panels, then members/project tests**

`test/settings/members.test.tsx`: add `dana@example.com` as editor → row appears; removing the only owner → banner "A project needs at least one owner." (the orphan-field rule); a non-owner session (fixture `state.role = 'editor'`) sees no "Add member" button.

`test/settings/project.test.tsx`: changing locales to `de` alone (dropping default `en`) is refused client-side with the message under the Locales field; saving a name change issues `PATCH` and the shell's project name updates.

- [ ] **Step 3: Run and commit**

Run: `npm test -w apps/dashboard`
Expected: keys 2, members 3, project 2 pass.

```bash
git add -A
git commit -m "feat(dashboard): add project, environment, key and member settings"
```

---

## Task 11: Serve the dashboard from the API (same origin)

**Files:**
- Create: `apps/api/src/dashboard/dashboard.module.ts`
- Modify: `apps/api/src/app.module.ts`, `apps/api/src/config/config.schema.ts` (`DASHBOARD_DIST`, optional path), `.env.example`, `README.md`, root `turbo.json` (api `build` depends on `^build` already — make `@quillet/api`'s build depend on `@quillet/dashboard#build` so `npm run build` produces both)
- Test: `apps/api/test/dashboard-static.e2e-spec.ts`, `apps/api/test/env-example.spec.ts` (parity — new key)

**Interfaces:**
- Produces: when `DASHBOARD_DIST` points at an existing directory, the API serves it at `/` with SPA fallback (unknown non-API paths → `index.html`), `Cache-Control: no-cache` for `index.html` and `public, max-age=31536000, immutable` for hashed assets under `/assets/`. `/api/*`, `/d/*`, `/healthz`, `/readyz`, `/api/docs` are excluded. When the directory is absent the module logs one JSON line at `info` and serves nothing — the API must not fail to boot without a dashboard build.

- [ ] **Step 1: Write the failing e2e test**

```ts
describe('dashboard static serving', () => {
  it('serves index.html at / and for deep links, and keeps the api untouched', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'quillet-dist-'))
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Quillet</title>')
    mkdirSync(join(dist, 'assets'))
    writeFileSync(join(dist, 'assets', 'app-abc123.js'), 'console.log(1)')
    const ctx = await withTestApp({ env: { DASHBOARD_DIST: dist } })
    const http = () => request(ctx.app.getHttpServer())
    await http().get('/').expect(200).expect('content-type', /html/).expect('cache-control', /no-cache/)
    await http().get('/p/acme/docs/landing/hero').expect(200).expect('content-type', /html/)
    await http().get('/assets/app-abc123.js').expect(200).expect('cache-control', /immutable/)
    await http().get('/api/v1/auth/me').expect(401)
    await http().get('/healthz').expect(200).expect('content-type', /json/)
    await ctx.close()
  })

  it('boots without a dashboard build and answers 404 at /', async () => {
    const ctx = await withTestApp({ env: { DASHBOARD_DIST: '/nonexistent/dist' } })
    await request(ctx.app.getHttpServer()).get('/').expect(404)
    await ctx.close()
  })
})
```

- [ ] **Step 2: Implement with `@nestjs/serve-static`**

```ts
import { Module } from '@nestjs/common'
import { ServeStaticModule } from '@nestjs/serve-static'
import { existsSync } from 'node:fs'
import { ConfigModule, ConfigService } from '../config/config.module'

@Module({
  imports: [
    ServeStaticModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const dist = config.get().dashboardDist
        if (!dist || !existsSync(dist)) return []
        return [
          {
            rootPath: dist,
            exclude: ['/api/{*path}', '/d/{*path}', '/healthz', '/readyz'],
            serveStaticOptions: {
              index: 'index.html',
              setHeaders: (res, path) => {
                res.setHeader(
                  'Cache-Control',
                  path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
                )
              },
            },
          },
        ]
      },
    }),
  ],
})
export class DashboardModule {}
```

`ServeStaticModule` provides the SPA fallback (`renderPath` defaults to `*`) — verify the exclude syntax works under Express 5 (`{*path}`), which is why the deep-link test exists. Log the "no dashboard build at <path>" line from a small `OnModuleInit`.

Set `DASHBOARD_DIST` default in the schema to `path.resolve(__dirname, '../../dashboard/dist')` relative to the api's `dist/` (so `npm run build && npm run start` works from the repo), and document in `.env.example`/README that the Docker image (Plan 4) sets it explicitly.

- [ ] **Step 3: Run, then commit**

Run: `npm test -w apps/api` (the env-example parity test forces the new key into `.env.example`) and `npm run build` at the root (dashboard builds before api).
Expected: PASS; `apps/api/dist` and `apps/dashboard/dist` both exist; `node apps/api/dist/main.js` with the compose services up serves the real dashboard at `http://localhost:3000/`.

```bash
git add -A
git commit -m "feat(api): serve the built dashboard from the same origin"
```

---

## Task 12: Browser verification — Playwright flow, screenshots, accessibility

This is spec §9.5 made executable: every screen reviewed in its states, at wide and narrow widths, with the accessibility baseline checked by a tool rather than by eye.

**Files:**
- Create: `apps/dashboard/playwright.config.ts`, `apps/dashboard/e2e/flow.spec.ts`, `apps/dashboard/e2e/states.spec.ts`, `apps/dashboard/e2e/a11y.spec.ts`, `apps/dashboard/e2e/helpers.ts`
- Modify: `apps/dashboard/package.json` (`"e2e": "playwright test"`), root `.gitignore` (`apps/dashboard/screenshots/`, `apps/dashboard/test-results/`), root `README.md` (how to run it)

**Interfaces:**
- Requires the real stack: `docker compose up -d`, the API on `:3000` with `AUTH_RATE_LIMIT=1000` (many registrations), the dashboard via Vite on `:5173` — `playwright.config.ts` `webServer` starts both (`npm run dev -w apps/api` and `npm run dev -w apps/dashboard`) and waits on `/readyz` and `/`.
- Produces: `screenshots/<screen>-<state>-<width>.png` for every screen in the §9.1 list at 1280 and 1024 px; an axe report with **zero** violations of `wcag2a`/`wcag2aa` on every screen; the end-to-end flow green.

- [ ] **Step 1: Config and helpers**

```ts
// playwright.config.ts
import { defineConfig, devices } from '@playwright/test'
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  retries: 0,
  use: { baseURL: 'http://localhost:5173', trace: 'retain-on-failure' },
  projects: [
    { name: 'wide', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'narrow', use: { ...devices['Desktop Chrome'], viewport: { width: 1024, height: 768 } } },
  ],
  webServer: [
    {
      command: 'AUTH_RATE_LIMIT=1000 npm run dev -w apps/api',
      url: 'http://localhost:3000/readyz',
      reuseExistingServer: true,
      timeout: 120_000,
    },
    { command: 'npm run dev -w apps/dashboard', url: 'http://localhost:5173', reuseExistingServer: true },
  ],
})
```

`e2e/helpers.ts`: `registerAndLogin(page)` with a unique email, `createProject(page, slug)`, `shot(page, name)` writing `screenshots/${name}-${projectName}.png` (the Playwright project name carries the width).

- [ ] **Step 2: The flow**

`e2e/flow.spec.ts` — one test, in order: register → login → empty project list (shot `projects-empty`) → create project `acme` with `en, de` → docs empty state (shot `docs-empty`) → new document `landing/hero` json → edit `{"title":"Hello","cta":"Go"}` → Save → shot `editor-json-populated` → Publish → pill reads "Published v1" → switch locale to `de` → not-translated state (shot `editor-not-translated`) → Start translation → inherited panel lists `title`, `cta` (shot `editor-fallbacks`) → translate `title` → Save → History shows v2/v1 → Settings → mint a delivery key (shot `keys-secret`) → read `http://localhost:3000/d/v1/acme/main/content/landing/hero?locale=de` with the key via `request` and assert `_meta.fallbacks` equals `['cta']` — the dashboard's draft-side marking and the API's resolved marking agree.

- [ ] **Step 3: The four states, per screen**

`e2e/states.spec.ts` captures, for each of: project list, document tree, editor (json, md, text), history sheet, settings/general, environments, keys, members — the **loading** state (throttle the route with `page.route` delaying the JSON 800 ms and screenshot immediately), **empty**, **error** (`page.route` answering 500 `{ error: 'internal', message }`, assert the `ErrorState` and its Try again button), and **populated**, at both widths. Each assertion is one `expect(page.getByRole(...))` plus a `shot`. The narrow project additionally asserts no horizontal scrollbar: `expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)`.

- [ ] **Step 4: Accessibility**

`e2e/a11y.spec.ts`:

```ts
import AxeBuilder from '@axe-core/playwright'
for (const path of ['/login', '/register', '/', '/projects/new', '/p/acme/docs', '/p/acme/docs/landing/hero', '/p/acme/settings', '/p/acme/settings/keys', '/p/acme/settings/members']) {
  test(`${path} has no WCAG A/AA violations`, async ({ page }) => {
    await page.goto(path)
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
  })
}
```

plus a keyboard test: from `/p/acme/docs`, `Tab` reaches the tree, arrow keys move the focused `treeitem`, `Enter` opens the document, `Tab` reaches Save in the top bar — assert `document.activeElement` at each step.

- [ ] **Step 5: Run, fix what it finds, commit**

Run: `npm run e2e -w apps/dashboard`
Expected: flow 1, states ~40, a11y 10 — all pass on both projects; `screenshots/` populated. Anything axe flags is fixed in the component it names, with the fix committed separately (`fix(dashboard): …`). Then:

```bash
git add -A
git commit -m "test(dashboard): add browser verification of the flow, states and accessibility"
```

---

## Definition of done

From a clean checkout with the compose services up:

1. `npm install && npm run build` produces `apps/dashboard/dist` and `apps/api/dist`; `node apps/api/dist/main.js` serves the dashboard at `/` and the API under `/api/v1` from one process (spec §12.1).
2. `npm test` passes (API suite + dashboard Vitest suite).
3. `npm run e2e -w apps/dashboard` passes at 1280 and 1024 px with zero axe WCAG A/AA violations, and `screenshots/` holds every screen in every state.
4. A person can register, create a project with locales, create documents of all three types in nested folders, edit them with validation and pretty-print, see which fields a translation inherits, start a translation, publish, unpublish, view and restore versions, mint and revoke keys with the secret shown exactly once, and manage members — with every field error under its input and every page-level failure in a banner.
5. Spec §14 criteria 10 and 11 are met; the dashboard half of criterion 9's "external app reads content" is exercised by the flow test's delivery read.
