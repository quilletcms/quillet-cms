import request from 'supertest'
import { createProject, registerAndLogin } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

describe('asset folders', () => {
  let ctx: TestApp
  let cookie: string[]
  let slug: string

  const base = () => `/api/v1/projects/${slug}/folders`
  const create = (body: unknown) =>
    request(ctx.app.getHttpServer()).post(base()).set('Cookie', cookie).send(body)
  const patch = (id: string, body: unknown) =>
    request(ctx.app.getHttpServer()).patch(`${base()}/${id}`).set('Cookie', cookie).send(body)
  const remove = (id: string) =>
    request(ctx.app.getHttpServer()).delete(`${base()}/${id}`).set('Cookie', cookie)
  const list = () => request(ctx.app.getHttpServer()).get(base()).set('Cookie', cookie)

  beforeAll(async () => {
    ctx = await withTestApp()
    const user = await registerAndLogin(ctx.app)
    cookie = user.cookie
    slug = (await createProject(ctx.app, cookie)).slug
  })

  afterAll(async () => {
    await ctx.close()
  })

  it('creates at the root and nested, and lists them flat', async () => {
    const brand = await create({ name: 'Brand' }).expect(201)
    expect(brand.body.parentId).toBeNull()

    const logos = await create({ name: 'Logos', parentId: brand.body.id }).expect(201)
    expect(logos.body.parentId).toBe(brand.body.id)

    const all = await list().expect(200)
    const ids = all.body.items.map((f: { id: string }) => f.id)
    expect(ids).toContain(brand.body.id)
    expect(ids).toContain(logos.body.id)
  })

  it('refuses a name that is only a slash away from a path', async () => {
    const refused = await create({ name: 'brand/logos' }).expect(422)
    expect(refused.body.fields.name).toBe('A folder name cannot contain a slash.')
  })

  it('refuses two folders sharing a name in one place, and allows it in two', async () => {
    const press = await create({ name: 'Press' }).expect(201)
    await create({ name: 'Press' }).expect(422)

    // The same name under a different parent is a different folder.
    await create({ name: 'Shared', parentId: press.body.id }).expect(201)
    await create({ name: 'Shared' }).expect(201)
  })

  it('renames and reparents in one write', async () => {
    const home = await create({ name: 'Home' }).expect(201)
    const child = await create({ name: 'Child', parentId: home.body.id }).expect(201)
    const other = await create({ name: 'Other' }).expect(201)

    const moved = await patch(child.body.id, {
      name: 'Renamed',
      parentId: other.body.id,
    }).expect(200)
    expect(moved.body.name).toBe('Renamed')
    expect(moved.body.parentId).toBe(other.body.id)
  })

  it('refuses a folder moved into itself or into its own descendant', async () => {
    const a = await create({ name: 'A' }).expect(201)
    const b = await create({ name: 'B', parentId: a.body.id }).expect(201)

    const intoSelf = await patch(a.body.id, { parentId: a.body.id }).expect(422)
    expect(intoSelf.body.fields.parentId).toBe('A folder cannot be moved inside itself.')
    await patch(a.body.id, { parentId: b.body.id }).expect(422)
  })

  it('refuses past the depth cap, on create and on move', async () => {
    let parentId: string | null = null
    const chain: string[] = []
    for (let level = 1; level <= 5; level++) {
      const made = await create({ name: `L${level}`, parentId }).expect(201)
      parentId = made.body.id as string
      chain.push(parentId)
    }
    const refused = await create({ name: 'L6', parentId }).expect(422)
    expect(refused.body.fields.parentId).toBe('Folders cannot nest more than 5 deep.')

    // And a move whose SUBTREE would breach it: a two-deep pair cannot go
    // under the fourth level, because its child would land at six.
    const pair = await create({ name: 'Pair' }).expect(201)
    await create({ name: 'PairChild', parentId: pair.body.id }).expect(201)
    await patch(pair.body.id, { parentId: chain[3] }).expect(422)
  })

  it('deletes an empty folder, and refuses one that is not', async () => {
    const holder = await create({ name: 'Holder' }).expect(201)
    const held = await create({ name: 'Held', parentId: holder.body.id }).expect(201)

    const refused = await remove(holder.body.id).expect(409)
    expect(refused.body.error).toBe('in_use')
    expect(refused.body.contains).toEqual({ files: 0, folders: 1 })

    await remove(held.body.id).expect(204)
    await remove(holder.body.id).expect(204)
    // The name is free again once the folder is gone.
    await create({ name: 'Holder' }).expect(201)
  })

  it('answers 404 for a folder of another project, not 403', async () => {
    const other = (await createProject(ctx.app, cookie)).slug
    const mine = await create({ name: 'Mine' }).expect(201)
    await request(ctx.app.getHttpServer())
      .patch(`/api/v1/projects/${other}/folders/${mine.body.id}`)
      .set('Cookie', cookie)
      .send({ name: 'Theirs' })
      .expect(404)
  })
})
