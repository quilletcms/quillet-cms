import { isSchemaKey } from './key'

/**
 * What kind of thing a listing row is (spec §2).
 *
 * Three answers rather than the two the API has. To the API every row is a
 * document; to a person a schema is a rule, an instance is a page made from
 * one, and a document is neither — and the sidebar, the table's Type column and
 * its filter all have to agree about which is which.
 */
export type ContentKind = 'document' | 'instance' | 'schema'

/** In the order a reader meets them, which is the order the filter offers. */
export const KINDS: readonly ContentKind[] = ['document', 'instance', 'schema']

/**
 * What each is called on screen.
 *
 * "Component instance" rather than "Instance", and the qualifier earns its
 * length: the New menu already calls it that, and in the sidebar and the index
 * — where the row beside it could be any of the three — an unqualified
 * "instance" does not say what it is an instance of.
 *
 * On a component's own page the shorter word is right and stays: everything
 * there is about that one component, so "New instance" and "No instances yet"
 * have nothing to be confused with.
 */
export const KIND_LABEL: Record<ContentKind, string> = {
  document: 'Document',
  instance: 'Component instance',
  schema: 'Schema',
}

/**
 * The kind, from what every listing row already carries — no request of its own,
 * and no second opinion about a binding the API has already resolved.
 *
 * The order is the rule: a key under `_schemas/` is a schema whatever else is
 * true of it, because that is where the API keeps rules and nothing else.
 */
export function kindOf(row: { key: string; effectiveSchema: string | null }): ContentKind {
  if (isSchemaKey(row.key)) return 'schema'
  return row.effectiveSchema === null ? 'document' : 'instance'
}
