import { formatBytes } from './format-bytes'
import { placeholderToken } from './placeholders'
import { BUILDER_TYPES, parseSchema } from './schema-builder'
import type { BuilderComponent, BuilderField, BuilderType } from './schema-builder'

/**
 * What changed between two versions of a component, field by field (§6.7).
 *
 * Over the **builder model** rather than over the raw JSON: `parseSchema`
 * already turns a body into a list of typed fields, so the diff reads "Text →
 * Long text" rather than "`x-quillet.widget` added", which is the difference
 * between a sentence and a changelog entry nobody reads. A body the parser
 * cannot describe — a hand-written schema outside the grammar — is *not*
 * described here: `describable: false`, and the caller shows the two bodies.
 *
 * Ordered by the **newer** version's order, because that is the list somebody
 * is looking at: a field moved to the top should be discussed at the top, and
 * a removal is reported where the field used to sit relative to what is left.
 *
 * Pure, and deliberately: the sheet re-derives it on every disclosure and the
 * Compare pair re-derives it on every change of either end, so nothing here
 * may fetch, cache or remember.
 */

/** What a row says happened, which is also the word it is led by on screen. */
export type DiffKind = 'added' | 'removed' | 'renamed' | 'changed' | 'reordered' | 'settings'

export interface DiffRow {
  kind: DiffKind
  /** The field the row is about, where it is about one. */
  name?: string
  text: string
  /** A group's own rows, which are drawn indented under it. */
  rows?: DiffRow[]
}

export type DiffResult = { describable: true; rows: DiffRow[] } | { describable: false }

/** Between clauses about one thing, as §6.7 writes them. */
const SEPARATOR = ' · '

/** What the wildcard target means, in words rather than in punctuation. */
const ANY_COMPONENT = 'any component'

/** A bound, a target or a default that is not set on one of the two sides. */
const NONE = 'none'

export function diffSchemas(older: unknown, newer: unknown): DiffResult {
  const before = parseSchema(older)
  const after = parseSchema(newer)
  if (!before.buildable || !after.buildable) return { describable: false }
  return { describable: true, rows: diffComponents(before.component, after.component) }
}

/** The settings first, then the fields, then where they now sit. */
function diffComponents(before: BuilderComponent, after: BuilderComponent): DiffRow[] {
  const settings = diffSettings(before, after)
  return [...(settings === null ? [] : [settings]), ...diffFields(before.fields, after.fields)]
}

// ── the component's own settings ────────────────────────────────────────────

/**
 * Title, description, preview and singleton, as one row.
 *
 * One row and not four for the reason a field's clauses are one row: they are
 * all answers to "what happened to the component itself", and a reader
 * scanning for a field name should be able to skip the lot in one glance.
 */
function diffSettings(before: BuilderComponent, after: BuilderComponent): DiffRow | null {
  const clauses: string[] = [
    ...textClause('title', before.title, after.title),
    ...textClause('description', before.description, after.description),
    ...(before.preview === after.preview
      ? []
      : [`preview ${fieldName(before.preview)} → ${fieldName(after.preview)}`]),
    ...(before.singleton === after.singleton
      ? []
      : [after.singleton ? 'now a singleton' : 'no longer a singleton']),
  ]
  if (clauses.length === 0) return null
  return { kind: 'settings', text: `Settings: ${clauses.join(SEPARATOR)}` }
}

// ── the fields ──────────────────────────────────────────────────────────────

/**
 * One level of fields — the root's, or a group's — as rows.
 *
 * The three passes are in the order the answer is built rather than the order
 * it is read: what is only in one side, then what a pair of those is really
 * (a rename), then every field that exists in both. The rows come out in the
 * *newer* order, with a removal placed against the field that used to follow
 * it, because a list of changes is read beside the list it is about.
 */
function diffFields(before: readonly BuilderField[], after: readonly BuilderField[]): DiffRow[] {
  const wasThere = new Map(before.map((field) => [field.name, field]))
  const isThere = new Map(after.map((field) => [field.name, field]))
  const added = after.filter((field) => !wasThere.has(field.name))
  const removed = before.filter((field) => !isThere.has(field.name))
  const renames = pairRenames(removed, added)
  const gone = removed.filter((field) => !renames.taken.has(field))

  const rows: DiffRow[] = []
  const anchors = anchorsFor(before, gone)
  for (const field of after) {
    for (const departed of anchors.get(field.name) ?? []) rows.push(removedRow(departed))
    const was = wasThere.get(field.name)
    const renamed = renames.from.get(field.name)
    if (renamed !== undefined) {
      rows.push({
        kind: 'renamed',
        name: field.name,
        text: `Renamed \`${renamed.name}\` to \`${field.name}\``,
      })
    } else if (was === undefined) {
      rows.push({
        kind: 'added',
        name: field.name,
        text: `Added \`${field.name}\` (${what(field)})`,
      })
    } else {
      const row = changedRow(was, field)
      if (row !== null) rows.push(row)
    }
  }
  // Whatever was at the tail: removed with nothing left after it to sit above.
  for (const departed of anchors.get(TAIL) ?? []) rows.push(removedRow(departed))

  // Only when the list is otherwise the same list: see `diffOrder`.
  if (added.length === 0 && removed.length === 0) {
    const order = diffOrder(before, after)
    if (order !== null) rows.push(order)
  }
  return rows
}

