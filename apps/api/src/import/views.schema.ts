import { z } from 'zod'
import { isoDateTime } from '../openapi/wire'
import { IMPORT_STATES } from './schemas/import.schema'

/** `ImportStagedView`: what `POST /import` answers. */
export const importStagedViewSchema = z
  .strictObject({
    id: z.string(),
    /** When the staged archive and any bytes uploaded against it are swept. */
    expiresAt: isoDateTime,
    assets: z.strictObject({
      /** Ids whose bytes the server needs before it can commit. */
      needed: z.array(z.string()),
      /** Ids this project already holds with these bytes; nothing to upload. */
      reused: z.array(z.string()),
    }),
    /** The environment keys the archive will be written into. */
    environments: z.array(z.string()),
  })
  .meta({
    description:
      'A staged archive: the metadata is stored and validated, and nothing has been ' +
      'written into the project yet. Upload the bytes of every `needed` asset, then ' +
      'commit.',
  })

/** `ImportStateView`: what `GET /import/{importId}` and a bytes upload answer. */
export const importStateViewSchema = z
  .strictObject({
    id: z.string(),
    state: z.enum(IMPORT_STATES),
    expiresAt: isoDateTime,
    environments: z.array(z.string()),
    /** The environment keys already written; a retry commits the rest. */
    committed: z.array(z.string()),
    assets: z.strictObject({
      needed: z.array(z.string()),
      reused: z.array(z.string()),
      /** Of `needed`, the ones whose bytes have arrived. */
      received: z.array(z.string()),
      /** Of `needed`, the ones still to send — what a resumed upload reads. */
      missing: z.array(z.string()),
    }),
  })
  .meta({
    description:
      'Where a staged import has got to: which environments are written, which asset ' +
      'bytes have arrived, and which are still missing. The answer a resumed upload ' +
      'reads to decide what to send.',
  })

/** `ImportWarning`: a restored document the schemas now in force refuse. */
export const importWarningSchema = z
  .strictObject({
    env: z.string(),
    key: z.string(),
    locale: z.string(),
    /**
     * Keyed exactly as a 422's `fields` is — `content.hero.headline` — so the
     * same renderer draws a warning and a refusal.
     */
    errors: z.record(z.string(), z.string()),
  })
  .meta({
    description:
      'One restored document whose newest body does not satisfy the schema now in ' +
      'force for it. The import is not refused over it: a restore puts back what was ' +
      'valid when it was written, and a schema that has moved on since is something ' +
      'for a person to decide about.',
  })

/** `ImportFailure`: one environment whose transaction did not commit. */
export const importFailureSchema = z.strictObject({ env: z.string(), error: z.string() }).meta({
  description:
    'An environment whose transaction was rolled back. The others still committed, ' +
    'and the import stays staged so this one can be retried on its own.',
})

/** `ImportCommitView`: what `POST /import/{importId}/commit` answers. */
export const importCommitViewSchema = z
  .strictObject({
    committed: z.array(z.string()),
    counts: z.strictObject({
      documents: z.number().int().nonnegative(),
      versions: z.number().int().nonnegative(),
      /** Asset rows created. A reused asset is not counted: nothing was written. */
      assets: z.number().int().nonnegative(),
      /** Documents whose publish pointer was restored. */
      published: z.number().int().nonnegative(),
    }),
    warnings: z.array(importWarningSchema),
    /** Present only on a 207, and never empty when it is. */
    failed: z.array(importFailureSchema).optional(),
  })
  .meta({
    description:
      'What the commit wrote, environment by environment. A 207 means at least one ' +
      'environment was rolled back and is named under `failed`; the rest committed ' +
      'and the import is still there to retry with.',
  })
