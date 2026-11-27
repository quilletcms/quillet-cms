import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import { createHash, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { Types, type Model } from 'mongoose'
import request from 'supertest'
import { newUlid } from '../../src/common/ulid'
import { INDEX_SEGMENT } from '../../src/documents/key.util'
import {
  DocumentVersion as DocumentVersionSchemaClass,
  type DocumentVersionDocument,
} from '../../src/documents/schemas/document-version.schema'
import {
  Document as DocumentSchemaClass,
  type DocumentDocument,
} from '../../src/documents/schemas/document.schema'
import {
  WebhookDelivery as WebhookDeliverySchemaClass,
  type WebhookDeliveryDocument,
} from '../../src/webhooks/schemas/webhook-delivery.schema'
import {
  WebhookSubscription as WebhookSubscriptionSchemaClass,
  type WebhookSubscriptionDocument,
} from '../../src/webhooks/schemas/webhook-subscription.schema'
import { SecretBox } from '../../src/webhooks/secret-box'

export type TestUser = { id: string; email: string; name: string }

export type RegisteredUser = {
  /** Ready to hand to `.set('Cookie', cookie)` on any authenticated request. */
  cookie: string[]
  user: TestUser
}

export type RegisterOptions = {
  email?: string
  password?: string
  name?: string
}

/** Long enough to satisfy the registration rule, and not a real credential. */
const DEFAULT_PASSWORD = 'correct horse battery staple'

let sequence = 0

/**
 * A unique address per call. The worker id keeps parallel suites apart even
 * though they share nothing but the clock, and the counter keeps two calls
 * inside the same millisecond apart.
 */
function uniqueEmail(): string {
  return `user-${process.env.JEST_WORKER_ID ?? '1'}-${Date.now()}-${++sequence}@example.test`
}

/**
 * Registers a user and logs them in, returning the session cookie every other
 * suite needs to make an authenticated request. Every later task's e2e tests
 * start here, so it goes through the real HTTP endpoints rather than the
 * database: a change that breaks sign-in breaks these suites too, loudly.
 *
 * Registration is rate limited per address, but `withTestApp` boots with
 * `AUTH_RATE_LIMIT=1000`, so a suite can create all the fixtures it needs.
 * Only a suite testing the limit itself passes a real one, through
 * `withTestApp({ env: { AUTH_RATE_LIMIT: '10' } })`.
 */
export async function registerAndLogin(
  app: INestApplication,
  options: RegisterOptions = {},
): Promise<RegisteredUser> {
  const email = options.email ?? uniqueEmail()
  const password = options.password ?? DEFAULT_PASSWORD
  const name = options.name ?? 'Test User'
  const http = request(app.getHttpServer())

  const registered = await http.post('/api/v1/auth/register').send({ email, password, name })
  if (registered.status !== 201) {
    throw new Error(`registerAndLogin: register failed with ${registered.status}`)
  }

  const loggedIn = await http.post('/api/v1/auth/login').send({ email, password })
  if (loggedIn.status !== 200) {
    throw new Error(`registerAndLogin: login failed with ${loggedIn.status}`)
  }

  const cookie = loggedIn.headers['set-cookie'] as unknown as string[] | undefined
  if (!cookie?.length) throw new Error('registerAndLogin: login set no session cookie')

  return { cookie, user: registered.body as TestUser }
}

export type TestProject = {
  id: string
  slug: string
  name: string
  defaultLocale: string
  locales: string[]
  settings: Record<string, unknown>
  createdAt: string
  /** The configured caps a client checks before it sends. */
  limits: { assetMaxBytes: number }
}

export type ProjectOverrides = {
  slug?: string
  name?: string
  defaultLocale?: string
  locales?: string[]
  settings?: Record<string, unknown>
}

/**
 * Creates a project owned by whoever `cookie` belongs to, and returns it
 * exactly as the API answered — so a suite building a fixture and a suite
 * asserting on the response are looking at the same shape.
 *
 * Through HTTP rather than the models, for the same reason `registerAndLogin`
 * is: the owner membership and the project's environments are created by
 * the endpoint, and a fixture that wrote the row directly would quietly stop
 * matching what a real project looks like.
 */
export async function createProject(
  app: INestApplication,
  cookie: string[],
  overrides: ProjectOverrides = {},
): Promise<TestProject> {
  const body = {
    slug: overrides.slug ?? `project-${process.env.JEST_WORKER_ID ?? '1'}-${++sequence}`,
    name: overrides.name ?? 'Test Project',
    defaultLocale: overrides.defaultLocale ?? 'en-US',
    locales: overrides.locales ?? ['en-US'],
    ...(overrides.settings ? { settings: overrides.settings } : {}),
  }

  const created = await request(app.getHttpServer())
    .post('/api/v1/projects')
    .set('Cookie', cookie)
    .send(body)
  if (created.status !== 201) {
    throw new Error(`createProject: expected 201, got ${describeResponse(created)}`)
  }
  return created.body as TestProject
}

export type TestKey = {
  id: string
  keyId: string
  /** Present only on the creation response, which is the point of the test. */
  secret: string
  name: string
  kind: 'cli' | 'delivery'
  scopes: string[]
  env: string | null
  expiresAt: string | null
  lastUsedAt: string | null
  createdAt: string
  revokedAt: string | null
}

export type KeyOverrides = {
  name?: string
  kind?: 'cli' | 'delivery'
  scopes?: string[]
  env?: string
  expiresAt?: string
}

/**
 * Mints a key in `projectSlug` as whoever `cookie` belongs to — an owner, since
 * nobody else may — and returns the creation response, secret included. Through
 * HTTP for the same reason the fixtures above are: the secret exists exactly
 * once, in that response, and a fixture that wrote the row directly could not
 * produce one at all.
 */
export async function createKey(
  app: INestApplication,
  cookie: string[],
  projectSlug: string,
  overrides: KeyOverrides = {},
): Promise<TestKey> {
  const body = {
    name: overrides.name ?? 'Test Key',
    kind: overrides.kind ?? 'cli',
    scopes: overrides.scopes ?? ['content:read'],
    ...(overrides.env ? { env: overrides.env } : {}),
    ...(overrides.expiresAt ? { expiresAt: overrides.expiresAt } : {}),
  }

  const created = await request(app.getHttpServer())
    .post(`/api/v1/projects/${projectSlug}/keys`)
    .set('Cookie', cookie)
    .send(body)
  if (created.status !== 201) {
    throw new Error(
      `createKey: expected 201, got ${created.status} ${JSON.stringify(created.body)}`,
    )
  }
  return created.body as TestKey
}

/**
 * Everything about an unexpected answer that is worth reading.
 *
 * The body alone is not enough: a 404 with `{}` in it is what supertest reports
 * for *any* non-JSON body, and the difference between this API answering
 * "no such project" and Express answering "no route here" is the difference
 * between a bug in the endpoint and a bug in the harness.
 */
function describeResponse(res: request.Response): string {
  const type = res.headers['content-type'] ?? 'no content-type'
  const body = res.text ?? JSON.stringify(res.body)
  return `${res.status} (${type}) ${String(body).slice(0, 300)}`
}

/** The `Authorization` header value a key authenticates with. */
export function basicAuth(keyId: string, secret: string): string {
  return 'Basic ' + Buffer.from(`${keyId}:${secret}`).toString('base64')
}

export type SeedDocumentOptions = {
  projectId: string
  envId: string
  key: string
  /** Whatever the body should hold, valid or not — see `seedDocument`. */
  content: unknown
  type?: string
  /** Defaults to `en-US`, which is what `createProject` gives a project. */
  locale?: string
}

/**
 * Writes a document and its first version straight through the models.
 *
 * Deliberately past every rule the write path enforces, which is the only
 * reason it exists: a suite proving that a schema the API could not have stored
 * is refused *as a 422 on whoever uses it* rather than as a 500 has to be able
 * to store one. Everything a real client could write goes through HTTP.
 */
export async function seedDocument(
  app: INestApplication,
  { projectId, envId, key, content, type = 'json', locale = 'en-US' }: SeedDocumentOptions,
): Promise<{ documentId: string; versionId: string }> {
  const documents = app.get<Model<DocumentDocument>>(getModelToken(DocumentSchemaClass.name))
  const versions = app.get<Model<DocumentVersionDocument>>(
    getModelToken(DocumentVersionSchemaClass.name),
  )

  const created = await documents.create({
    projectId: new Types.ObjectId(projectId),
    envId: new Types.ObjectId(envId),
    key,
    locale,
    type,
    createdBy: 'user:000000000000000000000000',
  })

  const version = await versions.create({
    documentId: created._id,
    projectId: created.projectId,
    envId: created.envId,
    number: 1,
    content,
    contentHash: createHash('sha256')
      .update(JSON.stringify(content) ?? 'undefined')
      .digest('hex'),
    createdBy: created.createdBy,
  })

  created.currentVersionId = version._id
  await created.save()

  return { documentId: created._id.toString(), versionId: version._id.toString() }
}

export type SeedIndexOptions = {
  projectId: string
  envId: string
  /** Slash-terminated, or `''` for the project root. */
  folder: string
  /**
   * Whatever the `_index` body should hold — deliberately `unknown` rather than
   * `FolderSettings`, so a suite can also seed the malformed metadata the
   * service has to survive.
   */
  settings: unknown
  /** Defaults to `en-US`, which is what `createProject` gives a project. */
  locale?: string
}

/**
 * Writes a folder's `_index` document and its first version straight through
 * the models.
 *
 * Through the models rather than HTTP because Task 7 has no content endpoints
 * yet, and because a settings fixture should not depend on the write path it is
 * a precondition of — a suite proving inheritance would otherwise fail for
 * reasons that have nothing to do with inheritance.
 */
export async function seedIndex(
  app: INestApplication,
  { projectId, envId, folder, settings, locale = 'en-US' }: SeedIndexOptions,
): Promise<{ documentId: string; versionId: string }> {
  return seedDocument(app, {
    projectId,
    envId,
    key: `${folder}${INDEX_SEGMENT}`,
    content: settings,
    locale,
  })
}

/**
 * How a request authenticates: a session cookie jar, or the `Authorization`
 * header value a key uses.
 *
 * One union rather than two helpers per route because every content endpoint
 * serves both, and a suite proving that wants to run the *same* call twice with
 * only this argument changed.
 */
export type TestAuth = string[] | string

/** Applies whichever credential `auth` is to a request in flight. */
function authorize(req: request.Test, auth: TestAuth): request.Test {
  return Array.isArray(auth) ? req.set('Cookie', auth) : req.set('Authorization', auth)
}

/** `?a=b&c=d` for the parameters that were actually given, or `''`. */
function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams()
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined) search.set(name, String(value))
  }
  const rendered = search.toString()
  return rendered ? `?${rendered}` : ''
}

