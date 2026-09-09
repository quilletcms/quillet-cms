import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import { createHash } from 'node:crypto'
import { Types, type Model } from 'mongoose'
import request from 'supertest'
import { INDEX_SEGMENT } from '../../src/documents/key.util'
import {
  DocumentVersion as DocumentVersionSchemaClass,
  type DocumentVersionDocument,
} from '../../src/documents/schemas/document-version.schema'
import {
  Document as DocumentSchemaClass,
  type DocumentDocument,
} from '../../src/documents/schemas/document.schema'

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
 * is: the owner membership and the default `main` environment are created by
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
    defaultLocale: overrides.defaultLocale ?? 'en',
    locales: overrides.locales ?? ['en'],
    ...(overrides.settings ? { settings: overrides.settings } : {}),
  }

  const created = await request(app.getHttpServer())
    .post('/api/v1/projects')
    .set('Cookie', cookie)
    .send(body)
  if (created.status !== 201) {
    throw new Error(
      `createProject: expected 201, got ${created.status} ${JSON.stringify(created.body)}`,
    )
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
    throw new Error(`createKey: expected 201, got ${created.status} ${JSON.stringify(created.body)}`)
  }
  return created.body as TestKey
}

/** The `Authorization` header value a key authenticates with. */
export function basicAuth(keyId: string, secret: string): string {
  return 'Basic ' + Buffer.from(`${keyId}:${secret}`).toString('base64')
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
  /** Defaults to `en`, which is what `createProject` gives a project. */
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
  { projectId, envId, folder, settings, locale = 'en' }: SeedIndexOptions,
): Promise<{ documentId: string; versionId: string }> {
  const documents = app.get<Model<DocumentDocument>>(getModelToken(DocumentSchemaClass.name))
  const versions = app.get<Model<DocumentVersionDocument>>(
    getModelToken(DocumentVersionSchemaClass.name),
  )

  const created = await documents.create({
    projectId: new Types.ObjectId(projectId),
    envId: new Types.ObjectId(envId),
    key: `${folder}${INDEX_SEGMENT}`,
    locale,
    type: 'json',
    createdBy: 'user:000000000000000000000000',
  })

  const version = await versions.create({
    documentId: created._id,
    projectId: created.projectId,
    envId: created.envId,
    number: 1,
    content: settings,
    contentHash: createHash('sha256')
      .update(JSON.stringify(settings) ?? 'undefined')
      .digest('hex'),
    createdBy: created.createdBy,
  })

  created.currentVersionId = version._id
  await created.save()

  return { documentId: created._id.toString(), versionId: version._id.toString() }
}
