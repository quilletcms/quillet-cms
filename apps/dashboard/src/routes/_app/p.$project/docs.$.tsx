import { lazy, Suspense, useEffect, useState } from 'react'
import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { z } from 'zod'
import { ApiError, isApiError } from '@/api/errors'
import { useDocument } from '@/api/hooks/documents'
import { MetadataForm } from '@/components/editor/metadata-form'
import { TextEditor } from '@/components/editor/text-editor'
import { UnsavedGuard } from '@/components/editor/unsaved-guard'
import { CONFLICT_MESSAGE, useDocumentDraft } from '@/components/editor/use-document-draft'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { TopBarActions } from '@/components/shell/slots'
import { Banner } from '@/components/states/banner'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

const shell = getRouteApi('/_app/p/$project')

/**
 * The two editors that carry a language with them, fetched only for a document
 * that is written in it: CodeMirror's Markdown grammar and the Markdown
 * renderer together are larger than the rest of the dashboard, and a person
 * opening a JSON document has no use for either. The plain-text editor is a
 * `<textarea>` and is not worth a request of its own.
 */
const JsonEditor = lazy(async () => ({
  default: (await import('@/components/editor/json-editor')).JsonEditor,
}))
const MarkdownEditor = lazy(async () => ({
  default: (await import('@/components/editor/markdown-editor')).MarkdownEditor,
}))

/**
 * The metadata form's DOM id, and the reason Save can be in the top bar while
 * belonging to a form in the content area (spec §9.2).
 */
const METADATA_FORM = 'document-metadata'

/**
 * One document, open for editing.
 *
 * The splat is the key: a key is a slash path — `docs/guides/intro` is one
 * document and three segments — so it cannot be a named parameter, which only
 * ever holds one segment. There is no `?prefix=` of its own either; the layout
 * above derives the folder in view from this key, so a link to a document is a
 * link to a place in the tree.
 *
 * `version` is accepted but unread here: the history panel (Task 9) is what
 * puts it in the address, and a search parameter no route declares is stripped
 * on the way through — so declaring it now is what keeps a link to a past
 * version survivable.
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
  const { locale: urlLocale } = Route.useSearch()
  const key = _splat ?? ''
  const locale = urlLocale ?? project.defaultLocale
  const query = useDocument(project.slug, env.key, key, locale)

  if (query.isPending) return <LoadingState label="Loading the document" />

  if (query.isError) {
    // A 404 in a locale that is not the project's default is not a document
    // that does not exist — it is one nobody has translated yet, which is a
    // different screen with different offers on it (Task 8 builds that one).
    const untranslated =
      isApiError(query.error) && query.error.status === 404 && locale !== project.defaultLocale
    return (
      <ErrorState
        error={
          untranslated
            ? new ApiError(404, 'not_found', copy.noTranslationYet(locale), {})
            : query.error
        }
        onRetry={() => void query.refetch()}
      />
    )
  }

  return (
    // Keyed by what is being edited: opening another document, or the same one
    // in another locale, is a different draft — not this one with new text in
    // it. Remounting is what guarantees no edit ever leaks across that line.
    <DocumentEditor
      key={`${key}@${locale}`}
      slug={project.slug}
      env={env.key}
      doc={query.data}
      refetch={query.refetch}
    />
  )
}

interface DocumentEditorProps {
  slug: string
  env: string
  doc: DocumentView
  refetch: () => Promise<{ data?: DocumentView }>
}

/**
 * The editor proper: the body on the left, everything about the body on the
 * right, and one Save for both.
 *
 * One save because a document is one row: content and metadata go up in the
 * same `PUT`, and the API appends no version when the bytes are unchanged — so
 * renaming a title does not invent a revision of the text. That is also why the
 * button submits the metadata form rather than having a handler of its own.
 */
function DocumentEditor({ slug, env, doc, refetch }: DocumentEditorProps) {
  const draft = useDocumentDraft({ slug, env, document: doc, refetch })
  const [metadataDirty, setMetadataDirty] = useState(false)
  const [confirmReload, setConfirmReload] = useState(false)

  const dirty = draft.dirty || metadataDirty
  const canSave = dirty && draft.valid && !draft.saving

  // Ctrl/Cmd+S, on the window rather than on the editor: the person may be in
  // the Title field, and they still mean save the document.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 's' || !(event.metaKey || event.ctrlKey) || event.altKey) return
      // Unconditionally, even with nothing to save: "Save page as…" is never
      // what somebody sitting in an editor meant by Ctrl+S.
      event.preventDefault()
      if (!canSave) return
      const form = window.document.getElementById(METADATA_FORM)
      if (form instanceof HTMLFormElement) form.requestSubmit()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [canSave])

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <TopBarActions>
        {doc.version === null ? null : (
          <span className="text-xs text-muted-foreground tabular-nums">v{doc.version}</span>
        )}
        <Button type="submit" form={METADATA_FORM} size="sm" disabled={!canSave}>
          Save
        </Button>
        {/* Task 9: <PublishControls /> belongs here, beside Save. */}
      </TopBarActions>

      <UnsavedGuard dirty={dirty} target={doc.key} />

      {draft.conflict ? (
        <Banner tone="error" title="This document moved on">
          <span className="flex flex-wrap items-center gap-3">
            {CONFLICT_MESSAGE}
            {/* Reloading is how you see their version, and it is also how you
                lose yours — so with anything unsaved it asks first, naming the
                document (spec §9.2). With nothing to lose there is nothing to
                confirm, and a dialog would just be in the way. */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => (dirty ? setConfirmReload(true) : void draft.reload())}
            >
              Reload
            </Button>
          </span>
        </Banner>
      ) : null}

      <ConfirmDialog
        open={confirmReload}
        onOpenChange={setConfirmReload}
        title="Discard your changes?"
        target={doc.key}
        description="Reload replaces your unsaved edits with the version saved by someone else. You can put yours back afterwards."
        confirmLabel="Discard and reload"
        destructive
        onConfirm={() => draft.reload()}
      />

      {draft.discarded === null ? null : (
        <Banner tone="info">
          <span className="flex flex-wrap items-center gap-3">
            Your previous edits were discarded —
            <Button variant="outline" size="sm" onClick={draft.restore}>
              Restore them
            </Button>
          </span>
        </Banner>
      )}

      {draft.saved ? <Banner tone="success">Saved.</Banner> : null}

      <div className="grid min-h-0 flex-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-h-0 flex-col gap-2">
          <Suspense fallback={<LoadingState label="Loading the editor" rows={4} />}>
            {doc.type === 'json' ? (
              <JsonEditor
                value={draft.draft}
                onChange={draft.setDraft}
                onValidity={draft.onValidity}
              />
            ) : doc.type === 'md' ? (
              <MarkdownEditor value={draft.draft} onChange={draft.setDraft} />
            ) : (
              <TextEditor value={draft.draft} onChange={draft.setDraft} />
            )}
          </Suspense>
        </div>

        <aside className="flex min-w-0 flex-col gap-4">
          <h2 className="font-heading text-sm font-medium">Details</h2>
          <MetadataForm
            formId={METADATA_FORM}
            document={doc}
            onSave={draft.save}
            onDirtyChange={setMetadataDirty}
          />
        </aside>
      </div>
    </div>
  )
}
