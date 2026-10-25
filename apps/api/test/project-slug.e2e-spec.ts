import request from 'supertest'
import { assets, createProject, docs, registerAndLogin, type TestProject } from './helpers/factory'
import { withTestApp } from './setup'

/**
 * Renaming a project's slug (Settings › Project).
 *
 * The old slug stays an alias of the project — every API, delivery and asset
 * URL written with it keeps answering, and no other project can take it —
 * until an owner removes it, which frees it for good.
 */
describe('a project’s slug', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())
  let cookie: string[]

  beforeAll(async () => {
    ctx = await withTestApp()
    cookie = (await registerAndLogin(ctx.app)).cookie
  })
  afterAll(async () => {
    await ctx?.close()
  })

  let sequence = 0
  const slugFor = (name: string) => `${name}-${process.env.JEST_WORKER_ID ?? '1'}-${++sequence}`

  const rename = (from: string, to: string, auth = cookie) =>
    http().patch(`/api/v1/projects/${from}`).set('Cookie', auth).send({ slug: to })
  const forget = (project: string, slug: string, auth = cookie) =>
    http().delete(`/api/v1/projects/${project}/previous-slugs/${slug}`).set('Cookie', auth)
  const read = (slug: string) => http().get(`/api/v1/projects/${slug}`).set('Cookie', cookie)

  async function aProject(): Promise<TestProject> {
    return createProject(ctx.app, cookie, { slug: slugFor('old') })
  }

  it('renames, and keeps answering to the old slug', async () => {
    const project = await aProject()
    const next = slugFor('new')

    const renamed = await rename(project.slug, next).expect(200)
    expect(renamed.body).toMatchObject({ slug: next, previousSlugs: [project.slug] })

    expect((await read(next).expect(200)).body.slug).toBe(next)
    // The old address is the same project, and says what it is called now.
    expect((await read(project.slug).expect(200)).body).toMatchObject({
      id: project.id,
      slug: next,
    })
  })

  it('lowercases and trims the new slug, like a new project’s', async () => {
    const project = await aProject()
    const next = slugFor('cased')
    const renamed = await rename(project.slug, `  ${next.toUpperCase()} `).expect(200)
    expect(renamed.body.slug).toBe(next)
  })

  it('refuses a slug that is not lowercase-and-hyphens, on the slug field', async () => {
    const project = await aProject()
    const refused = await rename(project.slug, 'Not a slug!').expect(422)
    expect(refused.body.fields.slug).toBeDefined()
  })

  it('refuses another project’s slug, current or old, on the slug field', async () => {
    const taken = await aProject()
    const project = await aProject()
    const refused = await rename(project.slug, taken.slug).expect(422)
    expect(refused.body.fields).toEqual({ slug: 'That slug is already taken.' })

    const moved = slugFor('moved')
    await rename(taken.slug, moved).expect(200)
    // `taken.slug` is now an old slug of the first project: still not free.
    const again = await rename(project.slug, taken.slug).expect(422)
    expect(again.body.fields).toEqual({ slug: 'That slug is already taken.' })
    const created = await http()
      .post('/api/v1/projects')
      .set('Cookie', cookie)
      .send({ slug: taken.slug, name: 'Squatter', defaultLocale: 'en-US', locales: ['en-US'] })
      .expect(422)
    expect(created.body.fields).toEqual({ slug: 'That slug is already taken.' })
  })

  it('takes an old slug back, which stops it being an old one', async () => {
    const project = await aProject()
    const next = slugFor('new')
    await rename(project.slug, next).expect(200)

    const back = await rename(next, project.slug).expect(200)
    expect(back.body).toMatchObject({ slug: project.slug, previousSlugs: [next] })
  })

  it('changes nothing when the slug is the one it already has', async () => {
    const project = await aProject()
    const same = await rename(project.slug, project.slug).expect(200)
    expect(same.body).toMatchObject({ slug: project.slug, previousSlugs: [] })
  })

  it('forgets an old slug for good: it stops answering and is free again', async () => {
    const project = await aProject()
    const next = slugFor('new')
    await rename(project.slug, next).expect(200)

    const forgotten = await forget(next, project.slug).expect(200)
    expect(forgotten.body).toMatchObject({ slug: next, previousSlugs: [] })
    await read(project.slug).expect(404)

    // Free for anybody, including another project.
    await createProject(ctx.app, cookie, { slug: project.slug })
  })

  it('answers 404 for a slug that is not one of the project’s old ones', async () => {
    const project = await aProject()
    const other = await aProject()
    await forget(project.slug, project.slug).expect(404)
    await forget(project.slug, other.slug).expect(404)
    await forget(project.slug, 'never-was').expect(404)
  })

  it('leaves both to owners: an editor may do neither', async () => {
    const project = await aProject()
    const editor = await registerAndLogin(ctx.app)
    await http()
      .post(`/api/v1/projects/${project.slug}/members`)
      .set('Cookie', cookie)
      .send({ email: editor.user.email, role: 'editor' })
      .expect(201)

    await rename(project.slug, slugFor('new'), editor.cookie).expect(403)

    const next = slugFor('new')
    await rename(project.slug, next).expect(200)
    await forget(next, project.slug, editor.cookie).expect(403)
  })

  it('keeps an asset link written with the old slug working, until the old slug is forgotten', async () => {
    const project = await aProject()
    const media = assets(ctx.app, cookie, project.slug)
    const hero = (await media.upload('pixel.png').expect(201)).body
    const oldPath = `/d/v1/${project.slug}/assets/${hero.id}`

    const next = slugFor('new')
    await rename(project.slug, next).expect(200)

    // The bytes still answer at the old address…
    await http().get(oldPath).expect(200)
    // …and a body that names the asset by it is still a reference to it.
    await docs(ctx.app, cookie, next, 'prod')
      .put('guides/intro', 'en-US', { type: 'md', content: `![A hero](${oldPath})\n` })
      .expect(200)
    expect(
      (await assets(ctx.app, cookie, next).references(hero.id).expect(200)).body.usedBy,
    ).toEqual([{ env: 'prod', key: 'guides/intro', locale: 'en-US', path: '' }])

    await forget(next, project.slug).expect(200)
    await http().get(oldPath).expect(404)
  })
})
