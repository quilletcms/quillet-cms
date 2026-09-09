import { ForbiddenException } from '@nestjs/common'
import type { Actor } from '../auth/actor'
import type { EffectiveFolderSettings } from './folders.service'

/** How a folder's `syncSource` reads in a sentence written for a person. */
const ACTOR_NAMES = { cli: 'the CLI', dashboard: 'the dashboard' } as const

/** `Folder blog/` — or the root, which has no name to give. */
function nameOf(folder: string): string {
  return folder === '' ? 'The project root' : `Folder ${folder}`
}

/**
 * Enforces a folder's `syncSource` against the actor making the change.
 *
 * A folder marked `cli` is content that lives in a git repository: letting the
 * dashboard edit it would produce changes the next `quillet push` silently
 * overwrites, and the editor would have no way to know. A folder marked
 * `dashboard` is the opposite promise — content people edit in the UI, which a
 * CI job pushing a stale checkout must not be able to revert.
 *
 * One function for both `PUT` and `DELETE`, because a delete is a change like
 * any other: a policy that stopped at writes would let the CLI empty a folder
 * it may not edit.
 *
 * The folder named in the message is the document's own, not necessarily the
 * one whose `_index` set the policy — settings are inherited field by field, so
 * there may be several, and the folder the caller was writing into is the one
 * they can act on.
 */
export function assertSyncSource(
  settings: EffectiveFolderSettings,
  actor: Actor,
  folder: string,
): void {
  const required = settings.syncSource
  if (required === 'any') return

  const refused = required === 'dashboard' ? 'key' : 'user'
  if (actor.kind !== refused) return

  throw new ForbiddenException(
    `${nameOf(folder)} accepts changes only from ${ACTOR_NAMES[required]}.`,
  )
}