/** The body `PUT /documents/*key` accepts. `content` is deliberately loose. */
export type PutDocumentBody = {
  type?: string
  content?: unknown
  title?: string | null
  order?: number
  tags?: string[]
  searchable?: boolean | null
  /** The schema name to bind to; `null` goes back to inheriting the folder's. */
  schema?: string | null
  message?: string
}

/**
 * Saves a document, returning the in-flight request so the caller states the
 * status it expects — a fixture and an assertion are the same call here, and a
 * helper that swallowed the response would force every suite to re-issue it.
 *
 * `locale` may be omitted to exercise the project default.
 */
export function putDocument(
  app: INestApplication,
  auth: TestAuth,
  projectSlug: string,
  envKey: string,
  key: string,
  locale: string | undefined,
  body: PutDocumentBody,
): request.Test {
  const path = `/api/v1/projects/${projectSlug}/envs/${envKey}/documents/${key}${query({ locale })}`
  return authorize(request(app.getHttpServer()).put(path), auth).send(body)
}

/** The parameters `GET /documents` understands. */
export type ListDocumentsQuery = {
  prefix?: string
  locale?: string
  type?: string
  limit?: number
  cursor?: string
  includeIndex?: 'true' | 'false'
}

/** The parameters `GET /versions/{key}` understands, beyond the locale. */
export type VersionsQuery = {
  /** Widened to a string so a suite can send what the route has to refuse. */
  limit?: number | string
  cursor?: string
  /** `1` asks for the bodies; the route leaves them out otherwise. */
  bodies?: number | string
}

