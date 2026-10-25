import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import request from 'supertest'
import { CATALOGUE_ETAG } from '../src/locales/locales.controller'
import {
  MAX_ENVIRONMENTS_AT_CREATION,
  MAX_SETTINGS_BYTES,
} from '../src/projects/projects.controller'
import { Membership } from '../src/projects/schemas/membership.schema'
import { Project, type ProjectDocument } from '../src/projects/schemas/project.schema'
import {
  basicAuth,
  createKey,
  createProject,
  docs,
  registerAndLogin,
  type TestProject,
} from './helpers/factory'
import { withTestApp } from './setup'

describe('projects', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())

  /** The owner of `quillet`, and a signed-in stranger who is in no project. */
  let cookie: string[]
  let otherCookie: string[]

  beforeAll(async () => {
    ctx = await withTestApp()
    cookie = (await registerAndLogin(ctx.app)).cookie
    otherCookie = (await registerAndLogin(ctx.app)).cookie
  })
  afterAll(async () => {
    await ctx?.close()
  })

  it('creates a project with an owner membership and a default prod environment', async () => {
    const res = await http()
      .post('/api/v1/projects')
      .set('Cookie', cookie)
      .send({
        slug: 'quillet',
        name: 'Quillet',
        defaultLocale: 'en-US',
        locales: ['en-US', 'de-DE'],
      })
      .expect(201)
    expect(res.body).toMatchObject({ slug: 'quillet', defaultLocale: 'en-US' })

    const envs = await http()
      .get('/api/v1/projects/quillet/environments')
      .set('Cookie', cookie)
      .expect(200)
    expect(envs.body).toEqual([expect.objectContaining({ key: 'prod', isDefault: true })])
  })

  describe('the environments a project is created with', () => {
    /**
     * An owner of its own, because these tests create projects by the handful
     * and the suite above asserts on exactly which projects `cookie` belongs
     * to. A shared fixture that grows is a test that fails somewhere else.
     */
    let cookie: string[]
    beforeAll(async () => {
      cookie = (await registerAndLogin(ctx.app)).cookie
    })

    let sequence = 0
    const slugFor = () => `envs-${process.env.JEST_WORKER_ID ?? '1'}-${++sequence}`

    /** A creation body with everything but the environments already decided. */
    const body = (extra: Record<string, unknown>) => ({
      slug: slugFor(),
      name: 'Environments',
      defaultLocale: 'en-US',
      locales: ['en-US'],
      ...extra,
    })

    const listEnvironments = async (slug: string) =>
      (await http().get(`/api/v1/projects/${slug}/environments`).set('Cookie', cookie).expect(200))
        .body as { key: string; name: string; isDefault: boolean }[]

    it('creates the ones it was given, with the one it was told is the default', async () => {
      const sent = body({
        environments: [{ key: 'prod', name: 'Production' }, { key: 'staging' }, { key: 'qa' }],
        defaultEnvironment: 'staging',
      })
      await http().post('/api/v1/projects').set('Cookie', cookie).send(sent).expect(201)

      // Listed default-first and then by key, which is what `list` promises —
      // so this asserts the default as much as the set.
      expect(await listEnvironments(sent.slug)).toEqual([
        expect.objectContaining({ key: 'staging', name: 'Staging', isDefault: true }),
        expect.objectContaining({ key: 'prod', name: 'Production', isDefault: false }),
        expect.objectContaining({ key: 'qa', name: 'Qa', isDefault: false }),
      ])
    })

    it('names an environment after its key when nobody named it', async () => {
      const sent = body({ environments: [{ key: 'pre-prod' }] })
      await http().post('/api/v1/projects').set('Cookie', cookie).send(sent).expect(201)

      expect(await listEnvironments(sent.slug)).toEqual([
        expect.objectContaining({ key: 'pre-prod', name: 'Pre-prod', isDefault: true }),
      ])
    })

    it('makes the first one the default when no default is named', async () => {
      const sent = body({ environments: [{ key: 'live' }, { key: 'staging' }] })
      await http().post('/api/v1/projects').set('Cookie', cookie).send(sent).expect(201)

      const created = await listEnvironments(sent.slug)
      expect(created.find((environment) => environment.isDefault)?.key).toBe('live')
    })

    it('falls back to one prod environment when none are named', async () => {
      const sent = body({})
      await http().post('/api/v1/projects').set('Cookie', cookie).send(sent).expect(201)

      expect(await listEnvironments(sent.slug)).toEqual([
        // Named by the same rule as any other unnamed environment: there is no
        // conventional long name that only `prod` gets.
        expect.objectContaining({ key: 'prod', name: 'Prod', isDefault: true }),
      ])
    })

    it('refuses a default that is not one of them, on its own field', async () => {
      const res = await http()
        .post('/api/v1/projects')
        .set('Cookie', cookie)
        .send(body({ environments: [{ key: 'prod' }], defaultEnvironment: 'staging' }))
        .expect(422)

      expect(res.body).toEqual({
        error: 'validation_failed',
        message: 'Could not create the project.',
        fields: { defaultEnvironment: 'Choose one of the project environments as the default.' },
      })
    })

    it('refuses a repeated key at the row that repeats it', async () => {
      const res = await http()
        .post('/api/v1/projects')
        .set('Cookie', cookie)
        .send(body({ environments: [{ key: 'prod' }, { key: 'staging' }, { key: 'prod' }] }))
        .expect(422)

      expect(res.body.fields).toEqual({
        'environments.2.key': 'This project already has an environment with that key.',
      })
    })

    it('refuses the keys delivery has taken for itself', async () => {
      const res = await http()
        .post('/api/v1/projects')
        .set('Cookie', cookie)
        .send(body({ environments: [{ key: 'assets' }] }))
        .expect(422)

      // The same sentence `POST /environments` uses, because it is the same
      // rule read out of the same module.
      expect(res.body.fields).toEqual({ 'environments.0.key': '"assets" is reserved.' })
    })

    it('refuses a list with nothing in it', async () => {
      const res = await http()
        .post('/api/v1/projects')
        .set('Cookie', cookie)
        .send(body({ environments: [] }))
        .expect(422)

      expect(res.body.fields).toEqual({ environments: 'Choose at least one environment.' })
    })

    it('refuses more than a form could hold', async () => {
      const many = Array.from({ length: MAX_ENVIRONMENTS_AT_CREATION + 1 }, (_, i) => ({
        key: `env-${i}`,
      }))
      const res = await http()
        .post('/api/v1/projects')
        .set('Cookie', cookie)
        .send(body({ environments: many }))
        .expect(422)

      expect(res.body.fields).toEqual({
        environments: `Use at most ${MAX_ENVIRONMENTS_AT_CREATION} environments.`,
      })
    })

    it('creates nothing at all when the environments are refused', async () => {
      const sent = body({ environments: [{ key: 'prod' }], defaultEnvironment: 'nope' })
      await http().post('/api/v1/projects').set('Cookie', cookie).send(sent).expect(422)

      // The slug is a global index: a project half-created by a refused request
      // would hold its name for ever with no way to reach or repair it.
      await http().get(`/api/v1/projects/${sent.slug}`).set('Cookie', cookie).expect(404)
    })
  })

  it('returns only the public shape of a project', async () => {
    const res = await http().get('/api/v1/projects/quillet').set('Cookie', cookie).expect(200)
    expect(Object.keys(res.body).sort()).toEqual([
      'createdAt',
      'defaultLocale',
      'id',
      'limits',
      'locales',
      'name',
      'previousSlugs',
      'role',
      'settings',
      'slug',
    ])
    expect(JSON.stringify(res.body)).not.toContain('_id')
    expect(JSON.stringify(res.body)).not.toContain('__v')
  })

  it('lists the projects the caller belongs to', async () => {
    const res = await http().get('/api/v1/projects').set('Cookie', cookie).expect(200)
    expect(res.body).toEqual([expect.objectContaining({ slug: 'quillet' })])
  })

  it('rejects a duplicate slug on the slug field', async () => {
    const res = await http()
      .post('/api/v1/projects')
      .set('Cookie', cookie)
      .send({ slug: 'quillet', name: 'Again', defaultLocale: 'en-US', locales: ['en-US'] })
      .expect(422)
    expect(res.body.fields.slug).toMatch(/already/i)
  })

  it('rejects a slug that is not lowercase-and-hyphens', async () => {
    const res = await http()
      .post('/api/v1/projects')
      .set('Cookie', cookie)
      .send({ slug: '-Nope Slug', name: 'Nope', defaultLocale: 'en-US', locales: ['en-US'] })
      .expect(422)
    expect(res.body.fields.slug).toEqual(expect.any(String))
  })

  it('rejects a default locale that is not in the locale list', async () => {
    const res = await http()
      .post('/api/v1/projects')
      .set('Cookie', cookie)
      .send({ slug: 'other', name: 'Other', defaultLocale: 'fr-FR', locales: ['en-US', 'de-DE'] })
      .expect(422)
    expect(res.body.fields.defaultLocale).toMatch(/locales/i)
  })

  it('rejects a locale that is not a language tag', async () => {
    const res = await http()
      .post('/api/v1/projects')
      .set('Cookie', cookie)
      .send({ slug: 'tags', name: 'Tags', defaultLocale: 'en-US', locales: ['en-US', 'English'] })
      .expect(422)
    expect(res.body.fields['locales.1']).toEqual(expect.any(String))
  })

  it('requires a session to create or read a project', async () => {
    await http()
      .post('/api/v1/projects')
      .send({ slug: 'anon', name: 'Anon', defaultLocale: 'en-US', locales: ['en-US'] })
      .expect(401)
    await http().get('/api/v1/projects/quillet').expect(401)
  })

  it('hides projects the user is not a member of', async () => {
    const list = await http().get('/api/v1/projects').set('Cookie', otherCookie).expect(200)
    expect(list.body).toEqual([])
    await http().get('/api/v1/projects/quillet').set('Cookie', otherCookie).expect(404)
  })

  it('answers 404 identically for a project that exists and one that does not', async () => {
    const hidden = await http().get('/api/v1/projects/quillet').set('Cookie', otherCookie)
    const missing = await http().get('/api/v1/projects/no-such-thing').set('Cookie', otherCookie)
    expect(hidden.status).toBe(404)
    expect(missing.body).toEqual(hidden.body)
  })

  it('refuses to remove the last locale in use as the default', async () => {
    const res = await http()
      .patch('/api/v1/projects/quillet')
      .set('Cookie', cookie)
      .send({ locales: ['de-DE'] })
      .expect(422)
    expect(res.body.fields.locales).toMatch(/default locale/i)
  })

  it('updates the name and locales together', async () => {
    const res = await http()
      .patch('/api/v1/projects/quillet')
      .set('Cookie', cookie)
      .send({ name: 'Quillet CMS', locales: ['en-US', 'de-DE', 'fr-FR'] })
      .expect(200)
    expect(res.body).toMatchObject({ name: 'Quillet CMS', locales: ['en-US', 'de-DE', 'fr-FR'] })
  })

  it('refuses settings past 64 KB rather than storing them', async () => {
    const res = await http()
      .patch('/api/v1/projects/quillet')
      .set('Cookie', cookie)
      .send({ settings: { blob: 'x'.repeat(70_000) } })
      .expect(422)
    expect(res.body.fields).toEqual({ settings: 'Use at most 65536 bytes of settings.' })
  })

  it('still accepts settings under the cap', async () => {
    await http()
      .patch('/api/v1/projects/quillet')
      .set('Cookie', cookie)
      .send({ settings: { blob: 'x'.repeat(1000) } })
      .expect(200)
  })

  it('measures the cap on the serialised bytes, and admits exactly that many', async () => {
    // `{"blob":"…"}` is eleven bytes of envelope around the value, so this
    // serialises to the cap itself — the one byte where `<=` and `<` differ.
    const exact = { blob: 'x'.repeat(MAX_SETTINGS_BYTES - 11) }
    expect(JSON.stringify(exact).length).toBe(MAX_SETTINGS_BYTES)
    await http()
      .patch('/api/v1/projects/quillet')
      .set('Cookie', cookie)
      .send({ settings: exact })
      .expect(200)

    await http()
      .patch('/api/v1/projects/quillet')
      .set('Cookie', cookie)
      .send({ settings: { blob: 'x'.repeat(MAX_SETTINGS_BYTES - 10) } })
      .expect(422)
  })

  it('creates an additional environment', async () => {
    await http()
      .post('/api/v1/projects/quillet/environments')
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)
  })

  it('rejects a duplicate environment key on the key field', async () => {
    const res = await http()
      .post('/api/v1/projects/quillet/environments')
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging Again' })
      .expect(422)
    expect(res.body.fields.key).toMatch(/already/i)
  })

  /**
   * `assets` would put `GET /d/v1/quillet/assets/list` in two controllers at
   * once: the delivery controller is `d/v1/:project/:env/…` and the public
   * bytes route is `d/v1/:project/assets/:id` (§3.4). The route order decides
   * it today; this is what stops anyone from creating the ambiguity.
   */
  it('reserves "assets" as an environment key', async () => {
    const res = await http()
      .post('/api/v1/projects/quillet/environments')
      .set('Cookie', cookie)
      .send({ key: 'assets', name: 'Assets' })
      .expect(422)
    expect(res.body.fields).toEqual({ key: '"assets" is reserved.' })
  })

  it('rejects an environment key that is not a slug', async () => {
    const res = await http()
      .post('/api/v1/projects/quillet/environments')
      .set('Cookie', cookie)
      .send({ key: 'Not A Key', name: 'Nope' })
      .expect(422)
    expect(res.body.fields.key).toBeDefined()
  })

  it('hides a project’s environments from a non-member', async () => {
    await http().get('/api/v1/projects/quillet/environments').set('Cookie', otherCookie).expect(404)
  })
})

