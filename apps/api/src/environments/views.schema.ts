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
    /**
     * Where the site turns a preview token into a page, or `null` until an
     * owner sets one. Checked by the webhook URL rules when it is written.
     */
    previewUrl: z.string().nullable(),
    createdAt: isoDateTime,
  })
  .meta({ description: 'One environment: a parallel copy of a project’s content.' })

/** `EnvironmentDetailView`: the environment with what it holds. */
export const environmentDetailViewSchema = environmentViewSchema
  .extend({
    /**
     * Live documents in every locale. A deleted document is not counted, and
     * neither is a folder’s `_index` — the document listing excludes it too.
     */
    documents: z.number().int().nonnegative(),
    /** Keys bound to this environment that have not been revoked. */
    keys: z.number().int().nonnegative(),
  })
  .meta({
    description:
      'One environment and what it holds — what a client names before asking whether ' +
      'to delete it.',
  })

/** `EnvironmentDeletion`: what `DELETE …/environments/{env}` removed. */
export const environmentDeletionSchema = z
  .strictObject({
    deleted: z.strictObject({
      /**
       * Every document row of the environment — deleted-but-recoverable ones
       * and folder `_index` metadata included.
       */
      documents: z.number().int().nonnegative(),
      versions: z.number().int().nonnegative(),
      /** Keys bound to it that were still live and are now revoked. */
      keys: z.number().int().nonnegative(),
      /** Promotion and clone records that named it as their target. */
      promotions: z.number().int().nonnegative(),
    }),
  })
  .meta({ description: 'What deleting an environment removed, as counts.' })
