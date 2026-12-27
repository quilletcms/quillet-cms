import { isObject } from './json-schema-problems'
import { extensionOf } from './schema-form/field-spec'
import { bareRefNames } from './schema-refs'

/**
 * The dotted paths a component declares shared rather than translated (§5).
 *
 * Used by the editor to draw nothing at a shared path on a non-default locale,
 * and by the client-side validation to merge as the API merges — at a shared
 * path the default locale's value is the result whatever the translation holds.
 *
 * Arrays stop the walk, which is the design's own rule rather than an
 * omission: v1 merges an array as a whole, so a flag inside a List or a Block
 * list has nothing to act on, and collecting a path under one would hide a
 * field the form must still draw.
 */
export function sharedPathsOf(schema: unknown, refs: Record<string, unknown> = {}): Set<string> {
  return collect(schema, refs).shared
}

/**
 * The dotted paths whose value falls back as one: every plural field.
 *
 * A translation holds its own forms or inherits the default locale's, never a
 * mix (`deepMergeWithFallbacks`), so the merge has to be told where they are.
 * Walked as the shared paths are, and for the same reason no deeper than an
 * array: a list merges whole, so a plural inside one falls back whole already.
 * A plural that is also shared is left to the shared rule, which wins.
 */
export function wholePathsOf(schema: unknown, refs: Record<string, unknown> = {}): Set<string> {
  return collect(schema, refs).whole
}

/** Both sets, from one walk. */
function collect(
  schema: unknown,
  refs: Record<string, unknown>,
): { shared: Set<string>; whole: Set<string> } {
  const found = { shared: new Set<string>(), whole: new Set<string>() }
  walk(schema, refs, '', new Set(), found)
  return found
}

function walk(
  schema: unknown,
  refs: Record<string, unknown>,
  prefix: string,
  entered: Set<string>,
  found: { shared: Set<string>; whole: Set<string> },
): void {
  if (!isObject(schema)) return
  const properties = isObject(schema.properties) ? schema.properties : {}
  for (const [name, property] of Object.entries(properties)) {
    if (!isObject(property)) continue
    const path = prefix === '' ? name : `${prefix}.${name}`
    const extension = extensionOf(property)
    if (extension.translatable === false) {
      found.shared.add(path)
      // No deeper: the whole subtree comes from the default locale, and a
      // path under a shared path is the same fact said twice.
      continue
    }
    if (extension.widget === 'plural') {
      // Its keys are forms rather than fields: nothing below it to walk.
      found.whole.add(path)
      continue
    }
    const ref = bareRefNames({ $ref: property.$ref })[0]
    if (ref !== undefined) {
      // A component that embeds itself is refused at save (§4.3); here it is
      // simply not followed twice, so a stale body cannot hang the walk.
      if (entered.has(ref)) continue
      walk(refs[ref], refs, path, new Set([...entered, ref]), found)
      continue
    }
    if (property.type === 'object' && isObject(property.properties)) {
      walk(property, refs, path, entered, found)
    }
  }
}
