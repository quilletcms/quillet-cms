import type { EnvironmentDocument } from './schemas/environment.schema'

/** Everything a client may see of an environment, and nothing else. */
export type EnvironmentView = {
  id: string
  key: string
  name: string
  isDefault: boolean
  /** Where this environment's drafts are previewed, or `null` (§3). */
  previewUrl: string | null
  createdAt: Date
}

/** Field by field, so no Mongo internal can reach a response by accident. */
export function toEnvironmentView(environment: EnvironmentDocument): EnvironmentView {
  return {
    id: environment._id.toString(),
    key: environment.key,
    name: environment.name,
    isDefault: environment.isDefault,
    previewUrl: environment.previewUrl ?? null,
    createdAt: environment.createdAt,
  }
}

/** What an environment holds, for a client to name before asking whether to delete it. */
export type EnvironmentCounts = {
  /**
   * Live documents: every key in every locale, minus the deleted ones and the
   * folder `_index` rows the management listing does not call documents
   * either.
   */
  documents: number
  /** Keys bound to this environment that have not been revoked. */
  keys: number
}

export type EnvironmentDetailView = EnvironmentView & EnvironmentCounts

/**
 * What a deletion removed. `documents` counts every row — soft-deleted ones
 * and folder `_index` metadata included — so it can exceed `EnvironmentCounts`.
 */
export type DeletedCounts = {
  documents: number
  versions: number
  keys: number
  /**
   * Promotion and clone records written **into** this environment (R11). A
   * record of a promotion *out of* it is kept: `fromKey` is a string, so it
   * still answers "from staging" once staging is gone.
   */
  promotions: number
}

export type EnvironmentDeletion = { deleted: DeletedCounts }

export function toEnvironmentDetailView(
  environment: EnvironmentDocument,
  counts: EnvironmentCounts,
): EnvironmentDetailView {
  return { ...toEnvironmentView(environment), ...counts }
}
