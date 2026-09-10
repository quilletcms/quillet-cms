import { applyDecorators } from '@nestjs/common'
import {
  ApiBody,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiSecurity,
  ApiTags,
  type HeadersObject,
} from '@nestjs/swagger'
import type { ZodType } from 'zod'
import { ERROR_RESPONSES, type ErrorName } from './errors'
import { PATH_PARAMETERS, type PathParameterName } from './parameters'
import type { SecurityName } from './security'
import type { Tag } from './tags'
import {
  queryParameters,
  requestSchema,
  responseSchema,
  type ResponseSchema,
} from './zod-to-openapi'

/**
 * What a generated client will call this route.
 *
 * `tag.verb`, and the tag half is the group the route already belongs to. Set
 * explicitly because Nest's default is `AuthController_login` — which names an
 * internal class, so renaming a controller would rename a released SDK method
 * and break every caller of it.
 */
export type OperationId = `${Tag}.${string}`

/**
 * The group a controller's routes appear under.
 *
 * On the class rather than on each route, because `@nestjs/swagger` tags every
 * operation with the controller's own name unless the class says otherwise —
 * so a per-method tag alone would leave every operation filed under both
 * `documents` and `DocumentsController`.
 */
export function ApiResource(tag: Tag): ClassDecorator {
  return ApiTags(tag)
}

/** Everything one route says about itself. */
export type RouteDoc = {
  /** The stable name a generated client knows this route by. */
  id: OperationId
  /** One line, imperative, as it appears in the operation list. */
  summary: string
  /** The paragraph under it: why the route behaves the way it does. */
  description?: string
  /**
   * The credentials that open this route. `[]` documents a public one — and is
   * spelled out rather than defaulted, so an unguarded route is a decision
   * somebody made rather than a decorator somebody forgot.
   */
  auth: readonly SecurityName[]
  params?: readonly PathParameterName[]
  /** The zod schema the handler validates the query string with. */
  query?: ZodType
  /** The zod schema the handler validates the body with. */
  body?: ZodType
  /** Request headers worth naming — conditional requests, mostly. */
  headers?: readonly { name: string; description: string }[]
  /** The status a successful call answers with. */
  status: number
  /** That answer's shape, usually a `view('…')` reference. Omitted for a 204. */
  response?: ResponseSchema
  responseDescription: string
  responseHeaders?: HeadersObject
  /** Further answers: a 304, say, which is neither a failure nor the norm. */
  extraResponses?: readonly { status: number; description: string; response?: ResponseSchema }[]
  /** The failures this route can answer with, beyond the ones added below. */
  errors?: readonly ErrorName[]
}

/**
 * One decorator per route, instead of eight.
 *
 * Documentation that is spread across `@ApiOperation`, `@ApiParam` ×3,
 * `@ApiBody`, `@ApiResponse` ×7 and `@ApiSecurity` stops being read, and a
 * route that quietly lost its 422 would look exactly like one that never had
 * an input to refuse. Gathering it into a single object also makes the
 * defaults below possible, and puts what a route *is* — its credentials, its
 * inputs, its answer — in one place a reader can take in at once.
 */
export function ApiRoute(doc: RouteDoc): MethodDecorator & ClassDecorator {
  return applyDecorators(
    ApiOperation({ operationId: doc.id, summary: doc.summary, description: doc.description }),
    ...doc.auth.map((name) => ApiSecurity(name)),
    ...(doc.params ?? []).map((name) => ApiParam(PATH_PARAMETERS[name])),
    ...(doc.query ? queryParameters(doc.query) : []).map((parameter) => ApiQuery(parameter)),
    ...(doc.headers ?? []).map((header) => ApiHeader({ ...header, required: false })),
    ...(doc.body ? [ApiBody({ required: true, schema: requestSchema(doc.body) })] : []),
    ApiResponse({
      status: doc.status,
      description: doc.responseDescription,
      ...(doc.response ? { schema: responseSchema(doc.response) } : {}),
      ...(doc.responseHeaders ? { headers: doc.responseHeaders } : {}),
    }),
    ...(doc.extraResponses ?? []).map(({ status, description, response }) =>
      ApiResponse({
        status,
        description,
        ...(response ? { schema: responseSchema(response) } : {}),
      }),
    ),
    ...failures(doc).map((failure) => ApiResponse(failure)),
  )
}

/**
 * The failure responses, in ascending status order.
 *
 * Only two are implied. Any route can fail for a reason that is not the
 * caller's, and any route behind a credential can be reached without one — so
 * `internal` and `unauthorized` are added rather than repeated on every one of
 * them. Everything else, 403 included, is named by the route: a 403 is a
 * statement about who may do what, and a decorator that added one everywhere
 * would document refusals that cannot happen.
 */
function failures(doc: RouteDoc) {
  const names = new Set<ErrorName>(doc.errors ?? [])
  names.add('internal')
  if (doc.auth.length > 0) names.add('unauthorized')

  return [...names]
    .map((name) => ERROR_RESPONSES[name])
    .sort((a, b) => a.status - b.status)
    .map(({ status, description, schema }) => ({ status, description, schema }))
}
