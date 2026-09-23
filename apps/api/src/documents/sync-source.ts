import { ForbiddenException, HttpException, HttpStatus } from '@nestjs/common'
import type { Actor } from '../auth/actor'
import type { FieldErrors } from '../common/errors/field-error'
import type { Role } from '../projects/roles'
import type { ContentContext } from './context'
import {
  FOLDER_DEFAULTS,
  type EffectiveFolderSettings,
  type FoldersService,
} from './folders.service'
import type { ParsedKey } from './key.util'

/** How a folder's `syncSource` reads in a sentence written for a person. */
const ACTOR_NAMES = { cli: 'the CLI', dashboard: 'the dashboard' } as const

/** `Folder blog/` — or the root, which has no name to give. */
function nameOf(folder: string): string {
  return folder === '' ? 'The project root' : `Folder ${folder}`
}

/** Who is making the change, and what kind of document it is. */
export type SyncSourceSubject = {
  actor: Actor
  /** The membership role of a signed-in person; `null` for an API key. */
  role: Role | null
  /** Whether the document being changed is a folder's own `_index`. */
  isIndex: boolean
}

/**
 * Whether this change is a project owner administering folder policy.
 *
 * `syncSource` lives in an `_index`, so a folder marked `cli` would otherwise
 * make its own policy unchangeable from the dashboard: the only actor allowed
 * to write the document that holds the setting is the one the setting locks the
 * project into. Owners are the people accountable for a project's
 * configuration, and this is the door that stops a mistyped policy from being
 * permanent.
 *
 * Deliberately narrow. It is only owners, only signed in — a CLI key never
 * holds the owner role — and only the `_index` itself: an owner writing ordinary
 * content into a `cli` folder is still writing content the next `quillet push`
 * would overwrite, which is exactly what the policy exists to prevent.
 */