describe('project members and roles', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())

  let owner: Awaited<ReturnType<typeof registerAndLogin>>
  let editor: Awaited<ReturnType<typeof registerAndLogin>>
  let viewer: Awaited<ReturnType<typeof registerAndLogin>>
  let stranger: Awaited<ReturnType<typeof registerAndLogin>>

  beforeAll(async () => {
    ctx = await withTestApp()
    owner = await registerAndLogin(ctx.app, { name: 'Owner' })
    editor = await registerAndLogin(ctx.app, { name: 'Editor' })
    viewer = await registerAndLogin(ctx.app, { name: 'Viewer' })
    stranger = await registerAndLogin(ctx.app, { name: 'Stranger' })
    await createProject(ctx.app, owner.cookie, { slug: 'acme', name: 'Acme' })
  })
  afterAll(async () => {
    await ctx?.close()
  })

  it('adds a member by email and lists them with their role', async () => {
    await http()
      .post('/api/v1/projects/acme/members')
      .set('Cookie', owner.cookie)
      .send({ email: editor.user.email, role: 'editor' })
      .expect(201)

    const res = await http()
      .get('/api/v1/projects/acme/members')
      .set('Cookie', owner.cookie)
      .expect(200)
    expect(res.body).toEqual(
      expect.arrayContaining([
        { userId: owner.user.id, email: owner.user.email, name: 'Owner', role: 'owner' },
        { userId: editor.user.id, email: editor.user.email, name: 'Editor', role: 'editor' },
      ]),
    )
    expect(res.body).toHaveLength(2)
  })

  it('rejects an email with no account on the email field', async () => {
    const res = await http()
      .post('/api/v1/projects/acme/members')
      .set('Cookie', owner.cookie)
      .send({ email: 'nobody@example.test', role: 'viewer' })
      .expect(422)
    expect(res.body.fields.email).toEqual(expect.any(String))
  })

  it('rejects adding someone who is already a member', async () => {
    const res = await http()
      .post('/api/v1/projects/acme/members')
      .set('Cookie', owner.cookie)
      .send({ email: editor.user.email, role: 'viewer' })
      .expect(422)
    expect(res.body.fields.email).toMatch(/already/i)
  })

  it('rejects a role that is not one of the three', async () => {
    const res = await http()
      .post('/api/v1/projects/acme/members')
      .set('Cookie', owner.cookie)
      .send({ email: viewer.user.email, role: 'admin' })
      .expect(422)
    expect(res.body.fields.role).toEqual(expect.any(String))
  })

  it('lets an editor list members but not add one', async () => {
    await http().get('/api/v1/projects/acme/members').set('Cookie', editor.cookie).expect(200)
    await http()
      .post('/api/v1/projects/acme/members')
      .set('Cookie', editor.cookie)
      .send({ email: viewer.user.email, role: 'viewer' })
      .expect(403)
  })

  it('gives a viewer read access and refuses them the member list', async () => {
    await http()
      .post('/api/v1/projects/acme/members')
      .set('Cookie', owner.cookie)
      .send({ email: viewer.user.email, role: 'viewer' })
      .expect(201)

    await http().get('/api/v1/projects/acme').set('Cookie', viewer.cookie).expect(200)
    // 403 rather than 404: a viewer already knows the project exists, so there
    // is nothing left to hide — only the answer that they may not do this.
    await http().get('/api/v1/projects/acme/members').set('Cookie', viewer.cookie).expect(403)
  })

  it('refuses an editor the right to change the project', async () => {
    await http()
      .patch('/api/v1/projects/acme')
      .set('Cookie', editor.cookie)
      .send({ name: 'Not Yours' })
      .expect(403)
  })

  it('hides the project entirely from a stranger, on every route', async () => {
    await http().get('/api/v1/projects/acme/members').set('Cookie', stranger.cookie).expect(404)
    await http()
      .delete(`/api/v1/projects/acme/members/${editor.user.id}`)
      .set('Cookie', stranger.cookie)
      .expect(404)
  })

  it('removes a member', async () => {
    await http()
      .delete(`/api/v1/projects/acme/members/${viewer.user.id}`)
      .set('Cookie', owner.cookie)
      .expect(204)
    await http().get('/api/v1/projects/acme').set('Cookie', viewer.cookie).expect(404)
  })

  it('answers 404 when removing someone who is not a member', async () => {
    await http()
      .delete(`/api/v1/projects/acme/members/${stranger.user.id}`)
      .set('Cookie', owner.cookie)
      .expect(404)
  })

  /**
   * The rule is a read-then-write unless it is serialised: two owners removing
   * each other at the same moment could both count two owners, both delete, and
   * leave a project nobody can ever change again. Five fresh projects, because
   * a race that only sometimes manifests is still a race.
   */
  it('keeps an owner when two owners remove each other at the same moment', async () => {
    for (let round = 0; round < 5; round += 1) {
      const first = await registerAndLogin(ctx.app, { name: 'First Owner' })
      const second = await registerAndLogin(ctx.app, { name: 'Second Owner' })
      const witness = await registerAndLogin(ctx.app, { name: 'Witness' })
      const { slug } = await createProject(ctx.app, first.cookie)

      for (const [who, role] of [
        [second, 'owner'],
        [witness, 'editor'],
      ] as const) {
        await http()
          .post(`/api/v1/projects/${slug}/members`)
          .set('Cookie', first.cookie)
          .send({ email: who.user.email, role })
          .expect(201)
      }

      // Each owner removes the other, at once.
      const [a, b] = await Promise.all([
        http()
          .delete(`/api/v1/projects/${slug}/members/${second.user.id}`)
          .set('Cookie', first.cookie),
        http()
          .delete(`/api/v1/projects/${slug}/members/${first.user.id}`)
          .set('Cookie', second.cookie),
      ])
      // Exactly one of them wins, and the loser is refused. *How* it is refused
      // depends on where the winner's transaction landed relative to the
      // loser's guard, and both answers are correct: 422 if the loser was still
      // an owner when it was counted and the rule caught it, 404 if the winner
      // had already removed them, because a project is not visible to somebody
      // who is no longer a member of it. Pinning it to 422 alone made this test
      // fail roughly one run in ten on the interleaving that is arguably the
      // more desirable of the two.
      const statuses = [a.status, b.status].sort()
      expect(statuses).toContain(204)
      expect([422, 404]).toContain(statuses[0] === 204 ? statuses[1] : statuses[0])

      // Whichever way the race went, the invariant the rule exists to protect
      // is checked below: the project still has exactly one owner. The editor
      // is neither owner, so their view of it survives either outcome.
      const members = await http()
        .get(`/api/v1/projects/${slug}/members`)
        .set('Cookie', witness.cookie)
        .expect(200)
      const roles = (members.body as { role: string }[]).map((m) => m.role)
      expect(roles.filter((r) => r === 'owner')).toHaveLength(1)
      expect(roles).toHaveLength(2)
    }
  }, 60_000)

  it('refuses to remove the last owner', async () => {
    const res = await http()
      .delete(`/api/v1/projects/acme/members/${owner.user.id}`)
      .set('Cookie', owner.cookie)
      .expect(422)
    expect(res.body.fields.userId).toMatch(/owner/i)
  })

  /**
   * The role the *caller* holds, on every route that answers a project.
   *
   * All three, rather than the one the dashboard happens to read first: they
   * build the view by three different paths — a creation that grants the
   * membership, a list that joins it, and a read that takes it off the guard —
   * and one of the three quietly answering `undefined` is exactly the bug a
   * client would only meet in production.
   */
  it('tells each caller the role they hold, on every project route', async () => {
    const created = await http()
      .post('/api/v1/projects')
      .set('Cookie', owner.cookie)
      .send({ slug: 'roles-own', name: 'Roles', defaultLocale: 'en-US', locales: ['en-US'] })
      .expect(201)
    expect(created.body.role).toBe('owner')

    const read = await http()
      .get('/api/v1/projects/roles-own')
      .set('Cookie', owner.cookie)
      .expect(200)
    expect(read.body.role).toBe('owner')

    const listed = await http().get('/api/v1/projects').set('Cookie', owner.cookie).expect(200)
    expect(
      (listed.body as { slug: string; role: string }[]).find((p) => p.slug === 'roles-own')?.role,
    ).toBe('owner')

    const updated = await http()
      .patch('/api/v1/projects/roles-own')
      .set('Cookie', owner.cookie)
      .send({ name: 'Roles renamed' })
      .expect(200)
    expect(updated.body.role).toBe('owner')
  })

  it('reports a viewer as a viewer, not as an owner', async () => {
    const onlooker = await registerAndLogin(ctx.app, { name: 'Onlooker' })
    await http()
      .post('/api/v1/projects/acme/members')
      .set('Cookie', owner.cookie)
      .send({ email: onlooker.user.email, role: 'viewer' })
      .expect(201)

    const read = await http()
      .get('/api/v1/projects/acme')
      .set('Cookie', onlooker.cookie)
      .expect(200)
    expect(read.body.role).toBe('viewer')

    // The list builds the role by the other path entirely — the membership row
    // joined in `listFor`, rather than the one the guard left on the request —
    // and every other assertion on it is made as an owner.
    const listed = await http().get('/api/v1/projects').set('Cookie', onlooker.cookie).expect(200)
    expect(
      (listed.body as { slug: string; role: string }[]).find((p) => p.slug === 'acme')?.role,
    ).toBe('viewer')
  })

  /** A key holds scopes and no role at all, so it is told so rather than guessed at. */
  it('answers a null role for an API key', async () => {
    const minted = await createKey(ctx.app, owner.cookie, 'acme', {
      name: 'cli',
      scopes: ['content:read'],
    })
    const read = await http()
      .get('/api/v1/projects/acme')
      .set('Authorization', basicAuth(minted.keyId, minted.secret))
      .expect(200)
    expect(read.body.role).toBeNull()
  })
})

