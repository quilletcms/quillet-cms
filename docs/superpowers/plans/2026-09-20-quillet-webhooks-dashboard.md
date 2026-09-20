# Quillet Webhooks — Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The dashboard half of the webhooks design (spec §10, in full): a **Webhooks** tab under Settings, owner-only — the subscription list with its four states and the three status words ("On", "Off", "Paused" with the worker's reason and a Resume), a create/edit dialog carrying §9.2's field rules and its 422 sentences under the fields they are about, the secret shown exactly once with the server's own verification snippet beside it, a rotate that shows the next secret the same way, a synchronous "Send test event" whose result is a banner under the table, a deliveries sheet with a status filter, cursor paging, an expandable row that loads the payload, the attempt log and the response excerpt, and Redeliver — and turn off / turn on / delete with the confirmations §10.7 writes out.

**Architecture:** The API plan (`2026-09-12-quillet-webhooks-api.md`) ships §9 first; this plan starts by regenerating `src/api/schema.d.ts` from the merged `openapi.json` and consumes exactly those four views. One hook file (`src/api/hooks/webhooks.ts`) carries the whole contract — ten hooks, one per route — and one pure module (`src/lib/webhook-events.ts`) holds the event catalogue as the dashboard words it, so the chip in a table row, the checkbox in the dialog and the chip in a delivery row are one table read three times. The msw double gains an in-memory subscription store and a delivery log that answers all ten routes with the API's own status codes and sentences, including the 20-subscription cap, the test route's two outcomes and the 429. The tab is a route beside `keys`; every screen is a component under `src/components/settings/`, because that is where the Keys screen that this one is modelled on lives. Nothing new is installed.

**Tech Stack:** Node 26; Vite 8 + React 19 + TanStack Router (file-based) + TanStack Query 5 + Tailwind 4 + shadcn (Radix) + react-hook-form + zod 4; Vitest + Testing Library + msw 2; Playwright + `@axe-core/playwright`; TypeScript 6.0.3. No new dependency: the sheet, the dropdown menu, the badge, the dialog and the confirm dialog all exist already (`src/components/ui/{sheet,dropdown-menu,badge,dialog}.tsx`, `src/components/confirm-dialog.tsx`).

**Spec:** `docs/superpowers/specs/2026-09-12-quillet-webhooks-design.md` — **§10 is binding and this plan implements all of it** (§10.1–§10.8); §9 (the management API), §9.1 (the views), §9.2–§9.6 (the routes, the field rules and the error envelopes) and §4.3 (the verification snippet) are consumed exactly as written; §11's "Dashboard unit" and "Dashboard e2e" bullets name the tests; §16's criteria 1 and 7 are this plan's to satisfy. The v1 spec `docs/superpowers/specs/2026-09-09-quillet-cms-design.md` §9.1–§9.5 supplies the settings layout, the form contract, the four states, the accessibility bar and the verification rule. The server-side contract is `docs/superpowers/plans/2026-09-12-quillet-webhooks-api.md` (its Task 5 produces the views this plan consumes, its Task 7 regenerates `schema.d.ts` and writes `apps/dashboard/e2e/api.env`). Prior rulings this plan must not contradict: `docs/superpowers/plans/2026-09-10-quillet-v1-dashboard-rulings.md` (R13 `ConfirmDialog` leaves error display to the caller; R28 `ConfirmDialog` gains an `error` prop shown inside the dialog; R31 `useMyRole` returns `{ role, isPending, isError, canManage }` and owner-only UI is hidden only on a *known* non-owner) and `docs/superpowers/plans/2026-09-11-quillet-components-dashboard-rulings.md` (R16 a `ConfirmDialog` may be the explanation rather than the question; R18(c) a hint that gates an action must also be visible inside the open menu or dialog).

## Global Constraints

- **Repo/branch:** `~/projects/Quillet/quillet-cms`, branch `feat/webhooks-dashboard` cut from `main` **after `2026-09-12-quillet-webhooks-api.md` has merged**. Nothing here is startable before that: Task 1 Step 1 regenerates the types from the merged contract and stops if `WebhookView` is not in it. Never push. Merge locally when the final review is clean (standing authorisation).
- **Node 26.** Every command in this plan runs after `source ~/.nvm/nvm.sh && nvm use 26`.
- **No new dependency.** If one were ever added, its version is checked with `npm view <pkg> version` in the same step and pinned as `^<that version>` — never a remembered number.
- **Consumes (from the API plan — exact contract, already merged; spec §9):**
  - `GET /api/v1/projects/{project}/webhooks` → `WebhookView[]`, oldest first, at most 20, no paging.
  - `POST /api/v1/projects/{project}/webhooks` → **201** `CreatedWebhookView`.
  - `GET|PATCH /api/v1/projects/{project}/webhooks/{id}` → `WebhookView`; `DELETE` → **204**, and a second delete is **404**.
  - `POST …/webhooks/{id}/rotate-secret` → **200** `CreatedWebhookView` (no body).
  - `POST …/webhooks/{id}/test` → **200** `DeliveryView`, delivered **synchronously**.
  - `GET …/webhooks/{id}/deliveries?status=&limit=&cursor=` → `DeliveryPage` = `{ items: DeliveryView[]; nextCursor: string | null }`, newest first, `limit` 1–100 default 50, `cursor` the last `id` seen.
  - `GET …/webhooks/{id}/deliveries/{deliveryId}` → `DeliveryDetailView`.
  - `POST …/webhooks/{id}/deliveries/{deliveryId}/redeliver` → **201** `DeliveryView`.
  - `WebhookView` (§9.1): `{ id, name, url, events, envs: string[] | null, active, paused: { at, reason } | null, lastDelivery: { at, status, code } | null, consecutiveFailures, verifySnippet, createdBy, createdAt, updatedAt }`. `CreatedWebhookView` is `WebhookView & { secret }` and is answered by the **two** routes above and by nothing else.
  - `DeliveryView` (§9.1): `{ id, event, env, status, attempts, maxAttempts, lastCode, lastError, lastAttemptAt, nextAttemptAt, redeliveredFrom, createdAt, completedAt }`. `DeliveryDetailView` adds `payload: { occurredAt, data }`, `log: { at, code, error, durationMs }[]` and `response: string | null`.
  - **Error envelopes**, exactly as the API plan's Global Constraints pin them: **422** `{ error: 'validation_failed', message, fields }` with `fields` keyed by dotted request path (`name`, `url`, `events`, `events.N`, `envs`, `envs.N`, `active`, `status`, `limit`, `cursor`, `_form`); the message is `Could not save the webhook.` on create and edit, `Could not send the test event.` on the test route, `Could not redeliver.` on redeliver and `Could not list the deliveries.` on the deliveries listing. **404** `{ error: 'not_found', message: 'No such webhook.' }` / `'No such delivery.'`. **403** `forbidden` for every non-owner. **429** `{ error: 'rate_limited', … }` on the test route past ten a minute per subscription.
- **Every sentence quoted in spec §10 is the copy.** Not a paraphrase, not a near-miss, not an improvement — the strings in this plan are written out so that none has to be invented at implementation time, and a test asserts on the same string the screen shows. The same rule the API plan states for its own sentences.
- **Owner-only.** The Webhooks link in `SettingsLayout`'s `<nav>` is rendered only when `useMyRole(slug).canManage`, exactly as the Keys link is; the page stays reachable by address, and a **known** non-owner is answered on the page — an `EmptyState` titled "You can't manage webhooks" — before the listing is asked for. A role nobody could work out leaves the screen up and lets the API's own 403 answer (R31).
- **`verifySnippet` comes from the view and is never hard-coded.** The snippet shown in the reveal is `webhook.verifySnippet` off the `CreatedWebhookView` the API just answered with — the one string the API's own suite signs against (§4.3). No copy of it lives in `src/`; the only other copy in this repository is the msw double's fixture, which exists so a unit test has something to assert *equality against the view* with.
- **The msw double implements every route of §9** with the same refusals: the field sentences of §9.2 under the same `fields` keys, the 20-subscription cap as `_form`, the owner 403 through the existing `refuse(slug, 'owner')`, `No such webhook.` / `No such delivery.` as 404, the cursor 422, the status 422, the test route's `Turn the webhook on to send a test event.` 422 and its 429, and the redeliver 422. The test route answers `delivered` for a URL whose path contains `ok` and `failed` for one containing `down` (§10.8). A test that needs a state the double cannot reach arranges it through `state` or `server.use`, never by loosening the double.
- **No real network in any test.** `test/setup.ts` runs `server.listen({ onUnhandledRequest: 'error' })`, so an unhandled request fails the test rather than leaving the machine. The browser suite talks only to the API and the dashboard that Playwright's `webServer` starts, plus a `node:http` receiver the test process itself opens on `127.0.0.1`.
- **Form contract (v1 §9.2/§9.3):** every input goes through `Field`/`FieldLayout` (label → help → control → error, `aria-describedby`/`aria-invalid` wired); a validation error sits under the input that caused it; `_form` and anything unplaceable goes in the `ApiForm` banner; destructive confirmations name the exact target through `ConfirmDialog`; no toasts for actionable errors.
- **Four states on every screen** — loading, empty, error, populated — exercised deliberately in tests (v1 §9.2, §9.5): the tab, the deliveries sheet and an expanded delivery row each have all four, and the tab has a fifth (the role state).
- **Accessibility (v1 §9.4, spec §10 preamble):** keyboard reachable throughout, visible focus rings, labels tied to controls, errors announced through `role="alert"`, status through `role="status"`, colour never the sole carrier — every status `Badge` carries text and an icon. axe clean (`wcag2a`, `wcag2aa`) on every new screen in every state at **1280** and **1024**, and no horizontal scrollbar at 1024.
- **Prettier** `{ semi: false, singleQuote: true, printWidth: 100, trailingComma: 'all' }` as configured; `npm run format:check` at the root is part of `npm run lint`.
- **Verification per task:** `npm test -w apps/dashboard` and `npm run lint` (root). Tasks that touch `e2e/` additionally run `npm run e2e -w apps/dashboard` — before which: `docker compose up -d`, and **kill anything already listening on :3000 or :5173** (`lsof -ti tcp:3000 -ti tcp:5173 | xargs -r kill`), because Playwright's `reuseExistingServer` will otherwise run the suite against a server nobody configured.
- **Commits:** conventional prefix, imperative subject, and a body saying *why*. **No AI/Claude attribution, no `Co-Authored-By`, no session trailers — ever.**

---

## File Structure

```
apps/dashboard/src/api/schema.d.ts                        regenerated from the merged openapi.json
apps/dashboard/src/api/keys.ts                            qk.webhooks / qk.webhook / qk.deliveries / qk.delivery
apps/dashboard/src/api/hooks/webhooks.ts                  NEW — the ten hooks and the five exported types
apps/dashboard/src/lib/webhook-events.ts                  NEW — SUBSCRIBABLE_EVENTS, eventLabel, eventDescription, PING
apps/dashboard/src/lib/copy.ts                            + webhookSecretShownOnce, verifyBeforeActing
apps/dashboard/src/components/secret-reveal.tsx           + the optional snippet section (§10.3)
apps/dashboard/src/routes/_app/p.$project/settings.tsx    + the Webhooks link, owner-only
apps/dashboard/src/routes/_app/p.$project/settings/webhooks.tsx  NEW — the route (§10.1)
apps/dashboard/src/components/settings/webhooks-panel.tsx NEW — role state, header, table, the action machine
apps/dashboard/src/components/settings/webhook-row.tsx    NEW — one subscription: chips, status, last delivery, Resume
apps/dashboard/src/components/settings/webhook-row-menu.tsx NEW — the seven row actions (§10.1)
apps/dashboard/src/components/settings/webhook-dialog.tsx NEW — New/Edit, and the reveal it becomes (§10.2, §10.3)
apps/dashboard/src/components/settings/webhook-form.tsx   NEW — the fields, the rules and the 422 placement (§10.2)
apps/dashboard/src/components/settings/rotate-secret-dialog.tsx NEW — the confirmation and its reveal (§10.4)
apps/dashboard/src/components/settings/webhook-test-banner.tsx  NEW — the result of a test event (§10.5)
apps/dashboard/src/components/settings/deliveries-sheet.tsx     NEW — the log, the filter, the paging (§10.6)
apps/dashboard/src/components/settings/delivery-row.tsx         NEW — the <details> row and its detail (§10.6)
apps/dashboard/src/components/settings/delete-webhook.tsx       NEW — turn off, turn on, delete (§10.7)
apps/dashboard/test/msw/{fixtures,state,handlers}.ts      the webhook double: subscriptions, deliveries, every §9 route
apps/dashboard/test/api/webhooks.test.ts                  NEW — the hooks and the double's shapes
apps/dashboard/test/lib/webhook-events.test.ts            NEW — the catalogue
apps/dashboard/test/settings/webhooks.test.tsx            NEW — the tab: five states, the row, Resume (§10.1)
apps/dashboard/test/settings/webhook-dialog.test.tsx      NEW — create/edit, the rules, the 422s (§10.2)
apps/dashboard/test/settings/webhook-secret.test.tsx      NEW — the reveal and the rotate (§10.3, §10.4)
apps/dashboard/test/settings/webhook-deliveries.test.tsx  NEW — the test banner and the sheet (§10.5, §10.6)
apps/dashboard/test/settings/webhook-actions.test.tsx     NEW — off, on, resume, delete (§10.7)
apps/dashboard/e2e/webhooks.spec.ts                       NEW — the browser flow with a real receiver (§11)
apps/dashboard/e2e/{component-states,a11y}.spec.ts        the tab, the dialog, the reveal and the sheet in every state
apps/dashboard/e2e/helpers.ts                             + startReceiver(), createWebhook()
README.md                                                 the dashboard section and the Browser verification table
docs/feature-status.md                                    the Webhooks row's Dashboard column → implemented
docs/superpowers/specs/2026-09-12-quillet-webhooks-design.md   §10 confirmed against what was built
```

---

### Task 1: Consume the contract — types, the event catalogue, the webhook double and the ten hooks

**Files:**
- Modify: `openapi.json` (already regenerated by the API plan; only read here), `apps/dashboard/src/api/schema.d.ts` (regenerated)
- Modify: `apps/dashboard/src/api/keys.ts`
- Create: `apps/dashboard/src/api/hooks/webhooks.ts`, `apps/dashboard/src/lib/webhook-events.ts`
- Modify: `apps/dashboard/test/msw/fixtures.ts`, `apps/dashboard/test/msw/state.ts`, `apps/dashboard/test/msw/handlers.ts`
- Test: `apps/dashboard/test/lib/webhook-events.test.ts`, `apps/dashboard/test/api/webhooks.test.ts`

**Interfaces:**
- Consumes: `components['schemas']['WebhookView' | 'CreatedWebhookView' | 'DeliveryView' | 'DeliveryDetailView' | 'DeliveryPage']` and `operations['webhooks.create']` from the regenerated `schema.d.ts`; `api` from `src/api/client.ts`; `qk` from `src/api/keys.ts`; `refuse`, `envelope`, `invalid`, `NOW`, `fx`, `state` from the existing msw double.
- Produces, in `src/lib/webhook-events.ts`: `type SubscribableEvent`; `SUBSCRIBABLE_EVENTS: readonly { value: SubscribableEvent; label: string; description: string }[]` — nine entries in the §4.2 order; `PING_EVENT = 'ping'`; `eventLabel(event: string): string` (the chip text, `'Test event'` for `ping`, the raw value for anything unknown); `MAX_CHIPS = 4`.
- Produces, in `src/api/hooks/webhooks.ts`: the exported types `WebhookView`, `CreatedWebhookView`, `DeliveryView`, `DeliveryDetailView`, `DeliveryPage`, `DeliveryStatus`, `WebhookBody`; and the hooks `webhooksQuery(slug)`, `useWebhooks(slug)`, `webhookQuery(slug, id)`, `useWebhook(slug, id, options?)`, `useCreateWebhook(slug)`, `useUpdateWebhook(slug)`, `useDeleteWebhook(slug)`, `useRotateSecret(slug)`, `useTestWebhook(slug)`, `deliveriesQuery(slug, id, status)`, `useDeliveries(slug, id, status, options?)`, `deliveryQuery(slug, id, deliveryId)`, `useDelivery(slug, id, deliveryId, options?)`, `useRedeliver(slug, id)`.
- Produces, in the double: `state.webhooks: WebhookView[]`, `state.deliveries: Map<string, DeliveryDetailView[]>`, `state.testEventsLeft: number`; `fx.webhookView`, `fx.deliveryDetail`, `fx.verifySnippet`, `webhookId(seed)`, `deliveryId(seed)`, `resetWebhookCounters()`; handlers for all ten routes of §9.

- [ ] **Step 1: The contract is there**

```bash
source ~/.nvm/nvm.sh && nvm use 26
npm run api:types                       # openapi.json → apps/dashboard/src/api/schema.d.ts
grep -c "WebhookView" apps/dashboard/src/api/schema.d.ts
grep -n "CreatedWebhookView\|DeliveryDetailView\|DeliveryPage" apps/dashboard/src/api/schema.d.ts | head
grep -n "verifySnippet" apps/dashboard/src/api/schema.d.ts | head -3
grep -n "webhooks/{id}/deliveries" apps/dashboard/src/api/schema.d.ts | head
```

