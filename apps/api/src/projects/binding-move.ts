import { HttpException, HttpStatus } from '@nestjs/common'
import { Types, type Model } from 'mongoose'
import { MAX_USED_BY } from '../common/errors/in-use'
import { parseFolderSettings } from '../documents/folder-settings'
import { INDEX_KEY } from '../documents/key.util'
import { isLakeKey, LAKES_PREFIX } from '../documents/lake-key'
import type { DocumentVersionDocument } from '../documents/schemas/document-version.schema'
import type { DocumentDocument } from '../documents/schemas/document.schema'
import { SCHEMAS_PREFIX } from '../schemas/schema-key'
import type { LocaleReferrer } from './locale-in-use'

/** Every environment the check has to look in, named the way a refusal names it. */
export type EnvironmentRef = { id: Types.ObjectId; key: string }

/**
 * What one binding source says, or `null` where it says nothing.
 *
 * A component row says only that the component is *there* — a schema is
 * locale-less (slice 2 §2.1) and its body is not a binding — so its value is
 * its own key, and so is a data lake's, which may only exist in the default
 * locale (design §16). A folder's `_index` says its `defaultSchema`. Any other
 * json row says its own `schemaName`.
 */
type Binding = string | null

/** The row a binding is read from, and what it would say at each locale. */
type Sighting = { before: Binding; after: Binding }

/**
 * The rows whose binding would change if the project's default locale moved.
 *
 * **Why this exists.** Every binding in this API is read from a row at the
 * project's *default locale*: a key's from its default-locale row
 * (`defaultLocaleBindings`), a folder's from the default-locale `_index`
 * (`effectiveSettingsFor`), a component from `_schemas/<name>`, which may only
 * exist in the default locale at all. So `PATCH /api/v1/projects/{slug}` with a
 * new `defaultLocale` moved every one of them at once, touching no document —
 * and a document bound to nothing has its body stored exactly as it was sent,
 * published that way and delivered that way, which is a `<script>` on the
 * public API in four ordinary calls. The same request also made every component
 * unreadable and every explicitly-bound document unsavable, silently.
 *
 * Six routes to an unbound document were closed one at a time before this one,
 * and each was the same shape: the binding lives somewhere other than the row
 * it governs. Guarding the *move* is what ends the class rather than adding a
 * seventh guard, because it makes the row a binding is read from immovable
 * instead of chasing each thing that can move it.
 *
 * A data lake, `_lakes/<name>`, is read the same way a component is: it may
 * only exist in the default locale (design §16), so a move would strand it in
 * a locale that is no longer the default. It is refused for the same reason.
 *
 * **What is compared.** The binding each source *would supply*, at the old
 * locale against the new one — never the existence of a row. A folder `_index`
 * that names no `defaultSchema` supplies nothing at either locale and is not a
 * change; a key whose row names nothing is not a change either. That is what
 * lets an ordinary project with no components move its default locale freely.
 *
 * **Soft-deleted rows are read for the key's binding** and not for the other
 * two, because that is exactly how the readers themselves treat them:
 * `defaultLocaleBindings` deliberately leaves `deletedAt` out — a binding is a
 * property of the key and the row is soft-deleted so the key can come back —
 * while `defaultSchemasByFolder` and the component readers filter on it.
 *
 * Over-refuses in one direction on purpose: a source that would *gain* a
 * binding is reported too. A folder that starts binding documents at the new
 * locale changes what those bodies are measured against just as much, and
 * "every binding survives" is a rule worth stating in one direction rather than
 * two.
 */