describe('project creation transaction', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())

  beforeAll(async () => {
    ctx = await withTestApp()
  })
  afterAll(async () => {
    await ctx?.close()
  })
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('leaves no project behind when the owner membership cannot be written', async () => {
    const { cookie } = await registerAndLogin(ctx.app)
    const memberships = ctx.app.get<Model<unknown>>(getModelToken(Membership.name))
    const projects = ctx.app.get<Model<unknown>>(getModelToken(Project.name))

    // The membership is what makes a project reachable at all. If it can fail
    // independently, a project nobody can open is left in the database — which
    // is exactly what the transaction is for, so force the failure and look.
    jest.spyOn(memberships, 'create').mockRejectedValue(new Error('membership write failed'))

    await http()
      .post('/api/v1/projects')
      .set('Cookie', cookie)
      .send({ slug: 'rollback', name: 'Rollback', defaultLocale: 'en-US', locales: ['en-US'] })
      .expect(500)

    expect(await projects.countDocuments({ slug: 'rollback' })).toBe(0)

    // And the slug is still free afterwards, rather than held by a ghost.
    jest.restoreAllMocks()
    await http()
      .post('/api/v1/projects')
      .set('Cookie', cookie)
      .send({ slug: 'rollback', name: 'Rollback', defaultLocale: 'en-US', locales: ['en-US'] })
      .expect(201)
  })
})

