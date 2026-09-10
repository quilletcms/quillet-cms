import { http, HttpResponse, type RequestHandler } from 'msw'
import { decodeKey } from '@/api/encode'
import {
  fx,
  hash,
  type DocumentPage,
  type DocumentView,
  type EnvironmentView,
  type KeyView,
  type MemberView,
  type MintedKeyView,
  type ProjectView,
  type PublishResponse,
  type PublishResult,
  type UserView,
  type VersionView,
} from './fixtures'
import { documentId, state, type DocumentId, type Role } from './state'

/** The one password `POST /auth/login` accepts. */
export const PASSWORD = 'correct horse battery'

const RANK: Record<Role, number> = { viewer: 0, editor: 1, owner: 2 }

/** The reserved final segment that holds a folder's settings, as the API spells it. */
const INDEX_KEY = /(^|\/)_index$/

/** The API's own sentences, so a test asserting on one asserts on the real text. */
const NOT_SIGNED_IN = 'Sign in to continue.'
const BAD_CREDENTIALS = 'That email and password do not match.'
const NO_SUCH_PROJECT = 'No such project.'
const NO_SUCH_DOCUMENT = 'No such document.'
const NO_SUCH_KEY = 'No such API key.'
const LAST_OWNER = 'A project must keep at least one owner. Add another owner first.'
const COULD_NOT_CHANGE_MEMBERS = 'Could not change the project members.'
const COULD_NOT_SAVE = 'Could not save the document.'
const COULD_NOT_CREATE_PROJECT = 'Could not create the project.'
const COULD_NOT_UPDATE_PROJECT = 'Could not update the project.'
const DEFAULT_NOT_LISTED = 'Choose one of the project locales as the default.'

function envelope(status: number, error: string, message: string) {
  return HttpResponse.json({ error, message }, { status })
}

function invalid(fields: Record<string, string>, message: string) {
  return HttpResponse.json({ error: 'validation_failed', message, fields }, { status: 422 })
}

/**
 * The guard chain every project route runs, as one call.
 *
 * Returns a `Response` when the request should not proceed and `null` when it
 * should — the same three refusals the API makes, in the same order: no
 * session is a 401, a project the caller cannot see is a 404 (never a 403,
 * which would confirm it exists), and too small a role is a 403.
 */
function refuse(slug: string, required: Role): Response | null {
  if (!state.me) return envelope(401, 'unauthorized', NOT_SIGNED_IN)
  if (!state.projects.some((project) => project.slug === slug)) {
    return envelope(404, 'not_found', NO_SUCH_PROJECT)
  }
  if (RANK[state.role] < RANK[required]) {
    return envelope(403, 'forbidden', `This needs the ${required} role.`)
  }
  return null
}

/** The signed-in person, or the 401 the API answers when there is nobody. */
function session(): UserView | Response {
  return state.me ?? envelope(401, 'unauthorized', NOT_SIGNED_IN)
}

function isResponse(value: unknown): value is Response {
  return value instanceof Response
}

/** The locale the request named, or the project's default. */
function localeOf(request: Request): string {
  return new URL(request.url).searchParams.get('locale') ?? fx.project.defaultLocale
}

/**
 * The document key from the tail of the path.
 *
 * Read off the URL rather than from a route parameter because a key is a slash
 * path — `docs/guides/intro` is one key and three segments — and a parameter
 * only ever holds one segment. Decoding here is what proves the client encoded
 * it the way the API expects.
 */
function keyOf(request: Request, after: string): string {
  const { pathname } = new URL(request.url)
  return decodeKey(pathname.slice(pathname.indexOf(after) + after.length))
}

/** A listing row: the API sends no bodies in a page of documents. */
function withoutContent(document: DocumentView): DocumentView {
  const row = { ...document }
  delete row.content
  return row
}

/** The row a minted key leaves behind: everything about it but the secret. */
function withoutSecret(minted: MintedKeyView): KeyView {
  const row: Omit<MintedKeyView, 'secret'> & { secret?: string } = { ...minted }
  delete row.secret
  return row
}