function removedRow(field: BuilderField): DiffRow {
  return { kind: 'removed', name: field.name, text: `Removed \`${field.name}\`` }
}

/** The field a `Changed` row is about, or `null` when nothing about it moved. */
function changedRow(before: BuilderField, after: BuilderField): DiffRow | null {
  const clauses = diffField(before, after)
  const rows =
    before.type === 'group' && after.type === 'group' ? diffFields(before.fields, after.fields) : []
  if (clauses.length === 0 && rows.length === 0) return null
  const text = `Changed \`${after.name}\`${clauses.length === 0 ? '' : `: ${clauses.join(SEPARATOR)}`}`
  return { kind: 'changed', name: after.name, text, ...(rows.length === 0 ? {} : { rows }) }
}

/** Where a removal is reported: above the first field that outlived it. */
const TAIL = Symbol('after the last field')

function anchorsFor(
  before: readonly BuilderField[],
  gone: readonly BuilderField[],
): Map<string | typeof TAIL, BuilderField[]> {
  const departed = new Set(gone)
  const anchors = new Map<string | typeof TAIL, BuilderField[]>()
  let next: string | typeof TAIL = TAIL
  // Backwards, so "the next field that is still there" is the one just seen.
  for (let at = before.length - 1; at >= 0; at--) {
    const field = before[at]
    if (!departed.has(field)) {
      next = field.name
      continue
    }
    const waiting = anchors.get(next) ?? []
    // Unshifted rather than pushed: walking backwards would otherwise report
    // two removals from one stretch in the reverse of the order they sat in.
    waiting.unshift(field)
    anchors.set(next, waiting)
  }
  return anchors
}

/**
 * A field that is gone and a field that arrived, where they are the same field.
 *
 * Only where *nothing else about it changed*: a rename is claimed from an exact
 * match of the whole shape — type, bounds, options, label, the lot — and never
 * guessed from a similarity. A field that was renamed and retyped in one save
 * is reported as a removal and an addition, which is the honest reading when
 * the two have nothing in common but a position.
 */
function pairRenames(
  removed: readonly BuilderField[],
  added: readonly BuilderField[],
): { from: Map<string, BuilderField>; taken: Set<BuilderField> } {
  const byShape = new Map<string, BuilderField[]>()
  for (const field of removed) {
    const shape = shapeOf(field)
    byShape.set(shape, [...(byShape.get(shape) ?? []), field])
  }
  const arrivals = new Map<string, number>()
  for (const field of added) {
    const shape = shapeOf(field)
    arrivals.set(shape, (arrivals.get(shape) ?? 0) + 1)
  }
  const from = new Map<string, BuilderField>()
  const taken = new Set<BuilderField>()
  for (const field of added) {
    const shape = shapeOf(field)
    const candidates = byShape.get(shape)
    // Unambiguous, or not a rename at all. Pairing by position in the new list
    // meant that a rename plus an identically shaped *new* field reported
    // whichever came first as the rename and the other as an addition — a
    // claim about which field somebody renamed, made by sort order. This
    // function's own rule is that a rename is never guessed from a similarity;
    // two fields of one shape are a similarity.
    if (candidates?.length !== 1 || arrivals.get(shape) !== 1) continue
    const candidate = candidates[0]
    from.set(field.name, candidate)
    taken.add(candidate)
  }
  return { from, taken }
}

/**
 * Everything about a field except what it is called, as one comparable string.
 *
 * Written out key by key rather than serialised whole, because the parser
 * builds a row through whichever branch its type calls for and two rows with
 * the same contents can carry their keys in a different order. A sub-field
 * keeps its name: renaming a group is one change, and renaming a group *and*
 * the field inside it is not one anybody should be told about as one.
 */
