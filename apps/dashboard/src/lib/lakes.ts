import type { LakeField } from '@/api/hooks/lakes'
import { copy } from './copy'

/**
 * A data lake as the dashboard handles it: the document `_lakes/<name>`, whose
 * body maps paths to `{ "$ref": "<copy key>" }` (design §5.1, amendment §3).
 *
 * A field's name is a path: dot-separated segments such as
 * `errors.card-declined`, delivered as nested objects. A path is a copy or a
 * group of deeper paths, never both. A lake saved on 1.4.0, whose names are
 * one-segment identifiers, is a lake of one-segment paths and reads as before.
 *
 * The rules are the API's `lakeShapeErrors` (`apps/api/src/documents/lake-rules.ts`),
 * spelled a second time for the reason `key.ts` spells the key grammar twice:
 * a cell that has to save before it can say "no" makes the person wait for a
 * round trip to learn they typed a slash.
 */

export const MAX_LAKE_FIELDS = 10_000

/** One segment of a path: what sits between its dots. */
export const LAKE_PATH_SEGMENT = /^[A-Za-z0-9_-]+$/

/** `LAKE_PATH_SEGMENT`s joined by single dots: no empty segment, none outside the grammar. */
const SEGMENT = LAKE_PATH_SEGMENT.source.slice(1, -1)
const LAKE_PATH = new RegExp(`^${SEGMENT}(?:\\.${SEGMENT})*$`)

/** The most segments one path may have. */
export const MAX_LAKE_PATH_DEPTH = 8

/** The longest a path may be, dots included. */
export const MAX_LAKE_PATH_LENGTH = 256

/**
 * The one segment the grammar allows that cannot be part of a path: an object
 * built by assignment would set its prototype instead of adding a field, so
 * the API refuses it and the dashboard never reads one back.
 */
const RESERVED_FIELD = '__proto__'

/** One field of a lake: its name, and the key of the copy it points at. */
export interface LakeEntry {
  name: string
  key: string
}

/**
 * What is wrong with `path` on its own, as typed, or `null`.
 *
 * After the empty check, in the API's `lakePathError` order: a bad segment,
 * a `__proto__` segment, too deep, too long. Nothing about the other rows —
 * that is `pathProblems`.
 */
export function pathGrammarProblem(path: string): string | null {
  if (path === '') return copy.lakes.pathEmpty
  // One pass over the whole path rather than a split and a test per segment:
  // this runs for every row on every keystroke, and a lake holds 10 000.
  if (!LAKE_PATH.test(path)) return copy.lakes.pathSegment
  if (`.${path}.`.includes(`.${RESERVED_FIELD}.`)) return copy.lakes.pathReserved
  if (depthOf(path) > MAX_LAKE_PATH_DEPTH) return copy.lakes.pathDeep(MAX_LAKE_PATH_DEPTH)
  if (path.length > MAX_LAKE_PATH_LENGTH) return copy.lakes.pathLong(MAX_LAKE_PATH_LENGTH)
  return null
}

/** Whether `path` can name a field of a lake. */
export function isLakePath(path: string): boolean {
  return pathGrammarProblem(path) === null
}

/** How many segments `path` has. */
function depthOf(path: string): number {
  let depth = 1
  for (let at = path.indexOf('.'); at !== -1; at = path.indexOf('.', at + 1)) depth++
  return depth
}

/** The proper prefixes of `path`, longest first: `a.b.c` → `a.b`, `a`. */
function prefixesOf(path: string): string[] {
  const prefixes: string[] = []
  for (let at = path.lastIndexOf('.'); at > 0; at = path.lastIndexOf('.', at - 1)) {
    prefixes.push(path.slice(0, at))
  }
  return prefixes
}

/**
 * What is wrong with each of `paths` as the fields of one lake: one entry per
 * index, `null` where nothing is.
 *
 * Per path the first that applies wins: the grammar, then taken (the exact
 * path more than once, case-sensitively), then inside a copy (naming the
 * nearest), then has copies inside it (naming the first by `comparePaths`).
 * Only a path the grammar accepts takes part in a clash. `Map` and `Set`
 * rather than object lookups, so `constructor` is an ordinary name.
 */
