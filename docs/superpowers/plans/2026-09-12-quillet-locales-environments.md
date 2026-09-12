# Quillet Predefined Locales and Environment Deletion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close Notion ticket **"Locales should be predefined"**: a project's locales are chosen from a curated BCP-47 catalogue the API publishes, a locale that still has documents cannot be removed, and an owner can delete an environment together with everything in it — from the API, from the dashboard's project settings, and verified in a browser.

**Architecture:** Two API tasks, two dashboard tasks, one verification-and-docs task, in that order. The catalogue is data (`apps/api/src/locales/catalogue.ts`) served by a tiny cached route and enforced in `ProjectsService`, where the in-use check reads the `documents` collection the projects module has so far known nothing about. Environment deletion is a new `EnvironmentDeletionService` in the same module: one transaction over four collections, then a post-commit `ENVIRONMENT_DELETED` event the delivery cache listens to exactly as it listens to `PUBLISH_CHANGED`. The dashboard consumes the regenerated contract: a hand-built combobox (the `ref-picker.tsx` pattern) replaces the comma-separated locale input in both project forms, and the environments panel gains a `ConfirmDialog` that names counts fetched from the new `GET …/environments/{env}` before asking.

**Tech Stack:** Node 26; API — NestJS 12 (ESM), Mongoose 9, ioredis 6, zod 4.6, Jest 30 with `--experimental-vm-modules`, supertest; dashboard — Vite 8, React 19, TanStack Router (file-based) + TanStack Query 5, Tailwind 4, shadcn/Radix, react-hook-form + zod 4, Vitest 5 + Testing Library + msw 2, Playwright 1.63 + `@axe-core/playwright`; TypeScript 6.0.3.

**Spec:** `docs/superpowers/specs/2026-09-09-quillet-cms-design.md` — §4.2 `projects` (locales), §4.4 `environments`, §5.1 management routes, §9.1–§9.5 dashboard rules. The binding decisions are the controller's five numbered design points for the Notion ticket **"Locales should be predefined"**, reproduced task by task below. Prior rulings this plan must not contradict: `docs/superpowers/plans/2026-09-11-quillet-v1-followups-api-rulings.md` and `docs/superpowers/plans/2026-09-10-quillet-v1-dashboard-rulings.md`.

## Global Constraints

- **Repo/branch:** `~/projects/Quillet/quillet-cms`, branch `feat/locales-environments` cut from `main`. No remote — never push.
- **Node 26.** Every command in this plan runs after `source ~/.nvm/nvm.sh && nvm use 26`; `docker compose up -d` first (Mongo replica set on 27017, Redis on **6381**).
- **TypeScript 6.0.3** across the workspace (root `devDependencies` and the `openapi-typescript` override both pin it). Do not raise it here.
- **Latest library versions, verified.** Before adding *any* dependency run `npm view <name> version` and pin `^<that version>`. This plan adds none; if a task turns out to need one, verify first and say so in the commit body. Never a remembered number.
- **API tests:** `npm test -w apps/api` (Jest). Every task leaves the suite green and adds to its count — never removes a case to make one pass. Helpers live in `apps/api/test/helpers/factory.ts` (`registerAndLogin`, `createProject`, `createKey`, `basicAuth`, `seedDocument`, `docs`, `sync`, `delivery`) and `apps/api/test/setup.ts` (`withTestApp`); read both before writing a test.
- **Dashboard tests:** `npm test -w apps/dashboard` (Vitest against the msw double in `apps/dashboard/test/msw/*`). Tasks that touch e2e additionally run `npm run e2e -w apps/dashboard` — before which: `docker compose up -d`, and **kill anything already listening on :3000 or :5173** (`lsof -ti tcp:3000 -ti tcp:5173 | xargs -r kill`), because Playwright's `reuseExistingServer` will otherwise run the suite against a server nobody configured.
- **Lint and format:** `npm run lint` at the root (eslint per package **and** `prettier --check`). Prettier is `{ "semi": false, "singleQuote": true, "printWidth": 100, "trailingComma": "all" }`.
- **OpenAPI:** `test/openapi.spec.ts` compares the generated document to the committed `openapi.json` **byte for byte**, and lists every route by hand in `ROUTES`. After any route, body, query, response or description change: `npm run openapi` (root) then `npm run api:types` (root, regenerates `apps/dashboard/src/api/schema.d.ts`), and commit both files with the change.
- **OpenAPI descriptions are part of the behaviour.** A task that changes what a route does amends that route's `description` in the same commit.
- **Error envelopes:** one machine code per envelope shape, `{ error: <snake_code>, message, ... }`. 422 is always `validation_failed` with `fields` keyed by dotted request path (`locales.1`). Existing 409 codes: `conflict`, `in_use`, `base_mismatch`. This plan reuses `in_use` for a locale that still has documents, with `usedBy: [{ env, key }]` — a second shape under the same code, documented as its own component `LocaleInUse` (design point 1 is binding on the code and the shape).
- **Form contract (§9.2/§9.3):** every input goes through `Field`/`FieldLayout` (label → help → control → error, `aria-describedby`/`aria-invalid` wired); a validation error sits under the input that caused it; only page-level problems go in a `Banner`; destructive confirmations name the exact target; no toasts for actionable errors.
- **Four states on every screen** (loading, empty, error, populated) — exercised deliberately in tests, not just the happy path (§9.2, §9.5).
- **Accessibility (§9.4):** keyboard reachable throughout, visible focus rings, labels tied to controls, errors announced via `aria-live`/`role=alert`, colour never the sole carrier. axe clean (`wcag2a`, `wcag2aa`) on every changed screen at **1280** and **1024**.
- **Copy is specific and free of jargon.** Every user-visible string in this plan is written out verbatim; none is to be improvised at implementation time.
- **Commit messages:** conventional prefix, imperative subject, and a body that says *why*. **No AI/Claude attribution, no `Co-Authored-By`, no session trailers — ever.**
- **The spec is binding; keep it true.** The spec paragraphs this plan changes are amended in Task 5, which names them.

---

## File Structure

```
apps/api/src/locales/catalogue.ts                     NEW — LOCALES, LOCALE_TAGS, isKnownLocale, CHOOSE_FROM_LIST
apps/api/src/locales/views.ts, views.schema.ts        NEW — LocaleView, LocaleCatalogue (wire shape)
apps/api/src/locales/locales.controller.ts            NEW — GET /api/v1/locales, ETag + Cache-Control, 304
apps/api/src/locales/locales.module.ts                NEW — the controller behind ActorGuard
apps/api/src/projects/locale-in-use.ts                NEW — LocaleInUseException, localeInUseMessage
apps/api/src/projects/projects.service.ts             catalogue check on create/added tags; in-use check on removal
apps/api/src/projects/projects.controller.ts          `localeInUse` on projects.update; descriptions
apps/api/src/projects/projects.module.ts              Document + DocumentVersion models; EnvironmentDeletionService
apps/api/src/environments/environments.events.ts      NEW — ENVIRONMENT_DELETED, EnvironmentDeletedEvent
apps/api/src/environments/environment-deletion.service.ts  NEW — counts(), remove() in one transaction
apps/api/src/environments/environments.controller.ts  GET :env, DELETE :env
apps/api/src/environments/views.ts, views.schema.ts   EnvironmentDetailView, EnvironmentDeletion
apps/api/src/delivery/delivery-cache.service.ts       invalidateEnvironment(projectId, envId)
apps/api/src/delivery/delivery-invalidation.listener.ts  onEnvironmentDeleted
apps/api/src/openapi/{tags,components,errors}.ts      `locales` tag; four views; LocaleInUse envelope
apps/api/src/app.module.ts                            LocalesModule
apps/api/test/catalogue.spec.ts                       NEW — the data is sorted, unique, well formed
apps/api/test/projects.e2e-spec.ts                    catalogue route; create/update rules; the 409
apps/api/test/environments.e2e-spec.ts                NEW — counts, refusals, the cascade, the cache
apps/api/test/delivery-cache.spec.ts                  invalidateEnvironment
apps/api/test/{openapi,views}.e2e-spec.ts             ROUTES; LocaleCatalogue, EnvironmentDetailView, EnvironmentDeletion
openapi.json, apps/dashboard/src/api/schema.d.ts      regenerated in Tasks 1 and 2

apps/dashboard/src/api/keys.ts                        qk.locales, qk.environment
apps/dashboard/src/api/errors.ts                      usedBy accepts { env, key }
apps/dashboard/src/api/hooks/locales.ts               NEW — localesQuery, useLocales
apps/dashboard/src/api/hooks/environments.ts          environmentQuery, useDeleteEnvironment, forgetEnvironment
apps/dashboard/src/components/settings/locale-picker.tsx   NEW — combobox + chips, DefaultLocaleSelect, underLocales, asLocaleRefusal
apps/dashboard/src/components/settings/project-form.tsx    picker + select; 409 under Locales
apps/dashboard/src/routes/_app/projects.new.tsx       picker + select on create
apps/dashboard/src/components/settings/environments-panel.tsx  Delete per row, DeleteEnvironment dialog
apps/dashboard/src/routes/_app/p.$project/settings/environments.tsx  currentEnv / defaultEnv
apps/dashboard/test/msw/{fixtures,state,handlers}.ts  fx.locales; catalogue + in-use rules; GET/DELETE environment
apps/dashboard/test/settings/{project,locale-picker,environments}.test.tsx
apps/dashboard/test/routes/projects.test.tsx          create through the picker
apps/dashboard/test/api/errors.test.ts                env-shaped usedBy
apps/dashboard/e2e/flow.spec.ts                       create through the picker
apps/dashboard/e2e/project-settings.spec.ts           NEW — picker, refused removal, environment delete, states × widths + axe
README.md                                             dashboard section; "what changed for clients"
docs/superpowers/specs/2026-09-09-quillet-cms-design.md   §4.2, §4.4, §5.1, §9.1
```

---

### Task 1: API — the locale catalogue, and projects held to it

**Files:**
- Create: `apps/api/src/locales/catalogue.ts`, `apps/api/src/locales/views.ts`, `apps/api/src/locales/views.schema.ts`, `apps/api/src/locales/locales.controller.ts`, `apps/api/src/locales/locales.module.ts`, `apps/api/src/projects/locale-in-use.ts`, `apps/api/test/catalogue.spec.ts`
- Modify: `apps/api/src/app.module.ts:16-36`, `apps/api/src/openapi/tags.ts:9-22`, `apps/api/src/openapi/components.ts:37-70`, `apps/api/src/openapi/errors.ts:60-75,145-165`, `apps/api/src/projects/projects.controller.ts:24-30,183-200`, `apps/api/src/projects/projects.service.ts:1-60,130-160,205-225`, `apps/api/src/projects/projects.module.ts:33-50`
- Test: `apps/api/test/projects.e2e-spec.ts`, `apps/api/test/views.e2e-spec.ts`, `apps/api/test/openapi.spec.ts:22-27`
- Regenerate: `openapi.json`, `apps/dashboard/src/api/schema.d.ts`

**Interfaces:**
- Produces: `LOCALES: readonly LocaleEntry[]`, `LOCALE_TAGS: ReadonlySet<string>`, `isKnownLocale(tag: string): boolean`, `CHOOSE_FROM_LIST = 'Choose a locale from the list.'` from `src/locales/catalogue.ts`.
- Produces: `GET /api/v1/locales` → `200 { items: LocaleView[] }` with `Cache-Control: public, max-age=3600`, a strong `ETag` (`CATALOGUE_ETAG`, exported from the controller), `304` on a matching `If-None-Match`; `401` without a credential. Operation id `locales.list`.
- Produces: `POST /projects` → `422 { fields: { 'locales.N': 'Choose a locale from the list.', defaultLocale: 'Choose a locale from the list.' } }` for tags outside the catalogue; `PATCH /projects/{p}` the same for tags being *added*; `PATCH` removing a locale with live documents → `409 { error: 'in_use', message: 'Remove the 12 documents in de first.', usedBy: [{ env, key }] }` (first 50, ordered by locale, environment, key).
- Produces: `LocaleInUseException(uses: LocaleUse[], usedBy: LocaleReferrer[])` and `localeInUseMessage(uses)` from `src/projects/locale-in-use.ts`; error component `LocaleInUse` and `ERROR_RESPONSES.localeInUse`.
- Consumes: `ifNoneMatches` from `src/common/http/if-none-match.ts`; `MAX_USED_BY` from `src/common/errors/in-use.ts`; `ActorGuard` from `AuthModule`.

- [ ] **Step 1: The data**

Create `apps/api/src/locales/catalogue.ts`. The list is alphabetised by tag with plain code-unit comparison (which is what `Array.prototype.sort` does, so `es-419` precedes `es-AR` and `zh-HK` precedes `zh-Hans`). Names are Unicode CLDR English names; native names are CLDR autonyms.