/**
 * One entry of a publish batch. `locale` omitted means the project default.
 *
 * `version` is the precondition the dashboard sends — the version the person
 * reviewed. Widened to `unknown` so a suite can send what the route has to
 * refuse.
 */
export type PublishEntry = { key: string; locale?: string; version?: unknown }

/** Every content route of one environment, bound to one set of credentials. */
export type DocumentsClient = {
  get: (key: string, locale?: string) => request.Test
  put: (key: string, locale: string | undefined, body: PutDocumentBody) => request.Test
  del: (key: string, locale?: string) => request.Test
  list: (params?: ListDocumentsQuery) => request.Test
  versions: (key: string, locale?: string, params?: VersionsQuery) => request.Test
  publish: (entries: PublishEntry[]) => request.Test
  unpublish: (entries: PublishEntry[]) => request.Test
  /** `name` is the lake's name — the segment after `_lakes/`, not the key. */
  lakeFields: (name: string) => request.Test
}

/**
 * A client for one project's environment, as one actor.
 *
 * Every content suite from here on speaks through this rather than assembling
 * paths by hand: the routes carry a wildcard key and two query parameters, and
 * a typo in one suite's template string would look exactly like a bug in the
 * API.
 */
export function docs(
  app: INestApplication,
  auth: TestAuth,
  projectSlug: string,
  envKey: string,
): DocumentsClient {
  const base = `/api/v1/projects/${projectSlug}/envs/${envKey}`
  const send = (method: 'get' | 'delete', path: string) =>
    authorize(request(app.getHttpServer())[method](path), auth)
  // The publish routes take their targets in the body rather than the path, so
  // they are the one pair that sends something.
  const post = (path: string, body: unknown) =>
    authorize(request(app.getHttpServer()).post(path), auth).send(body)

  return {
    get: (key, locale) => send('get', `${base}/documents/${key}${query({ locale })}`),
    put: (key, locale, body) => putDocument(app, auth, projectSlug, envKey, key, locale, body),
    del: (key, locale) => send('delete', `${base}/documents/${key}${query({ locale })}`),
    list: (params = {}) => send('get', `${base}/documents${query({ ...params })}`),
    versions: (key, locale, params = {}) =>
      send('get', `${base}/versions/${key}${query({ locale, ...params })}`),
    publish: (entries) => post(`${base}/publish`, { documents: entries }),
    unpublish: (entries) => post(`${base}/unpublish`, { documents: entries }),
    lakeFields: (name) => send('get', `${base}/lakes/${name}/fields`),
  }
}

