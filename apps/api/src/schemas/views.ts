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
}

/** What `POST …/schemas/{name}/validate` answers. */
export type ValidateResponse = { results: ValidateResult[] }
