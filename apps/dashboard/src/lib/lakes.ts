import type { LakeField } from '@/api/hooks/lakes'
import { copy } from './copy'

/**
 * A data lake as the dashboard handles it: the document `_lakes/<name>`, whose
 * body maps field names to `{ "$ref": "<copy key>" }` (design §5.1).
 *
 * The rules are the API's (`apps/api/src/documents/lake-rules.ts`), spelled a
 * second time for the reason `key.ts` spells the key grammar twice: a cell
 * that has to save before it can say "no" makes the person wait for a round
 * trip to learn they typed a dash.
 */

/** An identifier in every language a site reads its copy from: `copy.cardDeclined`. */
export const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

export const MAX_FIELD_NAME = 64

export const MAX_LAKE_FIELDS = 1000

/**
 * The one name the grammar allows that cannot be a field: an object built by
 * assignment would set its prototype instead of adding a field, so the API
 * refuses it and the dashboard never reads one back.
 */
const RESERVED_FIELD = '__proto__'

/** One field of a lake: its name, and the key of the copy it points at. */
export interface LakeEntry {
  name: string
  key: string
}

function isFieldName(name: string): boolean {
  return name !== RESERVED_FIELD && name.length <= MAX_FIELD_NAME && FIELD_NAME.test(name)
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
 * Tolerant in the way the API's `readLakeFields` is (§16.2): an entry with a
 * bad name or a value that is not a bare reference has no key to show, so it
 * is dropped rather than drawn as a broken row. Own properties only, through
 * `Object.entries`, so a `__proto__` that `JSON.parse` made a real field is
 * read as the name it is — and then dropped by the same rule.
 */
export function readLakeBody(content: unknown): LakeEntry[] {
  if (content === null || typeof content !== 'object' || Array.isArray(content)) return []
  const entries: LakeEntry[] = []
  for (const [name, value] of Object.entries(content).slice(0, MAX_LAKE_FIELDS)) {
    if (!isFieldName(name) || !isReference(value)) continue
    entries.push({ name, key: value.$ref })
  }
  return entries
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
 * What is wrong with `name` as a field beside `others`, or `null`.
 *
 * `others` is every *other* field's name, so a row is never taken by itself.
 * Case-sensitive, as the API is: `done` and `Done` are two properties.
 */
export function fieldNameProblem(name: string, others: readonly string[]): string | null {
  if (name === '') return copy.lakes.fieldNameEmpty
  if (!FIELD_NAME.test(name)) return copy.lakes.fieldNameGrammar
  if (name.length > MAX_FIELD_NAME) return copy.lakes.fieldNameLong
  if (name === RESERVED_FIELD) return copy.lakes.fieldNameReserved
  if (others.includes(name)) return copy.lakes.fieldNameTaken
  return null
}

/**
 * A field name for the copy at `key`, from its last segment in camelCase
 * (`card-declined` → `cardDeclined`), suffixed `2`, `3`, … while `taken` has it.
 *
 * A key segment is lowercase letters, digits and `.-_`, so splitting on the
 * punctuation leaves only letters and digits; a segment that starts with a
 * digit gets a leading `_`, because a field name may not (`404` → `_404`).
 * Cut to 64, and the suffix is fitted *inside* the 64 rather than after it, so
 * every suggestion is one `fieldNameProblem` accepts.
 */
export function suggestFieldName(key: string, taken: ReadonlySet<string>): string {
  const segment = key.split('/').at(-1) ?? ''
  const parts = segment.split(/[-._]+/).filter(Boolean)
  let base =
    (parts[0] ?? '') +
    parts
      .slice(1)
      .map((part) => part[0].toUpperCase() + part.slice(1))
      .join('')
  if (base === '' || /^[0-9]/.test(base)) base = `_${base}`
  base = base.slice(0, MAX_FIELD_NAME)
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) {
    const suffix = String(n)
    const candidate = base.slice(0, MAX_FIELD_NAME - suffix.length) + suffix
    if (!taken.has(candidate)) return candidate
  }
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
