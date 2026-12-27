import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { Logger } from '@nestjs/common'
import request from 'supertest'
import { bearerOf } from '../src/auth/guards/personal-token.guard'
import { DocumentsQueryService } from '../src/documents/documents-query.service'
import {
  assets,
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  registerAndLogin,
} from './helpers/factory'
import { listeningPort, mcpClients } from './helpers/mcp'
import { withTestApp, type TestApp } from './setup'

type MintedToken = { tokenId: string; secret: string }

/** What `tools/call` answers, narrowed to the one text block every tool returns. */
type ToolResult = { isError?: boolean; content: { type: string; text: string }[] }

/** Every read tool (§6.3), as a read-only connection lists them. */
const READ_TOOLS = [
  'fetch',
  'get_asset',
  'get_document',
  'get_document_versions',
  'get_references',
  'get_schema',
  'get_work_queue',
  'list_assets',
  'list_content_types',
  'list_documents',
  'list_environments',
  'list_folders',
  'list_projects',
  'search',
  'search_documents',
  'validate_document',
]

/** A schema an assistant can read, and check a body against before saving one. */
const ARTICLE = {
  type: 'object',
  properties: { title: { type: 'string', minLength: 1 }, summary: { type: 'string' } },
  required: ['title'],
  additionalProperties: false,
}

/**
 * The tools (design §6.3): thin over the services the HTTP routes call,
 * authorised by the same `authoriseActor`, and answering in tool results —
 * never transport errors — with the API's own sentences.
 */