describe('the locale catalogue and project locales', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())

  let cookie: string[]
  let project: TestProject

  beforeAll(async () => {
    ctx = await withTestApp()
    cookie = (await registerAndLogin(ctx.app)).cookie
    project = await createProject(ctx.app, cookie, {
      slug: 'catalogue',
      locales: ['en-US', 'de-DE'],
    })
  })
  afterAll(async () => {
    await ctx?.close()
  })

  it('serves the catalogue to a session and to a key, cached for an hour', async () => {
    const res = await http().get('/api/v1/locales').set('Cookie', cookie).expect(200)
    expect(res.headers['cache-control']).toBe('public, max-age=3600')
    // `public` invites a shared cache to keep this answer; a session cookie
    // riding on it would be handed to the next caller.
    expect(res.headers['set-cookie']).toBeUndefined()
    expect(res.headers.etag).toBe(CATALOGUE_ETAG)
    expect(res.headers.etag).toMatch(/^"[0-9a-f]{32}"$/)
    expect(res.body.items).toEqual(
      expect.arrayContaining([
        {
          tag: 'de-DE',
          name: 'German (Germany)',
          nativeName: 'Deutsch (Deutschland)',
          direction: 'ltr',
        },
        {
          tag: 'ar-SA',
          name: 'Arabic (Saudi Arabia)',
          nativeName: 'العربية (المملكة العربية السعودية)',
          direction: 'rtl',
        },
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
    expect(res.headers['set-cookie']).toBeUndefined()
    expect(res.text ?? '').toBe('')

    // A tag from some other release is not this one: the body comes back.
    const stale = await http()
      .get('/api/v1/locales')
      .set('Cookie', cookie)
      .set('If-None-Match', '"0000000000000000000000000000dead"')
      .expect(200)
    expect(stale.body.items.length).toBeGreaterThan(100)
  })

  it('refuses a bare language as a locale: every locale names a region', async () => {
    const sentence = 'Use a locale such as "en-US" or "uk-UA".'
    const created = await http()
      .post('/api/v1/projects')
      .set('Cookie', cookie)
      .send({ slug: 'bare', name: 'Bare', defaultLocale: 'en', locales: ['en-US', 'en'] })
      .expect(422)
    expect(created.body.fields).toEqual({ 'locales.1': sentence, defaultLocale: sentence })

    const updated = await http()
      .patch(`/api/v1/projects/${project.slug}`)
      .set('Cookie', cookie)
      .send({ locales: ['en-US', 'de-DE', 'de'] })
      .expect(422)
    expect(updated.body.fields).toEqual({ 'locales.2': sentence })
  })

  it('refuses a locale outside the catalogue on create, by index and on the default', async () => {
    const res = await http()
      .post('/api/v1/projects')
      .set('Cookie', cookie)
      .send({
        slug: 'off-list',
        name: 'Off list',
        defaultLocale: 'xx-XX',
        locales: ['en-US', 'xx-XX'],
      })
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
    await projects.updateOne(
      { slug: project.slug },
      { $set: { locales: ['en-US', 'de-DE', 'xx-XX'] } },
    )

    const kept = await http()
      .patch(`/api/v1/projects/${project.slug}`)
      .set('Cookie', cookie)
      .send({ name: 'Kept', locales: ['en-US', 'de-DE', 'xx-XX', 'fr-FR'] })
      .expect(200)
    expect(kept.body.locales).toEqual(['en-US', 'de-DE', 'xx-XX', 'fr-FR'])

    const refused = await http()
      .patch(`/api/v1/projects/${project.slug}`)
      .set('Cookie', cookie)
      .send({ locales: ['en-US', 'de-DE', 'xx-XX', 'fr-FR', 'yy-YY'] })
      .expect(422)
    expect(refused.body.fields).toEqual({ 'locales.4': 'Choose a locale from the list.' })

    // Dropping the stray tag is allowed: nothing was ever written in it.
    const dropped = await http()
      .patch(`/api/v1/projects/${project.slug}`)
      .set('Cookie', cookie)
      .send({ locales: ['en-US', 'de-DE', 'fr-FR'] })
      .expect(200)
    expect(dropped.body.locales).toEqual(['en-US', 'de-DE', 'fr-FR'])
  })

  it('refuses to remove a locale that still has documents, in any environment', async () => {
    await http()
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)
    const prod = docs(ctx.app, cookie, project.slug, 'prod')
    const staging = docs(ctx.app, cookie, project.slug, 'staging')
    await prod
      .put('landing/hero', 'en-US', { type: 'json', content: { title: 'Hello' } })
      .expect(200)
    await prod
      .put('landing/hero', 'de-DE', { type: 'json', content: { title: 'Hallo' } })
      .expect(200)
    await staging.put('docs/intro', 'de-DE', { type: 'md', content: '# Einführung' }).expect(200)
    await prod.put('docs/intro', 'de-DE', { type: 'md', content: '# Einführung' }).expect(200)
    await prod.put('docs/intro', 'fr-FR', { type: 'md', content: '# Intro' }).expect(200)

    // The default rule answers first: dropping the default is a 422 on the
    // field, never a 409 about the documents the default holds.
    const keptDefault = await http()
      .patch(`/api/v1/projects/${project.slug}`)
      .set('Cookie', cookie)
      .send({ locales: ['de-DE'] })
      .expect(422)
    expect(keptDefault.body.fields).toEqual({
      locales: "Keep en-US: it is the project's default locale. Change the default locale first.",
    })

    const res = await http()
      .patch(`/api/v1/projects/${project.slug}`)
      .set('Cookie', cookie)
      .send({ locales: ['en-US'] })
      .expect(409)
    expect(res.body).toEqual({
      error: 'in_use',
      message: 'Remove the 3 documents in de-DE and the 1 document in fr-FR first.',
      // One entry per key per environment — `docs/intro` in `prod` is there in
      // both removed locales and is one thing to fix — environments by key,
      // then keys.
      usedBy: [
        { env: 'prod', key: 'docs/intro' },
        { env: 'prod', key: 'landing/hero' },
        { env: 'staging', key: 'docs/intro' },
      ],
    })
    const unchanged = await http()
      .get(`/api/v1/projects/${project.slug}`)
      .set('Cookie', cookie)
      .expect(200)
    expect(unchanged.body.locales).toEqual(['en-US', 'de-DE', 'fr-FR'])

    // A deleted document no longer holds its locale.
    await prod.del('docs/intro', 'fr-FR').expect(204)
    const after = await http()
      .patch(`/api/v1/projects/${project.slug}`)
      .set('Cookie', cookie)
      .send({ locales: ['en-US', 'de-DE'] })
      .expect(200)
    expect(after.body.locales).toEqual(['en-US', 'de-DE'])
  })

  it('does not count a folder _index against the locale it is written in', async () => {
    // The same rule the environment count applies: folder metadata is not a
    // document, and a refusal naming `landing/_index` would send somebody
    // looking for a row the tree does not list and the dashboard cannot
    // delete. Sent as a whole list rather than added to one, so this test does
    // not depend on which of its neighbours ran.
    await http()
      .patch(`/api/v1/projects/${project.slug}`)
      .set('Cookie', cookie)
      .send({ locales: ['en-US', 'de-DE', 'fr-FR'] })
      .expect(200)
    const prod = docs(ctx.app, cookie, project.slug, 'prod')
    await prod
      .put('landing/_index', 'fr-FR', { type: 'json', content: { title: 'Atterrissage' } })
      .expect(200)

    const res = await http()
      .patch(`/api/v1/projects/${project.slug}`)
      .set('Cookie', cookie)
      .send({ locales: ['en-US', 'de-DE'] })
      .expect(200)
    expect(res.body.locales).toEqual(['en-US', 'de-DE'])
  })
})
