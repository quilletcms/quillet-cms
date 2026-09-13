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
  const shared = new Set<string>()
  walk(schema, refs, '', new Set(), shared)
  return shared
}

function walk(
  schema: unknown,
  refs: Record<string, unknown>,
  prefix: string,
  entered: Set<string>,
  shared: Set<string>,
): void {
  if (!isObject(schema)) return
  const properties = isObject(schema.properties) ? schema.properties : {}
  for (const [name, property] of Object.entries(properties)) {
    if (!isObject(property)) continue
    const path = prefix === '' ? name : `${prefix}.${name}`
    if (extensionOf(property).translatable === false) {
      shared.add(path)
      // No deeper: the whole subtree comes from the default locale, and a
      // path under a shared path is the same fact said twice.
      continue
    }
    const ref = bareRefNames({ $ref: property.$ref })[0]
    if (ref !== undefined) {
      // A component that embeds itself is refused at save (§4.3); here it is
      // simply not followed twice, so a stale body cannot hang the walk.
      if (entered.has(ref)) continue
      walk(refs[ref], refs, path, new Set([...entered, ref]), shared)
      continue
    }
    if (property.type === 'object' && isObject(property.properties)) {
      walk(property, refs, path, entered, shared)
    }
  }
}