describe('the MCP tools', () => {
  let ctx: TestApp
  let port: number
  const http = () => request(ctx.app.getHttpServer())
  const clients = mcpClients(() => port)

  let assetId: string
  let folderId: string
  let ownerCookie: string[]
  let readOnly: MintedToken
  let full: MintedToken
  let stranger: MintedToken

  const bearer = (token: MintedToken) => bearerOf(token.tokenId, token.secret)
  const client = (token: MintedToken) => clients.connect(bearer(token))

  async function mint(cookie: string[], body: Record<string, unknown>): Promise<MintedToken> {
    const res = await http().post('/api/v1/auth/tokens').set('Cookie', cookie).send(body)
    expect(res.status).toBe(201)
    return res.body as MintedToken
  }

  async function call(c: Client, name: string, args: Record<string, unknown> = {}) {
    return (await c.callTool({ name, arguments: args })) as ToolResult
  }

  /** A successful result's payload: one text block holding JSON. */
  function payload<T = Record<string, unknown>>(result: ToolResult): T {
    // The error's own text when there is one, so a failure says what the tool said.
    expect(result.isError ? result.content[0]!.text : 'ok').toBe('ok')
    expect(result.content).toHaveLength(1)
    expect(result.content[0]!.type).toBe('text')
    return JSON.parse(result.content[0]!.text) as T
  }

  const inAcme = { project: 'acme', environment: 'prod' }

  beforeAll(async () => {
    ctx = await withTestApp({ env: { SERVE_MCP: 'on' } })
    port = listeningPort(ctx.app)

    const owner = await registerAndLogin(ctx.app)
    ownerCookie = owner.cookie
    await createProject(ctx.app, owner.cookie, { slug: 'acme', name: 'Acme' })
    const api = docs(ctx.app, owner.cookie, 'acme', 'prod')
    await api.put('_schemas/article', 'en-US', { type: 'json', content: ARTICLE }).expect(200)
    await api
      .put('docs/intro', 'en-US', { type: 'json', content: { title: 'Intro' }, schema: 'article' })
      .expect(200)
    await api
      .put('docs/second', 'en-US', { type: 'json', content: { title: 'Second' } })
      .expect(200)

    const upload = await assets(ctx.app, owner.cookie, 'acme').upload('pixel.png').expect(201)
    assetId = upload.body.id as string
    const folder = await http()
      .post('/api/v1/projects/acme/folders')
      .set('Cookie', owner.cookie)
      .send({ name: 'Brand' })
      .expect(201)
    folderId = folder.body.id as string

    readOnly = await mint(owner.cookie, { name: 'read', app: 'Reader', scopes: ['content:read'] })
    full = await mint(owner.cookie, {
      name: 'full',
      app: 'Full',
      scopes: ['content:read', 'content:write', 'content:publish'],
    })
    // Somebody with an account of their own and no membership in `acme`, at
    // full strength: what they hear about it must be what a typo hears.
    const outsider = await registerAndLogin(ctx.app)
    stranger = await mint(outsider.cookie, {
      name: 'stranger',
      app: 'Stranger',
      scopes: ['content:read', 'content:write', 'content:publish'],
    })
  })
  afterEach(async () => {
    jest.restoreAllMocks()
    await clients.closeAll()
  })
  afterAll(async () => {
    await ctx?.close()
  })

  describe('the list', () => {
    it('lists the read tools for a read-only token, nothing more', async () => {
      const names = (await (await client(readOnly)).listTools()).tools.map((t) => t.name).sort()
      expect(names).toEqual(READ_TOOLS)
    })

    it('marks every read tool read-only, and names and describes each one', async () => {
      const { tools } = await (await client(readOnly)).listTools()
      for (const tool of tools) {
        expect({ name: tool.name, readOnly: tool.annotations?.readOnlyHint }).toEqual({
          name: tool.name,
          readOnly: true,
        })
        expect(tool.title).toEqual(expect.any(String))
        expect(tool.description?.length).toBeGreaterThan(20)
      }
    })

    it('asks for the project and the environment where a tool needs them', async () => {
      const { tools } = await (await client(readOnly)).listTools()
      const byName = new Map(tools.map((tool) => [tool.name, tool.inputSchema]))
      expect(byName.get('list_projects')?.required ?? []).toEqual([])
      expect(byName.get('list_folders')?.required).toEqual(['project'])
      expect(byName.get('get_document')?.required).toEqual(
        expect.arrayContaining(['project', 'environment', 'key']),
      )
    })
  })

  describe('reading', () => {
    it('walks from projects to a document', async () => {
      const c = await client(readOnly)

      const projects = payload<unknown[]>(await call(c, 'list_projects'))
      expect(projects).toEqual([
        { slug: 'acme', name: 'Acme', role: 'owner', defaultLocale: 'en-US', locales: ['en-US'] },
      ])

      const environments = payload<{ key: string }[]>(
        await call(c, 'list_environments', { project: 'acme' }),
      )
      expect(environments.map((env) => env.key)).toContain('prod')

      const page = payload<{ items: { key: string }[]; nextCursor: string | null }>(
        await call(c, 'list_documents', { ...inAcme, prefix: 'docs/' }),
      )
      expect(page.items.map((item) => item.key)).toEqual(['docs/intro', 'docs/second'])
      expect(page.nextCursor).toBeNull()

      const document = payload<{ key: string; content: { title: string } }>(
        await call(c, 'get_document', { ...inAcme, key: 'docs/intro' }),
      )
      expect(document).toMatchObject({ key: 'docs/intro', content: { title: 'Intro' } })
    })

    it('pages a listing with the cursor it hands back', async () => {
      const c = await client(readOnly)
      const first = payload<{ items: { key: string }[]; nextCursor: string }>(
        await call(c, 'list_documents', { ...inAcme, prefix: 'docs/', limit: 1 }),
      )
      expect(first.items.map((item) => item.key)).toEqual(['docs/intro'])
      const second = payload<{ items: { key: string }[] }>(
        await call(c, 'list_documents', { ...inAcme, prefix: 'docs/', cursor: first.nextCursor }),
      )
      expect(second.items.map((item) => item.key)).toEqual(['docs/second'])
    })

    it('answers every read tool on a seeded project', async () => {
      const c = await client(readOnly)

      const types = payload<{ items: { name: string }[] }>(
        await call(c, 'list_content_types', inAcme),
      )
      expect(types.items.map((item) => item.name)).toEqual(['article'])

      const schema = payload(await call(c, 'get_schema', { ...inAcme, name: 'article' }))
      expect(schema).toEqual({ name: 'article', schema: ARTICLE })

      const withTranslations = payload<{ translations: { locales: unknown[] } }>(
        await call(c, 'get_document', { ...inAcme, key: 'docs/intro', translations: true }),
      )
      expect(withTranslations.translations.locales).toHaveLength(1)

      const versions = payload<{ items: { version: number }[] }>(
        await call(c, 'get_document_versions', { ...inAcme, key: 'docs/intro' }),
      )
      expect(versions.items).toHaveLength(1)

      const references = payload(await call(c, 'get_references', { ...inAcme, key: 'docs/intro' }))
      expect(references).toEqual({ usedBy: [] })

      const queue = payload<{ view: string; items: { key: string }[] }>(
        await call(c, 'get_work_queue', { ...inAcme, view: 'unpublished', prefix: 'docs/' }),
      )
      expect(queue.view).toBe('unpublished')
      expect(queue.items.map((item) => item.key)).toEqual(['docs/intro', 'docs/second'])

      const files = payload<{ items: { id: string }[] }>(
        await call(c, 'list_assets', { project: 'acme' }),
      )
      expect(files.items.map((item) => item.id)).toEqual([assetId])

      const file = payload(await call(c, 'get_asset', { project: 'acme', id: assetId }))
      expect(file).toMatchObject({ id: assetId })

      const folders = payload<{ items: { id: string; name: string }[] }>(
        await call(c, 'list_folders', { project: 'acme' }),
      )
      expect(folders.items).toEqual([expect.objectContaining({ id: folderId, name: 'Brand' })])
    })

    it('checks a body against a schema without saving it', async () => {
      const c = await client(readOnly)
      const good = payload(
        await call(c, 'validate_document', {
          ...inAcme,
          schema: 'article',
          content: { title: 'Fine' },
        }),
      )
      expect(good).toEqual({ valid: true, fields: {} })

      const bad = payload<{ valid: boolean; fields: Record<string, string> }>(
        await call(c, 'validate_document', { ...inAcme, schema: 'article', content: { title: 1 } }),
      )
      expect(bad.valid).toBe(false)
      expect(Object.keys(bad.fields)).toEqual(['content.title'])

      // Nothing was written: the environment still holds the two documents.
      const page = payload<{ items: unknown[] }>(
        await call(c, 'list_documents', { ...inAcme, prefix: 'docs/' }),
      )
      expect(page.items).toHaveLength(2)
    })

    it('reports every stored document a schema is in force for when given no body', async () => {
      const report = payload<{ results: { key: string; valid: boolean }[] }>(
        await call(await client(readOnly), 'validate_document', { ...inAcme, schema: 'article' }),
      )
      expect(report.results).toEqual([expect.objectContaining({ key: 'docs/intro', valid: true })])
    })
  })

  /**
   * ChatGPT's connector contract (§6.3): `search` answers `{ results }`, each
   * with an `id` that `fetch` takes back; both as JSON text and as structured
   * content, as OpenAI's documentation asks.
   */
  describe('ChatGPT’s search and fetch', () => {
    type Results = { results: { id: string; title: string; url: string }[] }
    type Fetched = {
      id: string
      title: string
      text: string
      url: string
      metadata: Record<string, unknown>
    }

    it('answers chatgpt search with ids it can fetch', async () => {
      const c = await client(readOnly)
      const searched = (await c.callTool({ name: 'search', arguments: { query: 'intro' } })) as
        ToolResult | (ToolResult & { structuredContent: unknown })
      const found = payload<Results>(searched)
      expect('structuredContent' in searched && searched.structuredContent).toEqual(found)
      expect(found.results).toEqual([
        {
          id: 'acme/prod/docs/intro?locale=en-US',
          // No title of its own, so the key names it.
          title: 'docs/intro',
          url: 'http://localhost:3000/p/acme/content/docs/intro?env=prod&locale=en-US',
        },
      ])

      const fetched = payload<Fetched>(
        await call(c, 'fetch', { id: 'acme/prod/docs/intro?locale=en-US' }),
      )
      expect(fetched).toEqual({
        id: 'acme/prod/docs/intro?locale=en-US',
        title: 'docs/intro',
        text: JSON.stringify({ title: 'Intro' }, null, 2),
        url: 'http://localhost:3000/p/acme/content/docs/intro?env=prod&locale=en-US',
        metadata: {
          project: 'acme',
          environment: 'prod',
          key: 'docs/intro',
          locale: 'en-US',
          type: 'json',
          status: 'draft',
        },
      })
      expect(fetched.text).toContain('Intro')

      // Without a locale, the project's default — the id it answers names it.
      const bare = payload<Fetched>(await call(c, 'fetch', { id: 'acme/prod/docs/intro' }))
      expect(bare.id).toBe('acme/prod/docs/intro?locale=en-US')
    })

    it('searches nothing a stranger cannot see, and fetches it as if it did not exist', async () => {
      const c = await client(stranger)
      expect(payload<Results>(await call(c, 'search', { query: 'intro' }))).toEqual({
        results: [],
      })
      const theirs = await call(c, 'fetch', { id: 'acme/prod/docs/intro?locale=en-US' })
      const nobodys = await call(await client(readOnly), 'fetch', { id: 'nope/prod/docs/intro' })
      expect(theirs).toEqual({
        isError: true,
        content: [{ type: 'text', text: 'No such project.' }],
      })
      expect(nobodys).toEqual(theirs)
    })

    it('refuses an id that names no document', async () => {
      const c = await client(readOnly)
      for (const id of ['acme', 'acme/prod', 'acme//docs/intro', '/prod/docs/intro']) {
        const result = await call(c, 'fetch', { id })
        expect({ id, result }).toEqual({
          id,
          result: {
            isError: true,
            content: [
              {
                type: 'text',
                text: 'Use an id from `search`: project/environment/key, as in acme/prod/docs/intro?locale=en-US.',
              },
            ],
          },
        })
      }
      expect(await call(c, 'fetch', { id: 'acme/prod/docs/missing' })).toEqual({
        isError: true,
        content: [{ type: 'text', text: 'No such document.' }],
      })
    })
  })

  describe('errors', () => {
    /**
     * Review focus 5: a stranger's token, at full strength, hears exactly
     * what a member's hears about a project that does not exist — so a tool
     * cannot be used to find out which slugs are taken.
     */
    it('answers a stranger and a missing project alike', async () => {
      const strangerTool = await call(await client(stranger), 'list_documents', inAcme)
      const missing = await call(await client(readOnly), 'list_documents', {
        project: 'nope',
        environment: 'prod',
      })
      expect(strangerTool).toMatchObject({
        isError: true,
        content: [{ type: 'text', text: 'No such project.' }],
      })
      expect(missing).toEqual(strangerTool)

      // The project-level tools too, which never get as far as an environment.
      const folders = await call(await client(stranger), 'list_folders', { project: 'acme' })
      expect(folders).toEqual(strangerTool)
      // And the stranger's own list does not name it.
      expect(payload(await call(await client(stranger), 'list_projects'))).toEqual([])
    })

    it('answers the API’s own sentence for what is not there', async () => {
      const c = await client(readOnly)
      expect(await call(c, 'list_documents', { project: 'acme', environment: 'nope' })).toEqual({
        isError: true,
        content: [{ type: 'text', text: 'No such environment.' }],
      })
      expect(await call(c, 'get_document', { ...inAcme, key: 'docs/missing' })).toEqual({
        isError: true,
        content: [{ type: 'text', text: 'No such document.' }],
      })
      expect(await call(c, 'get_schema', { ...inAcme, name: 'missing' })).toEqual({
        isError: true,
        content: [{ type: 'text', text: 'No such schema.' }],
      })
    })

    it('joins a refused field into the text, naming it', async () => {
      const result = await call(await client(readOnly), 'list_documents', {
        ...inAcme,
        locale: 'xx-XX',
      })
      expect(result.isError).toBe(true)
      expect(result.content[0]!.text).toMatch(/^Could not list the documents\.\nlocale: .+/)
    })

    it('turns a validation failure into a tool error naming the field', async () => {
      const result = await call(await client(readOnly), 'list_documents', {
        ...inAcme,
        limit: 1000,
      })
      expect(result.isError).toBe(true)
      expect(result.content[0]!.text).toContain('limit')
      expect(result.content[0]!.text).toContain('Ask for between 1 and 100 documents.')
    })

    it('says nothing of a failure it did not expect', async () => {
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
      jest
        .spyOn(DocumentsQueryService.prototype, 'get')
        .mockRejectedValue(new Error('mongodb://admin:hunter2@cluster refused the read'))
      const result = await call(await client(readOnly), 'get_document', {
        ...inAcme,
        key: 'docs/intro',
      })
      expect(result).toEqual({
        isError: true,
        content: [{ type: 'text', text: 'Something went wrong.' }],
      })
    })

    it('answers a tool error for a tool outside the scopes, called by name', async () => {
      const writeOnly = await mint((await registerAndLogin(ctx.app)).cookie, {
        name: 'write only',
        app: 'Writer',
        scopes: ['content:write'],
      })
      const c = await client(writeOnly)
      expect((await c.listTools()).tools.map((tool) => tool.name)).not.toContain('list_projects')
      const result = await call(c, 'list_projects')
      expect(result.isError).toBe(true)
    })
  })

  /**
   * The write and publish tools (§6.3), in a project of their own so nothing
   * they save or publish can move what the read tests above count.
   */
  describe('writing and publishing', () => {
    const inBeta = { project: 'beta', environment: 'prod' }
    let writer: MintedToken
    let viewerWriter: MintedToken
    let deliveryAuth: string

    /** The document as the owner's own HTTP read sees it: the stored state. */
    const stored = (key: string) => docs(ctx.app, ownerCookie, 'beta', 'prod').get(key, 'en-US')

    beforeAll(async () => {
      await createProject(ctx.app, ownerCookie, { slug: 'beta', name: 'Beta' })
      writer = await mint(ownerCookie, {
        name: 'writer',
        app: 'Writer',
        scopes: ['content:read', 'content:write'],
      })
      // A viewer of `beta` whose token carries `content:write`: the scope was
      // approved, and the role still cannot do it.
      const viewer = await registerAndLogin(ctx.app)
      await http()
        .post('/api/v1/projects/beta/members')
        .set('Cookie', ownerCookie)
        .send({ email: viewer.user.email, role: 'viewer' })
        .expect(201)
      viewerWriter = await mint(viewer.cookie, {
        name: 'viewer writer',
        app: 'Viewer',
        scopes: ['content:read', 'content:write'],
      })
      const key = await createKey(ctx.app, ownerCookie, 'beta', {
        kind: 'delivery',
        scopes: ['content:read'],
        env: 'prod',
      })
      deliveryAuth = basicAuth(key.keyId, key.secret)
    })

    it('offers the write and publish tools only to tokens that hold the scopes', async () => {
      const written = (await (await client(writer)).listTools()).tools.map((tool) => tool.name)
      expect(written).toEqual(expect.arrayContaining(['put_document', 'delete_document']))
      for (const name of ['publish_documents', 'unpublish_documents', 'get_publish_impact']) {
        expect(written).not.toContain(name)
      }

      const { tools } = await (await client(full)).listTools()
      const hints = new Map(tools.map((tool) => [tool.name, tool.annotations]))
      // Declared both ways where it matters: MCP reads an absent
      // `destructiveHint` on a tool that is not read-only as `true`.
      expect(hints.get('put_document')).toMatchObject({
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      })
      expect(hints.get('delete_document')).toMatchObject({
        readOnlyHint: false,
        destructiveHint: true,
      })
      expect(hints.get('publish_documents')).toMatchObject({
        readOnlyHint: false,
        destructiveHint: false,
      })
      expect(hints.get('unpublish_documents')).toMatchObject({
        readOnlyHint: false,
        destructiveHint: true,
      })
      expect(hints.get('get_publish_impact')).toMatchObject({ readOnlyHint: true })
    })

    it('creates, refuses to create twice, updates, and deletes', async () => {
      const c = await client(full)
      const page = { ...inBeta, key: 'mcp/page', type: 'json' }

      const created = payload<{ key: string; version: number; tags: string[] }>(
        await call(c, 'put_document', {
          ...page,
          mode: 'create',
          content: { title: 'One' },
          // The route's own normalisation: lowercased and deduplicated.
          tags: ['News', 'news'],
        }),
      )
      expect(created).toMatchObject({ key: 'mcp/page', version: 1, tags: ['news'] })

      expect(
        await call(c, 'put_document', { ...page, mode: 'create', content: { title: 'Two' } }),
      ).toEqual({
        isError: true,
        content: [{ type: 'text', text: 'A document with this key already exists.' }],
      })
      // The refused create wrote nothing.
      expect((await stored('mcp/page').expect(200)).body).toMatchObject({
        version: 1,
        content: { title: 'One' },
      })

      expect(
        await call(c, 'put_document', {
          ...page,
          key: 'mcp/missing',
          mode: 'update',
          content: {},
        }),
      ).toEqual({ isError: true, content: [{ type: 'text', text: 'No such document.' }] })
      await stored('mcp/missing').expect(404)

      const updated = payload<{ version: number }>(
        await call(c, 'put_document', { ...page, mode: 'update', content: { title: 'Two' } }),
      )
      expect(updated.version).toBe(2)

      // A field the route refuses is refused here in the route's words.
      const long = await call(c, 'put_document', { ...page, content: {}, title: 'x'.repeat(201) })
      expect(long.isError).toBe(true)
      expect(long.content[0]!.text).toBe(
        'Could not save the document.\ntitle: Use at most 200 characters.',
      )

      payload(await call(c, 'delete_document', { ...inBeta, key: 'mcp/page' }))
      expect(await call(c, 'get_document', { ...inBeta, key: 'mcp/page' })).toEqual({
        isError: true,
        content: [{ type: 'text', text: 'No such document.' }],
      })
    })

    it('publishes and reports the result per document', async () => {
      const c = await client(full)
      payload(
        await call(c, 'put_document', {
          ...inBeta,
          key: 'mcp/live',
          type: 'json',
          content: { title: 'Live' },
        }),
      )
      await delivery(ctx.app, 'beta', 'prod', deliveryAuth).content('mcp/live').expect(404)

      const impact = payload<{ key: string; status: string; version: number }>(
        await call(c, 'get_publish_impact', { ...inBeta, key: 'mcp/live' }),
      )
      expect(impact).toMatchObject({ key: 'mcp/live', status: 'published', version: 1 })

      const published = payload<{ results: { key: string; status: string }[] }>(
        await call(c, 'publish_documents', { ...inBeta, documents: [{ key: 'mcp/live' }] }),
      )
      expect(published.results).toEqual([
        expect.objectContaining({ key: 'mcp/live', locale: 'en-US', status: 'published' }),
      ])
      await delivery(ctx.app, 'beta', 'prod', deliveryAuth).content('mcp/live').expect(200)

      const unpublished = payload<{ results: { status: string }[] }>(
        await call(c, 'unpublish_documents', { ...inBeta, documents: [{ key: 'mcp/live' }] }),
      )
      expect(unpublished.results).toEqual([expect.objectContaining({ status: 'unpublished' })])
      await delivery(ctx.app, 'beta', 'prod', deliveryAuth).content('mcp/live').expect(404)

      // The one save that reaches readers, as `put_document` says: a deleted
      // document that had been published is live again the moment it is saved.
      payload(await call(c, 'publish_documents', { ...inBeta, documents: [{ key: 'mcp/live' }] }))
      payload(await call(c, 'delete_document', { ...inBeta, key: 'mcp/live' }))
      await delivery(ctx.app, 'beta', 'prod', deliveryAuth).content('mcp/live').expect(404)
      payload(
        await call(c, 'put_document', {
          ...inBeta,
          key: 'mcp/live',
          type: 'json',
          content: { title: 'Back' },
        }),
      )
      const revived = await delivery(ctx.app, 'beta', 'prod', deliveryAuth)
        .content('mcp/live')
        .expect(200)
      expect(JSON.stringify(revived.body)).toContain('Live')
      const { tools } = await c.listTools()
      expect(tools.find((tool) => tool.name === 'put_document')?.description).toMatch(
        /deleted document that had been published/,
      )
    })

    it('refuses a publish of more documents than the route takes', async () => {
      const documents = Array.from({ length: 201 }, (_, n) => ({ key: `mcp/many-${n}` }))
      const result = await call(await client(full), 'publish_documents', { ...inBeta, documents })
      expect(result.isError).toBe(true)
      expect(result.content[0]!.text).toContain('Publish at most 200 documents at a time.')
    })

    it('names what still points at a document it will not delete', async () => {
      const api = docs(ctx.app, ownerCookie, 'beta', 'prod')
      await api
        .put('_schemas/hero', 'en-US', { type: 'json', content: { type: 'object' } })
        .expect(200)
      await api
        .put('_schemas/page', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            properties: { hero: { type: 'object', 'x-quillet': { ref: 'hero' } } },
          },
        })
        .expect(200)
      await api.put('mcp/hero', 'en-US', { type: 'json', content: {}, schema: 'hero' }).expect(200)
      await api
        .put('mcp/home', 'en-US', {
          type: 'json',
          content: { hero: { $ref: 'mcp/hero' } },
          schema: 'page',
        })
        .expect(200)

      const result = await call(await client(full), 'delete_document', {
        ...inBeta,
        key: 'mcp/hero',
      })
      expect(result).toEqual({
        isError: true,
        content: [
          {
            type: 'text',
            text:
              'This document is referenced by other documents; remove those references first.\n' +
              'Used by: mcp/home (en-US)',
          },
        ],
      })
      await stored('mcp/hero').expect(200)
    })

    it('checks a template field’s placeholders the way a save does', async () => {
      await docs(ctx.app, ownerCookie, 'beta', 'prod')
        .put('_schemas/greeting', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            properties: {
              text: { type: 'string', 'x-quillet': { widget: 'template', placeholders: ['name'] } },
            },
          },
        })
        .expect(200)
      const c = await client(readOnly)
      const check = (text: string) =>
        call(c, 'validate_document', { ...inBeta, schema: 'greeting', content: { text } })

      expect(payload(await check('Hi {{ name }}'))).toEqual({ valid: true, fields: {} })
      expect(payload(await check('Hi'))).toEqual({
        valid: false,
        fields: { 'content.text': 'Use exactly these placeholders: {{ name }}.' },
      })
    })

    it('checks a plural field against the locale it is given, the default one when left out', async () => {
      await createProject(ctx.app, ownerCookie, {
        slug: 'plurals',
        name: 'Plurals',
        locales: ['en-US', 'uk-UA'],
      })
      await docs(ctx.app, ownerCookie, 'plurals', 'prod')
        .put('_schemas/cart', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            properties: {
              items: { type: 'object', 'x-quillet': { widget: 'plural', placeholders: ['count'] } },
            },
          },
        })
        .expect(200)
      const c = await client(readOnly)
      const check = (items: Record<string, string>, locale?: string) =>
        call(c, 'validate_document', {
          project: 'plurals',
          environment: 'prod',
          schema: 'cart',
          content: { items },
          ...(locale ? { locale } : {}),
        })
      const ukrainian = {
        one: '{{ count }} товар',
        few: '{{ count }} товари',
        many: '{{ count }} товарів',
        other: '{{ count }} товару',
      }
      const english = { one: '{{ count }} item', other: '{{ count }} items' }

      expect(payload(await check(ukrainian, 'uk-UA'))).toEqual({ valid: true, fields: {} })
      expect(payload(await check(english, 'uk-UA'))).toEqual({
        valid: false,
        fields: { 'content.items': 'Give exactly these forms for uk-UA: one, few, many, other.' },
      })
      expect(payload(await check(english))).toEqual({ valid: true, fields: {} })
      expect(payload(await check(ukrainian))).toEqual({
        valid: false,
        fields: { 'content.items': 'Give exactly these forms for en-US: one, other.' },
      })

      const unknown = await check(english, 'fr-FR')
      expect(unknown.isError).toBe(true)
      expect(unknown.content[0]!.text).toContain('This project does not have a fr-FR locale.')

      const { tools } = await c.listTools()
      expect(
        tools.find((tool) => tool.name === 'validate_document')?.inputSchema.properties,
      ).toHaveProperty('locale')
    })

    it('refuses a write with a read-only token even when the tool is called by name', async () => {
      const result = await call(await client(readOnly), 'put_document', {
        ...inBeta,
        key: 'mcp/sneaky',
        type: 'json',
        content: { title: 'Sneaky' },
      })
      expect(result.isError).toBe(true)
      expect(result.content[0]!.text).toMatch(/scope|not found|Unknown tool/i)
      await stored('mcp/sneaky').expect(404)
    })

    it('keeps a viewer’s write-scoped token from writing', async () => {
      const c = await client(viewerWriter)
      expect((await c.listTools()).tools.map((tool) => tool.name)).toContain('put_document')
      expect(
        await call(c, 'put_document', {
          ...inBeta,
          key: 'mcp/viewer',
          type: 'json',
          content: {},
        }),
      ).toEqual({
        isError: true,
        content: [{ type: 'text', text: 'This needs the content:write scope.' }],
      })
      await stored('mcp/viewer').expect(404)
    })
  })

  describe('logging', () => {
    /** The `mcp.tool` entries the tools logged while `run` ran. */
    async function toolLines(run: () => Promise<unknown>): Promise<Record<string, unknown>[]> {
      const log = jest.spyOn(Logger.prototype, 'log')
      await run()
      return log.mock.calls
        .map(([entry]) => entry as unknown)
        .filter(
          (entry): entry is Record<string, unknown> =>
            typeof entry === 'object' && entry !== null && 'event' in entry,
        )
        .filter((entry) => entry.event === 'mcp.tool')
    }

    it('logs one line per call without arguments', async () => {
      const c = await client(full)
      const lines = await toolLines(() => call(c, 'get_document', { ...inAcme, key: 'docs/intro' }))
      expect(lines).toEqual([
        {
          event: 'mcp.tool',
          tool: 'get_document',
          project: 'acme',
          environment: 'prod',
          tokenId: full.tokenId,
          ms: expect.any(Number) as number,
          ok: true,
        },
      ])
      // Neither the key it was asked for nor anything the document holds.
      expect(JSON.stringify(lines)).not.toContain('docs/intro')
      expect(JSON.stringify(lines)).not.toContain('Intro')
    })

    it('logs a refused call as not ok', async () => {
      const c = await client(stranger)
      const lines = await toolLines(() => call(c, 'list_folders', { project: 'acme' }))
      expect(lines).toEqual([expect.objectContaining({ tool: 'list_folders', ok: false })])
    })
  })
})
