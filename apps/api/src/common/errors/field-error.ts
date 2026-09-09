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
 * Maps a Zod error onto the field map. The full dotted path is the key, so a
 * nested value still addresses exactly one input in the form.
 *
 * The first issue per path wins: Zod reports checks in declaration order, so
 * this shows the most fundamental problem ("too short") rather than whichever
 * check happened to run last.
 */
export function zodToFields(error: ZodError): FieldErrors {
  const fields: FieldErrors = {}
  for (const issue of error.issues) {
    const path = issue.path.join('.')
    if (path && !(path in fields)) fields[path] = issue.message
  }
  return fields
}
