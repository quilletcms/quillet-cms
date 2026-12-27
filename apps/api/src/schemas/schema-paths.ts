import { SCHEMA_NAME_PATTERN } from './schema-key'
import { isFileWidget, type Widget } from './x-quillet'

/** What a pattern puts where a body has an array index. */
export const WILDCARD = '*'

/**
 * The property every block-list item says which component it is with.
 *
 * Reserved rather than declared: the API adds it to the compiled copy of every
 * schema as `{ "const": "<own name>" }` (§4.2), so a stored body may carry it
 * and `additionalProperties: false` still holds about everything else. That is
 * what makes a `oneOf` of components decidable — two components that both look
 * like `{ label, href }` are told apart by name rather than by ajv failing
 * "must match exactly one" — and what gives the generated types a discriminant
 * to `switch` on.
 *
 * Declared here, and re-exported by `composition`, because it is what makes
 * *this* file able to keep a block list's branches apart: two components in
 * one list describe the same path, and the name is the only thing that says
 * whose rules a given block is under.
 */
export const COMPONENT_KEY = '_component'

/**
 * One block list a path runs through: where the block sits, and which
 * component that block has to be for this path's rules to apply.
 *
 * `at` is a pattern too — `blocks.*` — because a list holds however many
 * blocks a body puts in it, and each of them names its own component.
 */
export type BranchCondition = { at: string; name: string }

/**
 * The keywords the descent goes *through*.
 *
 * Everything else it stops at, which is safe only because the gate refuses
 * every shape that could put a field below such a stop
 * (`UNWALKABLE_KEYWORDS`, `OPEN_PROPERTIES`, `BAD_REF`). The two lists are
 * complements by construction, and `schema-shapes.spec.ts` is where that is
 * asserted — the descent's own code below is the authority, and this list is
 * what a reader and that test compare it against.
 *
 * Keyword by keyword is not enough, and that table has a second axis for it:
 * a node carries as many keywords as its author wrote, ajv applies all of
 * them, and a walk that stopped at one of them because it *also* declared a
 * widget, an `x-quillet.ref` or a `$ref` left every field below it outside
 * every gate on the write path. So each of these is walked wherever it
 * appears, whatever else appears beside it.
 */
export const WALKED_KEYWORDS = ['properties', 'prefixItems', 'items', 'oneOf', '$ref'] as const

/** One place a schema describes a value, and what it says about it. */
export type SchemaPath = {
  /**
   * Dotted and root-relative, with `*` for one array index — a *pattern*,
   * because a schema describes a shape and the shape of an array says nothing
   * about how many entries a body puts in it.
   */
  path: string
  /** The schema an `x-quillet.ref` here must point at, or `'*'` for any. */
  ref?: string
  /** The widget this property declares, if any. */
  widget?: Widget
  /**
   * The types the asset in this slot may have, where the property declares a
   * file widget and an `accept` (file storage §8.2).
   *
   * Carried by the walk rather than read off the node a second time, for the
   * reason the widget is: "where does a body hold an asset" and "what may that
   * asset be" are one question asked of one node, and a second reader would
   * eventually answer the first at a path the first reader never found.
   *
   * Absent on anything but a file widget, whatever the node says. The gate
   * refuses the two keys elsewhere (`fileSettingNeedsWidget`), so a node that
   * still carries one was stored before that rule — and an `accept` nothing
   * enforces is better than one enforced on a link.
   */
  accept?: string[]
  /** The same for `maxBytes`. */
  maxBytes?: number
  /**
   * The placeholders a template field's text, or each form of a plural
   * field, must hold, in declared order.
   *
   * Present on every template and plural node, as `[]` when it declares
   * none — a text that takes no placeholders is a rule too — and absent on
   * anything else, for the reason `accept` is.
   */
  placeholders?: string[]
  /** `false` only where the property, or a group above it, says so (§5). */
  translatable: boolean
  /**
   * The block lists this path runs through, innermost last.
   *
   * Absent unless the path is inside a `oneOf` of *several* components. One
   * component in a list needs no discriminant — every block in it is that
   * component — so the common shape stays an unconditional pattern.
   */
  branches?: BranchCondition[]
}

