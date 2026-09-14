import type { FieldErrors } from '../common/errors/field-error'

/**
 * What the validate action found about one document.
 *
 * `fields` is the same map a 422 carries, keyed the same way (`content.<dotted
 * path>`), so the dashboard renders a report and a refused save with one piece
 * of code. It is empty rather than absent for a valid document: a client
 * iterating the results should not have to ask whether the key is there.
 */
export type ValidateResult = {
  key: string
  locale: string
  valid: boolean
  fields: FieldErrors
  /**
   * The document's stored label (§8.3), so the Instances sheet this report
   * doubles as can name a row by its content rather than by its key.
   */
  preview: string | null
}

/** What `POST …/schemas/{name}/validate` answers. */
export type ValidateResponse = { results: ValidateResult[] }

/**
 * One schema of an environment, as a list of them describes it.
 *
 * The two version numbers rather than one, because the gap between them is the
 * whole state an author acts on: a schema whose draft is ahead of what is live
 * is one the documents under it are already being measured against on save and
 * are not yet being measured against on publish. `null` on either side is an
 * absence — a schema nobody has published has no published version.
 */
export type SchemaSummary = {
  name: string
  /** The current (draft) version number, or `null` when there is none. */
  version: number | null
  /** The version delivery serves, or `null` while nothing is live. */
  publishedVersion: number | null
  /** How many json documents this schema is in force for. */
  documents: number
  /** The draft body's root `title`, else the document's, else `null`. */
  title: string | null
  /** How many root properties the draft declares. */
  fields: number
  /** The components this one reaches by bare `$ref`, direct only, sorted. */
  embeds: string[]
  /** Whether it has exactly one instance, at `_singletons/<name>` (§6.6). */
  singleton: boolean
  /** Whether it describes a page: `x-quillet.page` (design §3.2). */
  page: boolean
}

/** What `GET …/schemas` answers. */
export type SchemasView = { items: SchemaSummary[] }
