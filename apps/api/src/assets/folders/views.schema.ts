import { z } from 'zod'
import { isoDateTime } from '../../openapi/wire'

export const folderViewSchema = z
  .strictObject({
    id: z.string(),
    name: z.string(),
    /** `null` for a folder at the project root. */
    parentId: z.string().nullable(),
    createdBy: z.string(),
    createdAt: isoDateTime,
    updatedAt: isoDateTime,
  })
  .meta({
    description:
      'One folder of a project’s media library. Folders organise files for authors; ' +
      'nothing about them reaches the delivery API, and moving a file between them ' +
      'cannot change what any site receives.',
  })

export const folderListSchema = z.strictObject({ items: z.array(folderViewSchema) }).meta({
  description:
    'Every folder of the project, flat, each carrying its `parentId` — the tree is ' +
    'assembled by the caller. Not paged: a project’s folders are made by hand and ' +
    'number in the dozens, and a flat list is what a picker of move targets wants.',
})
