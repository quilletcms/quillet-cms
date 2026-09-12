import type { EnvironmentDocument } from './schemas/environment.schema'

/** Everything a client may see of an environment, and nothing else. */
export type EnvironmentView = {
  id: string
  key: string
  name: string
  isDefault: boolean
  createdAt: Date
}

/** Field by field, so no Mongo internal can reach a response by accident. */
export function toEnvironmentView(environment: EnvironmentDocument): EnvironmentView {
  return {
    id: environment._id.toString(),
    key: environment.key,
    name: environment.name,
    isDefault: environment.isDefault,
    createdAt: environment.createdAt,
  }
}

/** What an environment holds, for a client to name before asking whether to delete it. */
export type EnvironmentCounts = {
  /** Live documents: every key in every locale, deleted ones excluded. */
  documents: number
  /** Keys bound to this environment that still authenticate. */
  keys: number
}

export type EnvironmentDetailView = EnvironmentView & EnvironmentCounts

/** What a deletion removed. `documents` counts every row, soft-deleted ones included. */
export type DeletedCounts = { documents: number; versions: number; keys: number }

export type EnvironmentDeletion = { deleted: DeletedCounts }

export function toEnvironmentDetailView(
  environment: EnvironmentDocument,
  counts: EnvironmentCounts,
): EnvironmentDetailView {
  return { ...toEnvironmentView(environment), ...counts }
}