function administersFolders({ actor, role, isIndex }: SyncSourceSubject): boolean {
  return isIndex && actor.kind === 'user' && role === 'owner'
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
 * One function for `PUT`, `DELETE` and publishing, because all three change
 * what the folder serves: a policy that stopped at writes would let the CLI
 * empty a folder it may not edit, or publish a draft into one.
 *
 * The folder named in the message is the document's own, not necessarily the
 * one whose `_index` set the policy — settings are inherited field by field, so
 * there may be several, and the folder the caller was writing into is the one
 * they can act on.
 */
export function assertSyncSource(
  settings: EffectiveFolderSettings,
  subject: SyncSourceSubject,
  folder: string,
): void {
  const refusal = syncSourceRefusal(settings, subject, folder)
  if (refusal) throw new ForbiddenException(refusal)
}

/**
 * The same decision as a value: the reason this actor may not change `folder`,
 * or `null` when they may.
 *
 * Split out from `assertSyncSource` for the batch endpoints, which have to hear
 * about *every* key they may not touch before they refuse — a caller told about
 * one folder at a time would need one round trip per mistake to learn what its
 * push is actually blocked on.
 */
export function syncSourceRefusal(
  settings: EffectiveFolderSettings,
  subject: SyncSourceSubject,
  folder: string,
): string | null {
  const required = settings.syncSource
  if (required === 'any') return null
  if (administersFolders(subject)) return null

  const refused = required === 'dashboard' ? 'key' : 'user'
  if (subject.actor.kind !== refused) return null

  return `${nameOf(folder)} accepts changes only from ${ACTOR_NAMES[required]}.`
}

/**
 * The settings a key inherits, having checked they let this actor change it.
 *
 * Read outside any transaction's session on purpose: `syncSource` is a policy
 * about the folder, and the question is what it says *now*, as committed — the
 * folder's `_index` is not part of the change being made, and a snapshot read
 * would only serve to make a just-saved policy take effect a moment later than
 * the editor who saved it expects.
 */
export async function assertMayWrite(
  folders: FoldersService,
  ctx: ContentContext,
  key: ParsedKey,
): Promise<EffectiveFolderSettings> {
  const effective = await folders.effectiveSettings(
    ctx.project._id,
    ctx.environment._id,
    key.key,
    ctx.project.defaultLocale,
  )
  assertSyncSource(effective, subjectOf(ctx, key), key.folder)
  return effective
}

/**
 * The same check for a whole batch, in two queries rather than two per key.
 *
 * All of them before any of them: publishing is atomic, so a batch with one key
 * the actor may not touch has to be refused before the first pointer moves —
 * and a caller told about the tenth folder only after nine were published would
 * have no way to undo the difference.
 *
 * Answers with the settings it read, so a caller that also needs them — every
 * write does — does not read the same folders twice.
 */
export async function assertMayWriteAll(
  folders: FoldersService,
  ctx: ContentContext,
  keys: ParsedKey[],
): Promise<Map<string, EffectiveFolderSettings>> {
  const { settings, refused } = await checkMayWriteAll(folders, ctx, keys)
  const first = Object.values(refused)[0]
  if (first !== undefined) throw new ForbiddenException(first)
  return settings
}

/** The settings of every key of a batch, and the reason each refusal was one. */
export type BatchWriteCheck = {
  /** Every key's effective settings, refused or not — one read for all of them. */
  settings: Map<string, EffectiveFolderSettings>
  /**
   * The keys this actor may not write, keyed by key, in the order they were
   * given. Empty when the whole batch is allowed.
   */
  refused: FieldErrors
}

/**
 * The policy of a whole batch as data, in the same two queries.
 *
 * The settings come back because the caller needs them anyway: a write reports
 * the `searchable` a document inherited, and re-reading a folder per document
 * inside the transaction would turn a 500-document push into a thousand extra
 * round trips while holding its locks.
 */
export async function checkMayWriteAll(
  folders: FoldersService,
  ctx: ContentContext,
  keys: ParsedKey[],
): Promise<BatchWriteCheck> {
  const settings = await folders.effectiveSettingsFor(
    ctx.project._id,
    ctx.environment._id,
    keys.map((key) => key.key),
    ctx.project.defaultLocale,
  )
  const refused: FieldErrors = {}
  for (const key of keys) {
    const reason = syncSourceRefusal(
      settings.get(key.key) ?? FOLDER_DEFAULTS,
      subjectOf(ctx, key),
      key.folder,
    )
    // The first reason per key: one key named twice in a batch is one refusal.
    if (reason && !(key.key in refused)) refused[key.key] = reason
  }
  return { settings, refused }
}

/** Who the context says is asking, about the kind of document `key` names. */
function subjectOf(ctx: ContentContext, key: ParsedKey): SyncSourceSubject {
  return { actor: ctx.actor, role: ctx.role, isIndex: key.isIndex }
}

/**
 * A 403 that names every entry it refused.
 *
 * `ForbiddenException` carries one message, which is the right shape for one
 * document and the wrong shape for a batch: a CLI told about the first of six
 * folders it may not write would need six pushes to learn what its checkout is
 * actually blocked on, and somebody at the Promote screen six promotions. The
 * body is the `fields` map the dashboard already renders, keyed by document key
 * rather than by form field.
 *
 * `batch_forbidden`, not `forbidden`: two different answers share 403 here — a
 * guard turning the actor away outright, and this one refusing named documents
 * — and a client that has to tell them apart cannot do it by status. One code
 * per envelope is the whole contract.
 *
 * Here rather than in either caller, beside `checkMayWriteAll` whose refusals it
 * carries: a push and a promotion enforce one rule and must answer it with one
 * envelope and one sentence.
 */
export class BatchForbiddenException extends HttpException {
  constructor(fields: FieldErrors, message: string = BATCH_REFUSED) {
    super({ error: 'batch_forbidden', message, fields }, HttpStatus.FORBIDDEN)
  }
}

/** The heading a batch 403 carries, above the per-key reasons. */
export const BATCH_REFUSED = 'Some of these documents are in folders this actor may not change.'
