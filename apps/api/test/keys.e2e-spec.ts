import { Controller, Get, Req, UseGuards } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import type { Request } from 'express'
import type { Model } from 'mongoose'
import request from 'supertest'
import { AuthModule } from '../src/auth/auth.module'
import { ActorGuard } from '../src/auth/guards/actor.guard'
import { KeysModule } from '../src/keys/keys.module'
import { ApiKey, type ApiKeyDocument } from '../src/keys/schemas/api-key.schema'
import { ProjectRoleGuard } from '../src/projects/guards/project-role.guard'
import { RequireRole } from '../src/projects/guards/require-role.decorator'
import { RequireScope } from '../src/projects/guards/require-scope.decorator'
import { ProjectsModule } from '../src/projects/projects.module'
import { basicAuth, createKey, createProject, registerAndLogin } from './helpers/factory'
import { withTestApp } from './setup'

/**
 * No shipped route needs a scope yet — content arrives in a later task — so the
 * decorator is exercised through a controller the harness mounts alongside the
 * real ones, behind the same two guards a real route would use.
 */
@Controller('api/v1/projects/:project/scope-probe')
@UseGuards(ActorGuard, ProjectRoleGuard)
class ScopeProbeController {
  /** Role only: what every project-scoped read looks like today. */
  @Get('open')
  @RequireRole('viewer')
  open(@Req() req: Request) {
    return whoami(req)
  }

  /** Role only again, one rung up: what a key satisfies with a scope. */
  @Get('editor')
  @RequireRole('editor')
  editor(@Req() req: Request) {
    return whoami(req)
  }

  @Get('publish')
  @RequireRole('viewer')
  @RequireScope('content:publish')
  publish(@Req() req: Request) {
    return whoami(req)
  }

  /** Stacked on purpose: repeating the decorator must add, not replace. */
  @Get('read-and-write')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @RequireScope('content:write')
  readAndWrite(@Req() req: Request) {
    return whoami(req)
  }
}

function whoami(req: Request) {
  return { actor: req.actor?.kind ?? null, membership: req.membership ? 'present' : null }
}

describe('api keys', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())

  /** The owner of `quillet`, and an editor in the same project. */
  let cookie: string[]
  let editorCookie: string[]

  /** Carried between the tests below: the secret exists only in this variable. */
  let keyId: string
  let secret: string

  beforeAll(async () => {
    ctx = await withTestApp()
    const owner = await registerAndLogin(ctx.app)
    cookie = owner.cookie
    await createProject(ctx.app, cookie, { slug: 'quillet', name: 'Quillet' })

    const editor = await registerAndLogin(ctx.app)
    editorCookie = editor.cookie
    await request(ctx.app.getHttpServer())
      .post('/api/v1/projects/quillet/members')
      .set('Cookie', cookie)
      .send({ email: editor.user.email, role: 'editor' })
      .expect(201)
  })
  afterAll(async () => {
    await ctx?.close()
  })

  it('returns the secret exactly once, at creation', async () => {
    const created = await http()
      .post('/api/v1/projects/quillet/keys')
      .set('Cookie', cookie)
      .send({ name: 'CI', kind: 'cli', scopes: ['content:read', 'content:write'] })
      .expect(201)
    expect(created.body.secret).toMatch(/^qs_/)
    secret = created.body.secret
    keyId = created.body.keyId

    const list = await http().get('/api/v1/projects/quillet/keys').set('Cookie', cookie).expect(200)
    expect(list.body[0].secret).toBeUndefined()
    expect(list.body[0]).toMatchObject({ keyId, name: 'CI' })
  })

  it('binds a cli key to one environment when asked', async () => {
    const res = await http()
      .post('/api/v1/projects/quillet/keys')
      .set('Cookie', cookie)
      .send({ name: 'CI prod', kind: 'cli', scopes: ['content:write'], env: 'prod' })
      .expect(201)
    expect(res.body).toMatchObject({ kind: 'cli', env: 'prod' })
  })

  it('still refuses a cli key bound to an environment the project does not have', async () => {
    const res = await http()
      .post('/api/v1/projects/quillet/keys')
      .set('Cookie', cookie)
      .send({ name: 'CI nope', kind: 'cli', scopes: ['content:write'], env: 'nope' })
      .expect(422)
    expect(res.body.fields).toEqual({ env: 'This project has no environment with that key.' })
  })

  it('authenticates a request with the key and rejects a wrong secret', async () => {
    await http()
      .get('/api/v1/projects/quillet/environments')
      .set('Authorization', basicAuth(keyId, secret))
      .expect(200)
    await http()
      .get('/api/v1/projects/quillet/environments')
      .set('Authorization', basicAuth(keyId, 'qs_wrong'))
      .expect(401)
  })

  it('requires a delivery key to be bound to an environment', async () => {
    const res = await http()
      .post('/api/v1/projects/quillet/keys')
      .set('Cookie', cookie)
      .send({ name: 'Web', kind: 'delivery', scopes: ['content:read'] })
      .expect(422)
    expect(res.body.fields.env).toMatch(/environment/i)
  })

  it('refuses to grant a delivery key a write scope', async () => {
    const res = await http()
      .post('/api/v1/projects/quillet/keys')
      .set('Cookie', cookie)
      .send({ name: 'Web', kind: 'delivery', env: 'prod', scopes: ['content:write'] })
      .expect(422)
    expect(res.body.fields.scopes).toMatch(/read/i)
  })

  it('stops accepting a revoked key immediately', async () => {
    await http().delete(`/api/v1/projects/quillet/keys/${keyId}`).set('Cookie', cookie).expect(204)
    await http()
      .get('/api/v1/projects/quillet/environments')
      .set('Authorization', basicAuth(keyId, secret))
      .expect(401)
  })

  it('only project owners may mint keys', async () => {
    await http()
      .post('/api/v1/projects/quillet/keys')
      .set('Cookie', editorCookie)
      .send({ name: 'Nope', kind: 'cli', scopes: ['content:read'] })
      .expect(403)
  })
})

