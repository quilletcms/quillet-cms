import { createHmac, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import {
  expect,
  test as base,
  type APIRequestContext,
  type Locator,
  type Page,
  type Route,
} from '@playwright/test'
import { API_ORIGIN } from './origin'

/**
 * Where `shot` writes. Gitignored: a screenshot is the evidence a run produced,
 * not a fixture anything is compared against — spec §9.5 asks for the states to
 * be *looked at*, and a committed baseline would only turn that into a diff
 * nobody reads.
 */
const SCREENSHOTS = path.resolve(import.meta.dirname, '../screenshots')

/**
 * How long a stalled request is held once its loading state is on screen. Two
 * seconds rather than the 800 ms it was: that was counted from the request,
 * and a dev server still compiling the route on a machine with four other
 * workers ate the whole of it before the shot was taken.
 */
const STALL_MS = 2_000

/** Every seeded account's password. Twelve characters is the API's floor. */
export const PASSWORD = 'correct horse battery staple'

/** What the API answers a route the suite deliberately broke. */
export const SERVER_ERROR = { error: 'internal', message: 'Something went wrong.' }

// One per worker process, so two workers cannot mint the same email or slug —
// `Date.now()` alone collides constantly when four workers start together.
const RUN = Math.random().toString(36).slice(2, 8)
let sequence = 0

/** A token no other call, in any worker, will produce. */
export function unique(): string {
  sequence += 1
  return `${Date.now().toString(36)}${RUN}${sequence}`
}

/** What the API said, for an assertion message worth reading. */
async function detail(label: string, response: { status(): number; text(): Promise<string> }) {
  return `${label} answered ${response.status()}: ${await response.text()}`
}

/**
 * A fresh account, registered through the API.
 *
 * The suite's own flow test registers through the form — that is what it is
 * for. Everywhere else an account is scaffolding, and forty tests each filling
 * in a sign-up page would be forty minutes spent proving the same thing once.
 */
export async function registerAccount(
  request: APIRequestContext,
  name = 'Ada Lovelace',
): Promise<string> {
  const email = `e2e+${unique()}@example.com`
  const response = await request.post('/api/v1/auth/register', {
    data: { email, password: PASSWORD, name },
  })
  expect(response.ok(), await detail('register', response)).toBe(true)
  return email
}

/**
 * Signs in, on whatever context is passed.
 *
 * `page.request` shares the page's cookie jar, so signing in through it leaves
 * the session cookie exactly where a form submission would have — which is what
 * lets a test arrive on a signed-in screen in one request.
 */
export async function signIn(request: APIRequestContext, email: string): Promise<void> {
  const response = await request.post('/api/v1/auth/login', {
    data: { email, password: PASSWORD },
  })
  expect(response.ok(), await detail('login', response)).toBe(true)
}

export interface ProjectSeed {
  slug: string
  name: string
  defaultLocale: string
  locales: string[]
}

export async function createProject(
  request: APIRequestContext,
  seed: Partial<ProjectSeed> & { slug: string },
): Promise<string> {
  const response = await request.post('/api/v1/projects', {
    data: {
      slug: seed.slug,
      name: seed.name ?? 'Acme',
      defaultLocale: seed.defaultLocale ?? 'en-US',
      locales: seed.locales ?? ['en-US', 'de-DE'],
    },
  })
  expect(response.ok(), await detail(`create ${seed.slug}`, response)).toBe(true)
  return seed.slug
}

export interface DocumentSeed {
  slug: string
  env?: string
  key: string
  locale?: string
  type: 'json' | 'md' | 'text'
  content: unknown
  title?: string | null
  message?: string | null
}

/**
 * Writes one document. The key is a slash path and stays one: encoding it would
 * address a document called `landing%2Fhero`, which is a 404.
 */
export async function putDocument(request: APIRequestContext, seed: DocumentSeed): Promise<void> {
  const { slug, env = 'prod', key, locale = 'en-US', type, content, title, message } = seed
  const response = await request.put(
    `/api/v1/projects/${slug}/envs/${env}/documents/${key}?locale=${locale}`,
    { data: { type, content, ...(title ? { title } : {}), ...(message ? { message } : {}) } },
  )
  expect(response.ok(), await detail(`put ${key}`, response)).toBe(true)
}

export async function publishDocuments(
  request: APIRequestContext,
  slug: string,
  documents: { key: string; locale: string }[],
  env = 'prod',
): Promise<void> {
  const response = await request.post(`/api/v1/projects/${slug}/envs/${env}/publish`, {
    data: { documents },
  })
  expect(response.ok(), await detail('publish', response)).toBe(true)
}

export async function createEnvironment(
  request: APIRequestContext,
  slug: string,
  key: string,
  name: string,
): Promise<void> {
  const response = await request.post(`/api/v1/projects/${slug}/environments`, {
    data: { key, name },
  })
  expect(response.ok(), await detail(`environment ${key}`, response)).toBe(true)
}

export async function addMember(
  request: APIRequestContext,
  slug: string,
  email: string,
  role: 'viewer' | 'editor' | 'owner',
): Promise<void> {
  const response = await request.post(`/api/v1/projects/${slug}/members`, {
    data: { email, role },
  })
  expect(response.ok(), await detail(`member ${email}`, response)).toBe(true)
}

/**
 * Uploads one file into a project, from `e2e/fixtures/`.
 *
 * Through the API rather than the browser for the reason every other seeder
 * is: the chooser and the drop are what `media.spec.ts` is about, and a screen
 * that needs a file on it should not have to upload one first.
 */
export async function uploadAsset(
  request: APIRequestContext,
  slug: string,
  name: string,
  // The two text parts a seeded file ever needs to differ in: a Markdown body
  // writes the file's own `alt` into the `![…]` it inserts, and a private file
  // is the one the picker has to list and refuse.
  options: { alt?: string; visibility?: 'public' | 'private' } = {},
): Promise<string> {
  const response = await request.post(`/api/v1/projects/${slug}/assets`, {
    multipart: {
      file: {
        name,
        // Declared as bytes: the API sniffs, and a fixture that announced its
        // own type would be proving the declaration instead.
        mimeType: 'application/octet-stream',
        buffer: await readFile(path.resolve(import.meta.dirname, 'fixtures', name)),
      },
      ...(options.alt === undefined ? {} : { alt: options.alt }),
      ...(options.visibility === undefined ? {} : { visibility: options.visibility }),
    },
  })
  expect(response.ok(), await detail(`upload ${name}`, response)).toBe(true)
  return ((await response.json()) as { id: string }).id
}

export async function mintKey(
  request: APIRequestContext,
  slug: string,
  body: Record<string, unknown>,
): Promise<void> {
  const response = await request.post(`/api/v1/projects/${slug}/keys`, { data: body })
  expect(response.ok(), await detail('mint key', response)).toBe(true)
}

/** A delivery key, as the one request that ever carries a secret answers it. */
export interface DeliveryKey {
  keyId: string
  secret: string
}

/**
 * Mints a delivery key and keeps the secret, which `mintKey` deliberately drops.
 *
 * Two helpers rather than one with a return value nobody reads: every existing
 * caller wants a key in the listing and nothing else, and the two specs that
 * read a document back the way a website would want the one thing the API says
 * exactly once.
 */
export async function createDeliveryKey(
  request: APIRequestContext,
  slug: string,
  env = 'prod',
): Promise<DeliveryKey> {
  const response = await request.post(`/api/v1/projects/${slug}/keys`, {
    data: { name: 'Website', kind: 'delivery', scopes: ['content:read'], env },
  })
  expect(response.ok(), await detail('mint delivery key', response)).toBe(true)
  const minted = (await response.json()) as DeliveryKey
  return { keyId: minted.keyId, secret: minted.secret }
}

/** What `/d/v1` answers for one document, in the shape an assertion reads. */
export interface Delivered {
  key: string
  locale: string
  content: Record<string, unknown>
  _meta: {
    resolvedLocale: string
    fallbackLocale: string | null
    fallbacks: string[]
    refs: { path: string; key: string }[]
    assets: { path: string; id: string }[]
  }
}

/**
 * One published document, read the way a website reads it.
 *
 * Against the API's own origin rather than through Vite's proxy, because that
 * is the address a site is given — and `flow.spec.ts` has read it that way
 * since the day the delivery API landed. Basic auth over the key's two halves,
 * which is the whole of the delivery protocol.
 */
export async function readDelivery(
  request: APIRequestContext,
  key: DeliveryKey,
  slug: string,
  documentKey: string,
  locale?: string,
  env = 'prod',
): Promise<Delivered> {
  const query = locale === undefined ? '' : `?locale=${locale}`
  const credentials = Buffer.from(`${key.keyId}:${key.secret}`).toString('base64')
  const response = await request.get(
    `${API_ORIGIN}/d/v1/${slug}/${env}/content/${documentKey}${query}`,
    { headers: { authorization: `Basic ${credentials}` } },
  )
  expect(response.status(), await detail(`deliver ${documentKey}`, response)).toBe(200)
  return (await response.json()) as Delivered
}

/** What `/d/v1/…/lake/:name` answers, in the shape an assertion reads. */
export interface DeliveredLake {
  name: string
  locale: string
  fields: Record<string, unknown>
  _meta: {
    version: number
    fields: Record<string, { key: string; locale?: string; missing?: true }>
  }
}

/**
 * One published data lake, read the way a website reads it — `readDelivery`'s
 * address, credentials and expectation, for the lake route.
 */
export async function readLake(
  request: APIRequestContext,
  key: DeliveryKey,
  slug: string,
  name: string,
  locale?: string,
  env = 'prod',
): Promise<DeliveredLake> {
  const query = locale === undefined ? '' : `?locale=${locale}`
  const credentials = Buffer.from(`${key.keyId}:${key.secret}`).toString('base64')
  const response = await request.get(`${API_ORIGIN}/d/v1/${slug}/${env}/lake/${name}${query}`, {
    headers: { authorization: `Basic ${credentials}` },
  })
  expect(response.status(), await detail(`deliver lake ${name}`, response)).toBe(200)
  return (await response.json()) as DeliveredLake
}

/** One request a webhook receiver took, as the assertions here read it. */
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
  /**
   * What the next request is answered with; 204 and nothing else until a test
   * says otherwise. The body is what the delivery log's "Response" section
   * shows, so a screen that has to photograph one needs a receiver that sends
   * one.
   */
  answer: (status: number, body?: string) => void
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
  let answerBody: string | undefined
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
      if (answerBody === undefined) response.writeHead(status).end()
      else response.writeHead(status, { 'content-type': 'text/plain' }).end(answerBody)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    received,
    answer: (next, body) => {
      status = next
      answerBody = body
    },
    // Sockets the API's `undici.Agent` is keeping alive would otherwise hold
    // `close` open until they time out, and the test has already finished with
    // them by the time it asks.
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

/**
 * The §4.3 verification, as a consumer writes it — which is the point of
 * running it here: the suite proves the header the API sent verifies under the
 * code the dashboard showed.
 */
export function verifyQuilletSignature(rawBody: string, header: string, secret: string): boolean {
  const parts = Object.fromEntries(
    header.split(',').map((p) => p.split('=', 2) as [string, string]),
  )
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

/** Points an environment at a preview URL, as an owner. */
export async function setPreviewUrl(
  request: APIRequestContext,
  { slug, env, previewUrl }: { slug: string; env: string; previewUrl: string | null },
): Promise<void> {
  const response = await request.patch(`/api/v1/projects/${slug}/environments/${env}`, {
    data: { previewUrl },
  })
  expect(response.ok(), await detail('PATCH environment', response)).toBe(true)
}

/** A webhook seeded through the API, for a screen that needs one without making it. */
export async function createWebhook(
  request: APIRequestContext,
  slug: string,
  body: { name: string; url: string; events: string[]; envs?: string[] | null; active?: boolean },
): Promise<{ id: string; secret: string }> {
  const response = await request.post(`/api/v1/projects/${slug}/webhooks`, { data: body })
  expect(response.ok(), await detail('create webhook', response)).toBe(true)
  return (await response.json()) as { id: string; secret: string }
}

/**
 * Sends this webhook a `ping` and waits for the API to finish delivering it.
 *
 * The test route answers when the attempt is over (§9.5), so a screen seeded
 * this way has a real last-delivery line and a real row in its log — the
 * receiver's answer, the code, the duration and the response excerpt included.
 */
export async function sendTestEvent(
  request: APIRequestContext,
  slug: string,
  id: string,
): Promise<void> {
  const response = await request.post(`/api/v1/projects/${slug}/webhooks/${id}/test`)
  expect(response.ok(), await detail('test event', response)).toBe(true)
}

/**
 * A screenshot, named for the screen, its state and the width it was taken at —
 * which is what the Playwright project is called, so the two can never disagree.
 */
export async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({
    path: path.join(SCREENSHOTS, `${name}-${base.info().project.name}.png`),
    animations: 'disabled',
  })
}

/**
 * No horizontal scrollbar, which is the failure 1024 px has and 1280 px does
 * not: a fixed left panel beside content that will not shrink.
 *
 * And, inside the project shell, no vertical one either: there the content
 * area is the only thing that scrolls (`AppShell`), and a page that scrolls
 * as a whole is a panel and a Save button that have left the screen. The
 * pages drawn without the shell — sign-in, the project list, Account, the
 * create-project form — scroll the ordinary way and are only held to the
 * first rule.
 *
 * The shell is told by its section tabs rather than by `main#content`: the
 * pages around it have a `main#content` of their own since the redesign
 * (`AppFrame`), and the skip link's target is no longer a sign of the shell.
 */
export async function expectToFit(page: Page): Promise<void> {
  const { sideways, down, shell } = await page.evaluate(() => ({
    sideways: document.documentElement.scrollWidth > window.innerWidth,
    down: document.documentElement.scrollHeight > window.innerHeight,
    shell: document.querySelector('nav[aria-label="Project sections"]') !== null,
  }))
  expect(sideways, 'the page scrolls sideways at this width').toBe(false)
  if (shell) expect(down, 'the shell scrolls as a whole rather than its content area').toBe(false)
}

/**
 * The same question as `expectToFit`, asked only where it can fail.
 *
 * 1024 px is the width the fixed left panel and a table can push each other out
 * of; at 1280 there is room for both and the assertion would prove nothing —
 * so it is made against the narrow project and skipped in the wide one. Here
 * rather than in a spec file because three of them want it. `phone` asks the
 * same of 390 px as well (`expectToFitOnPhone`).
 */
export async function expectFitsWhenNarrow(
  page: Page,
  { phone = false }: { phone?: boolean } = {},
): Promise<void> {
  if (base.info().project.name !== 'narrow') return
  await expectToFit(page)
  if (phone) await expectToFitOnPhone(page)
}

/** The phone the redesign is drawn for (dashboard redesign §3.6, §8). */
const PHONE = { width: 390, height: 844 }

/**
 * No horizontal scrollbar at 390 px either (dashboard redesign §8), asked of
 * the three screens a phone is most likely to open: the content index, an
 * editor and Settings.
 *
 * In the narrow project only, and on the page the test already built, rather
 * than as a third Playwright project: three screens do not justify running the
 * whole suite a third time, and the state worth measuring is the populated one
 * a test has just waited for. The window is put back afterwards so whatever
 * the test does next happens at the width it was written for.
 *
 * Sideways only, which is what §8 asks of a phone: the shell's other rule, that
 * only the content area scrolls, is the same layout at every width and is
 * already held at 1024 px. But of the content area as well as the page: the
 * shell's grid caps its one column at the window, so a page too wide for a
 * phone scrolls sideways inside `main` and never widens the document — a
 * check of the document alone could not fail there.
 *
 * The panel leaving is what says the phone layout has rendered: below 1024 px
 * it is a re-render through a media query and not merely a reflow, and
 * measuring before it would measure the desktop layout squeezed. Its coming
 * back is waited for in the same way, so the test goes on with the layout it
 * was written against.
 */
async function expectToFitOnPhone(page: Page): Promise<void> {
  const before = page.viewportSize()
  const panel = page.getByRole('complementary', { name: 'Project' })
  const panels = await panel.count()
  await page.setViewportSize(PHONE)
  try {
    await expect(panel).toHaveCount(0)
    const { sideways, inside } = await page.evaluate(() => {
      const content = document.getElementById('content')
      return {
        sideways: document.documentElement.scrollWidth > window.innerWidth,
        inside: content !== null && content.scrollWidth > content.clientWidth,
      }
    })
    expect(sideways, 'the page scrolls sideways at 390 px').toBe(false)
    expect(inside, 'the content area scrolls sideways at 390 px').toBe(false)
  } finally {
    if (before) await page.setViewportSize(before)
  }
  await expect(panel).toHaveCount(panels)
}

/**
 * Waits for everything inside an element to stop moving.
 *
 * Radix fades a dialog and its overlay in, and axe reads *computed* colour: an
 * audit that lands mid-fade measures settled text half-blended into whatever is
 * behind it and reports a contrast failure nobody can see, let alone fix.
 * `shot` sidesteps the same problem with `animations: 'disabled'`; an audit has
 * to wait for the animation instead of suppressing it.
 *
 * Only the animations that end are waited for. A skeleton pulses for as long as
 * it is on screen, and `finished` on a loop is a promise that never settles —
 * which is a hung test rather than a slow one. A cap on top of that, because
 * the point is to stop auditing a moving target and not to prove anything about
 * how long a transition takes.
 */
export async function settle(locator: Locator): Promise<void> {
  await locator.evaluate(async (element) => {
    const ending = () =>
      element.getAnimations({ subtree: true }).filter((animation) => {
        const timing = animation.effect?.getComputedTiming()
        return timing !== undefined && Number.isFinite(timing.endTime ?? Infinity)
      })
    // A cancelled animation rejects `finished` — and is just as still as one
    // that ran out, which is all this is waiting for. Twice, because a
    // cancelled transition is usually cancelled by the one replacing it.
    const still = (animations: Animation[]) =>
      Promise.race([
        Promise.all(animations.map((animation) => animation.finished.catch(() => undefined))),
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ])
    await still(ending())
    await still(ending())
  })
}

/**
 * The same question as `expectToFit`, asked of one box.
 *
 * A dialog, a sheet or a popup is laid out *over* the page rather than in it:
 * it can have its right edge off screen while `document.documentElement` is
 * exactly as wide as the window, so the page-level check passes and the thing
 * somebody is actually reading is the thing that does not fit. Both ways: a
 * tall dialog is meant to scroll inside itself, and one that is instead taller
 * than the window is fixed in place with its buttons past an edge nothing can
 * scroll to.
 */
export async function expectBoxToFit(page: Page, locator: Locator): Promise<void> {
  const box = await locator.boundingBox()
  expect(box, 'the element is not on screen at all').not.toBeNull()
  const { width = 0, height = 0 } = page.viewportSize() ?? {}
  // A pixel of tolerance: a border on a fractional device pixel rounds
  // outwards, and half a pixel over is not a layout anybody can see.
  expect(
    box !== null && box.x >= -1 && box.x + box.width <= width + 1,
    `the box spans ${box?.x}…${(box?.x ?? 0) + (box?.width ?? 0)} in a ${width}px window`,
  ).toBe(true)
  expect(
    box !== null && box.y >= -1 && box.y + box.height <= height + 1,
    `the box spans ${box?.y}…${(box?.y ?? 0) + (box?.height ?? 0)} in a ${height}px window`,
  ).toBe(true)
}

/** Matches one exact pathname, so `/projects` never catches `/projects/acme`. */
export function pathIs(pathname: string): (url: URL) => boolean {
  return (url) => url.pathname === pathname
}

/**
 * Holds a request open long enough to photograph the wait.
 *
 * Delayed rather than never answered: a route that hangs forever leaves the
 * page in a state the application would never reach on its own, and the
 * screenshot has to be of a screen that is genuinely still loading.
 *
 * `loading` is the state the caller is about to photograph. The hold is
 * counted from the moment it is on screen rather than from the request, so
 * whatever the page spends getting there — a route still compiling, a slow
 * worker — is not taken out of the time the shot has. A caller that only wants
 * the state and not a picture of it leaves it out and gets the plain delay.
 *
 * Per request, not per call: a second request to the same URL after the state
 * has gone waits out `ms` for a locator that will not show and then holds for
 * `ms` again. Bounded and swallowed, so slower rather than wrong — and no
 * caller re-requests within a test today.
 */
export async function stall(
  page: Page,
  match: (url: URL) => boolean,
  { ms = STALL_MS, loading }: { ms?: number; loading?: Locator } = {},
): Promise<void> {
  await page.route(match, async (route: Route) => {
    // Bounded, and never a failure of its own: a state that did not show up
    // is the caller's assertion to fail, in its own words.
    if (loading) await loading.waitFor({ state: 'visible', timeout: ms }).catch(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, ms))
    await route.continue()
  })
}

