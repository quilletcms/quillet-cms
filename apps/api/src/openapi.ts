import type { INestApplication } from '@nestjs/common'
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
  type PathItemObject,
} from '@nestjs/swagger'
import { viewComponents } from './openapi/components'
import { errorComponents } from './openapi/errors'
import { addSecuritySchemes } from './openapi/security'
import { TAGS } from './openapi/tags'
import { apiVersion } from './openapi/workspace'

const TITLE = 'Quillet CMS API'

const DESCRIPTION = [
  'Two surfaces, one deployment.',
  '',
  '`/api/v1` is the management API: a person signs in and gets a session cookie, ' +
    'and a machine sends an API key over HTTP basic. Every write is validated field ' +
    'by field and refused with a 422 that names each offending input.',
  '',
  '`/d/v1` is the delivery API: published content only, one environment, read with ' +
    'a delivery key. Its answers carry an `ETag` and a `Cache-Control`, and a ' +
    'publish invalidates them.',
].join('\n')

/**
 * The whole contract, as one object.
 *
 * Deterministic on purpose — sorted paths, sorted components, sorted response
 * codes, no timestamp anywhere — because it is committed at the repo root and
 * compared byte for byte by `test/openapi.spec.ts`. A document that reordered
 * itself between runs would fail that test on every unrelated change, and the
 * check everyone learned to ignore is the check that no longer catches the
 * route somebody moved without regenerating.
 */
export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const builder = new DocumentBuilder()
    .setTitle(TITLE)
    .setDescription(DESCRIPTION)
    .setVersion(apiVersion())
  for (const tag of TAGS) builder.addTag(tag.name, tag.description)
  addSecuritySchemes(builder)

  return normalise(SwaggerModule.createDocument(app, builder.build()))
}

/** The document with every collection put into a fixed order. */
function normalise(document: OpenAPIObject): OpenAPIObject {
  return {
    ...document,
    // The default `sort()` compares UTF-16 code units, which is the same
    // everywhere; `localeCompare` is not, and would reorder the file on a
    // machine with a different locale.
    paths: byKey(document.paths, (item) => sortResponses(item)),
    components: {
      ...document.components,
      // The named shapes are registered here rather than through a decorator:
      // nothing declares them as a Nest model, and every route refers to them
      // by `$ref`.
      schemas: byKey({
        ...document.components?.schemas,
        ...viewComponents(),
        ...errorComponents(),
      }),
    },
  }
}

/** The responses of every operation in a path, in ascending status order. */
function sortResponses(item: PathItemObject): PathItemObject {
  const operations = Object.entries(item).map(([method, operation]) => {
    if (typeof operation !== 'object' || operation === null || !('responses' in operation)) {
      return [method, operation] as const
    }
    return [method, { ...operation, responses: byKey(operation.responses) }] as const
  })
  return Object.fromEntries(operations) as PathItemObject
}

/** The same record with its keys sorted, and each value optionally rewritten. */
function byKey<T>(record: Record<string, T>, map: (value: T) => T = (value) => value) {
  return Object.fromEntries(
    Object.keys(record)
      .sort()
      .map((key) => [key, map(record[key])]),
  )
}
