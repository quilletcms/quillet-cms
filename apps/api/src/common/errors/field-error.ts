import { HttpException, HttpStatus } from '@nestjs/common'
import type { ZodError } from 'zod'

/** One human-readable message per input, keyed by the input's field path. */
export type FieldErrors = Record<string, string>

/** The exact body the dashboard reads to place a message under each input. */
export type FieldErrorBody = {
  error: 'validation_failed'
  message: string
  fields: FieldErrors
}

/**
 * Thrown for *any* input problem — malformed, missing, or rejected by a rule
 * only the database knows (a taken email, say). 422 rather than 400 so the
 * dashboard can tell "your fields need attention" apart from a malformed
 * request it should not try to render field-by-field.
 */
export class FieldValidationException extends HttpException {
  constructor(fields: FieldErrors, message = 'Some fields need your attention.') {
    const body: FieldErrorBody = { error: 'validation_failed', message, fields }
    super(body, HttpStatus.UNPROCESSABLE_ENTITY)
  }
}

/**
 * Where an issue with no path goes.
 *
 * A body that is an array or a scalar — `sync/bulk`'s `documents`, a publish's
 * `documents` — fails at the root, and `issue.path` is empty for it. Dropped,
 * those refusals produced `fields: {}`: a 422 that said something was wrong and
 * named nothing at all, which a form cannot render and a CLI cannot report.
 * `_form` is not a field name any request has, so it can never collide with one.
 */
export const FORM_FIELD = '_form'

/**
 * Maps a Zod error onto the field map. The full dotted path is the key, so a
 * nested value still addresses exactly one input in the form; an issue about
 * the body as a whole is filed under `_form`.
 *
 * The first issue per path wins: Zod reports checks in declaration order, so
 * this shows the most fundamental problem ("too short") rather than whichever
 * check happened to run last.
 */
export function zodToFields(error: ZodError): FieldErrors {
  const fields: FieldErrors = {}
  for (const issue of error.issues) {
    // A strict object refuses every unknown key in one issue, whose own path
    // is the *object* — so the generic branch would file "Unrecognized keys:
    // colour, size" under `_form`, or under the parent field, and a form
    // could not place it. One message per offending key instead, each under
    // the key it is about.
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) {
        const path = [...issue.path, key].join('.')
        if (!(path in fields)) fields[path] = 'Unknown field.'
      }
      continue
    }
    const path = issue.path.join('.') || FORM_FIELD
    if (!(path in fields)) fields[path] = issue.message
  }
  return fields
}
