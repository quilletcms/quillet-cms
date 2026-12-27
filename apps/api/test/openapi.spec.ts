import type { INestApplication } from '@nestjs/common'
import type { OperationObject, ResponseObject } from '@nestjs/swagger'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { buildOpenApiDocument } from '../src/openapi'
import { createDocsApp } from '../scripts/docs-app'

/** The keys of a path item that are operations rather than shared metadata. */
const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace']

/**
 * Every route this API answers, as OpenAPI spells it.
 *
 * Written out rather than derived, because a list derived from the controllers
 * would agree with them whatever they said. This is the wire surface `@quillet
 * /sdk` and `@quillet/cli` generate against: a path that moves without this
 * list moving is a released client that stops working.
 */
const ROUTES = [
  '/api/v1/about',
  '/api/v1/auth/github',
  '/api/v1/auth/github/callback',
  '/api/v1/auth/google',
  '/api/v1/auth/google/callback',
  '/api/v1/auth/login',
  '/api/v1/auth/logout',
  '/api/v1/auth/me',
  '/api/v1/auth/options',
  '/api/v1/auth/password',
  '/api/v1/auth/register',
  '/api/v1/auth/tokens',
  '/api/v1/auth/tokens/{id}',
  '/api/v1/auth/tokens/{id}/remove',
  '/api/v1/locales',
  '/api/v1/oauth/authorize',
  '/api/v1/oauth/register',
  '/api/v1/oauth/revoke',
  '/api/v1/oauth/token',
  '/api/v1/projects',
  '/api/v1/projects/{project}',
  '/api/v1/projects/{project}/access',
  '/api/v1/projects/{project}/access/groups',
  '/api/v1/projects/{project}/access/groups/{group}',
  '/api/v1/projects/{project}/access/limits',
  '/api/v1/projects/{project}/assets',
  '/api/v1/projects/{project}/assets/{id}',
  '/api/v1/projects/{project}/assets/{id}/references',
  '/api/v1/projects/{project}/environments',
  '/api/v1/projects/{project}/environments/{env}',
  '/api/v1/projects/{project}/envs/{env}/compare',
  '/api/v1/projects/{project}/envs/{env}/documents',
  '/api/v1/projects/{project}/envs/{env}/documents/{key}',
  '/api/v1/projects/{project}/envs/{env}/lakes/{name}/fields',
  '/api/v1/projects/{project}/envs/{env}/preview-tokens',
  '/api/v1/projects/{project}/envs/{env}/promote',
  '/api/v1/projects/{project}/envs/{env}/promotions',
  '/api/v1/projects/{project}/envs/{env}/promotions/{id}',
  '/api/v1/projects/{project}/envs/{env}/publish',
  '/api/v1/projects/{project}/envs/{env}/publish-impact/{key}',
  '/api/v1/projects/{project}/envs/{env}/references/{key}',
  '/api/v1/projects/{project}/envs/{env}/schemas',
  '/api/v1/projects/{project}/envs/{env}/schemas/{name}/validate',
  '/api/v1/projects/{project}/envs/{env}/search/reindex',
  '/api/v1/projects/{project}/envs/{env}/sync/bulk',
  '/api/v1/projects/{project}/envs/{env}/sync/diff',
  '/api/v1/projects/{project}/envs/{env}/translations/{key}',
  '/api/v1/projects/{project}/envs/{env}/translations/{key}/review',
  '/api/v1/projects/{project}/envs/{env}/types',
  '/api/v1/projects/{project}/envs/{env}/unpublish',
  '/api/v1/projects/{project}/envs/{env}/versions/{key}',
  '/api/v1/projects/{project}/envs/{env}/work-queue',
  '/api/v1/projects/{project}/folders',
  '/api/v1/projects/{project}/folders/{folderId}',
  '/api/v1/projects/{project}/import',
  '/api/v1/projects/{project}/import/{importId}',
  '/api/v1/projects/{project}/import/{importId}/assets/{id}',
  '/api/v1/projects/{project}/import/{importId}/commit',
  '/api/v1/projects/{project}/keys',
  '/api/v1/projects/{project}/keys/{keyId}',
  '/api/v1/projects/{project}/keys/{keyId}/remove',
  '/api/v1/projects/{project}/members',
  '/api/v1/projects/{project}/members/{userId}',
  '/api/v1/projects/{project}/previous-slugs/{slug}',
  '/api/v1/projects/{project}/webhooks',
  '/api/v1/projects/{project}/webhooks/{id}',
  '/api/v1/projects/{project}/webhooks/{id}/deliveries',
  '/api/v1/projects/{project}/webhooks/{id}/deliveries/{deliveryId}',
  '/api/v1/projects/{project}/webhooks/{id}/deliveries/{deliveryId}/redeliver',
  '/api/v1/projects/{project}/webhooks/{id}/rotate-secret',
  '/api/v1/projects/{project}/webhooks/{id}/test',
  '/d/v1/{project}/assets/{id}',
  '/d/v1/{project}/{env}/content/{key}',
  '/d/v1/{project}/{env}/lake/{name}',
  '/d/v1/{project}/{env}/list',
  '/d/v1/{project}/{env}/search',
  '/healthz',
  '/readyz',
]

/** The committed contract, read from the repo root. */
const COMMITTED = resolve(__dirname, '../../../openapi.json')