/** The parameters the delivery `content` route understands. */
export type DeliveryContentQuery = {
  locale?: string
  at?: string
  refs?: number
  /** A preview token: answers the draft rather than the published version. */
  preview?: string
}

/** The parameters the delivery `list` route understands. */
export type DeliveryListQuery = {
  prefix?: string
  depth?: number
  locale?: string
  tags?: string
  at?: string
  /** A preview token: includes drafts, and is never cached. */
  preview?: string
}

/** The parameters the delivery `search` route understands. */
export type DeliverySearchQuery = {
  q?: string
  locale?: string
  prefix?: string
  tags?: string
  limit?: number
  offset?: number
  /** Refused, and here so a suite can prove it is (§6.5). */
  preview?: string
  at?: string
}

/** The parameters the delivery `lake` route understands. */
export type DeliveryLakeQuery = {
  locale?: string
  /** Refused, and here so a suite can prove it is. */
  preview?: string
  at?: string
}

/** Every delivery route of one environment, bound to one key. */
export type DeliveryClient = {
  content: (key: string, params?: DeliveryContentQuery) => request.Test
  /** `name` is the lake's name — the segment after `_lakes/`, not the key. */
  lake: (name: string, params?: DeliveryLakeQuery) => request.Test
  list: (params?: DeliveryListQuery) => request.Test
  search: (params?: DeliverySearchQuery) => request.Test
}

/**
 * A client for one environment's *public* API, as one delivery key.
 *
 * Takes the `Authorization` header value rather than the `TestAuth` union the
 * management client takes: a session cookie is not a credential on this
 * surface, and a helper that accepted one would let a suite assert something
 * the API does not do.
 */
export function delivery(
  app: INestApplication,
  projectSlug: string,
  envKey: string,
  authorization: string,
): DeliveryClient {
  const base = `/d/v1/${projectSlug}/${envKey}`
  const get = (path: string) =>
    request(app.getHttpServer()).get(path).set('Authorization', authorization)

  return {
    content: (key, params = {}) => get(`${base}/content/${key}${query({ ...params })}`),
    lake: (name, params = {}) => get(`${base}/lake/${name}${query({ ...params })}`),
    list: (params = {}) => get(`${base}/list${query({ ...params })}`),
    search: (params = {}) => get(`${base}/search${query({ ...params })}`),
  }
}

/**
 * What a `sync/diff` body may carry. Deliberately loose, like `PutDocumentBody`
 * above: half of what this endpoint has to be tested with is input it refuses,
 * and a helper that only accepted valid bodies could not send any of it.
 */
