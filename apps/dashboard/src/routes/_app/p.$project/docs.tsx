import { createFileRoute, getRouteApi, Outlet, useMatches } from '@tanstack/react-router'
import { z } from 'zod'
import { DocumentTree } from '@/components/docs/tree'
import { SidebarSlot } from '@/components/shell/slots'
import { useBreadcrumb } from '@/components/shell/use-shell-slots'
import { folderOf, isValidPrefix } from '@/lib/key'
import { prefixSegments } from '@/lib/tree'

/**
 * The documents of one project, in one environment.
 *
 * A layout rather than a page: the tree belongs to every screen below this one,
 * so it is mounted into the sidebar here and stays put while the editor comes
 * and goes underneath it. What is drawn in the content area is the `<Outlet/>`
 * — the folder summary at `/docs`, and the editor once a document is open.
 *
 * The folder in view is `?prefix=` rather than component state, which is what
 * makes an opened folder a link somebody can send, survive a reload, and share
 * one answer with the breadcrumb and the summary.
 */
const shell = getRouteApi('/_app/p/$project')

/**
 * Either the root or a slash-terminated key. Validated rather than shrugged at,
 * because a `?prefix=` that is not a folder would otherwise show an empty tree
 * that looks exactly like an empty folder.
 *
 * Optional rather than defaulted to `''`: a default is written back into the
 * location, so every address under the shell would grow a `?prefix=` it never
 * asked for — including the ones that are not about a folder at all. The root
 * is the absence of the parameter, and `?? ''` is where that is read.
 */
const search = z.object({
  prefix: z.string().refine(isValidPrefix, 'That is not a folder in this project.').optional(),
})

export const Route = createFileRoute('/_app/p/$project/docs')({
  validateSearch: search,
  component: DocumentsLayout,
})

/**
 * The key of the document open underneath this layout, or `undefined` when the
 * content area is the folder summary.
 *
 * Found by walking the matches rather than by `useMatch({ from: '…/docs/$' })`:
 * that route is Task 7's to add, and `from` is checked against the generated
 * route tree, so naming a route that does not exist yet would not compile.
 * Matching on the id's tail is the same question asked in a way that survives
 * the route arriving later — and answers `undefined` until it does.
 */
function useOpenDocumentKey(): string | undefined {
  const matches = useMatches()
  const editor = matches.find((match) => match.routeId.endsWith('/docs/$'))
  return (editor?.params as { _splat?: string } | undefined)?._splat
}

function DocumentsLayout() {
  const { project, env } = shell.useLoaderData()
  const { prefix: urlPrefix, env: urlEnv } = Route.useSearch()
  const openDocumentKey = useOpenDocumentKey()

  // What the tree, the breadcrumb and the summary all mean by "the folder in
  // view". `?prefix=` still decides it — that is what makes an opened folder a
  // link somebody can send — but a document open with nothing said about the
  // prefix is not a person standing at the root: they are standing in the
  // folder that document lives in, and the tree should say so.
  const prefix = urlPrefix ?? (openDocumentKey === undefined ? '' : folderOf(openDocumentKey))

  // One caller for the whole tree, as the shell requires — and only what comes
  // after the project, because the top bar always draws the project itself.
  useBreadcrumb(
    prefixSegments(prefix).map((segment) => ({
      label: segment.name,
      link: {
        to: '/p/$project/docs',
        params: { project: project.slug },
        search: { env: urlEnv, prefix: segment.prefix },
      },
    })),
  )

  return (
    <>
      <SidebarSlot>
        <DocumentTree project={project} env={env.key} urlEnv={urlEnv} prefix={prefix} />
      </SidebarSlot>
      <Outlet />
    </>
  )
}
