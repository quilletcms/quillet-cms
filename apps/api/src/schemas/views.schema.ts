import { z } from 'zod'

/** `ValidateResult`: one document, and what the schema made of it. */
export const validateResultSchema = z
  .strictObject({
    key: z.string(),
    locale: z.string(),
    valid: z.boolean(),
    /**
     * Keyed exactly as a 422's `fields` is — `content.faq.2.answer` — so a form
     * renders a report and a refused save the same way. Empty when valid.
     */
    fields: z.record(z.string(), z.string()),
  })
  .meta({ description: 'One document checked against a schema, and why it failed.' })

/** What the validate action answers: one entry per document bound to the schema. */
export const validateResponseSchema = z
  .strictObject({ results: z.array(validateResultSchema) })
  .meta({
    description:
      'Every document the schema is in force for, checked and reported. Nothing is ' +
      'written: a schema that has moved on from its content is a report somebody ' +
      'acts on, not a migration the API performs.',
  })
