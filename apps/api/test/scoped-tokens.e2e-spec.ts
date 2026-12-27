import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { Types } from 'mongoose'
import request from 'supertest'
import type { Actor } from '../src/auth/actor'
import { bearerOf } from '../src/auth/guards/personal-token.guard'
import { SCOPES_DO_NOT_COVER } from '../src/auth/guards/scoped-token'
import { authoriseActor } from '../src/projects/guards/authorise'
import { NO_SUCH_PROJECT, OWNER_IS_A_PERSON } from '../src/projects/guards/project-role.guard'
import type { Scope } from '../src/keys/scopes'
import type { MembershipDocument } from '../src/projects/schemas/membership.schema'
import { assets, createProject, docs, registerAndLogin } from './helpers/factory'
import { withTestApp } from './setup'

type MintedToken = { tokenId: string; secret: string }

type Operation = {
  operationId: string
  security?: Record<string, string[]>[]
  'x-connected-app'?: boolean
}

const METHODS = ['get', 'put', 'post', 'patch', 'delete'] as const
type Method = (typeof METHODS)[number]

/**
 * Every management operation in the committed contract, deletions last.
 *
 * Read from `openapi.json` rather than listed here, which is the point of the
 * walk: a route added later is in it the moment the contract is regenerated,
 * and is closed to a scoped token unless it names itself open (design §5.5).
 * Deletions go last so that a walk with a token that may delete — the seeded
 * document, for a writer — cannot change what the routes after it answer.
 */
function operations(): { method: Method; path: string; op: Operation }[] {
  const document = JSON.parse(
    readFileSync(resolve(__dirname, '../../../openapi.json'), 'utf8'),
  ) as { paths: Record<string, Partial<Record<Method, Operation>>> }
  const found: { method: Method; path: string; op: Operation }[] = []
  for (const [path, item] of Object.entries(document.paths)) {
    if (!path.startsWith('/api/v1')) continue
    for (const method of METHODS) {
      const op = item[method]
      if (op) found.push({ method, path, op })
    }
  }
  return [
    ...found.filter(({ method }) => method !== 'delete'),
    ...found.filter(({ method }) => method === 'delete'),
  ]
}

/** The credentials an operation documents, by scheme name. */
function schemesOf(op: Operation): Set<string> {
  return new Set((op.security ?? []).flatMap((requirement) => Object.keys(requirement)))
}

/**
 * Scoped tokens on the management API (design §5.5): authorised by the key
 * ladder, with the person's memberships deciding which projects exist, and
 * confined to the routes that carry `connectedApp: true`.
 */