/** A path pattern and the branch conditions that qualify it, if any. */
export type QualifiedPattern = { path: string; branches?: readonly BranchCondition[] }

/** A pattern as a caller may write it: bare, or qualified by its branches. */
export type PatternLike = string | QualifiedPattern

/**
 * What to do at a block that names no component, where the branches disagree.
 *
 * `_component` is optional in a body, so an ambiguous block has not said whose
 * rules it is under. `apply` is for a rule that *removes* something — the
 * sanitiser, where dropping markup nobody asked for beats storing a script —
 * and `skip` is for a rule that *refuses*, where the caller would otherwise be
 * told off for a property their component never declared.
 */
export type WhenUnnamed = 'apply' | 'skip'

/** A pattern however it was written. */
export function qualified(pattern: PatternLike): QualifiedPattern {
  return typeof pattern === 'string' ? { path: pattern } : pattern
}

/**
 * Everything one walk of a schema learned about the bodies under it.
 *
 * Two lists because a schema describes two kinds of place: the values a body
 * holds, and the objects it holds them in. A group is not a value — nothing is
 * stored at it that a widget or a reference could describe — but it is the one
 * place `_component` may not appear, so the walk that finds the leaves has to
 * report it too.
 */
export type SchemaDescent = {
  paths: SchemaPath[]
  /**
   * Every inline object below the root, as a pattern.
   *
   * A *group*: an object the author wrote inside this schema rather than a
   * component this schema names. The distinction is exactly the `_component`
   * injection (§4.2) — the compiler puts the property on the root of every
   * schema in the registry and nowhere else — so a component root, reached by
   * a bare `$ref`, is not one and the body root is not one either.
   *
   * Qualified like the paths are: `quote.meta` may be a group where
   * `snippet.meta`, at the same path in the same block list, is an embedded
   * component.
   */
  groups: QualifiedPattern[]
}

/** How the walk loads a schema another one names by bare `$ref`. */
export type SchemaResolver = (name: string) => Promise<Record<string, unknown> | null>

/**
 * One walk of a schema, answering every question the write path asks of it.
 *
 * Where a reference belongs, where a rich text field is, where a link is,
 * which paths are shared across locales, and which objects are groups — all
 * asked of the same nodes on the same write, where five walks would eventually
 * disagree about whether a path inside an embedded component counts.
 * Structural and deliberately narrow, exactly as the reference reader was:
 * `properties` (a named field), `prefixItems` (a literal index), `items` (a
 * wildcard index) and `$ref` (a pointer resolved inside this schema, or a bare
 * name loaded through the resolver). A `patternProperties` describes several
 * shapes at once, so no single pattern is true of it. The one applicator that
 * is descended into is the block list's `oneOf`, whose branches are all bare
 * component names and all describe the same wildcard slot (§4.2).
 *
 * A leaf is any node the descent does not go below, and it gets an entry: the
 * shared-field question is asked of every path, not only of the ones with a
 * widget.
 *
 * A widget, an `x-quillet.ref` and a bare `$ref` each report the node they sit
 * on — the property *is* the value there — and then the walk carries on
 * through whatever applicator is written beside them, because that is what
 * ajv does with it. A node that halted the walk while ajv kept going was how a
 * `<script>` reached delivery for the third time on this branch.
 */
export async function descendSchema(
  schema: unknown,
  resolve: SchemaResolver,
): Promise<SchemaDescent> {
  const found: SchemaPath[] = []
  const groups: QualifiedPattern[] = []
  await descend(schema, [], {
    found,
    groups,
    resolve,
    root: schema,
    names: new Set(),
    pointers: new Set(),
    translatable: true,
    component: true,
    branches: [],
  })
  // Deduplicated: a node may now be reached as both a `$ref`'s target and the
  // owner of a sibling `properties`, and the same object named twice is only
  // misleading to read.
  return { paths: found, groups: distinct(groups) }
}

/** Everything a schema says about the values a body may hold, as patterns. */
export async function propertyPathsOf(
  schema: unknown,
  resolve: SchemaResolver,
): Promise<SchemaPath[]> {
  return (await descendSchema(schema, resolve)).paths
}