Expected: `WebhookView`, `CreatedWebhookView`, `DeliveryView`, `DeliveryDetailView` and `DeliveryPage` present; `verifySnippet` on the webhook views; the seven paths of §9 in `paths`. If any of those is missing, the API plan is not merged — **stop**, and say so. (Before the API plan lands, `grep -i webhook schema.d.ts` finds exactly one line, `export type webhooks = Record<string, never>;`, which is openapi-typescript's always-present document-level field and not a Quillet type — that line alone means nothing has landed.)

- [ ] **Step 2: RED — the event catalogue**

`apps/dashboard/test/lib/webhook-events.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import {
  eventLabel,
  PING_EVENT,
  SUBSCRIBABLE_EVENTS,
  type SubscribableEvent,
} from '@/lib/webhook-events'

describe('the webhook event catalogue', () => {
  it('holds the nine subscribable events of the design, in its order', () => {
    expect(SUBSCRIBABLE_EVENTS.map((event) => event.value)).toEqual([
      'content.published',
      'content.unpublished',
      'content.deleted',
      'schema.published',
      'asset.created',
      'asset.updated',
      'asset.deleted',
      'environment.created',
      'environment.deleted',
    ])
  })

  it('does not offer `ping`, which only the test route sends', () => {
    expect(SUBSCRIBABLE_EVENTS.map((event) => event.value)).not.toContain(PING_EVENT)
  })

  it('words each one the way the tab and the dialog do', () => {
    expect(eventLabel('content.published')).toBe('Published')
    expect(eventLabel('content.unpublished')).toBe('Unpublished')
    expect(eventLabel('content.deleted')).toBe('Deleted')
    expect(eventLabel('schema.published')).toBe('Schema published')
    expect(eventLabel('asset.created')).toBe('Asset created')
    expect(eventLabel('environment.deleted')).toBe('Environment deleted')
  })

  it('names the test event, which is the one a delivery row shows and no form offers', () => {
    expect(eventLabel(PING_EVENT)).toBe('Test event')
  })

  // A catalogue the API grew and this dashboard has not: the row still says
  // something a person can read back to us, rather than nothing at all.
  it('falls back to the wire name for an event it has never heard of', () => {
    expect(eventLabel('release.created')).toBe('release.created')
  })

  it('says what each event is, and warns about the one nothing raises yet', () => {
    const descriptionOf = (value: SubscribableEvent) =>
      SUBSCRIBABLE_EVENTS.find((event) => event.value === value)!.description
    expect(descriptionOf('content.published')).toBe('A publish batch went live.')
    expect(descriptionOf('asset.updated')).toBe('Its name or alt text changed.')
    expect(descriptionOf('environment.deleted')).toBe('An environment was removed. Not sent yet.')
  })
})
```

Run: `npm test -w apps/dashboard -- test/lib/webhook-events` — FAIL, module missing.

- [ ] **Step 3: GREEN — `src/lib/webhook-events.ts`**

```ts
/**
 * The events a webhook may subscribe to, in the words this dashboard uses for
 * them (spec §4.2, §10.1, §10.2).
 *
 * One table read three times — the chip in a table row, the checkbox in the
 * dialog and the chip on a delivery — so a person who learns what "Schema
 * published" means on one screen has learnt it on all three. The wire names
 * stay wire names: they are what the API answers with and what a consumer
 * switches on, and they are shown verbatim in the dialog's 422 sentence.
 */
export const SUBSCRIBABLE_EVENTS = [
  {
    value: 'content.published',
    label: 'Published',
    description: 'A publish batch went live.',
  },
  {
    value: 'content.unpublished',
    label: 'Unpublished',
    description: 'Documents were taken out of delivery.',
  },
  { value: 'content.deleted', label: 'Deleted', description: 'Documents were deleted.' },
  {
    value: 'schema.published',
    label: 'Schema published',
    description: 'A schema was published or unpublished.',
  },
  { value: 'asset.created', label: 'Asset created', description: 'A file was uploaded.' },
  { value: 'asset.updated', label: 'Asset updated', description: 'Its name or alt text changed.' },
  { value: 'asset.deleted', label: 'Asset deleted', description: 'It was removed.' },
  {
    value: 'environment.created',
    label: 'Environment created',
    description: 'An environment was added.',
  },
  {
    // Reserved in the catalogue: no route deletes an environment today, so
    // nothing raises it (§4.2). Promised signals that never arrive are worse
    // than absent ones, so the checkbox says so where it is ticked.
    value: 'environment.deleted',
    label: 'Environment deleted',
    description: 'An environment was removed. Not sent yet.',
  },
] as const

export type SubscribableEvent = (typeof SUBSCRIBABLE_EVENTS)[number]['value']

/** Sent by the test route only, and never subscribable (§4.2, §9.5). */
export const PING_EVENT = 'ping'

/** How many event chips a table row draws before "+N more" (spec §10.1). */
export const MAX_CHIPS = 4

const LABELS = new Map<string, string>([
  ...SUBSCRIBABLE_EVENTS.map((event) => [event.value, event.label] as const),
  [PING_EVENT, 'Test event'],
])

/**
 * The chip text for one event.
 *
 * An unknown event is shown as its wire name rather than dropped: a delivery
 * log that silently omitted a row would be a log nobody can trust, and an API
 * that has grown an event this build has not heard of is exactly when somebody
 * is reading it.
 */
export function eventLabel(event: string): string {
  return LABELS.get(event) ?? event
}
```

Run: `npm test -w apps/dashboard -- test/lib/webhook-events` — PASS.

- [ ] **Step 4: RED — the double and the hooks**

`apps/dashboard/test/api/webhooks.test.ts`:

```tsx
import { describe, expect, it } from 'vitest'
import { waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import {
  useCreateWebhook,
  useDeliveries,
  useDelivery,
  useDeleteWebhook,
  useRedeliver,
  useRotateSecret,
  useTestWebhook,
  useUpdateWebhook,
  useWebhooks,
} from '@/api/hooks/webhooks'
import { isApiError } from '@/api/errors'
import { fx } from '../msw/fixtures'
import { renderHookWithProviders } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'

const WEBHOOKS = '/api/v1/projects/:project/webhooks'
const valid = {
  name: 'Marketing site',
  url: 'https://www.example.com/api/quillet/ok',
  events: ['content.published'],
  envs: ['main'],
}

describe('the webhooks hooks', () => {
  it('lists a project's webhooks, oldest first, with the snippet on every one', async () => {
    const { result } = renderHookWithProviders(() => useWebhooks('acme'))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toHaveLength(1)
    expect(result.current.data![0]).toMatchObject({ name: 'Marketing site', active: true })
    expect(result.current.data![0].verifySnippet).toBe(fx.verifySnippet)
  })

  it('creates one and answers with the secret, which the listing never carries', async () => {
    const { result } = renderHookWithProviders(() => useCreateWebhook('acme'))
    const created = await result.current.mutateAsync(valid)
    expect(created.secret).toMatch(/^whsec_/)
    expect(state.webhooks.at(-1)).not.toHaveProperty('secret')
    expect(state.webhooks.at(-1)).toMatchObject({ name: 'Marketing site', envs: ['main'] })
  })

  it('refuses a URL at a private address under the field it is about', async () => {
    const { result } = renderHookWithProviders(() => useCreateWebhook('acme'))
    await expect(
      result.current.mutateAsync({ ...valid, url: 'https://10.0.0.1/hook' }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        isApiError(err) &&
        err.status === 422 &&
        err.message === 'Could not save the webhook.' &&
        err.fields.url ===
          'This host resolves to a private address, which webhooks cannot reach.',
    )
  })

  it('refuses the twenty-first webhook as a whole-body problem', async () => {
    state.webhooks = Array.from({ length: 20 }, (_, index) => ({
      ...fx.webhookView,
      id: `66f1${String(index).padStart(20, '0')}`,
      name: `Hook ${index}`,
    }))
    const { result } = renderHookWithProviders(() => useCreateWebhook('acme'))
    await expect(result.current.mutateAsync(valid)).rejects.toSatisfy(
      (err: unknown) =>
        isApiError(err) && err.fields._form === 'A project may have at most 20 webhooks.',
    )
  })

  it('patches only what it is given, and turning it on clears the pause', async () => {
    state.webhooks[0].active = false
    state.webhooks[0].paused = { at: '2026-09-12T09:00:00.000Z', reason: 'Twenty attempts failed.' }
    state.webhooks[0].consecutiveFailures = 20
    const { result } = renderHookWithProviders(() => useUpdateWebhook('acme'))
    const patched = await result.current.mutateAsync({
      id: state.webhooks[0].id,
      body: { active: true },
    })
    expect(patched).toMatchObject({ active: true, paused: null, consecutiveFailures: 0 })
    expect(patched.name).toBe('Marketing site')
  })

  it('rotates the secret and answers with the new one', async () => {
    const { result } = renderHookWithProviders(() => useRotateSecret('acme'))
    const rotated = await result.current.mutateAsync(state.webhooks[0].id)
    expect(rotated.secret).toMatch(/^whsec_/)
    expect(rotated.id).toBe(state.webhooks[0].id)
  })

  it('deletes one, cascades its deliveries, and refuses a second delete', async () => {
    const id = state.webhooks[0].id
    const { result } = renderHookWithProviders(() => useDeleteWebhook('acme'))
    await result.current.mutateAsync(id)
    expect(state.webhooks).toHaveLength(0)
    expect(state.deliveries.has(id)).toBe(false)
    await expect(result.current.mutateAsync(id)).rejects.toSatisfy(
      (err: unknown) => isApiError(err) && err.status === 404 && err.message === 'No such webhook.',
    )
  })

  it('sends a test event synchronously and reports what the endpoint answered', async () => {
    const { result } = renderHookWithProviders(() => useTestWebhook('acme'))
    const delivery = await result.current.mutateAsync(state.webhooks[0].id)
    expect(delivery).toMatchObject({ event: 'ping', status: 'delivered', lastCode: 204 })
    expect(state.webhooks[0].lastDelivery).toMatchObject({ status: 'delivered', code: 204 })
  })

  it('reports a dead endpoint as a failure with the API's sentence', async () => {
    state.webhooks[0].url = 'https://www.example.com/api/quillet/down'
    const { result } = renderHookWithProviders(() => useTestWebhook('acme'))
    const delivery = await result.current.mutateAsync(state.webhooks[0].id)
    expect(delivery).toMatchObject({
      status: 'failed',
      lastCode: 503,
      lastError: 'The endpoint answered 503.',
    })
  })

  it('refuses a test event while the webhook is off, and past ten a minute', async () => {
    state.webhooks[0].active = false
    const { result } = renderHookWithProviders(() => useTestWebhook('acme'))
    await expect(result.current.mutateAsync(state.webhooks[0].id)).rejects.toSatisfy(
      (err: unknown) =>
        isApiError(err) &&
        err.message === 'Could not send the test event.' &&
        err.fields._form === 'Turn the webhook on to send a test event.',
    )
    state.webhooks[0].active = true
    state.testEventsLeft = 0
    await expect(result.current.mutateAsync(state.webhooks[0].id)).rejects.toSatisfy(
      (err: unknown) => isApiError(err) && err.status === 429,
    )
  })

  it('pages the deliveries by cursor, newest first, and filters by status', async () => {
    const id = state.webhooks[0].id
    const { result } = renderHookWithProviders(() => useDeliveries('acme', id, undefined))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    // The seed writes three, and the double's page is two.
    expect(result.current.items).toHaveLength(2)
    expect(result.current.hasNextPage).toBe(true)
    result.current.fetchNextPage()
    await waitFor(() => expect(result.current.items).toHaveLength(3))
    expect(result.current.items.map((row) => row.id)).toEqual(
      [...result.current.items].sort((a, b) => b.id.localeCompare(a.id)).map((row) => row.id),
    )

    const failed = renderHookWithProviders(() => useDeliveries('acme', id, 'failed'))
    await waitFor(() => expect(failed.result.current.isSuccess).toBe(true))
    expect(failed.result.current.items.every((row) => row.status === 'failed')).toBe(true)
  })

  it('refuses a cursor it did not issue', async () => {
    server.use(
      http.get(`${WEBHOOKS}/:id/deliveries`, () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not list the deliveries.',
            fields: { cursor: 'This cursor is not one the API issued.' },
          },
          { status: 422 },
        ),
      ),
    )
    const { result } = renderHookWithProviders(() =>
      useDeliveries('acme', state.webhooks[0].id, undefined),
    )
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(isApiError(result.current.error)).toBe(true)
  })

  it('reads one delivery whole: payload, attempts and the response excerpt', async () => {
    const id = state.webhooks[0].id
    const row = state.deliveries.get(id)![0]
    const { result } = renderHookWithProviders(() => useDelivery('acme', id, row.id))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toMatchObject({
      payload: { occurredAt: expect.any(String) },
      response: expect.any(String),
    })
    expect(result.current.data!.log.length).toBeGreaterThan(0)
  })

  it('redelivers as a new row that remembers where it came from', async () => {
    const id = state.webhooks[0].id
    const original = state.deliveries.get(id)![0]
    const { result } = renderHookWithProviders(() => useRedeliver('acme', id))
    const fresh = await result.current.mutateAsync(original.id)
    expect(fresh.id).not.toBe(original.id)
    expect(fresh).toMatchObject({
      redeliveredFrom: original.id,
      status: 'pending',
      attempts: 0,
      event: original.event,
    })
    expect(state.deliveries.get(id)![0].id).toBe(fresh.id)
  })

  it('refuses a redelivery while the webhook is off', async () => {
    const id = state.webhooks[0].id
    state.webhooks[0].active = false
    const { result } = renderHookWithProviders(() => useRedeliver('acme', id))
    await expect(
      result.current.mutateAsync(state.deliveries.get(id)![0].id),
    ).rejects.toSatisfy(
      (err: unknown) =>
        isApiError(err) &&
        err.message === 'Could not redeliver.' &&
        err.fields._form === 'Turn the webhook on to redeliver.',
    )
  })

  it('refuses everything to anybody but an owner', async () => {
    state.role = 'editor'
    const { result } = renderHookWithProviders(() => useWebhooks('acme'))
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(isApiError(result.current.error) && result.current.error.status).toBe(403)
  })
})
```

Run: `npm test -w apps/dashboard -- test/api/webhooks` — FAIL (no hooks, no handlers, no fixtures).

- [ ] **Step 5: GREEN — the fixtures**

`test/msw/fixtures.ts` — add the types beside the existing aliases:

```ts
export type WebhookView = components['schemas']['WebhookView']
export type CreatedWebhookView = components['schemas']['CreatedWebhookView']
export type DeliveryView = components['schemas']['DeliveryView']
export type DeliveryDetailView = components['schemas']['DeliveryDetailView']
```

then, after the key fixtures:

```ts
/**
 * The §4.3 verification snippet, as the API serves it on every webhook view.
 *
 * A fixture rather than an import: the real string lives in
 * `apps/api/src/webhooks/verify-snippet.ts` and reaches the dashboard only on
 * the wire, which is the whole point of the arrangement (§4.3) — the screen
 * shows the one the server tested. This copy exists so a test can assert that
 * what the screen shows *is the view's*, and it is deliberately the only other
 * copy in this repository.
 */
export const verifySnippet = `import { createHmac, timingSafeEqual } from 'node:crypto'

export function verifyQuilletSignature(rawBody: string, header: string, secret: string): boolean {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=', 2) as [string, string]))
  const t = Number(parts.t)
  if (!Number.isFinite(t) || Math.abs(Date.now() / 1000 - t) > 300) return false
  const expected = createHmac('sha256', secret).update(\`\${t}.\${rawBody}\`).digest()
  return header
    .split(',')
    .filter((p) => p.startsWith('v1='))
    .some((p) => {
      const given = Buffer.from(p.slice(3), 'hex')
      return given.length === expected.length && timingSafeEqual(given, expected)
    })
}
`

let webhookCounter = 0
let deliveryCounter = 0

/** An ObjectId-shaped id, stable per seed so an assertion can name one. */
export function webhookId(seed = webhookCounter++): string {
  return `66f1${String(seed).padStart(20, '0')}`
}

/**
 * A ULID-shaped id that sorts by creation, because the API's does (§3.2) and
 * the deliveries listing is a keyset on it, descending.
 */
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export function deliveryId(seed = deliveryCounter++): string {
  let tail = ''
  let n = seed
  for (let i = 0; i < 6; i++) {
    tail = CROCKFORD[n % 32] + tail
    n = Math.floor(n / 32)
  }
  return `01J7QZ3M8T5V9X2K4N6P${tail}`
}

export function resetWebhookCounters(): void {
  webhookCounter = 0
  deliveryCounter = 0
}
```

and inside the `fx` object:

```ts
  webhookView: {
    id: '66f100000000000000000000',
    name: 'Marketing site',
    url: 'https://www.example.com/api/quillet/ok',
    events: ['content.published', 'content.unpublished', 'content.deleted'],
    envs: ['main'],
    active: true,
    paused: null,
    lastDelivery: { at: NOW, status: 'delivered', code: 204 },
    consecutiveFailures: 0,
    verifySnippet,
    createdBy: 'user:u1',
    createdAt: NOW,
    updatedAt: NOW,
  } satisfies WebhookView,

  /** One delivery, whole — the listing serves it without `payload`/`log`/`response`. */
  deliveryDetail: {
    id: '01J7QZ3M8T5V9X2K4N6P000000',
    event: 'content.published',
    env: 'main',
    status: 'delivered',
    attempts: 1,
    maxAttempts: 6,
    lastCode: 204,
    lastError: null,
    lastAttemptAt: NOW,
    nextAttemptAt: null,
    redeliveredFrom: null,
    createdAt: NOW,
    completedAt: NOW,
    payload: {
      occurredAt: NOW,
      data: { items: [{ key: 'landing/hero', locale: 'en-US', version: 7 }] },
    },
    log: [{ at: NOW, code: 204, error: null, durationMs: 143 }],
    response: '',
  } satisfies DeliveryDetailView,
```

Also export `verifySnippet` on `fx` (`verifySnippet,`) so a test reads one name.

- [ ] **Step 6: GREEN — the state**

`test/msw/state.ts` — the `HandlerState` type gains:

```ts
  /** A project's webhook subscriptions, oldest first, at most twenty (§3.1). */
  webhooks: WebhookView[]
  /**
   * The log, by subscription id, newest first — the order the listing serves
   * and the order a redelivery is prepended in.
   */
  deliveries: Map<string, DeliveryDetailView[]>
  /**
   * Test events left in this minute for the whole double (§9.5 caps it per
   * subscription; one counter is enough to reach the 429 from a test, and the
   * double says so).
   */
  testEventsLeft: number
```

and `seed()` gains, before the `return`:

```ts
  resetWebhookCounters()
  const webhook: WebhookView = { ...structuredClone(fx.webhookView), id: webhookId() }
  // Three deliveries so a page of two leaves a `nextCursor`: two that landed
  // and one that did not, which is the filter's only honest test.
  const log: DeliveryDetailView[] = [
    { ...structuredClone(fx.deliveryDetail), id: deliveryId(2) },
    {
      ...structuredClone(fx.deliveryDetail),
      id: deliveryId(1),
      status: 'failed',
      attempts: 6,
      lastCode: 503,
      lastError: 'The endpoint answered 503.',
      completedAt: NOW,
      response: 'Service Unavailable',
      log: [{ at: NOW, code: 503, error: 'The endpoint answered 503.', durationMs: 87 }],
    },
    { ...structuredClone(fx.deliveryDetail), id: deliveryId(0), event: 'content.deleted' },
  ]
```

and, in the returned object:

```ts
    webhooks: [webhook],
    deliveries: new Map([[webhook.id, log]]),
    testEventsLeft: 10,
```

`resetFixtures()` already does `Object.assign(state, seed())`, so nothing else changes — and the `Map` is rebuilt per reset rather than cleared, which is what keeps one test's redelivery out of the next one's listing.

- [ ] **Step 7: GREEN — the handlers**

`test/msw/handlers.ts` — the sentences, with the others at the top of the file:

```ts
const NO_SUCH_WEBHOOK = 'No such webhook.'
const NO_SUCH_DELIVERY = 'No such delivery.'
const COULD_NOT_SAVE_WEBHOOK = 'Could not save the webhook.'
const COULD_NOT_LIST_DELIVERIES = 'Could not list the deliveries.'
const COULD_NOT_SEND_TEST = 'Could not send the test event.'
const COULD_NOT_REDELIVER = 'Could not redeliver.'
const MAX_WEBHOOKS = 20
const TOO_MANY_WEBHOOKS = `A project may have at most ${MAX_WEBHOOKS} webhooks.`
const TURN_ON_TO_TEST = 'Turn the webhook on to send a test event.'
const TURN_ON_TO_REDELIVER = 'Turn the webhook on to redeliver.'
const NO_SUCH_ENVIRONMENT = 'This project has no environment with that key.'
const BAD_WEBHOOK_CURSOR = 'This cursor is not one the API issued.'
const PRIVATE_ADDRESS =
  'This host resolves to a private address, which webhooks cannot reach.'
const CHOOSE_AN_ENVIRONMENT =
  'Choose at least one environment, or leave the list out for all of them.'
const DELIVERY_STATUSES = ['pending', 'delivering', 'delivered', 'failed'] as const
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/
const MAX_WEBHOOK_URL = 2048
/** What the double pages by; the API defaults to 50 and caps at 100. */
const DELIVERY_PAGE = 2
```

The helpers, after the asset double's helpers:

```ts
// ── the webhook double ──────────────────────────────────────────────────────
//
// The shape of §9, not the implementation. Deliberately smaller than the API,
// and a test that needs more belongs against it:
//  - no signing, no worker and no real request: a test event is answered
//    `delivered` for a URL whose path contains `ok` and `failed` for one
//    containing `down` (§10.8), and nothing else ever moves a row;
//  - the egress guard is the address rule only — `https:` (or `http:`, refused
//    as production refuses it), no userinfo, 2048 characters, and a literal in
//    10/8, 127/8, 192.168/16 or the name `localhost` as the private class;
//  - `limit` is ignored and the page is two, so three seeded rows leave a
//    `nextCursor` without a test having to write fifty-one;
//  - the rate cap is one counter for the whole double rather than one per
//    subscription.

const webhookOf = (id: string) => state.webhooks.find((row) => row.id === id)

/** The listing's view of a delivery: §9.1's `DeliveryView`, and none of the rest. */
function toDeliveryView(row: DeliveryDetailView): DeliveryView {
  const { payload, log, response, ...view } = row
  return view
}

/** §7.2's address rule, as much of it as a string can answer. */
function badWebhookUrl(raw: string): string | null {
  const value = raw.trim()
  if (value === '') return 'Enter a URL.'
  if (value.length > MAX_WEBHOOK_URL) return `Use at most ${MAX_WEBHOOK_URL} characters.`
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return 'Use an https:// URL.'
  }
  if (url.protocol !== 'https:') return 'Use an https:// URL.'
  if (url.username !== '' || url.password !== '') {
    return 'Do not put a username or password in the URL.'
  }
  const host = url.hostname.toLowerCase()
  const isPrivate =
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host)
  return isPrivate ? PRIVATE_ADDRESS : null
}

/**
 * §9.2's body rules for both `POST` and `PATCH`.
 *
 * `partial` is what tells them apart: on a `PATCH` a field that is absent is
 * not a field that is empty, and only what was sent is judged.
 */
function webhookProblems(body: Record<string, unknown>, partial: boolean) {
  const fields: Record<string, string> = {}
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key)
  const known = new Set(['name', 'url', 'events', 'envs', 'active'])
  for (const key of Object.keys(body)) {
    if (!known.has(key)) fields[key] = 'Unknown field.'
  }

  if (!partial || has('name')) {
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (name === '') fields.name = 'Enter a name.'
    else if (name.length > 64) fields.name = 'Use at most 64 characters.'
  }
  if (!partial || has('url')) {
    const problem = badWebhookUrl(typeof body.url === 'string' ? body.url : '')
    if (problem) fields.url = problem
  }
  if (!partial || has('events')) {
    const events = Array.isArray(body.events) ? (body.events as string[]) : []
    const catalogue = SUBSCRIBABLE_EVENTS.map((event) => event.value)
    if (events.length === 0) fields.events = 'Choose at least one event.'
    else if (new Set(events).size !== events.length) fields.events = 'List each event only once.'
    else {
      const off = events.findIndex((event) => !catalogue.includes(event as SubscribableEvent))
      if (off !== -1) fields[`events.${off}`] = `Choose from: ${catalogue.join(', ')}.`
    }
  }
  if (has('envs') && body.envs !== null) {
    const envs = Array.isArray(body.envs) ? (body.envs as string[]) : []
    if (envs.length === 0) fields.envs = CHOOSE_AN_ENVIRONMENT
    else if (new Set(envs).size !== envs.length) fields.envs = 'List each environment only once.'
    else {
      const off = envs.findIndex(
        (env) => !state.environments.some((environment) => environment.key === env),
      )
      if (off !== -1) fields[`envs.${off}`] = NO_SUCH_ENVIRONMENT
    }
  }
  if (has('active') && typeof body.active !== 'boolean') fields.active = 'Use true or false.'

  return fields
}

let secretCounter = 0
const mintWebhookSecret = () => `whsec_double${secretCounter++}`
```

The handlers themselves, after the `// ── keys ──` block:

