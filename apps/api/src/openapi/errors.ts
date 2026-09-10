import type { ReferenceObject, SchemaObject } from '@nestjs/swagger'
import { z } from 'zod'
import { responseSchema } from './zod-to-openapi'

/** One human-readable message per input, keyed by the input's path. */
const fields = z.record(z.string(), z.string())

/**
 * Every error envelope this API can answer with, as reusable components.
 *
 * Reusable rather than inlined per route because they are a contract of their
 * own: a generated client writes one `ValidationError` type and one branch that
 * renders it, and would write twenty-two identical anonymous ones from a
 * document that repeated the shape at every status code.
 *
 * The keys are the component names, and the schemas are the exact bodies
 * `FieldValidationException`, `WriteConflictException`, `RateLimitGuard`,
 * `SyncService` and `FieldErrorFilter` construct.
 */
export const ERROR_SCHEMAS = {
  ValidationError: z
    .object({
      error: z.literal('validation_failed'),
      message: z.string(),
      /** Keyed by input path — `locale`, or `documents.7.content` in a batch. */
      fields,
    })
    .meta({
      description:
        'Input the API refused, with one message per offending field. The keys are ' +
        'dotted paths into the request, so a form can place every message under the ' +
        'input that caused it.',
    }),
  ForbiddenBatch: z
    .object({
      error: z.literal('forbidden'),
      message: z.string(),
      /** Keyed by document key rather than by form field. */
      fields,
    })
    .meta({
      description:
        'A batch refused entry by entry, keyed by document key. Answered by the CLI ' +
        'push route, so one call tells a working copy about every folder it may not write.',
    }),
  Conflict: z.object({ error: z.literal('conflict'), message: z.string() }).meta({
    description:
      'Two writers reached the same document at once and this one lost every ' +
      'attempt it was allowed. Nothing is broken: read again and retry.',
  }),
  PayloadTooLarge: z.object({ error: z.literal('payload_too_large'), message: z.string() }).meta({
    description:
      'The request body is bigger than `JSON_BODY_LIMIT`. Mechanically ' +
      'actionable, which is why it has an envelope of its own: a client that ' +
      'reads this splits its batch and pushes again.',
  }),
  RateLimited: z
    .object({ error: z.literal('rate_limited'), message: z.string() })
    .meta({ description: 'The caller has spent its budget for the current window.' }),
  ServiceUnavailable: z
    .object({ error: z.literal('rate_limit_unavailable'), message: z.string() })
    .meta({
      description:
        'The rate limit counter could not be reached, so the request was refused ' +
        'rather than admitted uncounted. Transient.',
    }),
  Internal: z
    .object({ error: z.literal('internal'), message: z.string() })
    .meta({ description: 'Something failed for a reason that is not the caller’s.' }),
  NestError: z
    .object({
      statusCode: z.number().int(),
      error: z.string().optional(),
      message: z.union([z.string(), z.array(z.string())]),
    })
    .meta({
      description:
        'The framework’s default envelope, used where the answer is about the ' +
        'request as a whole rather than about a field: 401, plain 403, and 404.',
    }),
} as const

export type ErrorComponent = keyof typeof ERROR_SCHEMAS

/** The `components.schemas` entry for every envelope above. */
export function errorComponents(): Record<string, SchemaObject> {
  return Object.fromEntries(
    Object.entries(ERROR_SCHEMAS).map(([name, schema]) => [name, responseSchema(schema)]),
  )
}

/** A reference to one of them, for a route's `responses`. */
export function errorRef(name: ErrorComponent): ReferenceObject {
  return { $ref: `#/components/schemas/${name}` }
}

/** One documented failure: the status it arrives with, and the body it carries. */
export type ErrorResponse = {
  status: number
  description: string
  schema: SchemaObject & Partial<ReferenceObject>
}

/**
 * The failures a route may declare, by the name the route calls them.
 *
 * Named by cause rather than by status because two different bodies share 403:
 * a guard turning an actor away carries the framework's envelope, and a CLI
 * push refusing half a batch carries a `fields` map keyed by document.
 */
export const ERROR_RESPONSES = {
  unauthorized: {
    status: 401,
    description: 'No credential was sent, or the one that was is not recognised.',
    schema: errorRef('NestError'),
  },
  forbidden: {
    status: 403,
    description: 'The credential is real but is not allowed to do this.',
    schema: errorRef('NestError'),
  },
  forbiddenBatch: {
    status: 403,
    description:
      'Refused: either the actor may not use this route at all, or it named ' +
      'documents in folders it may not change — the second names every one.',
    schema: { oneOf: [errorRef('NestError'), errorRef('ForbiddenBatch')] },
  },
  notFound: {
    status: 404,
    description: 'No such resource, or none this credential is allowed to know about.',
    schema: errorRef('NestError'),
  },
  conflict: {
    status: 409,
    description: 'Another writer changed the same document first. Read again and retry.',
    schema: errorRef('Conflict'),
  },
  validation: {
    status: 422,
    description: 'The request was understood and refused, field by field.',
    schema: errorRef('ValidationError'),
  },
  payloadTooLarge: {
    status: 413,
    description:
      'The body is larger than the server accepts. The limit is `JSON_BODY_LIMIT`, ' +
      '10MB by default; split the request and send it again.',
    schema: errorRef('PayloadTooLarge'),
  },
  rateLimited: {
    status: 429,
    description: 'Too many requests in the current window.',
    schema: errorRef('RateLimited'),
  },
  internal: {
    status: 500,
    description: 'Something went wrong on our side.',
    schema: errorRef('Internal'),
  },
  unavailable: {
    status: 503,
    description: 'The rate limit counter is unreachable. Retry shortly.',
    schema: errorRef('ServiceUnavailable'),
  },
} as const satisfies Record<string, ErrorResponse>

export type ErrorName = keyof typeof ERROR_RESPONSES