```ts
/** The direction a locale's text runs in, which a dashboard needs to lay it out. */
export type Direction = 'ltr' | 'rtl'

/** One entry of the catalogue: a BCP-47 tag and how to show it to a person. */
export type LocaleEntry = {
  tag: string
  /** The CLDR English name — what the dashboard lists. */
  name: string
  /** The language's own name for itself, so a reader recognises it without English. */
  nativeName: string
  direction: Direction
}

/**
 * Every locale a project may be authored in.
 *
 * Curated rather than derived from the IANA registry: the registry holds eight
 * thousand tags nobody writes content in, and a picker over it is a picker
 * nobody can use. This is every ISO 639-1 language with a widely used written
 * form, plus the regional and script variants a site actually publishes under.
 * Alphabetised by tag, because the dashboard shows it in this order and a test
 * proves it stays sorted; add an entry where it belongs, never at the end.
 *
 * A tag a project already holds that is *not* here survives every update that
 * does not touch it (see `ProjectsService.assertCatalogued`), so growing or
 * pruning this list is never a migration.
 */
export const LOCALES: readonly LocaleEntry[] = [
  { tag: 'af', name: 'Afrikaans', nativeName: 'Afrikaans', direction: 'ltr' },
  { tag: 'am', name: 'Amharic', nativeName: 'አማርኛ', direction: 'ltr' },
  { tag: 'ar', name: 'Arabic', nativeName: 'العربية', direction: 'rtl' },
  { tag: 'ar-EG', name: 'Arabic (Egypt)', nativeName: 'العربية (مصر)', direction: 'rtl' },
  { tag: 'ar-SA', name: 'Arabic (Saudi Arabia)', nativeName: 'العربية (السعودية)', direction: 'rtl' },
  { tag: 'as', name: 'Assamese', nativeName: 'অসমীয়া', direction: 'ltr' },
  { tag: 'az', name: 'Azerbaijani', nativeName: 'azərbaycan', direction: 'ltr' },
  { tag: 'be', name: 'Belarusian', nativeName: 'беларуская', direction: 'ltr' },
  { tag: 'bg', name: 'Bulgarian', nativeName: 'български', direction: 'ltr' },
  { tag: 'bn', name: 'Bangla', nativeName: 'বাংলা', direction: 'ltr' },
  { tag: 'bo', name: 'Tibetan', nativeName: 'བོད་སྐད་', direction: 'ltr' },
  { tag: 'bs', name: 'Bosnian', nativeName: 'bosanski', direction: 'ltr' },
  { tag: 'ca', name: 'Catalan', nativeName: 'català', direction: 'ltr' },
  { tag: 'cs', name: 'Czech', nativeName: 'čeština', direction: 'ltr' },
  { tag: 'cy', name: 'Welsh', nativeName: 'Cymraeg', direction: 'ltr' },
  { tag: 'da', name: 'Danish', nativeName: 'dansk', direction: 'ltr' },
  { tag: 'de', name: 'German', nativeName: 'Deutsch', direction: 'ltr' },
  { tag: 'de-AT', name: 'German (Austria)', nativeName: 'Deutsch (Österreich)', direction: 'ltr' },
  { tag: 'de-CH', name: 'German (Switzerland)', nativeName: 'Deutsch (Schweiz)', direction: 'ltr' },
  { tag: 'dv', name: 'Divehi', nativeName: 'ދިވެހި', direction: 'rtl' },
  { tag: 'dz', name: 'Dzongkha', nativeName: 'རྫོང་ཁ', direction: 'ltr' },
  { tag: 'el', name: 'Greek', nativeName: 'Ελληνικά', direction: 'ltr' },
  { tag: 'en', name: 'English', nativeName: 'English', direction: 'ltr' },
  { tag: 'en-AU', name: 'English (Australia)', nativeName: 'English (Australia)', direction: 'ltr' },
  { tag: 'en-CA', name: 'English (Canada)', nativeName: 'English (Canada)', direction: 'ltr' },
  { tag: 'en-GB', name: 'English (United Kingdom)', nativeName: 'English (United Kingdom)', direction: 'ltr' },
  { tag: 'en-IE', name: 'English (Ireland)', nativeName: 'English (Ireland)', direction: 'ltr' },
  { tag: 'en-IN', name: 'English (India)', nativeName: 'English (India)', direction: 'ltr' },
  { tag: 'en-NZ', name: 'English (New Zealand)', nativeName: 'English (New Zealand)', direction: 'ltr' },
  { tag: 'en-US', name: 'English (United States)', nativeName: 'English (United States)', direction: 'ltr' },
  { tag: 'eo', name: 'Esperanto', nativeName: 'Esperanto', direction: 'ltr' },
  { tag: 'es', name: 'Spanish', nativeName: 'español', direction: 'ltr' },
  { tag: 'es-419', name: 'Spanish (Latin America)', nativeName: 'español (Latinoamérica)', direction: 'ltr' },
  { tag: 'es-AR', name: 'Spanish (Argentina)', nativeName: 'español (Argentina)', direction: 'ltr' },
  { tag: 'es-ES', name: 'Spanish (Spain)', nativeName: 'español (España)', direction: 'ltr' },
  { tag: 'es-MX', name: 'Spanish (Mexico)', nativeName: 'español (México)', direction: 'ltr' },
  { tag: 'es-US', name: 'Spanish (United States)', nativeName: 'español (Estados Unidos)', direction: 'ltr' },
  { tag: 'et', name: 'Estonian', nativeName: 'eesti', direction: 'ltr' },
  { tag: 'eu', name: 'Basque', nativeName: 'euskara', direction: 'ltr' },
  { tag: 'fa', name: 'Persian', nativeName: 'فارسی', direction: 'rtl' },
  { tag: 'fi', name: 'Finnish', nativeName: 'suomi', direction: 'ltr' },
  { tag: 'fil', name: 'Filipino', nativeName: 'Filipino', direction: 'ltr' },
  { tag: 'fo', name: 'Faroese', nativeName: 'føroyskt', direction: 'ltr' },
  { tag: 'fr', name: 'French', nativeName: 'français', direction: 'ltr' },
  { tag: 'fr-BE', name: 'French (Belgium)', nativeName: 'français (Belgique)', direction: 'ltr' },
  { tag: 'fr-CA', name: 'French (Canada)', nativeName: 'français (Canada)', direction: 'ltr' },
  { tag: 'fr-CH', name: 'French (Switzerland)', nativeName: 'français (Suisse)', direction: 'ltr' },
  { tag: 'fy', name: 'Western Frisian', nativeName: 'Frysk', direction: 'ltr' },
  { tag: 'ga', name: 'Irish', nativeName: 'Gaeilge', direction: 'ltr' },
  { tag: 'gd', name: 'Scottish Gaelic', nativeName: 'Gàidhlig', direction: 'ltr' },
  { tag: 'gl', name: 'Galician', nativeName: 'galego', direction: 'ltr' },
  { tag: 'gu', name: 'Gujarati', nativeName: 'ગુજરાતી', direction: 'ltr' },
  { tag: 'ha', name: 'Hausa', nativeName: 'Hausa', direction: 'ltr' },
  { tag: 'he', name: 'Hebrew', nativeName: 'עברית', direction: 'rtl' },
  { tag: 'hi', name: 'Hindi', nativeName: 'हिन्दी', direction: 'ltr' },
  { tag: 'hr', name: 'Croatian', nativeName: 'hrvatski', direction: 'ltr' },
  { tag: 'ht', name: 'Haitian Creole', nativeName: 'kreyòl ayisyen', direction: 'ltr' },
  { tag: 'hu', name: 'Hungarian', nativeName: 'magyar', direction: 'ltr' },
  { tag: 'hy', name: 'Armenian', nativeName: 'հայերեն', direction: 'ltr' },
  { tag: 'id', name: 'Indonesian', nativeName: 'Indonesia', direction: 'ltr' },
  { tag: 'ig', name: 'Igbo', nativeName: 'Igbo', direction: 'ltr' },
  { tag: 'is', name: 'Icelandic', nativeName: 'íslenska', direction: 'ltr' },
  { tag: 'it', name: 'Italian', nativeName: 'italiano', direction: 'ltr' },
  { tag: 'it-CH', name: 'Italian (Switzerland)', nativeName: 'italiano (Svizzera)', direction: 'ltr' },
  { tag: 'ja', name: 'Japanese', nativeName: '日本語', direction: 'ltr' },
  { tag: 'jv', name: 'Javanese', nativeName: 'Jawa', direction: 'ltr' },
  { tag: 'ka', name: 'Georgian', nativeName: 'ქართული', direction: 'ltr' },
  { tag: 'kk', name: 'Kazakh', nativeName: 'қазақ тілі', direction: 'ltr' },
  { tag: 'km', name: 'Khmer', nativeName: 'ខ្មែរ', direction: 'ltr' },
  { tag: 'kn', name: 'Kannada', nativeName: 'ಕನ್ನಡ', direction: 'ltr' },
  { tag: 'ko', name: 'Korean', nativeName: '한국어', direction: 'ltr' },
  { tag: 'ku', name: 'Kurdish', nativeName: 'kurdî', direction: 'ltr' },
  { tag: 'ky', name: 'Kyrgyz', nativeName: 'кыргызча', direction: 'ltr' },
  { tag: 'lb', name: 'Luxembourgish', nativeName: 'Lëtzebuergesch', direction: 'ltr' },
  { tag: 'lo', name: 'Lao', nativeName: 'ລາວ', direction: 'ltr' },
  { tag: 'lt', name: 'Lithuanian', nativeName: 'lietuvių', direction: 'ltr' },
  { tag: 'lv', name: 'Latvian', nativeName: 'latviešu', direction: 'ltr' },
  { tag: 'mg', name: 'Malagasy', nativeName: 'Malagasy', direction: 'ltr' },
  { tag: 'mi', name: 'Māori', nativeName: 'Māori', direction: 'ltr' },
  { tag: 'mk', name: 'Macedonian', nativeName: 'македонски', direction: 'ltr' },
  { tag: 'ml', name: 'Malayalam', nativeName: 'മലയാളം', direction: 'ltr' },
  { tag: 'mn', name: 'Mongolian', nativeName: 'монгол', direction: 'ltr' },
  { tag: 'mr', name: 'Marathi', nativeName: 'मराठी', direction: 'ltr' },
  { tag: 'ms', name: 'Malay', nativeName: 'Melayu', direction: 'ltr' },
  { tag: 'mt', name: 'Maltese', nativeName: 'Malti', direction: 'ltr' },
  { tag: 'my', name: 'Burmese', nativeName: 'မြန်မာ', direction: 'ltr' },
  { tag: 'nb', name: 'Norwegian Bokmål', nativeName: 'norsk bokmål', direction: 'ltr' },
  { tag: 'ne', name: 'Nepali', nativeName: 'नेपाली', direction: 'ltr' },
  { tag: 'nl', name: 'Dutch', nativeName: 'Nederlands', direction: 'ltr' },
  { tag: 'nl-BE', name: 'Dutch (Belgium)', nativeName: 'Nederlands (België)', direction: 'ltr' },
  { tag: 'nn', name: 'Norwegian Nynorsk', nativeName: 'norsk nynorsk', direction: 'ltr' },
  { tag: 'no', name: 'Norwegian', nativeName: 'norsk', direction: 'ltr' },
  { tag: 'or', name: 'Odia', nativeName: 'ଓଡ଼ିଆ', direction: 'ltr' },
  { tag: 'pa', name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ', direction: 'ltr' },
  { tag: 'pl', name: 'Polish', nativeName: 'polski', direction: 'ltr' },
  { tag: 'ps', name: 'Pashto', nativeName: 'پښتو', direction: 'rtl' },
  { tag: 'pt', name: 'Portuguese', nativeName: 'português', direction: 'ltr' },
  { tag: 'pt-BR', name: 'Portuguese (Brazil)', nativeName: 'português (Brasil)', direction: 'ltr' },
  { tag: 'pt-PT', name: 'Portuguese (Portugal)', nativeName: 'português (Portugal)', direction: 'ltr' },
  { tag: 'qu', name: 'Quechua', nativeName: 'Runasimi', direction: 'ltr' },
  { tag: 'rm', name: 'Romansh', nativeName: 'rumantsch', direction: 'ltr' },
  { tag: 'ro', name: 'Romanian', nativeName: 'română', direction: 'ltr' },
  { tag: 'ru', name: 'Russian', nativeName: 'русский', direction: 'ltr' },
  { tag: 'rw', name: 'Kinyarwanda', nativeName: 'Kinyarwanda', direction: 'ltr' },
  { tag: 'sd', name: 'Sindhi', nativeName: 'سنڌي', direction: 'rtl' },
  { tag: 'si', name: 'Sinhala', nativeName: 'සිංහල', direction: 'ltr' },
  { tag: 'sk', name: 'Slovak', nativeName: 'slovenčina', direction: 'ltr' },
  { tag: 'sl', name: 'Slovenian', nativeName: 'slovenščina', direction: 'ltr' },
  { tag: 'sn', name: 'Shona', nativeName: 'chiShona', direction: 'ltr' },
  { tag: 'so', name: 'Somali', nativeName: 'Soomaali', direction: 'ltr' },
  { tag: 'sq', name: 'Albanian', nativeName: 'shqip', direction: 'ltr' },
  { tag: 'sr', name: 'Serbian', nativeName: 'српски', direction: 'ltr' },
  { tag: 'sr-Cyrl', name: 'Serbian (Cyrillic)', nativeName: 'српски (ћирилица)', direction: 'ltr' },
  { tag: 'sr-Latn', name: 'Serbian (Latin)', nativeName: 'srpski (latinica)', direction: 'ltr' },
  { tag: 'st', name: 'Southern Sotho', nativeName: 'Sesotho', direction: 'ltr' },
  { tag: 'su', name: 'Sundanese', nativeName: 'Basa Sunda', direction: 'ltr' },
  { tag: 'sv', name: 'Swedish', nativeName: 'svenska', direction: 'ltr' },
  { tag: 'sw', name: 'Swahili', nativeName: 'Kiswahili', direction: 'ltr' },
  { tag: 'ta', name: 'Tamil', nativeName: 'தமிழ்', direction: 'ltr' },
  { tag: 'te', name: 'Telugu', nativeName: 'తెలుగు', direction: 'ltr' },
  { tag: 'tg', name: 'Tajik', nativeName: 'тоҷикӣ', direction: 'ltr' },
  { tag: 'th', name: 'Thai', nativeName: 'ไทย', direction: 'ltr' },
  { tag: 'ti', name: 'Tigrinya', nativeName: 'ትግርኛ', direction: 'ltr' },
  { tag: 'tk', name: 'Turkmen', nativeName: 'türkmen dili', direction: 'ltr' },
  { tag: 'tr', name: 'Turkish', nativeName: 'Türkçe', direction: 'ltr' },
  { tag: 'tt', name: 'Tatar', nativeName: 'татар', direction: 'ltr' },
  { tag: 'ug', name: 'Uyghur', nativeName: 'ئۇيغۇرچە', direction: 'rtl' },
  { tag: 'uk', name: 'Ukrainian', nativeName: 'українська', direction: 'ltr' },
  { tag: 'ur', name: 'Urdu', nativeName: 'اردو', direction: 'rtl' },
  { tag: 'uz', name: 'Uzbek', nativeName: 'o‘zbek', direction: 'ltr' },
  { tag: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt', direction: 'ltr' },
  { tag: 'xh', name: 'Xhosa', nativeName: 'isiXhosa', direction: 'ltr' },
  { tag: 'yi', name: 'Yiddish', nativeName: 'ייִדיש', direction: 'rtl' },
  { tag: 'yo', name: 'Yoruba', nativeName: 'Èdè Yorùbá', direction: 'ltr' },
  { tag: 'zh', name: 'Chinese', nativeName: '中文', direction: 'ltr' },
  { tag: 'zh-HK', name: 'Chinese (Hong Kong)', nativeName: '中文（香港）', direction: 'ltr' },
  { tag: 'zh-Hans', name: 'Chinese (Simplified)', nativeName: '中文（简体）', direction: 'ltr' },
  { tag: 'zh-Hant', name: 'Chinese (Traditional)', nativeName: '中文（繁體）', direction: 'ltr' },
  { tag: 'zh-TW', name: 'Chinese (Taiwan)', nativeName: '中文（台灣）', direction: 'ltr' },
  { tag: 'zu', name: 'Zulu', nativeName: 'isiZulu', direction: 'ltr' },
]

/** The tags alone, for the membership check every project write makes. */
export const LOCALE_TAGS: ReadonlySet<string> = new Set(LOCALES.map((locale) => locale.tag))

export function isKnownLocale(tag: string): boolean {
  return LOCALE_TAGS.has(tag)
}

/** What a tag outside the catalogue is told, on the field that carried it. */
export const CHOOSE_FROM_LIST = 'Choose a locale from the list.'
```

Entries whose CLDR name or autonym the author was not certain of, to check against CLDR `en.xml` / `likelySubtags` before committing: `fil` (ISO 639-2, not 639-1 — kept because CLDR has no `tl` of its own), `ku` (Kurmanji, Latin, `ltr`; Sorani would be `ckb` and `rtl`), `ms` (`Melayu` vs `Bahasa Melayu`), `id` (`Indonesia`), `qu` (`Runasimi`), `uz` (the apostrophe is U+2018), `bo` and `dz` autonyms, `st`, `tk`, `tt`, `mg`, `ht`.

- [ ] **Step 2: RED — the data is sorted, unique and well formed**

Create `apps/api/test/catalogue.spec.ts`:

```ts
import { CHOOSE_FROM_LIST, isKnownLocale, LOCALE_TAGS, LOCALES } from '../src/locales/catalogue'

/** The grammar `projects.controller` holds a tag to, so the catalogue cannot list one it would refuse. */
const TAG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/

describe('the locale catalogue', () => {
  it('is alphabetised by tag, with no tag twice', () => {
    const tags = LOCALES.map((locale) => locale.tag)
    expect(tags).toEqual([...tags].sort())
    expect(new Set(tags).size).toBe(tags.length)
    expect(LOCALE_TAGS.size).toBe(tags.length)
  })

  it('holds only well-formed tags, each with both names and a direction', () => {
    for (const locale of LOCALES) {
      expect(locale.tag).toMatch(TAG)
      expect(locale.name.trim()).not.toBe('')
      expect(locale.nativeName.trim()).not.toBe('')
      expect(['ltr', 'rtl']).toContain(locale.direction)
    }
  })

  it('knows the tags the fixtures in this repository use, and not a made-up one', () => {
    for (const tag of ['en', 'de', 'fr', 'en-GB', 'pt-BR', 'zh-Hans', 'sr-Latn', 'es-419']) {
      expect(isKnownLocale(tag)).toBe(true)
    }
    expect(isKnownLocale('xx')).toBe(false)
    expect(isKnownLocale('English')).toBe(false)
    expect(CHOOSE_FROM_LIST).toBe('Choose a locale from the list.')
  })
})
```

Run: `npm test -w apps/api -- test/catalogue.spec.ts`
Expected: PASS already if Step 1 is right — this test exists to fail the moment somebody appends an entry out of order. If it fails, the data is wrong: fix the list, not the test.

- [ ] **Step 3: The wire shape**

Create `apps/api/src/locales/views.ts`:

```ts
import type { Direction, LocaleEntry } from './catalogue'

/** One locale as a client sees it — the catalogue entry, and nothing internal. */
export type LocaleView = {
  tag: string
  name: string
  nativeName: string
  direction: Direction
}

/** What `GET /locales` answers: an object rather than a bare array, so it can grow a field. */
export type LocaleCatalogue = { items: LocaleView[] }

export function toLocaleView(entry: LocaleEntry): LocaleView {
  return {
    tag: entry.tag,
    name: entry.name,
    nativeName: entry.nativeName,
    direction: entry.direction,
  }
}
```

Create `apps/api/src/locales/views.schema.ts`:

```ts
import { z } from 'zod'

/** `LocaleView`, as it arrives on the wire. */
export const localeViewSchema = z
  .strictObject({
    /** BCP-47: `en`, `en-GB`, `zh-Hans`. */
    tag: z.string(),
    /** The CLDR English name. */
    name: z.string(),
    /** The language's own name for itself. */
    nativeName: z.string(),
    direction: z.enum(['ltr', 'rtl']),
  })
  .meta({ description: 'One locale a project may be authored in.' })

/** `LocaleCatalogue`: the whole list, alphabetised by tag. */
export const localeCatalogueSchema = z
  .strictObject({ items: z.array(localeViewSchema) })
  .meta({
    description:
      'Every locale a project may choose, alphabetised by tag. The list is data compiled ' +
      'into the API and changes only with a release, which is why the answer is cached ' +
      'for an hour and carries a strong ETag.',
  })
```

In `apps/api/src/openapi/components.ts` add the import and two entries to `RESPONSE_VIEWS`, keeping the keys alphabetical:

```ts
import { localeCatalogueSchema, localeViewSchema } from '../locales/views.schema'
// …
  Liveness: livenessSchema,
  LocaleCatalogue: localeCatalogueSchema,
  LocaleView: localeViewSchema,
  MemberView: memberViewSchema,
```

In `apps/api/src/openapi/tags.ts` add, directly after the `projects` tag (the reader meets locales while creating a project):

```ts
  { name: 'locales', description: 'The locales a project may be authored in.' },
```

- [ ] **Step 4: RED — the route**

Append to `apps/api/test/projects.e2e-spec.ts` (imports at the top: `import { CATALOGUE_ETAG } from '../src/locales/locales.controller'`, `import { Project, type ProjectDocument } from '../src/projects/schemas/project.schema'` — `Project` is already imported; add the type — and `docs, type TestProject` to the factory import):

```ts
describe('the locale catalogue and project locales', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())

  let cookie: string[]
  let project: TestProject

  beforeAll(async () => {
    ctx = await withTestApp()
    cookie = (await registerAndLogin(ctx.app)).cookie
    project = await createProject(ctx.app, cookie, { slug: 'catalogue', locales: ['en', 'de'] })
  })
  afterAll(async () => {
    await ctx?.close()
  })

  it('serves the catalogue to a session and to a key, cached for an hour', async () => {
    const res = await http().get('/api/v1/locales').set('Cookie', cookie).expect(200)
    expect(res.headers['cache-control']).toBe('public, max-age=3600')
    expect(res.headers.etag).toBe(CATALOGUE_ETAG)
    expect(res.headers.etag).toMatch(/^"[0-9a-f]{32}"$/)
    expect(res.body.items).toEqual(
      expect.arrayContaining([
        { tag: 'de', name: 'German', nativeName: 'Deutsch', direction: 'ltr' },
        { tag: 'ar', name: 'Arabic', nativeName: 'العربية', direction: 'rtl' },
      ]),
    )
    const tags = res.body.items.map((item: { tag: string }) => item.tag)
    expect(tags).toEqual([...tags].sort())

    const key = await createKey(ctx.app, cookie, project.slug)
    await http()
      .get('/api/v1/locales')
      .set('Authorization', basicAuth(key.keyId, key.secret))
      .expect(200)
    await http().get('/api/v1/locales').expect(401)
  })

  it('answers 304 to a client that already holds the catalogue', async () => {
    const res = await http()
      .get('/api/v1/locales')
      .set('Cookie', cookie)
      .set('If-None-Match', CATALOGUE_ETAG)
      .expect(304)
    expect(res.headers.etag).toBe(CATALOGUE_ETAG)
    expect(res.headers['cache-control']).toBe('public, max-age=3600')
    expect(res.text ?? '').toBe('')
  })
})
```

Run: `npm test -w apps/api -- test/projects.e2e-spec.ts -t "locale catalogue"`
Expected: FAIL — `GET /api/v1/locales` answers 404 (no route) and the import of `CATALOGUE_ETAG` does not resolve.

- [ ] **Step 5: GREEN — the controller and module**

Create `apps/api/src/locales/locales.controller.ts`:

```ts
import { Controller, Get, Req, Res, UseGuards } from '@nestjs/common'
import type { Request, Response } from 'express'
import { createHash } from 'node:crypto'
import { ActorGuard } from '../auth/guards/actor.guard'
import { ifNoneMatches } from '../common/http/if-none-match'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { LOCALES } from './catalogue'
import { toLocaleView, type LocaleCatalogue } from './views'

/** The one answer this route ever gives, built once: the list is compiled in. */
const CATALOGUE: LocaleCatalogue = { items: LOCALES.map(toLocaleView) }

/**
 * A strong ETag over the exact bytes served.
 *
 * Strong rather than the `W/` the delivery API uses, because this answer *is*
 * byte-identical every time: it is one constant object serialised the same way
 * on every request. Sixteen bytes of the digest is more than enough to tell one
 * release's catalogue from another's. Exported so a test can send it back.
 */
export const CATALOGUE_ETAG = `"${createHash('sha256')
  .update(JSON.stringify(CATALOGUE))
  .digest('hex')
  .slice(0, 32)}"`

/**
 * `public` although the route needs a credential: the list is the same for
 * everyone and secret from nobody — the credential is there so an anonymous
 * caller cannot use the API as a language directory, not to protect the data.
 * An hour, because the only way the answer changes is a deploy, and a dashboard
 * asking again an hour later is not a cost anyone will notice.
 */
const CACHE_CONTROL = 'public, max-age=3600'

const CATALOGUE_HEADERS = {
  ETag: {
    description: 'Strong, over the exact bytes served; changes only with a release.',
    schema: { type: 'string' as const },
  },
  'Cache-Control': {
    description: '`public, max-age=3600`: the same list for everyone, for an hour.',
    schema: { type: 'string' as const },
  },
}

/**
 * The locales a project may be authored in.
 *
 * Its own controller under `AuthModule`'s `ActorGuard` rather than a project
 * route: the list is needed *before* a project exists — the create form asks
 * for it — and it belongs to nobody, so any session or key may read it.
 */
@Controller('api/v1/locales')
@UseGuards(ActorGuard)
@ApiResource('locales')
export class LocalesController {
  @Get()
  @ApiRoute({
    id: 'locales.list',
    summary: 'List the locales a project may use',
    description:
      'Every locale `POST /projects` and `PATCH /projects/{project}` accept in `locales` ' +
      'and `defaultLocale`, alphabetised by tag, with an English name, the language’s own ' +
      'name for itself and its writing direction. Any session or key may read it. The ' +
      'list is compiled into the API and changes only with a release, so the answer is ' +
      'cached for an hour and a client holding the `ETag` spends a 304 to learn nothing ' +
      'has changed.',
    auth: [SESSION_AUTH, KEY_AUTH],
    headers: [
      { name: 'If-None-Match', description: 'One or more ETags this client already holds, or `*`.' },
    ],
    status: 200,
    response: view('LocaleCatalogue'),
    responseDescription: 'The catalogue.',
    responseHeaders: CATALOGUE_HEADERS,
    extraResponses: [
      {
        status: 304,
        description:
          'The copy the caller already holds is current. The `ETag` and `Cache-Control` ' +
          'are the same as on a 200, so a cache keeps holding it for the same hour.',
        headers: CATALOGUE_HEADERS,
      },
    ],
  })
  list(@Req() req: Request, @Res({ passthrough: true }) res: Response): LocaleCatalogue | undefined {
    res.setHeader('Cache-Control', CACHE_CONTROL)
    res.setHeader('ETag', CATALOGUE_ETAG)
    const header = req.headers['if-none-match']
    if (ifNoneMatches(typeof header === 'string' ? header : undefined, CATALOGUE_ETAG)) {
      res.status(304)
      return undefined
    }
    return CATALOGUE
  }
}
```

Create `apps/api/src/locales/locales.module.ts`:

```ts
import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { LocalesController } from './locales.controller'