```ts
  // ── webhooks ──────────────────────────────────────────────────────────────
  http.get('/api/v1/projects/:project/webhooks', ({ params }) => {
    const denied = refuse(String(params.project), 'owner')
    return denied ?? HttpResponse.json(state.webhooks)
  }),

  http.post('/api/v1/projects/:project/webhooks', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const body = (await request.json()) as Record<string, unknown>
    if (state.webhooks.length >= MAX_WEBHOOKS) {
      return invalid({ _form: TOO_MANY_WEBHOOKS }, COULD_NOT_SAVE_WEBHOOK)
    }
    const fields = webhookProblems(body, false)
    if (Object.keys(fields).length > 0) return invalid(fields, COULD_NOT_SAVE_WEBHOOK)
    const created: WebhookView = {
      ...structuredClone(fx.webhookView),
      id: webhookId(),
      name: String(body.name).trim(),
      url: String(body.url).trim(),
      events: body.events as WebhookView['events'],
      envs: (body.envs ?? null) as string[] | null,
      active: body.active === undefined ? true : Boolean(body.active),
      paused: null,
      lastDelivery: null,
      consecutiveFailures: 0,
      createdAt: NOW,
      updatedAt: NOW,
    }
    state.webhooks.push(created)
    state.deliveries.set(created.id, [])
    return HttpResponse.json({ ...created, secret: mintWebhookSecret() }, { status: 201 })
  }),

  http.get('/api/v1/projects/:project/webhooks/:id', ({ params }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const webhook = webhookOf(String(params.id))
    return webhook
      ? HttpResponse.json(webhook)
      : envelope(404, 'not_found', NO_SUCH_WEBHOOK)
  }),

  http.patch('/api/v1/projects/:project/webhooks/:id', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const webhook = webhookOf(String(params.id))
    if (!webhook) return envelope(404, 'not_found', NO_SUCH_WEBHOOK)
    const body = (await request.json()) as Record<string, unknown>
    const fields = webhookProblems(body, true)
    if (Object.keys(fields).length > 0) return invalid(fields, COULD_NOT_SAVE_WEBHOOK)

    if (body.name !== undefined) webhook.name = String(body.name).trim()
    if (body.url !== undefined) webhook.url = String(body.url).trim()
    if (body.events !== undefined) webhook.events = body.events as WebhookView['events']
    if (body.envs !== undefined) webhook.envs = (body.envs ?? null) as string[] | null
    if (body.active !== undefined) {
      webhook.active = Boolean(body.active)
      // Turning it on clears the worker's pause and the run of failures with
      // it (§9.2); turning it off cancels what was waiting.
      if (webhook.active) {
        webhook.paused = null
        webhook.consecutiveFailures = 0
      } else {
        for (const row of state.deliveries.get(webhook.id) ?? []) {
          if (row.status === 'pending') {
            row.status = 'failed'
            row.lastError = 'Cancelled: the webhook was turned off.'
            row.nextAttemptAt = null
            row.completedAt = NOW
          }
        }
      }
    }
    webhook.updatedAt = NOW
    return HttpResponse.json(webhook)
  }),

  http.delete('/api/v1/projects/:project/webhooks/:id', ({ params }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const id = String(params.id)
    if (!webhookOf(id)) return envelope(404, 'not_found', NO_SUCH_WEBHOOK)
    // Hard, and cascading to the log (§3.1): there is nothing to restore a
    // subscription to, so a second delete is a 404 and not a shrug.
    state.webhooks = state.webhooks.filter((row) => row.id !== id)
    state.deliveries.delete(id)
    return new HttpResponse(null, { status: 204 })
  }),

  http.post('/api/v1/projects/:project/webhooks/:id/rotate-secret', ({ params }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const webhook = webhookOf(String(params.id))
    if (!webhook) return envelope(404, 'not_found', NO_SUCH_WEBHOOK)
    webhook.updatedAt = NOW
    return HttpResponse.json({ ...webhook, secret: mintWebhookSecret() })
  }),

  http.post('/api/v1/projects/:project/webhooks/:id/test', ({ params }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const webhook = webhookOf(String(params.id))
    if (!webhook) return envelope(404, 'not_found', NO_SUCH_WEBHOOK)
    if (!webhook.active) return invalid({ _form: TURN_ON_TO_TEST }, COULD_NOT_SEND_TEST)
    if (state.testEventsLeft <= 0) {
      return HttpResponse.json(
        { error: 'rate_limited', message: 'Too many test events; try again in a minute.' },
        { status: 429, headers: { 'retry-after': '60' } },
      )
    }
    state.testEventsLeft -= 1
    const delivered = webhook.url.includes('down') ? false : webhook.url.includes('ok')
    const row: DeliveryDetailView = {
      ...structuredClone(fx.deliveryDetail),
      id: deliveryId(),
      event: 'ping',
      env: null,
      maxAttempts: 1,
      attempts: 1,
      status: delivered ? 'delivered' : 'failed',
      lastCode: delivered ? 204 : 503,
      lastError: delivered ? null : 'The endpoint answered 503.',
      nextAttemptAt: null,
      completedAt: NOW,
      payload: {
        occurredAt: NOW,
        data: {
          subscription: { id: webhook.id, name: webhook.name },
          message: 'Hello from Quillet.',
        },
      },
      log: [
        {
          at: NOW,
          code: delivered ? 204 : 503,
          error: delivered ? null : 'The endpoint answered 503.',
          durationMs: 143,
        },
      ],
      response: delivered ? '' : 'Service Unavailable',
    }
    state.deliveries.get(webhook.id)?.unshift(row)
    // A ping never counts toward the pause, and is still the truth about the
    // endpoint — so it moves `lastDelivery` and nothing else (§9.5).
    webhook.lastDelivery = { at: NOW, status: row.status as 'delivered' | 'failed', code: row.lastCode }
    return HttpResponse.json(toDeliveryView(row))
  }),

  http.get('/api/v1/projects/:project/webhooks/:id/deliveries', ({ params, request }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const webhook = webhookOf(String(params.id))
    if (!webhook) return envelope(404, 'not_found', NO_SUCH_WEBHOOK)
    const query = new URL(request.url).searchParams
    const status = query.get('status')
    if (status !== null && !DELIVERY_STATUSES.includes(status as never)) {
      return invalid(
        { status: `Use one of: ${DELIVERY_STATUSES.join(', ')}.` },
        COULD_NOT_LIST_DELIVERIES,
      )
    }
    const cursor = query.get('cursor')
    if (cursor !== null && !ULID.test(cursor)) {
      return invalid({ cursor: BAD_WEBHOOK_CURSOR }, COULD_NOT_LIST_DELIVERIES)
    }
    let rows = (state.deliveries.get(webhook.id) ?? []).filter(
      (row) => status === null || row.status === status,
    )
    if (cursor) rows = rows.filter((row) => row.id < cursor)
    const page = rows.slice(0, DELIVERY_PAGE)
    return HttpResponse.json({
      items: page.map(toDeliveryView),
      nextCursor: rows.length > page.length ? page.at(-1)!.id : null,
    })
  }),

  http.get('/api/v1/projects/:project/webhooks/:id/deliveries/:deliveryId', ({ params }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const webhook = webhookOf(String(params.id))
    if (!webhook) return envelope(404, 'not_found', NO_SUCH_WEBHOOK)
    const row = state.deliveries
      .get(webhook.id)
      ?.find((delivery) => delivery.id === String(params.deliveryId))
    return row ? HttpResponse.json(row) : envelope(404, 'not_found', NO_SUCH_DELIVERY)
  }),

  http.post(
    '/api/v1/projects/:project/webhooks/:id/deliveries/:deliveryId/redeliver',
    ({ params }) => {
      const denied = refuse(String(params.project), 'owner')
      if (denied) return denied
      const webhook = webhookOf(String(params.id))
      if (!webhook) return envelope(404, 'not_found', NO_SUCH_WEBHOOK)
      const log = state.deliveries.get(webhook.id) ?? []
      const original = log.find((delivery) => delivery.id === String(params.deliveryId))
      if (!original) return envelope(404, 'not_found', NO_SUCH_DELIVERY)
      if (!webhook.active) return invalid({ _form: TURN_ON_TO_REDELIVER }, COULD_NOT_REDELIVER)
      // A new row rather than a reset one: the failed row is the record of
      // what happened, and "attempt 7 of 6" is not a sentence (§9.6).
      const fresh: DeliveryDetailView = {
        ...structuredClone(original),
        id: deliveryId(),
        status: 'pending',
        attempts: 0,
        maxAttempts: original.event === 'ping' ? 1 : 6,
        lastCode: null,
        lastError: null,
        lastAttemptAt: null,
        nextAttemptAt: NOW,
        redeliveredFrom: original.id,
        createdAt: NOW,
        completedAt: null,
        log: [],
        response: null,
      }
      log.unshift(fresh)
      return HttpResponse.json(toDeliveryView(fresh), { status: 201 })
    },
  ),
```

- [ ] **Step 8: GREEN — the query keys and the hooks**

`src/api/keys.ts` gains, after `keys`:

```ts
  /** A project's webhook subscriptions: at most twenty, so one key and no filters. */
  webhooks: (slug: string) => ['webhooks', slug] as const,
  webhook: (slug: string, id: string) => ['webhook', slug, id] as const,
  /**
   * One webhook's delivery log, by the status filter that produced it.
   *
   * The filter is part of the key because it is part of the *answer* — the
   * server decides what matches, so a page of failures is not a subset of a
   * page of everything. Every invalidation is the `['deliveries', slug, id]`
   * prefix, which reaches all of them at once.
   */
  deliveries: (slug: string, id: string, status: string | undefined) =>
    ['deliveries', slug, id, status ?? 'all'] as const,
  delivery: (slug: string, id: string, deliveryId: string) =>
    ['delivery', slug, id, deliveryId] as const,
```

`src/api/hooks/webhooks.ts`:

```ts
import {
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { components, operations } from '../schema'

export type WebhookView = components['schemas']['WebhookView']
export type CreatedWebhookView = components['schemas']['CreatedWebhookView']
export type DeliveryView = components['schemas']['DeliveryView']
export type DeliveryDetailView = components['schemas']['DeliveryDetailView']
export type DeliveryPage = components['schemas']['DeliveryPage']
export type DeliveryStatus = DeliveryView['status']
/** One body for `POST` and `PATCH`; on a `PATCH` every field is optional (§9.2). */
export type WebhookBody = operations['webhooks.create']['requestBody']['content']['application/json']

const LIST = '/api/v1/projects/{project}/webhooks'
const ONE = '/api/v1/projects/{project}/webhooks/{id}'
const ROTATE = '/api/v1/projects/{project}/webhooks/{id}/rotate-secret'
const TEST = '/api/v1/projects/{project}/webhooks/{id}/test'
const DELIVERIES = '/api/v1/projects/{project}/webhooks/{id}/deliveries'
const DELIVERY = '/api/v1/projects/{project}/webhooks/{id}/deliveries/{deliveryId}'
const REDELIVER = '/api/v1/projects/{project}/webhooks/{id}/deliveries/{deliveryId}/redeliver'

/** What one page of the sheet asks for; the API's own default, and its ceiling is 100. */
const PAGE = 50

/**
 * A project's webhooks, oldest first (§9.3).
 *
 * Owner-only, so a 403 here is an answer rather than a bug: the tab is not
 * offered to anybody else, and somebody who typed the address gets the API's
 * own sentence for it.
 */
export const webhooksQuery = (slug: string) =>
  queryOptions({
    queryKey: qk.webhooks(slug),
    queryFn: async (): Promise<WebhookView[]> =>
      (await api.GET(LIST, { params: { path: { project: slug } } })).data!,
  })

export const useWebhooks = (slug: string) => useQuery(webhooksQuery(slug))

export const webhookQuery = (slug: string, id: string) =>
  queryOptions({
    queryKey: qk.webhook(slug, id),
    queryFn: async (): Promise<WebhookView> =>
      (await api.GET(ONE, { params: { path: { project: slug, id } } })).data!,
  })

/** `enabled` because the row already holds the whole view; asked only when something needs it fresh. */
export const useWebhook = (slug: string, id: string, options: { enabled?: boolean } = {}) =>
  useQuery({ ...webhookQuery(slug, id), ...options })

/**
 * Creates one and answers with it, secret and all.
 *
 * The response is returned rather than written into the cache, exactly as
 * `useCreateKey` does it: the listing holds `WebhookView`s, which have no
 * `secret`, and putting a `CreatedWebhookView` there would leave the one
 * string the API promises to show once sitting in memory for as long as the
 * tab is open. `gcTime: 0` finishes the job — a settled mutation is kept five
 * minutes by default, holding its response.
 */
export function useCreateWebhook(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: WebhookBody): Promise<CreatedWebhookView> =>
      (await api.POST(LIST, { params: { path: { project: slug } }, body })).data!,
    gcTime: 0,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.webhooks(slug) }),
  })
}

export function useUpdateWebhook(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      id,
      body,
    }: {
      id: string
      body: Partial<WebhookBody>
    }): Promise<WebhookView> =>
      (await api.PATCH(ONE, { params: { path: { project: slug, id } }, body })).data!,
    onSuccess: (webhook) => {
      queryClient.setQueryData(qk.webhook(slug, webhook.id), webhook)
      void queryClient.invalidateQueries({ queryKey: qk.webhooks(slug) })
      // Turning it off cancels what was waiting, so the log moved too (§6.5).
      void queryClient.invalidateQueries({ queryKey: ['deliveries', slug, webhook.id] })
    },
  })
}

export function useDeleteWebhook(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      await api.DELETE(ONE, { params: { path: { project: slug, id } } })
    },
    onSuccess: (_result, id) => {
      // The row and its log are gone on the server; holding either would let a
      // sheet reopen on a subscription that no longer exists.
      queryClient.removeQueries({ queryKey: qk.webhook(slug, id) })
      queryClient.removeQueries({ queryKey: ['deliveries', slug, id] })
      queryClient.removeQueries({ queryKey: ['delivery', slug, id] })
      void queryClient.invalidateQueries({ queryKey: qk.webhooks(slug) })
    },
  })
}

/** The secret again, once. `gcTime: 0` for the reason `useCreateWebhook` has it. */
export function useRotateSecret(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<CreatedWebhookView> =>
      (await api.POST(ROTATE, { params: { path: { project: slug, id } } })).data!,
    gcTime: 0,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.webhooks(slug) }),
  })
}

/**
 * One `ping`, delivered while the request is open (§9.5).
 *
 * So this mutation takes as long as the attempt does — up to the deployment's
 * timeout — which is why the menu item says "Sending…" for that long rather
 * than answering "queued".
 */
export function useTestWebhook(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<DeliveryView> =>
      (await api.POST(TEST, { params: { path: { project: slug, id } } })).data!,
    onSuccess: (_delivery, id) => {
      // A ping moves `lastDelivery` on the subscription and adds a row to its
      // log: both listings are stale the moment this resolves.
      void queryClient.invalidateQueries({ queryKey: qk.webhooks(slug) })
      void queryClient.invalidateQueries({ queryKey: ['deliveries', slug, id] })
    },
  })
}

export const deliveriesQuery = (slug: string, id: string, status: DeliveryStatus | undefined) =>
  infiniteQueryOptions({
    queryKey: qk.deliveries(slug, id, status),
    queryFn: async ({ pageParam }): Promise<DeliveryPage> =>
      (
        await api.GET(DELIVERIES, {
          params: {
            path: { project: slug, id },
            query: {
              limit: PAGE,
              ...(status ? { status } : {}),
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        })
      ).data!,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })

/**
 * The log, paged by cursor rather than drained: it keeps thirty days, and the
 * sheet has a "Load more" for exactly this.
 */
export function useDeliveries(
  slug: string,
  id: string,
  status: DeliveryStatus | undefined,
  options: { enabled?: boolean } = {},
) {
  const query = useInfiniteQuery({ ...deliveriesQuery(slug, id, status), ...options })
  return {
    items: query.data?.pages.flatMap((page) => page.items) ?? [],
    hasNextPage: query.hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
    fetchNextPage: () => void query.fetchNextPage(),
    isPending: query.isPending,
    isSuccess: query.isSuccess,
    isError: query.isError,
    error: query.error,
    refetch: () => void query.refetch(),
  }
}

export const deliveryQuery = (slug: string, id: string, deliveryId: string) =>
  queryOptions({
    queryKey: qk.delivery(slug, id, deliveryId),
    queryFn: async (): Promise<DeliveryDetailView> =>
      (await api.GET(DELIVERY, { params: { path: { project: slug, id, deliveryId } } })).data!,
  })

/** `enabled` because a row's detail is read when the row is opened, never per row. */
export const useDelivery = (
  slug: string,
  id: string,
  deliveryId: string,
  options: { enabled?: boolean } = {},
) => useQuery({ ...deliveryQuery(slug, id, deliveryId), ...options })

export function useRedeliver(slug: string, id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (deliveryId: string): Promise<DeliveryView> =>
      (await api.POST(REDELIVER, { params: { path: { project: slug, id, deliveryId } } })).data!,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['deliveries', slug, id] }),
  })
}
```

Run: `npm test -w apps/dashboard -- test/api/webhooks` — PASS.

- [ ] **Step 9: Run the suite**

Run: `npm test -w apps/dashboard && npm run lint`
Expected: PASS. Existing suites are untouched by the new state fields because `seed()` fills them, and the new handlers answer paths nothing else requests.

- [ ] **Step 10: Commit**

```bash
git add apps/dashboard/src/api apps/dashboard/src/lib/webhook-events.ts apps/dashboard/test
git commit -m "feat(dashboard): consume the webhook contract, with a double for every route

Ten hooks, one per route of the management API, and an msw double that
answers all of them with the API's own sentences — the field rules, the
twenty-webhook cap, the test route's two outcomes and its 429, the cursor
and status refusals, and the cascade a delete makes. The event catalogue
is one table so a chip, a checkbox and a delivery row all say the same
word for the same event."
```

---
### Task 2: The Webhooks tab — route, owner-only link, the table, its five states and the row menu

**Files:**
- Create: `apps/dashboard/src/routes/_app/p.$project/settings/webhooks.tsx`, `apps/dashboard/src/components/settings/webhooks-panel.tsx`, `apps/dashboard/src/components/settings/webhook-row.tsx`, `apps/dashboard/src/components/settings/webhook-row-menu.tsx`
- Modify: `apps/dashboard/src/routes/_app/p.$project/settings.tsx`, `apps/dashboard/src/routeTree.gen.ts` (regenerated by Vite; commit it)
- Test: `apps/dashboard/test/settings/webhooks.test.tsx`

**Interfaces:**
- Consumes: `useWebhooks`, `useUpdateWebhook`, `type WebhookView` (Task 1); `SUBSCRIBABLE_EVENTS`, `eventLabel`, `MAX_CHIPS` (Task 1); `useMyRole` from `@/api/hooks/members`; `EmptyState`, `ErrorState`, `LoadingState` from `@/components/states/*`; `Badge`, `Button`, `Skeleton` from `@/components/ui/*`; `DropdownMenu*` from `@/components/ui/dropdown-menu`; `relativeTime` from `@/lib/relative-time`; `errorMessage` from `@/api/errors`; `getRouteApi('/_app/p/$project')` for `{ project }`.
- Produces: `WebhooksPanel({ slug, role })`; `WebhookAction = { kind: 'create' } | { kind: 'edit' | 'rotate' | 'test' | 'deliveries' | 'off' | 'delete'; webhook: WebhookView }`; `WebhookRow({ slug, webhook, onAction })`; `WebhookRowMenu({ webhook, onAction, testing })`; `statusOf(webhook): { label: 'On' | 'Off' | 'Paused'; icon: LucideIcon }`; `lastDeliveryLine(webhook): string`.

> **What this task deliberately leaves unrendered.** `WebhooksPanel` holds one `action` state and a `switch` over it. Task 2 renders no branch of that switch: `'create'` and `'edit'` are Task 3, `'rotate'` is Task 4, `'test'` and `'deliveries'` are Task 5, `'off'` and `'delete'` are Task 6. Each later task adds exactly one branch to this file and says so. Until Task 6 the tab is not shippable on its own; the branch is, and the tests in each task cover what exists at that point. This is the only file in the plan that more than one task writes, and these seven lines are the whole of it.

- [ ] **Step 1: RED — the tab, its five states and the row**

`apps/dashboard/test/settings/webhooks.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { NOW } from '../msw/fixtures'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'

const WEBHOOKS = '/api/v1/projects/:project/webhooks'
const BROKE = 'The webhook store is unreachable.'

describe('/settings/webhooks', () => {
  it('says what a webhook is for, and offers a new one', async () => {
    await renderRoute('/p/acme/settings/webhooks')
    expect(await screen.findByRole('heading', { name: 'Webhooks' })).toBeInTheDocument()
    expect(
      screen.getByText(
        'Tell another system when content here changes. Every request is signed with the webhook’s secret.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New webhook' })).toBeInTheDocument()
  })

  it('is refused to a known non-owner, without dressing it as a failure', async () => {
    state.role = 'editor'
    await renderRoute('/p/acme/settings/webhooks')
    expect(await screen.findByText("You can't manage webhooks")).toBeInTheDocument()
    expect(screen.getByText('You need the owner role to manage webhooks.')).toBeInTheDocument()
    // No alert and no Try again: a refusal that is knowable up front is not a
    // failure to load, and a retry would not help.
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('offers the tab to an owner and hides it from everybody else', async () => {
    await renderRoute('/p/acme/settings')
    const sections = await screen.findByRole('navigation', { name: 'Settings sections' })
    expect(within(sections).getByRole('link', { name: 'Webhooks' })).toBeInTheDocument()

    state.role = 'editor'
    await renderRoute('/p/acme/settings')
    const forEditor = await screen.findAllByRole('navigation', { name: 'Settings sections' })
    expect(within(forEditor.at(-1)!).queryByRole('link', { name: 'Webhooks' })).toBeNull()
  })

  it('draws three skeleton rows under the real header while the listing is in flight', async () => {
    server.use(http.get(WEBHOOKS, () => delay('infinite') as never))
    await renderRoute('/p/acme/settings/webhooks')
    const busy = await screen.findByRole('status', { name: 'Loading webhooks' })
    expect(busy).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('button', { name: 'New webhook' })).toBeInTheDocument()
  })

  it('explains what a webhook is when the project has none', async () => {
    state.webhooks = []
    await renderRoute('/p/acme/settings/webhooks')
    expect(await screen.findByText('No webhooks yet')).toBeInTheDocument()
    expect(
      screen.getByText(
        'A webhook tells a site or a build server that something was published, so it can refresh what it cached. Add one for each system that needs to know.',
      ),
    ).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'New webhook' })).toHaveLength(1)
  })

  it('says what went wrong, and offers to try again', async () => {
    server.use(
      http.get(WEBHOOKS, () =>
        HttpResponse.json({ error: 'internal', message: BROKE }, { status: 500 }),
      ),
    )
    await renderRoute('/p/acme/settings/webhooks')
    expect(await screen.findByRole('alert')).toHaveTextContent(BROKE)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('lists a webhook with its URL, its events, its environments and its last delivery', async () => {
    await renderRoute('/p/acme/settings/webhooks')
    const row = await screen.findByRole('row', { name: /Marketing site/ })
    const url = within(row).getByTitle('https://www.example.com/api/quillet/ok')
    expect(url).toHaveTextContent('https://www.example.com/api/quillet/ok')
    expect(within(row).getByText('Published')).toBeInTheDocument()
    expect(within(row).getByText('Unpublished')).toBeInTheDocument()
    expect(within(row).getByText('Deleted')).toBeInTheDocument()
    expect(within(row).getByText('main')).toBeInTheDocument()
    expect(within(row).getByText('On')).toBeInTheDocument()
    expect(within(row).getByText(/^Delivered · 204 · /)).toBeInTheDocument()
    expect(within(row).getByTitle(NOW)).toBeInTheDocument()
  })

  it('draws four event chips and hides the rest behind a count that names them', async () => {
    state.webhooks[0].events = [
      'content.published',
      'content.unpublished',
      'content.deleted',
      'schema.published',
      'asset.created',
      'environment.created',
    ]
    await renderRoute('/p/acme/settings/webhooks')
    const row = await screen.findByRole('row', { name: /Marketing site/ })
    const more = within(row).getByText('+2 more')
    expect(more).toHaveAttribute('title', 'Asset created, Environment created')
    expect(within(row).queryByText('Asset created')).toBeNull()
  })

  it('says "All" where a webhook names no environment', async () => {
    state.webhooks[0].envs = null
    await renderRoute('/p/acme/settings/webhooks')
    const row = await screen.findByRole('row', { name: /Marketing site/ })
    expect(within(row).getByText('All')).toBeInTheDocument()
  })

  it('says "Never" before anything has been attempted', async () => {
    state.webhooks[0].lastDelivery = null
    await renderRoute('/p/acme/settings/webhooks')
    const row = await screen.findByRole('row', { name: /Marketing site/ })
    expect(within(row).getByText('Never')).toBeInTheDocument()
  })

  it('tells an owner-off webhook apart from one the worker paused', async () => {
    state.webhooks[0].active = false
    await renderRoute('/p/acme/settings/webhooks')
    let row = await screen.findByRole('row', { name: /Marketing site/ })
    expect(within(row).getByText('Off')).toBeInTheDocument()
    expect(within(row).queryByRole('button', { name: /Resume/ })).toBeNull()

    state.webhooks[0].paused = {
      at: NOW,
      reason: 'Twenty attempts failed in a row; the last answered 503.',
    }
    state.webhooks[0].consecutiveFailures = 20
    await renderRoute('/p/acme/settings/webhooks')
    row = (await screen.findAllByRole('row', { name: /Marketing site/ })).at(-1)!
    expect(within(row).getByText('Paused')).toBeInTheDocument()
    expect(
      within(row).getByText('Twenty attempts failed in a row; the last answered 503.'),
    ).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'Resume Marketing site' })).toBeInTheDocument()
  })

  it('names the row menu after the webhook it acts on, and offers the six it can do', async () => {
    await renderRoute('/p/acme/settings/webhooks')
    await userEvent.click(
      await screen.findByRole('button', { name: 'Actions for Marketing site' }),
    )
    const menu = await screen.findByRole('menu')
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Edit',
      'Send test event',
      'View deliveries',
      'Rotate secret',
      'Turn off',
      'Delete',
    ])
  })

  it('offers "Turn on" rather than "Turn off" for a webhook that is off', async () => {
    state.webhooks[0].active = false
    await renderRoute('/p/acme/settings/webhooks')
    await userEvent.click(
      await screen.findByRole('button', { name: 'Actions for Marketing site' }),
    )
    expect(await screen.findByRole('menuitem', { name: 'Turn on' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Turn off' })).toBeNull()
  })
})
```

