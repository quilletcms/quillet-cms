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
    preview: z
      .string()
      .nullable()
      .meta({
        description:
          'The document’s stored label: the value of the component’s preview field in ' +
          'its current body, cut to 120 characters, or `null`. The dashboard labels an ' +
          'instance `preview ?? title ?? key`.',
      }),
  })
  .meta({
    description:
      'One document checked against a schema, and why it failed. For a locale other ' +
      'than the project’s default, `fields` describes the resolved body — this locale ' +
      'merged over the default’s — because that is what a reader receives. A field ' +
      'marked `x-quillet.translatable: false` is measured with the default locale’s ' +
      'value, so a translation is never reported broken for one; inside a list or a ' +
      'block list the flag is inert, because an array is merged whole.',
  })

/** `SchemaSummary`: one schema of an environment, as a listing describes it. */
export const schemaSummarySchema = z
  .strictObject({
    name: z.string(),
    /** The draft head's number; `null` for a schema with no version yet. */
    version: z.number().nullable(),
    /** What delivery serves, or `null` while the schema has never been published. */
    publishedVersion: z.number().nullable(),
    /**
     * How many json documents this schema is in force for, the folder-inherited
     * ones included. Found by the same bounded scan the validate action uses,
     * so an environment past that bound under-reports rather than costing a
     * full table walk for a listing.
     */
    documents: z.number(),
    /**
     * The draft body's root `title`, the document's `title` where the body has
     * none, and `null` where neither does.
     */
    title: z.string().nullable(),
    /** How many root properties the draft declares. */
    fields: z.number(),
    /** The schemas this one reaches by bare `$ref`, direct only, sorted. */
    embeds: z.array(z.string()),
    /** `x-quillet.singleton`: one instance, at `_singletons/<name>`. */
    singleton: z.boolean(),
    /** `x-quillet.page`: the component describes a page, with SEO and blocks. */
    page: z.boolean(),
  })
  .meta({ description: 'One schema, its draft and published versions, and its usage.' })

/** What the schema listing answers: every schema of the environment, by name. */
export const schemasViewSchema = z.strictObject({ items: z.array(schemaSummarySchema) }).meta({
  description:
    'Every schema this environment holds, in name order. The list a schema picker, ' +
    'a Schemas page and a reference target filter are all made of.',
})

/** What the validate action answers: one entry per document bound to the schema. */
export const validateResponseSchema = z
  .strictObject({ results: z.array(validateResultSchema) })
  .meta({
    description:
      'Every document the schema is in force for, checked and reported. Nothing is ' +
      'written: a schema that has moved on from its content is a report somebody ' +
      'acts on, not a migration the API performs.',
  })