/**
 * The paths that declare one widget, in walk order, each with its branches.
 *
 * Deduplicated: two components in one list declaring the same richtext
 * property under the same branch condition are one pattern, and a list with
 * the same entry twice is only misleading to read.
 */
export function pathsWithWidget(paths: readonly SchemaPath[], widget: Widget): QualifiedPattern[] {
  return distinct(
    paths
      .filter((entry) => entry.widget === widget)
      .map((entry) => ({
        path: entry.path,
        ...(entry.branches ? { branches: entry.branches } : {}),
      })),
  )
}

/**
 * The paths a schema marks shared, as paths rather than patterns.
 *
 * Wildcards are dropped, and that is the flag being *inert inside an array*
 * (§5) rather than an omission: v1 merges an array as a whole, so a
 * translation's `sections` is the translation's, blocks and all, and there is
 * no element to line a shared field up against. Making one come from the
 * default locale would need element alignment across locales, which is a
 * different model (§10).
 *
 * Branch conditions go the same way and for the same reason: the only place
 * one occurs is inside a block list, which is an array.
 */
export function sharedPathsOf(paths: readonly SchemaPath[]): string[] {
  return paths
    .filter((entry) => !entry.translatable && !entry.path.includes(WILDCARD))
    .map((entry) => entry.path)
}

/**
 * The paths whose value falls back as one, as paths rather than patterns.
 *
 * Every plural field: a translation holds its own forms or inherits the
 * default locale's, never a mix (`deepMergeWithFallbacks`). Wildcards and
 * branch conditions are dropped for the reason `sharedPathsOf` drops them — an
 * array merges whole, so a plural inside one falls back whole already. The
 * root (`''`) is not a field, and the schema gate refuses a plural there
 * (`PLURAL_IS_FIELD`); it is left out here too, so the set only ever names
 * fields.
 */
export function wholePathsOf(paths: readonly SchemaPath[]): ReadonlySet<string> {
  return new Set(
    paths
      .filter(
        (entry) => entry.widget === 'plural' && entry.path !== '' && !entry.path.includes(WILDCARD),
      )
      .map((entry) => entry.path),
  )
}

/** The same patterns, each kept once. */
export function distinct(patterns: readonly QualifiedPattern[]): QualifiedPattern[] {
  const byKey = new Map<string, QualifiedPattern>()
  for (const pattern of patterns) {
    const key = `${pattern.path}|${(pattern.branches ?? []).map((b) => `${b.at}=${b.name}`).join(',')}`
    if (!byKey.has(key)) byKey.set(key, pattern)
  }
  return [...byKey.values()]
}

/**
 * Whether a body path is one of the places a pattern describes.
 *
 * Segment for segment, with `*` matching exactly one — an array index, which
 * is the only thing a schema cannot name in advance. Never a suffix or a
 * prefix match: `blocks` and `blocks.0` are a property and an element of it,
 * and a check that confused the two would look for a value where the body
 * holds the array itself.
 */
export function matchesPattern(path: string, pattern: string): boolean {
  const segments = path.split('.')
  const wanted = pattern.split('.')
  if (segments.length !== wanted.length) return false
  return wanted.every((segment, index) => segment === WILDCARD || segment === segments[index])
}

/**
 * Whether a pattern describes this concrete body path, this body's blocks
 * being what they say they are.
 *
 * The path test is `matchesPattern`; the rest is the discriminant. A block
 * that names a different component is not described by this pattern at all —
 * which is the whole point of the `_component` const (§4.2): two components in
 * one list may share a property name and mean different things by it.
 */
export function matchesIn(
  pattern: QualifiedPattern,
  segments: readonly string[],
  content: unknown,
  unnamed: WhenUnnamed,
): boolean {
  if (!matchesPattern(segments.join('.'), pattern.path)) return false
  for (const condition of pattern.branches ?? []) {
    const depth = condition.at === '' ? 0 : condition.at.split('.').length
    const block = nodeAt(content, segments.slice(0, depth))
    if (block === null || typeof block !== 'object' || Array.isArray(block)) {
      // Nothing to read the name off: ajv's business, and not a place to
      // decide a rule from.
      if (unnamed === 'apply') continue
      return false
    }
    const named = (block as Record<string, unknown>)[COMPONENT_KEY]
    if (typeof named !== 'string') {
      if (unnamed === 'apply') continue
      return false
    }
    if (named !== condition.name) return false
  }
  return true
}