Run: `npm test -w apps/dashboard -- test/settings/webhooks` — FAIL (no route, no link, no panel).

- [ ] **Step 2: GREEN — the link**

`src/routes/_app/p.$project/settings.tsx` — after the Keys `<li>` and before Members, inside the same `{canManage ? … : null}` shape (a second conditional rather than one wrapping both, so each link states its own rule):

```tsx
          {canManage ? (
            <li>
              <Link
                to="/p/$project/settings/webhooks"
                params={params}
                search={search}
                activeOptions={HERE}
                className={TAB}
              >
                Webhooks
              </Link>
            </li>
          ) : null}
```

and the layout's docblock's last paragraph gains a sentence: "Keys and Webhooks are owner-only and simply absent for anybody else." (replacing "Keys is owner-only and simply absent for anybody else.", and leaving the rest of that paragraph as it is).

- [ ] **Step 3: GREEN — the route**

`src/routes/_app/p.$project/settings/webhooks.tsx`:

```tsx
import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { useMyRole } from '@/api/hooks/members'
import { WebhooksPanel } from '@/components/settings/webhooks-panel'

const shell = getRouteApi('/_app/p/$project')

export const Route = createFileRoute('/_app/p/$project/settings/webhooks')({
  component: WebhooksSettings,
})

/**
 * Where this project tells other systems that something changed (spec §10.1).
 *
 * The tab is offered to owners only and this page is still reachable by
 * address, so it hands the panel what the project said about the caller and
 * the panel says which role the screen needs — the arrangement the Keys page
 * uses, for the same reason: the client's idea of who is an owner decides what
 * to offer, and the server's is the fact.
 */
function WebhooksSettings() {
  const { project } = shell.useLoaderData()
  const { role } = useMyRole(project.slug)
  return <WebhooksPanel slug={project.slug} role={role} />
}
```

- [ ] **Step 4: GREEN — the row and its menu**

`src/components/settings/webhook-row-menu.tsx`:

```tsx
import { EllipsisVertical } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { WebhookView } from '@/api/hooks/webhooks'
import type { WebhookAction } from './webhooks-panel'

interface WebhookRowMenuProps {
  webhook: WebhookView
  /** True while this row's test event is in flight (§10.5). */
  testing: boolean
  onAction: (action: WebhookAction) => void
}

/**
 * The six things that can be done to one webhook (spec §10.1).
 *
 * The trigger is named after the webhook — "Actions for Marketing site" —
 * because a column of identical ellipses is a column nobody reading with a
 * screen reader can tell apart, and two of the items behind it are
 * irreversible.
 *
 * "Turn off" and "Turn on" are one item with two words rather than two items
 * one of which is always wrong: the menu says what pressing it would do to
 * *this* webhook, which is the only thing a menu can honestly say.
 */
export function WebhookRowMenu({ webhook, testing, onAction }: WebhookRowMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={`Actions for ${webhook.name}`}>
          <EllipsisVertical aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onAction({ kind: 'edit', webhook })}>
          Edit
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={testing}
          onSelect={() => onAction({ kind: 'test', webhook })}
        >
          {testing ? 'Sending…' : 'Send test event'}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onAction({ kind: 'deliveries', webhook })}>
          View deliveries
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onAction({ kind: 'rotate', webhook })}>
          Rotate secret
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => onAction({ kind: 'off', webhook })}>
          {webhook.active ? 'Turn off' : 'Turn on'}
        </DropdownMenuItem>
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => onAction({ kind: 'delete', webhook })}
        >
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
```

`src/components/settings/webhook-row.tsx`:

```tsx
import { CircleCheck, CirclePause, CircleSlash, type LucideIcon } from 'lucide-react'
import { eventLabel, MAX_CHIPS } from '@/lib/webhook-events'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { relativeTime } from '@/lib/relative-time'
import { WebhookRowMenu } from './webhook-row-menu'
import type { WebhookView } from '@/api/hooks/webhooks'
import type { WebhookAction } from './webhooks-panel'

/**
 * Which of the three states a webhook is in (spec §10.1).
 *
 * `paused` and `active: false` are two different facts and the column must not
 * fold them into one: the worker stopped this one after twenty failures and
 * has a reason to give, or somebody turned it off on purpose and there is
 * nothing to explain. The API sends `paused` exactly when it is the former.
 */
export function statusOf(webhook: WebhookView): { label: string; icon: LucideIcon } {
  if (webhook.paused) return { label: 'Paused', icon: CirclePause }
  return webhook.active
    ? { label: 'On', icon: CircleCheck }
    : { label: 'Off', icon: CircleSlash }
}

/**
 * The most recent attempt on anything this webhook sent, in one line.
 *
 * "Delivered · 204" rather than a bare code: a person reading this column is
 * answering "is it working?", and the word answers it before the number
 * qualifies it.
 */
export function lastDeliveryLine(webhook: WebhookView): string {
  const last = webhook.lastDelivery
  if (!last) return 'Never'
  const outcome = last.status === 'delivered' ? 'Delivered' : 'Failed'
  return last.code === null
    ? `${outcome} · ${relativeTime(last.at)}`
    : `${outcome} · ${last.code} · ${relativeTime(last.at)}`
}

interface WebhookRowProps {
  webhook: WebhookView
  /** True while this row's test event is in flight (§10.5). */
  testing: boolean
  /** Resuming is a `PATCH { active: true }` and needs no confirmation (§10.7). */
  onResume: () => void
  onAction: (action: WebhookAction) => void
}

/**
 * One subscription.
 *
 * The name is a button rather than text: the deliveries log is the most-read
 * thing on this screen — "did my publish reach the site?" — and one click is
 * the whole answer, with the same sheet behind the menu for anybody who looks
 * there first.
 */
export function WebhookRow({ webhook, testing, onResume, onAction }: WebhookRowProps) {
  const status = statusOf(webhook)
  const Icon = status.icon
  const shown = webhook.events.slice(0, MAX_CHIPS)
  const hidden = webhook.events.slice(MAX_CHIPS)
  const hiddenNames = hidden.map(eventLabel).join(', ')

  return (
    <tr>
      <td className="px-4 py-2 align-top">
        <Button
          variant="link"
          size="sm"
          className="h-auto p-0 font-medium"
          onClick={() => onAction({ kind: 'deliveries', webhook })}
        >
          {webhook.name}
        </Button>
      </td>
      <td className="px-4 py-2 align-top">
        {/* The full URL in `title` as well as on screen: it may be long, it
            wraps anywhere, and a path is sometimes the only thing telling two
            of these apart. */}
        <span
          className="block max-w-[22rem] font-mono text-xs break-words [overflow-wrap:anywhere]"
          title={webhook.url}
        >
          {webhook.url}
        </span>
      </td>
      <td className="px-4 py-2 align-top">
        <div className="flex flex-wrap items-center gap-1">
          {shown.map((event) => (
            <Badge key={event} variant="secondary">
              {eventLabel(event)}
            </Badge>
          ))}
          {hidden.length > 0 ? (
            <Badge variant="outline" title={hiddenNames}>
              +{hidden.length} more
            </Badge>
          ) : null}
        </div>
      </td>
      <td className="px-4 py-2 align-top">
        {webhook.envs === null ? (
          <span>All</span>
        ) : (
          <div className="flex flex-wrap gap-1">
            {webhook.envs.map((env) => (
              <Badge key={env} variant="outline">
                {env}
              </Badge>
            ))}
          </div>
        )}
      </td>
      <td className="px-4 py-2 align-top">
        <Badge variant="outline" className="gap-1">
          <Icon aria-hidden="true" className="size-3.5" />
          {status.label}
        </Badge>
        {webhook.paused ? (
          <div className="mt-1 flex flex-col items-start gap-1">
            {/* In full, not truncated: the reason is the one thing that says
                what to fix before resuming. */}
            <p className="max-w-60 text-xs text-muted-foreground">{webhook.paused.reason}</p>
            <Button
              variant="outline"
              size="sm"
              aria-label={`Resume ${webhook.name}`}
              onClick={onResume}
            >
              Resume
            </Button>
          </div>
        ) : null}
      </td>
      <td className="px-4 py-2 align-top">
        {webhook.lastDelivery ? (
          <time dateTime={webhook.lastDelivery.at} title={webhook.lastDelivery.at}>
            {lastDeliveryLine(webhook)}
          </time>
        ) : (
          'Never'
        )}
      </td>
      <td className="px-4 py-2 text-right align-top">
        <WebhookRowMenu webhook={webhook} testing={testing} onAction={onAction} />
      </td>
    </tr>
  )
}
```

- [ ] **Step 5: GREEN — the panel**

`src/components/settings/webhooks-panel.tsx`:

```tsx
import { useState } from 'react'
import { Plus } from 'lucide-react'
import { errorMessage } from '@/api/errors'
import { useUpdateWebhook, useWebhooks, type WebhookView } from '@/api/hooks/webhooks'
import type { Role } from '@/api/hooks/members'
import { Banner } from '@/components/states/banner'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
import { WebhookRow } from './webhook-row'

/** What the panel is in the middle of, chosen from a row's menu or the header. */
export type WebhookAction =
  | { kind: 'create' }
  | {
      kind: 'edit' | 'rotate' | 'test' | 'deliveries' | 'off' | 'delete'
      webhook: WebhookView
    }

/** The sentence under the heading, and the one the empty state repeats the point of. */
const WHAT_A_WEBHOOK_IS =
  'Tell another system when content here changes. Every request is signed with the webhook’s secret.'

interface WebhooksPanelProps {
  slug: string
  /**
   * The caller's role, when the project has said. Webhooks are owner-only, so
   * a known non-owner is told which role this needs rather than shown a
   * listing the API is about to refuse.
   */
  role: Role | undefined
}

/**
 * Where a project says what to tell the outside world (spec §10.1).
 *
 * A known non-owner is answered here, before the listing is asked for — the
 * Keys pattern, and for the Keys reason: the API's own 403 stays the backstop
 * for a role the client could not work out, but a refusal that is knowable up
 * front is not a failure to load and must not be dressed as one.
 */
export function WebhooksPanel({ slug, role }: WebhooksPanelProps) {
  if (role !== undefined && role !== 'owner') {
    return (
      <EmptyState
        title="You can't manage webhooks"
        description="You need the owner role to manage webhooks."
      />
    )
  }
  return <WebhooksTable slug={slug} />
}

function WebhooksTable({ slug }: { slug: string }) {
  const webhooks = useWebhooks(slug)
  const update = useUpdateWebhook(slug)
  const [action, setAction] = useState<WebhookAction | null>(null)
  const [resumeFailure, setResumeFailure] = useState<string | null>(null)
  const [resumed, setResumed] = useState<string | null>(null)

  const header = (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="font-heading text-lg font-semibold">Webhooks</h2>
        <p className="max-w-xl text-sm text-muted-foreground">{WHAT_A_WEBHOOK_IS}</p>
      </div>
      <Button size="sm" onClick={() => setAction({ kind: 'create' })}>
        <Plus aria-hidden="true" />
        New webhook
      </Button>
    </div>
  )

  if (webhooks.isPending) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <LoadingState label="Loading webhooks" rows={3} />
      </div>
    )
  }
  if (webhooks.isError) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <ErrorState error={webhooks.error} onRetry={() => void webhooks.refetch()} />
      </div>
    )
  }

  async function resume(webhook: WebhookView) {
    setResumeFailure(null)
    setResumed(null)
    try {
      await update.mutateAsync({ id: webhook.id, body: { active: true } })
      // Said after the reason has gone, because the sentence is about what to
      // do next rather than about the row that just changed (§10.7).
      setResumed('Resumed. Redeliver anything it missed from its deliveries.')
    } catch (err) {
      setResumeFailure(errorMessage(err))
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {header}

      {resumeFailure ? <Banner tone="error">{resumeFailure}</Banner> : null}
      {/* Polite, and emptied by the next gesture: it is the answer to something
          the person already did rather than an interruption. */}
      <div role="status" aria-live="polite" className="sr-only">
        {resumed}
      </div>

      {webhooks.data.length === 0 ? (
        <EmptyState
          title="No webhooks yet"
          description="A webhook tells a site or a build server that something was published, so it can refresh what it cached. Add one for each system that needs to know."
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-left text-sm">
            <thead className="border-b text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Name
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  URL
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Events
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Environments
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Status
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Last delivery
                </th>
                <th scope="col" className="px-4 py-2">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {webhooks.data.map((webhook) => (
                <WebhookRow
                  key={webhook.id}
                  webhook={webhook}
                  testing={false}
                  onResume={() => void resume(webhook)}
                  onAction={setAction}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* The gestures themselves. Task 3 renders 'create' and 'edit', Task 4
          'rotate', Task 5 'test' and 'deliveries', Task 6 'off' and 'delete';
          each adds its own branch here and nothing else to this file. */}
      {action === null ? null : null}
    </div>
  )
}
```

The `{action === null ? null : null}` line is the seam the later tasks fill; it is written out so the next task has an exact place to edit and `action`/`setAction` are used from this task's own code (the header button and the row menu), not left dangling.

Run: `npm test -w apps/dashboard -- test/settings/webhooks` — PASS. The `testing` prop is `false` in this task; Task 5 is what ever passes `true`.

- [ ] **Step 6: Run**

Run: `npm test -w apps/dashboard && npm run lint`
Expected: PASS; `src/routeTree.gen.ts` now names `/_app/p/$project/settings/webhooks` (the Vite plugin regenerates it during the test run — commit the regenerated file with the route).

- [ ] **Step 7: Commit**

```bash
git add apps/dashboard/src apps/dashboard/test/settings/webhooks.test.tsx
git commit -m "feat(dashboard): a Webhooks tab listing a project's subscriptions

Owner-only, like Keys: the link is absent for anybody else and a known
non-owner is answered on the page rather than by a failed request. The
table answers the question somebody comes here with — is it working? —
with a status word and an icon rather than a colour, the last attempt as
'Delivered · 204 · 3 minutes ago', and, for a webhook the worker paused,
the reason in full beside the button that starts it again."
```

---

### Task 3: The create and edit dialog — the §9.2 field rules, the 422 placement, the two multi-selects

**Files:**
- Create: `apps/dashboard/src/components/settings/webhook-dialog.tsx`, `apps/dashboard/src/components/settings/webhook-form.tsx`
- Modify: `apps/dashboard/src/components/settings/webhooks-panel.tsx` (the `'create'` and `'edit'` branches)
- Test: `apps/dashboard/test/settings/webhook-dialog.test.tsx`

**Interfaces:**
- Consumes: `useCreateWebhook`, `useUpdateWebhook`, `type WebhookView`, `type CreatedWebhookView`, `type WebhookBody` (Task 1); `SUBSCRIBABLE_EVENTS` (Task 1); `useApiForm`, `ApiForm`, `Field` from `@/components/form/*`; `FieldError`, `FieldLegend`, `FieldSet` from `@/components/ui/field`; `Dialog*` from `@/components/ui/dialog`; `Checkbox` from `@/components/ui/checkbox`; `Input` from `@/components/ui/input`; `getRouteApi('/_app/p/$project')`'s `environments` (the shell loader already holds them — `EnvironmentView[]`, the same list the Keys form binds a delivery key to), passed down as a prop.
- Produces: `WebhookDialog({ slug, environments, webhook, open, onOpenChange })` — `webhook` is `null` for a create; `WebhookForm({ slug, environments, webhook, onSaved, onCreated })`; `webhookFormSchema` and `type WebhookFormValues`.

- [ ] **Step 1: RED — the dialog**

`apps/dashboard/test/settings/webhook-dialog.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
import { state } from '../msw/state'

async function openNew() {
  await renderRoute('/p/acme/settings/webhooks')
  await userEvent.click(await screen.findByRole('button', { name: 'New webhook' }))
  return screen.getByRole('dialog')
}

describe('the webhook dialog', () => {
  it('says what it is for, and what each field means', async () => {
    const dialog = await openNew()
    expect(within(dialog).getByRole('heading', { name: 'New webhook' })).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Name')).toHaveAccessibleDescription(
      'How this webhook appears in the list.',
    )
    const url = within(dialog).getByLabelText('URL')
    expect(url).toHaveAccessibleDescription('An https:// address that accepts a POST.')
    expect(url).toHaveAttribute('inputmode', 'url')
    expect(url).toHaveAttribute('spellcheck', 'false')
  })

  it('offers the nine subscribable events and never `ping`, each with its line', async () => {
    const dialog = await openNew()
    const events = within(dialog).getByRole('group', { name: 'Events' })
    expect(within(events).getAllByRole('checkbox')).toHaveLength(9)
    expect(within(events).queryByRole('checkbox', { name: /Test event|ping/ })).toBeNull()
    expect(within(events).getByRole('checkbox', { name: 'Published' })).toHaveAccessibleDescription(
      'A publish batch went live.',
    )
    // Reserved in the catalogue: nothing raises it yet, and the checkbox says so.
    expect(
      within(events).getByRole('checkbox', { name: 'Environment deleted' }),
    ).toHaveAccessibleDescription('An environment was removed. Not sent yet.')
  })

  it('sends to every environment until somebody says otherwise', async () => {
    const dialog = await openNew()
    const all = within(dialog).getByRole('checkbox', { name: 'All environments' })
    expect(all).toBeChecked()
    const environments = within(dialog).getByRole('group', { name: 'Environments' })
    expect(within(environments).getByRole('checkbox', { name: 'main' })).toBeDisabled()

    await userEvent.click(all)
    expect(within(environments).getByRole('checkbox', { name: 'main' })).toBeEnabled()
    await userEvent.click(within(environments).getByRole('checkbox', { name: 'main' }))
    // Ticking "All" again clears what was chosen, rather than remembering it.
    await userEvent.click(all)
    await userEvent.click(all)
    expect(within(environments).getByRole('checkbox', { name: 'main' })).not.toBeChecked()
  })

  it('refuses an empty name and no events before anything is sent', async () => {
    const dialog = await openNew()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create webhook' }))
    await waitFor(() =>
      expect(within(dialog).getByLabelText('Name')).toHaveAccessibleDescription(
        /Enter a name\./,
      ),
    )
    expect(within(dialog).getByRole('group', { name: 'Events' })).toHaveAccessibleDescription(
      'Choose at least one event.',
    )
    expect(within(dialog).getByRole('group', { name: 'Events' })).toHaveAttribute(
      'aria-invalid',
      'true',
    )
    expect(state.webhooks).toHaveLength(1)
  })

  it('puts the API's URL refusal under the URL field, word for word', async () => {
    const dialog = await openNew()
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Marketing site')
    await userEvent.type(within(dialog).getByLabelText('URL'), 'https://10.0.0.1/hook')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Published' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create webhook' }))
    await waitFor(() =>
      expect(within(dialog).getByLabelText('URL')).toHaveAccessibleDescription(
        /This host resolves to a private address, which webhooks cannot reach\./,
      ),
    )
  })

  it('shows a refusal about the body as a whole inside the dialog', async () => {
    state.webhooks = Array.from({ length: 20 }, (_, index) => ({
      ...state.webhooks[0],
      id: `66f1${String(index).padStart(20, '0')}`,
      name: `Hook ${index}`,
    }))
    const dialog = await openNew()
    await userEvent.type(within(dialog).getByLabelText('Name'), 'One too many')
    await userEvent.type(within(dialog).getByLabelText('URL'), 'https://example.com/ok')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Published' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create webhook' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'A project may have at most 20 webhooks.',
    )
  })

  it('creates one and stays open on the secret', async () => {
    const dialog = await openNew()
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Docs revalidation')
    await userEvent.type(within(dialog).getByLabelText('URL'), 'https://docs.example.com/ok')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Published' }))
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'All environments' }))
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'main' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create webhook' }))

    expect(await screen.findByDisplayValue(/^whsec_/)).toBeInTheDocument()
    expect(state.webhooks.at(-1)).toMatchObject({
      name: 'Docs revalidation',
      url: 'https://docs.example.com/ok',
      events: ['content.published'],
      envs: ['main'],
      active: true,
    })
  })

  it('opens an edit filled in, and saves only when something moved', async () => {
    await renderRoute('/p/acme/settings/webhooks')
    await userEvent.click(
      await screen.findByRole('button', { name: 'Actions for Marketing site' }),
    )
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Edit webhook' })).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Marketing site')
    expect(within(dialog).getByRole('checkbox', { name: 'Published' })).toBeChecked()
    expect(within(dialog).getByRole('checkbox', { name: 'All environments' })).not.toBeChecked()
    expect(within(dialog).getByRole('checkbox', { name: 'main' })).toBeChecked()
    expect(within(dialog).getByLabelText('Send deliveries')).toHaveAccessibleDescription(
      'Turning this off cancels deliveries that are still waiting.',
    )
    // Nothing has moved, so there is nothing to save.
    expect(within(dialog).getByRole('button', { name: 'Save changes' })).toBeDisabled()

    await userEvent.clear(within(dialog).getByLabelText('Name'))
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Marketing site (new)')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(state.webhooks[0].name).toBe('Marketing site (new)'))
    // An edit shows no secret: the API has none to give (§9.1).
    expect(screen.queryByDisplayValue(/^whsec_/)).toBeNull()
  })

  it('says nothing about `active` on a create, where it cannot mean that yet', async () => {
    const dialog = await openNew()
    const active = within(dialog).getByLabelText('Send deliveries')
    expect(active).toBeChecked()
    expect(active).toHaveAccessibleDescription('')
  })
})
```

