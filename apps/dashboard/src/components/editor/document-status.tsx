import { ContentStatus } from '@/components/content/content-status'
import { contentStatus, type ContentState } from '@/components/content/content-status-state'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'

/**
 * The editor's words for the three states (spec §5.3). The index says
 * "Changed" in a column headed Status; here the pill stands alone beside the
 * breadcrumb, so it says against what.
 */
const LABEL: Partial<Record<ContentState, string>> = { changed: 'Changed since published' }

/** The pill around the dot and word, from the mockup's page bar. */
const PILL =
  'inline-flex items-center rounded-full border px-2.5 py-0.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50'

/**
 * What the tooltip says: the version on screen, and — when it is not the one
 * readers get — the one they do.
 */
function versionNote(version: number, published: number | null, state: ContentState): string {
  return state === 'changed' && published !== null
    ? `Version ${version} · version ${published} is published`
    : `Version ${version}`
}

/**
 * Where the open document stands, on the page bar after the breadcrumb.
 *
 * The same three states the index shows (`contentStatus`), read off the
 * document the API last served rather than set by a publish that just
 * succeeded — so it cannot claim something is live that somebody else has
 * since taken down. The version number used to sit on the bar as `v4`; it is
 * a detail of the state rather than a fact of its own, so it is in the
 * tooltip.
 *
 * A focusable span rather than a button, as `FallbackBadge` is: there is
 * nothing to press, and the tab stop is what keeps the version reachable
 * without a pointer.
 */
export function DocumentStatus({
  version,
  publishedVersion,
}: {
  version: number | null
  publishedVersion: number | null
}) {
  const state = contentStatus({ version, publishedVersion })
  const word = <ContentStatus status={state} label={LABEL[state]} />
  // Nothing saved yet is no version to name, and a tooltip with nothing in it
  // would be a tab stop that says nothing.
  if (version === null) return <span className={PILL}>{word}</span>

  return (
    // Its own provider, as `FallbackBadge` carries one: this dashboard has no
    // provider at the root, and a `Tooltip` without one never opens.
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className={PILL}>
            {word}
          </span>
        </TooltipTrigger>
        <TooltipContent>{versionNote(version, publishedVersion, state)}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