export function pathProblems(paths: readonly string[]): (string | null)[] {
  const grammar = paths.map(pathGrammarProblem)
  const counts = new Map<string, number>()
  paths.forEach((path, i) => {
    if (grammar[i] === null) counts.set(path, (counts.get(path) ?? 0) + 1)
  })
  // Each path's prefixes, worked out once; and each copy that is also a
  // group, with the first path inside it. Only such a copy is ever named, so
  // a lake without a clash makes no comparison at all — which is what keeps
  // this linear enough to run on every keystroke at 10 000 rows.
  const prefixes = new Map<string, string[]>()
  const firstInside = new Map<string, string>()
  for (const path of counts.keys()) {
    const own = prefixesOf(path)
    prefixes.set(path, own)
    for (const prefix of own) {
      if (!counts.has(prefix)) continue
      const current = firstInside.get(prefix)
      if (current === undefined || comparePaths(path, current) < 0) firstInside.set(prefix, path)
    }
  }
  return paths.map((path, i) => {
    if (grammar[i] !== null) return grammar[i]
    if ((counts.get(path) ?? 0) > 1) return copy.lakes.pathTaken
    const copyAbove = prefixes.get(path)?.find((prefix) => counts.has(prefix))
    if (copyAbove !== undefined) return copy.lakes.pathInsideCopy(copyAbove)
    const inner = firstInside.get(path)
    if (inner !== undefined) return copy.lakes.pathHasCopies(inner)
    return null
  })
}

const segmentCollator = new Intl.Collator('en', { numeric: true })

/**
 * The order a lake's rows are drawn in: segment by segment, so a group's rows
 * sit together, numbers by value (`item-2` before `item-10`), and a path
 * before the paths it is a prefix of. A collator tie falls back to code
 * points, so the order is total.
 */
export function comparePaths(a: string, b: string): number {
  return compareSegments(a.split('.'), b.split('.'))
}

/** `comparePaths` on paths already split at their dots. */
function compareSegments(left: readonly string[], right: readonly string[]): number {
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    if (left[i] === right[i]) continue
    const order = segmentCollator.compare(left[i], right[i])
    if (order !== 0) return order
    return left[i] < right[i] ? -1 : 1
  }
  return left.length - right.length
}

/**
 * `rows` in the order the field table draws them: by `comparePaths`, rows
 * with one path in the order they were given. A new array; `rows` is left in
 * stored order, which is the order a save sends.
 *
 * `held` is the row whose path is being typed: it sorts by `held.name`, the
 * path it had before the edit began, so it stays where it was until the edit
 * is committed rather than jumping on every keystroke.
 */
export function sortByPath<T extends { id: string; name: string }>(
  rows: readonly T[],
  held?: { id: string; name: string } | null,
): T[] {
  return rows
    .map((row, index) => ({
      row,
      index,
      // Split once per row, not once per comparison.
      segments: (row.id === held?.id ? held.name : row.name).split('.'),
    }))
    .sort((a, b) => compareSegments(a.segments, b.segments) || a.index - b.index)
    .map(({ row }) => row)
}

/**
 * `sortByPath` that remembers its last answer, for the field table, which
 * asks again on every keystroke.
 *
 * While a path is typed, every row is where it was in stored order and sorts
 * by the path it sorted by before — the held one by the path it had — so the
 * order cannot have changed: it is reused, and only the rows are read through
 * it again, which is linear where a sort of 10 000 paths is not. Anything
 * else (a row added, removed or renamed without being held, the hold let go)
 * sorts afresh.
 */
export function pathSorter<T extends { id: string; name: string }>(): (
  rows: readonly T[],
  held?: { id: string; name: string } | null,
) => T[] {
  let lastIds: string[] = []
  let lastPaths: string[] = []
  let order: number[] = []
  return (rows, held) => {
    const ids = rows.map((row) => row.id)
    const paths = rows.map((row) => (row.id === held?.id ? held.name : row.name))
    const same =
      ids.length === lastIds.length &&
      ids.every((id, i) => id === lastIds[i] && paths[i] === lastPaths[i])
    if (!same) {
      order = sortByPath(paths.map((name, index) => ({ id: ids[index], name, index }))).map(
        ({ index }) => index,
      )
      lastIds = ids
      lastPaths = paths
    }
    return order.map((index) => rows[index])
  }
}

/** `{ "$ref": "<key>" }` and nothing else — the API's `isReference`. */
function isReference(value: unknown): value is { $ref: string } {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const keys = Object.keys(value)
  return (
    keys.length === 1 && keys[0] === '$ref' && typeof (value as { $ref: unknown }).$ref === 'string'
  )
}

