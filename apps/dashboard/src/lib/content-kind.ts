import { isSchemaKey } from './key'

/**
 * What kind of thing a listing row is (spec §2).
 *
 * Four answers rather than the two the API has. To the API every row is a
 * document; to a person a schema is a rule, an instance is a page made from
 * one, a page is the more specific case of an instance whose component is
 * itself a page (`x-quillet.page`), and a document is neither — and the
 * sidebar, the table's Type column and its filter all have to agree about
 * which is which.
 */
export type ContentKind = 'page' | 'document' | 'instance' | 'schema'

/** In the order a reader meets them, which is the order the filter offers. */
export const KINDS: readonly ContentKind[] = ['page', 'document', 'instance', 'schema']

/**
 * What each is called on screen.
 *
 * "Component instance" rather than "Instance", and the qualifier earns its
 * length: the New menu already calls it that, and in the sidebar and the index
 * — where the row beside it could be any of the four — an unqualified
 * "instance" does not say what it is an instance of.
 *
 * On a component's own page the shorter word is right and stays: everything
 * there is about that one component, so "New instance" and "No instances yet"
 * have nothing to be confused with.
 */
export const KIND_LABEL: Record<ContentKind, string> = {
  page: 'Page',
  document: 'Document',
  instance: 'Component instance',
  schema: 'Schema',
}

/**
 * The components that describe pages, from the schema listing.
 *
 * A set rather than a repeated scan: `kindOf` is asked once per row of a
 * listing that can hold five hundred, and the answer is the same question every
 * time. Built from `SchemaSummary.page`, which the API derives — the dashboard
 * never reads a schema body to decide this.
 */
export function pageNamesOf(items: { name: string; page: boolean }[]): ReadonlySet<string> {
  return new Set(items.filter((item) => item.page).map((item) => item.name))
}

/**
 * The kind, from what every listing row already carries plus the set of
 * component names the schema listing has flagged as pages — no second opinion
 * about a binding the API has already resolved, and no guess from a key
 * prefix.
 *
 * The order is the rule, and it has four steps. A key under `_schemas/` is a
 * schema whatever else is true of it, because that is where the API keeps
 * rules and nothing else. A page is a component instance too — it is the
 * *more specific* answer to "what is this row", which is why it is asked
 * before the plain instance case.
 *
 * `pages` empty is a real state, not an error: the schema listing is its own
 * query, and until it answers a page reads as the instance it also is. Never
 * as a document — that would move rows between sidebar sections as a request
 * settles, which looks like the page jumping under the cursor.
 */
export function kindOf(
  row: { key: string; effectiveSchema: string | null },
  pages: ReadonlySet<string>,
): ContentKind {
  if (isSchemaKey(row.key)) return 'schema'
  if (row.effectiveSchema === null) return 'document'
  return pages.has(row.effectiveSchema) ? 'page' : 'instance'
}