/**
 * The catalogue route, and nothing else.
 *
 * `AuthModule` for `ActorGuard`, which Nest resolves in the module that
 * declares the controller. No providers: the catalogue is a constant, and
 * `ProjectsService` imports it as data rather than asking a service.
 */
@Module({
  imports: [AuthModule],
  controllers: [LocalesController],
})
export class LocalesModule {}
```

In `apps/api/src/app.module.ts` import it and add it to `imports` between `AuthModule` and `ProjectsModule`:

```ts
import { LocalesModule } from './locales/locales.module'
// …
    AuthModule,
    LocalesModule,
    ProjectsModule,
```

In `apps/api/test/openapi.spec.ts` add the route to `ROUTES`, in sorted position:

```ts
  '/api/v1/auth/register',
  '/api/v1/locales',
  '/api/v1/projects',
```

In `apps/api/test/views.e2e-spec.ts` import `localeCatalogueSchema` from `'../src/locales/views.schema'` and add, after the project routes case:

```ts
  it('answers the locale catalogue as `LocaleCatalogue` describes', async () => {
    const catalogue = await request(app.getHttpServer())
      .get('/api/v1/locales')
      .set('Cookie', owner.cookie)
    expect(catalogue.status).toBe(200)
    expectMatches(localeCatalogueSchema, catalogue.body)
  })
```

Run: `npm test -w apps/api -- test/projects.e2e-spec.ts test/views.e2e-spec.ts`
Expected: PASS for the two catalogue cases and the views case. `test/openapi.spec.ts` FAILS on the byte-for-byte comparison until Step 9 regenerates.

- [ ] **Step 6: RED — projects are held to the catalogue, and a locale in use cannot go**

Append inside the same `describe('the locale catalogue and project locales', …)` block:

```ts
  it('refuses a locale outside the catalogue on create, by index and on the default', async () => {
    const res = await http()
      .post('/api/v1/projects')
      .set('Cookie', cookie)
      .send({ slug: 'off-list', name: 'Off list', defaultLocale: 'xx', locales: ['en', 'xx'] })
      .expect(422)
    expect(res.body.fields).toEqual({
      'locales.1': 'Choose a locale from the list.',
      defaultLocale: 'Choose a locale from the list.',
    })
  })

  it('refuses a tag added on update, and keeps one the project already had', async () => {
    // A tag that predates the catalogue, written past the API on purpose: the
    // rule is about what is *added*, and a project must not be locked out of
    // renaming itself because of a locale nobody can pick any more.
    const projects = ctx.app.get<Model<ProjectDocument>>(getModelToken(Project.name))
    await projects.updateOne({ slug: project.slug }, { $set: { locales: ['en', 'de', 'xx'] } })

    const kept = await http()
      .patch(`/api/v1/projects/${project.slug}`)
      .set('Cookie', cookie)
      .send({ name: 'Kept', locales: ['en', 'de', 'xx', 'fr'] })
      .expect(200)
    expect(kept.body.locales).toEqual(['en', 'de', 'xx', 'fr'])

    const refused = await http()
      .patch(`/api/v1/projects/${project.slug}`)
      .set('Cookie', cookie)
      .send({ locales: ['en', 'de', 'xx', 'fr', 'yy'] })
      .expect(422)
    expect(refused.body.fields).toEqual({ 'locales.4': 'Choose a locale from the list.' })

    // Dropping the stray tag is allowed: nothing was ever written in it.
    const dropped = await http()
      .patch(`/api/v1/projects/${project.slug}`)
      .set('Cookie', cookie)
      .send({ locales: ['en', 'de', 'fr'] })
      .expect(200)
    expect(dropped.body.locales).toEqual(['en', 'de', 'fr'])
  })

  it('refuses to remove a locale that still has documents, in any environment', async () => {
    await http()
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)
    const main = docs(ctx.app, cookie, project.slug, 'main')
    const staging = docs(ctx.app, cookie, project.slug, 'staging')
    await main.put('landing/hero', 'de', { type: 'json', content: { title: 'Hallo' } }).expect(200)
    await staging.put('docs/intro', 'de', { type: 'md', content: '# Einführung' }).expect(200)
    await main.put('docs/intro', 'fr', { type: 'md', content: '# Intro' }).expect(200)

    const res = await http()
      .patch(`/api/v1/projects/${project.slug}`)
      .set('Cookie', cookie)
      .send({ locales: ['en'] })
      .expect(409)
    expect(res.body).toEqual({
      error: 'in_use',
      message: 'Remove the 2 documents in de and the 1 document in fr first.',
      // By locale, then by environment (main was created first), then by key.
      usedBy: [
        { env: 'main', key: 'landing/hero' },
        { env: 'staging', key: 'docs/intro' },
        { env: 'main', key: 'docs/intro' },
      ],
    })
    const unchanged = await http()
      .get(`/api/v1/projects/${project.slug}`)
      .set('Cookie', cookie)
      .expect(200)
    expect(unchanged.body.locales).toEqual(['en', 'de', 'fr'])

    // A deleted document no longer holds its locale.
    await main.del('docs/intro', 'fr').expect(204)
    const after = await http()
      .patch(`/api/v1/projects/${project.slug}`)
      .set('Cookie', cookie)
      .send({ locales: ['en', 'de'] })
      .expect(200)
    expect(after.body.locales).toEqual(['en', 'de'])
  })
```

Run: `npm test -w apps/api -- test/projects.e2e-spec.ts -t "locale catalogue"`
Expected: FAIL — create answers 201 for `xx`; the update case gets 200 for `yy`; the removal answers 200 instead of 409.

- [ ] **Step 7: GREEN — the exception, the rules, the models**

Create `apps/api/src/projects/locale-in-use.ts`:

```ts
import { HttpException, HttpStatus } from '@nestjs/common'

/** How many live documents one locale being removed still holds. */
export type LocaleUse = { locale: string; documents: number }

/** One live document standing in the way, named by where it is. */
export type LocaleReferrer = { env: string; key: string }

/** The body a locale removal refused for being in use sees. */
export type LocaleInUseBody = {
  error: 'in_use'
  message: string
  usedBy: LocaleReferrer[]
}

/**
 * "Remove the 12 documents in de first." — one clause per locale, so a request
 * that dropped two at once is told about both rather than about whichever the
 * query happened to count first.
 */
export function localeInUseMessage(uses: LocaleUse[]): string {
  const clauses = uses.map(
    ({ locale, documents }) =>
      `the ${documents} ${documents === 1 ? 'document' : 'documents'} in ${locale}`,
  )
  return `Remove ${joinAnd(clauses)} first.`
}