export type SyncDiffBody = { scope?: unknown; documents?: unknown }

/** The same for `sync/bulk`, for the same reason. */
export type SyncBulkBody = { scope?: unknown; documents?: unknown; deletions?: unknown }

/** The two CLI routes of one environment, bound to one set of credentials. */
export type SyncClient = {
  diff: (body: SyncDiffBody) => request.Test
  bulk: (body: SyncBulkBody) => request.Test
}

/**
 * A client for one environment's CLI support routes, as one actor.
 *
 * Separate from `docs()` rather than two more methods on it: these are the
 * endpoints only `quillet` calls, and a suite proving that a CLI key may bulk
 * while a read-only one may not wants to build the client per actor.
 */
export function sync(
  app: INestApplication,
  auth: TestAuth,
  projectSlug: string,
  envKey: string,
): SyncClient {
  const base = `/api/v1/projects/${projectSlug}/envs/${envKey}/sync`
  const post = (path: string, body: unknown) =>
    authorize(request(app.getHttpServer()).post(path), auth).send(body)

  return {
    diff: (body) => post(`${base}/diff`, body),
    bulk: (body) => post(`${base}/bulk`, body),
  }
}

/** The body `POST …/compare` takes; loose, so a suite can send a bad one. */
export type CompareBody = {
  from?: unknown
  scope?: unknown
  limit?: unknown
  cursor?: unknown
}

/** The body `POST …/promote` takes. */
export type PromoteBody = {
  from?: unknown
  scope?: unknown
  entries?: unknown
  publish?: unknown
  message?: unknown
}

/** The promotion routes of one environment, bound to one set of credentials. */
export type PromotionClient = {
  compare: (body: CompareBody) => request.Test
  promote: (body: PromoteBody) => request.Test
  list: (query?: { limit?: number | string; cursor?: string }) => request.Test
  one: (id: string) => request.Test
}

/**
 * A client for one environment's promotion routes, as one actor.
 *
 * Per actor, like `sync()`: a suite proving that a viewer may compare and may
 * not promote wants to build two of these rather than pass credentials to every
 * call.
 */
export function promotion(
  app: INestApplication,
  auth: TestAuth,
  projectSlug: string,
  envKey: string,
): PromotionClient {
  const base = `/api/v1/projects/${projectSlug}/envs/${envKey}`
  const post = (path: string, body: unknown) =>
    authorize(request(app.getHttpServer()).post(path), auth).send(body)
  const get = (path: string) => authorize(request(app.getHttpServer()).get(path), auth)

  return {
    compare: (body) => post(`${base}/compare`, body),
    promote: (body) => post(`${base}/promote`, body),
    list: (query) => get(`${base}/promotions`).query(query ?? {}),
    one: (id) => get(`${base}/promotions/${id}`),
  }
}

/** The parameters `GET /assets` understands. `mime` may repeat. */
export type ListAssetsQuery = {
  q?: string
  mime?: string | string[]
  visibility?: string
  limit?: number | string
  cursor?: string
  folder?: string
}

/** The optional text parts an upload may carry beside the file. */
export type UploadParts = { alt?: string; visibility?: string; folder?: string }

export type AssetsClient = {
  /** `file` is a fixture name under `test/fixtures/assets/`, or a `[Buffer, filename]` pair. */
  upload: (file: string | [Buffer, string], parts?: UploadParts) => request.Test
  list: (params?: ListAssetsQuery) => request.Test
  get: (id: string) => request.Test
  patch: (id: string, body: unknown) => request.Test
  del: (id: string) => request.Test
  references: (id: string) => request.Test
}

export const FIXTURES = join(__dirname, '..', 'fixtures', 'assets')

/**
 * The project-level asset routes, as one actor.
 *
 * `list` builds its own query string rather than using `query()` above: `mime`
 * is the one parameter that repeats, and a helper that took a flat record
 * could not send the second one.
 */
