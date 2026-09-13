import type { FieldErrors } from '../common/errors/field-error'
import { branchNamesOf, COMPONENT_KEY, valuesAt, type PatternLike } from './schema-paths'
import { bareRefsIn, forEachSchemaNode } from './schema-walk'

// The discriminant itself is declared in `schema-paths`, which is where it
// earns its keep: two components in one block list describe the same paths,
// and the name is the only thing that says whose rules a block is under.
// Re-exported from here because this is the file about the injection.
export { COMPONENT_KEY }

/**
 * How many `$ref` edges deep components may nest (§4.3).
 *
 * Root is level 0, a component field on it is 1, a block-list item is 1.
 * Groups are inline and do not count. The bound is what the form view can draw
 * and what a translator can navigate to the bottom of; deeper than this, the
 * way to nest is a reference, which delivery cuts by depth instead.
 */
export const MAX_EMBED_DEPTH = 5

/** What a save that would embed one component too deep is told. */
export const wouldNest = (name: string, depth: number): string =>
  `Embedding \`${name}\` here would nest components ${depth} levels deep; the limit is ${MAX_EMBED_DEPTH}.`

/** What a save that would close a cycle is told. */
export const wouldCycle = (self: string, through: string): string =>
  `\`${self}\` would contain itself through \`${through}\`.`

/**
 * A copy of `body` that also accepts `_component`, naming itself.
 *
 * A copy, and the property first: the caller is holding a body read from the
 * database — or, on a save, the very object about to be written — and the
 * generated interface leads with the discriminant (§8.7), which is the order
 * `properties` is written in. Optional, so a body that does not carry it is
 * still valid; `const` rather than `enum`, so a body that carries the wrong
 * name is refused by the schema it claims to be.
 *
 * A component with *no* `properties` still gets one, as long as it says it is
 * an object. A field-less component is a legal component — `type: "object"` is
 * the only thing a schema document must be — and it needs the discriminant
 * exactly as much as any other: without it a block of a several-component list
 * could never name itself, and an `additionalProperties: false` beside no
 * fields at all would refuse the marker that list requires. A `properties`
 * that is there but is not a map is left alone, because that body is
 * malformed rather than empty; and so is a body that does not declare
 * `type: "object"`, which is the placeholder a name nothing has been saved
 * under resolves to — `properties` on an untyped schema is what ajv's
 * `strictTypes` refuses to compile.
 */
export function withComponent(body: unknown, name: string): unknown {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return body
  const copy = body as Record<string, unknown>
  const properties = copy.properties
  if (properties === undefined) {
    return copy.type === 'object'
      ? { ...copy, properties: { [COMPONENT_KEY]: { const: name } } }
      : copy
  }
  if (properties === null || typeof properties !== 'object' || Array.isArray(properties)) {
    return copy
  }
  return {
    ...copy,
    properties: { [COMPONENT_KEY]: { const: name }, ...(properties as object) },
  }
}

/**
 * What a block of a several-component list that names nothing is told.
 *
 * The marker is optional everywhere else — an embedded component's body may
 * carry it or not, and a list of one component has nothing to tell apart — but
 * a list of several is the one place its absence costs something real. Which
 * component a block is decides whose rules it is under: whether `body` is
 * prose to sanitise or source to leave alone, whether `more` is a link to
 * check, whether `meta` is a group or a component of its own (§4.2). Without
 * it the API has to guess, and every way of guessing is wrong for somebody's
 * body — so the block is asked (an orchestrator ruling, reversing the earlier
 * decision that the marker is always optional).
 *
 * At the block rather than at `_component`: the control that has to change is
 * the block, and the property it is missing is one the author never wrote and
 * cannot see.
 */
export const SAY_WHICH_COMPONENT = 'Say which component this block is.'

/**
 * A copy of a schema in which every several-component block list requires the
 * marker.
 *
 * A copy, and only in the *compiled* one: `BLOCKS_BY_NAME` keeps a stored
 * block list to bare component names, so the requirement is the compiler's
 * addition rather than something an author writes or the dashboard round
 * trips. `required` beside a `$ref` is exactly what 2020-12 made legal — a
 * `$ref` no longer replaces its siblings — so the branch keeps pointing at the
 * component and gains one rule of its own. Two keywords come with it, both
 * because `strict` will not compile a `required` without them and neither
 * saying anything new: `type: "object"`, which a component's root is or it was
 * never storable (`ROOT_MUST_BE_OBJECT`), and the marker's own `const`, which
 * `withComponent` has already put on the schema being pointed at. Declaring it
 * on the branch has a second use — the branch is now decidable on its own,
 * without resolving the `$ref` at all.
 *
 * On the branch wrapper rather than on the component: the same component is
 * often a field somewhere else, where the marker means nothing and stays
 * optional.
 *
 * The wrapper's `properties` holds the marker and nothing else, ever. The
 * block's real shape is entirely behind the `$ref`, so a field added here
 * would land on the wrapper rather than on the component — and the
 * component's own `additionalProperties: false` would then refuse the body
 * with `Unknown field …` filed on the block, nowhere near the edit.
 *
 * `branchNamesOf` is the reader, so "is this a block list of several
 * components" has one answer here and in the walk that discriminates the
 * bodies — two spellings of it and a body would be sorted by a marker nothing
 * required.
 */
