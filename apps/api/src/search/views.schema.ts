import { z } from 'zod'

/** `SearchReindexView`: what a rebuild did. */
export const searchReindexViewSchema = z
  .strictObject({
    documents: z.number(),
    entries: z.number(),
  })
  .meta({
    description:
      'How many published documents the rebuild considered — distinct keys, not ' +
      'translations — and how many entries the index holds for this environment ' +
      'afterwards. Running it twice answers the same counts: the pass is idempotent.',
  })