/** The node a body holds at these concrete segments, or `undefined`. */
function nodeAt(content: unknown, segments: readonly string[]): unknown {
  let node = content
  for (const segment of segments) {
    if (node === null || typeof node !== 'object') return undefined
    node = Array.isArray(node) ? node[Number(segment)] : (node as Record<string, unknown>)[segment]
  }
  return node
}

/** One value a body holds at a pattern, and the concrete path it holds it at. */
export type ValueAt = {
  /** Dotted, for a message to sit under and for a wire field to be named by. */
  path: string
  /**
   * The same path as the segments the walk actually descended.
   *
   * Carried beside the dotted form rather than derived from it, because the two
   * are not the same information: a body key may hold a dot, and splitting
   * `a.b` back apart addresses `a` then `b` — a different slot, and usually
   * somebody else's value.
   */
  segments: readonly string[]
  value: unknown
}

/**
 * Every value in a body at one of `patterns`, with its concrete path.
 *
 * A walk of the *body* rather than an index into it, because a pattern holds
 * wildcards: `sections.*.link` is however many links the array happens to
 * hold, and each of them needs a path of its own for a message to sit under.
 *
 * Shared by everything that has a list of patterns and a body: the sanitiser
 * has its own copy because it rebuilds the body as it goes, and the readers —
 * links, the `_component` check — all ask this one question.
 *
 * `nested` says whether a match is the end of that branch. A link or a rich
 * text field is a *value*, and nothing inside one is described by another
 * pattern, so the default stops there. A group is not: a group holds groups,
 * and `address.inner` is as much a group as `address` is.
 *
 * `unnamed` decides an ambiguous block; every reader here refuses something,
 * so `skip` is the default.
 */
export function valuesAt(
  content: unknown,
  patterns: readonly PatternLike[],
  options: { nested?: boolean; unnamed?: WhenUnnamed } = {},
): ValueAt[] {
  return [...eachValueAt(content, patterns, options)]
}

/**
 * `valuesAt` one value at a time, in the same order, for a reader that may
 * stop early: leaving the loop leaves the rest of the body unwalked, which is
 * what lets a capped answer cost no more than its cap.
 */
export function* eachValueAt(
  content: unknown,
  patterns: readonly PatternLike[],
  { nested = false, unnamed = 'skip' }: { nested?: boolean; unnamed?: WhenUnnamed } = {},
): Generator<ValueAt, void, undefined> {
  if (patterns.length === 0) return
  const wanted = patterns.map(qualified)
  function* walk(node: unknown, path: string[]): Generator<ValueAt, void, undefined> {
    if (path.length > 0 && wanted.some((pattern) => matchesIn(pattern, path, content, unnamed))) {
      yield { path: path.join('.'), segments: path, value: node }
      if (!nested) return
    }
    if (Array.isArray(node)) {
      for (const [index, item] of node.entries()) yield* walk(item, [...path, String(index)])
      return
    }
    if (node === null || typeof node !== 'object') return
    for (const [name, value] of Object.entries(node as Record<string, unknown>)) {
      yield* walk(value, [...path, name])
    }
  }
  yield* walk(content, [])
}

/**
 * What a descent carries besides the node and the path that reached it.
 *
 * Both `seen` sets are scoped to the *path* rather than to the walk: a schema
 * reachable down two different properties is two entries, and only a branch
 * that has already opened something is going round in a circle. Two sets
 * rather than one because a pointer means nothing outside the document it
 * points into — `#/$defs/item` in `page` and in `cta` are two subschemas that
 * happen to be spelled the same.
 *
 * `translatable` is inherited, which is what "the group collapses to one line"
 * means in §5: a group marked shared makes every field under it shared.
 */