/**
 * A stored body's fields, in stored order, without ever throwing.
 *
 * Tolerant in the way the API's `readLakeFields` is (§16.2): an entry whose
 * name is not a path or whose value is not a bare reference has no key to
 * show, so it is dropped rather than drawn as a broken row. A field inside
 * another field is dropped and the outer one kept, whatever the body order,
 * so what is read never holds a path that is both a copy and a group. Own
 * properties only, through `Object.entries`, so a `__proto__` that
 * `JSON.parse` made a real field is read as the name it is — and then dropped
 * by the same rule.
 */
export function readLakeBody(content: unknown): LakeEntry[] {
  if (content === null || typeof content !== 'object' || Array.isArray(content)) return []
  const candidates: LakeEntry[] = []
  for (const [name, value] of Object.entries(content).slice(0, MAX_LAKE_FIELDS)) {
    if (!isLakePath(name) || !isReference(value)) continue
    candidates.push({ name, key: value.$ref })
  }
  const paths = new Set(candidates.map((entry) => entry.name))
  return candidates.filter((entry) => !prefixesOf(entry.name).some((prefix) => paths.has(prefix)))
}

/**
 * The body a save sends, in the entries' order.
 *
 * `Object.fromEntries` rather than assignment: it defines each property, so a
 * name can never be written through the prototype — a `__proto__` the person
 * somehow typed reaches the API as the field it is and is refused there, rather
 * than vanishing on the way.
 */
export function writeLakeBody(entries: readonly LakeEntry[]): Record<string, { $ref: string }> {
  return Object.fromEntries(entries.map(({ name, key }) => [name, { $ref: key }]))
}

/**
 * A path for the copy at `key`, from the key itself (spec §6.2), suffixed
 * `-2`, `-3`, … on its last segment while `taken` has it.
 *
 * The key's segments become the path's, without a leading `_singletons`; a
 * `.` inside a segment becomes `-`, since a key segment has no other
 * character the path grammar refuses. Past 8 levels the rest is folded into
 * the eighth with `-`; past 256 characters the last segment alone is used, cut
 * to 256. The suffix is fitted inside the 256, so every suggestion is a path
 * `pathGrammarProblem` accepts. Only an exact path is taken: a suggestion that
 * meets another row leaf-with-group is that row's problem to show, not renamed.
 */
export function suggestFieldPath(key: string, taken: ReadonlySet<string>): string {
  let segments = key.split('/')
  if (segments[0] === '_singletons') segments.shift()
  segments = segments.map((segment) => segment.replaceAll('.', '-'))
  if (segments.length > MAX_LAKE_PATH_DEPTH) {
    segments = [
      ...segments.slice(0, MAX_LAKE_PATH_DEPTH - 1),
      segments.slice(MAX_LAKE_PATH_DEPTH - 1).join('-'),
    ]
  }
  let path = segments.join('.')
  if (path.length > MAX_LAKE_PATH_LENGTH) {
    path = (segments.at(-1) ?? '').slice(0, MAX_LAKE_PATH_LENGTH)
  }
  const base = path
  const head = base.slice(0, base.lastIndexOf('.') + 1)
  const last = base.slice(head.length)
  for (let n = 2; taken.has(path); n++) {
    const suffix = `-${n}`
    // With no room left for even one character of the last segment beside
    // its groups, the last segment alone carries the suffix, as it does when
    // the whole path is too long.
    const room = MAX_LAKE_PATH_LENGTH - head.length - suffix.length
    path =
      room >= 1
        ? head + last.slice(0, room) + suffix
        : last.slice(0, MAX_LAKE_PATH_LENGTH - suffix.length) + suffix
  }
  return path
}

/** What delivery would serve one locale of a copy (§7). */
export type LocaleState = 'published' | 'draft' | 'inherited' | 'missing'

/** The mark a translation is drawn with — always beside a text label, never alone. */
export const LOCALE_STATE_MARK: Record<LocaleState, string> = {
  published: '✓',
  inherited: '↩',
  draft: '✎',
  missing: '✗',
}

/** The words for a mark, for whoever cannot see it. */
export function localeStateLabel(
  state: LocaleState,
  locale: string,
  defaultLocale: string,
): string {
  if (state === 'inherited') return copy.lakes.localeState.inherited(locale, defaultLocale)
  return copy.lakes.localeState[state](locale)
}

/**
 * Whether the value delivery serves for `locale` is the default locale's.
 *
 * `inherited` always is. A `draft` is too when the default locale has a
 * published version, because a translation with nothing published of its own
 * is served that one. The default locale has nothing to fall back to.
 */