describe('scoped tokens', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())

  let ownerCookie: string[]
  let viewerId: string
  let assetId: string
  let folderId: string

  let readOnly: MintedToken
  let writer: MintedToken
  let full: MintedToken
  let viewerWriter: MintedToken
  let strangerFull: MintedToken
  let terminal: MintedToken

  const asBearer = (minted: MintedToken) => `Bearer ${bearerOf(minted.tokenId, minted.secret)}`

  async function mint(cookie: string[], body: Record<string, unknown>): Promise<MintedToken> {
    const res = await http().post('/api/v1/auth/tokens').set('Cookie', cookie).send(body)
    expect(res.status).toBe(201)
    return res.body as MintedToken
  }

  /** `{project}` and friends, filled with the seeded fixtures. */
  function fill(path: string): string {
    const values: Record<string, string> = {
      project: 'acme',
      env: 'prod',
      key: 'docs/intro',
      id: assetId,
      name: 'article',
      folderId,
      userId: viewerId,
      keyId: 'x',
      group: 'x',
      importId: 'x',
      deliveryId: 'x',
      slug: 'x',
    }
    return path.replace(/\{(\w+)\}/g, (_, name: string) => {
      const value = values[name]
      if (value === undefined) throw new Error(`fill: no value for {${name}} in ${path}`)
      return value
    })
  }

  function call(method: Method, path: string, auth: string) {
    const req = http()[method](path).set('Authorization', auth)
    return method === 'get' || method === 'delete' ? req : req.send({})
  }

  beforeAll(async () => {
    ctx = await withTestApp()
    const owner = await registerAndLogin(ctx.app)
    ownerCookie = owner.cookie
    await createProject(ctx.app, ownerCookie, { slug: 'acme', name: 'Acme' })

    const upload = await assets(ctx.app, ownerCookie, 'acme').upload('pixel.png').expect(201)
    assetId = upload.body.id as string
    const folder = await http()
      .post('/api/v1/projects/acme/folders')
      .set('Cookie', ownerCookie)
      .send({ name: 'Brand' })
      .expect(201)
    folderId = folder.body.id as string

    const viewer = await registerAndLogin(ctx.app)
    viewerId = viewer.user.id
    await http()
      .post('/api/v1/projects/acme/members')
      .set('Cookie', ownerCookie)
      .send({ email: viewer.user.email, role: 'viewer' })
      .expect(201)
    const stranger = await registerAndLogin(ctx.app)

    readOnly = await mint(ownerCookie, { name: 'read', app: 'Reader', scopes: ['content:read'] })
    writer = await mint(ownerCookie, {
      name: 'write',
      app: 'Writer',
      scopes: ['content:read', 'content:write'],
    })
    const everything = ['content:read', 'content:write', 'content:publish']
    full = await mint(ownerCookie, { name: 'full', app: 'Full', scopes: everything })
    viewerWriter = await mint(viewer.cookie, {
      name: 'viewer write',
      app: 'Viewer',
      scopes: ['content:read', 'content:write'],
    })
    strangerFull = await mint(stranger.cookie, { name: 'stranger', app: 'S', scopes: everything })
    terminal = await mint(ownerCookie, { name: 'terminal' })
  })

  // The writer and full walks may delete the seeded document; every test starts
  // with it present, so no test depends on the order the walks ran in.
  beforeEach(async () => {
    await docs(ctx.app, ownerCookie, 'acme', 'prod')
      .put('docs/intro', 'en-US', { type: 'json', content: { title: 'Intro' } })
      .expect(200)
  })

  afterAll(async () => {
    await ctx?.close()
  })

  describe.each([
    ['a read-only', () => readOnly],
    ['a read+write', () => writer],
    ['a full', () => full],
  ])('the route walk, with %s token', (_label, token) => {
    it('closes every route that does not name itself open to a connected app', async () => {
      // Every route that answers otherwise, collected rather than asserted one
      // at a time, so a failure names all of them at once.
      const wrong: string[] = []
      for (const { method, path, op } of operations()) {
        const schemes = schemesOf(op)
        // A credential neither opens nor closes a public route.
        if (schemes.size === 0) continue
        const res = await call(method, fill(path), asBearer(token()))
        const message: unknown = res.body?.message
        const answer = `${method.toUpperCase()} ${path} → ${res.status} ${String(message)}`

        if (op['x-connected-app']) {
          if (message === SCOPES_DO_NOT_COVER) wrong.push(answer)
        } else if (schemes.has('basic')) {
          // Behind `ActorGuard`, which takes the token and then refuses it.
          if (res.body?.error !== 'forbidden' || message !== SCOPES_DO_NOT_COVER) wrong.push(answer)
        } else {
          // Documented as session-only. Some of these sit behind `SessionGuard`,
          // which never reads a token at all and answers 401; the rest sit
          // behind `ActorGuard` and are documented session-only because a key
          // can never pass their role (owner) or their handler's refusal (the
          // token routes). Either way the token is refused — and if it got as
          // far as `ActorGuard`, refused for the one reason this suite is about.
          const refused =
            res.status === 401 || (res.status === 403 && message === SCOPES_DO_NOT_COVER)
          if (!refused) wrong.push(answer)
        }
      }
      expect(wrong).toEqual([])
    })
  })

  it('never answers a flagged route with a 403 or a 401 for a full-scope owner token', async () => {
    const wrong: string[] = []
    for (const { method, path, op } of operations()) {
      if (!op['x-connected-app']) continue
      const res = await call(method, fill(path), asBearer(full))
      if (res.status === 401 || res.status === 403) {
        wrong.push(`${method.toUpperCase()} ${path} → ${res.status} ${String(res.body?.message)}`)
      }
    }
    expect(wrong).toEqual([])
  })

  it('flags exactly the routes the scope table promises', () => {
    const flagged = operations()
      .filter(({ op }) => op['x-connected-app'])
      .map(({ op }) => op.operationId)
      .sort()
    expect(flagged).toEqual(
      [
        'auth.me',
        'locales.list',
        'projects.get',
        'environments.list',
        'environments.get',
        'schemas.types',
        'schemas.list',
        'schemas.validate',
        'documents.list',
        'documents.get',
        'documents.put',
        'documents.delete',
        'documents.versions',
        'documents.references',
        'documents.translations',
        'documents.workQueue',
        'documents.lakeFields',
        'publishing.publish',
        'publishing.unpublish',
        'publishing.impact',
        'assets.list',
        'assets.get',
        'assets.references',
        'folders.list',
      ].sort(),
    )
  })

  it('a read-only token can read but not write or publish', async () => {
    const api = docs(ctx.app, asBearer(readOnly), 'acme', 'prod')
    const read = await api.get('docs/intro', 'en-US').expect(200)
    expect(read.body.content).toEqual({ title: 'Intro' })

    const write = await api
      .put('docs/intro', 'en-US', { type: 'json', content: { title: 'Changed' } })
      .expect(403)
    expect(write.body.message).toBe('This needs the content:write scope.')

    const publish = await api.publish([{ key: 'docs/intro', locale: 'en-US' }]).expect(403)
    expect(publish.body.message).toBe('This needs the content:publish scope.')
  })

  it('a write-scoped token writes, and only a publish-scoped one publishes', async () => {
    const asWriter = docs(ctx.app, asBearer(writer), 'acme', 'prod')
    await asWriter
      .put('docs/intro', 'en-US', { type: 'json', content: { title: 'Written' } })
      .expect(200)
    const refused = await asWriter.publish([{ key: 'docs/intro', locale: 'en-US' }]).expect(403)
    expect(refused.body.message).toBe('This needs the content:publish scope.')

    await docs(ctx.app, asBearer(full), 'acme', 'prod')
      .publish([{ key: 'docs/intro', locale: 'en-US' }])
      .expect(200)
  })

  it("a viewer's write-scoped token still cannot write", async () => {
    const api = docs(ctx.app, asBearer(viewerWriter), 'acme', 'prod')
    await api.get('docs/intro', 'en-US').expect(200)
    const res = await api
      .put('docs/intro', 'en-US', { type: 'json', content: { title: 'Nope' } })
      .expect(403)
    expect(res.body.message).toBe('This needs the content:write scope.')
  })

  it('a non-member hears that the project does not exist', async () => {
    const res = await http()
      .get('/api/v1/projects/acme')
      .set('Authorization', asBearer(strangerFull))
      .expect(404)
    expect(res.body.message).toBe(NO_SUCH_PROJECT)
  })

  it("a scoped token is nobody's owner", async () => {
    const rename = await http()
      .patch('/api/v1/projects/acme')
      .set('Authorization', asBearer(full))
      .send({ name: 'Taken' })
      .expect(403)
    expect(rename.body.message).toBe(SCOPES_DO_NOT_COVER)

    const environment = await http()
      .post('/api/v1/projects/acme/environments')
      .set('Authorization', asBearer(full))
      .send({ key: 'staging' })
      .expect(403)
    expect(environment.body.message).toBe(SCOPES_DO_NOT_COVER)
  })

  it('a scoped token cannot manage tokens or reach the account routes', async () => {
    const list = await http()
      .get('/api/v1/auth/tokens')
      .set('Authorization', asBearer(full))
      .expect(403)
    expect(list.body.message).toBe(SCOPES_DO_NOT_COVER)

    const password = await http()
      .post('/api/v1/auth/password')
      .set('Authorization', asBearer(full))
      .send({ newPassword: 'another long enough passphrase' })
      .expect(403)
    expect(password.body.message).toBe(SCOPES_DO_NOT_COVER)
  })

  it('a scoped token can say who it is', async () => {
    const res = await http()
      .get('/api/v1/auth/me')
      .set('Authorization', asBearer(readOnly))
      .expect(200)
    expect(res.body).toMatchObject({ kind: 'user', via: 'token' })
  })

  it('an unscoped token is untouched', async () => {
    await http()
      .patch('/api/v1/projects/acme')
      .set('Authorization', asBearer(terminal))
      .send({ name: 'Acme Inc' })
      .expect(200)
    await http().get('/api/v1/about').set('Authorization', asBearer(terminal)).expect(200)
  })

  /**
   * The function itself, for the answers no flagged route can reach: every
   * owner route is unflagged, so `ActorGuard` refuses a scoped token before
   * the role is ever asked about — but the MCP tools call this directly.
   */
  describe('authoriseActor', () => {
    const membership = (role: 'owner' | 'editor' | 'viewer') =>
      ({ role }) as unknown as MembershipDocument
    const scoped = (scopes: Scope[]): Actor => ({
      kind: 'user',
      userId: new Types.ObjectId().toString(),
      via: 'token',
      tokenId: 'qt_x',
      scopes,
    })
    const refusal = (fn: () => void) => {
      try {
        fn()
      } catch (err) {
        return err
      }
      return undefined
    }

    it('refuses the owner role to a scoped token, even an owner’s', () => {
      const err = refusal(() =>
        authoriseActor(
          scoped(['content:read', 'content:write', 'content:publish']),
          membership('owner'),
          {
            role: 'owner',
            scopes: [],
          },
        ),
      )
      expect(err).toBeInstanceOf(ForbiddenException)
      expect((err as ForbiddenException).message).toBe(SCOPES_DO_NOT_COVER)
    })

    it('needs the scope held literally and the role behind it', () => {
      const owner = membership('owner')
      expect(
        refusal(() =>
          authoriseActor(scoped(['content:read']), owner, { scopes: ['content:publish'] }),
        ),
      ).toBeInstanceOf(ForbiddenException)
      expect(
        refusal(() =>
          authoriseActor(scoped(['content:publish']), membership('viewer'), {
            scopes: ['content:publish'],
          }),
        ),
      ).toBeInstanceOf(ForbiddenException)
      expect(
        refusal(() =>
          authoriseActor(scoped(['content:publish']), membership('editor'), {
            role: 'viewer',
            scopes: ['content:publish'],
          }),
        ),
      ).toBeUndefined()
    })

    it('hears no such project without a membership', () => {
      const err = refusal(() => authoriseActor(scoped(['content:read']), null, { scopes: [] }))
      expect(err).toBeInstanceOf(NotFoundException)
      expect((err as NotFoundException).message).toBe(NO_SUCH_PROJECT)
    })

    it('answers a key exactly as the guard always has', () => {
      const key: Actor = {
        kind: 'key',
        keyId: 'k',
        projectId: 'p',
        envId: null,
        keyKind: 'cli',
        scopes: ['content:read'],
      }
      const err = refusal(() => authoriseActor(key, null, { role: 'owner', scopes: [] }))
      expect((err as ForbiddenException).message).toBe(OWNER_IS_A_PERSON)
      expect(
        refusal(() => authoriseActor(key, null, { role: 'viewer', scopes: ['content:read'] })),
      ).toBeUndefined()
    })
  })
})
