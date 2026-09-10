import type { SchemaObject } from '@nestjs/swagger'
import { z, type ZodType } from 'zod'

/**
 * The dialect the document is written in.
 *
 * OpenAPI 3.0 rather than 3.1, because that is what `@nestjs/swagger` emits and
 * what every generator the SDK and CLI might be built with reads. The practical
 * difference is nullability: 3.0 spells it `nullable: true` where 3.1 uses a
 * type union, and zod's `openapi-3.0` target produces the former.
 */
const TARGET = 'openapi-3.0'

/**
 * The JSON Schema for what a client *sends*.
 *
 * `io: 'input'` is the whole point. Several request schemas end in a
 * `.transform()` — `?limit=` arrives as a string and leaves as a number — and
 * the output side of one of those cannot be represented in JSON Schema at all;
 * zod throws rather than guess. The input side is also the honest answer: a
 * document describing the request must describe the string on the wire, not the
 * number the handler ends up holding.
 */
export function requestSchema(schema: ZodType): SchemaObject {
  return z.toJSONSchema(schema, { target: TARGET, io: 'input' }) as SchemaObject
}

/**
 * The JSON Schema for what the API *answers*.
 *
 * The response schemas live in each module's `views.schema.ts` and are written
 * against the serialised body — a `Date` on the view is an ISO 8601 string by
 * the time it reaches a client — so there is no transform to unwind here.
 */
export function responseSchema(schema: ZodType): SchemaObject {
  return z.toJSONSchema(schema, { target: TARGET, io: 'output' }) as SchemaObject
}

/** One query-string parameter, as OpenAPI describes it. */
export type QueryParameter = {
  name: string
  required: boolean
  description?: string
  schema: SchemaObject
}

/**
 * A query object schema, flattened into one parameter per property.
 *
 * OpenAPI has no notion of "the query as an object": each property is its own
 * parameter. Derived from the same schema the handler validates with, so a
 * parameter cannot be documented that the route would reject — and the order is
 * the schema's declaration order, which keeps the generated document stable.
 */
export function queryParameters(schema: ZodType): QueryParameter[] {
  const json = requestSchema(schema)
  const required = new Set(json.required ?? [])
  return Object.entries(json.properties ?? {}).map(([name, property]) => {
    // Lifted out of the schema and onto the parameter: a `.meta({ description })`
    // on a zod field lands inside the schema, which is valid but is not where a
    // documentation UI looks for the sentence next to a parameter's name.
    const { description, ...rest } = property as SchemaObject
    return {
      name,
      required: required.has(name),
      ...(description ? { description } : {}),
      schema: rest,
    }
  })
}
