import { createFileRoute, getRouteApi } from '@tanstack/react-router'

/**
 * The documents of one project, in one environment.
 *
 * A placeholder for now: Task 6 builds the tree that goes in the sidebar slot
 * and the folder summary that goes here. What it already proves is the shape
 * every page under the shell has — it reads the project and the resolved
 * environment from the shell's loader rather than fetching either again.
 */
const shell = getRouteApi('/_app/p/$project')

export const Route = createFileRoute('/_app/p/$project/docs')({
  component: DocumentsPage,
})

function DocumentsPage() {
  const { env } = shell.useLoaderData()
  return <h1 className="font-heading text-lg font-medium">Documents in {env.name}</h1>
}
