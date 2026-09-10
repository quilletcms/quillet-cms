import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'

/**
 * One document, open for editing.
 *
 * The splat is the key: a key is a slash path — `docs/guides/intro` is one
 * document and three segments — so it cannot be a named parameter, which only
 * ever holds one segment.
 *
 * `version` is accepted but unread here: the history panel (Task 9) is what
 * puts it in the address, and a search parameter a route does not declare is
 * stripped on the way through — so declaring it now is what keeps a link to a
 * past version survivable.
 */
const search = z.object({
  locale: z.string().optional(),
  version: z.number().int().optional(),
})

export const Route = createFileRoute('/_app/p/$project/docs/$')({
  validateSearch: search,
  component: DocumentPage,
})

/** A placeholder: the editors themselves land in the next commit. */
function DocumentPage() {
  const { _splat } = Route.useParams()
  return <p>{_splat}</p>
}