/** Answers a request with the API's own failure envelope, as a 500. */
export async function serverError(page: Page, match: (url: URL) => boolean): Promise<void> {
  await page.route(match, (route: Route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify(SERVER_ERROR),
    }),
  )
}

/** Answers a request with a body of our choosing, 200. */
export async function respondWith(
  page: Page,
  match: (url: URL) => boolean,
  body: unknown,
): Promise<void> {
  await page.route(match, (route: Route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

/**
 * Replaces the body of a CodeMirror editor by typing it.
 *
 * By typing rather than by setting a value, because CodeMirror's document is
 * not the DOM's: assigning to the element changes what is on screen and not
 * what the editor thinks it holds. Typing goes through the same path a person's
 * keystrokes do — auto-closing brackets included, which is why the result is
 * read back and asserted rather than assumed.
 */
export async function typeIntoEditor(page: Page, text: string): Promise<void> {
  const editor = page.getByRole('textbox', { name: 'Document content' })
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Delete')
  await page.keyboard.type(text)
  await expect(editor).toHaveText(text)
}

/**
 * The same, for the builder's JSON tab, which names its editor differently.
 *
 * A second function rather than a parameter on the one above, because the two
 * are about two different things — a document's body and a component's schema —
 * and the name of the control is the only place that difference is visible.
 */
export async function typeIntoComponent(page: Page, text: string): Promise<void> {
  const editor = page.getByRole('textbox', { name: 'Component' })
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  // Deleted first: with a selection in hand, typing `{` *wraps* the selection
  // rather than replacing it, which is CodeMirror's bracket-closing being
  // helpful at exactly the wrong moment.
  await page.keyboard.press('Delete')
  await page.keyboard.type(text)
}

/**
 * Presses Tab until `matches` says the right thing has focus, and answers with
 * how many presses it took.
 *
 * A count rather than a fixed number of presses: the assertion worth making is
 * that a control is *reachable* by keyboard from where the person is, and
 * hard-coding seven Tabs would break on every layout change without ever having
 * said anything about accessibility.
 */
export async function tabUntil(
  page: Page,
  matches: (active: ActiveElement) => boolean,
  limit = 30,
): Promise<number> {
  for (let presses = 1; presses <= limit; presses += 1) {
    await page.keyboard.press('Tab')
    if (matches(await activeElement(page))) return presses
  }
  throw new Error(`Nothing matching took focus within ${limit} tabs`)
}

/** What has focus, in the terms an assertion about focus wants to be written in. */
export interface ActiveElement {
  role: string | null
  name: string | null
  tag: string
  text: string
  /**
   * Which section's tree it is inside, by that tree's own name, or `null`.
   *
   * The name rather than a flag, because the left panel holds several: Tab leaving
   * Documents lands in Component instances, which is still "inside a tree" and
   * is exactly the thing a single flag could not tell apart.
   */
  inTree: string | null
  /** Whether it is inside the content landmark — where a skip link has to land. */
  inMain: boolean
  /**
   * Whether it is one of a row's own controls — the menu, or the hidden
   * buttons F2 and Delete reach — which Tab must skip.
   */
  isRowAction: boolean
}

export async function activeElement(page: Page): Promise<ActiveElement> {
  return page.evaluate(() => {
    const active = document.activeElement
    return {
      role: active?.getAttribute('role') ?? null,
      name: active?.getAttribute('aria-label') ?? (active?.textContent?.trim() || null),
      tag: active?.tagName.toLowerCase() ?? 'none',
      text: active?.textContent?.trim() ?? '',
      inTree: active?.closest('[role="tree"]')?.getAttribute('aria-label') ?? null,
      inMain: active?.closest('main') != null,
      isRowAction: active?.hasAttribute('data-row-action') ?? false,
    }
  })
}

/**
 * Opens the menu on the tree row called `name`, the way a pointer does: the
 * trigger is drawn on hover, so the row is hovered first.
 */
export async function openRowMenu(
  page: Page,
  name: string,
  section: 'Documents' | 'Component instances' | 'Schemas' = 'Documents',
): Promise<Locator> {
  // Scoped: two documents can share a leaf name across kinds, and the Schemas
  // section is on screen whatever folder you are standing in.
  const tree = page.getByRole('tree', { name: section })
  await tree.getByRole('treeitem', { name, exact: true }).hover()
  await tree.getByRole('button', { name: `Actions for ${name}` }).click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  return menu
}

/**
 * Opens a component in the builder and waits for the field list.
 *
 * The list rather than the heading: the builder's own panel waits for the
 * environment's component listing before it draws anything (the pickers need
 * it to say what a field may point at), and a heading is on screen a round
 * trip before any of it.
 */
export async function openComponent(page: Page, slug: string, name: string): Promise<void> {
  await page.goto(`/p/${slug}/components/${name}`)
  await expect(page.getByRole('list', { name: 'Fields' })).toBeVisible()
}

/**
 * Takes the components library's door to a new component: the New menu, then
 * the kind. A menu since `1897737`, because Component and Page open the same
 * builder route and differ only in the seed (`?kind=page`).
 */
export async function chooseNewComponent(
  page: Page,
  kind: 'Component' | 'Page' = 'Component',
): Promise<void> {
  await page.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: kind, exact: true }).click()
}

/**
 * One row of the builder's field list, by the field's name.
 *
 * The row names itself `<name>, <type>` (`builder/field-row.tsx`), so the
 * anchor is what tells `label` from `labelled` and from a row whose *type* is
 * the word being matched.
 */
export function fieldRow(page: Page, name: string): Locator {
  return page.getByRole('listitem', { name: new RegExp(`^${name}, `) })
}

/**
 * Appends a block of the named kind to a block list and waits for its fieldset.
 *
 * The count first, because a block names itself "Hero, block 2 of 3" — the
 * total moves as the list grows, so the only stable half of the name is the
 * position, and the position is whatever was there plus one.
 */
export async function addBlock(page: Page, kind: string): Promise<Locator> {
  const blocks = page.getByRole('group', { name: /, block \d+ of \d+$/ })
  const before = await blocks.count()
  await page.getByRole('button', { name: 'Add block' }).click()
  await page.getByRole('menuitem', { name: kind, exact: true }).click()
  const block = page.getByRole('group', { name: new RegExp(`^${kind}, block ${before + 1} of `) })
  await expect(block).toBeVisible()
  return block
}

/**
 * Waits for the document editor's status pill to say Published and, when a
 * version is given, reads it back from the pill's tooltip (dashboard redesign
 * §5.3: the version moved off the bar and into the tooltip).
 *
 * Focused rather than hovered: the pill is a tab stop so the version is
 * reachable without a pointer, and focus opens the tooltip in every project,
 * the touch-emulating narrow one included. Blurred afterwards so the tooltip
 * does not sit over whatever the test does next.
 */
export async function expectPublished(page: Page, version?: number): Promise<void> {
  await expectStatus(page, 'Published', version === undefined ? undefined : `Version ${version}`)
}

/**
 * The same pill, for any of its three words — the editor's and the builder's
 * (dashboard redesign §5.3, §5.5) — and, when given, what its tooltip says:
 * `Version 4`, or `Version 4 · version 3 is published` once it has changed.
 */
export async function expectStatus(
  page: Page,
  status: 'Draft' | 'Published' | 'Changed since published',
  tooltip?: string,
): Promise<void> {
  const word = page.getByText(status, { exact: true })
  await expect(word).toBeVisible()
  if (tooltip === undefined) return
  const pill = page.locator('[tabindex="0"]', { has: word })
  await pill.focus()
  await expect(page.getByRole('tooltip')).toHaveText(tooltip)
  await pill.blur()
}

/** The two projects and two people every state and accessibility test reads. */
export interface Seed {
  /** Owns both projects below. */
  owner: string
  /** An editor on `full` — the person the owner-only screens have to refuse. */
  editor: string
  /** A project with something on every screen. */
  full: string
  /** A project created a moment ago and never touched. */
  empty: string
}

/**
 * The suite's `test`, with the seeded stack behind it.
 *
 * Worker-scoped rather than per-test: registering is deliberately expensive on
 * the API's side — argon2 is the point — so fifty tests each creating their own
 * project would spend most of a run hashing passwords. Nothing below is ever
 * written to by a test, so one copy per worker is safe as well as fast.
 *
 * Lazy, too: `flow.spec.ts` asks for no `seed` and none is built for it. The
 * flow test's whole purpose is to create this data through the browser.
 */
export const test = base.extend<object, { seed: Seed }>({
  seed: [
    async ({ playwright }, use, workerInfo) => {
      // The project's own `baseURL`, so the seed is written to whatever the
      // tests are pointed at and the address lives in one place.
      const baseURL = workerInfo.project.use.baseURL
      if (!baseURL) throw new Error('The Playwright project declares no baseURL to seed against.')
      const request = await playwright.request.newContext({ baseURL })
      const owner = await registerAccount(request, 'Ada Lovelace')
      const editor = await registerAccount(request, 'Grace Hopper')
      await signIn(request, owner)

      const token = unique()
      const full = await createProject(request, { slug: `demo-${token}`, name: 'Demo' })
      const empty = await createProject(request, { slug: `blank-${token}`, name: 'Blank' })

      // A document with a history: two saves, so the version list has two rows
      // and one of them is the published one.
      await putDocument(request, {
        slug: full,
        key: 'landing/hero',
        type: 'json',
        content: { title: 'Hello', cta: 'Go' },
        title: 'Hero',
      })
      await putDocument(request, {
        slug: full,
        key: 'landing/hero',
        type: 'json',
        content: { title: 'Hello there', cta: 'Go' },
        title: 'Hero',
        message: 'Reworded the headline',
      })
      await publishDocuments(request, full, [{ key: 'landing/hero', locale: 'en-US' }])

      // A component, published once and edited since: the library needs a
      // row with a live version *and* a draft above it. Permissive on purpose
      // — it describes `landing/hero` as it already is, so a spec that binds
      // the folder to it (`bindLandingSchema` in `seeders.ts`) does not make
      // the seeded content invalid. Nothing here binds it: a folder default
      // changes what every document under it is, and the specs that are about
      // that opt in on a project of their own.
      await putDocument(request, {
        slug: full,
        key: '_schemas/hero',
        type: 'json',
        content: {
          type: 'object',
          properties: { title: { type: 'string' }, cta: { type: 'string' } },
          required: ['title'],
        },
      })
      await publishDocuments(request, full, [{ key: '_schemas/hero', locale: 'en-US' }])
      await putDocument(request, {
        slug: full,
        key: '_schemas/hero',
        type: 'json',
        content: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            subtitle: { type: 'string' },
            cta: { type: 'string' },
          },
          required: ['title'],
        },
        message: 'Added a subtitle',
      })
      // A draft nobody has published and nothing is bound to: the other half of
      // every column on that screen.
      await putDocument(request, {
        slug: full,
        key: '_schemas/cta',
        type: 'json',
        content: {
          type: 'object',
          properties: { label: { type: 'string' } },
          required: ['label'],
        },
      })
      await putDocument(request, {
        slug: full,
        key: 'guides/intro',
        type: 'md',
        content: '# Introduction\n\nWelcome to the handbook.',
        title: 'Introduction',
      })
      await putDocument(request, {
        slug: full,
        key: 'notes/plain',
        type: 'text',
        content: 'Just words, and no markup at all.',
        title: 'A note',
      })
      // At the root, so a keyboard walk through the tree has a document to open
      // without first having to open a folder.
      await putDocument(request, {
        slug: full,
        key: 'readme',
        type: 'md',
        content: '# Read me first',
        title: 'Read me',
      })

      // The three documents nobody has written anything into yet: an editor's
      // empty state is a real document with an empty body.
      await putDocument(request, { slug: full, key: 'blank/structured', type: 'json', content: {} })
      await putDocument(request, { slug: full, key: 'blank/prose', type: 'md', content: '' })
      await putDocument(request, { slug: full, key: 'blank/words', type: 'text', content: '' })

      await createEnvironment(request, full, 'staging', 'Staging')
      await addMember(request, full, editor, 'editor')
      await mintKey(request, full, {
        name: 'Website',
        kind: 'delivery',
        scopes: ['content:read'],
        env: 'prod',
      })
      await mintKey(request, full, {
        name: 'CI',
        kind: 'cli',
        scopes: ['content:read', 'content:write', 'content:publish'],
      })

      // One file, so the Media page in the accessibility walk is the populated
      // one: an empty state is furniture every screen in the dashboard shares,
      // and the tiles, the usage line and the filter row are what this section
      // added. Nothing writes to it, like everything else in this seed.
      await uploadAsset(request, full, 'one.png')

      // One subscription, so the Webhooks tab in the accessibility walk is the
      // populated one: a table with chips, a status badge and a row menu is
      // the half of that screen an empty project would never reach.
      //
      // Last, and deliberately: the outbox is written when an event happens,
      // so a webhook created after this project's publishes matches none of
      // them and the worker has nothing to deliver to a port nobody is
      // listening on. A loopback literal rather than a hostname because the
      // API resolves a *name* before it saves one (§7.2) and no test in this
      // suite may depend on DNS.
      //
      // `active: false` for the same reason, one step further: "created after
      // the publishes" is a fact about the order of this seed, not a rule, and
      // any test that later publishes into this project would hand the worker
      // a delivery to a dead port — six failures, a minute apart, and on a
      // long enough suite the twenty that pause the subscription (§6.5) and
      // change the row every screen here photographs. An inactive
      // subscription has nothing written for it at all, so the tab is the
      // populated one it was seeded to be and stays that way.
      await createWebhook(request, full, {
        name: 'Marketing site',
        url: 'http://127.0.0.1:4321/api/quillet/webhooks/incoming',
        events: ['content.published', 'content.unpublished'],
        envs: ['prod'],
        active: false,
      })

      await use({ owner, editor, full, empty })
      await request.dispose()
    },
    { scope: 'worker' },
  ],
})

export { expect }
