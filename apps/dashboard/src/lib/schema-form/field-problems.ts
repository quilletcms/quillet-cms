import { CONTENT, type Problem } from '../json-schema-problems'
import type { FieldSpec } from './simple-schema'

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

/** Every path a control on the form is responsible for, deepest first. */
function slotsOf(fields: FieldSpec[]): string[] {
  const paths: string[] = []
  for (const field of fields) {
    paths.push(field.name)
    if (field.kind === 'object') {
      for (const sub of field.fields) paths.push(`${field.name}.${sub.name}`)
    }
  }
  // Longest first, so `hero.title` is tried before `hero` and the message lands
  // on the box rather than on the group holding it.
  return paths.sort((a, b) => b.length - a.length)
}

export function placeProblems(fields: FieldSpec[], problems: Problem[]): Placement {
  const slots = slotsOf(fields)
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