export async function bindingsMovedBy(
  documents: Model<DocumentDocument>,
  versions: Model<DocumentVersionDocument>,
  projectId: Types.ObjectId,
  environments: readonly EnvironmentRef[],
  before: string,
  after: string,
): Promise<LocaleReferrer[]> {
  if (before === after || environments.length === 0) return []

  const rows = await documents
    .find({
      projectId,
      envId: { $in: environments.map((environment) => environment.id) },
      // Only a json document has a body a schema could describe, and only a
      // json row carries a binding.
      type: 'json',
      locale: { $in: [before, after] },
      $or: [
        { key: new RegExp(`^${SCHEMAS_PREFIX}`) },
        { key: new RegExp(`^${LAKES_PREFIX}`) },
        { key: INDEX_KEY },
        { schemaName: { $ne: null } },
      ],
    })
    .select({ envId: 1, key: 1, locale: 1, schemaName: 1, currentVersionId: 1, deletedAt: 1 })
    .lean<
      {
        envId: Types.ObjectId
        key: string
        locale: string
        schemaName?: string | null
        currentVersionId?: Types.ObjectId | null
        deletedAt?: Date | null
      }[]
    >()
    .exec()
  if (rows.length === 0) return []

  // One read for every `_index` body in range, and none at all when the
  // project has no folder settings in either locale.
  const indexVersionIds = rows
    .filter((row) => INDEX_KEY.test(row.key) && (row.deletedAt ?? null) === null)
    .map((row) => row.currentVersionId)
    .filter((id): id is Types.ObjectId => id !== null && id !== undefined)
  const bodies = indexVersionIds.length
    ? await versions
        .find({ _id: { $in: indexVersionIds } })
        .select({ content: 1 })
        .lean<{ _id: Types.ObjectId; content?: unknown }[]>()
        .exec()
    : []
  const contentOf = new Map(bodies.map((body) => [String(body._id), body.content]))

  const bindingOf = (row: (typeof rows)[number]): Binding => {
    const live = (row.deletedAt ?? null) === null
    if (row.key.startsWith(SCHEMAS_PREFIX)) {
      // The component itself, which is read live or not at all.
      return live ? row.key : null
    }
    if (INDEX_KEY.test(row.key)) {
      if (!live) return null
      const content = row.currentVersionId ? contentOf.get(String(row.currentVersionId)) : undefined
      return parseFolderSettings(content).defaultSchema ?? null
    }
    if (isLakeKey(row.key)) {
      // A lake, which may only exist in the default locale: like a component,
      // what it says is that it is *there*, so moving the locale strands it.
      // After the `_index` test, so `_lakes/_index` stays folder settings.
      return live ? row.key : null
    }
    // The key's own binding, soft-deleted or not: see the docblock.
    return row.schemaName ?? null
  }

  const seen = new Map<string, Sighting>()
  const named = new Map<string, LocaleReferrer>()
  const envKeyOf = new Map(
    environments.map((environment) => [String(environment.id), environment.key]),
  )
  for (const row of rows) {
    const at = `${String(row.envId)} ${row.key}`
    const sighting = seen.get(at) ?? { before: null, after: null }
    if (row.locale === before) sighting.before = bindingOf(row)
    else sighting.after = bindingOf(row)
    seen.set(at, sighting)
    named.set(at, { env: envKeyOf.get(String(row.envId)) ?? '', key: row.key })
  }

  return [...seen]
    .filter(([, sighting]) => sighting.before !== sighting.after)
    .map(([at]) => named.get(at) as LocaleReferrer)
    .sort((a, b) => a.env.localeCompare(b.env) || a.key.localeCompare(b.key))
}

/**
 * "Changing the default locale to de-DE would move what 3 documents are bound
 * to." — the count, and the reason, in one line.
 */
export function defaultLocaleMoveMessage(after: string, moved: number): string {
  const rows = `${moved} ${moved === 1 ? 'document' : 'documents'}`
  return (
    `Changing the default locale to ${after} would move what ${rows} are bound to: ` +
    'a component, a folder default and a key binding are all read from the row at the ' +
    'default locale. Nothing was changed.'
  )
}

/**
 * A project update refused because moving the default locale would move a
 * binding with it.
 *
 * The same envelope as `LocaleInUseException`, and a 409 for the same reason it
 * is: the request is exactly what the caller meant and the state of the content
 * is what says no. `usedBy` names the rows a binding is *read from* — a
 * component, a folder's `_index`, a key's default-locale row — because those
 * are the rows that would have to move, which is the only thing the caller can
 * act on.
 */
export class DefaultLocaleInUseException extends HttpException {
  constructor(after: string, moved: LocaleReferrer[]) {
    super(
      {
        error: 'in_use' as const,
        message: defaultLocaleMoveMessage(after, moved.length),
        usedBy: moved.slice(0, MAX_USED_BY),
      },
      HttpStatus.CONFLICT,
    )
  }
}
