import { useCallback, useState } from 'react'
import { createFileRoute, getRouteApi, Outlet, useMatch } from '@tanstack/react-router'
import { z } from 'zod'
import { useDocument } from '@/api/hooks/documents'
import { ContentSections } from '@/components/docs/content-sections'
import { SidebarSlot } from '@/components/shell/slots'
import { useBreadcrumb, useShellPanel } from '@/components/shell/use-shell-slots'
import type { Crumb } from '@/components/shell/breadcrumb'
import { folderOf, isValidPrefix } from '@/lib/key'
import { leafName, prefixSegments } from '@/lib/tree'

/**
 * The documents of one project, in one environment.
 *
 * A layout rather than a page: the tree belongs to every screen below this one,
 * so it is mounted into the shell's panel here and stays put while the editor
 * comes and goes beside it. What is drawn in the content area is the
 * `<Outlet/>` — the folder summary at `/content`, and the editor once a
 * document is open.
 *
 * The folder the *page* is about is `?prefix=` rather than component state,
 * which is what makes it a link somebody can send, survive a reload, and share
 * one answer with the breadcrumb and the summary. Which folders the tree has
 * unfolded is the tree's own business, and is state here.
 */
const shell = getRouteApi('/_app/p/$project')

/**
 * Either the root or a slash-terminated key. Anything else — a hand-edited
 * `?prefix=/nope`, a stale link to a key that was never a folder — is read as
 * the root rather than refused: a refusal here throws into the route's error
 * boundary, and "Something went wrong" over a whole screen is a worse answer
 * to a bad address than the root of the tree. The root is not a lie, either:
 * a prefix that is not a folder has nothing under it, and the tree at the
 * root is where somebody can find what they were looking for.
 *
 * Anything at all is accepted on the way in, because the router's search
 * parser decodes anything JSON-shaped before this runs: `?prefix=123` arrives
 * as a number, `?prefix=null` as `null`, `?prefix=true` as a boolean. A schema
 * that asked for a string first would refuse those before the transform had
 * its say — and refusing is the error page this exists to avoid. `z.custom`
 * with no check is how that is said without loosening the *type*: `z.unknown`
 * would let a `Link` set `prefix: 42` and compile, and the input stays
 * `string | undefined` for every `search={…}` in the app.
 *
 * Optional rather than defaulted to `''`: a default is written back into the
 * location, so every address under the shell would grow a `?prefix=` it never
 * asked for — including the ones that are not about a folder at all. The root
 * is the absence of the parameter, and `?? ''` is where that is read.
 */
const search = z.object({
  prefix: z
    .custom<string | undefined>()
    .optional()
    .transform((prefix) =>
      typeof prefix === 'string' && isValidPrefix(prefix) ? prefix : undefined,
    ),
})

export const Route = createFileRoute('/_app/p/$project/content')({
  validateSearch: search,
  component: DocumentsLayout,
})

/**
 * The key and locale of the document open underneath this layout, or an
 * `undefined` key when the content area is the folder summary.
 *
 * `shouldThrow: false` is what makes one hook answer both cases: the editor
 * route is checked against the generated tree — so a typo in the id is a
 * compile error and `params._splat` is typed rather than cast — and the
 * absence of a match is an answer here, not a failure. The locale is the
 * address's own, which may be absent or empty; the caller supplies the default.
 */
function useOpenDocument(): { key: string | undefined; locale: string | undefined } {
  const match = useMatch({ from: '/_app/p/$project/content/$', shouldThrow: false })
  return { key: match?.params._splat, locale: match?.search.locale || undefined }
}

function DocumentsLayout() {
  const { project, env } = shell.useLoaderData()
  const { prefix: urlPrefix, env: urlEnv } = Route.useSearch()
  const { key: openDocumentKey, locale: openLocale } = useOpenDocument()
  const locale = openLocale ?? project.defaultLocale
  // The open document itself, for its title: the same query the editor and its
  // status pill read, so the crumb costs no request of its own. Not asked for a
  // locale the project does not have, which the document page answers with a
  // state of its own before it fetches anything.
  const open = useDocument(project.slug, env.key, openDocumentKey ?? '', locale, {
    enabled: openDocumentKey !== undefined && project.locales.includes(locale),
  })

  // What the tree, the breadcrumb and the summary all mean by "the folder in
  // view". `?prefix=` still decides it — that is what makes an opened folder a
  // link somebody can send — but a document open with nothing said about the
  // prefix is not a person standing at the root: they are standing in the
  // folder that document lives in, and the tree should say so.
  const prefix = urlPrefix ?? (openDocumentKey === undefined ? '' : folderOf(openDocumentKey))

  // One caller for the whole tree, as the shell requires — and starting inside
  // the project, which the header's switcher already names (spec §3.4).
  // The open document is the last crumb and carries no link: it is the page
  // being looked at, and the shell draws the final crumb as plain text. It is
  // called by its title (spec §5.3), as quick open and the index call it, and
  // by its key's last segment until the title is known or when it has none.
  const folders: Crumb[] = prefixSegments(prefix).map((segment) => ({
    label: segment.name,
    link: {
      to: '/p/$project/content',
      params: { project: project.slug },
      search: { env: urlEnv, prefix: segment.prefix },
    },
  }))
  useBreadcrumb(
    openDocumentKey === undefined
      ? folders
      : [...folders, { label: open.data?.title || leafName(openDocumentKey) }],
  )
  useShellPanel('Content')

  // Which folders the tree has open. Here rather than in the tree because the
  // panel's contents are unmounted whenever the panel is closed — hidden, or a
  // sheet in a narrow window — and a tree that folded itself back up each time
  // would be one somebody had to re-open by hand to pick the next document.
  //
  // The folder the page is about is opened as it changes, every folder on the
  // way down to it: following the breadcrumb, or arriving at a document from
  // quick open, should show where that is. Adjusted while rendering rather
  // than in an effect, so the tree is never drawn once without it.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() =>
    withAncestors(new Set(), prefix),
  )
  const [seen, setSeen] = useState(prefix)
  if (seen !== prefix) {
    setSeen(prefix)
    setExpanded((was) => withAncestors(was, prefix))
  }
  const onToggle = useCallback((path: string, open?: boolean) => {
    setExpanded((was) => {
      const next = new Set(was)
      if (open ?? !was.has(path)) next.add(path)
      else next.delete(path)
      return next
    })
  }, [])

  return (
    <>
      <SidebarSlot>
        <ContentSections
          project={project}
          env={env.key}
          urlEnv={urlEnv}
          expanded={expanded}
          onToggle={onToggle}
          openKey={openDocumentKey ?? null}
        />
      </SidebarSlot>
      <Outlet />
    </>
  )
}

/** `open`, and with it `prefix` and every folder that holds it. */
function withAncestors(open: ReadonlySet<string>, prefix: string): ReadonlySet<string> {
  const next = new Set(open)
  for (const segment of prefixSegments(prefix)) next.add(segment.prefix)
  return next
}