export function assets(app: INestApplication, auth: TestAuth, projectSlug: string): AssetsClient {
  const base = `/api/v1/projects/${projectSlug}/assets`
  const send = (method: 'get' | 'delete' | 'patch', path: string) =>
    authorize(request(app.getHttpServer())[method](path), auth)
  return {
    upload: (file, parts = {}) => {
      let req = authorize(request(app.getHttpServer()).post(base), auth)
      if (parts.alt !== undefined) req = req.field('alt', parts.alt)
      if (parts.visibility !== undefined) req = req.field('visibility', parts.visibility)
      if (parts.folder !== undefined) req = req.field('folder', parts.folder)
      return typeof file === 'string'
        ? req.attach('file', join(FIXTURES, file))
        : req.attach('file', file[0], file[1])
    },
    list: (params = {}) => {
      const search = new URLSearchParams()
      for (const [name, value] of Object.entries(params)) {
        if (value === undefined) continue
        for (const one of Array.isArray(value) ? value : [value]) search.append(name, String(one))
      }
      const rendered = search.toString()
      return send('get', `${base}${rendered ? `?${rendered}` : ''}`)
    },
    get: (id) => send('get', `${base}/${id}`),
    patch: (id, body) => send('patch', `${base}/${id}`).send(body),
    del: (id) => send('delete', `${base}/${id}`),
    references: (id) => send('get', `${base}/${id}/references`),
  }
}

/** The four import routes of one project, bound to one set of credentials. */
export type ImportClient = {
  stage: (body: unknown) => request.Test
  get: (id: string) => request.Test
  /** One asset's bytes, raw, as the CLI sends them. */
  bytes: (id: string, assetId: string, body: Buffer, type?: string) => request.Test
  commit: (id: string, body?: unknown) => request.Test
  abort: (id: string) => request.Test
}

/**
 * A client for one project's import routes, as one actor.
 *
 * Separate from `assets()` and `docs()` for the reason `sync()` is separate
 * from both: these are the routes only `quillet restore` calls, and a suite
 * proving that a key without `content:publish` may not commit wants to build
 * the client per actor.
 */
export function imports(app: INestApplication, auth: TestAuth, projectSlug: string): ImportClient {
  const base = `/api/v1/projects/${projectSlug}/import`
  const send = (method: 'get' | 'delete', path: string) =>
    authorize(request(app.getHttpServer())[method](path), auth)
  return {
    stage: (body) => authorize(request(app.getHttpServer()).post(base), auth).send(body as object),
    get: (id) => send('get', `${base}/${id}`),
    bytes: (id, assetId, body, type = 'application/octet-stream') =>
      authorize(request(app.getHttpServer()).put(`${base}/${id}/assets/${assetId}`), auth)
        .set('Content-Type', type)
        .send(body),
    commit: (id, body = {}) =>
      authorize(request(app.getHttpServer()).post(`${base}/${id}/commit`), auth).send(
        body as object,
      ),
    abort: (id) => send('delete', `${base}/${id}`),
  }
}

export type SeedWebhookOptions = {
  projectId: string | Types.ObjectId
  events: string[]
  /** `null` for every environment. */
  envIds?: (string | Types.ObjectId)[] | null
  url?: string
  name?: string
  active?: boolean
}

export type TestWebhook = { id: string; secret: string; url: string }

/**
 * Writes a subscription straight through the model, sealed under the app's
 * own `SecretBox` so the worker can open it.
 *
 * Past the API on purpose: the outbox and the worker are built before the
 * routes are, and a delivery suite should not depend on the management API it
 * is not testing. Everything a real owner could do goes through HTTP.
 */
export async function seedWebhook(
  app: INestApplication,
  options: SeedWebhookOptions,
): Promise<TestWebhook> {
  const subscriptions = app.get<Model<WebhookSubscriptionDocument>>(
    getModelToken(WebhookSubscriptionSchemaClass.name),
  )
  const box = app.get(SecretBox)
  const id = new Types.ObjectId()
  const secret = 'whsec_' + randomBytes(32).toString('base64url')
  const url = options.url ?? 'http://127.0.0.1:9/never-reached'
  await subscriptions.create({
    _id: id,
    projectId: new Types.ObjectId(options.projectId),
    name: options.name ?? 'Seeded',
    url,
    events: options.events,
    envIds:
      options.envIds === undefined || options.envIds === null
        ? null
        : options.envIds.map((e) => new Types.ObjectId(e)),
    active: options.active ?? true,
    secretEnc: box.seal(secret, id.toString()),
    createdBy: 'user:000000000000000000000000',
  })
  return { id: id.toString(), secret, url }
}

export type SeedDeliveryOptions = {
  subscriptionId: string
  projectId: string | Types.ObjectId
  envId?: string | Types.ObjectId | null
  event?: string
  data?: unknown
  /** Defaults to now — due at once. */
  nextAttemptAt?: Date
  maxAttempts?: number
}

