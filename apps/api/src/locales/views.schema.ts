import { z } from 'zod'

/** `LocaleView`, as it arrives on the wire. */
export const localeViewSchema = z
  .strictObject({
    /** BCP-47, always a language and a region: `en-US`, `pt-BR`, `es-419`. */
    tag: z.string(),
    /** The CLDR English name. */
    name: z.string(),
    /** The language's own name for itself. */
    nativeName: z.string(),
    direction: z.enum(['ltr', 'rtl']),
  })
  .meta({ description: 'One locale a project may be authored in.' })

/** `LocaleCatalogue`: the whole list, alphabetised by tag. */
export const localeCatalogueSchema = z.strictObject({ items: z.array(localeViewSchema) }).meta({
  description:
    'Every locale a project may choose, alphabetised by tag. The list is data compiled ' +
    'into the API and changes only with a release, which is why the answer is cached ' +
    'for an hour and carries a strong ETag.',
})