type PutBody = {
  type?: DocumentView['type']
  content?: unknown
  title?: string | null
  order?: number
  tags?: string[]
  searchable?: boolean | null
  message?: string
}

/**
 * The API's `applyMetadata` (`apps/api/src/documents/documents.service.ts`),
 * which runs on every `PUT` — including the one that appends no version.
 *
 * `undefined` is "this request said nothing about the field" and is the only
 * thing that leaves it alone; `null` is a value, and for `searchable` it is the
 * one that hands the decision back to the folder.
 */
function applyMetadata(document: DocumentView, body: PutBody): DocumentView {
  return {
    ...document,
    ...(body.title !== undefined ? { title: body.title } : {}),
    ...(body.order !== undefined ? { order: body.order } : {}),
    ...(body.tags !== undefined ? { tags: body.tags } : {}),
    ...(body.searchable !== undefined
      ? {
          searchable: body.searchable ?? true,
          searchableSource: body.searchable === null ? ('folder' as const) : ('document' as const),
        }
      : {}),
  }
}

type Target = { key: string; locale?: string }

export const handlers: RequestHandler[] = [
  // ── auth ──────────────────────────────────────────────────────────────────
  http.get('/api/v1/auth/me', () => {
    const me = session()
    return isResponse(me) ? me : HttpResponse.json(me)
  }),

  http.post('/api/v1/auth/login', async ({ request }) => {
    const body = (await request.json()) as { email?: string; password?: string }
    const fields: Record<string, string> = {}
    if (!body.email) fields.email = 'Enter your email address.'
    if (!body.password) fields.password = 'Enter your password.'
    if (Object.keys(fields).length > 0) return invalid(fields, 'Could not sign you in.')

    const account = state.accounts.find((user) => user.email === body.email)
    if (!account || body.password !== PASSWORD) {
      return envelope(401, 'unauthorized', BAD_CREDENTIALS)
    }
    state.me = account
    return HttpResponse.json(account)
  }),

  http.post('/api/v1/auth/logout', () => {
    state.me = null
    return new HttpResponse(null, { status: 204 })
  }),

  http.post('/api/v1/auth/register', async ({ request }) => {
    const body = (await request.json()) as { email?: string; password?: string; name?: string }
    const fields: Record<string, string> = {}
    if (!body.email?.includes('@')) fields.email = 'Enter a valid email address.'
    if ((body.password ?? '').length < 12) {
      fields.password = 'Use at least 12 characters.'
    }
    if (!body.name) fields.name = 'Enter your name.'
    if (state.accounts.some((user) => user.email === body.email)) {
      fields.email = 'This email is already registered.'
    }
    if (Object.keys(fields).length > 0) return invalid(fields, 'Could not create the account.')

    const account: UserView = {
      id: `u${state.accounts.length + 1}`,
      email: body.email ?? '',
      name: body.name ?? '',
    }
    state.accounts.push(account)
    state.me = account
    return HttpResponse.json(account, { status: 201 })
  }),

  // ── projects ──────────────────────────────────────────────────────────────
  http.get('/api/v1/projects', () => {
    const me = session()
    return isResponse(me) ? me : HttpResponse.json(state.projects)
  }),

  http.post('/api/v1/projects', async ({ request }) => {
    const me = session()
    if (isResponse(me)) return me
    const body = (await request.json()) as Partial<ProjectView>
    const locales = body.locales ?? ['en']
    const defaultLocale = body.defaultLocale ?? 'en'
    // Before the slug, as in the API: a rule the caller can fix by editing the
    // form is checked before anything that costs a write.
    if (!locales.includes(defaultLocale)) {
      return invalid({ defaultLocale: DEFAULT_NOT_LISTED }, COULD_NOT_CREATE_PROJECT)
    }
    if (state.projects.some((project) => project.slug === body.slug)) {
      return invalid({ slug: 'That slug is already taken.' }, COULD_NOT_CREATE_PROJECT)
    }
    const project: ProjectView = {
      id: `p${state.projects.length + 1}`,
      slug: body.slug ?? '',
      name: body.name ?? '',
      defaultLocale,
      locales,
      settings: body.settings ?? {},
      createdAt: fx.project.createdAt,
    }
    state.projects.push(project)
    return HttpResponse.json(project, { status: 201 })
  }),

  http.get('/api/v1/projects/:project', ({ params }) => {
    const slug = String(params.project)
    const denied = refuse(slug, 'viewer')
    if (denied) return denied
    return HttpResponse.json(state.projects.find((project) => project.slug === slug))
  }),

  http.patch('/api/v1/projects/:project', async ({ params, request }) => {
    const slug = String(params.project)
    const denied = refuse(slug, 'owner')
    if (denied) return denied
    const body = (await request.json()) as Partial<ProjectView>
    const index = state.projects.findIndex((project) => project.slug === slug)
    const updated: ProjectView = { ...state.projects[index], ...body, slug }
    // The message goes on the field the caller was moving: naming a default
    // outside the list is a mistake about the default, while dropping a locale
    // the existing default needs is a mistake about the list.
    if (!updated.locales.includes(updated.defaultLocale)) {
      const fields: Record<string, string> =
        body.defaultLocale === undefined
          ? {
              locales: `Keep ${updated.defaultLocale}: it is the project's default locale. Change the default locale first.`,
            }
          : { defaultLocale: DEFAULT_NOT_LISTED }
      return invalid(fields, COULD_NOT_UPDATE_PROJECT)
    }
    state.projects[index] = updated
    return HttpResponse.json(updated)
  }),

  // ── environments ──────────────────────────────────────────────────────────
  http.get('/api/v1/projects/:project/environments', ({ params }) => {
    const denied = refuse(String(params.project), 'viewer')
    return denied ?? HttpResponse.json(state.environments)
  }),

  http.post('/api/v1/projects/:project/environments', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const body = (await request.json()) as { key?: string; name?: string }
    if (state.environments.some((env) => env.key === body.key)) {
      return invalid(
        { key: 'This project already has an environment with that key.' },
        'Could not create the environment.',
      )
    }
    const environment: EnvironmentView = {
      id: `e${state.environments.length + 1}`,
      key: body.key ?? '',
      name: body.name ?? '',
      isDefault: false,
      createdAt: fx.project.createdAt,
    }
    state.environments.push(environment)
    return HttpResponse.json(environment, { status: 201 })
  }),

  // ── documents ─────────────────────────────────────────────────────────────
  // Before the `{key}` routes below: a key is a path, so their patterns end in
  // a wildcard that would otherwise swallow the listing's own URL.
  http.get('/api/v1/projects/:project/envs/:env/documents', ({ params, request }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const query = new URL(request.url).searchParams
    const prefix = query.get('prefix')
    const locale = query.get('locale')
    const type = query.get('type')
    const items = [...state.documents.values()]
      // A folder's own settings document is not content and never appears in a
      // listing; the API filters it out in the query itself.
      .filter((document) => !INDEX_KEY.test(document.key))
      .filter((document) => !prefix || document.key.startsWith(prefix))
      .filter((document) => !locale || document.locale === locale)
      .filter((document) => !type || document.type === type)
      // Key then locale, which is the index the API pages through. `order` is a
      // hint for a tree to render with, not the order rows arrive in.
      .sort((a, b) => a.key.localeCompare(b.key) || a.locale.localeCompare(b.locale))
      .map(withoutContent)
    const page: DocumentPage = { items, nextCursor: null }
    return HttpResponse.json(page)
  }),

  http.get('/api/v1/projects/:project/envs/:env/documents/*', ({ params, request }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const document = state.documents.get(
      documentId(keyOf(request, '/documents/'), localeOf(request)),
    )
    if (!document) return envelope(404, 'not_found', NO_SUCH_DOCUMENT)
    return HttpResponse.json(document)
  }),

  http.put('/api/v1/projects/:project/envs/:env/documents/*', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'editor')
    if (denied) return denied
    const key = keyOf(request, '/documents/')
    const locale = localeOf(request)
    const id = documentId(key, locale)
    const body = (await request.json()) as PutBody
    const existing = state.documents.get(id)

    if (existing && body.type && existing.type !== body.type) {
      return invalid(
        {
          type: `This document is ${existing.type}. Delete it and create a new one to change its type.`,
        },
        COULD_NOT_SAVE,
      )
    }

    const contentHash = hash(body.content)
    // Writing the same bytes twice appends no *version* — but the metadata in
    // the body is still applied and still saved, which is what makes a
    // title-only save through the editor a real save and not a 200 that
    // changed nothing.
    if (existing && existing.contentHash === contentHash) {
      const touched = applyMetadata(existing, body)
      state.documents.set(id, touched)
      return HttpResponse.json(touched)
    }

    const version = (existing?.version ?? 0) + 1
    const saved: DocumentView = {
      ...applyMetadata(existing ?? fx.documentView({ key, locale }), body),
      key,
      locale,
      type: body.type ?? existing?.type ?? 'json',
      version,
      contentHash,
      publishedVersion: existing?.publishedVersion ?? null,
      content: body.content,
      updatedAt: fx.project.createdAt,
    }
    state.documents.set(id, saved)
    const history: VersionView[] = state.versions.get(id) ?? []
    history.unshift(
      fx.versionView({
        number: version,
        contentHash,
        message: body.message ?? null,
        content: body.content,
      }),
    )
    state.versions.set(id, history)
    return HttpResponse.json(saved)
  }),

  http.delete('/api/v1/projects/:project/envs/:env/documents/*', ({ params, request }) => {
    const denied = refuse(String(params.project), 'editor')
    if (denied) return denied
    const id = documentId(keyOf(request, '/documents/'), localeOf(request))
    if (!state.documents.delete(id)) return envelope(404, 'not_found', NO_SUCH_DOCUMENT)
    state.versions.delete(id)
    return new HttpResponse(null, { status: 204 })
  }),

  http.get('/api/v1/projects/:project/envs/:env/versions/*', ({ params, request }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const id = documentId(keyOf(request, '/versions/'), localeOf(request))
    if (!state.documents.has(id)) return envelope(404, 'not_found', NO_SUCH_DOCUMENT)
    return HttpResponse.json(state.versions.get(id) ?? [])
  }),

  // ── publishing ────────────────────────────────────────────────────────────
  http.post('/api/v1/projects/:project/envs/:env/publish', async ({ params, request }) =>
    publish(String(params.project), request, true),
  ),

  http.post('/api/v1/projects/:project/envs/:env/unpublish', async ({ params, request }) =>
    publish(String(params.project), request, false),
  ),

  // ── keys ──────────────────────────────────────────────────────────────────
  http.get('/api/v1/projects/:project/keys', ({ params }) => {
    const denied = refuse(String(params.project), 'owner')
    return denied ?? HttpResponse.json(state.keys)
  }),

  http.post('/api/v1/projects/:project/keys', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const body = (await request.json()) as Partial<MintedKeyView>
    const couldNot = 'Could not create the API key.'
    if (body.kind === 'delivery' && !body.env) {
      return invalid({ env: 'A delivery key must be bound to an environment.' }, couldNot)
    }
    if (body.kind === 'cli' && body.env) {
      return invalid(
        { env: 'A CLI key works across every environment and cannot be bound to one.' },
        couldNot,
      )
    }
    const minted: MintedKeyView = {
      ...fx.mintedKey,
      name: body.name ?? fx.mintedKey.name,
      kind: body.kind ?? fx.mintedKey.kind,
      scopes: body.scopes ?? fx.mintedKey.scopes,
      env: body.env ?? null,
      expiresAt: body.expiresAt ?? null,
    }
    state.keys.push(withoutSecret(minted))
    return HttpResponse.json(minted, { status: 201 })
  }),

  http.delete('/api/v1/projects/:project/keys/:keyId', ({ params }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const key = state.keys.find((row) => row.keyId === String(params.keyId))
    if (!key) return envelope(404, 'not_found', NO_SUCH_KEY)
    // Idempotent: revoking twice keeps the moment it first stopped working.
    key.revokedAt ??= fx.project.createdAt
    return new HttpResponse(null, { status: 204 })
  }),

  // ── members ───────────────────────────────────────────────────────────────
  http.get('/api/v1/projects/:project/members', ({ params }) => {
    const denied = refuse(String(params.project), 'editor')
    return denied ?? HttpResponse.json(state.members)
  }),

  http.post('/api/v1/projects/:project/members', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const body = (await request.json()) as { email?: string; role?: MemberView['role'] }
    const account = state.accounts.find((user) => user.email === body.email)
    if (!account) {
      return invalid(
        { email: 'Nobody with that email has an account here yet.' },
        COULD_NOT_CHANGE_MEMBERS,
      )
    }
    if (state.members.some((member) => member.userId === account.id)) {
      return invalid(
        { email: 'That person is already a member of this project.' },
        COULD_NOT_CHANGE_MEMBERS,
      )
    }
    const member: MemberView = {
      userId: account.id,
      email: account.email,
      name: account.name,
      role: body.role ?? 'viewer',
    }
    state.members.push(member)
    return HttpResponse.json(member, { status: 201 })
  }),

  http.delete('/api/v1/projects/:project/members/:userId', ({ params }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const member = state.members.find((row) => row.userId === String(params.userId))
    if (!member) {
      return envelope(404, 'not_found', 'That person is not a member of this project.')
    }
    const owners = state.members.filter((row) => row.role === 'owner').length
    if (member.role === 'owner' && owners <= 1) {
      return invalid({ userId: LAST_OWNER }, COULD_NOT_CHANGE_MEMBERS)
    }
    state.members = state.members.filter((row) => row !== member)
    return new HttpResponse(null, { status: 204 })
  }),
]

