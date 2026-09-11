import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isApiError } from '@/api/errors'
import { usePublish, useUnpublish } from '@/api/hooks/publishing'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { TopBarActions } from '@/components/shell/slots'
import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import { HistorySheet } from '@/components/versions/history-sheet'
import { PublishControls } from '@/components/versions/publish-controls'
import { copy } from '@/lib/copy'
import { locate } from '@/lib/json-locate'
import { isIndexKey, isSchemaKey } from '@/lib/key'
import { mergeProblems, problemSegments, schemaProblems } from '@/lib/schema-validate'
import { DocumentBody } from './document-body'
import { InheritedPanel } from './inherited-panel'
import { MetadataForm } from './metadata-form'
import { SchemaErrors } from './schema-errors'
import { UnsavedGuard } from './unsaved-guard'
import { CONFLICT_MESSAGE, useDocumentDraft } from './use-document-draft'
import { useDocumentSchema } from './use-document-schema'
import type { JsonEditorApi } from './json-editor'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

/**
 * The metadata form's DOM id, and the reason Save can be in the top bar while
 * belonging to a form in the content area (spec §9.2).
 */
const METADATA_FORM = 'document-metadata'

/**
 * A failure as a sentence for the person reading it. The API writes its own —
 * "This needs the editor role." — and anything else is a dropped connection or
 * a bug, whose message was written for a developer.
 */
function readMessage(error: unknown): string {
  return isApiError(error) ? error.message : copy.somethingWentWrong
}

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
  const publish = usePublish(slug, env)
  const unpublish = useUnpublish(slug, env)

  // This document and no other. Publishing takes a batch — a release is many
  // documents at once — but the top bar is about the one that is open, and a
  // button that quietly published its neighbours would be the worst kind of
  // surprise. Memoised so the controls are not handed a new array every render.
  const targets = useMemo(() => [{ key: doc.key, locale: doc.locale }], [doc.key, doc.locale])
  const publishError = publish.error ?? unpublish.error

  const dirty = draft.dirty || metadataDirty
  const canSave = dirty && draft.valid && !draft.saving
  // Only a structured document has fields to inherit one at a time. A Markdown
  // or text translation either exists or does not, and the screen for the one
  // that does not is `NotTranslated`.
  const inherits = doc.type === 'json' && defaultContent !== undefined
  // A folder's own settings, which is a body with rules in it rather than
  // content: nothing here validates it, and it is where the folder says what
  // validates everything beside it.
  const isIndex = isIndexKey(doc.key)

  // Which schema this document answers to, if any — its own or the one its
  // folder hands it, which is the difference `effectiveSchema` already carries.
  // Never for the two reserved kinds: an `_index` body is settings and a
  // `_schemas/…` body *is* a schema, and the API binds neither.
  const schemaName = doc.effectiveSchema ?? null
  const checked = doc.type === 'json' && schemaName !== null && !isIndex && !isSchemaKey(doc.key)

  // The schemas as they are *now*, in the project's default locale, which is
  // the version the API validates a save against (`assertBodyValid` there reads
  // `current`) — a draft schema is what its documents are being written for.
  // The whole closure, because one schema may name another.
  //
  // Never awaited and never a state of its own: a schema that is missing, not
  // yet loaded or not an object simply produces less advice, and the save still
  // goes to the one authority on whether the body is acceptable.
  const schemas = useDocumentSchema({
    slug,
    env,
    locale: defaultLocale,
    name: schemaName,
    enabled: checked,
  })

  // From the parsed draft rather than the text: while the text is not JSON
  // there is no body to check, and the parse error the editor already shows is
  // the only thing worth saying about it.
  const clientProblems = useMemo(
    () =>
      checked && draft.valid && schemaName !== null
        ? schemaProblems(schemas[schemaName], draft.content, schemas)
        : [],
    [checked, draft.valid, draft.content, schemaName, schemas],
  )
  const problems = useMemo(
    () => mergeProblems(clientProblems, draft.fieldErrors),
    [clientProblems, draft.fieldErrors],
  )

  // The editor's remote control, for the problem list to send somebody to a
  // marker. A ref because nothing renders differently for having it.
  const editor = useRef<JsonEditorApi | null>(null)
  const onEditorReady = useCallback((api: JsonEditorApi | null) => {
    editor.current = api
  }, [])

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
        <PublishControls
          document={doc}
          dirty={dirty}
          defaultLocale={defaultLocale}
          // `mutate` rather than `mutateAsync`: the only thing to do with a
          // refusal is to say so, which the banner below does from the
          // mutation's own error.
          onPublish={() => publish.mutate(targets)}
          // Awaited, because the confirmation stays open until it lands and
          // closes only if it worked — a dialog that dismissed itself on a
          // refusal would leave the banner behind it as the only clue.
          onUnpublish={async () => {
            await unpublish.mutateAsync(targets)
          }}
          // The confirmation stays open on a refusal and says why, in front of
          // the overlay rather than behind it; the page-level banner below is
          // for the failures that happen with no dialog on screen.
          unpublishError={unpublish.error === null ? null : readMessage(unpublish.error)}
          onUnpublishClosed={unpublish.reset}
        />
        <HistorySheet slug={slug} env={env} documentKey={doc.key} locale={doc.locale} />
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

      {/* Page-level, because a refusal to publish is about the document and
          the person's permissions rather than about any field on screen
          (spec §9.2). The pill above is untouched by it: it says what the API
          last reported, which after a failed publish is still the truth. */}
      {publishError ? (
        <Banner tone="error" title="Could not change what is published">
          {readMessage(publishError)}
        </Banner>
      ) : null}

      {draft.saved ? <Banner tone="success">Saved.</Banner> : null}

      <div className="grid min-h-0 flex-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-h-0 flex-col gap-2">
          {/* Above the body rather than beside it: the one thing this document
              can hold that nothing else can is a key in the body itself, so it
              is said where the keys are typed. */}
          {isIndex ? (
            <p className="text-xs text-muted-foreground">
              Folder settings. Set <code className="font-mono">defaultSchema</code> to a schema name
              to validate every JSON document in this folder.
            </p>
          ) : null}

          <DocumentBody
            type={doc.type}
            value={draft.draft}
            onChange={draft.setDraft}
            onValidity={draft.onValidity}
            diagnostics={problems}
            onEditorReady={onEditorReady}
          />

          {/* Under the editor rather than beside it: these are about the text,
              and a person fixing one is reading the text while they do. Only
              where there is a body a schema describes: nothing else can produce
              a path, and a row under a Markdown editor would have nowhere to
              send anybody — which is also why `save` only takes a refusal out
              of the form's hands for a json body. */}
          <SchemaErrors
            problems={doc.type === 'json' ? problems : []}
            onSelect={(problem) => {
              // The same walk the markers were placed by, over the same text —
              // so the row and the marker can never send somebody to two
              // different places.
              const range = locate(draft.draft, problemSegments(problem.path))
              editor.current?.focusAt(range?.from ?? 0)
            }}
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
            slug={slug}
            env={env}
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
