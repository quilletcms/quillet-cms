import type { ReferenceObject, SchemaObject } from '@nestjs/swagger'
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
 * What a route declares as its answer: a schema object already written — a
 * `$ref` to a named component, or an array of them.
 *
 * Never a zod schema. The response shapes live in each module's
 * `views.schema.ts` and reach the document through `RESPONSE_VIEWS`, converted
 * together so a nested shape becomes a `$ref` rather than a second copy; a
 * route converting one inline would produce exactly the anonymous twin
 * `components.ts` exists to prevent.
 */
export type ResponseSchema = SchemaObject & Partial<ReferenceObject>

/**
 * The JSON Schema for one shape the API *answers* with.
 *
 * `io: 'output'` and no transform to unwind: these schemas are written against
 * the serialised body — a `Date` on the view is an ISO 8601 string by the time
 * it reaches a client. Only the error envelopes come through here; every route
 * view is converted together by `namedComponents`, which is what makes a
 * nested shape a `$ref`.
 */
export function responseSchema(schema: ZodType): SchemaObject {
  return z.toJSONSchema(schema, { target: TARGET, io: 'output' }) as SchemaObject
}

/**
 * A set of named schemas, converted together into `components.schemas`.
 *
 * Together, and through a registry, because that is what makes a shape nested
 * inside another come out as a `$ref` to its own component rather than a second
 * copy of it: `ResolvedDocument._meta` points at `ResolvedMeta`, and a client
 * gets one type for it instead of two structural twins.
 *
 * `$id` is stripped on the way out — zod stamps each converted schema with the
 * URI it was given, and OpenAPI 3.0's Schema Object has no such keyword.
 */
export function namedComponents(views: Record<string, ZodType>): Record<string, SchemaObject> {
  const registry = z.registry<{ id: string }>()
  for (const [id, schema] of Object.entries(views)) registry.add(schema, { id })

  const { schemas } = z.toJSONSchema(registry, {
    target: TARGET,
    io: 'output',
    uri: (id) => `#/components/schemas/${id}`,
  })

  return Object.fromEntries(
    Object.entries(schemas).map(([name, schema]) => {
      const component: SchemaObject & { $id?: string } = { ...(schema as SchemaObject) }
      delete component.$id
      return [name, component as SchemaObject]
    }),
  )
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
