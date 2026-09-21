import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { PRIVATE_IN_MARKDOWN } from '../src/assets/markdown-asset-references'
import { ConfigService } from '../src/config/config.module'
import { AssetsService } from '../src/assets/assets.service'
import { contentHash } from '../src/documents/content-hash'
import { COULD_NOT_SAVE } from '../src/documents/inputs'
import { MAX_INLINED_ASSETS } from '../src/documents/resolved'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../src/documents/schemas/document-version.schema'
import { Document, type DocumentDocument } from '../src/documents/schemas/document.schema'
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
  projectId: string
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
      projectId: project.id,
      tokenFor: (key, locale = 'en-US') =>
        signer.mint({ projectId: project.id, envId, key, locale }).token,
    }
  }

  /** The URL this deployment emits for one of this project's assets. */
  const urlOf = (slug: string, id: string): string => `${baseUrl}/d/v1/${slug}/assets/${id}`

  /** The origin-less form the editor writes (design §3.2). */
  const pathOf = (slug: string, id: string): string => `/d/v1/${slug}/assets/${id}`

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

  it('does all three for the origin-less path the editor writes', async () => {
    const { prod, media, slug, deliver } = await fixture()
    const hero = (await media.upload('pixel.png').expect(201)).body
    const body = `# Guide\n\n![A hero](${pathOf(slug, hero.id)})\n`

    await prod.put('guides/intro', 'en-US', { type: 'md', content: body }).expect(200)
    await prod.publish([{ key: 'guides/intro', locale: 'en-US' }]).expect(200)

    // Recorded, so "Used by" names the document…
    expect((await media.references(hero.id).expect(200)).body.usedBy).toEqual([
      { env: 'prod', key: 'guides/intro', locale: 'en-US', path: '' },
    ])
    // …the delete guard holds…
    expect((await media.del(hero.id).expect(409)).body.error).toBe('in_use')
    // …and delivery reports it beside a body it did not touch.
    const served = await deliver.content('guides/intro', { locale: 'en-US' }).expect(200)
    expect(served.body.content).toBe(body)
    expect(served.body._meta.assets).toEqual([{ path: '', id: hero.id }])
  })

  it('refuses a private file named by path, in the same sentence', async () => {
    const { prod, media, slug } = await fixture()
    const secret = (await media.upload('pixel.png', { visibility: 'private' }).expect(201)).body

    const refused = await prod
      .put('guides/intro', 'en-US', { type: 'md', content: `![x](${pathOf(slug, secret.id)})\n` })
      .expect(422)
    expect(refused.body.fields).toEqual({ content: PRIVATE_IN_MARKDOWN })
    expect(refused.body.message).toBe(COULD_NOT_SAVE)
  })

  it('leaves another host’s URL alone even where it ends with this project’s path', async () => {
    // The boundary rule: `https://elsewhere.example/d/v1/<this slug>/assets/<id>`
    // is a suffix match on the relative form and another host's picture.
    const { prod, media, slug } = await fixture()
    const hero = (await media.upload('pixel.png').expect(201)).body
    await prod
      .put('guides/intro', 'en-US', {
        type: 'md',
        content: `![a](https://elsewhere.example${pathOf(slug, hero.id)})\n`,
      })
      .expect(200)
    expect((await media.references(hero.id).expect(200)).body.usedBy).toEqual([])
    await media.del(hero.id).expect(204)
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

  it('leaves the content hash and the ETag exactly where they were', async () => {
    // `_meta.assets` is a report *beside* the body, so it may not reach the
    // identity of the body. The hash is over the resolved payload — key,
    // locale, type and content, and nothing from `_meta` — the ETag is that
    // hash, and an `If-None-Match` carrying it still answers 304. If the
    // report had leaked into either, every page holding a picture would have
    // stopped being cacheable the day this landed.
    const { prod, media, slug, deliver } = await fixture()
    const hero = (await media.upload('pixel.png').expect(201)).body
    const body = `![A hero](${urlOf(slug, hero.id)})\n`
    await prod.put('guides/intro', 'en-US', { type: 'md', content: body }).expect(200)
    await prod.publish([{ key: 'guides/intro', locale: 'en-US' }]).expect(200)

    const served = await deliver.content('guides/intro', { locale: 'en-US' }).expect(200)
    expect(served.body._meta.assets).toEqual([{ path: '', id: hero.id }])
    expect(served.body._meta.contentHash).toBe(
      contentHash({ key: 'guides/intro', locale: 'en-US', type: 'md', content: body }),
    )
    const etag = served.headers.etag as string
    expect(etag).toBe(`W/"${served.body._meta.contentHash}"`)

    await deliver
      .content('guides/intro', { locale: 'en-US' })
      .set('If-None-Match', etag)
      .expect(304)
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

  it('leaves a json document whose body is a bare string exactly as it was', async () => {
    const { prod, media, slug, deliver, projectId } = await fixture()
    const hero = (await media.upload('pixel.png').expect(201)).body
    const body = `![A hero](${urlOf(slug, hero.id)})\n`

    // The front door is shut: a json body has to be an object.
    const refused = await prod
      .put('pages/oddity', 'en-US', { type: 'json', content: body })
      .expect(422)
    expect(refused.body.fields.content).toBe('A json document needs an object body.')

    // So the row is seeded the only way this state exists — a body copied
    // field for field, as a restore copies one. The point is that the report
    // follows the document's *type*, not the shape the bytes happen to have:
    // this document went in through the JSON walk, which found no pointer in
    // a string, so its `assets[]` is empty and its answer has to agree.
    await prod.put('pages/oddity', 'en-US', { type: 'md', content: body }).expect(200)
    await prod.publish([{ key: 'pages/oddity', locale: 'en-US' }]).expect(200)
    const rows = app.get<Model<DocumentDocument>>(getModelToken(Document.name))
    await rows
      .updateOne(
        { projectId, key: 'pages/oddity', locale: 'en-US' },
        { $set: { type: 'json', assets: [] } },
      )
      .exec()

    const served = await deliver.content('pages/oddity', { locale: 'en-US' }).expect(200)
    expect(served.body.content).toBe(body)
    expect(served.body._meta.assets).toEqual([])
    expect(served.body._meta.assetsTruncated).toBeUndefined()
  })

  it('caps the report at MAX_INLINED_ASSETS and says it truncated', async () => {
    const { prod, slug, deliver, projectId } = await fixture()
    // Well-formed ids naming nothing: the cap is about how many ids a body may
    // make this public route look up, which is a question about the body and
    // not about what happens to be uploaded.
    const alphabet = 'abcdefghijklmnopqrstuvwxyz234567'
    const idOf = (n: number): string => {
      let out = ''
      for (let rest = n, place = 0; place < 26; place++, rest = Math.floor(rest / 32)) {
        out = alphabet[rest % 32] + out
      }
      return out
    }
    const ids = Array.from({ length: MAX_INLINED_ASSETS + 1 }, (_, n) => idOf(n))
    expect(new Set(ids).size).toBe(MAX_INLINED_ASSETS + 1)
    const body = ids.map((id) => `![](${urlOf(slug, id)})`).join('\n\n')

    // Written into the published version rather than saved: the save path
    // refuses a URL naming nothing, so a body like this can only have arrived
    // the way the JSON branch's cap assumes one did — copied in by a restore,
    // or written before the rule. That is exactly what the cap is for.
    await prod.put('guides/many', 'en-US', { type: 'md', content: '# Guide\n' }).expect(200)
    await prod.publish([{ key: 'guides/many', locale: 'en-US' }]).expect(200)
    const rows = app.get<Model<DocumentDocument>>(getModelToken(Document.name))
    const row = await rows.findOne({ projectId, key: 'guides/many', locale: 'en-US' }).lean().exec()
    await app
      .get<Model<DocumentVersionDocument>>(getModelToken(DocumentVersion.name))
      .updateOne({ _id: row!.publishedVersionId }, { $set: { content: body } })
      .exec()

    const byIds = jest.spyOn(app.get(AssetsService), 'byIds')
    try {
      const served = await deliver.content('guides/many', { locale: 'en-US' }).expect(200)
      expect(served.body._meta.assets).toHaveLength(MAX_INLINED_ASSETS)
      expect(served.body._meta.assetsTruncated).toBe(true)
      // The cap is applied before the query, not after it.
      for (const call of byIds.mock.calls) {
        expect(call[1].length).toBeLessThanOrEqual(MAX_INLINED_ASSETS)
      }
    } finally {
      byIds.mockRestore()
    }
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
