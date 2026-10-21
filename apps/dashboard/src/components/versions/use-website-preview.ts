import { useQuery } from '@tanstack/react-query'
import { errorMessage } from '@/api/errors'
import { environmentsQuery } from '@/api/hooks/environments'
import { useMintPreviewToken } from '@/api/hooks/preview'
import { copy } from '@/lib/copy'

export interface WebsitePreviewTarget {
  slug: string
  env: string
  /** The document to open — the key the API mints the token against. */
  documentKey: string
  locale: string
}

/**
 * Opening this document's draft on the customer's own site (spec §7), as
 * whatever control offers it — today the editor's Preview menu, item "On
 * website" (dashboard redesign §5.3).
 *
 * A hook rather than the button it used to be, because the menu that offers
 * it closes on the press and takes its items with it: what has to outlive
 * the menu — the mint in flight, and the sentence when it fails — lives with
 * whoever renders the menu.
 *
 * **The tab is opened in `open` itself, before anything is awaited.** A
 * browser only allows a script to open a window while it is handling a user
 * gesture; opening one after the mint resolved would be a pop-up, silently
 * blocked in every browser that matters. So the gesture opens a blank tab, the
 * mint happens behind it, and the tab is navigated when the answer lands — the
 * same shape an OAuth start uses, and for the same reason. Call it from the
 * press's own handler.
 *
 * A failure closes that tab rather than leaving a blank one in front of the
 * message explaining it. The token is never rendered: it is handed to
 * `location.replace` and nothing else, so it is not in the DOM for a
 * screenshot or a screen reader to pick up, and `opener` is cleared so the
 * site cannot reach back into the dashboard.
 */
export function useWebsitePreview({ slug, env, documentKey, locale }: WebsitePreviewTarget) {
  const environments = useQuery(environmentsQuery(slug))
  const mint = useMintPreviewToken(slug, env)

  // `?? null` rather than a guess while the list is loading: the press is
  // offered only on a *known* preview URL, which is the same rule owner-only
  // UI follows (R31). The list is loaded by the shell route before the editor
  // renders, so in practice this is never pending.
  const previewUrl = environments.data?.find((row) => row.key === env)?.previewUrl ?? null

  return {
    /** Why it cannot be pressed at all, or `null` when it can. */
    blocked: previewUrl === null ? copy.setPreviewUrlFirst : null,
    /** A mint is in flight; a second press would open a second tab. */
    pending: mint.isPending,
    /** The API's sentence for the last failed mint, or `null`. */
    failure: mint.error === null ? null : errorMessage(mint.error),
    open() {
      if (previewUrl === null || mint.isPending) return
      mint.reset()
      // Synchronously, inside the gesture. `''` rather than a URL: there is
      // nothing to show until the mint lands, and a real address here would
      // be a second request for a page about to be replaced.
      const tab = window.open('', '_blank')
      if (tab) tab.opener = null
      mint
        .mutateAsync({ key: documentKey, locale })
        .then(({ url }) => {
          // `replace`, so the blank page is not a back-button stop.
          if (tab) tab.location.replace(url)
        })
        .catch(() => {
          tab?.close()
        })
    },
  }
}