/** One instant for a whole batch, as `PublishingService` uses one `now`. */
const PUBLISHED_AT = '2026-09-10T09:00:00.000Z'

/**
 * The half of publishing that lives on the versions rather than the document.
 *
 * `publishedVersionId` says what is live now; the marks on each version say
 * what was live when, and delivery's `?at=` reads them rather than the pointer.
 * So the previous version's interval closes at the same instant the new one's
 * opens, and unpublishing closes the current one without erasing that it was
 * ever open (`PublishingService.publish` / `.unpublish`).
 */
function markPublished(id: DocumentId, was: number | null, now: number | null): void {
  const history = state.versions.get(id)
  if (!history) return
  state.versions.set(
    id,
    history.map((version) => {
      if (version.number === was) return { ...version, unpublishedAt: PUBLISHED_AT }
      // A version published, unpublished and published again reopens: the marks
      // describe the interval that is current, not every one there has been.
      if (version.number === now) {
        return { ...version, publishedAt: PUBLISHED_AT, unpublishedAt: null }
      }
      return version
    }),
  )
}

/**
 * `publish` and `unpublish`, which differ only in where the pointer ends up.
 *
 * Both refuse the whole batch when any document is missing — one 422 keyed by
 * document key, which is how the API tells a caller about every problem at once
 * rather than one call at a time.
 */