describe('api key authorisation', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())

  /** The owner of both projects, plus an editor and a viewer in `quillet`. */
  let cookie: string[]
  let editorCookie: string[]
  let viewerCookie: string[]

  /** One key per interesting shape, all for `quillet` unless said otherwise. */
  let read: { keyId: string; secret: string }
  let write: { keyId: string; secret: string }
  let publish: { keyId: string; secret: string }
  let delivery: { keyId: string; secret: string }
  let elsewhere: { keyId: string; secret: string }

  const asKey = (key: { keyId: string; secret: string }) => basicAuth(key.keyId, key.secret)

  beforeAll(async () => {
    ctx = await withTestApp({
      controllers: [ScopeProbeController],
      // Nest builds a controller's guards in the module that declares it, so
      // the root test module needs whatever those guards are made of. Importing
      // a module the app already has shares its one instance.
      imports: [AuthModule, KeysModule, ProjectsModule],
    })
    const owner = await registerAndLogin(ctx.app)
    cookie = owner.cookie
    await createProject(ctx.app, cookie, { slug: 'quillet', name: 'Quillet' })
    await createProject(ctx.app, cookie, { slug: 'elsewhere', name: 'Elsewhere' })

    for (const [role, assign] of [
      ['editor', (c: string[]) => (editorCookie = c)],
      ['viewer', (c: string[]) => (viewerCookie = c)],
    ] as const) {
      const member = await registerAndLogin(ctx.app)
      assign(member.cookie)
      await http()
        .post('/api/v1/projects/quillet/members')
        .set('Cookie', cookie)
        .send({ email: member.user.email, role })
        .expect(201)
    }

    read = await createKey(ctx.app, cookie, 'quillet', { name: 'Read', scopes: ['content:read'] })
    write = await createKey(ctx.app, cookie, 'quillet', {
      name: 'Write',
      scopes: ['content:read', 'content:write'],
    })
    publish = await createKey(ctx.app, cookie, 'quillet', {
      name: 'Publish',
      scopes: ['content:publish'],
    })
    delivery = await createKey(ctx.app, cookie, 'quillet', {
      name: 'Website',
      kind: 'delivery',
      env: 'prod',
      scopes: ['content:read'],
    })
    elsewhere = await createKey(ctx.app, cookie, 'elsewhere', { name: 'Other project' })
  })
  afterAll(async () => {
    await ctx?.close()
  })
  afterEach(() => {
    jest.restoreAllMocks()
  })

  describe('ActorGuard', () => {
    it('accepts a session or a key, and refuses a request with neither', async () => {
      await http().get('/api/v1/projects/quillet/environments').set('Cookie', cookie).expect(200)
      await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', asKey(read))
        .expect(200)
      await http().get('/api/v1/projects/quillet/environments').expect(401)
    })

    it('accepts a key even when a stale session cookie rides along with it', async () => {
      await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Cookie', ['quillet_session=no-longer-a-session'])
        .set('Authorization', asKey(read))
        .expect(200)
    })

    it('leaves no actor behind for a request it refuses', async () => {
      await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Cookie', ['quillet_session=no-longer-a-session'])
        .expect(401)
    })
  })

  describe('key actors', () => {
    it('lets any CLI key through a viewer route, whatever its scopes', async () => {
      // `publish` holds no `content:read` at all: reading the project's shape
      // is what membership-equivalent access means, not a scope.
      const res = await http()
        .get('/api/v1/projects/quillet/scope-probe/open')
        .set('Authorization', asKey(publish))
        .expect(200)
      expect(res.body).toEqual({ actor: 'key', membership: null })
    })

    it('needs content:write for an editor route', async () => {
      const refused = await http()
        .get('/api/v1/projects/quillet/scope-probe/editor')
        .set('Authorization', asKey(read))
        .expect(403)
      expect(refused.body.message).toMatch(/content:write/)

      await http()
        .get('/api/v1/projects/quillet/scope-probe/editor')
        .set('Authorization', asKey(write))
        .expect(200)
    })

    it('never sees the member list, however scoped: it is a session route', async () => {
      // The list carries every member's email address, and `editor` maps to
      // `content:write` for a key — so a CI credential minted to push content
      // could read the team's addresses. It is a route about *people*, and a
      // key is nobody.
      const none = await http().get('/api/v1/projects/quillet/members').expect(401)
      for (const key of [read, write, publish]) {
        const refused = await http()
          .get('/api/v1/projects/quillet/members')
          .set('Authorization', asKey(key))
          .expect(401)
        // 401, and the same one a request with no credential gets: the guard
        // in front is `SessionGuard`, exactly as on `POST /projects`, and a
        // key does not reach the point where a role could be discussed.
        expect(refused.body).toEqual(none.body)
      }
    })

    it('never satisfies an owner route, however scoped', async () => {
      const environment = await http()
        .post('/api/v1/projects/quillet/environments')
        .set('Authorization', asKey(write))
        .send({ key: 'staging', name: 'Staging' })
        .expect(403)
      expect(environment.body.message).toMatch(/owner/i)

      // Including the key routes themselves: a key cannot mint or list keys.
      await http()
        .get('/api/v1/projects/quillet/keys')
        .set('Authorization', asKey(write))
        .expect(403)
      await http()
        .post('/api/v1/projects/quillet/keys')
        .set('Authorization', asKey(write))
        .send({ name: 'Self-issued', kind: 'cli', scopes: ['content:read'] })
        .expect(403)
    })

    it('refuses a delivery key on the management API', async () => {
      const res = await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', asKey(delivery))
        .expect(403)
      expect(res.body.message).toMatch(/delivery/i)
    })

    it('hears "no such project" when pointed at another project', async () => {
      const other = await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', asKey(elsewhere))
      const missing = await http()
        .get('/api/v1/projects/no-such-thing/environments')
        .set('Authorization', asKey(elsewhere))
      expect(other.status).toBe(404)
      expect(other.body).toEqual(missing.body)
    })
  })

  describe('an environment-bound cli key', () => {
    /** Basic auth for a key bound to `prod`, and for a project-wide one. */
    let bound: string
    let free: string

    beforeAll(async () => {
      await http()
        .post('/api/v1/projects/quillet/environments')
        .set('Cookie', cookie)
        .send({ key: 'staging', name: 'Staging' })
        .expect(201)
      const prod = await createKey(ctx.app, cookie, 'quillet', {
        name: 'prod only',
        scopes: ['content:read', 'content:write'],
        env: 'prod',
      })
      const any = await createKey(ctx.app, cookie, 'quillet', {
        name: 'anywhere',
        scopes: ['content:read', 'content:write'],
      })
      bound = asKey(prod)
      free = asKey(any)
    })

    it('writes to its own environment', async () => {
      await http()
        .put('/api/v1/projects/quillet/envs/prod/documents/landing/hero')
        .set('Authorization', bound)
        .send({ type: 'json', content: { v: 1 } })
        .expect(200)
    })

    it('is refused on every other environment, and says why', async () => {
      const res = await http()
        .put('/api/v1/projects/quillet/envs/staging/documents/landing/hero')
        .set('Authorization', bound)
        .send({ type: 'json', content: { v: 1 } })
        .expect(403)
      expect(res.body).toEqual({
        error: 'forbidden',
        message: 'This key is bound to another environment.',
      })
    })

    it('still reads the project-level environment list', async () => {
      // The binding governs what the key may act on, not what it may see of
      // its own project (spec §4.7): a CLI resolving `--env` has to be able to
      // ask which environments exist, and the list names them without
      // exposing anything inside the ones this key may not touch.
      const res = await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', bound)
        .expect(200)
      expect(res.body.map((environment: { key: string }) => environment.key)).toEqual(
        expect.arrayContaining(['prod', 'staging']),
      )
    })

    it('a project-wide key still reaches both', async () => {
      for (const env of ['prod', 'staging']) {
        await http()
          .put(`/api/v1/projects/quillet/envs/${env}/documents/landing/free`)
          .set('Authorization', free)
          .send({ type: 'json', content: { v: 1 } })
          .expect(200)
      }
    })

    it('is still not a delivery key', async () => {
      await http()
        .get('/d/v1/quillet/prod/content/landing/hero')
        .set('Authorization', bound)
        .expect(403)
    })
  })

  describe('@RequireScope', () => {
    it('lets a key through only with the exact scope', async () => {
      const allowed = await http()
        .get('/api/v1/projects/quillet/scope-probe/publish')
        .set('Authorization', asKey(publish))
        .expect(200)
      expect(allowed.body).toEqual({ actor: 'key', membership: null })

      const refused = await http()
        .get('/api/v1/projects/quillet/scope-probe/publish')
        .set('Authorization', asKey(write))
        .expect(403)
      expect(refused.body.message).toMatch(/content:publish/)
    })

    it('accumulates when the decorator is repeated', async () => {
      const refused = await http()
        .get('/api/v1/projects/quillet/scope-probe/read-and-write')
        .set('Authorization', asKey(read))
        .expect(403)
      expect(refused.body.message).toMatch(/content:write/)

      await http()
        .get('/api/v1/projects/quillet/scope-probe/read-and-write')
        .set('Authorization', asKey(write))
        .expect(200)
    })

    it('satisfies a person by their role instead', async () => {
      const editor = await http()
        .get('/api/v1/projects/quillet/scope-probe/publish')
        .set('Cookie', editorCookie)
        .expect(200)
      expect(editor.body).toEqual({ actor: 'user', membership: 'present' })

      const viewer = await http()
        .get('/api/v1/projects/quillet/scope-probe/publish')
        .set('Cookie', viewerCookie)
        .expect(403)
      expect(viewer.body.message).toMatch(/content:publish/)

      // A viewer still reaches a route that asks for nothing more.
      await http()
        .get('/api/v1/projects/quillet/scope-probe/open')
        .set('Cookie', viewerCookie)
        .expect(200)
    })
  })

  describe('401s', () => {
    it('answers every failed key identically', async () => {
      const expired = await createKey(ctx.app, cookie, 'quillet', { name: 'Expired' })
      const revoked = await createKey(ctx.app, cookie, 'quillet', { name: 'Revoked' })
      const keys = ctx.app.get<Model<ApiKeyDocument>>(getModelToken(ApiKey.name))
      await keys.updateOne(
        { keyId: expired.keyId },
        { $set: { expiresAt: new Date(Date.now() - 1000) } },
      )
      await http()
        .delete(`/api/v1/projects/quillet/keys/${revoked.keyId}`)
        .set('Cookie', cookie)
        .expect(204)

      const attempts = await Promise.all(
        [
          basicAuth('qk_no-such-key', read.secret),
          basicAuth(read.keyId, 'qs_wrong'),
          basicAuth(expired.keyId, expired.secret),
          basicAuth(revoked.keyId, revoked.secret),
          'Basic not-even-base64',
        ].map((header) =>
          http().get('/api/v1/projects/quillet/environments').set('Authorization', header),
        ),
      )

      for (const attempt of attempts) {
        expect(attempt.status).toBe(401)
        expect(attempt.body).toEqual(attempts[0].body)
      }
      // And no answer hints at which half of the credential was wrong.
      expect(JSON.stringify(attempts[0].body)).not.toMatch(/revoke|expire|secret|unknown/i)
    })

    it('treats a scheme it does not speak as no credentials at all', async () => {
      // Not the key message: nothing was presented that this API accepts, so
      // the answer is the one a browser arriving without a session gets.
      const res = await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', `Bearer ${read.secret}`)
        .expect(401)
      const anonymous = await http().get('/api/v1/projects/quillet/environments').expect(401)
      expect(res.body).toEqual(anonymous.body)
    })
  })

  describe('lastUsedAt', () => {
    const lastUsedAtOf = async (keyId: string) => {
      const list = await http()
        .get('/api/v1/projects/quillet/keys')
        .set('Cookie', cookie)
        .expect(200)
      return (list.body as { keyId: string; lastUsedAt: string | null }[]).find(
        (key) => key.keyId === keyId,
      )?.lastUsedAt
    }

    it('records when a key was last used', async () => {
      const key = await createKey(ctx.app, cookie, 'quillet', { name: 'Telemetry' })
      expect(await lastUsedAtOf(key.keyId)).toBeNull()

      await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', asKey(key))
        .expect(200)

      // Written without awaiting, so it may land just after the response.
      await expect(
        (async () => {
          for (let attempt = 0; attempt < 20; attempt++) {
            const seen = await lastUsedAtOf(key.keyId)
            if (seen) return seen
          }
          return null
        })(),
      ).resolves.toEqual(expect.any(String))
    })

    it('never delays or fails a request when the write hangs or rejects', async () => {
      const keys = ctx.app.get<Model<ApiKeyDocument>>(getModelToken(ApiKey.name))

      // Rejecting: an awaited write would turn an authenticated request into a
      // 500, and an uncaught rejection would take the process with it.
      jest
        .spyOn(keys, 'updateOne')
        .mockReturnValue({ exec: () => Promise.reject(new Error('telemetry down')) } as never)
      await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', asKey(read))
        .expect(200)

      // Hanging: an awaited write would hang the request with it, and this
      // assertion would time out rather than pass.
      jest
        .spyOn(keys, 'updateOne')
        .mockReturnValue({ exec: () => new Promise<never>(() => {}) } as never)
      await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', asKey(read))
        .expect(200)
    })
  })

  describe('minting and revoking', () => {
    it('shows the whole key view, and nothing secret, in the list', async () => {
      const minted = await createKey(ctx.app, cookie, 'quillet', {
        name: 'Full view',
        kind: 'delivery',
        env: 'prod',
        scopes: ['content:read'],
        expiresAt: '2099-01-01T00:00:00.000Z',
      })
      expect(minted).toMatchObject({ env: 'prod', kind: 'delivery', revokedAt: null })

      const list = await http()
        .get('/api/v1/projects/quillet/keys')
        .set('Cookie', cookie)
        .expect(200)
      const row = (list.body as { keyId: string }[]).find((key) => key.keyId === minted.keyId)
      expect(Object.keys(row ?? {}).sort()).toEqual([
        'createdAt',
        'env',
        'envDeleted',
        'expiresAt',
        'group',
        'groupChangedAt',
        'id',
        'keyId',
        'kind',
        'lastUsedAt',
        'name',
        'revokedAt',
        'scopes',
      ])
      const body = JSON.stringify(list.body)
      expect(body).not.toContain('secretHash')
      expect(body).not.toContain('$argon2')
      expect(body).not.toContain(minted.secret)
    })

    it('revokes idempotently, and answers 404 for a key that is not this project’s', async () => {
      const key = await createKey(ctx.app, cookie, 'quillet', { name: 'Twice' })
      const path = `/api/v1/projects/quillet/keys/${key.keyId}`
      await http().delete(path).set('Cookie', cookie).expect(204)
      const first = await http().get('/api/v1/projects/quillet/keys').set('Cookie', cookie)
      const revokedAt = (first.body as { keyId: string; revokedAt: string }[]).find(
        (row) => row.keyId === key.keyId,
      )?.revokedAt

      await http().delete(path).set('Cookie', cookie).expect(204)
      const second = await http().get('/api/v1/projects/quillet/keys').set('Cookie', cookie)
      expect(
        (second.body as { keyId: string; revokedAt: string }[]).find(
          (row) => row.keyId === key.keyId,
        )?.revokedAt,
      ).toEqual(revokedAt)

      await http()
        .delete('/api/v1/projects/quillet/keys/qk_nothing')
        .set('Cookie', cookie)
        .expect(404)
      // A key of another project is not this project's to revoke.
      await http()
        .delete(`/api/v1/projects/quillet/keys/${elsewhere.keyId}`)
        .set('Cookie', cookie)
        .expect(404)
    })

    it('removes a key only once it has been revoked', async () => {
      const key = await createKey(ctx.app, cookie, 'quillet', { name: 'Gone for good' })
      const remove = `/api/v1/projects/quillet/keys/${key.keyId}/remove`
      const listed = async () =>
        (
          (await http().get('/api/v1/projects/quillet/keys').set('Cookie', cookie)).body as {
            keyId: string
          }[]
        ).some((row) => row.keyId === key.keyId)

      // Live: refused, and the row is untouched. The key is still evidence
      // until somebody has decided it should stop working.
      const live = await http().post(remove).set('Cookie', cookie).expect(409)
      expect(live.body).toEqual({
        error: 'not_revoked',
        message: 'Revoke the key before removing it.',
      })
      expect(await listed()).toBe(true)

      await http()
        .delete(`/api/v1/projects/quillet/keys/${key.keyId}`)
        .set('Cookie', cookie)
        .expect(204)
      await http().post(remove).set('Cookie', cookie).expect(204)
      expect(await listed()).toBe(false)

      // Gone means gone: a second removal is a key nobody has, exactly as an
      // id that never existed is, and so is another project's key.
      await http().post(remove).set('Cookie', cookie).expect(404)
      await http()
        .post(`/api/v1/projects/quillet/keys/${elsewhere.keyId}/remove`)
        .set('Cookie', cookie)
        .expect(404)
    })

    it('lets only an owner remove a key', async () => {
      const key = await createKey(ctx.app, cookie, 'quillet', { name: 'Not yours' })
      await http()
        .delete(`/api/v1/projects/quillet/keys/${key.keyId}`)
        .set('Cookie', cookie)
        .expect(204)
      await http()
        .post(`/api/v1/projects/quillet/keys/${key.keyId}/remove`)
        .set('Cookie', editorCookie)
        .expect(403)
      await http()
        .post(`/api/v1/projects/quillet/keys/${key.keyId}/remove`)
        .set('Authorization', asKey(write))
        .expect(403)
    })

    it('refuses input it cannot honour, field by field', async () => {
      const post = (body: unknown) =>
        http().post('/api/v1/projects/quillet/keys').set('Cookie', cookie).send(body)

      const cases: [unknown, string, RegExp][] = [
        [{ name: '', kind: 'cli', scopes: ['content:read'] }, 'name', /name/i],
        [{ name: 'x'.repeat(65), kind: 'cli', scopes: ['content:read'] }, 'name', /64/],
        [{ name: 'K', kind: 'wat', scopes: ['content:read'] }, 'kind', /cli/],
        [{ name: 'K', kind: 'cli', scopes: [] }, 'scopes', /at least one/i],
        [{ name: 'K', kind: 'cli', scopes: ['content:everything'] }, 'scopes.0', /content:read/],
        [{ name: 'K', kind: 'cli', scopes: ['content:read', 'content:read'] }, 'scopes', /once/i],
        [
          { name: 'K', kind: 'delivery', env: 'no-such-env', scopes: ['content:read'] },
          'env',
          /environment/i,
        ],
        [
          { name: 'K', kind: 'cli', scopes: ['content:read'], expiresAt: 'tomorrow' },
          'expiresAt',
          /ISO/,
        ],
        [
          {
            name: 'K',
            kind: 'cli',
            scopes: ['content:read'],
            expiresAt: '2020-01-01T00:00:00.000Z',
          },
          'expiresAt',
          /future/i,
        ],
      ]

      for (const [body, field, message] of cases) {
        const res = await post(body).expect(422)
        expect(res.body.fields[field]).toMatch(message)
      }
    })

    it('stops accepting a key the moment it expires', async () => {
      const key = await createKey(ctx.app, cookie, 'quillet', { name: 'Short-lived' })
      await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', asKey(key))
        .expect(200)

      const keys = ctx.app.get<Model<ApiKeyDocument>>(getModelToken(ApiKey.name))
      await keys.updateOne({ keyId: key.keyId }, { $set: { expiresAt: new Date(Date.now() - 1) } })

      await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', asKey(key))
        .expect(401)
    })
  })
})

