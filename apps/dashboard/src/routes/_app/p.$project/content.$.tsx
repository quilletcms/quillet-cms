import { createFileRoute, getRouteApi, Link, redirect } from '@tanstack/react-router'
import { z } from 'zod'
import { isApiError } from '@/api/errors'
import { useDocument } from '@/api/hooks/documents'
import { DocumentEditor } from '@/components/editor/document-editor'
import { DocumentStatus } from '@/components/editor/document-status'
import { NotTranslated } from '@/components/editor/not-translated'
import { LocaleSwitcher } from '@/components/shell/locale-switcher'
import { PageBarMeta } from '@/components/shell/slots'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
import { VersionMode } from '@/components/versions/version-mode'
import { recallIndexAddress } from '@/lib/index-address'
import { lakeNameOf } from '@/lib/key'
import { lakePath } from '@/lib/lakes'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

const shell = getRouteApi('/_app/p/$project')
const docs = getRouteApi('/_app/p/$project/content')

/**
 * Back to the list this document was opened from, filters and all.
 *
 * Only when there is one to go back to: the tree and the breadcrumb already
 * lead to the plain index, so a link that led there too would be furniture. It
 * is a `Link` rather than history's back button because the editor may have
 * been reached several ways — from the tree, from a search, from a pasted URL
 * — and only one of them has a list behind it.
 */
function BackToList({
  slug,
  env,
  urlEnv,
}: {
  slug: string
  env: string
  urlEnv: string | undefined
}) {
  const address = recallIndexAddress(slug, env)
  if (address === null) return null
  return (
    <div className="mb-3">
      <Link
        to="/p/$project/content"
        params={{ project: slug }}
        search={{ env: urlEnv, ...address }}
        className="rounded-sm text-sm underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        Back to list
      </Link>
    </div>
  )
}

/**
 * One document, open for editing.
 *
 * The splat is the key: a key is a slash path — `docs/guides/intro` is one
 * document and three segments — so it cannot be a named parameter, which only
 * ever holds one segment. There is no `?prefix=` of its own either; the layout
 * above derives the folder in view from this key, so a link to a document is a
 * link to a place in the tree.
 *
 * `version` puts the page in its other mode: the history sheet writes it, and
 * a link carrying it opens on that version rather than on the draft. It is a
 * search parameter rather than a path because it is a way of looking at this
 * document, not a document of its own — the same key, the same locale, one
 * moment in its past.
 */
const search = z.object({
  locale: z.string().optional(),
  version: z.number().int().optional(),
})

export const Route = createFileRoute('/_app/p/$project/content/$')({
  validateSearch: search,
  /**
   * A lake key opens on the lake's own page, never in this editor (data lakes
   * spec §5.3): its body is structure, and the editor would offer to edit it
   * as content. `_lakes/_index` is no lake — `lakeNameOf` says `null` — so the
   * folder's settings open here like any other `_index`. Only the environment
   * goes with it — a lake is default-locale only, and a version names one of
   * this editor's views.
   *
   * By `href` because the lake page's route is built from a name the router
   * has no typed path for here; `lakePath` is the one spelling of it.
   */
  beforeLoad: ({ params, search: { env } }) => {
    const name = lakeNameOf(params._splat ?? '')
    if (name === null) return
    const query = env ? `?env=${encodeURIComponent(env)}` : ''
    throw redirect({ href: `${lakePath(params.project, name)}${query}`, replace: true })
  },
  component: DocumentPage,
})

