import { assets, createProject, registerAndLogin } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

describe('private assets', () => {
  let ctx: TestApp
  let cookie: string[]
  let slug: string

  beforeAll(async () => {
    ctx = await withTestApp()
    const user = await registerAndLogin(ctx.app)
    cookie = user.cookie
    slug = (await createProject(ctx.app, cookie)).slug
  })

  afterAll(async () => {
    await ctx.close()
  })

  it('defaults an upload to public', async () => {
    const created = await assets(ctx.app, cookie, slug).upload('pixel.png').expect(201)
    expect(created.body.visibility).toBe('public')
  })

  it('takes a visibility part on the upload', async () => {
    const created = await assets(ctx.app, cookie, slug)
      .upload('wide.png', { visibility: 'private' })
      .expect(201)
    expect(created.body.visibility).toBe('private')
  })

  it('refuses a visibility that is neither', async () => {
    const refused = await assets(ctx.app, cookie, slug)
      .upload('noise.jpg', { visibility: 'secret' })
      .expect(422)
    expect(refused.body.fields.visibility).toBe('Choose public or private.')
  })

  it('flips both ways through PATCH', async () => {
    const client = assets(ctx.app, cookie, slug)
    const created = await client.upload('photo.jpg').expect(201)
    const id = created.body.id as string

    const made = await client.patch(id, { visibility: 'private' }).expect(200)
    expect(made.body.visibility).toBe('private')

    const back = await client.patch(id, { visibility: 'public' }).expect(200)
    expect(back.body.visibility).toBe('public')
  })

  it('keeps the existing asset, and its visibility, when the bytes are already here', async () => {
    const client = assets(ctx.app, cookie, slug)
    const first = await client.upload('still.gif').expect(201)
    const again = await client.upload('still.gif', { visibility: 'private' }).expect(200)
    expect(again.body.id).toBe(first.body.id)
    expect(again.body.visibility).toBe('public')
  })

  describe('the listing filter', () => {
    it('returns only the visibility asked for, and composes with the type filter', async () => {
      const client = assets(ctx.app, cookie, slug)
      const pub = await client.upload('clean.svg').expect(201)
      const priv = await client.upload('rotated.jpg', { visibility: 'private' }).expect(201)

      const privateOnly = await client.list({ visibility: 'private' }).expect(200)
      const ids = privateOnly.body.items.map((item: { id: string }) => item.id)
      expect(ids).toContain(priv.body.id)
      expect(ids).not.toContain(pub.body.id)

      const narrowed = await client.list({ visibility: 'private', mime: 'image/png' }).expect(200)
      expect(narrowed.body.items.map((item: { id: string }) => item.id)).not.toContain(priv.body.id)
    })

    it('refuses a visibility that is neither', async () => {
      const refused = await assets(ctx.app, cookie, slug).list({ visibility: 'secret' }).expect(422)
      expect(refused.body.fields.visibility).toBe('Choose public or private.')
    })
  })
})