function shapeOf(field: BuilderField): string {
  return JSON.stringify([
    field.type,
    field.label,
    field.help,
    field.required,
    field.translatable,
    field.options,
    field.language,
    field.itemKind,
    field.target,
    field.blocks,
    field.placeholders,
    field.accept,
    field.maxBytes ?? null,
    field.minLength ?? null,
    field.maxLength ?? null,
    field.minimum ?? null,
    field.maximum ?? null,
    field.minItems ?? null,
    field.maxItems ?? null,
    field.uniqueItems,
    field.default ?? null,
    field.fields.map((sub) => [sub.name, shapeOf(sub)]),
  ])
}

/**
 * Every clause about one field that exists in both versions.
 *
 * Clauses joined with ` · ` on one row rather than a row each, because they are
 * all answers to "what happened to `headline`": three rows about one field is
 * three places to look for one change, and the reader is scanning names.
 *
 * The order is the order somebody cares: what the field *is*, then whether it
 * is demanded, then its bounds, then what it is called. A type change makes
 * the rest of them noise, so it is first — and it takes the bounds with it,
 * because a `maxLength` that a field stopped having when it stopped being text
 * is a fact about the type change and not a second change.
 */
function diffField(before: BuilderField, after: BuilderField): string[] {
  const retyped = before.type !== after.type
  return [
    ...(retyped
      ? [`${typeLabel(before.type)} → ${typeLabel(after.type)}`]
      : diffWithinType(before, after)),
    ...(before.required === after.required
      ? []
      : [after.required ? 'now required' : 'no longer required']),
    ...(before.translatable === after.translatable
      ? []
      : [after.translatable ? 'now translatable' : 'no longer translatable']),
    ...(retyped ? [] : diffConstraints(before, after)),
    ...textClause('label', before.label, after.label),
    ...textClause('help', before.help, after.help),
  ]
}

/**
 * The changes a field can make without changing what kind of field it is.
 *
 * One case per type that has something of its own to say: the language a code
 * field is in, what a reference or an embedded component points at, what a list
 * holds, which components a block list allows, a select's options, the
 * placeholders a template or a plural declares, and the bounds file storage
 * puts on an upload. A `format` needs no case — `date` and
 * `date-time` are two builder *types*, so they are already a type change.
 */
function diffWithinType(before: BuilderField, after: BuilderField): string[] {
  switch (after.type) {
    case 'code':
      return before.language === after.language
        ? []
        : [`language ${before.language} → ${after.language}`]
    case 'component':
      return before.target === after.target ? [] : [`Component ${before.target} → ${after.target}`]
    case 'reference':
      return before.target === after.target
        ? []
        : [`Reference ${target(before.target)} → ${target(after.target)}`]
    case 'list':
      return before.itemKind === after.itemKind
        ? []
        : [`items ${before.itemKind} → ${after.itemKind}`]
    case 'blocks':
      return setClause('blocks', before.blocks, after.blocks, (name) => name)
    case 'select':
      return setClause('options', before.options, after.options, (option) => `\`${option}\``)
    case 'template':
    case 'plural':
      return setClause('placeholders', before.placeholders, after.placeholders, placeholderToken)
    case 'image':
    case 'video':
    case 'file':
      return [
        ...setClause('accept', before.accept, after.accept, (type) => type),
        ...(before.maxBytes === after.maxBytes
          ? []
          : [`max size ${size(before.maxBytes)} → ${size(after.maxBytes)}`]),
      ]
    default:
      return []
  }
}

/** Every bound §3.6 offers a control for, and the default under them. */
function diffConstraints(before: BuilderField, after: BuilderField): string[] {
  return [
    ...boundClause('min length', before.minLength, after.minLength),
    ...boundClause('max length', before.maxLength, after.maxLength),
    ...boundClause('minimum', before.minimum, after.minimum),
    ...boundClause('maximum', before.maximum, after.maximum),
    ...boundClause('min items', before.minItems, after.minItems),
    ...boundClause('max items', before.maxItems, after.maxItems),
    ...(before.uniqueItems === after.uniqueItems
      ? []
      : [after.uniqueItems ? 'now unique' : 'no longer unique']),
    ...(defaulted(before.default) === defaulted(after.default)
      ? []
      : [`default ${defaulted(before.default)} → ${defaulted(after.default)}`]),
  ]
}

/**
 * A reorder, said once and only when nothing else moved.
 *
 * Every addition and removal shifts every field after it, so reporting a
 * position change beside them would turn one insertion into a page of
 * "moved from 4 to 5". This is therefore only reached when the two versions
 * hold the same fields, and it names the fewest of them that account for the
 * difference: the longest run that kept its relative order is the backdrop,
 * and what is not in it is what moved. Where two runs are equally long, the
 * one anchored to the *older* order wins, so a field that came forward is
 * reported as having moved rather than everything it overtook.
 */
