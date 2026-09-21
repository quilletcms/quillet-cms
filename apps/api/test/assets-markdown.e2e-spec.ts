import type { INestApplication } from '@nestjs/common'
import { PRIVATE_IN_MARKDOWN } from '../src/assets/markdown-asset-references'
import { ConfigService } from '../src/config/config.module'
import { COULD_NOT_SAVE } from '../src/documents/inputs'
import { EnvironmentsService } from '../src/environments/environments.service'
import { PreviewTokenSigner } from '../src/preview/preview-token'
import {
  assets,
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  registerAndLogin,
  type AssetsClient,
  type DeliveryClient,
  type DocumentsClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

type Fixture = {
  media: AssetsClient
  prod: DocumentsClient
  deliver: DeliveryClient
  slug: string
  /** A live preview token for one draft of `prod`. */
  tokenFor: (key: string, locale?: string) => string
}

/**
 * A body written the way a writer writes one: the file is named by its URL,
 * because a string has nowhere to put a `{ "$asset" }`.
 */
describe('assets named by a Markdown body', () => {
  let harness: TestApp
  let app: INestApplication
  let baseUrl: string

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    // The emitter's own origin, never a literal: a suite that hard-coded one
    // would pass against a deployment whose `ASSET_PUBLIC_URL` is set.
    baseUrl = app.get(ConfigService).get().baseUrl.replace(/\/$/, '')
  })
  afterAll(() => harness?.close())

  async function fixture(): Promise<Fixture> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, { locales: ['en-US'] })
    const key = await createKey(app, cookie, project.slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'prod',
    })
    const envId = (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString()
    const signer = app.get(PreviewTokenSigner)
    return {
      media: assets(app, cookie, project.slug),
      prod: docs(app, cookie, project.slug, 'prod'),
      deliver: delivery(app, project.slug, 'prod', basicAuth(key.keyId, key.secret)),
      slug: project.slug,
      tokenFor: (key, locale = 'en-US') =>
        signer.mint({ projectId: project.id, envId, key, locale }).token,
    }
  }

  /** The URL this deployment emits for one of this project's assets. */
  const urlOf = (slug: string, id: string): string => `${baseUrl}/d/v1/${slug}/assets/${id}`

  it('records the reference, guards the delete and names the document in "Used by"', async () => {
    const { prod, media, slug } = await fixture()
    const hero = (await media.upload('pixel.png').expect(201)).body
    const url = urlOf(slug, hero.id)

    await prod
      .put('guides/intro', 'en-US', { type: 'md', content: `# Guide\n\n![A hero](${url})\n` })
      .expect(200)

    const references = await media.references(hero.id).expect(200)
    expect(references.body.usedBy).toEqual([
      { env: 'prod', key: 'guides/intro', locale: 'en-US', path: '' },
    ])
    // The delete guard reads `documents.assets[]`, which the save filled: the
    // same protection a JSON pointer has, for free.
    const refused = await media.del(hero.id).expect(409)
    expect(refused.body.error).toBe('in_use')
    expect(refused.body.usedBy).toContainEqual({
      env: 'prod',
      key: 'guides/intro',
      locale: 'en-US',
    })
  })

  it('refuses a private file, on `content`, in the dashboard’s own sentence', async () => {
    const { prod, media, slug } = await fixture()
    const secret = (await media.upload('pixel.png', { visibility: 'private' }).expect(201)).body
    const url = urlOf(slug, secret.id)

    const refused = await prod
      .put('guides/intro', 'en-US', { type: 'md', content: `![x](${url})\n` })
      .expect(422)
    expect(refused.body.fields).toEqual({ content: PRIVATE_IN_MARKDOWN })
    expect(refused.body.message).toBe(COULD_NOT_SAVE)
  })

  it('refuses a URL of this deployment naming nothing', async () => {
    const { prod, slug } = await fixture()
    const url = urlOf(slug, 'z'.repeat(26))
    const refused = await prod
      .put('guides/intro', 'en-US', { type: 'md', content: `![x](${url})` })
      .expect(422)
    expect(refused.body.fields.content).toMatch(/^No asset "/)
  })

  it('leaves a foreign URL alone, and records nothing', async () => {
    const { prod, media } = await fixture()
    const hero = (await media.upload('pixel.png').expect(201)).body
    await prod
      .put('guides/intro', 'en-US', {
        type: 'md',
        content: `![a](https://elsewhere.example/d/v1/acme/assets/${hero.id})\n`,
      })
      .expect(200)
    expect((await media.references(hero.id).expect(200)).body.usedBy).toEqual([])
    await media.del(hero.id).expect(204)
  })

  it('lists the image in `_meta.assets` on delivery, and leaves the body a string', async () => {
    const { prod, media, slug, deliver } = await fixture()
    const hero = (await media.upload('pixel.png').expect(201)).body
    const body = `![A hero](${urlOf(slug, hero.id)})\n`
    await prod.put('guides/intro', 'en-US', { type: 'md', content: body }).expect(200)
    await prod.publish([{ key: 'guides/intro', locale: 'en-US' }]).expect(200)

    const served = await deliver.content('guides/intro', { locale: 'en-US' }).expect(200)
    // Still the string the CLI pushed, byte for byte: `md` delivery is
    // unchanged (§5), and `_meta` is a report beside it rather than a rewrite
    // of it.
    expect(served.body.content).toBe(body)
    expect(served.body._meta.assets).toEqual([{ path: '', id: hero.id }])
  })

  it('reports them on a preview read too, where the body is still a draft', async () => {
    const { prod, media, slug, deliver, tokenFor } = await fixture()
    const hero = (await media.upload('pixel.png').expect(201)).body
    const body = `![A hero](${urlOf(slug, hero.id)})\n`
    // Written and never published: the draft path resolves the same body, and
    // a preview of a page is only useful if its images are in the report too.
    await prod.put('guides/draft', 'en-US', { type: 'md', content: body }).expect(200)

    const served = await deliver
      .content('guides/draft', { locale: 'en-US', preview: tokenFor('guides/draft') })
      .expect(200)
    expect(served.body.content).toBe(body)
    expect(served.body._meta.assets).toEqual([{ path: '', id: hero.id }])
  })

  it('does the same for a plain-text body', async () => {
    const { prod, media, slug } = await fixture()
    const hero = (await media.upload('pixel.png').expect(201)).body
    await prod
      .put('notes/links', 'en-US', {
        type: 'text',
        content: `See ${urlOf(slug, hero.id)}\n`,
      })
      .expect(200)
    expect((await media.references(hero.id).expect(200)).body.usedBy).toHaveLength(1)
  })

  it('drops the reference when the URL is taken out again', async () => {
    const { prod, media, slug } = await fixture()
    const hero = (await media.upload('pixel.png').expect(201)).body
    await prod
      .put('guides/intro', 'en-US', { type: 'md', content: `![a](${urlOf(slug, hero.id)})` })
      .expect(200)
    await prod.put('guides/intro', 'en-US', { type: 'md', content: '# Guide\n' }).expect(200)
    expect((await media.references(hero.id).expect(200)).body.usedBy).toEqual([])
    await media.del(hero.id).expect(204)
  })
})
