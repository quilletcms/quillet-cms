import { useEffect, useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { X } from 'lucide-react'
import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']
type EnvironmentView = components['schemas']['EnvironmentView']

/**
 * Whether this visit is the one that follows creating the project (spec §8).
 *
 * Read once, on mount, and then taken out of the history entry: the arrival
 * is what the banner is about, so a reload or a Back to this entry must not
 * find the flag again. Replaced rather than navigated, so nothing reaches the
 * URL and no entry is added; past any blocker, since dropping a flag is not
 * leaving the page.
 */
export function useProjectCreated(): { shown: boolean; dismiss: () => void } {
  const router = useRouter()
  const [shown, setShown] = useState(() => router.state.location.state.projectCreated === true)
  useEffect(() => {
    const { href, state } = router.state.location
    if (state.projectCreated !== true) return
    router.history.replace(href, {}, { ignoreBlocker: true })
  }, [router])
  return { shown, dismiss: () => setShown(false) }
}

/** "1 locale", "2 environments": a count and the word it counts. */
function count(n: number, one: string): string {
  return `${n} ${n === 1 ? one : `${one}s`}`
}

/**
 * What creating the project made, said once, on arrival.
 *
 * The slug is named because it is the one thing the form produced that the
 * person will type again, into the CLI, and it may not be what they typed:
 * it follows the name unless they edited it.
 */
export function ProjectReady({
  project,
  environments,
  onDismiss,
}: {
  project: ProjectView
  environments: readonly EnvironmentView[]
  onDismiss: () => void
}) {
  return (
    <Banner
      tone="success"
      title={`${project.name} is ready`}
      // Top right rather than the row under the text the slot defaults to: a
      // close button belongs in the corner, and there is room for it there.
      className="has-data-[slot=alert-action]:pr-11 *:data-[slot=alert-action]:absolute *:data-[slot=alert-action]:top-1.5 *:data-[slot=alert-action]:right-1.5 *:data-[slot=alert-action]:mt-0"
      action={
        <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={onDismiss}>
          <X aria-hidden="true" />
        </Button>
      }
    >
      {count(project.locales.length, 'locale')} ({project.locales.join(', ')}) and{' '}
      {count(environments.length, 'environment')} (
      {environments.map((environment) => environment.name).join(', ')}). The CLI calls it{' '}
      <code className="font-mono text-foreground">{project.slug}</code>.
    </Banner>
  )
}
