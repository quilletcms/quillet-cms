import { useEffect, useState } from 'react'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { TopBarActions } from '@/components/shell/slots'
import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import { DocumentBody } from './document-body'
import { InheritedPanel } from './inherited-panel'
import { MetadataForm } from './metadata-form'
import { UnsavedGuard } from './unsaved-guard'
import { CONFLICT_MESSAGE, useDocumentDraft } from './use-document-draft'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

/**
 * The metadata form's DOM id, and the reason Save can be in the top bar while
 * belonging to a form in the content area (spec §9.2).
 */
const METADATA_FORM = 'document-metadata'

interface DocumentEditorProps {
  slug: string
  env: string
  doc: DocumentView
  refetch: () => Promise<{ data?: DocumentView }>
  defaultLocale: string
  /** The default locale's content, only when this is a translation of it. */
  defaultContent?: unknown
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
export function DocumentEditor({
  slug,
  env,
  doc,
  refetch,
  defaultLocale,
  defaultContent,
}: DocumentEditorProps) {
  const draft = useDocumentDraft({ slug, env, document: doc, refetch })
  const [metadataDirty, setMetadataDirty] = useState(false)
  const [confirmReload, setConfirmReload] = useState(false)

  const dirty = draft.dirty || metadataDirty
  const canSave = dirty && draft.valid && !draft.saving
  // Only a structured document has fields to inherit one at a time. A Markdown
  // or text translation either exists or does not, and the screen for the one
  // that does not is `NotTranslated`.
  const inherits = doc.type === 'json' && defaultContent !== undefined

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
          <DocumentBody
            type={doc.type}
            value={draft.draft}
            onChange={draft.setDraft}
            onValidity={draft.onValidity}
          />
        </div>

        <aside className="flex min-w-0 flex-col gap-4">
          {inherits ? (
            <InheritedPanel
              locale={doc.locale}
              defaultLocale={defaultLocale}
              defaultContent={defaultContent}
              content={draft.content}
              valid={draft.valid}
              onApply={draft.applyJson}
            />
          ) : null}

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
