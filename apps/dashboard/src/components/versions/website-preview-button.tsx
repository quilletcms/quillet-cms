import { useId } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ExternalLink } from 'lucide-react'
import { errorMessage } from '@/api/errors'
import { environmentsQuery } from '@/api/hooks/environments'
import { useMintPreviewToken } from '@/api/hooks/preview'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { copy } from '@/lib/copy'
import { NARROW, useMediaQuery } from '@/lib/use-media-query'

/** The button's name, which is also its tooltip once the words are hidden. */
const LABEL = 'Preview on website'

export interface WebsitePreviewButtonProps {
  slug: string
  env: string
  /** The document to open — the key the API mints the token against. */
  documentKey: string
  locale: string
}

/**
 * Opens this document's draft on the customer's own site (spec §7).
 *
 * **The tab is opened in the click handler, before anything is awaited.** A
 * browser only allows a script to open a window while it is handling a user
 * gesture; opening one after the mint resolved would be a pop-up, silently
 * blocked in every browser that matters. So the gesture opens a blank tab, the
 * mint happens behind it, and the tab is navigated when the answer lands — the
 * same shape an OAuth start uses, and for the same reason.
 *
 * A failure closes that tab rather than leaving a blank one in front of the
 * message explaining it, and the message is shown here, beside the button that
 * failed. The token is never rendered: it is handed to `location.replace` and
 * nothing else, so it is not in the DOM for a screenshot or a screen reader to
 * pick up, and `opener` is cleared so the site cannot reach back into the
 * dashboard.
 *
 * Below 1025 px the words move into a tooltip and the icon stands alone. The
 * top bar is a fixed 56 px row beside a 280 px sidebar (`AppShell`), and with
 * the locale switcher, Save, the publish controls and History already in it a
 * sixth worded button pushes the whole shell sideways — which `expectToFit`
 * catches on every editor screen at 1024. `sr-only` rather than `hidden`, so
 * the button is still called **Preview on website** by anything that reads
 * names, and the same words are on screen for a pointer.
 */
export function WebsitePreviewButton({
  slug,
  env,
  documentKey,
  locale,
}: WebsitePreviewButtonProps) {
  const environments = useQuery(environmentsQuery(slug))
  const mint = useMintPreviewToken(slug, env)
  const hintId = useId()
  const narrow = useMediaQuery(NARROW)

  // `?? null` rather than a guess while the list is loading: the button is
  // enabled only on a *known* preview URL, which is the same rule owner-only
  // UI follows (R31). The list is loaded by the shell route before the editor
  // renders, so in practice this is never pending.
  const previewUrl = environments.data?.find((row) => row.key === env)?.previewUrl ?? null
  const blocked = previewUrl === null ? copy.setPreviewUrlFirst : null
  const failure = mint.error === null ? null : errorMessage(mint.error)
  // The rule that gates the button outranks its own name: a person who cannot
  // press it needs to know why more than they need to know what it is called.
  const tip = blocked ?? (narrow ? LABEL : null)

  const button = (
    <Button
      variant="outline"
      size="sm"
      // `aria-disabled` rather than `disabled`, the trade Publish and Save
      // make: a keyboard user can still land on it and hear why it does
      // nothing, and a `disabled` button cannot take focus at all.
      aria-disabled={blocked !== null || mint.isPending || undefined}
      className="aria-disabled:opacity-70"
      aria-describedby={blocked === null ? undefined : hintId}
      onClick={() => {
        if (blocked !== null || mint.isPending) return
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
      }}
    >
      <ExternalLink aria-hidden="true" />
      <span className={narrow ? 'sr-only' : undefined}>{LABEL}</span>
    </Button>
  )

  return (
    <>
      {tip === null ? (
        button
      ) : (
        // Its own provider, as `FallbackBadge` carries one: this dashboard has
        // no provider at the root, and a `Tooltip` without one never opens.
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>{button}</TooltipTrigger>
            <TooltipContent>{tip}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
      {/* Beside the tooltip rather than instead of it: a tooltip is a pointer
          affordance, and the rule that gates the button has to be readable
          without one (R18(c)). */}
      {blocked === null ? null : (
        <span id={hintId} className="sr-only">
          {blocked}
        </span>
      )}
      {failure === null ? null : (
        <p role="alert" className="text-sm text-destructive">
          {failure}
        </p>
      )}
    </>
  )
}
