import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { z } from 'zod'
import { ComponentBuilder } from '@/components/builder/component-builder'
import { pageSeedSchema } from '@/components/builder/page-seed'
import { useBreadcrumb } from '@/components/shell/use-shell-slots'

const shell = getRouteApi('/_app/p/$project')

/**
 * `?kind=page` is the door RULING 24 repoints "no page components" at, and the
 * one the New menu's Page entry uses (`components/index.tsx`): a search
 * parameter rather than a second route, because the screen it opens is the
 * same builder with a different starting draft, and URLs do not change.
 */
const search = z.object({ kind: z.enum(['page']).optional() })

export const Route = createFileRoute('/_app/p/$project/components/new')({
  validateSearch: search,
  component: NewComponentPage,
})

/**
 * A component that does not exist yet (§3.1).
 *
 * The same screen with no document: the Name box is enabled and focused, and
 * Save is the `PUT` that creates `_schemas/<name>` before navigating to the
 * edit screen. Nothing is written until then — which is the difference between
 * this and a dialog that asks for a name and creates an empty component on the
 * spot: somebody can build the whole shape and then decide.
 *
 * A route rather than component state because §3.1 makes it one: it has an
 * address, so an unfinished component is somewhere a person can be sent back
 * to, and Back out of it is Back out of a page.
 */
function NewComponentPage() {
  const { project, env } = shell.useLoaderData()
  const { env: urlEnv } = shell.useSearch()
  const { kind } = Route.useSearch()

  useBreadcrumb([
    {
      label: 'Components',
      link: {
        to: '/p/$project/components',
        params: { project: project.slug },
        search: { env: urlEnv },
      },
    },
    { label: kind === 'page' ? 'New page component' : 'New component' },
  ])

  return (
    <ComponentBuilder
      project={project}
      env={env}
      urlEnv={urlEnv}
      name={null}
      doc={null}
      seed={kind === 'page' ? pageSeedSchema() : undefined}
    />
  )
}