Run: `npm test -w apps/dashboard -- test/settings/webhook-dialog` — FAIL (no dialog).

- [ ] **Step 2: GREEN — the form**

`src/components/settings/webhook-form.tsx`:

```tsx
import { useId } from 'react'
import { Controller } from 'react-hook-form'
import { z } from 'zod'
import {
  useCreateWebhook,
  useUpdateWebhook,
  type CreatedWebhookView,
  type WebhookBody,
  type WebhookView,
} from '@/api/hooks/webhooks'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DialogClose, DialogFooter } from '@/components/ui/dialog'
import { FieldError, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { SUBSCRIBABLE_EVENTS, type SubscribableEvent } from '@/lib/webhook-events'
import type { components } from '@/api/schema'

type EnvironmentView = components['schemas']['EnvironmentView']

/**
 * What the fields hold, and what the API is sent — which are not the same
 * shape. "All environments" is a checkbox here and `envs: null` on the wire
 * (§9.2); the environment list is only read when that box is clear.
 *
 * The three rules checked here are the API's own, checked again in the browser
 * so that forgetting an event is a message under the group rather than a round
 * trip. The URL is deliberately *not* checked beyond being present: the
 * address rule depends on the deployment's `WEBHOOK_ALLOW_HTTP` and on a DNS
 * lookup (§7.2), neither of which the browser has, and a client-side guess
 * that disagreed with the server would refuse a URL the server accepts.
 */
export const webhookFormSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter a name.').max(64, 'Use at most 64 characters.'),
    url: z.string().trim().min(1, 'Enter a URL.'),
    events: z.array(z.string()),
    allEnvs: z.boolean(),
    envs: z.array(z.string()),
    active: z.boolean(),
  })
  .superRefine((values, ctx) => {
    if (values.events.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['events'], message: 'Choose at least one event.' })
    }
    if (!values.allEnvs && values.envs.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['envs'],
        message: 'Choose at least one environment, or leave the list out for all of them.',
      })
    }
  })
  .transform(
    (values): WebhookBody => ({
      name: values.name,
      url: values.url,
      events: values.events as SubscribableEvent[],
      // `null` rather than an empty list: that is how the API spells "every
      // environment", and an empty list is a 422 (§9.2).
      envs: values.allEnvs ? null : values.envs,
      active: values.active,
    }),
  )

export type WebhookFormValues = z.input<typeof webhookFormSchema>

interface WebhookFormProps {
  slug: string
  /** What a webhook may be filtered to — the project's own environments. */
  environments: EnvironmentView[]
  /** The subscription being edited, or `null` for a new one. */
  webhook: WebhookView | null
  /** A create landed: the dialog becomes the secret reveal (§10.2, §10.3). */
  onCreated: (created: CreatedWebhookView) => void
  /** An edit landed: the dialog closes. */
  onSaved: () => void
}

/**
 * The fields of a subscription (spec §10.2).
 *
 * One form for both gestures because the API has one body for both routes
 * (§9.2); the only differences are the submit's word, whether `active` is
 * explained, and whether the answer carries a secret.
 */
export function WebhookForm({
  slug,
  environments,
  webhook,
  onCreated,
  onSaved,
}: WebhookFormProps) {
  const editing = webhook !== null
  const create = useCreateWebhook(slug)
  const update = useUpdateWebhook(slug)
  const eventsErrorId = useId()
  const envsErrorId = useId()

  const { form, submit, banner, pending } = useApiForm<
    WebhookFormValues,
    WebhookBody,
    CreatedWebhookView | WebhookView
  >({
    schema: webhookFormSchema,
    defaultValues: {
      name: webhook?.name ?? '',
      url: webhook?.url ?? '',
      events: webhook ? [...webhook.events] : [],
      allEnvs: webhook ? webhook.envs === null : true,
      envs: webhook?.envs ? [...webhook.envs] : [],
      active: webhook?.active ?? true,
    },
    mutate: async (body) =>
      editing ? update.mutateAsync({ id: webhook.id, body }) : create.mutateAsync(body),
    onSuccess: (result) => {
      if ('secret' in result) onCreated(result)
      else onSaved()
    },
    // `events.0` and `envs.2` are the API's keys for one bad entry in a list
    // (§9.2); react-hook-form would place them on an array element that has no
    // input of its own, so they are folded onto the group that does.
    fields: (fields) => {
      const folded: Record<string, string> = {}
      for (const [key, message] of Object.entries(fields)) {
        if (key.startsWith('events.')) folded.events = message
        else if (key.startsWith('envs.')) folded.envs = message
        else folded[key] = message
      }
      return folded
    },
  })

  const allEnvs = form.watch('allEnvs')
  const eventsError = form.formState.errors.events?.message
  const envsError = form.formState.errors.envs?.message

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field control={form.control} name="name" label="Name" help="How this webhook appears in the list.">
        {(field) => <Input {...field} autoComplete="off" />}
      </Field>

      <Field
        control={form.control}
        name="url"
        label="URL"
        help="An https:// address that accepts a POST."
      >
        {(field) => <Input {...field} inputMode="url" spellCheck={false} autoComplete="off" />}
      </Field>

      <Controller
        control={form.control}
        name="events"
        render={({ field }) => (
          <FieldSet
            role="group"
            aria-label="Events"
            aria-invalid={eventsError ? true : undefined}
            aria-describedby={eventsError ? eventsErrorId : undefined}
          >
            <FieldLegend>Events</FieldLegend>
            <div className="flex flex-col gap-2">
              {SUBSCRIBABLE_EVENTS.map((event) => {
                const describedBy = `${eventsErrorId}-${event.value}`
                return (
                  <label key={event.value} className="flex items-start gap-2 text-sm">
                    <Checkbox
                      checked={field.value.includes(event.value)}
                      aria-describedby={describedBy}
                      onCheckedChange={(checked) =>
                        field.onChange(
                          checked
                            ? [...field.value, event.value]
                            : field.value.filter((value) => value !== event.value),
                        )
                      }
                    />
                    <span className="flex flex-col">
                      <span className="font-medium">{event.label}</span>
                      <span id={describedBy} className="text-xs text-muted-foreground">
                        {event.description}
                      </span>
                    </span>
                  </label>
                )
              })}
            </div>
            {eventsError ? <FieldError id={eventsErrorId}>{eventsError}</FieldError> : null}
          </FieldSet>
        )}
      />

      <Controller
        control={form.control}
        name="envs"
        render={({ field }) => (
          <FieldSet
            role="group"
            aria-label="Environments"
            aria-invalid={envsError ? true : undefined}
            aria-describedby={envsError ? envsErrorId : undefined}
          >
            <FieldLegend>Environments</FieldLegend>
            <p className="text-xs text-muted-foreground">
              Only deliveries about these environments. Project-wide events, such as files, are
              sent regardless.
            </p>
            <label className="flex items-center gap-2 text-sm font-medium">
              <Checkbox
                checked={allEnvs}
                onCheckedChange={(checked) => {
                  form.setValue('allEnvs', checked === true, { shouldDirty: true })
                  // Checking it clears the rest, rather than remembering a
                  // choice the person can no longer see.
                  if (checked === true) field.onChange([])
                }}
              />
              All environments
            </label>
            <div className="flex flex-col gap-2 pl-6">
              {environments.map((environment) => (
                <label key={environment.key} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={field.value.includes(environment.key)}
                    disabled={allEnvs}
                    onCheckedChange={(checked) =>
                      field.onChange(
                        checked
                          ? [...field.value, environment.key]
                          : field.value.filter((value) => value !== environment.key),
                      )
                    }
                  />
                  {environment.key}
                </label>
              ))}
            </div>
            {envsError ? <FieldError id={envsErrorId}>{envsError}</FieldError> : null}
          </FieldSet>
        )}
      />

      <Field
        control={form.control}
        name="active"
        label="Send deliveries"
        // Only on an edit: on a create there is nothing waiting to cancel.
        help={editing ? 'Turning this off cancels deliveries that are still waiting.' : undefined}
      >
        {(field) => (
          <Checkbox
            id={field.id}
            checked={field.value as boolean}
            aria-describedby={field['aria-describedby']}
            onCheckedChange={(checked) => field.onChange(checked === true)}
          />
        )}
      </Field>

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending || (editing && !form.formState.isDirty)}>
          {editing ? 'Save changes' : 'Create webhook'}
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}
```

> If `Field`'s render prop does not hand a checkbox the `id`/`aria-describedby` shape above (it is written for inputs that spread `{...field}`), wire the "Send deliveries" checkbox through `FieldLayout` from the same module instead — same DOM order, same wiring, one less generic. Decide it by reading `src/components/form/field.tsx` at this step; do not guess.

- [ ] **Step 3: GREEN — the dialog**

`src/components/settings/webhook-dialog.tsx`:

```tsx
import { useState } from 'react'
import { SecretReveal } from '@/components/secret-reveal'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { copy } from '@/lib/copy'
import { WebhookForm } from './webhook-form'
import type { CreatedWebhookView, WebhookView } from '@/api/hooks/webhooks'
import type { components } from '@/api/schema'

type EnvironmentView = components['schemas']['EnvironmentView']

interface WebhookDialogProps {
  slug: string
  environments: EnvironmentView[]
  /** The subscription being edited, or `null` for a new one. */
  webhook: WebhookView | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Making a webhook, in two acts: the form, and then the secret (spec §10.2,
 * §10.3).
 *
 * The second act replaces the first inside the same dialog rather than opening
 * another, for the reason the key dialog does it: the secret is the *result*
 * of what was just filled in, and a dialog that closes and reopens gives the
 * browser a moment in which a stray Enter would dismiss the one thing that
 * must not be dismissed. While the secret is showing, `onOpenChange` is
 * ignored outright — no Escape, no click on the overlay, no close button.
 *
 * An edit has one act: the API has no secret to give on a `PATCH` (§9.1).
 */
export function WebhookDialog({
  slug,
  environments,
  webhook,
  open,
  onOpenChange,
}: WebhookDialogProps) {
  const [created, setCreated] = useState<CreatedWebhookView | null>(null)
  const editing = webhook !== null

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (created) return
        onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={created === null} className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {created ? 'Your new webhook' : editing ? 'Edit webhook' : 'New webhook'}
          </DialogTitle>
          <DialogDescription>
            {created
              ? 'This is the only time the secret is shown.'
              : 'A webhook posts a small signed message to a URL you own whenever something here changes.'}
          </DialogDescription>
        </DialogHeader>

        {created ? (
          <SecretReveal
            secret={created.secret}
            notice={copy.webhookSecretShownOnce}
            caption={created.name}
            snippet={created.verifySnippet}
            onAcknowledge={() => {
              setCreated(null)
              onOpenChange(false)
            }}
          />
        ) : (
          <WebhookForm
            slug={slug}
            environments={environments}
            webhook={webhook}
            onCreated={setCreated}
            onSaved={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
```

`copy.webhookSecretShownOnce` and `SecretReveal`'s `snippet` prop are Task 4's; until that task they do not exist. So **in this task**, pass `notice={copy.secretShownOnce}` and no `snippet`, and Task 4 Step 4 changes these two lines — it is named there. (Task 3's tests assert on the secret being shown, not on the sentence; Task 4's assert on both.)

- [ ] **Step 4: GREEN — wire the panel**

`src/components/settings/webhooks-panel.tsx` — the `WebhooksTable` signature gains `environments` (threaded from the route: `src/routes/.../settings/webhooks.tsx` reads `const { project, environments } = shell.useLoaderData()` and passes `environments` to `WebhooksPanel`, which passes it on), and the seam becomes:

```tsx
      <WebhookDialog
        slug={slug}
        environments={environments}
        webhook={action?.kind === 'edit' ? action.webhook : null}
        open={action?.kind === 'create' || action?.kind === 'edit'}
        onOpenChange={(next) => {
          if (!next) setAction(null)
        }}
      />
```

rendered unconditionally (the dialog is closed when `open` is false), with a `key` so a second Edit does not reuse the first one's form state:

```tsx
        key={action?.kind === 'edit' ? action.webhook.id : 'new'}
```

Run: `npm test -w apps/dashboard -- test/settings/webhook-dialog` — PASS.

- [ ] **Step 5: Run**

Run: `npm test -w apps/dashboard && npm run lint`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/dashboard/src apps/dashboard/test/settings
git commit -m "feat(dashboard): create and edit a webhook

One form for both, because the API has one body for both routes: a name,
a URL, the nine events each with a line saying what it is, and an
environment filter that is a checkbox rather than an empty list. Every
refusal lands under the input it is about — the events and environments
groups carry theirs, since 'choose at least one' has no single box to
hang off — and a body refused as a whole, the twenty-webhook cap above
all, is a banner inside the dialog rather than behind it."
```

---

### Task 4: The secret, once — the reveal with the server's snippet, and rotate

**Files:**
- Modify: `apps/dashboard/src/components/secret-reveal.tsx`, `apps/dashboard/src/lib/copy.ts`, `apps/dashboard/src/components/settings/webhook-dialog.tsx`, `apps/dashboard/src/components/settings/webhooks-panel.tsx` (the `'rotate'` branch)
- Create: `apps/dashboard/src/components/settings/rotate-secret-dialog.tsx`
- Test: `apps/dashboard/test/settings/webhook-secret.test.tsx`, `apps/dashboard/test/settings/keys.test.tsx` (unchanged, and must stay green)

**Interfaces:**
- Consumes: `useRotateSecret`, `type CreatedWebhookView`, `type WebhookView` (Task 1); `SecretReveal` (extended here); `ConfirmDialog`; `Dialog*`; `errorMessage` from `@/api/errors`.
- Produces: `SecretReveal` gains `snippet?: string` (the `<details>` of §10.3, absent for a key, and never a literal); `copy.webhookSecretShownOnce`; `copy.verifyBeforeActing`; `RotateSecretDialog({ slug, webhook, open, onOpenChange })`.

- [ ] **Step 1: RED — the reveal and the rotate**

`apps/dashboard/test/settings/webhook-secret.test.tsx`:

```tsx
import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { fx } from '../msw/fixtures'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'

/** jsdom has no clipboard at all, so this stands in for it and reads it back. */
function stubClipboard() {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  return writeText
}

async function createOne() {
  await renderRoute('/p/acme/settings/webhooks')
  await userEvent.click(await screen.findByRole('button', { name: 'New webhook' }))
  const dialog = screen.getByRole('dialog')
  await userEvent.type(within(dialog).getByLabelText('Name'), 'Docs revalidation')
  await userEvent.type(within(dialog).getByLabelText('URL'), 'https://docs.example.com/ok')
  await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Published' }))
  await userEvent.click(within(dialog).getByRole('button', { name: 'Create webhook' }))
  return dialog
}

describe('the webhook secret', () => {
  it('is shown once, with the sentence that says rotating is the way back', async () => {
    const dialog = await createOne()
    expect(await within(dialog).findByDisplayValue(/^whsec_/)).toBeInTheDocument()
    expect(within(dialog).getByRole('status')).toHaveTextContent(
      'Copy this secret now. It is shown once and cannot be retrieved again — rotate the webhook for a new one if you lose it.',
    )
  })

  it('copies it, and says so', async () => {
    const writeText = stubClipboard()
    const dialog = await createOne()
    await within(dialog).findByDisplayValue(/^whsec_/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Copy' }))
    expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^whsec_/))
    expect(await within(dialog).findByRole('button', { name: 'Copied' })).toBeInTheDocument()
  })

  it('shows the server's own verification snippet, open, and copies that too', async () => {
    const writeText = stubClipboard()
    const dialog = await createOne()
    await within(dialog).findByDisplayValue(/^whsec_/)
    const details = within(dialog).getByText('How to verify a delivery').closest('details')!
    expect(details.open).toBe(true)
    expect(
      within(dialog).getByText(
        'Verify every request before acting on it, and reject any whose timestamp is more than five minutes old.',
      ),
    ).toBeInTheDocument()
    // The one the server tested, not a copy of it in this repository.
    expect(details.querySelector('pre')).toHaveTextContent('verifyQuilletSignature')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Copy snippet' }))
    expect(writeText).toHaveBeenCalledWith(fx.verifySnippet)
  })

  it('cannot be dismissed by anything but the button that says what leaving means', async () => {
    const dialog = await createOne()
    await within(dialog).findByDisplayValue(/^whsec_/)
    await userEvent.keyboard('{Escape}')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Close' })).toBeNull()
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'I have copied the secret' }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('keeps showing a key's own sentence, with no snippet', async () => {
    await renderRoute('/p/acme/settings/keys')
    await userEvent.click(await screen.findByRole('button', { name: 'New key' }))
    await userEvent.type(screen.getByLabelText('Name'), 'Website')
    await userEvent.click(screen.getByRole('checkbox', { name: 'content:read' }))
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }))
    await screen.findByDisplayValue('qs_once')
    expect(screen.getByRole('status')).toHaveTextContent(/revoke the key/)
    expect(screen.queryByText('How to verify a delivery')).toBeNull()
  })
})