export function withNamedBlocks(body: unknown): unknown {
  const copy = structuredClone(body)
  forEachSchemaNode(copy, (node) => {
    const names = branchNamesOf(node.oneOf)
    if (names === null || names.length < 2) return
    node.oneOf = (node.oneOf as Record<string, unknown>[]).map((branch, index) => ({
      ...branch,
      type: 'object',
      properties: { [COMPONENT_KEY]: { const: names[index] } },
      required: [COMPONENT_KEY],
    }))
  })
  return copy
}

/**
 * What a `_component` on a group is told.
 *
 * The property is the API's, injected on the root of every *component* and
 * nowhere else (§4.2), so one sitting on an inline object is a field nothing
 * will ever read: the dashboard draws no control for it, the generated types
 * have no discriminant there, and a delivery client switching on it would
 * switch on something the author typed by hand. The sentence names both halves
 * because the fix is one of two things — move the fields into a component of
 * their own, or delete the property.
 *
 * Refused here rather than left to ajv, which catches it only where the group
 * happens to carry `additionalProperties: false` — and then as "Unknown field
 * `_component`", which is true of `_compnent` too and says nothing about why
 * this particular name is not the author's to use (an orchestrator ruling).
 */
export const COMPONENT_ON_GROUP = '`_component` names a component; this field is a group.'

/**
 * Every group in a body that carries a `_component`, or `null` when none does.
 *
 * `groups` is the pattern list one descent of the effective schema produced
 * (`SchemaDescent.groups`), so the question is asked exactly where the schema
 * says a group is: the body root and every component root are absent from that
 * list, which is what makes the ones left over the places the property is
 * nobody's.
 *
 * Keyed by the *property*, as `additionalProperties` is, so the message lands
 * on the field an editor would delete rather than on the object holding it.
 */
export function strayComponentsAt(
  content: unknown,
  groups: readonly PatternLike[],
): FieldErrors | null {
  const fields: FieldErrors = {}
  // `nested`, because a group holds groups: an object one level down is as
  // much a group as the one that holds it, and the property is nobody's there
  // either.
  for (const { path, value } of valuesAt(content, groups, { nested: true })) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) continue
    if (!Object.hasOwn(value, COMPONENT_KEY)) continue
    // Never the root: a group is always at a path, so there is a field to name.
    fields[`content.${path}.${COMPONENT_KEY}`] ??= COMPONENT_ON_GROUP
  }
  return Object.keys(fields).length > 0 ? fields : null
}

/** One component naming another, and the path in the schema that names it. */
export type EmbedEdge = { name: string; path: string[] }

/** Which components each component embeds, by name. */
export type EmbedGraph = Map<string, EmbedEdge[]>

/**
 * The embedding graph of a set of schema bodies.
 *
 * Every bare `$ref` is an edge, wherever it sits: a component field, a block
 * list's `oneOf`, a `$defs` entry the schema points into. An `x-quillet.ref` is
 * *not* — that is a pointer at an instance, which delivery inlines and cuts by
 * depth, so a page may reference a page (§4.3).
 *
 * `bareRefsIn` is the reader, so "what does this schema name" has one answer
 * here, in the compiler and in the publish check.
 *
 * One edge per *target*, keeping the first path that names it. `bareRefsIn`
 * deliberately does not deduplicate — a publish reports every place an author
 * may have to fix — but a graph of components does: forty properties naming
 * `cta` are one embedding of `cta`, and forty parallel edges would multiply the
 * number of paths through this graph by forty at every level. A schema may hold
 * thousands of `$ref`s inside `MAX_SCHEMA_BYTES`, so that is the difference
 * between a walk of six components and one of 40^5 paths. The path kept is the
 * first, which is the one the refusals already report.
 */
export function embedGraphOf(bodies: ReadonlyMap<string, Record<string, unknown>>): EmbedGraph {
  const graph: EmbedGraph = new Map()
  for (const [name, body] of bodies) {
    const edges = new Map<string, EmbedEdge>()
    for (const ref of bareRefsIn(body)) {
      if (!edges.has(ref.name)) edges.set(ref.name, { name: ref.name, path: ref.path })
    }
    graph.set(name, [...edges.values()])
  }
  return graph
}