function joinAnd(parts: string[]): string {
  if (parts.length <= 1) return parts.join('')
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

/**
 * A project update refused because a locale it drops still has documents.
 *
 * The same code as a referenced document's refusal, `in_use`, because it is the
 * same kind of answer: the request is exactly what the caller meant and the
 * state of the content is what says no. 409 rather than 422 for the same
 * reason — nothing in the body is wrong, and the fix is to edit *documents*.
 * `usedBy` names environments and keys rather than key and locale, because
 * the locale is the one thing the caller already knows.
 */
export class LocaleInUseException extends HttpException {
  constructor(uses: LocaleUse[], usedBy: LocaleReferrer[]) {
    const body: LocaleInUseBody = { error: 'in_use', message: localeInUseMessage(uses), usedBy }
    super(body, HttpStatus.CONFLICT)
  }
}
```

In `apps/api/src/projects/projects.service.ts`:

Add imports:

```ts
import { MAX_USED_BY } from '../common/errors/in-use'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import { CHOOSE_FROM_LIST, isKnownLocale } from '../locales/catalogue'
import { LocaleInUseException, type LocaleReferrer, type LocaleUse } from './locale-in-use'
```

and `type FieldErrors` to the existing `../common/errors/field-error` import. Inject the model in the constructor:

```ts
    @InjectModel(Project.name) private readonly projects: Model<ProjectDocument>,
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
```

In `create`, before `assertDefaultIsListed`:

```ts
    // The catalogue first, then the relation between the two fields: a tag that
    // is not a locale at all is the more fundamental complaint.
    this.assertCatalogued(input.locales, input.defaultLocale, new Set(), COULD_NOT_CREATE)
```

In `update`, after the two `const` lines and before the default-locale block:

```ts
    // Only what is being *added* is held to the catalogue. A tag the project
    // already holds — one that predates the list, or one a later release
    // pruned — survives every save that leaves it alone, so the list can
    // change without a migration and a project is never locked out of
    // renaming itself.
    this.assertCatalogued(locales, defaultLocale, new Set(project.locales), COULD_NOT_UPDATE)
```

and after the default-locale block, before `localesMoved`:

```ts
    const removed = project.locales.filter((locale) => !locales.includes(locale))
    if (removed.length > 0) await this.assertLocalesUnused(project, removed)
```

Add the two private methods after `assertDefaultIsListed`:

```ts
  /**
   * Every tag not already on the project must be in the catalogue. All the
   * offending indices at once, so a form with three typos is told three things
   * rather than one per round trip.
   */
  private assertCatalogued(
    locales: string[],
    defaultLocale: string,
    known: ReadonlySet<string>,
    message: string,
  ): void {
    const fields: FieldErrors = {}
    locales.forEach((locale, index) => {
      if (!known.has(locale) && !isKnownLocale(locale)) fields[`locales.${index}`] = CHOOSE_FROM_LIST
    })
    if (!known.has(defaultLocale) && !isKnownLocale(defaultLocale)) {
      fields.defaultLocale = CHOOSE_FROM_LIST
    }
    if (Object.keys(fields).length > 0) throw new FieldValidationException(fields, message)
  }

  /**
   * A locale with live documents in *any* environment stays.
   *
   * Removing it would leave those documents addressed by a locale the project
   * no longer resolves — unreachable through delivery and unlistable in the
   * dashboard, with no route that could bring them back. Deleted documents do
   * not count: a soft-deleted row is history, not content.
   */
  private async assertLocalesUnused(project: ProjectDocument, removed: string[]): Promise<void> {
    const filter = { projectId: project._id, locale: { $in: removed }, deletedAt: null }
    const counts = await this.documents
      .aggregate<{ _id: string; documents: number }>([
        { $match: filter },
        { $group: { _id: '$locale', documents: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ])
      .exec()
    if (counts.length === 0) return

    const rows = await this.documents
      .find(filter)
      .select({ envId: 1, key: 1 })
      .sort({ locale: 1, envId: 1, key: 1 })
      .limit(MAX_USED_BY)
      .lean<{ envId: Types.ObjectId; key: string }[]>()
      .exec()
    const environments = await this.environments.list(project._id.toString())
    const envKeys = new Map(environments.map((env) => [env._id.toString(), env.key]))

    const uses: LocaleUse[] = counts.map((row) => ({ locale: row._id, documents: row.documents }))
    const usedBy: LocaleReferrer[] = rows.map((row) => ({
      env: envKeys.get(row.envId.toString()) ?? row.envId.toString(),
      key: row.key,
    }))
    throw new LocaleInUseException(uses, usedBy)
  }
```

In `apps/api/src/projects/projects.module.ts` register the model (the module comment "ProjectsModule knows nothing about content" in `documents.module.ts` stops being true — amend that docblock to: "Nothing imports it back for *writes* — `ProjectsModule` reads the document and version models only to refuse removing a locale in use and to delete an environment's content — so the dependency stays one-way in every path that changes content."):

```ts
import { Document, DocumentSchema } from '../documents/schemas/document.schema'
// …
    MongooseModule.forFeature([
      { name: Project.name, schema: ProjectSchema },
      { name: Membership.name, schema: MembershipSchema },
      { name: Environment.name, schema: EnvironmentSchema },
      // Read, never written, from here: the locale-in-use check. Registered a
      // second time on the same connection, which Mongoose treats as the same
      // model.
      { name: Document.name, schema: DocumentSchema },
    ]),
```

In `apps/api/src/openapi/errors.ts` add the component after `InUse`:

```ts
  LocaleInUse: z
    .object({
      error: z.literal('in_use'),
      message: z.string(),
      usedBy: z.array(z.object({ env: z.string(), key: z.string() })),
    })
    .meta({
      description:
        'A locale being removed from the project still has live documents, so the update ' +
        'applied nothing. The message counts them per locale; `usedBy` names the first 50 ' +
        'by environment and key. Remove or move those documents, then try again.',
    }),
```

and the response after `inUse`:

```ts
  localeInUse: {
    status: 409,
    description:
      'A locale being removed still has documents (`in_use` — remove them first); nothing ' +
      'was changed.',
    schema: errorRef('LocaleInUse'),
  },
```

In `apps/api/src/projects/projects.controller.ts` replace the `LOCALE_PATTERN` comment (lines 24-27) with:

```ts
// BCP-47 shaped: a 2-3 letter language, then any number of subtags. The grammar
// only; whether a tag is one a project may *use* is the catalogue's question,
// answered in `ProjectsService` — where a tag the project already holds is
// exempt, which a schema cannot know.
```

On `projects.create` extend the description and on `projects.update` add the error:

```ts
    description:
      'The caller becomes its owner, and a default `main` environment is created ' +
      'alongside it. A session only: a key is issued for one project and cannot ' +
      'make another. `locales` and `defaultLocale` must come from `GET /locales`; ' +
      'a tag outside it is a 422 on `locales.N` or `defaultLocale`. `settings` is ' +
      'opaque to the API and capped at 64 KB serialised; a larger one is a 422 on `settings`.',
```

```ts
    description:
      'Owners only, and never the slug: the slug is the project’s URL, and renaming ' +
      'it would break every link, key and cached response pointing at the old one. ' +
      'A locale being *added* must come from `GET /locales` (422 on `locales.N`); one ' +
      'the project already holds is kept as it is. A locale being *removed* must hold ' +
      'no live document in any environment, or the update is refused with 409 `in_use` ' +
      'naming them. The default locale cannot be removed without moving it first. ' +
      '`settings` is opaque to the API and capped at 64 KB serialised; a larger one ' +
      'is a 422 on `settings`.',
    // …
    errors: ['forbidden', 'notFound', 'localeInUse', 'validation'],
```

Run: `npm test -w apps/api -- test/projects.e2e-spec.ts test/catalogue.spec.ts`
Expected: PASS, all cases. The existing `rejects a locale that is not a language tag` still passes — `English` fails the grammar before the catalogue is consulted.

- [ ] **Step 8: Lint**

Run: `npm run lint`
Expected: clean. Prettier will want the long catalogue lines wrapped exactly as it prints them; run `npm run format` once and re-check.

- [ ] **Step 9: Regenerate the contract and run the whole API suite**

```bash
source ~/.nvm/nvm.sh && nvm use 26
npm run openapi
npm run api:types
git diff --stat openapi.json apps/dashboard/src/api/schema.d.ts
npm test -w apps/api
```

Expected: `openapi.json` gains `/api/v1/locales` with a 200/304/401/500, `LocaleCatalogue`, `LocaleView`, `LocaleInUse`, the `locales` tag, and the 409 on `projects.update`; the suite is green, including `test/openapi.spec.ts` (routes, operation ids, 304 headers).

- [ ] **Step 10: Commit**

```bash
git add apps/api/src/locales apps/api/src/projects/locale-in-use.ts apps/api/src/projects apps/api/src/openapi apps/api/src/app.module.ts apps/api/src/documents/documents.module.ts apps/api/test/catalogue.spec.ts apps/api/test/projects.e2e-spec.ts apps/api/test/views.e2e-spec.ts apps/api/test/openapi.spec.ts openapi.json apps/dashboard/src/api/schema.d.ts
git commit -m "feat(api): publish a locale catalogue and hold project locales to it

A project's locales were any string shaped like a tag, which left the
dashboard with a free-text box and a site with locales nobody could
resolve. GET /locales serves a curated, alphabetised BCP-47 list (cached
an hour, strong ETag, 304); create checks every tag against it and
update checks only tags being added, so a project keeps what it has.
Removing a locale that still has live documents in any environment is
refused with 409 in_use naming the first fifty by environment and key,
because those documents would otherwise become unreachable with no way
back."
```

---

### Task 2: API — delete an environment and everything in it

**Files:**
- Create: `apps/api/src/environments/environments.events.ts`, `apps/api/src/environments/environment-deletion.service.ts`, `apps/api/test/environments.e2e-spec.ts`
- Modify: `apps/api/src/environments/environments.controller.ts:1-30,46-60`, `apps/api/src/environments/views.ts`, `apps/api/src/environments/views.schema.ts`, `apps/api/src/projects/projects.module.ts:33-52`, `apps/api/src/delivery/delivery-cache.service.ts:250-275`, `apps/api/src/delivery/delivery-invalidation.listener.ts:1-95`, `apps/api/src/openapi/components.ts:37-70`
- Test: `apps/api/test/delivery-cache.spec.ts`, `apps/api/test/views.e2e-spec.ts`, `apps/api/test/openapi.spec.ts:22-30`
- Regenerate: `openapi.json`, `apps/dashboard/src/api/schema.d.ts`

**Interfaces:**
- Produces: `GET /api/v1/projects/{project}/environments/{env}` (viewer; session or key) → `200 EnvironmentDetailView = EnvironmentView & { documents: number; keys: number }` (live documents, unrevoked keys); `404` for an unknown key. Operation id `environments.get`.
- Produces: `DELETE /api/v1/projects/{project}/environments/{env}` (owner only) → `200 { deleted: { documents: n, versions: n, keys: n } }` (`EnvironmentDeletion`); `main` → `422 { fields: { env: 'The main environment cannot be deleted.' } }`; unknown → `404`; non-owner → `403`. Operation id `environments.delete`. `documents` counts every row removed, soft-deleted ones included; the `GET` counts only live ones.
- Produces: `ENVIRONMENT_DELETED = 'environment.deleted'`, `EnvironmentDeletedEvent = { projectId: string; envId: string; key: string }`; `DeliveryCacheService.invalidateEnvironment(projectId, envId)`.
- Produces: `EnvironmentDeletionService.counts(environment) → Promise<{ documents: number; keys: number }>` and `.remove(environment) → Promise<{ documents: number; versions: number; keys: number }>`.
- Consumes: `EnvironmentsService.byKey` (the 404), `ProjectRoleGuard`/`RequireRole`, the `Document`, `DocumentVersion`, `ApiKey` models, `MembershipsService` for the editor in tests.

- [ ] **Step 1: RED — the cache forgets one environment**

Append to the `keys` describe in `apps/api/test/delivery-cache.spec.ts` (or as its own `describe('invalidateEnvironment')` at the same level):

```ts
  describe('invalidateEnvironment', () => {
    it('forgets one environment’s content and retires its listings, leaving the others alone', async () => {
      const gone = cache.contentKey('p1', 'e1', 'landing/hero', 'en', 0)
      const kept = cache.contentKey('p1', 'e2', 'landing/hero', 'en', 0)
      await redis.set(gone, '{}')
      await redis.set(kept, '{}')
      const before = await cache.generation('e1')

      await cache.invalidateEnvironment('p1', 'e1')

      expect(await redis.exists(gone)).toBe(0)
      expect(await redis.exists(kept)).toBe(1)
      expect(await cache.generation('e1')).toBe(before + 1)
      expect(await cache.generation('e2')).toBe(0)
    })
  })
```

Run: `npm test -w apps/api -- test/delivery-cache.spec.ts -t invalidateEnvironment`
Expected: FAIL — `cache.invalidateEnvironment is not a function`.

- [ ] **Step 2: GREEN — the cache method, the event, the listener**

In `apps/api/src/delivery/delivery-cache.service.ts`, after `invalidateProject`:

```ts
  /**
   * Forgets everything cached for one environment, because the environment is
   * gone.
   *
   * The content is purged by pattern and the listings retired by generation,
   * exactly as `invalidateProject` does for one environment of many. The
   * generation key itself is kept: it has no expiry on purpose (see
   * `generation`), and a counter for an id nobody will address again costs a
   * few bytes, whereas deleting it would let a re-created environment with a
   * recycled id start at zero under listings that never expired.
   */
  async invalidateEnvironment(projectId: string, envId: string): Promise<void> {
    await this.purge(`q:c:${projectId}:${envId}:*`)
    await this.bumpGeneration(envId)
  }
```

Create `apps/api/src/environments/environments.events.ts`:

```ts
/**
 * The name of the event an environment's deletion raises, once committed.
 *
 * A constant for the reason `PUBLISH_CHANGED` is one: a subscriber that
 * misspells an event name simply never fires, and the symptom here would be a
 * delivery cache serving an environment that no longer exists for an hour.
 */
export const ENVIRONMENT_DELETED = 'environment.deleted'

/**
 * An environment that has been removed with everything in it.
 *
 * Raised after the transaction commits, never inside it — a listener that
 * purged a cache for a deletion that then rolled back would have thrown away
 * answers that were still right. Ids as strings, like `PublishChangedEvent`,
 * because a listener is most likely a cache building a key out of them. `key`
 * rides along for a listener that reports rather than caches — the parked
 * webhooks spec reserves this event and would want the name a person knows.
 */
export type EnvironmentDeletedEvent = {
  projectId: string
  envId: string
  key: string
}
```

In `apps/api/src/delivery/delivery-invalidation.listener.ts` import `{ ENVIRONMENT_DELETED, type EnvironmentDeletedEvent } from '../environments/environments.events'`, extend the class docblock with a fourth subscription paragraph — "An environment's deletion is the fourth: every cached answer addressed to it is retired at once, and its keys have already been revoked, so what remains is only the TTL's worth of entries a reader with a stale key could not reach anyway." — and add:

```ts
  @OnEvent(ENVIRONMENT_DELETED)
  async onEnvironmentDeleted(event: EnvironmentDeletedEvent): Promise<void> {
    try {
      await this.cache.invalidateEnvironment(event.projectId, event.envId)
    } catch (err) {
      this.report(`environment ${event.key} (${event.envId})`, err)
    }
  }
```

Run: `npm test -w apps/api -- test/delivery-cache.spec.ts`
Expected: PASS.

- [ ] **Step 3: RED — the routes**

Create `apps/api/test/environments.e2e-spec.ts`:

```ts
import request from 'supertest'
import { basicAuth, createKey, createProject, delivery, docs, registerAndLogin } from './helpers/factory'
import type { TestKey, TestProject } from './helpers/factory'
import { withTestApp } from './setup'

describe('environment deletion', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())

  let cookie: string[]
  let editorCookie: string[]
  let project: TestProject
  let stagingId: string
  let boundDelivery: TestKey
  let boundCli: TestKey
  let anywhere: TestKey

  beforeAll(async () => {
    ctx = await withTestApp()
    const owner = await registerAndLogin(ctx.app)
    cookie = owner.cookie
    project = await createProject(ctx.app, cookie, { slug: 'envs', name: 'Envs' })

    const editor = await registerAndLogin(ctx.app)
    editorCookie = editor.cookie
    await http()
      .post(`/api/v1/projects/${project.slug}/members`)
      .set('Cookie', cookie)
      .send({ email: editor.user.email, role: 'editor' })
      .expect(201)

    const created = await http()
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)
    stagingId = created.body.id

    // Two documents in staging, one of them saved twice, one published; one
    // document in main that must survive.
    const staging = docs(ctx.app, cookie, project.slug, 'staging')
    await staging.put('landing/hero', 'en', { type: 'json', content: { v: 1 } }).expect(200)
    await staging.put('landing/hero', 'en', { type: 'json', content: { v: 2 } }).expect(200)
    await staging.put('docs/intro', 'en', { type: 'md', content: '# Intro' }).expect(200)
    await staging.publish([{ key: 'landing/hero', locale: 'en' }]).expect(200)
    const main = docs(ctx.app, cookie, project.slug, 'main')
    await main.put('landing/hero', 'en', { type: 'json', content: { v: 1 } }).expect(200)

    boundDelivery = await createKey(ctx.app, cookie, project.slug, {
      name: 'Staging site',
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'staging',
    })
    boundCli = await createKey(ctx.app, cookie, project.slug, {
      name: 'Staging CI',
      scopes: ['content:read', 'content:write'],
      env: 'staging',
    })
    anywhere = await createKey(ctx.app, cookie, project.slug, {
      name: 'Anywhere',
      scopes: ['content:read'],
    })
  }, 30_000)
  afterAll(async () => {
    await ctx?.close()
  })

  it('reports how many live documents and unrevoked keys an environment holds', async () => {
    const staging = await http()
      .get(`/api/v1/projects/${project.slug}/environments/staging`)
      .set('Cookie', cookie)
      .expect(200)
    expect(staging.body).toMatchObject({
      id: stagingId,
      key: 'staging',
      name: 'Staging',
      isDefault: false,
      documents: 2,
      keys: 2,
    })
    // The project-wide key belongs to no environment, so main counts none.
    const main = await http()
      .get(`/api/v1/projects/${project.slug}/environments/main`)
      .set('Cookie', cookie)
      .expect(200)
    expect(main.body).toMatchObject({ key: 'main', documents: 1, keys: 0 })

    // A key may read it, like the list; an unknown key is a 404.
    await http()
      .get(`/api/v1/projects/${project.slug}/environments/staging`)
      .set('Authorization', basicAuth(anywhere.keyId, anywhere.secret))
      .expect(200)
    await http()
      .get(`/api/v1/projects/${project.slug}/environments/nope`)
      .set('Cookie', cookie)
      .expect(404)
  })

  it('refuses to delete main, on the env field', async () => {
    const res = await http()
      .delete(`/api/v1/projects/${project.slug}/environments/main`)
      .set('Cookie', cookie)
      .expect(422)
    expect(res.body).toEqual({
      error: 'validation_failed',
      message: 'Could not delete the environment.',
      fields: { env: 'The main environment cannot be deleted.' },
    })
  })

  it('answers 404 for an environment the project does not have, and 403 for an editor', async () => {
    await http()
      .delete(`/api/v1/projects/${project.slug}/environments/nope`)
      .set('Cookie', cookie)
      .expect(404)
    const res = await http()
      .delete(`/api/v1/projects/${project.slug}/environments/staging`)
      .set('Cookie', editorCookie)
      .expect(403)
    expect(res.body).toEqual({ error: 'forbidden', message: 'This needs the owner role.' })
  })

  it('deletes the environment, its content and its keys, and forgets its cache', async () => {
    // Warm the delivery cache so there is something to forget.
    const site = delivery(ctx.app, project.slug, 'staging', basicAuth(boundDelivery.keyId, boundDelivery.secret))
    await site.content('landing/hero', { locale: 'en' }).expect(200)
    expect(await ctx.redis.keys(`q:c:${project.id}:${stagingId}:*`)).not.toEqual([])
    const generationBefore = Number((await ctx.redis.get(`q:gen:${stagingId}`)) ?? 0)

    const res = await http()
      .delete(`/api/v1/projects/${project.slug}/environments/staging`)
      .set('Cookie', cookie)
      .expect(200)
    expect(res.body).toEqual({ deleted: { documents: 2, versions: 3, keys: 2 } })

    // The row is gone, from the list and by key.
    const list = await http()
      .get(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
      .expect(200)
    expect(list.body.map((env: { key: string }) => env.key)).toEqual(['main'])
    await http()
      .get(`/api/v1/projects/${project.slug}/environments/staging`)
      .set('Cookie', cookie)
      .expect(404)

    // Main's content is untouched.
    const main = docs(ctx.app, cookie, project.slug, 'main')
    const listed = await main.list().expect(200)
    expect(listed.body.items.map((item: { key: string }) => item.key)).toEqual(['landing/hero'])

    // The bound keys are revoked and, their environment being gone, unnamed;
    // the project-wide key still works.
    const keys = await http()
      .get(`/api/v1/projects/${project.slug}/keys`)
      .set('Cookie', cookie)
      .expect(200)
    const byName = new Map(keys.body.map((key: { name: string }) => [key.name, key]))
    expect(byName.get('Staging site')).toMatchObject({ revokedAt: expect.any(String), env: null })
    expect(byName.get('Staging CI')).toMatchObject({ revokedAt: expect.any(String), env: null })
    expect(byName.get('Anywhere')).toMatchObject({ revokedAt: null })
    await http()
      .get(`/api/v1/projects/${project.slug}`)
      .set('Authorization', basicAuth(boundCli.keyId, boundCli.secret))
      .expect(401)
    await site.content('landing/hero', { locale: 'en' }).expect(401)

    // And the cache no longer holds an answer for it.
    expect(await ctx.redis.keys(`q:c:${project.id}:${stagingId}:*`)).toEqual([])
    expect(Number(await ctx.redis.get(`q:gen:${stagingId}`))).toBe(generationBefore + 1)
  })

  it('deleting twice answers 404 the second time', async () => {
    await http()
      .delete(`/api/v1/projects/${project.slug}/environments/staging`)
      .set('Cookie', cookie)
      .expect(404)
  })
})
```

Run: `npm test -w apps/api -- test/environments.e2e-spec.ts`
Expected: FAIL — both `:env` routes answer 404 (no route), so the detail case fails first.

- [ ] **Step 4: GREEN — views, service, controller, module**

In `apps/api/src/environments/views.ts` add:

```ts
/** What an environment holds, for a client to name before asking whether to delete it. */
export type EnvironmentCounts = {
  /** Live documents: every key in every locale, deleted ones excluded. */
  documents: number
  /** Keys bound to this environment that still authenticate. */
  keys: number
}

export type EnvironmentDetailView = EnvironmentView & EnvironmentCounts

/** What a deletion removed. `documents` counts every row, soft-deleted ones included. */
export type DeletedCounts = { documents: number; versions: number; keys: number }

export type EnvironmentDeletion = { deleted: DeletedCounts }

export function toEnvironmentDetailView(
  environment: EnvironmentDocument,
  counts: EnvironmentCounts,
): EnvironmentDetailView {
  return { ...toEnvironmentView(environment), ...counts }
}
```

In `apps/api/src/environments/views.schema.ts` add:

```ts
/** `EnvironmentDetailView`: the environment with what it holds. */
export const environmentDetailViewSchema = environmentViewSchema
  .extend({
    /** Live documents in every locale; a deleted document is not counted. */
    documents: z.number().int().nonnegative(),
    /** Keys bound to this environment that have not been revoked. */
    keys: z.number().int().nonnegative(),
  })
  .meta({
    description:
      'One environment and what it holds — what a client names before asking whether ' +
      'to delete it.',
  })

/** `EnvironmentDeletion`: what `DELETE …/environments/{env}` removed. */
export const environmentDeletionSchema = z
  .strictObject({
    deleted: z.strictObject({
      /** Every document row of the environment, deleted-but-recoverable ones included. */
      documents: z.number().int().nonnegative(),
      versions: z.number().int().nonnegative(),
      /** Keys bound to it that were still live and are now revoked. */
      keys: z.number().int().nonnegative(),
    }),
  })
  .meta({ description: 'What deleting an environment removed, as counts.' })
```

In `apps/api/src/openapi/components.ts` register both (alphabetical):

```ts
import {
  environmentDeletionSchema,
  environmentDetailViewSchema,
  environmentViewSchema,
} from '../environments/views.schema'
// …
  EnvironmentDeletion: environmentDeletionSchema,
  EnvironmentDetailView: environmentDetailViewSchema,
  EnvironmentView: environmentViewSchema,
```

Create `apps/api/src/environments/environment-deletion.service.ts`:

```ts
import { Injectable, NotFoundException } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectConnection, InjectModel } from '@nestjs/mongoose'
import type { Connection, Model } from 'mongoose'
import { FieldValidationException } from '../common/errors/field-error'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../documents/schemas/document-version.schema'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import { ApiKey, type ApiKeyDocument } from '../keys/schemas/api-key.schema'
import { ENVIRONMENT_DELETED, type EnvironmentDeletedEvent } from './environments.events'
import { Environment, type EnvironmentDocument } from './schemas/environment.schema'
import type { DeletedCounts, EnvironmentCounts } from './views'

export const COULD_NOT_DELETE = 'Could not delete the environment.'
export const MAIN_CANNOT_BE_DELETED = 'The main environment cannot be deleted.'
const NO_SUCH_ENVIRONMENT = 'No such environment.'

/**
 * Taking an environment away, with everything addressed to it.
 *
 * Its own service rather than a method on `EnvironmentsService`, because it
 * is the one thing in the projects module that writes content: documents and
 * versions are deleted here, keys are revoked here. Keeping that in a class
 * whose whole name says so is what lets the rest of the module go on knowing
 * nothing about content.
 */
@Injectable()
export class EnvironmentDeletionService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Environment.name) private readonly environments: Model<EnvironmentDocument>,
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
    @InjectModel(ApiKey.name) private readonly keys: Model<ApiKeyDocument>,
    private readonly events: EventEmitter2,
  ) {}

  /** What a person is about to lose, in the two numbers they will recognise. */
  async counts(environment: EnvironmentDocument): Promise<EnvironmentCounts> {
    const scope = { projectId: environment.projectId, envId: environment._id }
    const [documents, keys] = await Promise.all([
      this.documents.countDocuments({ ...scope, deletedAt: null }).exec(),
      this.keys.countDocuments({ ...scope, revokedAt: null }).exec(),
    ])
    return { documents, keys }
  }

  /**
   * Removes the environment row, every document and version in it, and
   * revokes every key bound to it — all or nothing.
   *
   * One transaction, because every partial outcome is a broken project: an
   * environment with no row but with documents is content nothing can list,
   * and a row with no documents but live keys is a credential that opens an
   * empty door. Keys are revoked rather than deleted, exactly as `DELETE
   * /keys/{keyId}` does it: a revoked key is evidence, and its `keyId` must
   * not be free to be minted again. Hard-deletes for the content, unlike a
   * document's own soft delete: there is no environment left to revive
   * anything into.
   *
   * The event is raised after the commit and awaited, so the 200 is evidence
   * that no cached answer for this environment is addressable any more.
   */
  async remove(environment: EnvironmentDocument): Promise<DeletedCounts> {
    if (environment.isDefault) {
      throw new FieldValidationException({ env: MAIN_CANNOT_BE_DELETED }, COULD_NOT_DELETE)
    }
    const scope = { projectId: environment.projectId, envId: environment._id }

    const session = await this.connection.startSession()
    let deleted: DeletedCounts | undefined
    try {
      // `withTransaction` rather than a manual start/commit/abort: it retries
      // the whole callback on the transient errors a replica set raises.
      await session.withTransaction(async () => {
        const documents = await this.documents.deleteMany(scope, { session })
        const versions = await this.versions.deleteMany(scope, { session })
        const keys = await this.keys.updateMany(
          { ...scope, revokedAt: null },
          { $set: { revokedAt: new Date() } },
          { session },
        )
        const row = await this.environments.deleteOne({ _id: environment._id }, { session })
        // Somebody deleted it between the guard's lookup and this write. The
        // transaction aborts and the caller hears what a second attempt hears.
        if (row.deletedCount === 0) throw new NotFoundException(NO_SUCH_ENVIRONMENT)
        deleted = {
          documents: documents.deletedCount,
          versions: versions.deletedCount,
          keys: keys.modifiedCount,
        }
      })
    } finally {
      await session.endSession()
    }
    // Unreachable: `withTransaction` propagates whatever the callback threw.
    if (!deleted) throw new Error('The environment transaction committed nothing.')

    const event: EnvironmentDeletedEvent = {
      projectId: environment.projectId.toString(),
      envId: environment._id.toString(),
      key: environment.key,
    }
    await this.events.emitAsync(ENVIRONMENT_DELETED, event)
    return deleted
  }
}
```

In `apps/api/src/environments/environments.controller.ts` add `Delete`, `Param` to the `@nestjs/common` import, import `EnvironmentDeletionService` and the new view helpers, inject the service, and add two routes after `create`:

```ts
import { Body, Controller, Delete, Get, Param, Post, Req, UseGuards } from '@nestjs/common'
// …
import { EnvironmentDeletionService } from './environment-deletion.service'
import {
  toEnvironmentDetailView,
  toEnvironmentView,
  type EnvironmentDeletion,
  type EnvironmentDetailView,
  type EnvironmentView,
} from './views'
// …
  constructor(
    private readonly environments: EnvironmentsService,
    private readonly deletion: EnvironmentDeletionService,
  ) {}
```

```ts
  @Get(':env')
  @RequireRole('viewer')
  @ApiRoute({
    id: 'environments.get',
    summary: 'Read an environment',
    description:
      'One environment, with how many live documents and unrevoked keys it holds — ' +
      'what a client names before asking whether to delete it. Any member or key of ' +
      'the project may read it, as with the list.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env'],
    status: 200,
    response: view('EnvironmentDetailView'),
    responseDescription: 'The environment and its counts.',
    errors: ['forbidden', 'notFound'],
  })
  async read(@Req() req: Request, @Param('env') env: string): Promise<EnvironmentDetailView> {
    const environment = await this.environments.byKey(projectOf(req)._id.toString(), env)
    return toEnvironmentDetailView(environment, await this.deletion.counts(environment))
  }

  /**
   * Owners only, and never `main`: an environment is what published content is
   * addressed by, and the one every project starts with is the one every
   * delivery URL, key and working copy assumes exists.
   */
  @Delete(':env')
  @RequireRole('owner')
  @ApiRoute({
    id: 'environments.delete',
    summary: 'Delete an environment',
    description:
      'Owners only. Removes the environment and, in the same transaction, every ' +
      'document and version in it, and revokes every key bound to it — a revoked key ' +
      'stays in the key list with a `revokedAt` and, its environment being gone, ' +
      '`env: null`. After the commit every cached delivery answer for the environment ' +
      'is retired. `main` cannot be deleted: 422 on `env`. The counts say what went: ' +
      '`documents` is every row removed, deleted-but-recoverable ones included, so it ' +
      'may exceed what `GET …/environments/{env}` counted as live.',
    auth: [SESSION_AUTH],
    params: ['project', 'env'],
    status: 200,
    response: view('EnvironmentDeletion'),
    responseDescription: 'What was removed.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async remove(@Req() req: Request, @Param('env') env: string): Promise<EnvironmentDeletion> {
    const environment = await this.environments.byKey(projectOf(req)._id.toString(), env)
    return { deleted: await this.deletion.remove(environment) }
  }
```

In `apps/api/src/projects/projects.module.ts` register the version model, the service, and export it:

```ts
import {
  DocumentVersion,
  DocumentVersionSchema,
} from '../documents/schemas/document-version.schema'
import { EnvironmentDeletionService } from '../environments/environment-deletion.service'
// …
      { name: Document.name, schema: DocumentSchema },
      // Written from here in one place only: `EnvironmentDeletionService`.
      { name: DocumentVersion.name, schema: DocumentVersionSchema },
    ]),
  ],
  controllers: [ProjectsController, MembersController, EnvironmentsController, KeysController],
  providers: [
    ProjectsService,
    MembershipsService,
    EnvironmentsService,
    EnvironmentDeletionService,
    ProjectRoleGuard,
  ],
