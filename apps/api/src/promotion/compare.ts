import { isIndexKey, isLakeKey, SCHEMAS_PREFIX } from './key-shapes'
import type { SyncScope } from '../sync/inputs'
import { underAnyPrefix } from '../sync/inputs'

/**
 * What one side holds for one `key@locale`, as the compare reads it.
 *
 * Everything the report shows and nothing else: the body is not here, because
 * a compare of three thousand documents that carried bodies would be a
 * migration rather than a page. `refs` is the *stored* array, which is wider
 * than the `$ref` walk — it holds the link paths too (R14) — and that is
 * exactly why `missingRefs` is computed from it.
 */
export type HeadFacts = {
  key: string
  locale: string
  type: string
  title: string | null
  order: number
  tags: string[]
  /** `null` means "inherit from the folder"; it is a value, not an absence. */
  searchable: boolean | null
  /** The row's own `schema`, `null` when it inherits. */
  schemaName: string | null
  refs: string[]
  version: number
  hash: string
}

/** The four answers a compare can give about one `key@locale` (§4.3). */
export const COMPARE_STATUSES = ['added', 'changed', 'unchanged', 'removed'] as const
export type CompareStatus = (typeof COMPARE_STATUSES)[number]

/**
 * Which way one `key@locale` stands, by the table of §4.3.
 *
 * Pure and dependency-free on purpose, exactly as `sync/classify.ts` is: it is
 * the rule that decides what a promotion will overwrite, and it has to be
 * readable and testable without a database.
 *
 * The hash decides, never the version number: `contentHash` is canonical over
 * the body, so two environments holding the same body under different key
 * orders compare `unchanged`, and the answer never depends on which
 * environment the body was typed in. Metadata is deliberately not part of it —
 * see `metadataDiffers`, which is the one thing the body hash cannot see.
 */
export function classifyHead(source: HeadFacts | null, target: HeadFacts | null): CompareStatus {
  if (source === null && target === null) {
    // Unreachable: a `key@locale` reaches here only because one side holds it.
    throw new Error('Nothing to compare: neither environment holds this document.')
  }
  if (source === null) return 'removed'
  if (target === null) return 'added'
  return source.hash === target.hash ? 'unchanged' : 'changed'
}

/**
 * Whether two heads with the same body disagree about anything else (§4.2).
 *
 * `title`, `order`, `tags`, `searchable` and `schema` — the five fields a
 * promotion copies beside the body. `tags` compares as a set, because the
 * array's order is whatever the caller last sent and nobody should be asked to
 * act on it.
 *
 * `false` against `null`, because an `added` or a `removed` row has nothing on
 * the other side to differ from and the dashboard would have nothing to draw.
 */
export function metadataDiffers(source: HeadFacts | null, target: HeadFacts | null): boolean {
  if (source === null || target === null) return false
  return (
    source.title !== target.title ||
    source.order !== target.order ||
    source.searchable !== target.searchable ||
    source.schemaName !== target.schemaName ||
    !sameSet(source.tags, target.tags)
  )
}

function sameSet(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false
  const seen = new Set(left)
  return right.every((value) => seen.has(value))
}

/** One position in the report: the last `(key, locale)` a page handed out. */
export type ComparePosition = { key: string; locale: string }

/**
 * The separator inside a cursor.
 *
 * `\u0000` because `parseKey` refuses it in a key and `resolveLocale` refuses
 * it in a locale, so it cannot occur in either half — which is what makes the
 * split unambiguous for a key holding a colon, an `@` or a slash.
 */
const CURSOR_SEPARATOR = '\u0000'

/**
 * A position, as an opaque string (§4.2).
 *
 * Opaque rather than `key@locale` spelled out, because the moment a client can
 * build one it will, and then the encoding is a contract. `base64url`, so it
 * survives a query string without escaping.
 */
export function encodeCursor(position: ComparePosition): string {
  return Buffer.from(`${position.key}${CURSOR_SEPARATOR}${position.locale}`, 'utf8').toString(
    'base64url',
  )
}

/**
 * The position a cursor names, or `null` for one this API did not issue.
 *
 * `null` rather than a throw: the caller turns it into the 422 of §4.1 with the
 * sentence that tells somebody what to do about it — `Start again from the
 * first page.` — and a decoder that threw would put that sentence in two places.
 */
export function decodeCursor(raw: string): ComparePosition | null {
  if (raw === '') return null
  let decoded: string
  try {
    decoded = Buffer.from(raw, 'base64url').toString('utf8')
  } catch {
    return null
  }
  const at = decoded.indexOf(CURSOR_SEPARATOR)
  if (at <= 0 || at === decoded.length - 1) return null
  return { key: decoded.slice(0, at), locale: decoded.slice(at + 1) }
}