/** A cycle found from one component: which neighbour closes it, and where. */
export type EmbedCycle = { through: string; path: string[] }

/**
 * The first cycle reachable from `name`, or `null`.
 *
 * Depth-first over the graph, reporting the *outgoing* edge of `name` that the
 * cycle came back through: the author is holding `name`, and the edge they can
 * delete is one of their own. A component that embeds itself directly is the
 * same answer with `through === name`.
 */
export function cycleFrom(name: string, graph: EmbedGraph): EmbedCycle | null {
  for (const edge of graph.get(name) ?? []) {
    if (edge.name === name || reaches(edge.name, name, graph, new Set([name]))) {
      return { through: edge.name, path: edge.path }
    }
  }
  return null
}

/** Whether `from` can reach `target` along embedding edges. */
function reaches(from: string, target: string, graph: EmbedGraph, seen: Set<string>): boolean {
  if (from === target) return true
  if (seen.has(from)) return false
  seen.add(from)
  return (graph.get(from) ?? []).some((edge) => reaches(edge.name, target, graph, seen))
}

/**
 * How many levels of components hang below `name`.
 *
 * `Infinity` for a name on a cycle, which is the honest answer and is never
 * the one reported: the cycle check runs first and its sentence names the
 * shape, which is the reason.
 */
export function depthOf(name: string, graph: EmbedGraph): number {
  return measure(name, graph, new Set(), new Map())
}

/**
 * One descent, with what it has already measured.
 *
 * `known` is what keeps this linear in the graph rather than in the number of
 * paths through it: a diamond asks the same component's depth once per way in,
 * and five levels of that is the same subtree walked over and over.
 *
 * Only *finite* answers are remembered. An `Infinity` is the on-path guard
 * firing, which is a fact about the route taken and not about the component —
 * and a component whose descent is genuinely endless is on a cycle, so it
 * answers `Infinity` by every route and caching it would buy nothing anyway.
 * That is what lets one memo serve a graph that still has a cycle in it,
 * without touching `depthOf`'s documented contract.
 */
function measure(
  name: string,
  graph: EmbedGraph,
  onPath: Set<string>,
  known: Map<string, number>,
): number {
  if (onPath.has(name)) return Number.POSITIVE_INFINITY
  const remembered = known.get(name)
  if (remembered !== undefined) return remembered

  const edges = graph.get(name) ?? []
  if (edges.length === 0) {
    known.set(name, 0)
    return 0
  }
  const below = new Set([...onPath, name])
  const depth = 1 + Math.max(...edges.map((edge) => measure(edge.name, graph, below, known)))
  if (Number.isFinite(depth)) known.set(name, depth)
  return depth
}

/**
 * How deep `name` already sits below the deepest component that embeds it.
 *
 * The other direction of the same bound (§4.3): saving `page` measures its
 * subtree, and saving `card` measures every component that embeds it. Without
 * this, a five-level tree could be deepened from the bottom, one save at a
 * time, and nothing would ever refuse it.
 *
 * The longest path *into* `name`, walked over the reversed edges — which is
 * the same question `depthOf` asks, pointing the other way. Cycles are cut by
 * what is already on the path; a name on one has no depth in either direction
 * and is refused by `cycleFrom` before this is ever asked.
 */
export function deepestEmbedder(name: string, graph: EmbedGraph): number {
  const parents = new Map<string, string[]>()
  for (const [from, edges] of graph) {
    for (const edge of edges) {
      parents.set(edge.name, [...(parents.get(edge.name) ?? []), from])
    }
  }

  // Remembered per name, for the same reason `measure` is: every component that
  // embeds `card` is asked how far above it sits, and two of them that share an
  // ancestor would walk it twice — which is the same explosion in the other
  // direction. An answer is only kept when nothing beneath it cut a cycle: the
  // guard's `0` is a fact about the route, so a walk that met one is not a
  // measurement of the component.
  const known = new Map<string, number>()

  const up = (at: string, onPath: Set<string>): { levels: number; clean: boolean } => {
    if (onPath.has(at)) return { levels: 0, clean: false }
    const remembered = known.get(at)
    if (remembered !== undefined) return { levels: remembered, clean: true }

    const above = new Set([...onPath, at])
    let deepest = 0
    let clean = true
    for (const parent of parents.get(at) ?? []) {
      const walked = up(parent, above)
      if (!walked.clean) clean = false
      const levels = 1 + walked.levels
      if (levels > deepest) deepest = levels
    }
    if (clean) known.set(at, deepest)
    return { levels: deepest, clean }
  }
  return up(name, new Set()).levels
}