export function servedFromDefault(
  state: LocaleState | undefined,
  defaultPublished: boolean,
  locale: string,
  defaultLocale: string,
): boolean {
  if (locale === defaultLocale) return false
  return state === 'inherited' || (state === 'draft' && defaultPublished)
}

/**
 * Whose version delivery serves for a field in `locale`: `own` for the
 * locale's published one, `default` for the default locale's standing in, and
 * `null` when it would serve `null`.
 *
 * Decided from the states alone, for every type of copy: a json copy has no
 * preview to stand for "something is published", so a rule that looked for
 * one would call a json value served when it is not, or the other way round.
 */
export function servedIn(
  field: LakeField,
  locale: string,
  defaultLocale: string,
): 'own' | 'default' | null {
  if (!field.exists) return null
  const state = field.locales[locale]?.state
  if (state === 'published') return 'own'
  const defaultPublished = field.locales[defaultLocale]?.state === 'published'
  return servedFromDefault(state, defaultPublished, locale, defaultLocale) ? 'default' : null
}

/**
 * The fields a publish would deliver as `null` in some locale, if not all: no
 * copy at all, or nothing published in the default locale — which every other
 * locale falls back to, so without it only a locale with a published
 * translation of its own has anything to serve (§5.4). `emptyReason` says
 * which.
 */
export function unpublishedFields(
  fields: readonly LakeField[],
  defaultLocale: string,
): LakeField[] {
  return fields.filter(
    (field) => !field.exists || field.locales[defaultLocale]?.state !== 'published',
  )
}

/** Why `unpublishedFields` lists a field. */
export type EmptyReason =
  | { kind: 'noCopy' }
  | { kind: 'notPublished' }
  /** Published in these other locales, so their readers are served it; everyone else gets `null`. */
  | { kind: 'publishedOnlyIn'; locales: string[] }

/**
 * Why a field `unpublishedFields` lists will be empty, and where.
 *
 * The locales it is published in are named in the project's order — the one
 * every other locale list on the dashboard uses — rather than the order the
 * API's object happens to hold its keys in; one the project does not list
 * (yet) follows them.
 */
export function emptyReason(
  field: LakeField,
  defaultLocale: string,
  projectLocales: readonly string[],
): EmptyReason {
  if (!field.exists) return { kind: 'noCopy' }
  const order = [
    ...projectLocales,
    ...Object.keys(field.locales).filter((locale) => !projectLocales.includes(locale)),
  ]
  const locales = order.filter(
    (locale) => locale !== defaultLocale && field.locales[locale]?.state === 'published',
  )
  return locales.length === 0 ? { kind: 'notPublished' } : { kind: 'publishedOnlyIn', locales }
}

/** What a lake's publish confirmation says about its fields — see `lakeNotice`. */
export type LakeNotice =
  | { kind: 'failed' }
  | { kind: 'checking' }
  | { kind: 'empty'; fields: { field: LakeField; reason: EmptyReason }[] }

/**
 * What the publish confirmation's notice says, or `null` for nothing at all.
 *
 * One decision for both the page, which passes a notice only when there is
 * one, and the notice, which draws what this returns: the dialog frames any
 * notice it is given in a box, so two copies of the rule that drifted apart
 * would draw an empty one. A failed read comes first — a list from before it
 * is a list about a moment that has passed.
 */
export function lakeNotice(
  fields: readonly LakeField[] | undefined,
  failed: boolean,
  defaultLocale: string,
  projectLocales: readonly string[],
): LakeNotice | null {
  if (failed) return { kind: 'failed' }
  if (fields === undefined) return { kind: 'checking' }
  const empty = unpublishedFields(fields, defaultLocale)
  if (empty.length === 0) return null
  return {
    kind: 'empty',
    fields: empty.map((field) => ({
      field,
      reason: emptyReason(field, defaultLocale, projectLocales),
    })),
  }
}

/** The SDK call that reads this lake, as the lake page shows it. */
export function lakeLoadSnippet(name: string, locale: string): string {
  return `await q.lake('${name}', { locale: '${locale}' })`
}

/**
 * Where a lake is edited, without its search.
 *
 * A string rather than a typed `to` for the reason `documentPath` in
 * `lib/tree.ts` is one: the lake routes are a later task's to add, and `to` is
 * checked against a route tree that does not have them yet.
 */
export function lakePath(slug: string, name: string): string {
  return `/p/${slug}/lakes/${encodeURIComponent(name)}`
}
