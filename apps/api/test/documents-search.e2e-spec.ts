import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { mongo, Query } from 'mongoose'
import request from 'supertest'
import { bearerOf } from '../src/auth/guards/personal-token.guard'
import { createProject, docs, registerAndLogin, type DocumentsClient } from './helpers/factory'
import { listeningPort, mcpClients } from './helpers/mcp'
import { withTestApp, type TestApp } from './setup'

type MintedToken = { tokenId: string; secret: string }
type ToolResult = { isError?: boolean; content: { type: string; text: string }[] }
type Hit = { key: string; locale: string; type: string; title: string | null }

/**
 * Searching drafts (design §6.5): a plain, case-insensitive match of a query
 * against a document's key and title, over drafts and published documents
 * alike — tested through `search_documents`, its one caller.
 */
describe('searching documents', () => {
  let ctx: TestApp
  let port: number
  const clients = mcpClients(() => port)
  let reader: MintedToken
  let stranger: MintedToken
  let api: DocumentsClient

  const where = { project: 'search', environment: 'prod' }

  async function mint(cookie: string[], body: Record<string, unknown>): Promise<MintedToken> {
    const res = await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/tokens')
      .set('Cookie', cookie)
      .send(body)
    expect(res.status).toBe(201)
    return res.body as MintedToken
  }

  async function search(args: Record<string, unknown>, token = reader): Promise<ToolResult> {
    const c: Client = await clients.connect(bearerOf(token.tokenId, token.secret))
    return (await c.callTool({
      name: 'search_documents',
      arguments: { ...where, ...args },
    })) as ToolResult
  }

  async function hits(args: Record<string, unknown>): Promise<Hit[]> {
    const result = await search(args)
    expect(result.isError ? result.content[0]!.text : 'ok').toBe('ok')
    return JSON.parse(result.content[0]!.text) as Hit[]
  }

  const keys = async (args: Record<string, unknown>) => (await hits(args)).map((hit) => hit.key)

  beforeAll(async () => {
    ctx = await withTestApp({ env: { SERVE_MCP: 'on' } })
    port = listeningPort(ctx.app)

    const owner = await registerAndLogin(ctx.app)
    await createProject(ctx.app, owner.cookie, { slug: 'search', name: 'Search' })
    api = docs(ctx.app, owner.cookie, 'search', 'prod')

    // A draft whose title says one thing and whose key says another.
    await api
      .put('marketing/pricing', 'en-US', {
        type: 'json',
        title: 'Pricing page',
        content: { heading: 'Plans' },
      })
      .expect(200)
    // Published, so the search is seen to span both.
    await api
      .put('marketing/about', 'en-US', { type: 'json', title: 'About us', content: {} })
      .expect(200)
    await api.publish([{ key: 'marketing/about', locale: 'en-US' }]).expect(200)
    // Deleted: not a current document, so never a hit.
    await api
      .put('marketing/pricing-old', 'en-US', { type: 'json', title: 'Old', content: {} })
      .expect(200)
    await api.del('marketing/pricing-old', 'en-US').expect(204)
    // A title holding regex characters literally.
    await api
      .put('notes/regex', 'en-US', { type: 'json', title: 'Match a.* literally', content: {} })
      .expect(200)

    // Enough of one word to pass the cap, the newest written last.
    for (let n = 0; n < 55; n++) {
      const key = `bulk/item-${String(n).padStart(2, '0')}`
      await api.put(key, 'en-US', { type: 'json', content: {} }).expect(200)
    }
    await api.put('bulk-notes/readme', 'en-US', { type: 'md', content: '# Bulk' }).expect(200)

    reader = await mint(owner.cookie, { name: 'r', app: 'Reader', scopes: ['content:read'] })
    const outsider = await registerAndLogin(ctx.app)
    stranger = await mint(outsider.cookie, {
      name: 's',
      app: 'Stranger',
      scopes: ['content:read'],
    })
  })
  afterEach(async () => {
    jest.restoreAllMocks()
    await clients.closeAll()
  })
  afterAll(async () => {
    await ctx?.close()
  })

  it('finds a draft by a word in its title and by part of its key', async () => {
    expect(await keys({ query: 'pric' })).toEqual(['marketing/pricing'])
    expect(await keys({ query: 'marketing/pri' })).toEqual(['marketing/pricing'])
    // The title alone: `page` is in no key.
    const [hit] = await hits({ query: 'page' })
    expect(hit).toMatchObject({ key: 'marketing/pricing', title: 'Pricing page', locale: 'en-US' })
    // Published documents too, and drafts and published alike, newest first.
    expect(await keys({ query: 'marketing/' })).toEqual(['marketing/about', 'marketing/pricing'])
  })

  it('matches case-insensitively and escapes regex characters', async () => {
    expect(await keys({ query: 'PRIC' })).toEqual(['marketing/pricing'])
    expect(await keys({ query: 'a.*' })).toEqual(['notes/regex'])
    // As a pattern, `p.ic` would match `pricing`; as text, it matches nothing.
    expect(await keys({ query: 'p.ic' })).toEqual([])
    expect(await keys({ query: '(' })).toEqual([])
  })

  it('caps at 50 and filters by type and prefix', async () => {
    const found = await keys({ query: 'bulk' })
    expect(found).toHaveLength(20)
    // Newest `updatedAt` first: the md document was written last.
    expect(found[0]).toBe('bulk-notes/readme')
    expect(found[1]).toBe('bulk/item-54')

    expect(await keys({ query: 'bulk', limit: 50 })).toHaveLength(50)
    const over = await search({ query: 'bulk', limit: 51 })
    expect(over.isError).toBe(true)
    expect(over.content[0]!.text).toContain('Ask for between 1 and 50 documents.')

    expect(await keys({ query: 'bulk', type: 'md' })).toEqual(['bulk-notes/readme'])
    const inFolder = await keys({ query: 'bulk', prefix: 'bulk/', limit: 50 })
    expect(inFolder).toHaveLength(50)
    expect(inFolder).not.toContain('bulk-notes/readme')
  })

  it('refuses an empty query, one over 200 characters, and a locale the project lacks', async () => {
    expect((await search({ query: '' })).isError).toBe(true)
    expect((await search({ query: 'x'.repeat(201) })).isError).toBe(true)
    const locale = await search({ query: 'pric', locale: 'xx-XX' })
    expect(locale.isError).toBe(true)
    expect(locale.content[0]!.text).toMatch(/^Could not search the documents\.\nlocale: .+/)
    expect(await keys({ query: 'pric', locale: 'en-US' })).toEqual(['marketing/pricing'])
  })

  it('answers a stranger as it answers a project that does not exist', async () => {
    const strangers = await search({ query: 'pric' }, stranger)
    const missing = await search({ query: 'pric', project: 'nope' })
    expect(strangers).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'No such project.' }],
    })
    expect(missing).toEqual(strangers)
  })

  /**
   * The match is an unanchored regex no index serves, so the scan is bounded
   * in time as well as in rows: Mongo gives up after `maxTimeMS`, and the
   * answer says what to do about it rather than `Something went wrong.`
   */
  it('bounds a search in time and says how to narrow one that runs out', async () => {
    const exec = Query.prototype.exec
    const limits: unknown[] = []
    jest.spyOn(Query.prototype, 'exec').mockImplementation(function (
      this: Query<unknown, unknown>,
    ) {
      const limit = this.getOptions().maxTimeMS
      if (limit === undefined) return exec.call(this)
      limits.push(limit)
      return Promise.reject(
        new mongo.MongoServerError({
          message: 'operation exceeded time limit',
          code: 50,
          codeName: 'MaxTimeMSExpired',
        }),
      )
    })

    const result = await search({ query: 'pric' })
    expect(limits).toEqual([expect.any(Number)])
    expect(limits[0]).toBeGreaterThan(0)
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toMatch(/took too long.*prefix, a type or a locale/)
  })
})