function diffOrder(
  before: readonly BuilderField[],
  after: readonly BuilderField[],
): DiffRow | null {
  const was = before.map((field) => field.name)
  const now = after.map((field) => field.name)
  const kept = new Set(longestCommonRun(was, now))
  const moves = now.flatMap((name, at) =>
    kept.has(name) ? [] : [`${name} moved from ${was.indexOf(name) + 1} to ${at + 1}`],
  )
  if (moves.length === 0) return null
  return { kind: 'reordered', text: `Reordered: ${moves.join(SEPARATOR)}` }
}

/**
 * The longest subsequence both lists agree on, preferring to keep the older
 * list's earlier entries when two answers are the same length.
 *
 * The table is `(fields + 1)²` numbers, which §3.3's hundred fields makes ten
 * thousand — a table, not a search, so the worst case (a list reversed) is as
 * cheap as the best.
 */
function longestCommonRun(was: readonly string[], now: readonly string[]): string[] {
  const lengths: number[][] = Array.from({ length: was.length + 1 }, () =>
    new Array<number>(now.length + 1).fill(0),
  )
  for (let i = was.length - 1; i >= 0; i--) {
    for (let j = now.length - 1; j >= 0; j--) {
      lengths[i][j] =
        was[i] === now[j]
          ? lengths[i + 1][j + 1] + 1
          : Math.max(lengths[i + 1][j], lengths[i][j + 1])
    }
  }
  const kept: string[] = []
  let i = 0
  let j = 0
  while (i < was.length && j < now.length) {
    if (was[i] === now[j]) {
      kept.push(was[i])
      i++
      j++
      // The tie goes this way on purpose: stepping over the *newer* entry
      // treats it as the one that moved, which is how a person describes a
      // reorder — by what they dragged, not by what it displaced.
    } else if (lengths[i + 1][j] > lengths[i][j + 1]) {
      i++
    } else {
      j++
    }
  }
  return kept
}

// ── how each fact is said ───────────────────────────────────────────────────

/** The label the builder's Type select shows, so both screens agree. */
function typeLabel(type: BuilderType): string {
  return BUILDER_TYPES.find((entry) => entry.value === type)?.label ?? type
}

/**
 * What a field that has just appeared is, in the fewest words that identify it.
 *
 * The type on its own for most of them, and the type *and what it points at*
 * for the three that are nothing without it: an embedded component, a
 * reference and a block list are all "a hole shaped like something else", and
 * "Added `sections` (Block list)" answers none of the question.
 */
function what(field: BuilderField): string {
  const label = typeLabel(field.type)
  if (field.type === 'blocks') {
    return field.blocks.length === 0 ? label : `${label}: ${field.blocks.join(', ')}`
  }
  if (field.type !== 'component' && field.type !== 'reference') return label
  return field.target === '' ? label : `${label}: ${target(field.target)}`
}

/** A reference target: a component's name, or the wildcard in words. */
function target(name: string): string {
  return name === '*' ? ANY_COMPONENT : name
}

/** A field named by a setting — the preview — or the fact that none is. */
function fieldName(name: string): string {
  return name === '' ? NONE : `\`${name}\``
}

/** A quoted pair, where either side may be the empty string it was left as. */
function textClause(label: string, before: string, after: string): string[] {
  return before === after ? [] : [`${label} ${JSON.stringify(before)} → ${JSON.stringify(after)}`]
}

function boundClause(label: string, before?: number, after?: number): string[] {
  return before === after ? [] : [`${label} ${before ?? NONE} → ${after ?? NONE}`]
}

/**
 * A set difference, as the additions and then the removals.
 *
 * Additions first because they are the half somebody is usually looking for —
 * a new block kind, a new option — and because a list that leads with what is
 * gone reads as a warning when most of these are not.
 */
function setClause(
  label: string,
  before: readonly string[],
  after: readonly string[],
  say: (entry: string) => string,
): string[] {
  const added = after.filter((entry) => !before.includes(entry))
  const removed = before.filter((entry) => !after.includes(entry))
  if (added.length === 0 && removed.length === 0) return []
  const parts = [
    ...added.map((entry) => `+ ${say(entry)}`),
    ...removed.map((entry) => `− ${say(entry)}`),
  ]
  return [`${label} ${parts.join(', ')}`]
}

/** A default as its own control typed it, and `""` where there is none (§6.7). */
function defaulted(value: unknown): string {
  return value === undefined ? '""' : (JSON.stringify(value) ?? '""')
}

/** An upload bound, in the units the media controls say it in. */
function size(bytes?: number): string {
  return bytes === undefined ? NONE : formatBytes(bytes)
}
