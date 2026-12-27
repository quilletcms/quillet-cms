import { CONTENT, isObject, type Problem } from '../json-schema-problems'
import { PLURAL_CATEGORIES } from '../plural-categories'
import { childrenOf, COMPONENT_KEY } from './field-spec'
import type { BlockSpec, FieldSpec } from './field-spec'

/**
 * Which problem belongs under which control, and which belongs to no control
 * at all.
 *
 * A validation error goes under the field that caused it (spec §9.3), and the
 * form is the first screen in the editor that *has* fields to put one under.
 * What it cannot place still has to be read — a body refused as a whole, a path
 * into a property the schema never named — so the list under the editor keeps
 * those and disappears when there are none.
 *
 * Deepest match wins, by whole segments: a problem about `hero.title` belongs
 * under the Title box inside the Hero fieldset, not under the fieldset, and
 * `hero.unknown` belongs to the fieldset because nothing narrower exists.
 */

export interface Placement {
  /** What to show under each field, by its dotted path below `content`. */
  byField: Map<string, string>
  /** Everything with nowhere to sit, in the order it arrived. */
  unplaced: Problem[]
}

/**
 * Every path a control on the form is responsible for, deepest first.
 *
 * Recursive through the two kinds that hold fields — a group and an embedded
 * component — because a body is as deep as the components it is made of, and a
 * problem can be about `sections.0.cta.link`.
 *
 * A block list is the one place the *body* is consulted: which component sits
 * at index 2 is a fact about the content rather than about the schema, so the
 * slots under a list can only be known from what it is holding. Without a body
 * the list is the deepest slot the schema can name, which is what a caller that
 * has no content — a listing, a test about the schema alone — asks for.
 */
function slotsOf(
  fields: FieldSpec[],
  content: unknown,
  hidden: ReadonlySet<string>,
  prefix = '',
): string[] {
  const paths: string[] = []
  const held = isObject(content) ? content : undefined
  for (const field of fields) {
    const path = prefix === '' ? field.name : `${prefix}.${field.name}`
    const value = held?.[field.name]
    // A field the form is not drawing has no control to put a problem under,
    // so it is not a slot: the problem goes to the list below the editor
    // instead, where it can at least be read (§5).
    if (hidden.has(path)) continue
    paths.push(path)
    for (const sub of childrenOf(field)) paths.push(...slotsOf([sub], value, hidden, path))
    // A plural draws a box per form, and the API refuses a form at
    // `<field>.<form>`: each is a slot, so the sentence lands under its box.
    if (field.kind === 'plural') paths.push(...PLURAL_CATEGORIES.map((form) => `${path}.${form}`))
    if (field.kind !== 'blocks' || !Array.isArray(value)) continue
    value.forEach((item, index) => {
      const block = blockFor(field.blocks, item)
      if (block === undefined) return
      // Never hidden inside a list, as the form draws it (§5).
      paths.push(...slotsOf(block.fields, item, NOTHING_HIDDEN, `${path}.${index}`))
    })
  }
  // Longest first, so `hero.title` is tried before `hero` and the message lands
  // on the box rather than on the group holding it.
  return paths.sort((a, b) => b.length - a.length)
}

/**
 * Which of the allowed components a stored block says it is (§4.2).
 *
 * The same reading the form draws by, so a problem about `sections.1.label`
 * lands on the box the second block actually drew — and a block whose
 * component the list no longer allows contributes no slots, because it has no
 * controls to put one under.
 */
function blockFor(blocks: BlockSpec[], item: unknown): BlockSpec | undefined {
  if (!isObject(item)) return undefined
  return blocks.find((block) => block.component === item[COMPONENT_KEY])
}

/** Everything is drawn: the default locale, and every form with no schema. */
const NOTHING_HIDDEN: ReadonlySet<string> = new Set()

export function placeProblems(
  fields: FieldSpec[],
  problems: Problem[],
  /** The body the fields are drawn against; only a block list needs it. */
  content?: unknown,
  /** The paths the form is not drawing — a shared field on a translation. */
  hidden: ReadonlySet<string> = NOTHING_HIDDEN,
): Placement {
  const slots = slotsOf(fields, content, hidden)
  const byField = new Map<string, string>()
  const unplaced: Problem[] = []

  for (const problem of problems) {
    const slot = slots.find(
      (path) =>
        problem.path === `${CONTENT}.${path}` || problem.path.startsWith(`${CONTENT}.${path}.`),
    )
    if (slot === undefined) {
      unplaced.push(problem)
      continue
    }
    // Two problems about one field are two sentences under it rather than one
    // of them silently going missing: the list below is hidden once everything
    // has found a home, so anything dropped here is dropped for good.
    const said = byField.get(slot)
    byField.set(slot, said === undefined ? problem.message : `${said} ${problem.message}`)
  }

  return { byField, unplaced }
}
