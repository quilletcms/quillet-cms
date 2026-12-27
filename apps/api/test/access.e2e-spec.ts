import { HttpException } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import request from 'supertest'
import { AccessService } from '../src/access/access.service'
import { BAD_FOLDER_LIMIT } from '../src/access/inputs'
import { ApiKey, type ApiKeyDocument } from '../src/keys/schemas/api-key.schema'
import { Project, type ProjectDocument } from '../src/projects/schemas/project.schema'
import {
  basicAuth,
  createKey,
  createProject,
  registerAndLogin,
  type RegisteredUser,
  type TestProject,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

type LimitBody = { kind: string; path: string; access: string; groups?: string[] }
type Limit = { kind: string; path: string; groups: string[]; updatedAt: string; updatedBy: string }

describe('access groups and limits', () => {
  let harness: TestApp
  let owner: RegisteredUser
  let editor: RegisteredUser
  let viewer: RegisteredUser
  let project: TestProject

  const http = () => request(harness.app.getHttpServer())
  const base = () => `/api/v1/projects/${project.slug}/access`
  const projects = () => harness.app.get<Model<ProjectDocument>>(getModelToken(Project.name))
  const keys = () => harness.app.get<Model<ApiKeyDocument>>(getModelToken(ApiKey.name))

  const createGroup = (name: unknown, as: RegisteredUser = owner) =>
    http().post(`${base()}/groups`).set('Cookie', as.cookie).send({ name })
  const setLimit = (body: LimitBody, as: RegisteredUser = owner) =>
    http().put(`${base()}/limits`).set('Cookie', as.cookie).send(body)
  const read = async (as: RegisteredUser = owner) =>
    (await http().get(base()).set('Cookie', as.cookie).expect(200)).body as {
      groups: { id: string; name: string; createdAt: string }[]
      limits: Limit[]
    }
  const limitAt = async (kind: string, path: string) =>
    (await read()).limits.find((limit) => limit.kind === kind && limit.path === path)

  const addMember = async (role: 'editor' | 'viewer') => {
    const member = await registerAndLogin(harness.app)
    await http()
      .post(`/api/v1/projects/${project.slug}/members`)
      .set('Cookie', owner.cookie)
      .send({ email: member.user.email, role })
      .expect(201)
    return member
  }

  beforeAll(async () => {
    harness = await withTestApp()
    owner = await registerAndLogin(harness.app)
    project = await createProject(harness.app, owner.cookie)
    editor = await addMember('editor')
    viewer = await addMember('viewer')
  }, 60_000)

  afterAll(async () => {
    await harness?.close()
  })

  it('answers a new project with no groups and no limits, to a viewer', async () => {
    expect(await read(viewer)).toEqual({ groups: [], limits: [] })
  })

  it('answers a project row written before access groups the same, and writes to it', async () => {
    const old = await createProject(harness.app, owner.cookie)
    const id = new Types.ObjectId(old.id)
    await projects().collection.updateOne(
      { _id: id },
      { $unset: { accessGroups: '', accessLimits: '' } },
    )
    const raw = await projects().collection.findOne({ _id: id })
    expect(raw).not.toHaveProperty('accessGroups')
    expect(raw).not.toHaveProperty('accessLimits')

    const path = `/api/v1/projects/${old.slug}/access`
    const answer = await http().get(path).set('Cookie', owner.cookie).expect(200)
    expect(answer.body).toEqual({ groups: [], limits: [] })

    // Every write still works on such a row, without a migration first.
    await http()
      .post(`${path}/groups`)
      .set('Cookie', owner.cookie)
      .send({ name: 'web' })
      .expect(201)
    const limited = await http()
      .put(`${path}/limits`)
      .set('Cookie', owner.cookie)
      .send({ kind: 'folder', path: 'email/', access: 'limited', groups: ['web'] })
      .expect(200)
    expect(limited.body.limits).toEqual([
      expect.objectContaining({ path: 'email/', groups: ['web'] }),
    ])
  })

  it('keeps the groups and limits of an old project row through a save of a stale read', async () => {
    const old = await createProject(harness.app, owner.cookie)
    const id = new Types.ObjectId(old.id)
    await projects().collection.updateOne(
      { _id: id },
      { $unset: { accessGroups: '', accessLimits: '' } },
    )
    // Read as the guard reads it, before the access writes land.
    const stale = await projects().findById(id).exec()
    if (!stale) throw new Error('the project row is gone')

    const service = harness.app.get(AccessService)
    await service.createGroup((await projects().findById(id).exec())!, 'web')
    await service.setLimit(
      (await projects().findById(id).exec())!,
      { kind: 'folder', path: 'email/', access: 'limited', groups: ['web'] },
      `user:${owner.user.id}`,
    )

    // An unrelated change, saved the way `ProjectsService.update` saves.
    stale.name = 'Renamed meanwhile'
    await stale.save()

    const raw = await projects().collection.findOne({ _id: id })
    expect(raw?.name).toBe('Renamed meanwhile')
    expect(raw?.accessGroups).toEqual([expect.objectContaining({ name: 'web' })])
    expect(raw?.accessLimits).toEqual([expect.objectContaining({ kind: 'folder', path: 'email/' })])
  })

  it('lets a cli key of the project read access, and no other key', async () => {
    const own = await createKey(harness.app, owner.cookie, project.slug, { kind: 'cli' })
    const deliveryKey = await createKey(harness.app, owner.cookie, project.slug, {
      kind: 'delivery',
      env: 'prod',
      scopes: ['content:read'],
    })
    const other = await createProject(harness.app, owner.cookie)
    const elsewhere = await createKey(harness.app, owner.cookie, other.slug, { kind: 'cli' })
    const asKey = (key: { keyId: string; secret: string }) => basicAuth(key.keyId, key.secret)

    const answer = await http().get(base()).set('Authorization', asKey(own)).expect(200)
    expect(answer.body).toEqual(await read())

    // What the same keys hear on another viewer route of the project.
    const environments = `/api/v1/projects/${project.slug}/environments`
    for (const [key, status] of [
      [elsewhere, 404],
      [deliveryKey, 403],
    ] as const) {
      const there = await http().get(environments).set('Authorization', asKey(key))
      const here = await http().get(base()).set('Authorization', asKey(key))
      expect(there.status).toBe(status)
      expect(here.status).toBe(status)
      expect(here.body).toEqual(there.body)
    }
  })

  it('lets only an owner create a group', async () => {
    await createGroup('web', editor).expect(403)
    await createGroup('web', viewer).expect(403)
  })

  it('creates a group, and refuses a taken name and one outside the grammar', async () => {
    const created = await createGroup('web').expect(201)
    expect(created.body).toEqual({
      id: expect.any(String),
      name: 'web',
      createdAt: expect.any(String),
    })

    const taken = await createGroup('web').expect(422)
    expect(taken.body.fields).toEqual({ name: 'This project already has a group with that name.' })

    const grammar = await createGroup('Web App').expect(422)
    expect(grammar.body.fields).toEqual({
      name: 'Use lowercase letters, numbers and dashes, starting with a letter or number.',
    })

    await createGroup('backend').expect(201)
    expect((await read()).groups.map((group) => group.name)).toEqual(['backend', 'web'])
  })

  it('limits a folder and a lake to a group, naming who did it', async () => {
    await setLimit({
      kind: 'folder',
      path: 'email/',
      access: 'limited',
      groups: ['backend'],
    }).expect(200)
    const answer = await setLimit({
      kind: 'lake',
      path: 'backend',
      access: 'limited',
      groups: ['backend'],
    }).expect(200)

    const expected = (kind: string, path: string) => ({
      kind,
      path,
      groups: ['backend'],
      updatedAt: expect.any(String),
      updatedBy: `user:${owner.user.id}`,
    })
    expect(answer.body.limits).toEqual(
      expect.arrayContaining([expected('folder', 'email/'), expected('lake', 'backend')]),
    )
    expect(answer.body).toEqual(await read())
  })

  it('refuses a folder path that is not a content folder, or inside a limited one', async () => {
    for (const path of ['email', '_lakes/', 'email/receipts/']) {
      const refused = await setLimit({
        kind: 'folder',
        path,
        access: 'limited',
        groups: ['backend'],
      }).expect(422)
      expect(Object.keys(refused.body.fields)).toEqual(['path'])
      if (path === 'email/receipts/') expect(refused.body.fields.path).toContain('"email/"')
    }
  })

  it('names the grammar of a folder path when it refuses one outside it', async () => {
    for (const path of ['Email/', 'email', 'email//', '.hidden/', '']) {
      const refused = await setLimit({ kind: 'folder', path, access: 'public' }).expect(422)
      expect(refused.body.fields).toEqual({ path: BAD_FOLDER_LIMIT })
    }
    expect(BAD_FOLDER_LIMIT).toBe(
      'Use a folder path ending in a slash whose segments start with a lowercase letter or a ' +
        'digit and hold only lowercase letters, digits, dots, dashes and underscores, such as ' +
        'email/receipts/.',
    )
  })

  it('refuses a folder above a limited one, a schema folder and a bad lake name', async () => {
    for (const body of [
      { kind: 'folder', path: '_schemas/', access: 'limited', groups: [] },
      { kind: 'folder', path: '', access: 'limited', groups: [] },
      { kind: 'lake', path: '_index', access: 'limited', groups: [] },
      { kind: 'lake', path: 'a/b', access: 'limited', groups: [] },
    ]) {
      const refused = await setLimit(body).expect(422)
      expect(Object.keys(refused.body.fields)).toEqual(['path'])
    }
    await setLimit({ kind: 'folder', path: 'deep/er/', access: 'limited', groups: [] }).expect(200)
    const above = await setLimit({ kind: 'folder', path: 'deep/', access: 'limited', groups: [] })
    expect(above.status).toBe(422)
    expect(above.body.fields.path).toContain('"deep/er/"')
    await setLimit({ kind: 'folder', path: 'deep/er/', access: 'public' }).expect(200)
  })

  it('refuses a group the project does not have', async () => {
    const refused = await setLimit({
      kind: 'folder',
      path: 'site/',
      access: 'limited',
      groups: ['nope'],
    }).expect(422)
    expect(refused.body.fields).toEqual({ groups: 'No such access group: nope.' })
    expect(await limitAt('folder', 'site/')).toBeUndefined()
  })

  it('keeps a limit that loses its last group, read by no key', async () => {
    expect(await limitAt('folder', 'email/')).toMatchObject({ groups: ['backend'] })
    await setLimit({ kind: 'folder', path: 'email/', access: 'limited', groups: [] }).expect(200)
    expect(await limitAt('folder', 'email/')).toMatchObject({ groups: [] })
  })

  it('makes content public only when asked, and then without groups', async () => {
    const refused = await setLimit({
      kind: 'folder',
      path: 'email/',
      access: 'public',
      groups: ['backend'],
    }).expect(422)
    expect(refused.body.fields).toEqual({ groups: 'Public content is not limited to groups.' })
    expect(await limitAt('folder', 'email/')).toBeDefined()

    await setLimit({ kind: 'folder', path: 'email/', access: 'public' }).expect(200)
    expect(await limitAt('folder', 'email/')).toBeUndefined()
  })

  it('lets only an owner change a limit', async () => {
    await setLimit({ kind: 'folder', path: 'x/', access: 'limited', groups: [] }, editor).expect(
      403,
    )
    await setLimit({ kind: 'folder', path: 'x/', access: 'limited', groups: [] }, viewer).expect(
      403,
    )
  })

  it('renames a group, and every limit naming it follows', async () => {
    await setLimit({
      kind: 'folder',
      path: 'email/',
      access: 'limited',
      groups: ['backend'],
    }).expect(200)
    const renamed = await http()
      .patch(`${base()}/groups/backend`)
      .set('Cookie', owner.cookie)
      .send({ name: 'mail' })
      .expect(200)
    expect(renamed.body).toMatchObject({ name: 'mail' })

    const after = await read()
    expect(after.groups.map((group) => group.name)).toEqual(['mail', 'web'])
    expect(after.limits.map((limit) => limit.groups)).toEqual([['mail'], ['mail']])

    const taken = await http()
      .patch(`${base()}/groups/mail`)
      .set('Cookie', owner.cookie)
      .send({ name: 'web' })
      .expect(422)
    expect(taken.body.fields).toEqual({ name: 'This project already has a group with that name.' })
    await http()
      .patch(`${base()}/groups/nope`)
      .set('Cookie', owner.cookie)
      .send({ name: 'other' })
      .expect(404)
    await http()
      .patch(`${base()}/groups/mail`)
      .set('Cookie', editor.cookie)
      .send({ name: 'other' })
      .expect(403)
  })

  it('refuses to delete a group a live key or a limit still names, then deletes it', async () => {
    const key = await createKey(harness.app, owner.cookie, project.slug, {
      kind: 'delivery',
      env: 'prod',
      scopes: ['content:read'],
    })
    await http()
      .patch(`/api/v1/projects/${project.slug}/keys/${key.keyId}`)
      .set('Cookie', owner.cookie)
      .send({ group: 'web' })
      .expect(200)

    const inUse = {
      error: 'group_in_use',
      message: 'Move its keys and its limits to another group first.',
    }
    const byKey = await http()
      .delete(`${base()}/groups/web`)
      .set('Cookie', owner.cookie)
      .expect(409)
    expect(byKey.body).toEqual(inUse)
    const byLimit = await http()
      .delete(`${base()}/groups/mail`)
      .set('Cookie', owner.cookie)
      .expect(409)
    expect(byLimit.body).toEqual(inUse)
    await http().delete(`${base()}/groups/web`).set('Cookie', editor.cookie).expect(403)

    await http()
      .delete(`/api/v1/projects/${project.slug}/keys/${key.keyId}`)
      .set('Cookie', owner.cookie)
      .expect(204)
    await setLimit({ kind: 'folder', path: 'email/', access: 'public' }).expect(200)
    await setLimit({ kind: 'lake', path: 'backend', access: 'public' }).expect(200)
    await http().delete(`${base()}/groups/web`).set('Cookie', owner.cookie).expect(204)
    await http().delete(`${base()}/groups/mail`).set('Cookie', owner.cookie).expect(204)
    expect(await read()).toEqual({ groups: [], limits: [] })

    // The revoked key keeps its row, and answers for a group that is gone.
    const row = await keys().findOne({ keyId: key.keyId }).exec()
    expect(row?.revokedAt).not.toBeNull()
    await http().delete(`${base()}/groups/web`).set('Cookie', owner.cookie).expect(404)
  })

  it('caps a project at 50 groups', async () => {
    const capped = await createProject(harness.app, owner.cookie)
    const groups = Array.from({ length: 50 }, (_, at) => ({
      _id: new Types.ObjectId(),
      name: `g${at}`,
      createdAt: new Date(),
    }))
    await projects().updateOne(
      { _id: new Types.ObjectId(capped.id) },
      { $set: { accessGroups: groups } },
    )
    const refused = await http()
      .post(`/api/v1/projects/${capped.slug}/access/groups`)
      .set('Cookie', owner.cookie)
      .send({ name: 'one-more' })
      .expect(422)
    expect(Object.values(refused.body.fields)).toEqual(['A project has at most 50 access groups.'])
  })

  it('caps a project at 200 limits, and still changes one it has', async () => {
    const capped = await createProject(harness.app, owner.cookie)
    const limits = Array.from({ length: 200 }, (_, at) => ({
      kind: 'lake',
      path: `lake-${at}`,
      groupIds: [],
      updatedAt: new Date(),
      updatedBy: `user:${owner.user.id}`,
    }))
    await projects().updateOne(
      { _id: new Types.ObjectId(capped.id) },
      { $set: { accessLimits: limits } },
    )
    const path = `/api/v1/projects/${capped.slug}/access/limits`
    const refused = await http()
      .put(path)
      .set('Cookie', owner.cookie)
      .send({ kind: 'lake', path: 'one-more', access: 'limited', groups: [] })
      .expect(422)
    expect(Object.values(refused.body.fields)).toEqual(['A project has at most 200 limits.'])
    await http()
      .put(path)
      .set('Cookie', owner.cookie)
      .send({ kind: 'lake', path: 'lake-7', access: 'limited', groups: [] })
      .expect(200)
  })

  /**
   * Each case reads the row as the guard would, changes it behind that read,
   * then hands the service the stale document: the in-memory rule passes, so
   * only the write's own condition can refuse it.
   */
  describe('a write that lost its race', () => {
    const service = () => harness.app.get(AccessService)
    const group = (name: string) => ({ _id: new Types.ObjectId(), name, createdAt: new Date() })
    const limit = (kind: 'folder' | 'lake', path: string, groupIds: Types.ObjectId[] = []) => ({
      kind,
      path,
      groupIds,
      updatedAt: new Date(),
      updatedBy: 'user:meanwhile',
    })

    /** A project with these stored fields, read once and then changed by `meanwhile`, if given. */
    const staleProject = async (
      stored: { accessGroups?: unknown[]; accessLimits?: unknown[] },
      meanwhile?: Record<string, unknown>,
    ) => {
      const made = await createProject(harness.app, owner.cookie)
      const id = new Types.ObjectId(made.id)
      await projects().collection.updateOne(
        { _id: id },
        { $set: { accessGroups: [], accessLimits: [], ...stored } },
      )
      const stale = await projects().findById(id).exec()
      if (!stale) throw new Error('the project row is gone')
      if (meanwhile) await projects().collection.updateOne({ _id: id }, meanwhile)
      const row = async () => {
        const raw = await projects().collection.findOne({ _id: id })
        return { accessGroups: raw?.accessGroups, accessLimits: raw?.accessLimits }
      }
      return { stale, id, before: await row(), row }
    }

    /** What the service threw, as the HTTP answer would carry it. */
    const refusal = async (attempt: Promise<unknown>) => {
      try {
        await attempt
      } catch (err) {
        if (err instanceof HttpException)
          return { status: err.getStatus(), body: err.getResponse() }
        throw err
      }
      throw new Error('the write went through')
    }
    const fieldsOf = (answer: { status: number; body: unknown }) => {
      expect(answer.status).toBe(422)
      return (answer.body as { fields: Record<string, string> }).fields
    }
    const limited = (kind: 'folder' | 'lake', path: string, groups: string[] = []) =>
      ({ kind, path, access: 'limited', groups }) as const

    it('refuses a folder inside one limited meanwhile', async () => {
      const { stale, before, row } = await staleProject(
        {},
        { $push: { accessLimits: limit('folder', 'a/') } },
      )
      const answer = await refusal(service().setLimit(stale, limited('folder', 'a/b/c/'), 'user:x'))
      expect(fieldsOf(answer)).toEqual({
        path: '"a/" is already limited. Limits cannot be nested; change that one instead.',
      })
      expect(await row()).toEqual(before)
    })

    it('refuses a folder above one limited meanwhile', async () => {
      const { stale, before, row } = await staleProject(
        {},
        { $push: { accessLimits: limit('folder', 'a/b/c/') } },
      )
      const answer = await refusal(service().setLimit(stale, limited('folder', 'a/b/'), 'user:x'))
      expect(fieldsOf(answer)).toEqual({
        path: '"a/b/c/" is already limited. Limits cannot be nested; change that one instead.',
      })
      expect(await row()).toEqual(before)
    })

    it('still limits a folder beside one limited meanwhile, or a lake of its name', async () => {
      const { stale, row } = await staleProject(
        {},
        { $push: { accessLimits: { $each: [limit('folder', 'a/bc/'), limit('lake', 'a')] } } },
      )
      const view = await service().setLimit(stale, limited('folder', 'a/b/'), 'user:x')
      expect(view.limits.map((one) => `${one.kind}:${one.path}`)).toEqual([
        'folder:a/b/',
        'folder:a/bc/',
        'lake:a',
      ])
      expect((await row()).accessLimits).toHaveLength(3)
    })

    it('refuses a new limit to a group deleted meanwhile', async () => {
      const web = group('web')
      const { stale, before, row } = await staleProject(
        { accessGroups: [web] },
        { $pull: { accessGroups: { _id: web._id } } },
      )
      const answer = await refusal(
        service().setLimit(stale, limited('folder', 'x/', ['web']), 'user:x'),
      )
      expect(fieldsOf(answer)).toEqual({ groups: 'No such access group: web.' })
      expect(await row()).toEqual(before)
    })

    it('refuses to change a limit to a group deleted meanwhile', async () => {
      const web = group('web')
      const { stale, before, row } = await staleProject(
        { accessGroups: [web], accessLimits: [limit('folder', 'x/')] },
        { $pull: { accessGroups: { _id: web._id } } },
      )
      const answer = await refusal(
        service().setLimit(stale, limited('folder', 'x/', ['web']), 'user:x'),
      )
      expect(fieldsOf(answer)).toEqual({ groups: 'No such access group: web.' })
      expect(await row()).toEqual(before)
    })

    it('refuses to delete a group a limit came to name meanwhile', async () => {
      const web = group('web')
      const { stale, before, row } = await staleProject(
        { accessGroups: [web] },
        { $push: { accessLimits: limit('folder', 'x/', [web._id]) } },
      )
      const answer = await refusal(service().deleteGroup(stale, 'web'))
      expect(answer).toEqual({
        status: 409,
        body: {
          error: 'group_in_use',
          message: 'Move its keys and its limits to another group first.',
        },
      })
      expect(await row()).toEqual(before)
    })

    it('refuses a group past the cap reached meanwhile', async () => {
      const groups = Array.from({ length: 49 }, (_, at) => group(`g${at}`))
      const { stale, before, row } = await staleProject(
        { accessGroups: groups },
        { $push: { accessGroups: group('g49') } },
      )
      const answer = await refusal(service().createGroup(stale, 'one-more'))
      expect(fieldsOf(answer)).toEqual({ _form: 'A project has at most 50 access groups.' })
      expect(await row()).toEqual(before)
    })

    it('refuses a limit past the cap reached meanwhile', async () => {
      const limits = Array.from({ length: 199 }, (_, at) => limit('lake', `lake-${at}`))
      const { stale, before, row } = await staleProject(
        { accessLimits: limits },
        { $push: { accessLimits: limit('lake', 'lake-199') } },
      )
      const answer = await refusal(service().setLimit(stale, limited('lake', 'one-more'), 'user:x'))
      expect(fieldsOf(answer)).toEqual({ _form: 'A project has at most 200 limits.' })
      expect(await row()).toEqual(before)
    })

    it('answers conflict when the fresh read is beaten too', async () => {
      // Two reads of the row before a limit on "b/" lands: the service's own
      // second read is handed the second one, so its condition misses again.
      const { stale, id, row } = await staleProject({})
      const again = await projects().findById(id).exec()
      await projects().collection.updateOne(
        { _id: id },
        { $push: { accessLimits: limit('folder', 'b/') } },
      )
      const before = await row()
      const findById = jest
        .spyOn(projects(), 'findById')
        .mockReturnValueOnce({ exec: async () => again } as never)
      try {
        const answer = await refusal(service().setLimit(stale, limited('folder', 'b/c/'), 'user:x'))
        expect(answer).toEqual({
          status: 409,
          body: {
            error: 'conflict',
            message:
              'Somebody changed this project’s access at the same moment. Read it again and retry.',
          },
        })
        expect(findById).toHaveBeenCalledTimes(1)
      } finally {
        findById.mockRestore()
      }
      expect(await row()).toEqual(before)
    })
  })
})