type Descent = {
  found: SchemaPath[]
  groups: QualifiedPattern[]
  resolve: SchemaResolver
  /** The schema `#/…` resolves against: whichever one is being walked now. */
  root: unknown
  names: ReadonlySet<string>
  pointers: ReadonlySet<string>
  translatable: boolean
  /** The block lists opened above this node, innermost last. */
  branches: BranchCondition[]
  /**
   * Whether this node is the root of a component rather than an inline object.
   *
   * True for the schema being walked and for whatever a bare `$ref` resolves
   * to, and nothing else — a `#/$defs/…` target included, since the compiler
   * injects `_component` by *registered name* and a pointer's target has none.
   */
  component: boolean
}

async function descend(node: unknown, path: string[], at: Descent): Promise<void> {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return
  const schema = node as Record<string, unknown>
  const raw = schema['x-quillet']
  const keyword =
    raw !== null && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as {
          ref?: unknown
          widget?: unknown
          translatable?: unknown
          accept?: unknown
          maxBytes?: unknown
          placeholders?: unknown
        })
      : {}
  const translatable = keyword.translatable === false ? false : at.translatable
  // Below this node nothing is a component root until a `$ref` says so.
  const here: Descent = { ...at, translatable, component: false }

  const ref = typeof keyword.ref === 'string' ? keyword.ref : null
  const widget = typeof keyword.widget === 'string' ? (keyword.widget as Widget) : null
  // A reference and a widget are both pointers: the property *is* the value,
  // and whatever else the author wrote about the object describes the thing
  // pointed at rather than the body. So the node gets an entry of its own —
  // and the walk carries on through whatever else is written here, because
  // that is what ajv does with it.
  const pointerLike = ref !== null || widget !== null
  if (pointerLike) {
    const holdsAFile = widget !== null && isFileWidget(widget)
    const accept =
      holdsAFile &&
      Array.isArray(keyword.accept) &&
      keyword.accept.every((a) => typeof a === 'string')
        ? (keyword.accept as string[])
        : null
    const maxBytes = holdsAFile && typeof keyword.maxBytes === 'number' ? keyword.maxBytes : null
    const placeholders =
      widget === 'template' || widget === 'plural'
        ? Array.isArray(keyword.placeholders)
          ? keyword.placeholders.filter((name): name is string => typeof name === 'string')
          : []
        : null
    at.found.push({
      path: path.join('.'),
      ...(ref !== null ? { ref } : {}),
      ...(widget !== null ? { widget } : {}),
      ...(accept !== null ? { accept } : {}),
      ...(maxBytes !== null ? { maxBytes } : {}),
      ...(placeholders !== null ? { placeholders } : {}),
      translatable,
      ...(at.branches.length > 0 ? { branches: at.branches } : {}),
    })
  }

  // Everything below is an *applicator*, and 2020-12 applies every one a node
  // carries: a `properties` written beside a widget, a reference or a `$ref`
  // describes a body ajv still validates, so it describes a body this walk has
  // to have visited. A stop here with a descent keyword beside it was how a
  // `<script>` reached delivery — the field was below the stop, `richtextPaths`
  // was empty at that subtree, and the shared-field refusal, the link and
  // reference checks and the group check went quiet with the sanitiser.
  let descended = false

  const named = schema.$ref
  // `#` is how a recursive schema spells its own root, and that root is the
  // node the compiler injected `_component` into; a bare name loads another
  // component, whose root carries the same injection. Either way the node is
  // *not* a group, even when it writes fields of its own beside the `$ref`.
  const namesComponent =
    typeof named === 'string' && (named === '#' || SCHEMA_NAME_PATTERN.test(named))
  if (typeof named === 'string' && named.startsWith('#')) {
    if (!at.pointers.has(named)) {
      await descend(resolvePointer(at.root, named), path, {
        ...here,
        pointers: new Set([...at.pointers, named]),
        component: named === '#',
      })
    }
    descended = true
  } else if (typeof named === 'string' && SCHEMA_NAME_PATTERN.test(named)) {
    if (!at.names.has(named)) {
      const other = await at.resolve(named)
      // A new root, and no pointers: a `#/$defs/…` inside the schema just
      // loaded points into *that* one.
      await descend(other, path, {
        ...here,
        root: other,
        names: new Set([...at.names, named]),
        pointers: new Set(),
        component: true,
      })
    }
    descended = true
  }

  const properties = schema.properties
  if (properties !== null && typeof properties === 'object' && !Array.isArray(properties)) {
    // An object with fields that no `$ref` named and that is not the body's
    // own root: the one place `_component` is nobody's.
    if (!at.component && !namesComponent && path.length > 0) {
      at.groups.push({
        path: path.join('.'),
        ...(at.branches.length > 0 ? { branches: at.branches } : {}),
      })
    }
    for (const [name, value] of Object.entries(properties as Record<string, unknown>)) {
      await descend(value, [...path, name], here)
    }
    descended = true
  }
  // `prefixItems` before `items`, and that order is the rule rather than a
  // preference: in 2020-12 `items` describes the elements *past* the prefix,
  // and `matchesPattern` takes the first pattern that matches — so the literal
  // index has to be offered before the wildcard that would also swallow it.
  if (Array.isArray(schema.prefixItems)) {
    for (const [index, item] of schema.prefixItems.entries()) {
      await descend(item, [...path, String(index)], here)
    }
    descended = true
  }
  if (schema.items !== undefined) {
    await descend(schema.items, [...path, WILDCARD], here)
    descended = true
  }
  // Only a list of components, and each branch under its own name. A `oneOf`
  // of inline objects describes several shapes at once, so no single pattern
  // is true of it — the same reason `patternProperties` is left alone — and
  // there is no discriminant to tell the branches apart by. A list of *one*
  // component needs no condition: every block in it is that component.
  //
  // The gate refuses a branch set that is not bare component names, in every
  // position (`BLOCKS_BY_NAME`), so this stop is now only reachable through a
  // schema stored before that rule existed. It has to stay for exactly that
  // body: a walk with no answer for a shape is better than one that invents
  // a pattern the branches do not share.
  const branchNames = branchNamesOf(schema.oneOf)
  if (branchNames !== null) {
    for (const name of branchNames) {
      await descend({ $ref: name }, path, {
        ...here,
        branches:
          branchNames.length > 1 ? [...here.branches, { at: path.join('.'), name }] : here.branches,
      })
    }
    descended = true
  }

  // A leaf: a string, a number, a boolean, or a node the descent has no rule
  // for. The root itself is not one — there is no path to report it under, and
  // neither is a node that already reported itself as a widget or a reference.
  if (!descended && !pointerLike && path.length > 0) {
    at.found.push({
      path: path.join('.'),
      translatable,
      ...(at.branches.length > 0 ? { branches: at.branches } : {}),
    })
  }
}