function DocumentPage() {
  const { project, env } = shell.useLoaderData()
  const { env: urlEnv } = docs.useSearch()
  const { _splat } = Route.useParams()
  const { locale: rawLocale, version } = Route.useSearch()
  // `?locale=` with nothing after it names no locale, and reads as the
  // address without it rather than as a project missing a "" locale.
  const urlLocale = rawLocale || undefined
  const key = _splat ?? ''
  const locale = urlLocale ?? project.defaultLocale
  const unknownLocale = urlLocale !== undefined && !project.locales.includes(urlLocale)
  // The same query `OpenDocument` reads, so the status costs no request of its
  // own and cannot disagree with the editor about the version it is showing.
  const open = useDocument(project.slug, env.key, key, locale, { enabled: !unknownLocale })

  return (
    <>
      {/* Above the document rather than inside it, because the locale
          switcher outlives every state the document has — including the one
          where there is no document in this locale at all. The status pill is
          in the same call, before it (spec §5.3): two portals into one place
          land in the order they mount, and the document arrives after the
          switcher. Only for the draft — version mode is a look at one moment
          of the past, which is not where the document stands. */}
      <PageBarMeta>
        {version === undefined && open.data ? (
          <DocumentStatus
            version={open.data.version}
            publishedVersion={open.data.publishedVersion}
          />
        ) : null}
        <LocaleSwitcher project={project} env={env.key} documentKey={key} locale={locale} />
      </PageBarMeta>

      <BackToList slug={project.slug} env={env.key} urlEnv={urlEnv} />

      {unknownLocale ? (
        // A state rather than a silent redirect: the address is wrong, and
        // rewriting it would hide a broken link somebody is about to send
        // again. Before anything is fetched, because a locale the project
        // does not have is a 404 for every document in it and the answer
        // would only be a slower way of saying the same thing.
        <EmptyState
          title={`This project has no ${urlLocale} locale.`}
          description={`Its locales are ${project.locales.join(', ')}. Add it in Settings, or open a locale that exists.`}
          action={
            <Button asChild variant="outline">
              <Link to="." search={(previous) => ({ ...previous, locale: undefined })}>
                {`Open the ${project.defaultLocale} version`}
              </Link>
            </Button>
          }
        />
      ) : (
        <OpenDocument
          project={project}
          env={env.key}
          documentKey={key}
          locale={locale}
          defaultLocale={project.defaultLocale}
          version={version}
        />
      )}
    </>
  )
}

interface OpenDocumentProps {
  project: ProjectView
  env: string
  documentKey: string
  locale: string
  defaultLocale: string
  /** A past version to show instead of the draft, when the address names one. */
  version?: number
}

/**
 * The document in the locale that was asked for, and the default locale beside
 * it — which is one request when they are the same locale and two when they are
 * not (spec §4.9).
 *
 * The second one is what makes both halves of the translation story possible:
 * marking the fields a draft is inheriting, and having something to start a
 * translation from when there is no draft at all.
 */
function OpenDocument({
  project,
  env,
  documentKey,
  locale,
  defaultLocale,
  version,
}: OpenDocumentProps) {
  const isDefault = locale === defaultLocale
  const query = useDocument(project.slug, env, documentKey, locale)
  const source = useDocument(project.slug, env, documentKey, defaultLocale, { enabled: !isDefault })

  // A 404 in a locale that is not the project's default is not a document that
  // does not exist — it is one nobody has translated yet, which is a different
  // screen with different offers on it. It stops being that the moment the
  // default locale turns out to be missing too: then the key really is empty,
  // and the plain 404 is the honest answer.
  const untranslated =
    !isDefault && query.isError && isApiError(query.error) && query.error.status === 404
  // The default locale, settled: a document, or a 404 saying there is none.
  // Any other failure — a 500, a dropped connection, a 403 — is not an answer
  // about what a translation inherits, and the editor checks nothing on it.
  const defaultMissing = source.isError && isApiError(source.error) && source.error.status === 404
  const defaultUnknown = !isDefault && !source.isSuccess && !defaultMissing

  if (query.isPending || (untranslated && source.isPending)) {
    return <LoadingState label="Loading the document" />
  }

  if (untranslated && source.data) {
    return (
      <NotTranslated
        slug={project.slug}
        env={env}
        locale={locale}
        defaultLocale={defaultLocale}
        source={source.data}
        onStarted={() => void query.refetch()}
      />
    )
  }

  if (query.isError) {
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />
  }

  // The past, instead of the present. A branch rather than something inside the
  // editor: there is no draft while a version is on screen, so the editor — and
  // with it the save, the metadata and the unsaved-changes guard — is not
  // mounted at all rather than mounted and suppressed.
  if (version !== undefined) {
    return (
      <VersionMode
        slug={project.slug}
        env={env}
        doc={query.data}
        version={version}
        refetch={query.refetch}
      />
    )
  }

  return (
    // Keyed by what is being edited: opening another document, the same one in
    // another locale, or the same one in another environment is a different
    // draft — not this one with new text in it. Remounting is what guarantees
    // no edit ever leaks across that line, and the environment is part of it
    // because the switcher navigates to the *same* address with another `?env=`
    // (`env-switcher.tsx`): without it, an unsaved draft — or an open conflict
    // recovery, which would then read and save against the other environment —
    // would survive a switch and land somebody's work in the wrong place.
    <DocumentEditor
      key={`${env}/${documentKey}@${locale}`}
      slug={project.slug}
      env={env}
      doc={query.data}
      refetch={query.refetch}
      defaultLocale={defaultLocale}
      locales={project.locales}
      // `undefined` while it loads, and for the default locale it is the
      // document itself — the panel is simply absent until there is something
      // to compare against.
      defaultContent={isDefault ? undefined : source.data?.content}
      defaultUnknown={defaultUnknown}
    />
  )
}
