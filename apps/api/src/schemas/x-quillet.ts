import type { KeywordDefinition } from 'ajv'
import { z } from 'zod'

/** The one extension keyword a schema may carry, and everything it may say. */
export const xQuilletSchema = z
  .object({
    ref: z
      .string()
      .regex(/^(\*|[a-z0-9][a-z0-9-]*)$/, 'Name a schema, or "*" for any document.')
      .optional(),
    widget: z.enum(['textarea', 'markdown'], 'Choose one of: textarea, markdown.').optional(),
    label: z.string().max(80, 'Use at most 80 characters.').optional(),
    help: z.string().max(200, 'Use at most 200 characters.').optional(),
  })
  // Unknown keys are refused rather than stripped: an `x-quillet` the API has
  // never heard of is a hint the dashboard will silently not honour, and a typo
  // in one is worth a 422 while the author still has the schema open.
  .strict()

/** What a `ref` on a property that is not an object is told. */
export const REF_NEEDS_OBJECT = 'A reference property must have type "object".'

/**
 * Accepted everywhere, validated nowhere at run time: the keyword is a message
 * to the dashboard and the type generator, so it constrains the *schema* rather
 * than the data.
 *
 * It still has to be registered, because `strict` mode refuses to compile a
 * schema carrying a keyword it has never heard of — and the meta-schema here is
 * what keeps a typo in one from reaching the dashboard as a silently ignored
 * hint. The shape is checked again by `validateSchemaDocument`, which is also
 * where `ref` requires `type: "object"`: that is a rule about two keywords at
 * once, which a keyword meta-schema cannot express.
 */
export const xQuilletKeyword: KeywordDefinition = {
  keyword: 'x-quillet',
  metaSchema: {
    type: 'object',
    properties: {
      ref: { type: 'string', pattern: '^(\\*|[a-z0-9][a-z0-9-]*)$' },
      widget: { enum: ['textarea', 'markdown'] },
      label: { type: 'string', maxLength: 80 },
      help: { type: 'string', maxLength: 200 },
    },
    additionalProperties: false,
  },
}
