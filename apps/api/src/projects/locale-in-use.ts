import { HttpException, HttpStatus } from '@nestjs/common'

/** How many live documents one locale being removed still holds. */
export type LocaleUse = { locale: string; documents: number }

/** One live document standing in the way, named by where it is. */
export type LocaleReferrer = { env: string; key: string }

/** The body a locale removal refused for being in use sees. */
export type LocaleInUseBody = {
  error: 'in_use'
  message: string
  usedBy: LocaleReferrer[]
}

/**
 * "Remove the 12 documents in de first." — one clause per locale, so a request
 * that dropped two at once is told about both rather than about whichever the
 * query happened to count first.
 */
export function localeInUseMessage(uses: LocaleUse[]): string {
  const clauses = uses.map(
    ({ locale, documents }) =>
      `the ${documents} ${documents === 1 ? 'document' : 'documents'} in ${locale}`,
  )
  return `Remove ${joinAnd(clauses)} first.`
}

function joinAnd(parts: string[]): string {
  if (parts.length <= 1) return parts.join('')
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

/**
 * A project update refused because a locale it drops still has documents.
 *
 * The same code as a referenced document's refusal, `in_use`, because it is the
 * same kind of answer: the request is exactly what the caller meant and the
 * state of the content is what says no. 409 rather than 422 for the same
 * reason — nothing in the body is wrong, and the fix is to edit *documents*.
 * `usedBy` names environments and keys rather than key and locale, because
 * the locale is the one thing the caller already knows.
 */
export class LocaleInUseException extends HttpException {
  constructor(uses: LocaleUse[], usedBy: LocaleReferrer[]) {
    const body: LocaleInUseBody = { error: 'in_use', message: localeInUseMessage(uses), usedBy }
    super(body, HttpStatus.CONFLICT)
  }
}