/**
 * The references a promoted body names that the target could not answer (§4.2).
 *
 * "Could not answer" is two questions: the key is not live in the target, and
 * it is not under any prefix of this compare's scope — because a reference
 * inside the scope is one the person can promote in the same call, which is
 * what the dashboard's "Add to scope" exists to make true.
 *
 * Computed from the row's stored `refs[]`, which holds the `$ref` walk *and*
 * the schema's declared link paths (R14): computing it from `collectReferences`
 * alone would silently under-report every link.
 */
export function missingRefsOf(
  refs: string[],
  liveInTarget: ReadonlySet<string>,
  scope: SyncScope[],
): string[] {
  const missing = refs.filter((ref) => !liveInTarget.has(ref) && !underAnyPrefix(scope, ref))
  return [...new Set(missing)].sort()
}

/** The least a promotion entry has to be to be ordered. */
export type OrderableEntry = { key: string; locale: string }

/**
 * The order the writes of one promotion are applied in (§5.2 step 5).
 *
 * Every `_index` first, then every `_schemas/` document, then everything else,
 * then every data lake, and within each bucket every key's own locales stay
 * together, the default locale before the locales that fall back to it.
 *
 * The first hoist is the push's own: a folder's `defaultSchema` and the
 * documents under it arrive together, and a push that *removes* a default and
 * rewrites the documents beneath it would otherwise be refused by a schema it
 * has just taken away. The second is new and one step further out: a schema and
 * the documents bound to it are promoted in one call, and a document has to be
 * measured against the schema this call is establishing. The last is the same
 * idea turned round: a lake names the copies it holds, so it lands after every
 * copy the same promotion carries, and nothing reads a lake whose copies are
 * still on their way (design §10). `_lakes/_index` is folder settings, not a
 * lake, and stays with the other `_index` documents.
 *
 * The locale half is the same rule as the push's: a translation is measured
 * against this locale's fields over the default locale's, and that read happens
 * in the session — so arrival order would otherwise decide whether a `de` page
 * merged over the `en` this promotion is establishing or the one it started
 * from. A flat "every default-locale entry, then every other locale" within a
 * bucket is not enough on its own — it would let one key's default-locale entry
 * separate another key's own locales, which is not a write order at all, so a
 * key's entries are grouped and ordered together, and only the groups are
 * ordered default-locale-first.
 *
 * Stable throughout: a key's group is positioned by its earliest entry — the
 * default-locale one if it sent one, else its first entry in request order —
 * and two keys that tie keep the order they arrived in.
 */
export function promotionOrder<T extends OrderableEntry>(entries: T[], defaultLocale: string): T[] {
  const indexes = entries.filter((entry) => isIndexKey(entry.key))
  const schemas = entries.filter((entry) => !isIndexKey(entry.key) && isSchemaKey(entry.key))
  const lakes = entries.filter((entry) => !isIndexKey(entry.key) && isLakeKey(entry.key))
  const rest = entries.filter(
    (entry) => !isIndexKey(entry.key) && !isSchemaKey(entry.key) && !isLakeKey(entry.key),
  )
  return [
    ...groupedByKey(indexes, defaultLocale),
    ...groupedByKey(schemas, defaultLocale),
    ...groupedByKey(rest, defaultLocale),
    ...groupedByKey(lakes, defaultLocale),
  ]
}

/**
 * One bucket's entries, grouped by key and each group's locales ordered
 * default-first — the shape `promotionOrder`'s docblock spells out.
 *
 * A key's position among the other keys of this bucket is set by its
 * *default-locale* entry when it sent one, so that group ends up where the
 * default-locale pass alone would have put it; a key with no default-locale
 * entry here is positioned by its first entry in request order instead.
 */
function groupedByKey<T extends OrderableEntry>(group: T[], defaultLocale: string): T[] {
  const byKey = new Map<string, T[]>()
  for (const entry of group) {
    const forKey = byKey.get(entry.key)
    if (forKey) forKey.push(entry)
    else byKey.set(entry.key, [entry])
  }
  const keyOrder: string[] = []
  const placed = new Set<string>()
  for (const entry of group) {
    if (entry.locale === defaultLocale && !placed.has(entry.key)) {
      placed.add(entry.key)
      keyOrder.push(entry.key)
    }
  }
  for (const entry of group) {
    if (!placed.has(entry.key)) {
      placed.add(entry.key)
      keyOrder.push(entry.key)
    }
  }
  return keyOrder.flatMap((key) => {
    const forKey = byKey.get(key)!
    return [
      ...forKey.filter((entry) => entry.locale === defaultLocale),
      ...forKey.filter((entry) => entry.locale !== defaultLocale),
    ]
  })
}

/** Whether a key is a schema document — the `_schemas/` prefix, nothing else. */
function isSchemaKey(key: string): boolean {
  return key.startsWith(SCHEMAS_PREFIX)
}
