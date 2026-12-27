import { createHash } from 'node:crypto'

/**
 * The rules of access groups, as plain functions over plain values.
 *
 * Content is public — every delivery key of the environment reads it — unless
 * a limit names it. A limit is on a folder or on a data lake and lists the
 * groups whose keys may read it; a delivery key belongs to at most one group.
 * Nothing here reads the database or knows about Nest, so the management API
 * that stores limits and the delivery API that honours them share one copy of
 * each rule, and every rule can be tested with a literal.
 *
 * Group ids are strings here. The stored rows hold `ObjectId`s, and
 * `limitsOf` is where they are read across.
 */

/** One limit, as the rules read it. */
export type AccessLimit = { kind: 'folder' | 'lake'; path: string; groupIds: readonly string[] }

/** A group's name: lowercase letters, digits and dashes, starting with either; at most 64. */
export const GROUP_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/

/** How many access groups a project may hold. */
export const MAX_GROUPS = 50

/** How many limits a project may hold, folders and lakes together. */
export const MAX_LIMITS = 200

/** The sentence a limit inside or above another folder limit is refused with. */
export const limitsCannotNest = (other: string): string =>
  `"${other}" is already limited. Limits cannot be nested; change that one instead.`

/**
 * The limits stored on a project row.
 *
 * `[]` for a row written before access groups existed, which has no
 * `accessLimits` at all: such a project limits nothing, so every key reads
 * everything, exactly as it did. Read defensively, field by field, because the
 * argument is whatever the row holds.
 */
export function limitsOf(project: { accessLimits?: readonly unknown[] }): AccessLimit[] {
  const stored = project.accessLimits ?? []
  const limits: AccessLimit[] = []
  for (const entry of stored) {
    if (!entry || typeof entry !== 'object') continue
    const { kind, path, groupIds } = entry as { kind?: unknown; path?: unknown; groupIds?: unknown }
    if ((kind !== 'folder' && kind !== 'lake') || typeof path !== 'string') continue
    limits.push({
      kind,
      path,
      groupIds: Array.isArray(groupIds) ? groupIds.map((id) => String(id)) : [],
    })
  }
  return limits
}

/**
 * Whether `key` lies in one of `folders`, each slash-terminated.
 *
 * Whole folders only: `emails/welcome` is not under `email/`, and neither is
 * the document `email`, which sits beside the folder rather than in it. A
 * folder is under itself.
 */
export function underAny(key: string, folders: readonly string[]): boolean {
  return folders.some((folder) => key.startsWith(folder))
}

/**
 * The limited folders a key in `groupId` may not read, sorted.
 *
 * A key with no group reads no limited folder, and a limit that names no group
 * is read by no key: losing its last group never makes a limit public.
 */
export function deniedFolders(limits: readonly AccessLimit[], groupId: string | null): string[] {
  return limits
    .filter((limit) => limit.kind === 'folder' && !opens(limit, groupId))
    .map((limit) => limit.path)
    .sort()
}

/** Whether a key in `groupId` may read the lake called `name`. A lake is served whole or not at all. */
export function lakeReadable(
  limits: readonly AccessLimit[],
  name: string,
  groupId: string | null,
): boolean {
  const limit = limits.find((one) => one.kind === 'lake' && one.path === name)
  return !limit || opens(limit, groupId)
}

/*
 * Whether an answer is shaped by a limit: it can hold content a limit protects,
 * so a shared cache may not keep it. Only a limit a key in `groupId` may read
 * counts. An answer to a key outside a limit holds nothing that limit protects,
 * and carries exactly the header a project with no limits sends, so its header
 * cannot tell a limited folder from an empty one. A key with no group, and a
 * limit that names no group, therefore never shape an answer.
 */

/**
 * Whether the answer for the document `key` is shaped by a limit: the key lies
 * in a limited folder a key in `groupId` may read.
 *
 * A public document that inlines a limited one is not shaped: whoever may read
 * it reads it whole.
 */
export function limitShapesDocument(
  limits: readonly AccessLimit[],
  key: string,
  groupId: string | null,
): boolean {
  return limits.some(
    (limit) => limit.kind === 'folder' && key.startsWith(limit.path) && opens(limit, groupId),
  )
}

/**
 * Whether the answer for the lake `name` is shaped by a limit: the lake has one
 * of its own, which a key in `groupId` may read.
 */
export function limitShapesLake(
  limits: readonly AccessLimit[],
  name: string,
  groupId: string | null,
): boolean {
  return limits.some(
    (limit) => limit.kind === 'lake' && limit.path === name && opens(limit, groupId),
  )
}

/**
 * Whether a listing or a search under `prefix` is shaped by a limit: the
 * prefix lies in or above a limited folder a key in `groupId` may read. `''`
 * lies above every folder, so with no prefix that is whenever a folder limit
 * names the key's group.
 */
export function limitShapesListing(
  limits: readonly AccessLimit[],
  prefix: string,
  groupId: string | null,
): boolean {
  return limits.some(
    (limit) =>
      limit.kind === 'folder' &&
      (prefix.startsWith(limit.path) || limit.path.startsWith(prefix)) &&
      opens(limit, groupId),
  )
}

/**
 * A short, stable name for a set of denied folders: `-` for none, otherwise 16
 * hex characters of the SHA-256 of the sorted folders joined by newlines.
 *
 * What lets two keys that are denied the same folders share a cached answer,
 * and keys denied different ones never share one. The order the set arrives in
 * makes no difference.
 */
export function accessFingerprint(denied: readonly string[]): string {
  if (denied.length === 0) return '-'
  return createHash('sha256')
    .update([...denied].sort().join('\n'))
    .digest('hex')
    .slice(0, 16)
}

/**
 * Why `folder` cannot be limited, or `null` when it can.
 *
 * A folder limit inside or above another would leave two answers for the
 * documents both cover, so it is refused and names the one already there.
 * Changing the limit a folder already has is not nesting.
 */
export function nestingProblem(limits: readonly AccessLimit[], folder: string): string | null {
  const other = limits.find(
    (limit) =>
      limit.kind === 'folder' &&
      limit.path !== folder &&
      (folder.startsWith(limit.path) || limit.path.startsWith(folder)),
  )
  return other ? limitsCannotNest(other.path) : null
}

function opens(limit: AccessLimit, groupId: string | null): boolean {
  return groupId !== null && limit.groupIds.includes(groupId)
}
