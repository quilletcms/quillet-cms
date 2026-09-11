import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { z } from 'zod'
import { isApiError } from '@/api/errors'
import { useDocument } from '@/api/hooks/documents'
import { DocumentEditor } from '@/components/editor/document-editor'
import { NotTranslated } from '@/components/editor/not-translated'
import { LocaleSwitcher } from '@/components/shell/locale-switcher'
import { TopBarActions } from '@/components/shell/slots'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { VersionMode } from '@/components/versions/version-mode'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

const shell = getRouteApi('/_app/p/$project')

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

export const Route = createFileRoute('/_app/p/$project/docs/$')({
  validateSearch: search,
  component: DocumentPage,
})

function DocumentPage() {
  const { project, env } = shell.useLoaderData()
  const { _splat } = Route.useParams()
  const { locale: urlLocale, version } = Route.useSearch()
  const key = _splat ?? ''
  const locale = urlLocale ?? project.defaultLocale

  return (
    <>
      {/* Above the document rather than inside it, because it outlives every
          state the document has — including the one where there is no document
          in this locale at all. */}
      <TopBarActions>
        <LocaleSwitcher project={project} env={env.key} documentKey={key} locale={locale} />
      </TopBarActions>

      <OpenDocument
        project={project}
        env={env.key}
        documentKey={key}
        locale={locale}
        defaultLocale={project.defaultLocale}
        version={version}
      />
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
    // Keyed by what is being edited: opening another document, or the same one
    // in another locale, is a different draft — not this one with new text in
    // it. Remounting is what guarantees no edit ever leaks across that line.
    <DocumentEditor
      key={`${documentKey}@${locale}`}
      slug={project.slug}
      env={env}
      doc={query.data}
      refetch={query.refetch}
      defaultLocale={defaultLocale}
      // `undefined` while it loads, and for the default locale it is the
      // document itself — the panel is simply absent until there is something
      // to compare against.
      defaultContent={isDefault ? undefined : source.data?.content}
      defaultUnknown={defaultUnknown}
    />
  )
}