```

Amend the comment on the `Document` entry from Task 1 to "Read for the locale-in-use check; written only by `EnvironmentDeletionService`."

In `apps/api/test/openapi.spec.ts` add to `ROUTES` directly after `'/api/v1/projects/{project}/environments'`:

```ts
  '/api/v1/projects/{project}/environments/{env}',
```

In `apps/api/test/views.e2e-spec.ts` import `environmentDeletionSchema, environmentDetailViewSchema` beside `environmentViewSchema` and extend the environment case:

```ts
  it('answers environment routes as `EnvironmentView`, its detail and its deletion describe', async () => {
    const list = await request(app.getHttpServer())
      .get(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', owner.cookie)
    expect(list.status).toBe(200)
    expectMatches(z.array(environmentViewSchema), list.body)

    const detail = await request(app.getHttpServer())
      .get(`/api/v1/projects/${project.slug}/environments/main`)
      .set('Cookie', owner.cookie)
    expect(detail.status).toBe(200)
    expectMatches(environmentDetailViewSchema, detail.body)

    await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', owner.cookie)
      .send({ key: 'scratch', name: 'Scratch' })
      .expect(201)
    const removed = await request(app.getHttpServer())
      .delete(`/api/v1/projects/${project.slug}/environments/scratch`)
      .set('Cookie', owner.cookie)
    expect(removed.status).toBe(200)
    expectMatches(environmentDeletionSchema, removed.body)
  })
```

Run: `npm test -w apps/api -- test/environments.e2e-spec.ts test/views.e2e-spec.ts test/keys.e2e-spec.ts test/projects.e2e-spec.ts`
Expected: PASS.

- [ ] **Step 5: Regenerate the contract, lint, whole suite**

```bash
npm run openapi && npm run api:types
npm run lint
npm test -w apps/api
```

Expected: `openapi.json` gains `GET`/`DELETE …/environments/{env}`, `EnvironmentDetailView`, `EnvironmentDeletion`; everything green.

- [ ] **Step 6: Commit**

```bash
git add apps/api/src/environments apps/api/src/delivery apps/api/src/projects/projects.module.ts apps/api/src/openapi/components.ts apps/api/test/environments.e2e-spec.ts apps/api/test/delivery-cache.spec.ts apps/api/test/views.e2e-spec.ts apps/api/test/openapi.spec.ts openapi.json apps/dashboard/src/api/schema.d.ts
git commit -m "feat(api): delete an environment and everything in it

An environment could be created and never removed, so a throwaway
branch stayed in every switcher forever. DELETE /environments/{env}
removes the row, its documents and versions, and revokes the keys bound
to it in one transaction, then retires the delivery cache for it through
a post-commit ENVIRONMENT_DELETED event; main is refused with a 422.
GET /environments/{env} answers the live document and key counts first,
so a client can say what goes before it asks."
```

---

### Task 3: Dashboard — pick project locales from the catalogue

**Files:**
- Create: `apps/dashboard/src/api/hooks/locales.ts`, `apps/dashboard/src/components/settings/locale-picker.tsx`, `apps/dashboard/test/settings/locale-picker.test.tsx`
- Modify: `apps/dashboard/src/api/keys.ts:10-13`, `apps/dashboard/src/api/errors.ts:12-30,55-70`, `apps/dashboard/src/components/settings/project-form.tsx` (whole file), `apps/dashboard/src/routes/_app/projects.new.tsx:1-50,80-110`, `apps/dashboard/test/msw/fixtures.ts:1-30,120-140`, `apps/dashboard/test/msw/handlers.ts:36-50,250-310`
- Test: `apps/dashboard/test/settings/project.test.tsx`, `apps/dashboard/test/routes/projects.test.tsx:53-110`, `apps/dashboard/test/api/errors.test.ts:75-105`, `apps/dashboard/e2e/flow.spec.ts:50-56`

**Interfaces:**
- Consumes (Task 1, already in `schema.d.ts`): `operations['locales.list']` → `components['schemas']['LocaleCatalogue']` = `{ items: LocaleView[] }`, `LocaleView = { tag, name, nativeName, direction }`; `POST /projects` and `PATCH /projects/{p}` 422 on `locales.N`/`defaultLocale` with `Choose a locale from the list.`; `PATCH` 409 `{ error: 'in_use', message, usedBy: [{ env, key }] }`.
- Produces: `localesQuery()` (key `qk.locales()`, `staleTime` one hour) and `useLocales()` → `UseQueryResult<LocaleView[]>` from `src/api/hooks/locales.ts`.
- Produces: `LocalePicker({ value: string[]; onChange(next: string[]): void; onBlur?(): void; label: string; wiring: FieldWiring })`, `DefaultLocaleSelect`, `localeName(tag, catalogue)`, `underLocales(fields)`, `asLocaleRefusal(err)`, and the sentences `LOADING = 'Loading locales…'`, `FAILED = 'Could not load the list of locales.'`, `NO_MATCH = 'No locales match.'` from `src/components/settings/locale-picker.tsx`.
- Produces: `ApiError.usedBy: UsedBy[]` where `UsedBy = { key: string; locale?: string; env?: string }` — additive; every existing reader uses `.key` only.
- Produces (msw): `fx.locales` (20 entries), `GET /api/v1/locales`, catalogue and in-use rules on `POST`/`PATCH /projects`.

- [ ] **Step 1: The hook, the key and the wider `usedBy`**

In `apps/dashboard/src/api/keys.ts` add to `qk`:

```ts
  locales: () => ['locales'] as const,
```

Create `apps/dashboard/src/api/hooks/locales.ts`:

```ts
import { queryOptions, useQuery } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { components } from '../schema'

export type LocaleView = components['schemas']['LocaleView']

/**
 * The locales a project may choose from.
 *
 * One entry for the whole session: the API compiles the list in and caches it
 * for an hour, and a picker that refetched it on every mount would be asking
 * a question whose answer changes with a deploy. Unwrapped to the items here,
 * because nothing on screen wants the envelope.
 */
export const localesQuery = () =>
  queryOptions({
    queryKey: qk.locales(),
    queryFn: async (): Promise<LocaleView[]> => (await api.GET('/api/v1/locales')).data!.items,
    staleTime: 60 * 60 * 1000,
  })

export const useLocales = () => useQuery(localesQuery())
```

In `apps/dashboard/src/api/errors.ts` replace the `usedBy` parameter type and `readUsedBy`:

```ts
/**
 * One thing standing in the way of a refusal.
 *
 * Two envelopes carry this: a document that other documents reference
 * (`{ key, locale }`), and a locale that still has documents (`{ env, key }`).
 * The key is what every reader puts in a sentence, so it is the one field
 * that is always there.
 */
export type UsedBy = { key: string; locale?: string; env?: string }
```

```ts
    readonly usedBy: UsedBy[] = [],
```

```ts
function readUsedBy(value: unknown): UsedBy[] {
  if (!Array.isArray(value)) return []
  const usedBy: UsedBy[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue
    const { key, locale, env } = entry as { key?: unknown; locale?: unknown; env?: unknown }
    if (typeof key !== 'string') continue
    usedBy.push({
      key,
      ...(typeof locale === 'string' ? { locale } : {}),
      ...(typeof env === 'string' ? { env } : {}),
    })
  }
  return usedBy
}
```

Add to `apps/dashboard/test/api/errors.test.ts`, beside the existing `usedBy` cases (the `inUse` helper there builds a 409 body from whatever `usedBy` is passed):

```ts
  it('reads the locale refusal’s usedBy, which names environments rather than locales', async () => {
    const err = await toApiError(
      inUse([{ env: 'main', key: 'landing/hero' }, { env: 7, key: 'x' }, { key: 'lone' }]),
    )
    expect(err.usedBy).toEqual([{ env: 'main', key: 'landing/hero' }, { key: 'x' }, { key: 'lone' }])
  })
```

Run: `npm test -w apps/dashboard -- test/api/errors.test.ts`
Expected: PASS (the existing `{ key, locale }` assertions still hold — `toEqual` treats an absent optional field as equal).

- [ ] **Step 2: The msw double learns the catalogue and the two rules**

In `apps/dashboard/test/msw/fixtures.ts` add the type export and the fixture (a 20-entry subset in the API's order):

```ts
export type LocaleView = Schemas['LocaleView']
```

```ts
  /** A subset of the API's catalogue, in its order: enough to search, too many to scroll. */
  locales: [
    { tag: 'af', name: 'Afrikaans', nativeName: 'Afrikaans', direction: 'ltr' },
    { tag: 'ar', name: 'Arabic', nativeName: 'العربية', direction: 'rtl' },
    { tag: 'de', name: 'German', nativeName: 'Deutsch', direction: 'ltr' },
    { tag: 'de-CH', name: 'German (Switzerland)', nativeName: 'Deutsch (Schweiz)', direction: 'ltr' },
    { tag: 'en', name: 'English', nativeName: 'English', direction: 'ltr' },
    { tag: 'en-GB', name: 'English (United Kingdom)', nativeName: 'English (United Kingdom)', direction: 'ltr' },
    { tag: 'en-US', name: 'English (United States)', nativeName: 'English (United States)', direction: 'ltr' },
    { tag: 'es', name: 'Spanish', nativeName: 'español', direction: 'ltr' },
    { tag: 'es-MX', name: 'Spanish (Mexico)', nativeName: 'español (México)', direction: 'ltr' },
    { tag: 'fr', name: 'French', nativeName: 'français', direction: 'ltr' },
    { tag: 'fr-CA', name: 'French (Canada)', nativeName: 'français (Canada)', direction: 'ltr' },
    { tag: 'he', name: 'Hebrew', nativeName: 'עברית', direction: 'rtl' },
    { tag: 'it', name: 'Italian', nativeName: 'italiano', direction: 'ltr' },
    { tag: 'ja', name: 'Japanese', nativeName: '日本語', direction: 'ltr' },
    { tag: 'ko', name: 'Korean', nativeName: '한국어', direction: 'ltr' },
    { tag: 'nl', name: 'Dutch', nativeName: 'Nederlands', direction: 'ltr' },
    { tag: 'pt-BR', name: 'Portuguese (Brazil)', nativeName: 'português (Brasil)', direction: 'ltr' },
    { tag: 'ru', name: 'Russian', nativeName: 'русский', direction: 'ltr' },
    { tag: 'zh-Hans', name: 'Chinese (Simplified)', nativeName: '中文（简体）', direction: 'ltr' },
    { tag: 'zh-Hant', name: 'Chinese (Traditional)', nativeName: '中文（繁體）', direction: 'ltr' },
  ] satisfies LocaleView[],
```

In `apps/dashboard/test/msw/handlers.ts` add the sentence constant beside the others:

```ts
const CHOOSE_FROM_LIST = 'Choose a locale from the list.'
```

two helpers near `refuse`:

```ts
/** The catalogue rule, as the API applies it: only tags not in `known` are checked. */
function offCatalogue(
  locales: string[],
  defaultLocale: string,
  known: ReadonlySet<string>,
): Record<string, string> {
  const tags = new Set(fx.locales.map((locale) => locale.tag))
  const fields: Record<string, string> = {}
  locales.forEach((locale, index) => {
    if (!known.has(locale) && !tags.has(locale)) fields[`locales.${index}`] = CHOOSE_FROM_LIST
  })
  if (!known.has(defaultLocale) && !tags.has(defaultLocale)) fields.defaultLocale = CHOOSE_FROM_LIST
  return fields
}

/** "Remove the 12 documents in de first." — the API's own wording, one clause per locale. */
function localeInUseMessage(uses: { locale: string; documents: number }[]): string {
  const clauses = uses.map(
    ({ locale, documents }) =>
      `the ${documents} ${documents === 1 ? 'document' : 'documents'} in ${locale}`,
  )
  const joined =
    clauses.length <= 1
      ? clauses.join('')
      : `${clauses.slice(0, -1).join(', ')} and ${clauses[clauses.length - 1]}`
  return `Remove ${joined} first.`
}
```

the catalogue route, placed in the projects section before `http.get('/api/v1/projects', …)`:

```ts
  // ── locales ───────────────────────────────────────────────────────────────
  http.get('/api/v1/locales', () => {
    const me = session()
    return isResponse(me) ? me : HttpResponse.json({ items: fx.locales })
  }),
```

in `POST /api/v1/projects`, after `const defaultLocale = …` and before the default-listed check:

```ts
    const off = offCatalogue(locales, defaultLocale, new Set())
    if (Object.keys(off).length > 0) return invalid(off, COULD_NOT_CREATE_PROJECT)
```

and in `PATCH /api/v1/projects/:project`, after `const updated = …` and before the default-listed check:

```ts
    const previous = state.projects[index]
    const off = offCatalogue(updated.locales, updated.defaultLocale, new Set(previous.locales))
    if (Object.keys(off).length > 0) return invalid(off, COULD_NOT_UPDATE_PROJECT)
```

then after the default-listed check and before `state.projects[index] = updated`:

```ts
    // A locale with live documents stays. The double has one environment's
    // worth of documents, all of them in `main`.
    const removed = previous.locales.filter((locale) => !updated.locales.includes(locale))
    const live = [...state.documents.values()].filter((document) =>
      removed.includes(document.locale),
    )
    if (live.length > 0) {
      const counts = new Map<string, number>()
      for (const document of live) {
        counts.set(document.locale, (counts.get(document.locale) ?? 0) + 1)
      }
      const uses = [...counts]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([locale, documents]) => ({ locale, documents }))
      return HttpResponse.json(
        {
          error: 'in_use',
          message: localeInUseMessage(uses),
          usedBy: live.slice(0, 50).map((document) => ({ env: 'main', key: document.key })),
        },
        { status: 409 },
      )
    }
```

- [ ] **Step 3: RED — the settings form uses a picker**

Replace the two locale tests in `apps/dashboard/test/settings/project.test.tsx` and add the rest. The name-change test and the two role tests stay exactly as they are; the file becomes:

```tsx
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'
import { FAILED, LOADING } from '@/components/settings/locale-picker'
import { copy } from '@/lib/copy'

/** The chip list, which is the value of the Locales field as a person sees it. */
const chips = () => screen.getByRole('list', { name: 'Chosen locales' })

async function pick(tag: string, typed: string) {
  const box = await screen.findByRole('combobox', { name: 'Locales' })
  await userEvent.type(box, typed)
  await userEvent.click(await screen.findByRole('option', { name: new RegExp(`· ${tag}$`) }))
}

describe('/settings (the project itself)', () => {
  it('saves a name change and the shell says so straight away', async () => {
    // … unchanged …
  })

  it('shows the project’s locales as named chips, with the default chosen among them', async () => {
    await renderRoute('/p/acme/settings')
    expect(await screen.findByRole('button', { name: 'Remove English' })).toBeInTheDocument()
    expect(within(chips()).getByRole('button', { name: 'Remove German' })).toBeInTheDocument()
    const defaultLocale = screen.getByLabelText('Default locale') as HTMLSelectElement
    expect(defaultLocale.value).toBe('en')
    expect([...defaultLocale.options].map((option) => option.textContent)).toEqual([
      'English (en)',
      'German (de)',
    ])
  })

  it('adds a locale from the catalogue, by name, and saves it', async () => {
    await renderRoute('/p/acme/settings')
    await pick('fr', 'fren')
    expect(within(chips()).getByRole('button', { name: 'Remove French' })).toBeInTheDocument()
    // Chosen locales leave the list of offers.
    await userEvent.type(screen.getByRole('combobox', { name: 'Locales' }), 'fr')
    expect(screen.queryByRole('option', { name: /· fr$/ })).toBeNull()
    expect(screen.getByRole('option', { name: /· fr-CA$/ })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')

    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('Saved.')).toBeInTheDocument()
    expect(state.projects[0].locales).toEqual(['en', 'de', 'fr'])
  })

  it('picks from the keyboard alone', async () => {
    await renderRoute('/p/acme/settings')
    const box = await screen.findByRole('combobox', { name: 'Locales' })
    await userEvent.type(box, 'ja')
    expect(box).toHaveAttribute('aria-expanded', 'true')
    await userEvent.keyboard('{ArrowDown}')
    expect(box).toHaveAttribute(
      'aria-activedescendant',
      screen.getByRole('option', { name: /· ja$/ }).id,
    )
    await userEvent.keyboard('{Enter}')
    expect(within(chips()).getByRole('button', { name: 'Remove Japanese' })).toBeInTheDocument()
    expect(box).toHaveValue('')
    expect(box).toHaveAttribute('aria-expanded', 'false')
  })

  it('moves the default to another chosen locale', async () => {
    await renderRoute('/p/acme/settings')
    await userEvent.selectOptions(await screen.findByLabelText('Default locale'), 'de')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('Saved.')).toBeInTheDocument()
    expect(state.projects[0].defaultLocale).toBe('de')
  })

  it('refuses to drop the locale that is still the default, under Locales', async () => {
    await renderRoute('/p/acme/settings')
    await userEvent.click(await screen.findByRole('button', { name: 'Remove English' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    // The API's own sentence, said before the round trip that would say it.
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Locales' })).toHaveAccessibleDescription(
        /Keep en: it is the project's default locale\. Change the default locale first\./,
      ),
    )
    expect(state.projects[0].locales).toEqual(['en', 'de'])
  })

  it('says a locale still has documents, under Locales, naming the first of them', async () => {
    await renderRoute('/p/acme/settings')
    await userEvent.click(await screen.findByRole('button', { name: 'Remove German' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Locales' })).toHaveAccessibleDescription(
        /Remove the 1 document in de first\. Among them: landing\/hero\./,
      ),
    )
    expect(screen.queryByTestId('form-banner')).toBeNull()
    expect(state.projects[0].locales).toEqual(['en', 'de'])
  })

  it('lets a locale go once nothing is written in it', async () => {
    state.documents.delete(documentId('landing/hero', 'de'))
    await renderRoute('/p/acme/settings')
    await userEvent.click(await screen.findByRole('button', { name: 'Remove German' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('Saved.')).toBeInTheDocument()
    expect(state.projects[0].locales).toEqual(['en'])
  })

  it('keeps the chips editable while the catalogue loads', async () => {
    server.use(http.get('/api/v1/locales', async () => delay('infinite')))
    await renderRoute('/p/acme/settings')
    // Without names the chips fall back to the tag — still removable.
    await userEvent.click(await screen.findByRole('button', { name: 'Remove de' }))
    expect(screen.queryByRole('button', { name: 'Remove de' })).toBeNull()
    await userEvent.click(screen.getByRole('combobox', { name: 'Locales' }))
    // The picker's own live region; the page may hold other status regions.
    expect(screen.getAllByRole('status').map((region) => region.textContent)).toContain(LOADING)
  })

  it('says when the catalogue could not be loaded, under the field, and tries again', async () => {
    let attempts = 0
    server.use(
      http.get('/api/v1/locales', () => {
        attempts += 1
        if (attempts === 1) {
          return HttpResponse.json(
            { error: 'internal', message: 'No list today.' },
            { status: 500 },
          )
        }
        return HttpResponse.json({
          items: [
            { tag: 'de', name: 'German', nativeName: 'Deutsch', direction: 'ltr' },
            { tag: 'en', name: 'English', nativeName: 'English', direction: 'ltr' },
            { tag: 'fr', name: 'French', nativeName: 'français', direction: 'ltr' },
          ],
        })
      }),
    )
    await renderRoute('/p/acme/settings')
    const box = await screen.findByRole('combobox', { name: 'Locales' })
    await waitFor(() => expect(box).toHaveAccessibleDescription(new RegExp(FAILED)))
    expect(screen.queryByRole('alert')).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: copy.tryAgain }))
    await waitFor(() => expect(box).not.toHaveAccessibleDescription(new RegExp(FAILED)))
    await pick('fr', 'fr')
    expect(within(chips()).getByRole('button', { name: 'Remove French' })).toBeInTheDocument()
  })

  it('says the role could not be worked out, rather than that you are not an owner', async () => {
    // … unchanged …
  })

  it('shows nothing to change to somebody who is not an owner', async () => {
    // … unchanged …
  })
})
```

Run: `npm test -w apps/dashboard -- test/settings/project.test.tsx`
Expected: FAIL — no combobox named Locales; the two old text-input assertions are gone.

- [ ] **Step 4: GREEN — the picker**

Create `apps/dashboard/src/components/settings/locale-picker.tsx`:

```tsx
import { useId, useMemo, useState, type ComponentProps } from 'react'
import { cn } from 'cn'
import { X } from 'lucide-react'
import { ApiError, isApiError, nameKeys } from '@/api/errors'
import { useLocales, type LocaleView } from '@/api/hooks/locales'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { copy } from '@/lib/copy'
import type { FieldWiring } from '@/components/form/field'