describe('a delivery key’s access group', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())
  const keyPath = (keyId: string) => `/api/v1/projects/grouped/keys/${keyId}`

  let cookie: string[]
  let editorCookie: string[]

  beforeAll(async () => {
    ctx = await withTestApp()
    const owner = await registerAndLogin(ctx.app)
    cookie = owner.cookie
    await createProject(ctx.app, cookie, { slug: 'grouped', name: 'Grouped' })
    const editor = await registerAndLogin(ctx.app)
    editorCookie = editor.cookie
    await http()
      .post('/api/v1/projects/grouped/members')
      .set('Cookie', cookie)
      .send({ email: editor.user.email, role: 'editor' })
      .expect(201)
    for (const name of ['web', 'backend']) {
      await http()
        .post('/api/v1/projects/grouped/access/groups')
        .set('Cookie', cookie)
        .send({ name })
        .expect(201)
    }
  })
  afterAll(async () => {
    await ctx?.close()
  })

  const mint = (body: Record<string, unknown>) =>
    http()
      .post('/api/v1/projects/grouped/keys')
      .set('Cookie', cookie)
      .send({ name: 'Site', kind: 'delivery', env: 'prod', scopes: ['content:read'], ...body })

  /** Whether the delivery API takes this secret: 401 is the only refusal of a credential. */
  const authenticates = async (keyId: string, secret: string) =>
    (await http().get('/d/v1/grouped/prod/list').set('Authorization', basicAuth(keyId, secret)))
      .status !== 401

  it('mints a delivery key in a group', async () => {
    const minted = await mint({ group: 'web' }).expect(201)
    expect(minted.body).toMatchObject({
      group: 'web',
      groupChangedAt: null,
      secret: expect.stringMatching(/^qs_/),
    })
    const listed = await http().get('/api/v1/projects/grouped/keys').set('Cookie', cookie)
    expect(listed.body).toEqual([
      expect.objectContaining({ keyId: minted.body.keyId, group: 'web' }),
    ])
  })

  it('mints a key with no group when none is named', async () => {
    const minted = await mint({}).expect(201)
    expect(minted.body).toMatchObject({ group: null, groupChangedAt: null })
  })

  it('refuses a group on a cli key, and a group the project does not have', async () => {
    const cli = await http()
      .post('/api/v1/projects/grouped/keys')
      .set('Cookie', cookie)
      .send({ name: 'CI', kind: 'cli', scopes: ['content:read'], group: 'web' })
      .expect(422)
    expect(cli.body.fields).toEqual({ group: 'Only a delivery key belongs to an access group.' })

    const nope = await mint({ group: 'nope' }).expect(422)
    expect(nope.body.fields).toEqual({ group: 'No such access group: nope.' })
  })

  it('moves a key between groups, keeping its id and its secret', async () => {
    const minted = await mint({ group: 'web' }).expect(201)
    const { keyId, secret } = minted.body as { keyId: string; secret: string }
    expect(await authenticates(keyId, secret)).toBe(true)

    const moved = await http()
      .patch(keyPath(keyId))
      .set('Cookie', cookie)
      .send({ group: 'backend' })
      .expect(200)
    expect(moved.body).toMatchObject({
      keyId,
      group: 'backend',
      groupChangedAt: expect.any(String),
    })
    expect(moved.body.secret).toBeUndefined()
    expect(await authenticates(keyId, secret)).toBe(true)

    const cleared = await http()
      .patch(keyPath(keyId))
      .set('Cookie', cookie)
      .send({ group: null })
      .expect(200)
    expect(cleared.body).toMatchObject({ keyId, group: null, groupChangedAt: expect.any(String) })
    expect(await authenticates(keyId, secret)).toBe(true)

    const listed = await http().get('/api/v1/projects/grouped/keys').set('Cookie', cookie)
    expect((listed.body as { keyId: string }[]).filter((key) => key.keyId === keyId)).toEqual([
      expect.objectContaining({ keyId, group: null }),
    ])

    const keys = ctx.app.get<Model<ApiKeyDocument>>(getModelToken(ApiKey.name))
    const row = await keys.findOne({ keyId }).exec()
    expect(row?.groupChangedBy).toMatch(/^user:/)
  })

  it('leaves a key untouched when the patch keeps its group', async () => {
    const keys = ctx.app.get<Model<ApiKeyDocument>>(getModelToken(ApiKey.name))
    const grouped = (await mint({ group: 'web' }).expect(201)).body as { keyId: string }
    const loose = (await mint({}).expect(201)).body as { keyId: string }

    for (const [keyId, group] of [
      [grouped.keyId, 'web'],
      [loose.keyId, null],
    ] as const) {
      const kept = await http().patch(keyPath(keyId)).set('Cookie', cookie).send({ group })
      expect(kept.status).toBe(200)
      expect(kept.body).toMatchObject({ keyId, group, groupChangedAt: null })
      const row = await keys.findOne({ keyId }).exec()
      expect(row?.groupChangedAt).toBeNull()
      expect(row?.groupChangedBy).toBeNull()
    }
  })

  it('lets only an owner move a key, and never a revoked one', async () => {
    const minted = await mint({ group: 'web' }).expect(201)
    const keyId = (minted.body as { keyId: string }).keyId
    await http()
      .patch(keyPath(keyId))
      .set('Cookie', editorCookie)
      .send({ group: 'backend' })
      .expect(403)

    await http().delete(keyPath(keyId)).set('Cookie', cookie).expect(204)
    const revoked = await http()
      .patch(keyPath(keyId))
      .set('Cookie', cookie)
      .send({ group: 'backend' })
      .expect(422)
    expect(revoked.body.fields).toEqual({ group: 'A revoked key cannot change group.' })
  })

  it('refuses a group on a cli key, an unknown group and an unknown key when moving', async () => {
    const cli = await createKey(ctx.app, cookie, 'grouped', { name: 'CI' })
    const onCli = await http()
      .patch(keyPath(cli.keyId))
      .set('Cookie', cookie)
      .send({ group: 'web' })
      .expect(422)
    expect(onCli.body.fields).toEqual({ group: 'Only a delivery key belongs to an access group.' })

    const minted = await mint({}).expect(201)
    const nope = await http()
      .patch(keyPath((minted.body as { keyId: string }).keyId))
      .set('Cookie', cookie)
      .send({ group: 'nope' })
      .expect(422)
    expect(nope.body.fields).toEqual({ group: 'No such access group: nope.' })

    await http()
      .patch(keyPath('qk_nothing'))
      .set('Cookie', cookie)
      .send({ group: 'web' })
      .expect(404)
    const missing = await http()
      .patch(keyPath(cli.keyId))
      .set('Cookie', cookie)
      .send({})
      .expect(422)
    expect(Object.keys(missing.body.fields)).toEqual(['group'])
  })

  it('answers group: null for a key row written before access groups', async () => {
    const minted = await mint({}).expect(201)
    const keyId = (minted.body as { keyId: string }).keyId
    const keys = ctx.app.get<Model<ApiKeyDocument>>(getModelToken(ApiKey.name))
    await keys.collection.updateOne(
      { keyId },
      { $unset: { groupId: '', groupChangedAt: '', groupChangedBy: '' } },
    )
    const raw = await keys.collection.findOne({ keyId })
    expect(raw).not.toHaveProperty('groupId')

    const listed = await http().get('/api/v1/projects/grouped/keys').set('Cookie', cookie)
    expect((listed.body as { keyId: string }[]).find((key) => key.keyId === keyId)).toMatchObject({
      group: null,
      groupChangedAt: null,
    })
    expect(await authenticates(keyId, (minted.body as { secret: string }).secret)).toBe(true)
  })
})