async function publish(slug: string, request: Request, live: boolean): Promise<Response> {
  const denied = refuse(slug, 'editor')
  if (denied) return denied
  const body = (await request.json()) as { documents?: Target[] }
  const targets = body.documents ?? []
  const message = live ? 'Could not publish.' : 'Could not unpublish.'

  const missing: Record<string, string> = {}
  for (const target of targets) {
    const id = documentId(target.key, target.locale ?? fx.project.defaultLocale)
    if (!state.documents.has(id)) missing[target.key] = 'Document not found.'
  }
  if (Object.keys(missing).length > 0) return invalid(missing, message)

  const results: PublishResult[] = targets.map((target) => {
    const locale = target.locale ?? fx.project.defaultLocale
    const id = documentId(target.key, locale)
    const document = state.documents.get(id) as DocumentView
    const wanted = live ? document.version : null
    const unchanged = document.publishedVersion === wanted
    if (!unchanged) {
      state.documents.set(id, { ...document, publishedVersion: wanted })
      markPublished(id, document.publishedVersion, wanted)
    }
    return {
      key: target.key,
      locale,
      version: wanted,
      publishedAt: wanted === null ? null : PUBLISHED_AT,
      status: unchanged ? 'unchanged' : live ? 'published' : 'unpublished',
    }
  })
  const response: PublishResponse = { results }
  return HttpResponse.json(response)
}