/** What the popup says instead of options, in the three states that have none. */
export const LOADING = 'Loading locales…'
export const FAILED = 'Could not load the list of locales.'
export const NO_MATCH = 'No locales match.'

/** A locale's English name, or its tag while the catalogue is not there to ask. */
export function localeName(tag: string, catalogue: LocaleView[] | undefined): string {
  return catalogue?.find((locale) => locale.tag === tag)?.name ?? tag
}

interface LocalePickerProps {
  /** The chosen tags, in the order they were chosen — which is the order the API keeps. */
  value: string[]
  onChange: (next: string[]) => void
  onBlur?: () => void
  /** The field's label, so the chip list and the popup can say what they are lists of. */
  label: string
  wiring: FieldWiring
}

/**
 * Which locales a project has, chosen from the catalogue.
 *
 * A combobox over `GET /locales` with the choices as chips above it, built by
 * hand exactly as `ref-picker.tsx` is and for the same reasons: cmdk pins
 * `aria-expanded` to `true`, and a hundred and forty entries is a list you
 * type into rather than scroll. Search is by English name, native name or
 * tag, case-insensitively, and a locale already chosen is not offered twice.
 *
 * The catalogue's four states are the picker's, not the form's. While it
 * loads the chips are drawn from the tags alone and stay removable; when it
 * fails the sentence goes under the field, wired as a description of the
 * box, with a way to try again — a banner would make a failed list look like
 * a failed save, and a form that locked up would keep somebody from removing
 * a locale because a different request did not come back.
 */
export function LocalePicker({ value, onChange, onBlur, label, wiring }: LocalePickerProps) {
  const locales = useLocales()
  const baseId = useId()
  const listId = `${baseId}-listbox`
  const failedId = `${baseId}-failed`
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  /** Which option the keyboard is on, or `null` for none — where an opened list starts. */
  const [active, setActive] = useState<number | null>(null)

  const catalogue = locales.data
  const matches = useMemo(() => {
    if (!catalogue) return []
    const needle = typed.trim().toLowerCase()
    return catalogue.filter(
      (locale) =>
        !value.includes(locale.tag) &&
        (needle === '' ||
          locale.tag.toLowerCase().includes(needle) ||
          locale.name.toLowerCase().includes(needle) ||
          locale.nativeName.toLowerCase().includes(needle)),
    )
  }, [catalogue, typed, value])

  // Open with nothing to offer is not expanded: there is no list to point
  // `aria-controls` at, and saying otherwise would announce a listbox that is
  // not there. The panel still says why it is empty.
  const expanded = open && matches.length > 0
  const at = active === null ? null : Math.min(active, matches.length - 1)
  const optionId = (index: number) => `${listId}-${index}`

  function close() {
    setOpen(false)
    setTyped('')
    setActive(null)
  }

  function choose(locale: LocaleView) {
    onChange([...value, locale.tag])
    close()
  }

  function remove(tag: string) {
    onChange(value.filter((chosen) => chosen !== tag))
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        return
      }
      // The first arrow lands on an end of the list: Down on the first, Up on the last.
      if (at === null) {
        setActive(event.key === 'ArrowDown' ? 0 : matches.length - 1)
        return
      }
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive(Math.max(0, Math.min(matches.length - 1, at + step)))
      return
    }
    if (event.key === 'Enter' && expanded && at !== null) {
      // Only with an option under the keyboard: Enter in a box somebody has
      // merely tabbed into belongs to the form.
      event.preventDefault()
      const locale = matches[at]
      if (locale) choose(locale)
      return
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      close()
    }
  }

  const announcement = !open
    ? ''
    : locales.isPending
      ? LOADING
      : locales.isError
        ? FAILED
        : matches.length === 0
          ? NO_MATCH
          : ''
  const describedBy =
    [wiring['aria-describedby'], locales.isError ? failedId : null].filter(Boolean).join(' ') ||
    undefined

  return (
    <div className="flex flex-col gap-2">
      {value.length > 0 ? (
        <ul aria-label={`Chosen ${label.toLowerCase()}`} className="flex flex-wrap gap-2">
          {value.map((tag) => (
            <li
              key={tag}
              className="flex items-center gap-1.5 rounded-full border py-0.5 pr-0.5 pl-3 text-sm"
            >
              <span>{localeName(tag, catalogue)}</span>
              <span className="font-mono text-xs text-muted-foreground">{tag}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-6 rounded-full"
                aria-label={`Remove ${localeName(tag, catalogue)}`}
                onClick={() => remove(tag)}
              >
                <X aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="relative">
        <Input
          {...wiring}
          role="combobox"
          aria-describedby={describedBy}
          aria-expanded={expanded}
          aria-controls={expanded ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={expanded && at !== null ? optionId(at) : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder="Search by name or tag"
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value)
            setOpen(true)
            // Typing is aiming: the best match is the one Enter should take.
            setActive(0)
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          // A click on an option would otherwise blur the box first and close
          // the list out from under the pointer — see `onMouseDown` below.
          onBlur={() => {
            close()
            onBlur?.()
          }}
          onKeyDown={onKeyDown}
        />

        {/* Mounted with the field and filled when there is something to say,
            never mounted with its message already in it. Visually hidden
            because the same sentence is drawn in the popup below. */}
        <p role="status" aria-live="polite" className="sr-only">
          {announcement}
        </p>

        {open ? (
          <div className="absolute top-full right-0 left-0 z-20 mt-1 rounded-md border bg-popover p-1 shadow-md">
            <p aria-hidden="true" className="px-2 py-1.5 text-sm text-muted-foreground empty:hidden">
              {announcement}
            </p>
            {expanded ? (
              <ul id={listId} role="listbox" aria-label={label} className="max-h-60 overflow-y-auto">
                {matches.map((locale, index) => (
                  <li
                    key={locale.tag}
                    id={optionId(index)}
                    role="option"
                    aria-selected={index === at}
                    className={cn(
                      'cursor-default rounded-sm px-2 py-1.5',
                      index === at && 'bg-muted',
                    )}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => choose(locale)}
                  >
                    <span className="block truncate text-sm">{locale.name}</span>
                    {/* Full contrast on the active row, as `ref-picker` does. */}
                    <span
                      dir={locale.direction}
                      className={cn(
                        'block truncate text-xs',
                        index === at ? 'text-foreground' : 'text-muted-foreground',
                      )}
                    >
                      {locale.nativeName} · {locale.tag}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>

      {locales.isError ? (
        <p id={failedId} className="flex flex-wrap items-center gap-x-2 text-sm text-destructive">
          {FAILED}
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto p-0"
            onClick={() => void locales.refetch()}
          >
            {copy.tryAgain}
          </Button>
        </p>
      ) : null}
    </div>
  )
}

interface DefaultLocaleSelectProps
  extends Omit<ComponentProps<'select'>, 'children'>,
    FieldWiring {
  /** The chosen locales, which are the only ones a default may be. */
  locales: string[]
  catalogue: LocaleView[] | undefined
}

/**
 * Which of the chosen locales every other one falls back to.
 *
 * A native select rather than a second combobox: the list is the handful the
 * person just chose, and the platform's own control labels and announces
 * itself. The current value is kept as an option even after its chip is
 * removed, so the rule "keep the default or move it first" is a message the
 * form can show rather than a value that silently jumped.
 */
export function DefaultLocaleSelect({ locales, catalogue, ...field }: DefaultLocaleSelectProps) {
  const current = typeof field.value === 'string' ? field.value : ''
  const options = current === '' || locales.includes(current) ? locales : [current, ...locales]
  return (
    <NativeSelect {...field}>
      {options.length === 0 ? <option value="">Choose the locales first</option> : null}
      {options.map((tag) => (
        <option key={tag} value={tag}>
          {localeName(tag, catalogue)} ({tag})
        </option>
      ))}
    </NativeSelect>
  )
}

/**
 * The API's `locales.3` under the one input this form has for locales.
 *
 * `useApiForm` would file `locales.3` as a nested path, which the `Field`
 * drawing the picker never reads. The first message wins, as in `zodToFields`.
 */
export function underLocales(fields: Record<string, string>): Record<string, string> {
  const placed: Record<string, string> = {}
  for (const [path, message] of Object.entries(fields)) {
    const key = /^locales\.\d+$/.test(path) ? 'locales' : path
    placed[key] ??= message
  }
  return placed
}

/**
 * A 409 `in_use` as a message under Locales.
 *
 * The refusal is about one input — the list somebody just took a locale out
 * of — so it belongs under that input, not in the banner. The API's sentence
 * counts the documents; the first keys follow it so there is somewhere to go.
 * Anything that is not that refusal is rethrown as it was.
 */
export function asLocaleRefusal(err: unknown): unknown {
  if (!isApiError(err) || err.code !== 'in_use') return err
  const keys = [...new Set(err.usedBy.map((use) => use.key))]
  const message = keys.length === 0 ? err.message : `${err.message} Among them: ${nameKeys(keys)}.`
  return new ApiError(err.status, err.code, err.message, { locales: message }, err.usedBy)
}
```

Rewrite `apps/dashboard/src/components/settings/project-form.tsx`:

```tsx
import { useMemo, useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { z } from 'zod'
import { useLocales } from '@/api/hooks/locales'
import { useUpdateProject } from '@/api/hooks/projects'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  asLocaleRefusal,
  DefaultLocaleSelect,
  LocalePicker,
  underLocales,
} from './locale-picker'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

/** The API's own sentence for a default that is not one of the locales. */
const DEFAULT_NOT_LISTED = 'Choose one of the project locales as the default.'

/**
 * And its sentence for the other way round — the same rule broken from the
 * other side, which is why the message is different: dropping `en` from the
 * list is a mistake about the list, not about the default.
 */
const keepDefault = (locale: string) =>
  `Keep ${locale}: it is the project's default locale. Change the default locale first.`

/**
 * The rule the API enforces, checked here first — and split the way the API
 * splits it, so being told twice is not being told two different things.
 *
 * Which field the message lands on depends on which one the person moved. The
 * API decides it from whether `defaultLocale` was in the body at all; the form
 * can do better, because it knows what the project's default was when the page
 * loaded and can compare.
 */
function projectSchema(currentDefault: string) {
  return z
    .object({
      name: z.string().trim().min(1, 'Enter a name for the project.'),
      defaultLocale: z.string().min(1, 'Choose the locale documents are written in first.'),
      locales: z.array(z.string()).min(1, 'Choose at least one locale.'),
    })
    .superRefine((values, ctx) => {
      if (values.locales.length === 0) return
      if (values.locales.includes(values.defaultLocale)) return
      if (values.defaultLocale === currentDefault) {
        ctx.addIssue({
          code: 'custom',
          path: ['locales'],
          message: keepDefault(values.defaultLocale),
        })
      } else {
        ctx.addIssue({ code: 'custom', path: ['defaultLocale'], message: DEFAULT_NOT_LISTED })
      }
    })
}

/**
 * A project's name and its locales. Never its slug: the API refuses to change
 * one, because it is the project's URL and every key, cached response and
 * checked-out working copy points at it.
 *
 * The locales are chosen from the catalogue rather than typed, and a locale
 * the API will not let go — one with documents in it — is refused under the
 * same field, with the first of those documents named.
 *
 * The router is invalidated on the way out rather than only the query cache:
 * the shell reads the project from its loader, so without it the sidebar and
 * the breadcrumb would go on showing the old name until the next navigation.
 */
export function ProjectForm({ project }: { project: ProjectView }) {
  const router = useRouter()
  const update = useUpdateProject(project.slug)
  const catalogue = useLocales()
  const [saved, setSaved] = useState(false)
  const schema = useMemo(() => projectSchema(project.defaultLocale), [project.defaultLocale])

  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: {
      name: project.name,
      defaultLocale: project.defaultLocale,
      locales: project.locales,
    },
    mutate: (values) => {
      // The confirmation is about the save that just happened, so it goes as
      // soon as another one is under way.
      setSaved(false)
      return update.mutateAsync(values).catch((err: unknown) => {
        throw asLocaleRefusal(err)
      })
    },
    fields: underLocales,
    onSuccess: (updated) => {
      setSaved(true)
      form.reset({
        name: updated.name,
        defaultLocale: updated.defaultLocale,
        locales: updated.locales,
      })
      void router.invalidate()
    },
  })
  const chosen = form.watch('locales')

  return (
    <div className="flex flex-col gap-4">
      {saved ? <Banner tone="success">Saved.</Banner> : null}

      <ApiForm form={form} onSubmit={submit} banner={banner}>
        <Field control={form.control} name="name" label="Name">
          {(field) => <Input autoComplete="off" {...field} />}
        </Field>
        <Field
          control={form.control}
          name="locales"
          label="Locales"
          help="Every locale this project is written in. Search the list by name or tag."
        >
          {({ value, onChange, onBlur, ref: _ref, name: _name, disabled: _disabled, ...wiring }) => (
            <LocalePicker
              value={value}
              onChange={onChange}
              onBlur={onBlur}
              label="Locales"
              wiring={wiring}
            />
          )}
        </Field>
        <Field
          control={form.control}
          name="defaultLocale"
          label="Default locale"
          help="The locale every other one falls back to."
        >
          {(field) => (
            <DefaultLocaleSelect locales={chosen} catalogue={catalogue.data} {...field} />
          )}
        </Field>
        <Button type="submit" disabled={pending}>
          Save changes
        </Button>
      </ApiForm>
    </div>
  )
}
```

Run: `npm test -w apps/dashboard -- test/settings/project.test.tsx`
Expected: PASS.

- [ ] **Step 5: RED then GREEN — the picker on its own, from the keyboard**

Create `apps/dashboard/test/settings/locale-picker.test.tsx`:

```tsx
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LocalePicker, NO_MATCH } from '@/components/settings/locale-picker'
import { FieldLayout } from '@/components/form/field'
import { renderWithProviders } from '../render'

/** The picker as a field owns it: the value lives outside and every edit comes back. */
function renderPicker(initial: string[] = ['en']) {
  const seen: { value: string[] } = { value: initial }
  function Harness() {
    const [value, setValue] = useState(initial)
    seen.value = value
    return (
      <FieldLayout label="Locales" help="Search the list.">
        {(wiring) => (
          <LocalePicker value={value} onChange={setValue} label="Locales" wiring={wiring} />
        )}
      </FieldLayout>
    )
  }
  return { seen, ...renderWithProviders(<Harness />) }
}

describe('the locale picker', () => {
  it('is a labelled combobox whose help still describes it', () => {
    renderPicker()
    const box = screen.getByRole('combobox', { name: 'Locales' })
    expect(box).toHaveAccessibleDescription('Search the list.')
    expect(box).toHaveAttribute('aria-expanded', 'false')
    expect(box).not.toHaveAttribute('aria-controls')
  })

  it('searches by English name, native name and tag', async () => {
    renderPicker()
    const box = screen.getByRole('combobox', { name: 'Locales' })
    await userEvent.type(box, 'deutsch')
    expect(await screen.findByRole('option', { name: /· de$/ })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /· de-CH$/ })).toBeInTheDocument()
    expect(screen.getAllByRole('option')).toHaveLength(2)
    await userEvent.clear(box)
    await userEvent.type(box, 'zh-Hant')
    expect(screen.getAllByRole('option')).toHaveLength(1)
    await userEvent.clear(box)
    await userEvent.type(box, 'klingon')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent(NO_MATCH)
    expect(box).toHaveAttribute('aria-expanded', 'false')
  })

  it('aims at the first match, arrows without leaving either end, and Enter picks', async () => {
    const { seen } = renderPicker()
    const box = screen.getByRole('combobox', { name: 'Locales' })
    await userEvent.type(box, 'french')
    // Typing is aiming: the best match is highlighted before any arrow.
    const [fr, frCA] = screen.getAllByRole('option')
    expect(box).toHaveAttribute('aria-activedescendant', fr.id)
    await userEvent.keyboard('{ArrowDown}')
    expect(box).toHaveAttribute('aria-activedescendant', frCA.id)
    await userEvent.keyboard('{ArrowDown}')
    expect(box).toHaveAttribute('aria-activedescendant', frCA.id)
    await userEvent.keyboard('{ArrowUp}{ArrowUp}')
    expect(box).toHaveAttribute('aria-activedescendant', fr.id)
    await userEvent.keyboard('{Enter}')
    expect(seen.value).toEqual(['en', 'fr'])
    expect(
      within(screen.getByRole('list', { name: 'Chosen locales' })).getByText('French'),
    ).toBeInTheDocument()
  })

  it('leaves Enter to the form while nothing is highlighted, and Escape closes', async () => {
    const { seen } = renderPicker()
    const box = screen.getByRole('combobox', { name: 'Locales' })
    await userEvent.click(box)
    await screen.findByRole('listbox')
    expect(box).toHaveAttribute('aria-expanded', 'true')
    await userEvent.keyboard('{Enter}')
    expect(seen.value).toEqual(['en'])
    await userEvent.keyboard('{Escape}')
    expect(box).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('removes a chip from its own button, and offers the locale again', async () => {
    const { seen } = renderPicker(['en', 'de'])
    await userEvent.click(await screen.findByRole('button', { name: 'Remove German' }))
    expect(seen.value).toEqual(['en'])
    await userEvent.type(screen.getByRole('combobox', { name: 'Locales' }), 'ger')
    expect(await screen.findByRole('option', { name: /· de$/ })).toBeInTheDocument()
  })
})
```

Run: `npm test -w apps/dashboard -- test/settings/locale-picker.test.tsx`
Expected: PASS with the Step 4 picker. If the second ArrowDown assertion fails, the clamp in `onKeyDown` is wrong — it must stay on the last option; if the first assertion fails, `onChange` on the box is not calling `setActive(0)`.

- [ ] **Step 6: The create form takes the same picker**

In `apps/dashboard/src/routes/_app/projects.new.tsx` add the imports:

```tsx
import { useLocales } from '@/api/hooks/locales'
import {
  asLocaleRefusal,
  DefaultLocaleSelect,
  LocalePicker,
  underLocales,
} from '@/components/settings/locale-picker'
```

replace the schema:

```ts
/**
 * The form's inputs and the project's shape are the same thing now that
 * locales are chosen rather than typed: the picker holds a list and sends it.
 *
 * The default-locale rule is checked twice on purpose — here, so a mistake is
 * caught while the person is still looking at the field, and again by the API,
 * which is the only authority. Both say the same sentence, so being told twice
 * is not being told two different things.
 */
const schema = z
  .object({
    name: z.string().min(1, 'Enter a name for the project.'),
    slug: z
      .string()
      .min(2, 'Use at least 2 characters.')
      .max(64, 'Use at most 64 characters.')
      .regex(SLUG, 'Use lowercase letters, numbers and hyphens, starting with a letter or number.'),
    defaultLocale: z.string().min(1, 'Choose the locale documents are written in first.'),
    locales: z.array(z.string()).min(1, 'Choose at least one locale.'),
  })
  .refine(
    (values) => values.locales.length === 0 || values.locales.includes(values.defaultLocale),
    { path: ['defaultLocale'], message: 'Choose one of the project locales as the default.' },
  )
```

replace the form set-up:

```tsx
  const catalogue = useLocales()
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { name: '', slug: '', defaultLocale: '', locales: [] as string[] },
    mutate: (values) =>
      create.mutateAsync(values).catch((err: unknown) => {
        throw asLocaleRefusal(err)
      }),
    fields: underLocales,
    // The slug the API answered with, not the one that was typed: the server is
    // the authority on what the project is called, and it is what the next URL
    // has to be built from. Straight into the project rather than back to the
    // list — creating one is the first step of working in it, and an empty tree
    // is where that starts.
    onSuccess: (project) =>
      void navigate({ to: '/p/$project/docs', params: { project: project.slug } }),
  })
  const chosen = form.watch('locales')
```

and the two locale fields, Locales first — the default is chosen *among* the locales, so it has to come second:

```tsx
        <Field
          control={form.control}
          name="locales"
          label="Locales"
          help="Every locale this project is written in. Search the list by name or tag."
        >
          {({ value, onChange, onBlur, ref: _ref, name: _name, disabled: _disabled, ...wiring }) => (
            <LocalePicker
              value={value}
              onChange={onChange}
              onBlur={onBlur}
              label="Locales"
              wiring={wiring}
            />
          )}
        </Field>
        <Field
          control={form.control}
          name="defaultLocale"
          label="Default locale"
          help="The locale every other one falls back to."
        >
          {(field) => (
            <DefaultLocaleSelect locales={chosen} catalogue={catalogue.data} {...field} />
          )}
        </Field>
```

Update `apps/dashboard/test/routes/projects.test.tsx` — a helper above the `creating a project` describe, and the three tests choose through the picker:

```tsx
/** Chooses a locale from the catalogue by typing and clicking the match. */
async function pick(tag: string, typed: string) {
  await userEvent.type(screen.getByRole('combobox', { name: 'Locales' }), typed)
  await userEvent.click(await screen.findByRole('option', { name: new RegExp(`· ${tag}$`) }))
}
```

```tsx
  it('creates a project and attaches a duplicate-slug error to the slug field', async () => {
    const { router } = await renderRoute('/projects/new')
    await userEvent.type(screen.getByLabelText('Name'), 'Acme')
    // The fixture project already holds this slug.
    await userEvent.type(screen.getByLabelText('Slug'), 'acme')
    await pick('en', 'engl')
    await pick('de', 'germ')
    await userEvent.selectOptions(screen.getByLabelText('Default locale'), 'en')
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))
    // … the rest of the test is unchanged …
  })

  it('refuses to create a project with no locale, without asking the server', async () => {
    await renderRoute('/projects/new')
    await userEvent.type(screen.getByLabelText('Name'), 'Beta')
    await userEvent.type(screen.getByLabelText('Slug'), 'beta')
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Locales' })).toHaveAccessibleDescription(
        /Choose at least one locale\./,
      ),
    )
    expect(state.projects).toHaveLength(1)
  })

  it('says how a slug may be spelled, under the slug', async () => {
    await renderRoute('/projects/new')
    expect(screen.getByLabelText('Slug')).toHaveAccessibleDescription(
      'Used in URLs and the CLI; cannot be changed later.',
    )
    await userEvent.type(screen.getByLabelText('Name'), 'Beta')
    await userEvent.type(screen.getByLabelText('Slug'), 'Not A Slug')
    await pick('en', 'engl')
    await userEvent.selectOptions(screen.getByLabelText('Default locale'), 'en')
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))
    // … unchanged …
  })
