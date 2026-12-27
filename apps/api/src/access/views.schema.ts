import { z } from 'zod'
import { isoDateTime } from '../openapi/wire'

/** `AccessGroupView`, as it arrives on the wire. Strict, as every view schema is. */
export const accessGroupViewSchema = z
  .strictObject({
    id: z.string(),
    /** What keys, limits and paths name it by. */
    name: z.string(),
    createdAt: isoDateTime,
  })
  .meta({ description: 'An access group: the delivery keys in it read the content limited to it.' })

/** `AccessLimitView`. */
export const accessLimitViewSchema = z
  .strictObject({
    kind: z.enum(['folder', 'lake']),
    /** A slash-terminated folder path for a folder, a data lake’s name for a lake. */
    path: z.string(),
    /** The groups whose keys read it, by name. Empty means no delivery key reads it. */
    groups: z.array(z.string()),
    updatedAt: isoDateTime,
    /** Who last changed it: `user:<userId>`. */
    updatedBy: z.string(),
  })
  .meta({
    description:
      'A folder or data lake only some delivery keys read. A limit with no groups is read ' +
      'by no key; it becomes public only when it is set public.',
  })

/** `AccessView`. */
export const accessViewSchema = z
  .strictObject({
    /** By name. */
    groups: z.array(accessGroupViewSchema),
    /** Folders first, then lakes, each by path. */
    limits: z.array(accessLimitViewSchema),
  })
  .meta({
    description:
      'A project’s access groups and limits. Content no limit names is public: every ' +
      'delivery key of the environment reads it.',
  })