/**
 * The components a `oneOf` lists, or `null` when it is not a list of them.
 *
 * `{ "$ref": "<name>" }` and nothing else per branch — which is exactly what
 * `BLOCKS_BY_NAME` refuses anything but, and the only form whose branches a
 * body can tell apart.
 *
 * Exported for the compiler, which asks the same question of the same node to
 * decide where `_component` is required: the walk and the compiled copy have
 * to agree about what a block list is, or a body would be discriminated by a
 * marker nothing made it carry.
 */
export function branchNamesOf(oneOf: unknown): string[] | null {
  if (!Array.isArray(oneOf) || oneOf.length === 0) return null
  const names: string[] = []
  for (const branch of oneOf) {
    if (branch === null || typeof branch !== 'object' || Array.isArray(branch)) return null
    const keys = Object.keys(branch)
    const ref = (branch as { $ref?: unknown }).$ref
    if (keys.length !== 1 || typeof ref !== 'string' || !SCHEMA_NAME_PATTERN.test(ref)) return null
    names.push(ref)
  }
  return names
}

/**
 * The subschema a `#/…` reference names, or `null` when it names nothing.
 *
 * RFC 6901, which is two escapes and a walk. `#` on its own is the root, which
 * is how a recursive schema spells itself. `~1` before `~0`, or an escaped
 * tilde in front of a `1` would be read as an escaped slash.
 */
function resolvePointer(root: unknown, ref: string): unknown {
  let node = root
  for (const escaped of ref.slice(1).split('/')) {
    if (escaped === '') continue
    const segment = escaped.replace(/~1/g, '/').replace(/~0/g, '~')
    if (node === null || typeof node !== 'object') return null
    node = Array.isArray(node) ? node[Number(segment)] : (node as Record<string, unknown>)[segment]
  }
  return node ?? null
}