```

And `apps/dashboard/e2e/flow.spec.ts` lines 53-54 become:

```ts
  const locales = page.getByRole('combobox', { name: 'Locales' })
  await locales.fill('English')
  await page.getByRole('option', { name: /· en$/ }).click()
  await locales.fill('German')
  await page.getByRole('option', { name: /· de$/ }).click()
  await page.getByLabel('Default locale').selectOption('en')
```

Run: `npm test -w apps/dashboard`
Expected: PASS across the suite. `test/form/api-form.test.tsx`'s `LocalesHarness` is its own text input and is untouched.

- [ ] **Step 7: Lint, e2e, commit**

```bash
npm run lint
lsof -ti tcp:3000 -ti tcp:5173 | xargs -r kill
docker compose up -d
npm run e2e -w apps/dashboard
```

Expected: lint clean; `flow.spec.ts`, `states.spec.ts` (`settings-general-*`, `projects-new-*`) and `a11y.spec.ts` (`/projects/new`, `/settings`) green at both widths — the combobox is labelled, the chips' buttons are named, and the select is a real `<select>`.

```bash
git add apps/dashboard/src/api/keys.ts apps/dashboard/src/api/errors.ts apps/dashboard/src/api/hooks/locales.ts apps/dashboard/src/components/settings/locale-picker.tsx apps/dashboard/src/components/settings/project-form.tsx apps/dashboard/src/routes/_app/projects.new.tsx apps/dashboard/test/msw apps/dashboard/test/settings/project.test.tsx apps/dashboard/test/settings/locale-picker.test.tsx apps/dashboard/test/routes/projects.test.tsx apps/dashboard/test/api/errors.test.ts apps/dashboard/e2e/flow.spec.ts
git commit -m "feat(dashboard): pick project locales from the catalogue

The two project forms took locales as a comma-separated line, which the
API now refuses for anything outside its catalogue — and a 422 on
locales.2 has no text box to land under. Both forms get a searchable
combobox over GET /locales with the choices as removable chips and the
default chosen among them; a 422 by index and the 409 for a locale that
still has documents are placed under Locales, the latter naming the
first documents in the way. The catalogue's own loading and failure
states stay inside the field, so a list that has not arrived never stops
somebody removing a locale."
```

---

### Task 4: Dashboard — delete an environment from settings

**Files:**
- Modify: `apps/dashboard/src/api/keys.ts:10-13`, `apps/dashboard/src/api/hooks/environments.ts` (whole file), `apps/dashboard/src/components/settings/environments-panel.tsx:1-95`, `apps/dashboard/src/routes/_app/p.$project/settings/environments.tsx:14-20`, `apps/dashboard/test/msw/state.ts:30-60,120-150`, `apps/dashboard/test/msw/handlers.ts:36-50,310-340`
- Test: `apps/dashboard/test/settings/environments.test.tsx`

**Interfaces:**
- Consumes (Task 2, already in `schema.d.ts`): `operations['environments.get']` → `EnvironmentDetailView = EnvironmentView & { documents: number; keys: number }`; `operations['environments.delete']` → `EnvironmentDeletion = { deleted: { documents, versions, keys } }`; `main` → 422 `fields.env`; unknown → 404.
- Produces: `qk.environment(slug, env)`; `environmentQuery(slug, env)`; `useDeleteEnvironment(slug)` (mutation variable: the environment key); `forgetEnvironment(queryClient, slug, env)` — drops every cached family addressed to that environment.
- Produces: `EnvironmentsPanel({ slug, canManage, currentEnv, defaultEnv })` — two new required props, supplied by the route from the shell's loader data.
- Produces (msw): `state.environmentDocuments: Map<string, number>` (seeded `staging → 42`; `main` counts the live documents), `GET`/`DELETE /api/v1/projects/:project/environments/:env`.

- [ ] **Step 1: The hooks**

In `apps/dashboard/src/api/keys.ts` add:

```ts
  environment: (slug: string, env: string) => ['environment', slug, env] as const,
```

Rewrite `apps/dashboard/src/api/hooks/environments.ts`:

```ts
import {
  queryOptions,
  useMutation,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { components, operations } from '../schema'

type EnvironmentView = components['schemas']['EnvironmentView']
type EnvironmentDetailView = components['schemas']['EnvironmentDetailView']
type EnvironmentDeletion = components['schemas']['EnvironmentDeletion']
type CreateBody = operations['environments.create']['requestBody']['content']['application/json']

const ENVIRONMENTS = '/api/v1/projects/{project}/environments'
const ENVIRONMENT = '/api/v1/projects/{project}/environments/{env}'

/**
 * A project's environments, in the order the API lists them.
 *
 * Loaded alongside the project itself by the shell route, because the whole
 * dashboard below it is scoped to one of them: without the list there is no
 * telling which environment `?env=` names, or which one to fall back to.
 */
export const environmentsQuery = (slug: string) =>
  queryOptions({
    queryKey: qk.environments(slug),
    queryFn: async (): Promise<EnvironmentView[]> =>
      (await api.GET(ENVIRONMENTS, { params: { path: { project: slug } } })).data!,
  })

/**
 * One environment with what it holds — the counts a confirmation names before
 * asking. Asked for only when a dialog opens, so the list never pays for it.
 */
export const environmentQuery = (slug: string, env: string) =>
  queryOptions({
    queryKey: qk.environment(slug, env),
    queryFn: async (): Promise<EnvironmentDetailView> =>
      (await api.GET(ENVIRONMENT, { params: { path: { project: slug, env } } })).data!,
  })

/**
 * Adds an environment. Never the default one — that is decided when the project
 * is created — so nothing else in the cache changes shape and invalidating the
 * list is enough.
 */
export function useCreateEnvironment(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: CreateBody) =>
      (await api.POST(ENVIRONMENTS, { params: { path: { project: slug } }, body })).data!,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.environments(slug) }),
  })
}

/**
 * Deletes an environment, by key, with everything in it.
 *
 * Everything cached under that environment is dropped rather than invalidated:
 * an invalidated document query would refetch and get a 404 for an
 * environment that no longer exists, which is a spinner followed by an error
 * for a page nobody can reach any more. The list is invalidated, because it is
 * what still exists.
 */
export function useDeleteEnvironment(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (env: string): Promise<EnvironmentDeletion> =>
      (await api.DELETE(ENVIRONMENT, { params: { path: { project: slug, env } } })).data!,
    onSuccess: (_deleted, env) => {
      forgetEnvironment(queryClient, slug, env)
      return queryClient.invalidateQueries({ queryKey: qk.environments(slug) })
    },
  })
}

/**
 * Drops every cached answer addressed to an environment that no longer exists.
 *
 * By family, because `qk` puts the environment third in every content key —
 * `['documents', slug, env, …]` — and a partial key matches everything under
 * it. Listed here rather than derived so a new family has to be added by hand,
 * with this comment to say why.
 */
export function forgetEnvironment(queryClient: QueryClient, slug: string, env: string): void {
  queryClient.removeQueries({ queryKey: qk.environment(slug, env) })
  for (const family of ['documents', 'document', 'versions', 'schemas', 'references']) {
    queryClient.removeQueries({ queryKey: [family, slug, env] })
  }
}
```

- [ ] **Step 2: The msw double**

In `apps/dashboard/test/msw/state.ts` add to `HandlerState`:

```ts
  /**
   * How many documents each environment other than `main` holds.
   *
   * The document map is one environment's worth — `main`'s — so a second
   * environment's count has to be stated rather than derived. Seeded large,
   * so a confirmation that names it is visibly not counting the main list.
   */
  environmentDocuments: Map<string, number>
```

and to the object `seed()` returns:

```ts
    environmentDocuments: new Map([['staging', 42]]),
```

In `apps/dashboard/test/msw/handlers.ts` add the sentences:

```ts
const NO_SUCH_ENVIRONMENT = 'No such environment.'
const COULD_NOT_DELETE_ENVIRONMENT = 'Could not delete the environment.'
const MAIN_CANNOT_BE_DELETED = 'The main environment cannot be deleted.'
```

a helper:

```ts
/** What one environment holds, as the API's detail route counts it. */
function environmentCounts(env: string): { documents: number; keys: number } {
  const documents =
    env === 'main' ? state.documents.size : (state.environmentDocuments.get(env) ?? 0)
  const keys = state.keys.filter((key) => key.env === env && key.revokedAt === null).length
  return { documents, keys }
}
```

and two routes after `POST …/environments`:

```ts
  http.get('/api/v1/projects/:project/environments/:env', ({ params }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const environment = state.environments.find((env) => env.key === String(params.env))
    if (!environment) return envelope(404, 'not_found', NO_SUCH_ENVIRONMENT)
    return HttpResponse.json({ ...environment, ...environmentCounts(environment.key) })
  }),

  http.delete('/api/v1/projects/:project/environments/:env', ({ params }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const key = String(params.env)
    const index = state.environments.findIndex((env) => env.key === key)
    if (index === -1) return envelope(404, 'not_found', NO_SUCH_ENVIRONMENT)
    if (state.environments[index].isDefault) {
      return invalid({ env: MAIN_CANNOT_BE_DELETED }, COULD_NOT_DELETE_ENVIRONMENT)
    }
    const { documents } = environmentCounts(key)
    let keys = 0
    for (const apiKey of state.keys) {
      if (apiKey.env !== key || apiKey.revokedAt !== null) continue
      // As the API leaves them: revoked, and no longer naming an environment.
      apiKey.revokedAt = fx.project.createdAt
      apiKey.env = null
      keys += 1
    }
    state.environments.splice(index, 1)
    state.environmentDocuments.delete(key)
    return HttpResponse.json({ deleted: { documents, versions: documents, keys } })
  }),
```

- [ ] **Step 3: RED — the panel deletes**

Append to `apps/dashboard/test/settings/environments.test.tsx` (add `delay`, `http`, `HttpResponse` from `msw`, `server` from `../msw/server`, `fx` from `../msw/fixtures` to the imports):

```tsx
/** A key bound to staging, so the dialog has a key to count. */
function bindKeyToStaging() {
  state.keys.push({ ...fx.keyView, id: 'k2', keyId: 'qk_staging', name: 'Staging CI', env: 'staging' })
}

