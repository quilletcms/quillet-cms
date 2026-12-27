import type { AccessGroup, AccessLimitRow } from '../projects/schemas/project.schema'

/** One access group. Keys and limits name it; `id` is for a client that has to tell two apart over a rename. */
export type AccessGroupView = { id: string; name: string; createdAt: Date }

/** One limit, with its groups by name. An empty `groups` is read by no delivery key. */
export type AccessLimitView = {
  kind: 'folder' | 'lake'
  path: string
  groups: string[]
  updatedAt: Date
  updatedBy: string
}

/** A project's access groups and the limits that name them. */
export type AccessView = { groups: AccessGroupView[]; limits: AccessLimitView[] }

export function toAccessGroupView(group: AccessGroup): AccessGroupView {
  return { id: group._id.toString(), name: group.name, createdAt: group.createdAt }
}

/**
 * The project's access, groups by name and limits by kind then path.
 *
 * Built field by field from what the row holds, `[]` for a field a row written
 * before access groups does not have. A group id no group carries — which no
 * write leaves behind — is left out rather than shown as an id.
 */
export function toAccessView(project: {
  accessGroups?: readonly AccessGroup[]
  accessLimits?: readonly AccessLimitRow[]
}): AccessView {
  const groups = [...(project.accessGroups ?? [])].sort((a, b) => byCodeUnit(a.name, b.name))
  const names = new Map(groups.map((group) => [group._id.toString(), group.name]))
  const limits = [...(project.accessLimits ?? [])]
    .sort((a, b) => byCodeUnit(a.kind, b.kind) || byCodeUnit(a.path, b.path))
    .map((limit): AccessLimitView => ({
      kind: limit.kind,
      path: limit.path,
      groups: limit.groupIds
        .map((id) => names.get(id.toString()))
        .filter((name): name is string => name !== undefined),
      updatedAt: limit.updatedAt,
      updatedBy: limit.updatedBy,
    }))
  return { groups: groups.map(toAccessGroupView), limits }
}

/** The same order on every machine, whatever its locale. */
function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}
