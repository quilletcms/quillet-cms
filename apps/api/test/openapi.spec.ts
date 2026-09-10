import type { INestApplication } from '@nestjs/common'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { buildOpenApiDocument } from '../src/openapi'
import { createDocsApp } from '../scripts/docs-app'

/**
 * Every route this API answers, as OpenAPI spells it.
 *
 * Written out rather than derived, because a list derived from the controllers
 * would agree with them whatever they said. This is the wire surface `@quillet
 * /sdk` and `@quillet/cli` generate against: a path that moves without this
 * list moving is a released client that stops working.
 */
const ROUTES = [
  '/api/v1/auth/login',
  '/api/v1/auth/logout',
  '/api/v1/auth/me',
  '/api/v1/auth/register',
  '/api/v1/projects',
  '/api/v1/projects/{project}',
  '/api/v1/projects/{project}/environments',
  '/api/v1/projects/{project}/envs/{env}/documents',
  '/api/v1/projects/{project}/envs/{env}/documents/{key}',
  '/api/v1/projects/{project}/envs/{env}/publish',
  '/api/v1/projects/{project}/envs/{env}/sync/bulk',
  '/api/v1/projects/{project}/envs/{env}/sync/diff',
  '/api/v1/projects/{project}/envs/{env}/unpublish',
  '/api/v1/projects/{project}/envs/{env}/versions/{key}',
  '/api/v1/projects/{project}/keys',
  '/api/v1/projects/{project}/keys/{keyId}',
  '/api/v1/projects/{project}/members',
  '/api/v1/projects/{project}/members/{userId}',
  '/d/v1/{project}/{env}/content/{key}',
  '/d/v1/{project}/{env}/list',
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

  it('matches the committed openapi.json, so codegen never silently drifts', () => {
    const committed: unknown = JSON.parse(readFileSync(COMMITTED, 'utf8'))
    expect(spec).toEqual(committed)
  })

  /**
   * Two builds of the same tree must be byte-identical, or the contract test
   * above fails on a clean checkout for no reason anybody can act on.
   */
  it('builds the same document twice', () => {
    expect(JSON.stringify(buildOpenApiDocument(app))).toEqual(JSON.stringify(spec))
  })
})
