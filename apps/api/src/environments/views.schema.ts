import { z } from 'zod'
import { isoDateTime } from '../openapi/wire'

/** `EnvironmentView`, as it arrives on the wire. */
export const environmentViewSchema = z
  .strictObject({
    id: z.string(),
    /** The path segment every delivery URL for this environment carries. */
    key: z.string(),
    name: z.string(),
    /** True for the `main` a project is created with. */
    isDefault: z.boolean(),
    createdAt: isoDateTime,
  })
  .meta({ description: 'One environment: a parallel copy of a project’s content.' })
