import { z } from 'zod'
import { VIEWS } from './work-queue-view'

/**
 * What the content index is showing, all of it optional and all of it
 * linkable (content-index design §5.4, feature review §3).
 *
 * Here rather than inline in the route because the address is now read in two
 * places: the route validates it, and the editor recalls it to offer a way back
 * to the list. Two spellings of one contract is how a remembered filter ends up
 * being one the index cannot accept.
 *
 * Each field catches its own bad value instead of the object failing as a
 * whole: this is also read back out of storage a person can edit, and one
 * nonsense filter must not throw away the rest of somebody's list.
 */
export const indexSearchSchema = z.object({
  q: z.string().optional().catch(undefined),
  type: z.enum(['page', 'document', 'instance', 'schema']).optional().catch(undefined),
  /**
   * The Status filter (spec §5.2), in the words the select uses rather than
   * `ContentState`'s: an address is read by people, and `?status=published`
   * says what `?status=live` would leave them to translate.
   */
  status: z.enum(['published', 'changed', 'draft']).optional().catch(undefined),
  /**
   * Every sort the index has ever written, kept although Key, Version and
   * Created are no longer columns (spec §5.2's ruling): the Sort by select
   * offers all five, so a remembered address or an old link still opens the
   * list it named.
   */
  sort: z.enum(['title', 'key', 'version', 'createdAt', 'updatedAt']).optional().catch(undefined),
  dir: z.enum(['asc', 'desc']).optional().catch(undefined),
  /** Which kind of unfinished work is on screen; absent is All content. */
  view: z.enum(VIEWS).optional().catch(undefined),
  /** Two filters the *server* applies, so they narrow the view and not a page of it. */
  locale: z.string().optional().catch(undefined),
  schema: z.string().optional().catch(undefined),
})

export type IndexSearch = z.infer<typeof indexSearchSchema>

/**
 * The index's own search, plus the folder the layout above it owns — a list
 * standing in a folder is a different list, so coming back has to stand there
 * too.
 */
export type IndexAddress = IndexSearch & { prefix?: string }

/**
 * Where the content index was left, so coming back is coming back.
 *
 * An editor working a view opens an entry, fixes it and returns — and the
 * plain index is not where they were: the view, the folder, the locale, the
 * content type and the ordering are all part of the list they had. Only the
 * *address* is remembered, never the rows: the rows are the server's answer and
 * are stale by the time anybody comes back.
 *
 * `sessionStorage`, not `localStorage`. The memory is for this tab's trip out
 * and back, and it should die with the tab: a "Back to list" that led to a view
 * somebody chose last Tuesday, in a window they have since forgotten about,
 * would be worse than no link at all.
 */
const keyFor = (slug: string, env: string) => `quillet:index:${slug}:${env}`

/**
 * Per project *and* environment, because they are different lists: `staging`
 * and `main` hold different content, so a view of one says nothing about the
 * other.
 */
export function rememberIndexAddress(slug: string, env: string, search: IndexAddress): void {
  const address = clean(search)
  try {
    // Nothing worth coming back to is nothing to remember: a stale link to the
    // plain index would offer a journey somebody is already at the end of.
    if (Object.keys(address).length === 0) window.sessionStorage.removeItem(keyFor(slug, env))
    else window.sessionStorage.setItem(keyFor(slug, env), JSON.stringify(address))
  } catch {
    // A private window, or site data blocked. This is a convenience, and a
    // convenience must never be the reason a screen fails to draw.
  }
}

/** The address last left, or `null` — which every caller reads as "no link". */
export function recallIndexAddress(slug: string, env: string): IndexAddress | null {
  let raw: string | null
  try {
    raw = window.sessionStorage.getItem(keyFor(slug, env))
  } catch {
    return null
  }
  if (raw === null) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    // Not JSON any more, so not ours: there is nothing to go back to.
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
  const address = clean(parsed as Record<string, unknown>)
  return Object.keys(address).length === 0 ? null : address
}

/**
 * The address as the index would accept it, and nothing else.
 *
 * Validated on the way in *and* on the way out, because this is storage a
 * person can edit and the values are fed straight into a `Link`'s `search`: a
 * remembered filter the route would refuse is an error page rather than a list.
 */
function clean(search: Record<string, unknown>): IndexAddress {
  const parsed = indexSearchSchema.parse(search)
  const address: Record<string, string> = {}
  for (const [field, value] of Object.entries(parsed)) {
    if (typeof value === 'string' && value !== '') address[field] = value
  }
  // A folder on its own is not a list somebody chose: it is where the tree
  // already is, and the tree is on screen beside the editor. So the prefix is
  // remembered as part of a list and never as the whole of one.
  const prefix = search.prefix
  if (Object.keys(address).length > 0 && typeof prefix === 'string' && prefix !== '') {
    address.prefix = prefix
  }
  return address as IndexAddress
}