describe('/settings/environments — deleting one', () => {
  it('offers Delete on every environment but main, and to owners only', async () => {
    await renderRoute('/p/acme/settings/environments')
    expect(await screen.findByRole('button', { name: 'Delete Staging' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete Main' })).toBeNull()
  })

  it('shows no Delete to somebody who is not an owner', async () => {
    state.me = { id: 'u2', email: 'dana@example.com', name: 'Dana' }
    state.role = 'editor'
    await renderRoute('/p/acme/settings/environments')
    expect(await screen.findByText('Staging')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Delete/ })).toBeNull()
  })

  it('names what goes before asking, then the row is gone', async () => {
    bindKeyToStaging()
    await renderRoute('/p/acme/settings/environments')
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Staging' }))
    const dialog = screen.getByRole('dialog', { name: 'Delete staging?' })
    expect(within(dialog).getByText('Staging · staging')).toBeInTheDocument()
    expect(
      await within(dialog).findByText('Its 42 documents and 1 key go with it. This cannot be undone.'),
    ).toBeInTheDocument()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete environment' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const page = screen.getByRole('main')
    expect(within(page).queryByText('Staging')).toBeNull()
    expect(state.environments.map((environment) => environment.key)).toEqual(['main'])
    expect(state.keys.find((key) => key.keyId === 'qk_staging')?.revokedAt).not.toBeNull()
  })

  it('holds the button until the counts are in, and lets a failed count be retried', async () => {
    let attempts = 0
    server.use(
      http.get('/api/v1/projects/:project/environments/:env', async () => {
        attempts += 1
        if (attempts === 1) {
          return HttpResponse.json(
            { error: 'internal', message: 'Could not count.' },
            { status: 500 },
          )
        }
        await delay(50)
        return HttpResponse.json({ ...fx.environments[1], documents: 3, keys: 0 })
      }),
    )
    await renderRoute('/p/acme/settings/environments')
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Staging' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'Delete environment' })).toBeDisabled()
    expect(await within(dialog).findByText(/Could not count what goes with it\./)).toBeInTheDocument()

    await userEvent.click(within(dialog).getByRole('button', { name: copy.tryAgain }))
    expect(within(dialog).getByText('Counting its documents and keys…')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Delete environment' })).toBeDisabled()
    expect(
      await within(dialog).findByText('Its 3 documents and 0 keys go with it. This cannot be undone.'),
    ).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Delete environment' })).toBeEnabled()
  })

  it('keeps a refusal inside the dialog', async () => {
    server.use(
      http.delete('/api/v1/projects/:project/environments/:env', () =>
        HttpResponse.json({ error: 'internal', message: 'Not today.' }, { status: 500 }),
      ),
    )
    await renderRoute('/p/acme/settings/environments')
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Staging' }))
    const dialog = screen.getByRole('dialog')
    await within(dialog).findByText(/go with it/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete environment' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Not today.')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(state.environments).toHaveLength(2)
  })

  it('moves to main when the environment being looked at is the one deleted', async () => {
    const { router } = await renderRoute('/p/acme/settings/environments?env=staging')
    const switcher = screen.getByRole('combobox', { name: 'Environment' })
    expect(switcher).toHaveTextContent('Staging')
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Staging' }))
    const dialog = screen.getByRole('dialog')
    await within(dialog).findByText(/go with it/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete environment' }))

    await waitFor(() => expect(router.state.location.search).toEqual({ env: 'main' }))
    expect(router.state.location.pathname).toBe('/p/acme/settings/environments')
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Environment' })).toHaveTextContent('Main'),
    )
  })
})
```

The `copy` import: `import { copy } from '@/lib/copy'`.

Run: `npm test -w apps/dashboard -- test/settings/environments.test.tsx`
Expected: FAIL — no button named `Delete Staging`.

- [ ] **Step 4: GREEN — the panel and the route**

In `apps/dashboard/src/components/settings/environments-panel.tsx` replace the imports, the props, the docblock, the row, and add the dialog:

```tsx
import { useState, type ReactNode } from 'react'
import { useNavigate, useRouter } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { z } from 'zod'
import { errorMessage } from '@/api/errors'
import {
  environmentQuery,
  environmentsQuery,
  useCreateEnvironment,
  useDeleteEnvironment,
} from '@/api/hooks/environments'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { copy } from '@/lib/copy'
import type { components } from '@/api/schema'

type EnvironmentView = components['schemas']['EnvironmentView']
```

```tsx
interface EnvironmentsPanelProps {
  slug: string
  /** Whether the person may add or delete one. Owners may; everybody else only reads. */
  canManage: boolean
  /** The environment the rest of the dashboard is looking at, from the shell's loader. */
  currentEnv: string
  /** Where to go if that one is deleted: the project's default, `main`. */
  defaultEnv: string
}

/**
 * The environments a project publishes into (spec §9.1).
 *
 * There is no rename, because the API offers none: the key is what published
 * content is addressed by. There is a delete, for every environment but the
 * default one, and it takes everything in the environment with it — so the
 * confirmation counts what goes before it asks.
 */
export function EnvironmentsPanel({ slug, canManage, currentEnv, defaultEnv }: EnvironmentsPanelProps) {
```

the row:

```tsx
            <li key={environment.id} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate font-medium">{environment.name}</p>
                <p className="truncate font-mono text-xs text-muted-foreground">
                  {environment.key}
                </p>
              </div>
              {environment.isDefault ? (
                <Badge variant="secondary" className="ml-auto">
                  Default
                </Badge>
              ) : canManage ? (
                <div className="ml-auto">
                  <DeleteEnvironment
                    slug={slug}
                    environment={environment}
                    current={environment.key === currentEnv}
                    defaultEnv={defaultEnv}
                  />
                </div>
              ) : null}
            </li>
```

and the dialog, after `NewEnvironmentForm`:

```tsx
/** "Its 42 documents and 2 keys go with it." */
function whatGoes(documents: number, keys: number): string {
  const count = (n: number, noun: string) => `${n} ${n === 1 ? noun : `${noun}s`}`
  return `Its ${count(documents, 'document')} and ${count(keys, 'key')} go with it.`
}

interface DeleteEnvironmentProps {
  slug: string
  environment: EnvironmentView
  /** Whether this is the environment the dashboard is currently looking at. */
  current: boolean
  defaultEnv: string
}

/**
 * The last stop before an environment and everything in it is gone.
 *
 * The counts are asked for when the dialog opens, not when the list renders:
 * a list of five environments should not cost five extra requests for a
 * question nobody has asked yet. Until they arrive the button is held —
 * "delete 42 documents" is a different decision from "delete", and the
 * dialog must not let the second be made in place of the first. A count
 * that failed is retried from inside the dialog, for the same reason a
 * refusal is shown there: a modal covers the page behind it.
 *
 * If the environment being deleted is the one the URL names, the URL is
 * moved to the default before the loader re-runs; it would fall back on its
 * own, but a `?env=` naming something that was just deleted is a link that
 * lies, and the person deleting it is the one most likely to share it.
 */
function DeleteEnvironment({ slug, environment, current, defaultEnv }: DeleteEnvironmentProps) {
  const [open, setOpen] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const counts = useQuery({ ...environmentQuery(slug, environment.key), enabled: open })
  const remove = useDeleteEnvironment(slug)
  const navigate = useNavigate()
  const router = useRouter()

  // Success first, then a failure that is not already being retried: TanStack
  // keeps `isError` true while a refetch after an error is in flight, and that
  // moment should read as counting rather than as the failure it is replacing.
  let description: ReactNode
  if (counts.isSuccess) {
    description = `${whatGoes(counts.data.documents, counts.data.keys)} This cannot be undone.`
  } else if (counts.isError && !counts.isFetching) {
    description = (
      <>
        Could not count what goes with it.{' '}
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto p-0"
          onClick={() => void counts.refetch()}
        >
          {copy.tryAgain}
        </Button>
      </>
    )
  } else {
    description = 'Counting its documents and keys…'
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setFailure(null)
      }}
      trigger={
        <Button variant="ghost" size="sm" aria-label={`Delete ${environment.name}`}>
          Delete
        </Button>
      }
      title={`Delete ${environment.key}?`}
      target={`${environment.name} · ${environment.key}`}
      description={description}
      confirmLabel="Delete environment"
      confirmDisabled={!counts.isSuccess}
      error={failure}
      onConfirm={async () => {
        setFailure(null)
        try {
          await remove.mutateAsync(environment.key)
        } catch (err) {
          // Rethrown so the dialog stays open: the message belongs where the
          // button that failed is, not on a page hidden behind it.
          setFailure(errorMessage(err))
          throw err
        }
        if (current) {
          await navigate({ to: '.', search: (previous) => ({ ...previous, env: defaultEnv }) })
        }
        void router.invalidate()
      }}
      destructive
    />
  )
}
```

`ConfirmDialog` shows `title` as the `DialogTitle`, so the dialog's accessible name is `Delete staging?` — the key rather than the name, because the key is what the URL, the CLI and every delivery URL call it, and `target` beneath it carries both.

In `apps/dashboard/src/routes/_app/p.$project/settings/environments.tsx`:

```tsx
function EnvironmentsSettings() {
  const { project, environments, env } = shell.useLoaderData()
  const { canManage } = useMyRole(project.slug)
  const defaultEnv = environments.find((environment) => environment.isDefault)?.key ?? env.key
  return (
    <EnvironmentsPanel
      slug={project.slug}
      canManage={canManage}
      currentEnv={env.key}
      defaultEnv={defaultEnv}
    />
  )
}
```

Run: `npm test -w apps/dashboard -- test/settings/environments.test.tsx test/shell`
Expected: PASS. The existing `lists the environments and marks the default one` still holds — the Delete button is text `Delete`, and the assertion is on `Default`.

- [ ] **Step 5: Lint, whole suite, commit**

```bash
npm run lint
npm test -w apps/dashboard
git add apps/dashboard/src/api/keys.ts apps/dashboard/src/api/hooks/environments.ts apps/dashboard/src/components/settings/environments-panel.tsx apps/dashboard/src/routes/_app/p.\$project/settings/environments.tsx apps/dashboard/test/msw apps/dashboard/test/settings/environments.test.tsx
git commit -m "feat(dashboard): delete an environment from settings

The environments panel could add but never remove, so a throwaway
branch stayed in every switcher. Each row but main gets a Delete for
owners, behind a confirmation that fetches the environment's live
document and key counts before it asks — deleting forty documents is a
different decision from deleting an empty branch — and holds the button
until it can say so. Every cached answer addressed to the environment
is dropped rather than refetched into a 404, and a URL naming the
deleted environment is moved to the default before the loader re-runs."
```

---

### Task 5: Browser verification, README, spec

**Files:**
- Create: `apps/dashboard/e2e/project-settings.spec.ts`
- Modify: `README.md:387-430` (after the "In the dashboard" paragraphs), `README.md:459-475` (the e2e file table), `README.md:680-740` (a new "what changed for clients" block), `docs/superpowers/specs/2026-09-09-quillet-cms-design.md:140-170` (§4.2, §4.4), `:385-420` (§5.1 route list), `:716-720` (§9.1)

**Interfaces:**
- Consumes: everything Tasks 1–4 produced; the e2e helpers `test`, `signIn`, `createProject`, `createEnvironment`, `putDocument`, `mintKey`, `pathIs`, `stall`, `serverError`, `settle`, `shot`, `expectFitsWhenNarrow`, `expectBoxToFit`, `unique` from `apps/dashboard/e2e/helpers.ts`.
- Produces: nothing for later tasks. This is the last one.

- [ ] **Step 1: The browser suite**

Create `apps/dashboard/e2e/project-settings.spec.ts`:

```ts
import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import {
  createEnvironment,
  createProject,
  expect,
  expectBoxToFit,
  expectFitsWhenNarrow,
  mintKey,
  pathIs,
  putDocument,
  serverError,
  settle,
  shot,
  signIn,
  stall,
  test,
  unique,
} from './helpers'

/**
 * The locale picker and the environment delete, in a real browser at both
 * widths (spec §9.5): what they do, what they look like while doing it, and
 * whether axe has anything to say.
 *
 * Every test here writes — a locale added, an environment removed — so each
 * one makes a project of its own rather than touching the worker's shared
 * `seed`, which every other suite reads and none may change. The two states
 * that cannot be produced on demand, a request in flight and one that failed,
 * come from `page.route` against the one query each screen depends on.
 */

test.beforeEach(async ({ page, seed }) => {
  await signIn(page.request, seed.owner)
})

const localesList = pathIs('/api/v1/locales')
const environmentDetail = (slug: string, env: string) =>
  pathIs(`/api/v1/projects/${slug}/environments/${env}`)

/** The audit every screen in this file is held to (spec §9.4). */
async function axeIsClean(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
}

test.describe('the locale picker', () => {
  test('adds a locale from the keyboard, and the API keeps it', async ({ page }) => {
    const slug = await createProject(page.request, { slug: `locales-${unique()}` })
    await page.goto(`/p/${slug}/settings`)

    const box = page.getByRole('combobox', { name: 'Locales' })
    await box.fill('French')
    await expect(page.getByRole('listbox', { name: 'Locales' })).toBeVisible()
    await expectBoxToFit(page, page.getByRole('listbox', { name: 'Locales' }))
    await shot(page, 'settings-locales-searching')
    await axeIsClean(page)

    // Typing aims at the first match, so Enter alone takes French rather than
    // French (Canada); ArrowDown first would move on to the second.
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: 'Remove French' })).toBeVisible()
    await expect(box).toHaveValue('')
    await expectFitsWhenNarrow(page)
    await shot(page, 'settings-locales-populated')
    await axeIsClean(page)

    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Saved.')).toBeVisible()
    const project = await page.request.get(`/api/v1/projects/${slug}`)
    expect((await project.json()).locales).toEqual(['en', 'de', 'fr'])
  })

  test('refuses to remove a locale that still has documents, under the field', async ({ page }) => {
    const slug = await createProject(page.request, { slug: `in-use-${unique()}` })
    await putDocument(page.request, {
      slug,
      key: 'landing/hero',
      locale: 'de',
      type: 'json',
      content: { title: 'Hallo' },
    })
    await page.goto(`/p/${slug}/settings`)
    await page.getByRole('button', { name: 'Remove German' }).click()
    await page.getByRole('button', { name: 'Save changes' }).click()

    await expect(page.getByRole('combobox', { name: 'Locales' })).toHaveAccessibleDescription(
      /Remove the 1 document in de first\. Among them: landing\/hero\./,
    )
    await expect(page.getByTestId('form-banner')).toHaveCount(0)
    await expectFitsWhenNarrow(page)
    await shot(page, 'settings-locales-refused')
    await axeIsClean(page)
  })

  test('loading', async ({ page, seed }) => {
    await stall(page, localesList, 2500)
    await page.goto(`/p/${seed.full}/settings`)
    // Chips are drawn from the tags while the names are still on their way,
    // and stay removable.
    await expect(page.getByRole('button', { name: 'Remove en' })).toBeVisible()
    await page.getByRole('combobox', { name: 'Locales' }).click()
    // The sentence is in the page twice — once announced, once drawn — so it
    // is asserted through the live region rather than by text.
    await expect(page.getByRole('status').filter({ hasText: 'Loading locales…' })).toHaveCount(1)
    await shot(page, 'settings-locales-loading')
  })

  test('error', async ({ page, seed }) => {
    await serverError(page, localesList)
    await page.goto(`/p/${seed.full}/settings`)
    const box = page.getByRole('combobox', { name: 'Locales' })
    await expect(box).toHaveAccessibleDescription(/Could not load the list of locales\./)
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
    // Not a page-level failure: the form is still there to be used.
    await expect(page.getByRole('button', { name: 'Remove en' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'settings-locales-error')
    await axeIsClean(page)
  })
})

test.describe('deleting an environment', () => {
  /** A project with a `staging` that holds one document and one key. */
  async function projectWithStaging(page: Page): Promise<string> {
    const slug = await createProject(page.request, { slug: `envs-${unique()}` })
    await createEnvironment(page.request, slug, 'staging', 'Staging')
    await putDocument(page.request, {
      slug,
      env: 'staging',
      key: 'landing/hero',
      type: 'json',
      content: { title: 'Hi' },
    })
    await mintKey(page.request, slug, {
      name: 'Staging site',
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'staging',
    })
    return slug
  }

  test('names what goes, deletes it, and the switcher forgets it', async ({ page }) => {
    const slug = await projectWithStaging(page)
    await page.goto(`/p/${slug}/settings/environments?env=staging`)
    await expect(page.getByRole('combobox', { name: 'Environment' })).toHaveText('Staging')

    await page.getByRole('button', { name: 'Delete Staging' }).click()
    const dialog = page.getByRole('dialog', { name: 'Delete staging?' })
    await expect(dialog).toContainText('Its 1 document and 1 key go with it. This cannot be undone.')
    await settle(dialog)
    await expectBoxToFit(page, dialog)
    await shot(page, 'settings-environment-delete')
    await axeIsClean(page)

    await dialog.getByRole('button', { name: 'Delete environment' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('main').getByText('Staging', { exact: true })).toHaveCount(0)
    await expect(page).toHaveURL(/env=main/)
    await expect(page.getByRole('combobox', { name: 'Environment' })).toHaveText('Main')
    await expectFitsWhenNarrow(page)
    await shot(page, 'settings-environments-after-delete')

    const environments = await page.request.get(`/api/v1/projects/${slug}/environments`)
    expect((await environments.json()).map((env: { key: string }) => env.key)).toEqual(['main'])
  })

  test('a count that failed is retried inside the dialog', async ({ page }) => {
    const slug = await projectWithStaging(page)
    // Held in a const: `page.unroute` removes a route by the same matcher
    // reference, and `environmentDetail(…)` builds a new function each call.
    const detail = environmentDetail(slug, 'staging')
    await serverError(page, detail)
    await page.goto(`/p/${slug}/settings/environments`)
    await page.getByRole('button', { name: 'Delete Staging' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Could not count what goes with it.')
    await expect(dialog.getByRole('button', { name: 'Delete environment' })).toBeDisabled()
    await settle(dialog)
    await shot(page, 'settings-environment-delete-error')
    await axeIsClean(page)

    await page.unroute(detail)
    await dialog.getByRole('button', { name: 'Try again' }).click()
    await expect(dialog).toContainText('Its 1 document and 1 key go with it.')
    await expect(dialog.getByRole('button', { name: 'Delete environment' })).toBeEnabled()
  })

  test('main has no Delete, and an editor sees none at all', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/settings/environments`)
    await expect(page.getByRole('button', { name: 'Delete Staging' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Delete Main' })).toHaveCount(0)

    await signIn(page.request, seed.editor)
    await page.goto(`/p/${seed.full}/settings/environments`)
    await expect(page.getByText('Staging', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Delete/ })).toHaveCount(0)
  })
})
```

`page.unroute(detail)` removes the `serverError` route by the same matcher reference, so the retry reaches the real API.

- [ ] **Step 2: Run the browser suite**

```bash
lsof -ti tcp:3000 -ti tcp:5173 | xargs -r kill
docker compose up -d
npm run e2e -w apps/dashboard
```

Expected: green in both projects (`wide`, `narrow`); eight new screenshots per width under `apps/dashboard/screenshots/` — `settings-locales-{searching,populated,refused,loading,error}`, `settings-environment-delete`, `settings-environment-delete-error`, `settings-environments-after-delete`; zero axe violations. Look at the screenshots: the listbox sits inside the viewport at 1024 px, the chips wrap rather than overflow, and the dialog's counts read as one sentence.

- [ ] **Step 3: README**

In `README.md`, after the "Used by" paragraph that closes the "In the dashboard" section (the one ending "rather than leave a page pointing at nothing."), add:

```markdown
**Project settings** (`/p/<project>/settings`) is where a project's locales are
chosen — from a list, not typed. The _Locales_ box searches the API's catalogue
(`GET /api/v1/locales`: every ISO 639-1 language with a written form plus the
usual regional and script variants, `en-GB`, `pt-BR`, `zh-Hans`) by English
name, native name or tag; each choice becomes a chip with its own Remove, and
_Default locale_ is picked among the chips. A tag outside the catalogue is
refused by the API under the field it was in; a tag a project already had
before the catalogue existed is kept as long as nothing touches it. A locale
that still has documents — in any environment — cannot be removed: the API
answers 409 `in_use` with "Remove the 12 documents in de first." and the first
of those documents, and the dashboard puts that sentence under _Locales_.

**Environments** (`/p/<project>/settings/environments`) lists them, adds one,
and — for owners, and never for `main` — deletes one. Deleting is the whole
environment: every document and version in it, and every key bound to it,
which is revoked and stays in the key list without an environment name. Before
asking, the dialog counts what goes ("Its 42 documents and 2 keys go with it.")
from `GET …/environments/{env}`, and holds the button until it can say so. If
the environment being deleted is the one the switcher shows, the dashboard
moves to `main`.
```

In the e2e file table add a row (the intro sentence "The suite is eight files:" becomes "nine"):

```markdown
| `project-settings.spec.ts` | The locale picker searched from the keyboard, a locale the API will not let go refused under its field, an environment deleted with its counts named first — each photographed in its states at both widths and audited. |
```

Under "The OpenAPI contract", before "## Layout", add:

```markdown
### What changed for clients in the locales and environments work

**Additive.**

- `GET /api/v1/locales` — the catalogue: `{ items: [{ tag, name, nativeName, direction }] }`,
  alphabetised by tag, any session or key, `Cache-Control: public, max-age=3600` and a
  strong `ETag` (304 on `If-None-Match`).
- `GET …/environments/{env}` — one environment with `documents` (live) and `keys`
  (unrevoked) counts.
- `DELETE …/environments/{env}` — owners only; removes the environment, its documents
  and versions, revokes its keys, and answers `{ deleted: { documents, versions, keys } }`.
  `main` is a 422 on `env`.

**Refused where it used to pass.**

- `POST /projects` refuses a `locales[]` entry or `defaultLocale` outside the catalogue
  with a 422 on `locales.N` / `defaultLocale`: "Choose a locale from the list." `PATCH`
  applies the same rule to tags being *added*; a tag the project already holds survives.
- `PATCH /projects/{project}` refuses to remove a locale that still has live documents in
  any environment with 409 `{ error: 'in_use', message, usedBy: [{ env, key }] }` — the
  same code as a referenced document's refusal, a different `usedBy` shape (documented as
  `LocaleInUse`). Nothing is changed.
```

- [ ] **Step 4: The spec**

In `docs/superpowers/specs/2026-09-09-quillet-cms-design.md`:

§4.2 `projects`, after the `defaultLocale`/`locales[]` sentence:

```markdown
`locales[]` and `defaultLocale` are chosen from a catalogue the API publishes at
`GET /locales` — a curated, alphabetised list of BCP-47 tags (every ISO 639-1 language
with a widely used written form, plus common regional and script variants), each with an
English name, a native name and a writing direction. A tag outside it is a 422 on
`locales.N` / `defaultLocale` ("Choose a locale from the list."). On update only tags
being *added* are checked, so a tag a project already holds survives a change to the
catalogue. A locale that still has live documents in any environment cannot be removed:
409 `in_use` with `usedBy: [{ env, key }]` (first 50). The default cannot be removed
without moving it first.
```

§4.4 `environments`, after "Copying content between environments is a later slice…":

```markdown
An environment other than `main` may be deleted by an owner (`DELETE
/projects/:project/environments/:env`). Deletion is one transaction: the environment
row, every document and version in it, and every key bound to it (revoked, not
removed — a revoked key is evidence). After the commit an `environment.deleted` event
retires the delivery cache for it. `main` is refused with a 422 on `env`. `GET
/projects/:project/environments/:env` answers the live document and unrevoked key
counts, so a client can say what goes before it asks.
```

§5.1, in the route block, after `GET    /auth/me` add `GET    /locales`, and after `POST   /projects/:project/environments` add:

```
GET    /projects/:project/environments/:env      → EnvironmentView + { documents, keys }
DELETE /projects/:project/environments/:env      → owner; { deleted: { documents, versions, keys } }
```

§9.1, the **Projects** bullet becomes:

```markdown
- **Projects** — list, create, settings (name, locales chosen from the catalogue with the
  default picked among them; a locale in use is refused under the field).
- **Environments** — list, create, delete (owners; never `main`; the confirmation names the
  environment and counts what goes with it).
```

- [ ] **Step 5: Format check and commit**

```bash
npm run format:check   # prettier realigns markdown tables; run `npm run format` if it complains
git add apps/dashboard/e2e/project-settings.spec.ts README.md docs/superpowers/specs/2026-09-09-quillet-cms-design.md
git commit -m "docs: locale catalogue and environment deletion, verified in the browser

A browser suite for the two new settings gestures — the picker driven
from the keyboard, the refusal a locale in use earns, an environment
deleted with its counts named first — photographed in every state at
both widths and audited. The README's dashboard section and the
what-changed-for-clients list gain the two features, and the spec's
projects and environments paragraphs, the route list and the screens
list say what the code now does."
```

---

## Not in this plan

- **A rename or a default-environment move.** Deleting `main` stays refused; promoting another environment to default would have to say what happens to every delivery URL and key that assumes `main`, and is its own design.
- **A separate `usedBy` shape per code.** The 409 for a locale in use reuses `in_use` with `[{ env, key }]`, as the design directs. The dashboard's `ApiError.usedBy` widens to carry either; a later plan may split the codes if a client needs to branch on the shape.
- **Reference-index bookkeeping on environment deletion.** `refs[]` lives on the document row and there is no separate references collection, so deleting the documents deletes the index; nothing more is needed and nothing more is done.
- **Catalogue growth or per-project custom tags.** A tag a project already holds is grandfathered; adding a tag the catalogue lacks is a release, not a setting.
- **Webhooks for `environment.deleted`.** The event is raised and documented for the parked webhooks spec; no subscriber beyond the delivery cache is added here.
- **A dashboard action from the switcher or the tree.** Deletion lives in project settings only, as the design says; the switcher and any open document react through the shell's loader.
- **Re-creating an environment with a deleted key.** Allowed by the unique index the moment the row is gone; the recycled key starts with an empty environment and a fresh generation counter is not needed (the old counter is kept and merely higher).