describe('rotating a webhook secret', () => {
  async function openRotate() {
    await renderRoute('/p/acme/settings/webhooks')
    await userEvent.click(
      await screen.findByRole('button', { name: 'Actions for Marketing site' }),
    )
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Rotate secret' }))
    return screen.findByRole('dialog')
  }

  it('names the webhook and says what the next 24 hours look like', async () => {
    const dialog = await openRotate()
    expect(dialog).toHaveTextContent('Rotate the secret for “Marketing site”?')
    expect(dialog).toHaveTextContent(
      'The current secret keeps working for 24 hours, then only the new one does. Rotating again within that time replaces the old one at once.',
    )
    expect(within(dialog).getByRole('button', { name: 'Rotate secret' })).toBeInTheDocument()
  })

  it('becomes the reveal, with the new secret and the snippet', async () => {
    const dialog = await openRotate()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Rotate secret' }))
    expect(await screen.findByDisplayValue(/^whsec_/)).toBeInTheDocument()
    expect(screen.getByText('How to verify a delivery')).toBeInTheDocument()
  })

  it('says inside the dialog when the rotate failed, and stays open', async () => {
    server.use(
      http.post('/api/v1/projects/:project/webhooks/:id/rotate-secret', () =>
        HttpResponse.json(
          { error: 'internal', message: 'The secret store is unreachable.' },
          { status: 500 },
        ),
      ),
    )
    const dialog = await openRotate()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Rotate secret' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'The secret store is unreachable.',
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
```

Run: `npm test -w apps/dashboard -- test/settings/webhook-secret` — FAIL (no snippet, no rotate dialog).

- [ ] **Step 2: GREEN — the copy**

`src/lib/copy.ts` — beside `secretShownOnce`:

```ts
  /**
   * The webhook's own sentence: the same shape as a key's, with the way back
   * that actually exists for a webhook. A key is revoked and replaced; a
   * webhook is rotated, and the old secret keeps signing for a day.
   */
  webhookSecretShownOnce:
    'Copy this secret now. It is shown once and cannot be retrieved again — rotate the webhook for a new one if you lose it.',
  /** The one line above the verification snippet (spec §10.3). */
  verifyBeforeActing:
    'Verify every request before acting on it, and reject any whose timestamp is more than five minutes old.',
```

- [ ] **Step 3: GREEN — the snippet section of `SecretReveal`**

`src/components/secret-reveal.tsx` — the props gain:

```ts
  /**
   * The code that verifies a delivery, **as the server sent it** — the string
   * on the webhook's own view (spec §4.3, §10.3), never a copy kept here.
   *
   * The arrangement is the point: one string lives in the API, is signed
   * against by the API's own suite, is quoted in the README by a test that
   * holds the two together, and is shown here. A second copy in this file
   * would be a fourth place for it to drift.
   *
   * Absent for a key, which has nothing to verify.
   */
  snippet?: string
```

and the component gains a second copied flag and the section, between the caption and the footer:

```tsx
  const [copiedSnippet, setCopiedSnippet] = useState(false)

  async function onCopySnippet() {
    if (!snippet) return
    try {
      await navigator.clipboard?.writeText(snippet)
      setCopiedSnippet(true)
    } catch {
      // As above: the snippet is on screen and selectable.
    }
  }
```

```tsx
      {snippet ? (
        // Open on arrival, because this is the moment the secret exists and
        // the code that uses it is what somebody is about to go and write.
        <details open className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm font-medium">
            How to verify a delivery
          </summary>
          <div className="mt-3 flex flex-col gap-2">
            <p className="text-xs text-muted-foreground">{copy.verifyBeforeActing}</p>
            <pre className="max-h-64 overflow-auto rounded-md bg-muted p-3 text-xs">
              <code>{snippet}</code>
            </pre>
            <div>
              <Button type="button" variant="outline" size="sm" onClick={() => void onCopySnippet()}>
                {copiedSnippet ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                {copiedSnippet ? 'Copied' : 'Copy snippet'}
              </Button>
            </div>
          </div>
        </details>
      ) : null}
```

(import `copy` from `@/lib/copy`; the `<pre>` is text and is never rendered as markup, the rule §7.2 sets for the response excerpt and this follows for the same reason.)

- [ ] **Step 4: GREEN — the dialog uses the webhook's sentence and snippet**

`src/components/settings/webhook-dialog.tsx` — the two lines Task 3 Step 3 named become:

```tsx
            notice={copy.webhookSecretShownOnce}
            snippet={created.verifySnippet}
```

- [ ] **Step 5: GREEN — the rotate dialog**

`src/components/settings/rotate-secret-dialog.tsx`:

```tsx
import { useState } from 'react'
import { errorMessage } from '@/api/errors'
import { useRotateSecret, type CreatedWebhookView, type WebhookView } from '@/api/hooks/webhooks'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { SecretReveal } from '@/components/secret-reveal'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { copy } from '@/lib/copy'

interface RotateSecretDialogProps {
  slug: string
  webhook: WebhookView
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * A new secret, and the day the old one keeps working (spec §9.4, §10.4).
 *
 * Confirmed rather than done on a click, because rotating twice inside the
 * overlap replaces the *first* old secret and a consumer still holding it
 * stops verifying — which the description says, since it is the one
 * consequence nobody would guess.
 *
 * Two dialogs rather than one with two acts, unlike the create: the question
 * is a `ConfirmDialog`, which owns its own button and error line, and the
 * answer is the reveal, which must not be dismissible. Swapping the contents
 * of a `ConfirmDialog` would mean reimplementing half of it here.
 */
export function RotateSecretDialog({
  slug,
  webhook,
  open,
  onOpenChange,
}: RotateSecretDialogProps) {
  const rotate = useRotateSecret(slug)
  const [rotated, setRotated] = useState<CreatedWebhookView | null>(null)
  const [failure, setFailure] = useState<string | null>(null)

  if (rotated) {
    return (
      <Dialog open onOpenChange={() => {}}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Your new secret</DialogTitle>
            <DialogDescription>This is the only time the secret is shown.</DialogDescription>
          </DialogHeader>
          <SecretReveal
            secret={rotated.secret}
            notice={copy.webhookSecretShownOnce}
            caption={rotated.name}
            snippet={rotated.verifySnippet}
            onAcknowledge={() => {
              setRotated(null)
              onOpenChange(false)
            }}
          />
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setFailure(null)
        onOpenChange(next)
      }}
      title={`Rotate the secret for “${webhook.name}”?`}
      target={webhook.name}
      description="The current secret keeps working for 24 hours, then only the new one does. Rotating again within that time replaces the old one at once."
      confirmLabel="Rotate secret"
      error={failure}
      onConfirm={async () => {
        setFailure(null)
        try {
          setRotated(await rotate.mutateAsync(webhook.id))
        } catch (err) {
          // Rethrown so the dialog stays open: the message belongs where the
          // button that failed is, not on a page hidden behind it.
          setFailure(errorMessage(err))
          throw err
        }
      }}
    />
  )
}
```

- [ ] **Step 6: GREEN — wire the panel**

`src/components/settings/webhooks-panel.tsx` — beside the `WebhookDialog`:

```tsx
      {action?.kind === 'rotate' ? (
        <RotateSecretDialog
          slug={slug}
          webhook={action.webhook}
          open
          onOpenChange={(next) => {
            if (!next) setAction(null)
          }}
        />
      ) : null}
```

Run: `npm test -w apps/dashboard -- test/settings/webhook-secret test/settings/keys` — PASS (the keys suite unchanged: `snippet` is optional and absent there).

- [ ] **Step 7: Run**

Run: `npm test -w apps/dashboard && npm run lint`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add apps/dashboard/src apps/dashboard/test/settings/webhook-secret.test.tsx
git commit -m "feat(dashboard): show a webhook secret once, with the code that verifies it

The reveal a key already uses, plus the verification snippet — taken from
the view the API just answered with, which is the same string its own
suite signs against and the README quotes, so the three cannot drift.
Rotating is confirmed first because rotating twice inside the overlap
drops the secret a consumer may still be holding, and the confirmation
says so."
```

---
### Task 5: Send test event, and the deliveries sheet — filter, paging, the expanded row, redeliver

**Files:**
- Create: `apps/dashboard/src/components/settings/webhook-test-banner.tsx`, `apps/dashboard/src/components/settings/deliveries-sheet.tsx`, `apps/dashboard/src/components/settings/delivery-row.tsx`
- Modify: `apps/dashboard/src/components/settings/webhooks-panel.tsx` (the `'test'` and `'deliveries'` branches, and the row's `testing` prop)
- Test: `apps/dashboard/test/settings/webhook-deliveries.test.tsx`

**Interfaces:**
- Consumes: `useTestWebhook`, `useDeliveries`, `useDelivery`, `deliveryQuery`, `useRedeliver`, `type DeliveryView`, `type DeliveryDetailView`, `type DeliveryStatus`, `type WebhookView` (Task 1); `eventLabel` (Task 1); `Sheet*` from `@/components/ui/sheet`; `NativeSelect` from `@/components/ui/native-select`; `Banner`, `EmptyState`, `ErrorState`, `LoadingState`; `Badge`, `Button`, `Skeleton`; `relativeTime`; `errorMessage`; `useQueryClient` from `@tanstack/react-query`.
- Produces: `WebhookTestBanner({ result, onViewDeliveries })` and `type TestResult = { kind: 'sending' | 'delivered' | 'failed' | 'refused'; webhook: WebhookView; text: string }`; `testResultText(webhook, delivery): string`; `DeliveriesSheet({ slug, webhook, open, onOpenChange, onSendTest })`; `DeliveryRow({ slug, webhookId, delivery, onRedelivered })`; `deliveryStatusLabel(status): string`; `STATUS_FILTERS`.

- [ ] **Step 1: RED — the banner and the sheet**

`apps/dashboard/test/settings/webhook-deliveries.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { NOW } from '../msw/fixtures'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'

const DELIVERIES = '/api/v1/projects/:project/webhooks/:id/deliveries'

async function pick(item: string) {
  await renderRoute('/p/acme/settings/webhooks')
  await userEvent.click(await screen.findByRole('button', { name: 'Actions for Marketing site' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: item }))
}

describe('sending a test event', () => {
  it('says it is sending, then what the endpoint answered', async () => {
    await pick('Send test event')
    const status = await screen.findByRole('status', { name: 'Test event' })
    expect(status).toHaveTextContent('Sending a test event to Marketing site…')
    await waitFor(() =>
      expect(status).toHaveTextContent('Delivered — Marketing site answered 204 in 143 ms.'),
    )
  })

  it('reports a dead endpoint with the API's own sentence, and offers the log', async () => {
    state.webhooks[0].url = 'https://www.example.com/api/quillet/down'
    await pick('Send test event')
    const status = await screen.findByRole('status', { name: 'Test event' })
    await waitFor(() =>
      expect(status).toHaveTextContent('Failed — The endpoint answered 503.'),
    )
    await userEvent.click(within(status).getByRole('button', { name: 'View deliveries' }))
    const sheet = await screen.findByRole('dialog', { name: 'Deliveries · Marketing site' })
    expect(within(sheet).getAllByText('Test event').length).toBeGreaterThan(0)
  })

  it('shows the API's refusal the same way when the webhook is off', async () => {
    state.webhooks[0].active = false
    await pick('Send test event')
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Test event' })).toHaveTextContent(
        'Turn the webhook on to send a test event.',
      ),
    )
  })

  it('shows the 429 the same way, and keeps one banner at a time', async () => {
    state.testEventsLeft = 0
    await pick('Send test event')
    const status = await screen.findByRole('status', { name: 'Test event' })
    await waitFor(() => expect(status).toHaveTextContent('Too many test events'))
    expect(screen.getAllByRole('status', { name: 'Test event' })).toHaveLength(1)
  })

  it('disables the menu item and says "Sending…" while the request is open', async () => {
    server.use(
      http.post('/api/v1/projects/:project/webhooks/:id/test', async () => {
        await delay(50)
        return HttpResponse.json({ error: 'internal', message: 'Nope.' }, { status: 500 })
      }),
    )
    await pick('Send test event')
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Marketing site' }))
    const sending = await screen.findByRole('menuitem', { name: 'Sending…' })
    expect(sending).toHaveAttribute('aria-disabled', 'true')
  })
})

describe('the deliveries sheet', () => {
  it('opens from the webhook's name, and says what it holds', async () => {
    await renderRoute('/p/acme/settings/webhooks')
    await userEvent.click(await screen.findByRole('button', { name: 'Marketing site' }))
    const sheet = await screen.findByRole('dialog', { name: 'Deliveries · Marketing site' })
    expect(within(sheet).getByText('The last 30 days. Newest first.')).toBeInTheDocument()
  })

  it('draws three skeleton rows while the log is in flight', async () => {
    server.use(http.get(DELIVERIES, () => delay('infinite') as never))
    await pick('View deliveries')
    const busy = await screen.findByRole('status', { name: 'Loading deliveries' })
    expect(busy).toHaveAttribute('aria-busy', 'true')
  })

  it('lists a delivery with its event, its outcome, its attempt and when', async () => {
    await pick('View deliveries')
    const sheet = await screen.findByRole('dialog', { name: /Deliveries/ })
    const rows = within(sheet).getAllByRole('group')
    expect(within(rows[0]).getByText('Published')).toBeInTheDocument()
    expect(within(rows[0]).getByText('Delivered')).toBeInTheDocument()
    expect(within(rows[0]).getByText('Attempt 1 of 6')).toBeInTheDocument()
    expect(within(rows[0]).getByTitle(NOW)).toBeInTheDocument()
  })

  it('says the code beside a failure, and the sentence under the row', async () => {
    await pick('View deliveries')
    const sheet = await screen.findByRole('dialog', { name: /Deliveries/ })
    expect(within(sheet).getByText('Failed · 503')).toBeInTheDocument()
    expect(within(sheet).getByText('The endpoint answered 503.')).toBeInTheDocument()
  })

  it('says when the next attempt is for a row that is still waiting', async () => {
    const id = state.webhooks[0].id
    state.deliveries.get(id)![0] = {
      ...state.deliveries.get(id)![0],
      status: 'pending',
      attempts: 2,
      lastError: 'The endpoint answered 503.',
      nextAttemptAt: new Date(Date.parse(NOW) + 5 * 60_000).toISOString(),
      completedAt: null,
    }
    await pick('View deliveries')
    const sheet = await screen.findByRole('dialog', { name: /Deliveries/ })
    expect(within(sheet).getByText('Waiting')).toBeInTheDocument()
    expect(within(sheet).getByText(/^Next attempt in /)).toBeInTheDocument()
  })

  it('filters by status, and says so when nothing matches', async () => {
    await pick('View deliveries')
    const sheet = await screen.findByRole('dialog', { name: /Deliveries/ })
    await userEvent.selectOptions(within(sheet).getByLabelText('Status'), 'failed')
    await waitFor(() => expect(within(sheet).getAllByRole('group')).toHaveLength(1))
    expect(within(sheet).getByText('Failed · 503')).toBeInTheDocument()

    await userEvent.selectOptions(within(sheet).getByLabelText('Status'), 'delivering')
    expect(await within(sheet).findByText('No deliveries match')).toBeInTheDocument()
    expect(within(sheet).getByText('Nothing here has that status.')).toBeInTheDocument()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Show all' }))
    await waitFor(() => expect(within(sheet).getAllByRole('group').length).toBeGreaterThan(1))
  })

  it('offers a first delivery when the log is empty', async () => {
    state.deliveries.set(state.webhooks[0].id, [])
    await pick('View deliveries')
    const sheet = await screen.findByRole('dialog', { name: /Deliveries/ })
    expect(within(sheet).getByText('No deliveries yet')).toBeInTheDocument()
    expect(
      within(sheet).getByText(
        'Deliveries appear here as events happen. Send a test event to see one now.',
      ),
    ).toBeInTheDocument()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Send test event' }))
    await waitFor(() => expect(within(sheet).queryByText('No deliveries yet')).toBeNull())
  })

  it('says what went wrong, and offers to try again', async () => {
    server.use(
      http.get(DELIVERIES, () =>
        HttpResponse.json({ error: 'internal', message: 'The log is unreachable.' }, { status: 500 }),
      ),
    )
    await pick('View deliveries')
    const sheet = await screen.findByRole('dialog', { name: /Deliveries/ })
    expect(await within(sheet).findByRole('alert')).toHaveTextContent('The log is unreachable.')
    expect(within(sheet).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('pages by cursor, newest first', async () => {
    await pick('View deliveries')
    const sheet = await screen.findByRole('dialog', { name: /Deliveries/ })
    expect(within(sheet).getAllByRole('group')).toHaveLength(2)
    await userEvent.click(within(sheet).getByRole('button', { name: 'Load more' }))
    await waitFor(() => expect(within(sheet).getAllByRole('group')).toHaveLength(3))
    expect(within(sheet).queryByRole('button', { name: 'Load more' })).toBeNull()
  })

  it('reads a row's payload, its attempts and its response when it is opened', async () => {
    await pick('View deliveries')
    const sheet = await screen.findByRole('dialog', { name: /Deliveries/ })
    const row = within(sheet).getAllByRole('group')[0]
    await userEvent.click(within(row).getByText('Published'))
    expect(await within(row).findByText('Payload')).toBeInTheDocument()
    expect(within(row).getByText(/"landing\/hero"/)).toBeInTheDocument()
    expect(within(row).getByText('Attempts')).toBeInTheDocument()
    expect(within(row).getByText('143 ms')).toBeInTheDocument()
    expect(within(row).getByText('Response')).toBeInTheDocument()
    expect(within(row).getByText('No response body.')).toBeInTheDocument()
  })

  it('redelivers as a new row at the top, and says so', async () => {
    await pick('View deliveries')
    const sheet = await screen.findByRole('dialog', { name: /Deliveries/ })
    const row = within(sheet).getAllByRole('group')[0]
    await userEvent.click(within(row).getByText('Published'))
    await userEvent.click(await within(row).findByRole('button', { name: 'Redeliver' }))
    await waitFor(() => expect(within(sheet).getAllByRole('group')).toHaveLength(3))
    expect(within(sheet).getByRole('status', { name: 'Deliveries' })).toHaveTextContent(
      'Queued a new delivery.',
    )
  })

  it('says inside the row when its detail could not be read, and retries there', async () => {
    server.use(
      http.get(`${DELIVERIES}/:deliveryId`, () =>
        HttpResponse.json(
          { error: 'internal', message: 'The delivery could not be read.' },
          { status: 500 },
        ),
      ),
    )
    await pick('View deliveries')
    const sheet = await screen.findByRole('dialog', { name: /Deliveries/ })
    const row = within(sheet).getAllByRole('group')[0]
    await userEvent.click(within(row).getByText('Published'))
    expect(await within(row).findByText('The delivery could not be read.')).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })
})
```

Run: `npm test -w apps/dashboard -- test/settings/webhook-deliveries` — FAIL (no banner, no sheet).

- [ ] **Step 2: GREEN — the test banner**

`src/components/settings/webhook-test-banner.tsx`:

```tsx
import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import type { DeliveryView, WebhookView } from '@/api/hooks/webhooks'

/** What the last "Send test event" is doing, or did (spec §10.5). */
export type TestResult = {
  kind: 'sending' | 'delivered' | 'failed'
  webhook: WebhookView
  text: string
}

/**
 * The sentence for a finished test event.
 *
 * `delivered` names the endpoint and how long it took, because the question
 * behind the button is "does this work?" and "204 in 143 ms" is the whole
 * answer; `failed` is the API's own sentence, unchanged, because it already
 * says which of the eight things went wrong (§6.4).
 *
 * `durationMs` is the API's own measurement of the attempt, read off the
 * delivery's `log` — `DeliveryView`, which the test route answers with, has no
 * duration on it (§9.1), and the round trip this browser measured would be the
 * attempt plus a hop of our own. `undefined` when that read did not happen or
 * did not land, and the sentence loses the clause rather than guessing.
 */
export function testResultText(
  webhook: WebhookView,
  delivery: DeliveryView,
  durationMs: number | undefined,
): string {
  if (delivery.status === 'delivered') {
    return durationMs === undefined
      ? `Delivered — ${webhook.name} answered ${delivery.lastCode}.`
      : `Delivered — ${webhook.name} answered ${delivery.lastCode} in ${durationMs} ms.`
  }
  return `Failed — ${delivery.lastError ?? 'The delivery did not complete.'}`
}

interface WebhookTestBannerProps {
  result: TestResult
  onViewDeliveries: () => void
}

/**
 * Where a test event's answer goes: one banner under the table, for the row it
 * was sent from (spec §10.5).
 *
 * One at a time, and a new send replaces the last — two banners about two
 * endpoints would be two answers to one question. `role="status"` rather than
 * an alert even for a failure: the person pressed the button a second ago and
 * is looking at the place the answer appears; interrupting them with it would
 * be shouting the thing they asked for.
 */
export function WebhookTestBanner({ result, onViewDeliveries }: WebhookTestBannerProps) {
  const tone = result.kind === 'delivered' ? 'success' : result.kind === 'failed' ? 'error' : 'info'
  return (
    <Banner
      tone={tone}
      role="status"
      aria-label="Test event"
      action={
        result.kind === 'failed' ? (
          <Button variant="outline" size="sm" onClick={onViewDeliveries}>
            View deliveries
          </Button>
        ) : undefined
      }
    >
      {result.text}
    </Banner>
  )
}
```

`Banner` spreads the rest of its props onto the box, so `role` and `aria-label` land where the test reads them; its own `role` default is overridden by the explicit one, which is what keeps a failed test from interrupting.

- [ ] **Step 3: GREEN — the delivery row**

`src/components/settings/delivery-row.tsx`:

```tsx
import { useState } from 'react'
import { errorMessage } from '@/api/errors'
import { useDelivery, useRedeliver, type DeliveryView } from '@/api/hooks/webhooks'
import { eventLabel } from '@/lib/webhook-events'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { relativeTime } from '@/lib/relative-time'

/** The four statuses of §3.2, in the words the sheet's filter uses (spec §10.6). */
export function deliveryStatusLabel(status: DeliveryView['status']): string {
  switch (status) {
    case 'pending':
      return 'Waiting'
    case 'delivering':
      return 'Sending'
    case 'delivered':
      return 'Delivered'
    default:
      return 'Failed'
  }
}

interface DeliveryRowProps {
  slug: string
  webhookId: string
  delivery: DeliveryView
  /** Announced by the sheet, which owns the live region for the whole list. */
  onRedelivered: () => void
}

/**
 * One delivery, and — when it is opened — everything the API kept about it
 * (spec §10.6).
 *
 * A `<details>` rather than a row that navigates: the log is read by scanning,
 * and the one row somebody wants to look inside is the one they stop at. The
 * detail is fetched when it opens and not before, because forty rows are forty
 * requests nobody asked for.
 */
export function DeliveryRow({ slug, webhookId, delivery, onRedelivered }: DeliveryRowProps) {
  const [open, setOpen] = useState(false)
  const detail = useDelivery(slug, webhookId, delivery.id, { enabled: open })
  const redeliver = useRedeliver(slug, webhookId)
  const [failure, setFailure] = useState<string | null>(null)

  const outcome = deliveryStatusLabel(delivery.status)
  const when = delivery.lastAttemptAt ?? delivery.createdAt

  return (
    <details
      role="group"
      className="rounded-lg border px-3 py-2"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
        <Badge variant="secondary">{eventLabel(delivery.event)}</Badge>
        <Badge variant="outline">
          {delivery.lastCode === null ? outcome : `${outcome} · ${delivery.lastCode}`}
        </Badge>
        <span className="text-muted-foreground">
          Attempt {delivery.attempts} of {delivery.maxAttempts}
        </span>
        <time className="text-muted-foreground" dateTime={when} title={when}>
          {relativeTime(when)}
        </time>
        {delivery.status === 'pending' && delivery.nextAttemptAt ? (
          <span className="text-muted-foreground">
            Next attempt {relativeTime(delivery.nextAttemptAt)}
          </span>
        ) : null}
      </summary>

      {/* In full, under the row: a truncated failure is a failure nobody can
          act on, and these sentences are one line each by design (§6.4). */}
      {delivery.lastError ? (
        <p className="mt-1 text-xs text-muted-foreground">{delivery.lastError}</p>
      ) : null}

      <div className="mt-3 flex flex-col gap-3">
        {detail.isPending ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {detail.isError ? (
          <div className="flex flex-col items-start gap-2">
            <p className="text-sm">{errorMessage(detail.error)}</p>
            <Button variant="outline" size="sm" onClick={() => void detail.refetch()}>
              Retry
            </Button>
          </div>
        ) : null}
        {detail.data ? (
          <>
            <section className="flex flex-col gap-1">
              <h4 className="text-xs font-medium">Payload</h4>
              <pre className="max-h-56 overflow-auto rounded-md bg-muted p-2 text-xs">
                <code>{JSON.stringify(detail.data.payload, null, 2)}</code>
              </pre>
            </section>

            <section className="flex flex-col gap-1">
              <h4 className="text-xs font-medium">Attempts</h4>
              <table className="w-full text-left text-xs">
                <thead className="text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-1 font-medium">When</th>
                    <th scope="col" className="py-1 font-medium">Code</th>
                    <th scope="col" className="py-1 font-medium">Problem</th>
                    <th scope="col" className="py-1 font-medium">Took</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.data.log.map((attempt, index) => (
                    <tr key={`${attempt.at}-${index}`}>
                      <td className="py-1">
                        <time dateTime={attempt.at} title={attempt.at}>
                          {relativeTime(attempt.at)}
                        </time>
                      </td>
                      <td className="py-1">{attempt.code ?? '—'}</td>
                      <td className="py-1">{attempt.error ?? '—'}</td>
                      <td className="py-1">{attempt.durationMs} ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section className="flex flex-col gap-1">
              <h4 className="text-xs font-medium">Response</h4>
              {/* Text in a `<pre>`, never rendered: this is four kilobytes of
                  whatever somebody else's server said (§7.2). */}
              {detail.data.response ? (
                <pre className="max-h-40 overflow-auto rounded-md bg-muted p-2 text-xs">
                  <code>{detail.data.response}</code>
                </pre>
              ) : (
                <p className="text-xs text-muted-foreground">No response body.</p>
              )}
            </section>

            {failure ? <p className="text-xs text-destructive">{failure}</p> : null}
            <div>
              <Button
                variant="outline"
                size="sm"
                disabled={redeliver.isPending}
                onClick={async () => {
                  setFailure(null)
                  try {
                    await redeliver.mutateAsync(delivery.id)
                    onRedelivered()
                  } catch (err) {
                    setFailure(errorMessage(err))
                  }
                }}
              >
                Redeliver
              </Button>
            </div>
          </>
        ) : null}
      </div>
    </details>
  )
}
```

- [ ] **Step 4: GREEN — the sheet**

`src/components/settings/deliveries-sheet.tsx`:

```tsx
import { useState } from 'react'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/native-select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { useDeliveries, type DeliveryStatus, type WebhookView } from '@/api/hooks/webhooks'
import { DeliveryRow } from './delivery-row'

/** The filter's options, in the sheet's words (spec §10.6). */
export const STATUS_FILTERS = [
  { value: '', label: 'All' },
  { value: 'pending', label: 'Waiting' },
  { value: 'delivering', label: 'Sending' },
  { value: 'delivered', label: 'Delivered' },
  { value: 'failed', label: 'Failed' },
] as const

interface DeliveriesSheetProps {
  slug: string
  webhook: WebhookView
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The empty state's offer: the same gesture the row menu makes (§10.5). */
  onSendTest: () => void
}

/**
 * What this webhook has sent, and what happened to it (spec §10.6).
 *
 * Beside the table rather than instead of it, because the question being
 * answered — "did my publish reach the site?" — is asked about one row of a
 * list somebody is already looking at.
 */
export function DeliveriesSheet({
  slug,
  webhook,
  open,
  onOpenChange,
  onSendTest,
}: DeliveriesSheetProps) {
  const [status, setStatus] = useState<DeliveryStatus | undefined>(undefined)
  const [announcement, setAnnouncement] = useState<string | null>(null)
  const deliveries = useDeliveries(slug, webhook.id, status, { enabled: open })

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-4 overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>Deliveries · {webhook.name}</SheetTitle>
          <SheetDescription>The last 30 days. Newest first.</SheetDescription>
        </SheetHeader>

        <label className="flex items-center gap-2 text-sm">
          Status
          <NativeSelect
            value={status ?? ''}
            onChange={(event) =>
              setStatus((event.target.value || undefined) as DeliveryStatus | undefined)
            }
          >
            {STATUS_FILTERS.map((filter) => (
              <option key={filter.value} value={filter.value}>
                {filter.label}
              </option>
            ))}
          </NativeSelect>
        </label>

        {/* One region for the whole list: a redelivery prepends a row, and the
            news is about the list rather than about the row it came from. */}
        <div role="status" aria-live="polite" aria-label="Deliveries" className="sr-only">
          {announcement}
        </div>

        {deliveries.isPending ? (
          <div role="status" aria-live="polite" aria-busy="true" aria-label="Loading deliveries" className="flex flex-col gap-2">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : null}

        {deliveries.isError ? (
          <ErrorState error={deliveries.error} onRetry={() => deliveries.refetch()} />
        ) : null}

        {deliveries.isSuccess && deliveries.items.length === 0 ? (
          status === undefined ? (
            <EmptyState
              title="No deliveries yet"
              description="Deliveries appear here as events happen. Send a test event to see one now."
              action={
                <Button size="sm" onClick={onSendTest}>
                  Send test event
                </Button>
              }
            />
          ) : (
            <EmptyState
              title="No deliveries match"
              description="Nothing here has that status."
              action={
                <Button variant="outline" size="sm" onClick={() => setStatus(undefined)}>
                  Show all
                </Button>
              }
            />
          )
        ) : null}

        {deliveries.items.length > 0 ? (
          <div className="flex flex-col gap-2">
            {deliveries.items.map((delivery) => (
              <DeliveryRow
                key={delivery.id}
                slug={slug}
                webhookId={webhook.id}
                delivery={delivery}
                onRedelivered={() => setAnnouncement('Queued a new delivery.')}
              />
            ))}
            {deliveries.hasNextPage ? (
              <div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={deliveries.isFetchingNextPage}
                  onClick={() => deliveries.fetchNextPage()}
                >
                  {deliveries.isFetchingNextPage ? 'Loading…' : 'Load more'}
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}
```

- [ ] **Step 5: GREEN — wire the panel**

`src/components/settings/webhooks-panel.tsx` — `WebhooksTable` gains the test machinery and the sheet:

```tsx
  const queryClient = useQueryClient()
  const test = useTestWebhook(slug)
  const [testing, setTesting] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<TestResult | null>(null)
  const [sheetFor, setSheetFor] = useState<WebhookView | null>(null)

  async function sendTest(webhook: WebhookView) {
    setTesting(webhook.id)
    setTestResult({
      kind: 'sending',
      webhook,
      text: `Sending a test event to ${webhook.name}…`,
    })
    try {
      const delivery = await test.mutateAsync(webhook.id)
      // The attempt's own duration, which only the detail view carries (§9.1).
      // One extra GET, and only for a `ping` somebody is standing in front of;
      // a failure to read it costs the clause and nothing else.
      let durationMs: number | undefined
      try {
        const detail = await queryClient.fetchQuery(
          deliveryQuery(slug, webhook.id, delivery.id),
        )
        durationMs = detail.log[0]?.durationMs
      } catch {
        durationMs = undefined
      }
      setTestResult({
        kind: delivery.status === 'delivered' ? 'delivered' : 'failed',
        webhook,
        text: testResultText(webhook, delivery, durationMs),
      })
    } catch (err) {
      // A 422 about the body as a whole, a 429, or anything else: the API's
      // sentence, shown where the result of the attempt belongs (§10.5).
      setTestResult({ kind: 'failed', webhook, text: errorMessage(err) })
    } finally {
      setTesting(null)
    }
  }
```

the `onAction` handed to a row becomes a function rather than `setAction` directly, so the two gestures that are not dialogs are handled where they happen:

```tsx
  function onAction(next: WebhookAction) {
    if (next.kind === 'test') void sendTest(next.webhook)
    else if (next.kind === 'deliveries') setSheetFor(next.webhook)
    else setAction(next)
  }
```

the row gains `testing={testing === webhook.id}` and `onAction={onAction}`; the header's "New webhook" still calls `setAction({ kind: 'create' })`; and, under the table:

```tsx
      {testResult ? (
        <WebhookTestBanner
          result={testResult}
          onViewDeliveries={() => setSheetFor(testResult.webhook)}
        />
      ) : null}

      {sheetFor ? (
        <DeliveriesSheet
          key={sheetFor.id}
          slug={slug}
          webhook={sheetFor}
          open
          onOpenChange={(next) => {
            if (!next) setSheetFor(null)
          }}
          onSendTest={() => void sendTest(sheetFor)}
        />
      ) : null}
```

The banner sits above the table in the DOM and below the header — §10.5 puts it "under the table" visually; it is placed directly after the header so a screen reader meets the answer without walking the whole table, and `order` keeps it where the design wants it. Decide the exact placement against the screenshots in Task 7; the tests here assert the text and the role, not the position.

Run: `npm test -w apps/dashboard -- test/settings/webhook-deliveries` — PASS.

- [ ] **Step 6: Run**

Run: `npm test -w apps/dashboard && npm run lint`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/dashboard/src apps/dashboard/test/settings/webhook-deliveries.test.tsx
git commit -m "feat(dashboard): send a test event, and read the delivery log

The test route delivers while the request is open, so the menu item says
'Sending…' for as long as that takes and the answer is one banner under
the table — the code and the duration when it landed, the API's own
sentence when it did not, with the log one click away. The sheet is the
log itself: a status filter, cursor paging, and a row that opens onto the
payload, every attempt and the four kilobytes the endpoint replied with,
shown as text. Redeliver makes a new row rather than resetting the one
that failed, because that row is the record of what happened."
```

---

### Task 6: Turn off, turn on, delete — the confirmations, and the panel finished

**Files:**
- Create: `apps/dashboard/src/components/settings/delete-webhook.tsx`, `apps/dashboard/src/components/settings/turn-off-webhook.tsx`
- Modify: `apps/dashboard/src/components/settings/webhooks-panel.tsx` (the `'off'` and `'delete'` branches — the last two)
- Test: `apps/dashboard/test/settings/webhook-actions.test.tsx`

**Interfaces:**
- Consumes: `useUpdateWebhook`, `useDeleteWebhook`, `type WebhookView` (Task 1); `ConfirmDialog`; `errorMessage`.
- Produces: `TurnOffWebhook({ slug, webhook, open, onOpenChange })`, `DeleteWebhook({ slug, webhook, open, onOpenChange })`.

- [ ] **Step 1: RED — off, on, resume, delete**

`apps/dashboard/test/settings/webhook-actions.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { NOW } from '../msw/fixtures'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'

async function pick(item: string) {
  await renderRoute('/p/acme/settings/webhooks')
  await userEvent.click(await screen.findByRole('button', { name: 'Actions for Marketing site' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: item }))
}

describe('turning a webhook off and on', () => {
  it('asks first, naming the webhook and what stops', async () => {
    await pick('Turn off')
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Turn off “Marketing site”?')
    expect(dialog).toHaveTextContent(
      'No new deliveries will be sent, and any still waiting are cancelled. You can turn it on again at any time.',
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }))
    await waitFor(() => expect(state.webhooks[0].active).toBe(false))
  })

  it('turns one back on without asking, because nothing is lost by it', async () => {
    state.webhooks[0].active = false
    await pick('Turn on')
    await waitFor(() => expect(state.webhooks[0].active).toBe(true))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('resumes a paused webhook and says what to do next', async () => {
    state.webhooks[0].active = false
    state.webhooks[0].paused = { at: NOW, reason: 'Twenty attempts failed.' }
    await renderRoute('/p/acme/settings/webhooks')
    await userEvent.click(await screen.findByRole('button', { name: 'Resume Marketing site' }))
    await waitFor(() => expect(screen.queryByText('Twenty attempts failed.')).toBeNull())
    expect(screen.getByRole('status')).toHaveTextContent(
      'Resumed. Redeliver anything it missed from its deliveries.',
    )
  })

  it('says inside the dialog when turning it off failed', async () => {
    server.use(
      http.patch('/api/v1/projects/:project/webhooks/:id', () =>
        HttpResponse.json({ error: 'internal', message: 'Could not reach the store.' }, { status: 500 }),
      ),
    )
    await pick('Turn off')
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not reach the store.')
  })
})

describe('deleting a webhook', () => {
  it('names it, says the log goes with it, and cannot be undone', async () => {
    await pick('Delete')
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Delete “Marketing site”?')
    expect(dialog).toHaveTextContent(
      'Its endpoint stops receiving events and its delivery log is removed. This cannot be undone.',
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete webhook' }))
    await waitFor(() => expect(state.webhooks).toHaveLength(0))
    expect(await screen.findByText('No webhooks yet')).toBeInTheDocument()
  })

  it('says inside the dialog when the delete failed, and stays open', async () => {
    server.use(
      http.delete('/api/v1/projects/:project/webhooks/:id', () =>
        HttpResponse.json({ error: 'not_found', message: 'No such webhook.' }, { status: 404 }),
      ),
    )
    await pick('Delete')
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete webhook' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('No such webhook.')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
```

Run: `npm test -w apps/dashboard -- test/settings/webhook-actions` — FAIL.

- [ ] **Step 2: GREEN — turning it off**

`src/components/settings/turn-off-webhook.tsx`:

```tsx
import { useState } from 'react'
import { errorMessage } from '@/api/errors'
import { useUpdateWebhook, type WebhookView } from '@/api/hooks/webhooks'
import { ConfirmDialog } from '@/components/confirm-dialog'

interface TurnOffWebhookProps {
  slug: string
  webhook: WebhookView
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Stopping a webhook (spec §10.7).
 *
 * Confirmed, and turning it back on is not, because the two are not
 * symmetrical: turning it off cancels the deliveries that were still waiting
 * to be retried (§6.5), and those are gone. Turning it on costs nothing and
 * asks nothing.
 */
export function TurnOffWebhook({ slug, webhook, open, onOpenChange }: TurnOffWebhookProps) {
  const update = useUpdateWebhook(slug)
  const [failure, setFailure] = useState<string | null>(null)

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setFailure(null)
        onOpenChange(next)
      }}
      title={`Turn off “${webhook.name}”?`}
      target={webhook.name}
      description="No new deliveries will be sent, and any still waiting are cancelled. You can turn it on again at any time."
      confirmLabel="Turn off"
      error={failure}
      onConfirm={async () => {
        setFailure(null)
        try {
          await update.mutateAsync({ id: webhook.id, body: { active: false } })
          onOpenChange(false)
        } catch (err) {
          setFailure(errorMessage(err))
          throw err
        }
      }}
    />
  )
}
```

- [ ] **Step 3: GREEN — deleting**

`src/components/settings/delete-webhook.tsx`:

```tsx
import { useState } from 'react'
import { errorMessage } from '@/api/errors'
import { useDeleteWebhook, type WebhookView } from '@/api/hooks/webhooks'
import { ConfirmDialog } from '@/components/confirm-dialog'

interface DeleteWebhookProps {
  slug: string
  webhook: WebhookView
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * The one irreversible thing on this screen (spec §10.7).
 *
 * The log goes with the subscription — a deleted endpoint's history is nobody's
 * evidence, and the owner who deleted it is the only person who could have read
 * it (§3.1) — so the description says so rather than leaving it to be
 * discovered.
 */
export function DeleteWebhook({ slug, webhook, open, onOpenChange }: DeleteWebhookProps) {
  const remove = useDeleteWebhook(slug)
  const [failure, setFailure] = useState<string | null>(null)

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setFailure(null)
        onOpenChange(next)
      }}
      title={`Delete “${webhook.name}”?`}
      target={webhook.name}
      description="Its endpoint stops receiving events and its delivery log is removed. This cannot be undone."
      confirmLabel="Delete webhook"
      error={failure}
      destructive
      onConfirm={async () => {
        setFailure(null)
        try {
          await remove.mutateAsync(webhook.id)
          onOpenChange(false)
        } catch (err) {
          setFailure(errorMessage(err))
          throw err
        }
      }}
    />
  )
}
```

- [ ] **Step 4: GREEN — the last two branches**

`src/components/settings/webhooks-panel.tsx` — `onAction` gains the turn-on case, which is not a dialog:

```tsx
  function onAction(next: WebhookAction) {
    if (next.kind === 'test') void sendTest(next.webhook)
    else if (next.kind === 'deliveries') setSheetFor(next.webhook)
    // Turning it *on* asks nothing: nothing is lost by it, and the menu item
    // already said which way it goes for this row.
    else if (next.kind === 'off' && !next.webhook.active) void resume(next.webhook)
    else setAction(next)
  }
```

and, beside the others:

```tsx
      {action?.kind === 'off' ? (
        <TurnOffWebhook
          slug={slug}
          webhook={action.webhook}
          open
          onOpenChange={(next) => {
            if (!next) setAction(null)
          }}
        />
      ) : null}

      {action?.kind === 'delete' ? (
        <DeleteWebhook
          slug={slug}
          webhook={action.webhook}
          open
          onOpenChange={(next) => {
            if (!next) setAction(null)
          }}
        />
      ) : null}
```

`resume` already exists from Task 2 and is exactly `PATCH { active: true }` — the same request Resume makes, which is what §10.7 says both are. Its announcement is the Resume sentence; a plain "Turn on" of a webhook that was never paused sets it too, which is accurate and harmless (there is nothing to redeliver, and the sentence points at the log either way). If the screenshots in Task 7 show that reading oddly, split the announcement on `webhook.paused` and record it as a ruling.

The `{action === null ? null : null}` seam from Task 2 is now gone: every branch is rendered.

Run: `npm test -w apps/dashboard -- test/settings/webhook-actions` — PASS.

- [ ] **Step 5: Run**

Run: `npm test -w apps/dashboard && npm run lint`
Expected: PASS — the whole dashboard suite, with the five new webhook files in it.

- [ ] **Step 6: Commit**

```bash
git add apps/dashboard/src apps/dashboard/test/settings/webhook-actions.test.tsx
git commit -m "feat(dashboard): turn a webhook off and on, and delete one

Turning it off is confirmed because it cancels the deliveries that were
still waiting to be retried; turning it on is not, because nothing is
lost by it. Deleting names the webhook and says the log goes with it, and
a refusal is shown inside the dialog rather than on the page behind it."
```

---

### Task 7: The browser — a real receiver end to end, every screen in every state, and the record

**Files:**
- Create: `apps/dashboard/e2e/webhooks.spec.ts`
- Modify: `apps/dashboard/e2e/helpers.ts`, `apps/dashboard/e2e/component-states.spec.ts`, `apps/dashboard/e2e/a11y.spec.ts`, `apps/dashboard/e2e/api.env` (only if the API plan has not already written the three `WEBHOOK_*` entries), `README.md`, `docs/feature-status.md`, `docs/superpowers/specs/2026-09-12-quillet-webhooks-design.md`
- Run: `apps/dashboard/e2e` on both projects

**Interfaces:**
- Consumes: everything Tasks 2–6 produced; `createProject`, `putDocument`, `publishDocuments`, `signIn`, `unique`, `shot`, `stall`, `serverError`, `settle`, `expectFitsWhenNarrow`, `expectBoxToFit`, `pathIs`, `test`, `expect` from `e2e/helpers.ts`.
- Produces: `startReceiver()` and `createWebhook(request, slug, body)` in `e2e/helpers.ts`.

- [ ] **Step 1: The API's environment is there**

```bash
grep -n 'WEBHOOK_' apps/dashboard/e2e/api.env
```

Expected: `WEBHOOK_SECRET_KEY`, `WEBHOOK_ALLOW_HTTP=1` and `WEBHOOK_ALLOW_PRIVATE_NETWORKS=1`, written by the API plan's Task 7 Step 3 (the API refuses to boot without the key the moment that plan merges, so the file cannot be missing them and still have a working suite). If they are absent, add exactly the three entries that plan specifies, with its comments, and say so in the commit body — the browser suite's receiver is `http://` on `127.0.0.1`, which production refuses twice over.

- [ ] **Step 2: GREEN — the receiver and the seed helper**

`e2e/helpers.ts` gains, near the other request helpers:

```ts
import { createHmac, timingSafeEqual } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface ReceivedDelivery {
  event: string
  delivery: string
  signature: string
  body: string
}

export interface Receiver {
  /** What the API should POST to — `http://127.0.0.1:<port>`, allowed by `api.env`. */
  url: string
  /** Every request so far, in order. */
  received: ReceivedDelivery[]
  /** What the next request is answered with; 204 until a test says otherwise. */
  answer: (status: number) => void
  close: () => Promise<void>
}

/**
 * A consumer, in the test process (spec §11).
 *
 * `127.0.0.1` and an ephemeral port, so nothing in this suite reaches the
 * network and two workers never collide. It records the headers and the raw
 * body — raw, because the signature is over exactly those bytes and a
 * re-serialised object would verify against nothing.
 */
export async function startReceiver(): Promise<Receiver> {
  const received: ReceivedDelivery[] = []
  let status = 204
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      received.push({
        event: String(request.headers['quillet-event'] ?? ''),
        delivery: String(request.headers['quillet-delivery'] ?? ''),
        signature: String(request.headers['quillet-signature'] ?? ''),
        body: Buffer.concat(chunks).toString('utf8'),
      })
      response.writeHead(status).end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    received,
    answer: (next) => {
      status = next
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

/**
 * The §4.3 verification, as a consumer writes it — which is the point of
 * running it here: the suite proves the header the API sent verifies under the
 * code the dashboard showed.
 */
export function verifyQuilletSignature(rawBody: string, header: string, secret: string): boolean {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=', 2) as [string, string]))
  const t = Number(parts.t)
  if (!Number.isFinite(t) || Math.abs(Date.now() / 1000 - t) > 300) return false
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest()
  return header
    .split(',')
    .filter((p) => p.startsWith('v1='))
    .some((p) => {
      const given = Buffer.from(p.slice(3), 'hex')
      return given.length === expected.length && timingSafeEqual(given, expected)
    })
}

/** A webhook seeded through the API, for a screen that needs one without making it. */
export async function createWebhook(
  request: APIRequestContext,
  slug: string,
  body: { name: string; url: string; events: string[]; envs?: string[] | null },
): Promise<{ id: string; secret: string }> {
  const response = await request.post(`/api/v1/projects/${slug}/webhooks`, { data: body })
  expect(response.ok(), await response.text()).toBe(true)
  return (await response.json()) as { id: string; secret: string }
}
```

- [ ] **Step 3: RED — `e2e/webhooks.spec.ts` (§11's flow)**

```ts
import {
  createProject,
  expect,
  publishDocuments,
  putDocument,
  signIn,
  startReceiver,
  test,
  unique,
  verifyQuilletSignature,
  type Receiver,
} from './helpers'

/**
 * The webhook loop, end to end, with a consumer that is really listening
 * (spec §11, §16.1 and §16.3).
 *
 * A project of its own and a receiver of its own per test: the worker's shared
 * seed is read by every other suite and none may change it, and a receiver
 * recording somebody else's deliveries would make every assertion here a
 * coincidence.
 */
test.describe('webhooks', () => {
  let receiver: Receiver

  test.beforeEach(async ({ page, seed }) => {
    receiver = await startReceiver()
    await signIn(page.request, seed.owner)
  })

  test.afterEach(async () => {
    await receiver.close()
  })

  test('an owner creates one, tests it, sees a publish arrive and redelivers a failure', async ({
    page,
  }) => {
    const slug = await createProject(page.request, { slug: `hooks-${unique()}`, name: 'Hooks' })
    await putDocument(page.request, {
      slug,
      key: 'landing/hero',
      type: 'json',
      content: { title: 'Hello' },
      title: 'Hero',
    })

    await page.goto(`/p/${slug}/settings/webhooks`)
    await page.getByRole('button', { name: 'New webhook' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name').fill('Local receiver')
    await dialog.getByLabel('URL').fill(`${receiver.url}/hook`)
    await dialog.getByRole('checkbox', { name: 'Published' }).check()
    await dialog.getByRole('button', { name: 'Create webhook' }).click()

    // The secret, once — and the snippet the server itself tested.
    const secret = await dialog.getByRole('textbox', { name: 'Secret' }).inputValue()
    expect(secret).toMatch(/^whsec_/)
    await expect(dialog.getByText('How to verify a delivery')).toBeVisible()
    await expect(dialog.locator('pre')).toContainText('verifyQuilletSignature')
    await dialog.getByRole('button', { name: 'I have copied the secret' }).click()

    // A test event, delivered while the request is open.
    await page.getByRole('button', { name: 'Actions for Local receiver' }).click()
    await page.getByRole('menuitem', { name: 'Send test event' }).click()
    await expect(page.getByRole('status', { name: 'Test event' })).toContainText(
      /Delivered — Local receiver answered 204/,
    )
    expect(receiver.received.at(-1)?.event).toBe('ping')

    // A publish, and the delivery it raises — verified under the snippet's own
    // function, with the secret the dashboard showed (§16.1, §16.2).
    await publishDocuments(page.request, slug, [{ key: 'landing/hero', locale: 'en-US' }])
    await expect(async () => {
      const published = receiver.received.find((row) => row.event === 'content.published')
      expect(published).toBeDefined()
      expect(verifyQuilletSignature(published!.body, published!.signature, secret)).toBe(true)
      expect(JSON.parse(published!.body)).toMatchObject({
        type: 'content.published',
        project: slug,
        env: 'main',
        data: { items: [{ key: 'landing/hero' }] },
      })
    }).toPass({ timeout: 10_000 })

    // The log says the same thing the receiver saw.
    await page.getByRole('button', { name: 'Local receiver' }).click()
    const sheet = page.getByRole('dialog', { name: 'Deliveries · Local receiver' })
    await expect(sheet.getByText('Published').first()).toBeVisible()

    // Turn the endpoint sour, redeliver, and watch it fail with the sentence.
    receiver.answer(503)
    const row = sheet.getByRole('group').first()
    await row.getByText('Published').click()
    await row.getByRole('button', { name: 'Redeliver' }).click()
    await expect(sheet.getByText('Queued a new delivery.')).toBeAttached()
    await expect(async () => {
      await page.getByRole('button', { name: 'Try again' }).or(sheet.getByLabel('Status')).first().waitFor()
      await sheet.getByLabel('Status').selectOption('failed')
      await expect(sheet.getByText('Failed · 503').first()).toBeVisible()
      await expect(sheet.getByText('The endpoint answered 503.').first()).toBeVisible()
    }).toPass({ timeout: 20_000 })
  })

  test('an editor is not offered the tab and is refused by address', async ({ page, seed }) => {
    const slug = await createProject(page.request, { slug: `hooks-${unique()}`, name: 'Hooks' })
    await page.request.post(`/api/v1/projects/${slug}/members`, {
      data: { email: seed.editor, role: 'editor' },
    })
    await signIn(page.request, seed.editor)

    await page.goto(`/p/${slug}/settings`)
    const sections = page.getByRole('navigation', { name: 'Settings sections' })
    await expect(sections.getByRole('link', { name: 'Webhooks' })).toHaveCount(0)

    await page.goto(`/p/${slug}/settings/webhooks`)
    await expect(page.getByText("You can't manage webhooks")).toBeVisible()
  })
})
```

Run: `docker compose up -d`, `lsof -ti tcp:3000 -ti tcp:5173 | xargs -r kill`, then `npm run e2e -w apps/dashboard -- webhooks`.
Expected: both tests pass on both projects. If the redelivery has not been attempted inside twenty seconds, the worker's poll is the thing to look at — `WEBHOOK_WORKER` is unset in `api.env`, so it defaults to `1` and the loop runs; if the suite is ever split onto a dedicated worker, this is where it breaks and the fix is an explicit `WEBHOOK_WORKER=1` in `api.env`.

- [ ] **Step 4: RED — the states, photographed and audited**

`e2e/component-states.spec.ts` gains a `describe` for each screen, in the file's existing shape (arrive, wait for the one thing that proves arrival, `shot`, `expectFitsWhenNarrow`, axe). The project helper:

```ts
const webhooksIn = (slug: string) => pathIs(`/api/v1/projects/${slug}/webhooks`)

/** A project with one webhook that has a history, and one that is paused. */
async function aProjectWithWebhooks(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, { slug: `hooks-${unique()}`, name: 'Hooks' })
  await createWebhook(request, slug, {
    name: 'Marketing site',
    url: 'https://www.example.com/api/quillet',
    events: ['content.published', 'content.unpublished', 'content.deleted', 'schema.published', 'asset.created'],
    envs: ['main'],
  })
  return slug
}
```

and the states, each one `shot`, fitted and audited:

| Screen | States photographed |
| --- | --- |
| Webhooks tab | loading (three skeletons under the real header), empty ("No webhooks yet" and the one New webhook button), error with Try again, populated (chips, "+1 more", status, last delivery), the role state ("You can't manage webhooks"), a paused row with its reason and Resume |
| Create dialog | empty, filled, refused (the URL sentence under the field and the events group's own), the twenty-cap banner |
| Secret reveal | the secret, the open `<details>` with the snippet, Copy in its "Copied" state |
| Rotate | the confirmation, then the reveal |
| Test banner | sending, delivered, failed with "View deliveries" |
| Deliveries sheet | loading, empty, filter-empty with "Show all", error, populated, one row expanded onto its payload, attempts and response |

Run: `npm run e2e -w apps/dashboard -- component-states` — FAIL until the states are arranged as above (most will pass on the first run; the point of the RED is the screens, not the code).

`e2e/a11y.spec.ts` gains a `SCREENS` entry:

```ts
  {
    // Populated, because the seed's `full` project has no webhook: this one
    // makes its own, which is why it is a `path` that takes the seed.
    path: (seed) => `/p/${seed.full}/settings/webhooks`,
    ready: (page) => page.getByRole('heading', { name: 'Webhooks' }),
    signedIn: true,
  },
```

(seeding one webhook into `full` in `helpers.ts`'s worker fixture, beside the key it already mints, so the screen is populated for both the light and the dark audit), and the "exactly one settings section is marked as the current page" test's list becomes `['', '/environments', '/keys', '/webhooks', '/members']`.

- [ ] **Step 5: GREEN — look at every screenshot**

`docker compose up -d`, kill :3000/:5173, then `npm run e2e -w apps/dashboard` in full. Open `apps/dashboard/screenshots/` and check, wide and narrow:

| Screen | What to look for |
| --- | --- |
| Webhooks tab | the URL column wrapping rather than pushing the table sideways at 1024; the status badge's icon beside its word; the paused reason readable in full and the Resume button beside it; "+1 more" not colliding with the chips |
| Create dialog | the events group scrolling inside the dialog rather than off the screen; each event's line under its label; "All environments" above the disabled list |
| Secret reveal | the snippet's `<pre>` scrolling rather than widening the dialog; the Copy and Copy snippet buttons both reachable without scrolling past the secret |
| Deliveries sheet | the filter above the list; an expanded row's three sections readable at 1024; the payload's `<pre>` scrolling |
| Test banner | one at a time, under the header, with the failed one's action beside the sentence |

Anything that does not fit at 1024, is missing a state, or reads wrong is fixed here before the commit; the failure is recorded in the commit body.

- [ ] **Step 6: axe clean**

Run: `npm run e2e -w apps/dashboard -- a11y` for both projects.
Expected: zero `wcag2a`/`wcag2aa` violations on every screen in `SCREENS` — the Webhooks tab included — in both themes, and exactly one `aria-current="page"` across the five settings links.

- [ ] **Step 7: The record — README, `feature-status.md`, the spec**

`README.md`, under **In the dashboard**, after the Media paragraph:

> The **Webhooks** tab (`/p/<project>/settings/webhooks`) is owner-only and is where a project says what to tell the outside world. Each row is one subscription: its URL, the events it wants as chips, the environments it is filtered to or "All", whether it is on, off or paused, and the last attempt as "Delivered · 204 · 3 minutes ago". A webhook the delivery worker paused after twenty consecutive failures carries the reason in full and a Resume beside it. Creating one shows the secret exactly once, with the verification snippet the API serves on the view — the same string its own test suite signs against — and a Copy for each; rotating shows the next one the same way, after a confirmation that says the old secret keeps working for twenty-four hours. "Send test event" posts a `ping` while the request is open and answers with what the endpoint said, in milliseconds. The webhook's name opens its **deliveries**: thirty days of them, newest first, filtered by status, paged with Load more, each row opening onto the payload, every attempt with its code and duration, and the four kilobytes the endpoint replied with — shown as text, never rendered. Redeliver sends the same payload again as a new row, because the one that failed is the record of what happened.

Under **Browser verification**, the table gains a row and the two existing rows grow:

| File | What it proves |
| --- | --- |
| `webhooks.spec.ts` | An owner creates a webhook pointing at an HTTP receiver in the test process, copies the secret, sends a test event and sees "Delivered — … 204"; a publish arrives at the receiver with its four headers and a signature that verifies under the snippet the dashboard showed; the endpoint then answers 503, a redelivery fails, and the sheet says "Failed · 503" with the API's sentence. An editor is not offered the tab and is refused by address. |
| `component-states.spec.ts` | …and the Webhooks tab, the create dialog, the secret reveal and the deliveries sheet, in each state each has, at both widths, fitting 1024 px and axe-clean in every state but the wait. |
| `a11y.spec.ts` | …and the Webhooks tab in both themes, with exactly one settings section marked as the current page across five links. |

"The suite is N files" becomes N+1.

`docs/feature-status.md` — the Webhooks row's **Dashboard** column becomes `implemented`, its **Evidence** cell gains the dashboard suites after the API's, and **Remaining** loses the sentence that is no longer true:

```
| Webhooks | Tell another system what changed | implemented | implemented | [Webhooks design](superpowers/specs/2026-09-12-quillet-webhooks-design.md) | `apps/api/test/webhooks.e2e-spec.ts`, `webhook-delivery.e2e-spec.ts`, `webhook-outbox.e2e-spec.ts`, `signature.spec.ts`; `apps/dashboard/test/settings/webhooks.test.tsx`, `webhook-dialog.test.tsx`, `webhook-secret.test.tsx`, `webhook-deliveries.test.tsx`, `webhook-actions.test.tsx`, `apps/dashboard/e2e/webhooks.spec.ts` | Inbound webhooks, per-event payload templating, delivery to queues or email, an SDK verification helper and the CLI's `quillet push --webhooks` are all out of scope by the design; `environment.deleted` is reserved until a route deletes an environment |
```

(The **API** column is the API plan's to set; if that plan left it `designed`, say so in the commit body rather than changing it here — this plan owns one column.)

`docs/superpowers/specs/2026-09-12-quillet-webhooks-design.md` — §10 is read once more against the screenshots and the suites. Where the built behaviour differs from a sentence, the difference is one of the rulings recorded in this plan's self-review below, and §10 gains that wording; anything else is a bug in the implementation and is fixed here, not in the spec.

- [ ] **Step 8: Everything green**

```bash
source ~/.nvm/nvm.sh && nvm use 26
npm run lint
npm test -w apps/dashboard
npm run build
docker compose up -d && lsof -ti tcp:3000 -ti tcp:5173 | xargs -r kill
npm run e2e -w apps/dashboard
```

Expected: lint clean (eslint and `format:check`), the dashboard suite green with the six new files in it, `npm run build` green (it type-checks `tsconfig.json` and `tsconfig.e2e.json` before Vite builds, so a type error in `e2e/` fails here), and the browser suite green on both projects.

- [ ] **Step 9: Commit**

```bash
git add -A
git commit -m "test(dashboard): prove the webhook loop in a browser, and record it

An owner makes a webhook pointing at an HTTP receiver the test process
opens, copies the secret, sends a test event, publishes a document and
watches the delivery arrive with a signature that verifies under the very
snippet the dashboard showed; the endpoint then answers 503 and the sheet
says so. Every new screen is photographed in each state it has at 1280
and 1024 and handed to axe, the README says what the tab does and which
file proves it, and the feature table's dashboard column is no longer a
promise."
```

---

## Self-review

**Spec §10 → task.** §10 preamble (Settings layout, the tab strip, the Keys role rule, the link offered on `canManage` and absent otherwise, the page reachable by address, a known non-owner answered on the page, four states, keyboard, axe) → T2 (link, route, panel, role state), T7 (axe at both widths, every state). §10.1: role state word for word → T2; header heading, sentence and "New webhook" → T2; populated (name as a button opening the sheet, URL in mono with `overflow-wrap: anywhere` and the full URL in `title`, event chips with the nine labels and "+N more" with the full list in the chip's `title`, environments as "All" or keys, a `Badge` with text *and* icon for "On"/"Off"/"Paused", "Delivered · 204 · 3 minutes ago" as relative time with the ISO instant in `title`, "Never", the paused reason in full with Resume) → T2 (`WebhookRow`, `statusOf`, `lastDeliveryLine`), T5 (the name button's sheet); row actions menu named "Actions for Marketing site" with its six items → T2 (`WebhookRowMenu`), wired in T3–T6; loading skeleton with `aria-busy` → T2; empty state → T2; error state with Retry → T2. §10.2 (one `Dialog`, "New webhook"/"Edit webhook", the `Form` primitive, `fields` placed under their field, `_form` as a banner inside the dialog; Name with its help; URL with its help, `inputmode`, `spellcheck`; the events `group` with one checkbox per subscribable type, each labelled with the chip text and described by its line, the reserved event's second sentence, the group carrying the `events` error; the environments `group` under "All environments", checked by default, clearing and disabling the rest, with its help; "Send deliveries" with its edit-only help; Cancel and Create webhook / Save changes, the submit disabled while an edit is not dirty; create success not closing the dialog) → T3. §10.3 (`SecretReveal` generalised to `{ secret }` plus its sentence, the `info` `Banner` with the webhook's own wording, the read-only `Input` with Copy announcing "Copied", the `<details>` "How to verify a delivery" open by default holding the view's `verifySnippet` in a `<pre>` with "Copy snippet", the line above it, one way out, `onOpenChange` ignored) → T4 (and T3 for the two-act dialog). §10.4 (the `ConfirmDialog` with its title, description, `confirmLabel`, `target`, not destructive; success becoming §10.3; a failure inside the dialog) → T4. §10.5 (from the row menu; the banner under the table with `role="status"`; "Sending a test event to Marketing site…" while pending with the menu item disabled and reading "Sending…"; "Delivered — Marketing site answered 204 in 143 ms."; "Failed — The endpoint answered 503." with "View deliveries" opening §10.6; the 422 and the 429 shown the same way; one banner at a time) → T5. §10.6 (the `Sheet` from the row's name or "View deliveries", its title and description; the Status select with its five options driving `?status=`; a row per delivery with the event chip, the status badge with its code, "Attempt 2 of 6", relative time with the ISO instant in `title`, "Next attempt in 5 minutes" for a waiting row, `lastError` in full under the row; each row a `<details>` whose body loads from `…/deliveries/:id` and shows Payload, Attempts and Response or "No response body."; Redeliver, the new row at the top and "Queued a new delivery."; "Load more" while `nextCursor`; loading, empty, filter-empty and error, and a row's own error with its own Retry) → T5. §10.7 (Turn off's `ConfirmDialog` word for word; Turn on and Resume needing no confirmation, both `PATCH { active: true }`, Resume announcing its sentence after the reason disappears; Delete's destructive dialog naming the subscription, with a failure inside it) → T2 (Resume) and T6. §10.8 (`state.webhooks`, `state.deliveries`, every route of §9 with the same refusals including the field sentences, the 20 cap, the role 403 and the test route's `ok`/`down` outcomes; `api/hooks/webhooks.ts` holding the ten named hooks, each invalidating what it changes) → T1. §9.1's views, §9.2's rules and sentences, §9.5's and §9.6's refusals → T1 (the double) and T3/T5 (where they surface). §4.3's snippet → T4 (shown from the view, never hard-coded). §11's "Dashboard unit" bullet → T2–T6; its "Dashboard e2e" bullet → T7. §16.1 → T7's flow test; §16.3's dashboard half (the pause shown with its reason, Resume and Redeliver) → T2, T5, T6, T7; §16.7 → T7.

**Rulings recorded here (the only places the built behaviour reads differently from a §10 sentence):**
1. §10.3 says the reveal's one button is "Done". It keeps the shipped label, **"I have copied the secret"** — one `SecretReveal` serves keys and webhooks, the keys screen and its tests have used that label since v1, and the longer label says what leaving means, which is the v1 §9.2 rule §10.3 is citing. The behaviour §10.3 actually turns on — no Escape, no overlay, no close button, one way out — is unchanged.
2. §10.5 puts the result banner "under the table". It is rendered directly after the header and above the table, so a screen reader meets the answer to the button it just pressed without walking the table first; the visual order is settled against the screenshots in Task 7.
3. The row menu's "Turn off"/"Turn on" is one item whose word depends on the row, rather than two items one of which would always be wrong. §10.1 lists it as `"Turn off"/"Turn on"`, which is what this is.
4. The dialog does **not** check the URL beyond "not empty" before sending it. The address rule depends on `WEBHOOK_ALLOW_HTTP` and on a DNS lookup (§7.2), neither of which a browser has; a client-side guess would refuse URLs the deployment accepts. The help text stays conservative and the API's 422 lands under the field, which is what §10.2 already says about `http://`.
5. A 422 keyed `events.0` or `envs.2` is folded onto the group it is about before it is placed: there is no input for an array element, and the group is the control the message describes (the same shape the keys form uses for `scopes`).
6. The msw double's deliveries page is **two** rather than the API's fifty, so three seeded rows exercise `nextCursor` without a fixture of fifty-one. `limit` is sent and ignored by the double; the API's own suite proves the real bound.
7. "Turn on" of a webhook that was never paused sets the same announcement Resume does. It is accurate — there may be nothing to redeliver, and the sentence points at the log either way — and splitting it is a one-line change recorded here if the screenshots read oddly.
8. The deliveries sheet keeps its status filter in component state rather than in the URL. The sheet is not a route, nothing links to a filtered log, and a search param on the settings route would outlive the sheet that owns it.
9. §10.5's success sentence names a duration ("…answered 204 in 143 ms.") that `DeliveryView` — the shape the test route answers with — does not carry; only `DeliveryDetailView.log[].durationMs` does (§9.1). The panel therefore reads the finished delivery once more through `deliveryQuery` and uses the API's own measurement, rather than timing its own round trip, which would be the attempt plus a hop of the browser's. If that second read fails, the sentence drops the clause and says "…answered 204." — it never guesses a number.

**Placeholder scan.** No "TBD", no "add validation", no "similar to Task N". Every user-visible string is written out, and every one of them is a sentence from §10 or an existing shared string named by its export. Every new symbol is named with its signature in the task that produces it. The **one** file more than one task writes is `src/components/settings/webhooks-panel.tsx`, and Task 2 says so in its own words, names which task adds which branch, and leaves an exact seam for them; Tasks 3–6 each say which lines they add. The two places a later task changes a line an earlier one wrote are named where they are written: Task 3 Step 3's `notice`/`snippet` pair (changed by Task 4 Step 4), and Task 2's `testing={false}` (given a real value by Task 5 Step 5). The one deliberately open instruction — Task 3 Step 2's note about how `Field` hands a checkbox its `id` — names the exact file to read and the exact alternative, and is to be settled by reading rather than guessing.

**Name consistency with the API plan.** `WebhookView`, `CreatedWebhookView`, `DeliveryView`, `DeliveryDetailView` and `DeliveryPage` are the API plan's Task 5 "Produces" names, spelled identically here and read from `components['schemas'][…]` by exactly those names. `verifySnippet` is the field that plan puts on every webhook view. `DeliveryPage` is `{ items, nextCursor }`, which is what `deliveriesQuery`'s `getNextPageParam` reads. The sentences this plan asserts on — `Could not save the webhook.`, `Could not send the test event.`, `Could not redeliver.`, `Could not list the deliveries.`, `No such webhook.`, `No such delivery.`, `A project may have at most 20 webhooks.`, `Turn the webhook on to send a test event.`, `Turn the webhook on to redeliver.`, `This project has no environment with that key.`, `This cursor is not one the API issued.`, `Choose at least one environment, or leave the list out for all of them.` — are the API plan's `COULD_NOT_SAVE_WEBHOOK`, `COULD_NOT_SEND_TEST`, `COULD_NOT_REDELIVER`, `COULD_NOT_LIST_DELIVERIES`, `NO_SUCH_WEBHOOK`, `NO_SUCH_DELIVERY`, `TOO_MANY_WEBHOOKS`, `TURN_ON_TO_TEST`, `TURN_ON_TO_REDELIVER`, `NO_SUCH_ENVIRONMENT`, `BAD_CURSOR` and `CHOOSE_AN_ENVIRONMENT`, value for value. The hook names are §10.8's, one for one: `useWebhooks`, `useWebhook`, `useCreateWebhook`, `useUpdateWebhook`, `useDeleteWebhook`, `useRotateSecret`, `useTestWebhook`, `useDeliveries`, `useDelivery`, `useRedeliver`. Within this plan: `WebhookAction` (T2) is what `WebhookRowMenu` (T2) emits and what T3–T6's branches switch on; `statusOf`/`lastDeliveryLine` (T2) are used by `WebhookRow` alone; `TestResult`/`testResultText` (T5) are produced by the panel and rendered by `WebhookTestBanner`; `deliveryStatusLabel` (T5) is what both the row badge and `STATUS_FILTERS` word a status with; `SecretReveal`'s `snippet` (T4) is consumed by `WebhookDialog` (T3) and `RotateSecretDialog` (T4); `startReceiver`/`verifyQuilletSignature`/`createWebhook` (T7) are used by `webhooks.spec.ts` and `component-states.spec.ts`.

## Not in this plan

- **The API half** — every route of §9, the outbox, the worker, the signing, the egress guard, the configuration and the chart: `2026-09-12-quillet-webhooks-api.md`, which must merge first. This plan reads `openapi.json`, regenerates `schema.d.ts` and stops if the views are not there.
- **`apps/dashboard/e2e/api.env`'s three `WEBHOOK_*` entries** — added by that plan's Task 7, because the API stops booting without the key the moment it merges. Task 7 Step 1 verifies them and writes them only if they are somehow absent.
- **Showing a webhook's secret after creation, or ever recovering one** — the API cannot (§7.1); rotating is the only way back, and the reveal's sentence says so.
- **Editing the retry schedule, the pause threshold, the log retention or the rate cap** — constants by design (§3.2, §6.4, §6.5, §7.3); there is nothing for a screen to change.
- **A dashboard view of `previousSecretExpiresAt`, the 24-hour overlap's clock** — §9.1 puts neither on the view; the rotate dialog's sentence is what says the overlap exists.
- **An events feed, a "resend everything since" button, or bulk redelivery** — §9.6 redelivers one row, and the sheet is where a person picks which.
- **`environment.deleted` ever arriving** — reserved in the catalogue until a route deletes an environment (§4.2); the checkbox is offered and says "Not sent yet".
- **The CLI's `quillet push --webhooks`** — deferred by the user (§13).
- **A delivery double that actually signs, retries or runs a worker** — the msw double answers shapes; the API's own suite proves the loop, and `e2e/webhooks.spec.ts` proves it through a real browser and a real receiver.

## Definition of done

`npm test -w apps/dashboard`, `npm run lint`, `npm run build` and `npm run e2e -w apps/dashboard` (both projects) green; axe clean at 1280 and 1024 on the Webhooks tab in both themes and on every state in `component-states.spec.ts`; screenshots reviewed against §10 in every state; `README.md`'s dashboard section and Browser verification table updated; `docs/feature-status.md`'s Webhooks row reading `implemented` in the Dashboard column with the six suites as its evidence; spec §10 confirmed against the built screens with the nine rulings above as the only differences; branch `feat/webhooks-dashboard` merged locally when the final review is clean.
