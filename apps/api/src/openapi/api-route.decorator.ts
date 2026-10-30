import { applyDecorators, SetMetadata } from '@nestjs/common'
import {
  ApiBody,
  ApiConsumes,
  ApiExtension,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiSecurity,
  ApiTags,
  type HeadersObject,
  type SchemaObject,
} from '@nestjs/swagger'
import type { ZodType } from 'zod'
import { ERROR_RESPONSES, type ErrorName } from './errors'
import { PATH_PARAMETERS, type PathParameterName } from './parameters'
import type { SecurityName } from './security'
import type { Tag } from './tags'
import { queryParameters, requestSchema, type ResponseSchema } from './zod-to-openapi'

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

/**
 * The metadata key `connectedApp: true` sets, and `ActorGuard` reads.
 *
 * Kept beside the route's own description rather than in a list of open routes
 * somewhere else, because the allow-list *is* the routes: a route added later
 * is closed to a connected app until it says otherwise here (design §5.5), and
 * nobody has to remember a second file for that to hold.
 */
export const CONNECTED_APP = 'quillet:connected-app'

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
  /**
   * The media type the request arrives as, when it is not JSON.
   *
   * Named by the one route that takes bytes. A generator told nothing would
   * write a client that posts the upload as JSON, which the route cannot read.
   */
  consumes?: string
  /**
   * The multipart body's shape, written as OpenAPI rather than as zod.
   *
   * `format: binary` has no zod spelling — the handler validates the parts as
   * they stream rather than parsing an object — so this is the one body the
   * document describes directly. Mutually exclusive with `body`.
   */
  multipart?: SchemaObject
  /** Request headers worth naming — conditional requests, mostly. */
  headers?: readonly { name: string; description: string }[]
  /** The status a successful call answers with. */
  status: number
  /**
   * What the answer is serialised as, when it is not JSON.
   *
   * Named by the one route that generates a file rather than a view. It is the
   * media type a client has to be told about — a generator that assumed
   * `application/json` would hand a caller a parsed object where the API sends
   * a TypeScript module — so it belongs in the document rather than only in the
   * handler's `Content-Type`.
   */
  contentType?: string
  /** That answer's shape, usually a `view('…')` reference. Omitted for a 204. */
  response?: ResponseSchema
  responseDescription: string
  responseHeaders?: HeadersObject
  /** Further answers: a 304, say, which is neither a failure nor the norm. */
  extraResponses?: readonly {
    status: number
    description: string
    response?: ResponseSchema
    /** A 304 carries no body and three headers that matter; this is where it says so. */
    headers?: HeadersObject
  }[]
  /** The failures this route can answer with, beyond the ones added below. */
  errors?: readonly ErrorName[]
  /**
   * Open to a scoped token — a connected app — as well as to everything `auth`
   * names (design §5.5).
   *
   * Only `true` or absent, because absent is the decision that matters: a
   * scoped token on a route without it is refused by `ActorGuard` with
   * `SCOPES_DO_NOT_COVER`, whatever its scopes and its person's role. Set it
   * only on a route the approval page's Read, Write or Publish already
   * promises, so that what a person approved stays a true sentence. Documented
   * as `x-connected-app: true`, so a client can tell which routes an app may
   * reach without calling them.
   */
  connectedApp?: true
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
    ...(doc.consumes ? [ApiConsumes(doc.consumes)] : []),
    ...(doc.body ? [ApiBody({ required: true, schema: requestSchema(doc.body) })] : []),
    ...(doc.multipart ? [ApiBody({ required: true, schema: doc.multipart })] : []),
    ApiResponse({
      status: doc.status,
      description: doc.responseDescription,
      ...body(doc),
      ...(doc.responseHeaders ? { headers: doc.responseHeaders } : {}),
    }),
    ...(doc.extraResponses ?? []).map(({ status, description, response, headers }) =>
      ApiResponse({
        status,
        description,
        ...(response ? { schema: response } : {}),
        ...(headers ? { headers } : {}),
      }),
    ),
    ...failures(doc).map((failure) => ApiResponse(failure)),
    ...(doc.connectedApp
      ? [SetMetadata(CONNECTED_APP, true), ApiExtension('x-connected-app', true)]
      : []),
  )
}

/**
 * What the success response carries, and under which media type.
 *
 * `schema` alone is `@nestjs/swagger`'s shorthand for "this, as JSON", which is
 * every route but one; anything else has to be spelled out as a content map,
 * because the media type is part of what the answer *is*.
 */
function body(doc: RouteDoc) {
  if (!doc.response) return {}
  return doc.contentType
    ? { content: { [doc.contentType]: { schema: doc.response } } }
    : { schema: doc.response }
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
