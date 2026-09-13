import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { EnvironmentsService } from '../src/environments/environments.service'
import {
  Document as DocumentSchemaClass,
  type DocumentDocument,
} from '../src/documents/schemas/document.schema'
import {
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  registerAndLogin,
  type DeliveryClient,
  type DocumentsClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/**
 * A key's binding is the *default locale's row*, and a row is bound five ways.
 *
 * The reader that answers "what is this key bound to" used to return the
 * default-locale row's stored `schemaName` and nothing else — so a key bound
 * only by the stamp on that row reported bound for itself and unbound for
 * every translation of it. One key, two answers, and the second one is a body
 * stored raw, published raw and delivered with its `<script>` intact while the
 * default locale beside it is sanitised correctly.
 *
 * This suite asks the key's binding through the surfaces that read it: the
 * save, the management view, the listing, the publish gate, the public
 * delivery API and the component delete guard. It also pins the *order* the
 * stamp is read in, which is the half that cannot be got wrong in the other
 * direction: after the folder default, never before it.
 */
describe('a key is bound by its default locale row, however that row is bound', () => {
  let harness: TestApp
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })
  afterAll(async () => {
    await harness?.close()
  })

  /** A component with one richtext field, so an unsanitised body is visible. */
  const NOTE = {
    type: 'object',
    properties: { body: { type: 'string', 'x-quillet': { widget: 'richtext' } } },
    additionalProperties: false,
  }
  const MEMO = {
    type: 'object',
    properties: { body: { type: 'string', 'x-quillet': { widget: 'richtext' } } },
    additionalProperties: false,
  }
  /** What a sanitiser removes, and what the public API served without one. */
  const DIRTY = '<p onclick="steal()">Hallo<script>steal()</script></p>'
  const CLEAN = '<p>Hallo</p>'

  type Fixture = {
    api: DocumentsClient
    d: DeliveryClient
    /** For reaching a row state no request can produce any more. */
    documents: Model<DocumentDocument>
    envId: string
  }

  async function fixture(locales: string[] = ['en-US', 'de-DE']): Promise<Fixture> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, { defaultLocale: locales[0], locales })
    const key = await createKey(app, cookie, project.slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'prod',
    })
    return {
      api: docs(app, cookie, project.slug, 'prod'),
      d: delivery(app, project.slug, 'prod', basicAuth(key.keyId, key.secret)),
      documents: app.get<Model<DocumentDocument>>(getModelToken(DocumentSchemaClass.name)),
      envId: (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString(),
    }
  }

  /**
   * Five ordinary calls that leave `zzz/p`'s default-locale row bound by its
   * stamp and by nothing else: bind it through its folder, delete the
   * document, delete the now-empty folder's `_index`, and save the document
   * again. Nothing races, nothing is written behind the API's back.
   */
  async function stampBoundKey(api: DocumentsClient): Promise<void> {
    await api.put('_schemas/note', 'en-US', { type: 'json', content: NOTE }).expect(200)
    await api
      .put('zzz/_index', 'en-US', { type: 'json', content: { defaultSchema: 'note' } })
      .expect(200)
    await api.put('zzz/p', 'en-US', { type: 'json', content: { body: DIRTY } }).expect(200)
    await api.del('zzz/p', 'en-US').expect(204)
    await api.del('zzz/_index', 'en-US').expect(204)

    const revived = await api
      .put('zzz/p', 'en-US', { type: 'json', content: { body: DIRTY } })
      .expect(200)
    // The premise of everything below: the default locale is bound, its body
    // is sanitised, and the only thing binding it is the stamp on its own row.
    expect(revived.body.schema).toBeNull()
    expect(revived.body.effectiveSchema).toBe('note')
    expect(revived.body.schemaSource).toBe('document')
    expect(revived.body.content).toEqual({ body: CLEAN })
  }

  it('binds a translation of a key whose default-locale row is bound by its stamp', async () => {
    const { api } = await fixture()
    await stampBoundKey(api)

    const translation = await api
      .put('zzz/p', 'de-DE', { type: 'json', content: { body: DIRTY } })
      .expect(200)
    // `key`, not `document`: the binding is written down on the default
    // locale's row, which is where a translator has to go to change it.
    expect(translation.body.effectiveSchema).toBe('note')
    expect(translation.body.schemaSource).toBe('key')
    expect(translation.body.content).toEqual({ body: CLEAN })

    // And the read after it agrees with the write, which is the whole of "one
    // key, one answer".
    const read = await api.get('zzz/p', 'de-DE').expect(200)
    expect(read.body.effectiveSchema).toBe('note')
    expect(read.body.schemaSource).toBe('key')
    expect(read.body.content).toEqual({ body: CLEAN })
  })

  it('does not deliver the translation of a stamp-bound key with its script intact', async () => {
    const { api, d } = await fixture()
    await stampBoundKey(api)
    await api.put('zzz/p', 'de-DE', { type: 'json', content: { body: DIRTY } }).expect(200)

    await api
      .publish([
        { key: '_schemas/note' },
        { key: 'zzz/p', locale: 'en-US' },
        { key: 'zzz/p', locale: 'de-DE' },
      ])
      .expect(200)

    // The route the defect was found on: a public, unauthenticated-by-session
    // read of the translation, which used to answer with the `onclick` and the
    // `<script>` exactly as they were sent.
    const served = await d.content('zzz/p', { locale: 'de-DE' }).expect(200)
    expect(served.body.content).toEqual({ body: CLEAN })
    expect(JSON.stringify(served.body)).not.toContain('<script>')
    expect(JSON.stringify(served.body)).not.toContain('onclick')

    // The default locale beside it was always right; the two now agree.
    const base = await d.content('zzz/p').expect(200)
    expect(base.body.content).toEqual({ body: CLEAN })
  })

  it('reports the translation of a stamp-bound key as bound on both listings', async () => {
    const { api, d } = await fixture()
    await stampBoundKey(api)
    await api.put('zzz/p', 'de-DE', { type: 'json', content: { body: DIRTY } }).expect(200)
    await api
      .publish([
        { key: '_schemas/note' },
        { key: 'zzz/p', locale: 'en-US' },
        { key: 'zzz/p', locale: 'de-DE' },
      ])
      .expect(200)

    const listed = await api.list({ prefix: 'zzz/', locale: 'de-DE' }).expect(200)
    const row = listed.body.items.find((item: { key: string }) => item.key === 'zzz/p')
    expect(row.effectiveSchema).toBe('note')
    expect(row.schemaSource).toBe('key')

    const items = await d.list({ prefix: 'zzz/', locale: 'de-DE' }).expect(200)
    const served = items.body.items.find((item: { key: string }) => item.key === 'zzz/p')
    expect(served.schema).toBe('note')
  })

  it('counts the translation of a stamp-bound key, so the component cannot go', async () => {
    const { api } = await fixture()
    await stampBoundKey(api)
    await api.put('zzz/p', 'de-DE', { type: 'json', content: { body: DIRTY } }).expect(200)

    const refused = await api.del('_schemas/note', 'en-US').expect(409)
    expect(refused.body.usedBy).toEqual(expect.arrayContaining([{ key: 'zzz/p', locale: 'de-DE' }]))
  })

  /**
   * The translation the defect itself wrote: bound to nothing, so stamped with
   * nothing.
   *
   * Every translation saved from here on carries a stamp of its own, because
   * the save that writes it now resolves the binding — so the delete guard's
   * stamp clause finds it. The rows this defect already wrote carry none: they
   * were saved while the key reported unbound, which is the whole of it. After
   * the fix they resolve through the key like any other, and a guard that
   * counted only stamps would let the component go out from under them.
   *
   * Reproduced by clearing the stamp the fixed save put down, which is the only
   * way to reach the state now — the same way the suite beside this one reaches
   * a row whose folder `_index` stopped being live.
   */
  it('binds and counts a translation left unstamped by the defect itself', async () => {
    const { api, documents, envId } = await fixture()
    await stampBoundKey(api)
    await api.put('zzz/p', 'de-DE', { type: 'json', content: { body: DIRTY } }).expect(200)

    // What a pre-fix build stored: no `schema`, no stamp, and a raw body.
    await documents
      .updateOne(
        { envId: new Types.ObjectId(envId), key: 'zzz/p', locale: 'de-DE' },
        { $set: { boundSchema: null } },
      )
      .exec()

    const read = await api.get('zzz/p', 'de-DE').expect(200)
    expect(read.body.effectiveSchema).toBe('note')
    expect(read.body.schemaSource).toBe('key')

    const refused = await api.del('_schemas/note', 'en-US').expect(409)
    expect(refused.body.usedBy).toEqual(expect.arrayContaining([{ key: 'zzz/p', locale: 'de-DE' }]))

    // And the next ordinary save of it is sanitised, which is what makes the
    // row a normal one again rather than a permanent exception.
    const again = await api
      .put('zzz/p', 'de-DE', { type: 'json', content: { body: DIRTY } })
      .expect(200)
    expect(again.body.content).toEqual({ body: CLEAN })
  })

  /**
   * The order, which is the half that is load-bearing in the other direction.
   *
   * The key's stamp is read **after** the folder default, never before it.
   * Read first, a stale stamp on a default-locale row nobody has re-saved
   * would freeze every translation of that key on the component the folder has
   * since moved off — and a translation is validated as its own fields merged
   * over the default locale's body, so the two halves of one key measured
   * against two components is a translation nobody can save.
   */
  it('reads the key stamp after the folder default, so a rebind still moves translations', async () => {
    const { api } = await fixture()
    await api.put('_schemas/note', 'en-US', { type: 'json', content: NOTE }).expect(200)
    await api.put('_schemas/memo', 'en-US', { type: 'json', content: MEMO }).expect(200)
    await api
      .put('zzz/_index', 'en-US', { type: 'json', content: { defaultSchema: 'note' } })
      .expect(200)
    // Stamped `note`, and never saved again — so its stamp is stale from here on.
    await api.put('zzz/p', 'en-US', { type: 'json', content: { body: DIRTY } }).expect(200)
    await api
      .put('zzz/_index', 'en-US', { type: 'json', content: { defaultSchema: 'memo' } })
      .expect(200)

    const translation = await api
      .put('zzz/p', 'de-DE', { type: 'json', content: { body: DIRTY } })
      .expect(200)
    expect(translation.body.effectiveSchema).toBe('memo')
    expect(translation.body.schemaSource).toBe('folder')

    // And the default locale's own row answers the same, which is the property
    // the order exists to keep: one key, one component, both locales.
    const base = await api.get('zzz/p', 'en-US').expect(200)
    expect(base.body.effectiveSchema).toBe('memo')
    expect(base.body.schemaSource).toBe('folder')
  })

  /**
   * The same order one rung up: a `schema:` on the default-locale row outranks
   * that row's stamp, so an explicit rebind of the key moves its translations.
   */
  it('reads the key stamp after the default-locale row names one of its own', async () => {
    const { api } = await fixture()
    await api.put('_schemas/note', 'en-US', { type: 'json', content: NOTE }).expect(200)
    await api.put('_schemas/memo', 'en-US', { type: 'json', content: MEMO }).expect(200)
    await api
      .put('blog/q', 'en-US', { type: 'json', schema: 'note', content: { body: DIRTY } })
      .expect(200)
    await api.put('blog/q', 'de-DE', { type: 'json', content: { body: DIRTY } }).expect(200)
    await api
      .put('blog/q', 'en-US', { type: 'json', schema: 'memo', content: { body: DIRTY } })
      .expect(200)

    const translation = await api.get('blog/q', 'de-DE').expect(200)
    expect(translation.body.effectiveSchema).toBe('memo')
    expect(translation.body.schemaSource).toBe('key')
  })

  /**
   * The refusals stay decided without either stamp.
   *
   * `schema: null` on a translation of a stamp-bound key removes nothing — the
   * translation never named a schema — so it is an ordinary 200 whose body is
   * still sanitised, exactly as `assertStaysBound` documents: the stamp is the
   * layer under the guard and may not silence it.
   */
  it('leaves an ordinary translation save unrefused, and still sanitises it', async () => {
    const { api } = await fixture()
    await stampBoundKey(api)

    const saved = await api
      .put('zzz/p', 'de-DE', { type: 'json', schema: null, content: { body: DIRTY } })
      .expect(200)
    expect(saved.body.effectiveSchema).toBe('note')
    expect(saved.body.content).toEqual({ body: CLEAN })
  })
})