/**
 * A pending row, straight through the model, for a suite that wants to drive
 * the worker without publishing anything first.
 */
export async function seedDelivery(
  app: INestApplication,
  options: SeedDeliveryOptions,
): Promise<string> {
  const deliveries = app.get<Model<WebhookDeliveryDocument>>(
    getModelToken(WebhookDeliverySchemaClass.name),
  )
  const now = options.nextAttemptAt ?? new Date()
  const id = newUlid(now.getTime())
  await deliveries.create({
    _id: id,
    projectId: new Types.ObjectId(options.projectId),
    subscriptionId: new Types.ObjectId(options.subscriptionId),
    event: options.event ?? 'content.published',
    envId: options.envId ? new Types.ObjectId(options.envId) : null,
    payload: {
      occurredAt: now,
      data: options.data ?? { items: [{ key: 'landing/hero', locale: 'en', version: 1 }] },
    },
    status: 'pending',
    attempts: 0,
    maxAttempts: options.maxAttempts ?? (options.event === 'ping' ? 1 : 6),
    nextAttemptAt: now,
    createdAt: now,
    log: [],
  })
  return id
}

/** The parameters the deliveries listing understands, as a client may send them. */
export type DeliveriesParams = { status?: string; limit?: number | string; cursor?: string }

/**
 * A webhook as the management API answers it — `secret` only on a create or a
 * rotate. Named so a suite reading `created.body` has something to hold it by.
 */
export type TestWebhookView = {
  id: string
  name: string
  url: string
  events: string[]
  envs: string[] | null
  active: boolean
  paused: { at: string; reason: string } | null
  lastDelivery: { at: string; status: string; code: number | null } | null
  consecutiveFailures: number
  verifySnippet: string
  createdBy: string
  createdAt: string
  updatedAt: string
  /** Present on `POST` and `rotate-secret` only. */
  secret?: string
}

/** Every webhook route of one project, as one owner. */
export type WebhooksClient = {
  list: () => request.Test
  create: (body: unknown) => request.Test
  get: (id: string) => request.Test
  patch: (id: string, body: unknown) => request.Test
  del: (id: string) => request.Test
  rotate: (id: string) => request.Test
  test: (id: string) => request.Test
  deliveries: (id: string, params?: DeliveriesParams) => request.Test
  delivery: (id: string, deliveryId: string) => request.Test
  redeliver: (id: string, deliveryId: string) => request.Test
}

/**
 * A client for one project's webhook routes, as one actor.
 *
 * Ten routes over four path shapes: assembled here rather than in each suite,
 * for the reason `docs()` is — a typo in one suite's template string would
 * look exactly like a bug in the API.
 */
export function webhooks(
  app: INestApplication,
  auth: TestAuth,
  projectSlug: string,
): WebhooksClient {
  const base = `/api/v1/projects/${projectSlug}/webhooks`
  const send = (method: 'get' | 'delete' | 'post' | 'patch', path: string, body?: unknown) => {
    const req = authorize(request(app.getHttpServer())[method](path), auth)
    return body === undefined ? req : req.send(body as object)
  }
  return {
    list: () => send('get', base),
    create: (body) => send('post', base, body),
    get: (id) => send('get', `${base}/${id}`),
    patch: (id, body) => send('patch', `${base}/${id}`, body),
    del: (id) => send('delete', `${base}/${id}`),
    rotate: (id) => send('post', `${base}/${id}/rotate-secret`),
    test: (id) => send('post', `${base}/${id}/test`),
    deliveries: (id, params = {}) => send('get', `${base}/${id}/deliveries${query({ ...params })}`),
    delivery: (id, deliveryId) => send('get', `${base}/${id}/deliveries/${deliveryId}`),
    redeliver: (id, deliveryId) => send('post', `${base}/${id}/deliveries/${deliveryId}/redeliver`),
  }
}

export type PreviewTokensClient = {
  mint: (body: { key?: string; locale?: string }) => request.Test
}

/** The mint route of one environment, as whoever `auth` names. */
export function previewTokens(
  app: INestApplication,
  auth: TestAuth,
  projectSlug: string,
  envKey: string,
): PreviewTokensClient {
  const path = `/api/v1/projects/${projectSlug}/envs/${envKey}/preview-tokens`
  return {
    mint: (body) => authorize(request(app.getHttpServer()).post(path), auth).send(body),
  }
}
