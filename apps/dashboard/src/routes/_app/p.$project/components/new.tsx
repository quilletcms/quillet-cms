import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { ComponentBuilder } from '@/components/builder/component-builder'
import { useBreadcrumb } from '@/components/shell/use-shell-slots'

const shell = getRouteApi('/_app/p/$project')

export const Route = createFileRoute('/_app/p/$project/components/new')({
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

  useBreadcrumb([
    {
      label: 'Components',
      link: {
        to: '/p/$project/components',
        params: { project: project.slug },
        search: { env: urlEnv },
      },
    },
    { label: 'New component' },
  ])

  return <ComponentBuilder project={project} env={env} urlEnv={urlEnv} name={null} doc={null} />
}