describe('the OpenAPI contract', () => {
  let app: INestApplication
  let spec: ReturnType<typeof buildOpenApiDocument>

  beforeAll(async () => {
    app = await createDocsApp()
    spec = buildOpenApiDocument(app)
  })

  afterAll(async () => {
    await app.close()
  })

  /** Every operation in the document, labelled by the route it belongs to. */
  function operations(): [string, OperationObject][] {
    return Object.entries(spec.paths).flatMap(([path, item]) =>
      Object.entries(item)
        .filter(([method]) => METHODS.includes(method))
        .map(([method, operation]): [string, OperationObject] => [
          `${method.toUpperCase()} ${path}`,
          operation as OperationObject,
        ]),
    )
  }

  it('documents every delivery and management route', () => {
    expect(Object.keys(spec.paths)).toEqual(ROUTES)
  })

  it('describes the field-scoped validation error as a reusable schema', () => {
    expect(spec.components?.schemas?.ValidationError).toBeDefined()
    const validationError = spec.components?.schemas?.ValidationError as {
      properties?: Record<string, unknown>
    }
    expect(validationError.properties?.fields).toBeDefined()
  })

  it('offers both credentials the API accepts', () => {
    expect(spec.components?.securitySchemes).toEqual({
      session: expect.objectContaining({ type: 'apiKey', in: 'cookie', name: 'quillet_session' }),
      basic: expect.objectContaining({ type: 'http', scheme: 'basic' }),
    })
  })

  /**
   * The wildcard `*key` routes are one path parameter holding a slash-separated
   * key, not a run of segments — a generator that split it would produce a
   * client that could not address `docs/guides/intro` at all.
   */
  it('documents the wildcard key as a single slash-separated parameter', () => {
    const operation = spec.paths['/d/v1/{project}/{env}/content/{key}']?.get
    const key = operation?.parameters?.find(
      (parameter) => 'name' in parameter && parameter.name === 'key',
    )
    expect(key).toMatchObject({
      in: 'path',
      required: true,
      style: 'simple',
      allowReserved: true,
    })
  })

  /**
   * Operation ids are the method names a generated SDK exposes, so they have to
   * be ours: Nest's default is `AuthController_login`, which would tie a
   * released client's API to the name of an internal class.
   */
  it('names every operation stably, and each one only once', () => {
    const ids = operations().map(([, operation]) => operation.operationId)
    for (const id of ids) expect(id).toMatch(/^[a-z]+\.[a-zA-Z]+$/)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toContain('delivery.content')
    expect(ids).toContain('documents.put')
  })

  /**
   * Every named response shape is a component the SDK writes one type for.
   * Inlined, four operations answering a `ProjectView` would produce four
   * anonymous twins a caller could not pass between.
   */
  it('answers with references to named schemas rather than inlined shapes', () => {
    for (const [where, operation] of operations()) {
      for (const [status, response] of Object.entries(operation.responses)) {
        const schema = (response as ResponseObject).content?.['application/json']?.schema
        // A 204 and a 304 carry no body, so they declare no content at all.
        if (!schema) continue
        const named =
          '$ref' in schema ||
          'oneOf' in schema ||
          ('items' in schema && !!schema.items && '$ref' in schema.items)
        expect(named ? '' : `${where} ${status}`).toBe('')
      }
    }
  })

  /**
   * A 304 carries no body and the cache headers that matter: the `ETag` the
   * client will send back, the `Cache-Control` a shared cache acts on, and —
   * on delivery — the `Vary` that keeps one project's answer out of another's.
   * A document that named none of them describes a bare status code.
   *
   * Checked against the route's own 200 rather than against a fixed list: the
   * handler sets these headers before it decides which status to answer with,
   * so "the same as the 200" is exactly the promise, and a route that grew a
   * fourth header would be held to it too.
   */
  it('documents the headers a 304 actually carries, as its own 200 names them', () => {
    const found: string[] = []
    for (const [where, operation] of operations()) {
      const responses = operation.responses as Record<string, ResponseObject>
      const notModified = responses['304']
      if (!notModified) continue
      const ok = Object.keys(responses['200']?.headers ?? {}).sort()
      expect(ok.length).toBeGreaterThan(0)
      expect(
        `${where}: ${Object.keys(notModified.headers ?? {})
          .sort()
          .join(',')}`,
      ).toBe(`${where}: ${ok.join(',')}`)
      found.push(where)
    }
    // The five delivery reads — one document, one data lake, one listing, one
    // search and the asset bytes — plus the types module and the locale
    // catalogue, so a route that silently stopped documenting its 304 cannot
    // pass this by having no 304 at all.
    expect(found).toHaveLength(7)
    expect(found.filter((where) => where.includes('/d/v1/')).length).toBe(5)
  })

  /**
   * Byte for byte, which is what the README and `.prettierignore` both claim.
   *
   * The text, not the parsed object: two documents that differ only in key
   * order are `toEqual` to each other and produce a diff in the committed
   * file, so a structural comparison would let a regeneration land as an
   * unexplained churn in somebody else's pull request. It also makes the
   * reason `openapi.json` is excluded from prettier real — prettier would
   * reformat the file, and nothing would notice.
   */
  it('matches the committed openapi.json byte for byte, so codegen never drifts', () => {
    expect(`${JSON.stringify(spec, null, 2)}\n`).toBe(readFileSync(COMMITTED, 'utf8'))
  })

  /**
   * Two builds of the same tree must be byte-identical, or the contract test
   * above fails on a clean checkout for no reason anybody can act on.
   */
  it('builds the same document twice', () => {
    expect(JSON.stringify(buildOpenApiDocument(app))).toEqual(JSON.stringify(spec))
  })
})
