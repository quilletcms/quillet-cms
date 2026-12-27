import { getModelToken } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import request from 'supertest'
import { ApiKey, type ApiKeyDocument } from '../src/keys/schemas/api-key.schema'
import { Project, type ProjectDocument } from '../src/projects/schemas/project.schema'
import {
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
})
