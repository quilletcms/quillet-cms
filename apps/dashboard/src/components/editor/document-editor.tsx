import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { isApiError } from '@/api/errors'
import { usePublish, useUnpublish } from '@/api/hooks/publishing'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { TopBarActions } from '@/components/shell/slots'
import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import { HistorySheet } from '@/components/versions/history-sheet'
import { PublishControls } from '@/components/versions/publish-controls'
import { SchemaForm } from '@/components/schema-form/schema-form'
import { copy } from '@/lib/copy'
import { locate } from '@/lib/json-locate'
import { isObject } from '@/lib/json-schema-problems'
import { isIndexKey, isSchemaKey } from '@/lib/key'
import { attributeInherited, deepMergeWithFallbacks } from '@/lib/merge'
import { placeProblems } from '@/lib/schema-form/field-problems'
import { analyseSchema } from '@/lib/schema-form/simple-schema'
import { compileSchema, mergeProblems, problemSegments, validate } from '@/lib/schema-validate'
import { DocumentBody } from './document-body'
import { InheritedPanel } from './inherited-panel'
import { MetadataForm } from './metadata-form'
import { SchemaErrors } from './schema-errors'
import { UnsavedGuard } from './unsaved-guard'
import { UsedByPanel } from './used-by-panel'
import { CONFLICT_MESSAGE, useDocumentDraft } from './use-document-draft'
import { useDocumentSchema } from './use-document-schema'
import { FIX_THE_JSON, useViewChoice, viewStorageKey, type View } from './use-view-choice'
import { ViewToggle } from './view-toggle'
import type { JsonEditorApi } from './json-editor'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

/**
 * The metadata form's DOM id, and the reason Save can be in the top bar while
 * belonging to a form in the content area (spec §9.2).
 */
const METADATA_FORM = 'document-metadata'

/**
 * The two panels the Form/JSON tabs control.
 *
 * Fixed ids rather than generated ones because each tab's own id is derived
 * from them, and a tab that named a panel nobody could find would be a tablist
 * that says nothing to a screen reader.
 */
const PANELS: Record<View, string> = { form: 'document-form', json: 'document-json' }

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
  /**
   * Whether the default locale's document is not known yet — still being
   * fetched, or fetched and failed with anything but a 404. Nothing is checked
   * until it is: a translation measured on its raw body would report the very
   * problems this screen exists not to show, for one round trip while the
   * fetch is in flight and for good after a 500. Only a 404 is an answer
   * ("nothing to inherit"), and that one arrives as `defaultContent` being
   * `undefined` with this `false`.
   */
  defaultUnknown?: boolean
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
  defaultUnknown = false,
}: DocumentEditorProps) {
  const draft = useDocumentDraft({ slug, env, document: doc, refetch })
  // Save has nothing to do the moment it succeeds, and focus on a button with
  // nothing to do is focus on the wrong thing: the confirmation is where the
  // person's attention is, so it takes focus while it is on screen. It is
  // clutter after a moment and goes — and the browser drops a removed
  // element's focus onto `<body>`, the top of the page — so when it goes with
  // focus still on it, Save is where the person was and gets it back. Save
  // can take it because it is `aria-disabled` rather than `disabled`.
  const savedRef = useRef<HTMLDivElement>(null)
  const asideId = useId()
  const saveRef = useRef<HTMLButtonElement>(null)
  const bannerHadFocus = useRef(false)
  useEffect(() => {
    if (draft.saved) {
      savedRef.current?.focus()
      bannerHadFocus.current = true
      return
    }
    if (!bannerHadFocus.current) return
    bannerHadFocus.current = false
    // Only if it fell: somebody who moved on while the banner was up is left
    // wherever they went.
    const active = window.document.activeElement
    if (active === null || active === window.document.body) saveRef.current?.focus()
  }, [draft.saved])
  const [metadataDirty, setMetadataDirty] = useState(false)
  // The page-level half of a refused save, hoisted out of the aside the form
  // sits in: the field messages stay under their inputs, and this is what was
  // left over — a 403, a message keyed to a field the form does not render.
  const [metadataBanner, setMetadataBanner] = useState<string | null>(null)
  const [confirmReload, setConfirmReload] = useState(false)
  const publish = usePublish(slug, env)
  const unpublish = useUnpublish(slug, env)

  // This document and no other. Publishing takes a batch — a release is many
  // documents at once — but the top bar is about the one that is open, and a
  // button that quietly published its neighbours would be the worst kind of
  // surprise. Memoised so the controls are not handed a new array every render.
  const targets = useMemo(() => [{ key: doc.key, locale: doc.locale }], [doc.key, doc.locale])
  // Publish only. An unpublish that failed is already answered inside the
  // confirmation that asked for it (`unpublishError` below), and a second copy
  // in a banner *behind* the modal is a message nobody can read — one that
  // would still be there after the dialog closed, about a question the person
  // had already walked away from.
  const publishError = publish.error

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

  // Only a body that can hold a reference can be the target of one: a folder's
  // settings and a schema are rules rather than content, and nothing resolves
  // a `{ "$ref" }` in them.
  const referable = doc.type === 'json' && !isIndex && !isSchemaKey(doc.key)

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
  const {
    schemas,
    failed: unreadable,
    retry: reloadSchemas,
  } = useDocumentSchema({
    slug,
    env,
    locale: defaultLocale,
    name: schemaName,
    enabled: checked,
  })

  // The schema this document is checked against, compiled once. The expensive
  // half — a clone and an `$id`-stripping walk of the bound schema and of every
  // schema it composes, then the library's compile — depends on the closure and
  // not on the body, and this list is re-derived on every keystroke.
  const compiled = useMemo(
    () => (checked && schemaName !== null ? compileSchema(schemas[schemaName], schemas) : null),
    [checked, schemaName, schemas],
  )

  // From the parsed draft rather than the text: while the text is not JSON
  // there is no body to check, and the parse error the editor already shows is
  // the only thing worth saying about it.
  //
  // A translation is checked on what a reader would actually be served (spec
  // §4.9): its fields over the default locale's draft, merged by the rule the
  // API validates with (ruling 14). Checking the raw body would report every
  // untranslated required field as missing — which is precisely the document
  // "Start the translation" creates, and the API accepts it. A failure the
  // translation did not cause is worded after the locale it came from, under
  // the same path, so the row and the marker still point at where the field
  // would go. Without a default-locale document there is nothing to inherit,
  // and the raw body is the whole story — but only once that is known: while
  // the default locale is unfetched or unreadable, no answer is the honest one.
  const clientProblems = useMemo(() => {
    if (compiled === null || !draft.valid || defaultUnknown) return []
    if (!inherits) return validate(compiled, draft.content)
    const resolved = deepMergeWithFallbacks(defaultContent, draft.content)
    return attributeInherited(
      validate(compiled, resolved.merged),
      draft.content,
      resolved.fallbacks,
      defaultLocale,
    )
  }, [
    compiled,
    draft.valid,
    draft.content,
    defaultUnknown,
    inherits,
    defaultContent,
    defaultLocale,
  ])
  const problems = useMemo(
    () => mergeProblems(clientProblems, draft.fieldErrors),
    [clientProblems, draft.fieldErrors],
  )

  // Whether this schema is one a form can be generated from, and what that form
  // holds. `null` until the schema itself has arrived: a document whose binding
  // is still loading has no answer yet, and guessing "no" would put a toggle on
  // screen with the wrong sentence under it.
  //
  // From the same bodies the validation above uses, which is the point — the
  // closure is fetched once and both the checking and the drawing read it.
  const schemaBody = schemaName === null ? undefined : schemas[schemaName]
  const analysis = useMemo(
    () => (checked && isObject(schemaBody) ? analyseSchema(schemaBody, schemas) : null),
    [checked, schemaBody, schemas],
  )
  const fields = analysis?.simple === true ? analysis.fields : null
  // Nothing to show a toggle for yet: either the bound schema has not arrived,
  // or one it is made of has not. Both are a fetch in flight rather than an
  // answer, and a tab that said "this schema composes another" for one round
  // trip and then drew a form would have blamed the schema for the wait.
  const undecided = analysis === null || analysis.simple === null

  // Why the form cannot be used, in the order the person can act on: text that
  // is not JSON is theirs to fix, and a schema a form cannot draw is not.
  const unavailable = !draft.valid
    ? FIX_THE_JSON
    : analysis?.simple === false
      ? analysis.reason
      : null

  // Form for a document whose schema allows it, and the choice is remembered
  // per document — the JSON view is where somebody goes to do something the
  // form cannot, and having to go there again on every visit is the whole
  // difference between an escape hatch and a detour.
  //
  // A schema with no properties is simple and has no form worth opening in: a
  // Form tab showing nothing at all, with no sentence, is worse than the text.
  const {
    view: preferred,
    choose,
    show,
  } = useViewChoice(
    viewStorageKey(slug, env, doc.key),
    fields === null || fields.length === 0 ? 'json' : 'form',
  )
  const view: View = unavailable === null ? preferred : 'json'

  // The problems the form has nowhere to put: a body refused as a whole, a path
  // into a property the schema never named. In the JSON view every problem is
  // one of these, because the text has no fields.
  const unplaced = useMemo(
    () => (fields === null ? problems : placeProblems(fields, problems).unplaced),
    [fields, problems],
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

  // The document in the editor its type calls for. Named rather than written
  // twice: it is the whole of a Markdown or plain-text screen, and one of the
  // two panels of a structured one.
  const body = (
    <DocumentBody
      type={doc.type}
      value={draft.draft}
      onChange={draft.setDraft}
      onValidity={draft.onValidity}
      diagnostics={problems}
      onEditorReady={onEditorReady}
    />
  )

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <TopBarActions>
        {doc.version === null ? null : (
          <span className="text-xs text-muted-foreground tabular-nums">v{doc.version}</span>
        )}
        {/* `aria-disabled` rather than `disabled`, the trade the Form tab makes:
            a keyboard user can still land on Save and hear that there is
            nothing to save, and focus has somewhere to come back to after a
            save. The click is refused here — which also covers Enter in a
            field, since implicit submission clicks the form's button — and
            Ctrl+S checks the same flag. */}
        <Button
          ref={saveRef}
          type="submit"
          form={METADATA_FORM}
          size="sm"
          aria-disabled={!canSave || undefined}
          className="aria-disabled:opacity-50"
          onClick={(event) => {
            if (!canSave) event.preventDefault()
          }}
        >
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

      <UnsavedGuard
        dirty={dirty}
        // Named by half, so the dialog does not claim the text is at stake
        // when only the title was retyped.
        what={draft.dirty && metadataDirty ? 'both' : draft.dirty ? 'content' : 'metadata'}
        target={doc.key}
      />

      {draft.conflict ? (
        <Banner
          tone="error"
          title="This document moved on"
          // Reloading is how you see their version, and it is also how you
          // lose yours — so with anything unsaved it asks first, naming the
          // document (spec §9.2). With nothing to lose there is nothing to
          // confirm, and a dialog would just be in the way.
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => (dirty ? setConfirmReload(true) : void draft.reload())}
            >
              Reload
            </Button>
          }
        >
          {CONFLICT_MESSAGE}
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
        <Banner
          tone="info"
          action={
            <Button variant="outline" size="sm" onClick={draft.restore}>
              Restore them
            </Button>
          }
        >
          Your previous edits were discarded.
        </Banner>
      )}

      {/* Above the grid rather than in the aside the form is in: a refused
          save is about the document, and a 320px column is not where anybody
          looks for it. Only the page-level message — whatever named a field
          is under that field. */}
      {metadataBanner === null ? null : (
        <Banner tone="error" title="Could not save this document">
          {metadataBanner}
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

      {/* A schema that could not be *read* is a different fact from a schema
          that is not there, and the closure cannot tell them apart on its own:
          both are a missing body, and the editor would otherwise wait for one
          that is never coming — no toggle, no sentence, no signal at all. The
          text stays editable and Save stays available: the server is the
          authority on the body either way, and a document nobody can save is a
          worse answer than one nobody can check. */}
      {unreadable.length > 0 ? (
        <Banner
          tone="error"
          action={
            <Button variant="outline" size="sm" onClick={reloadSchemas}>
              Retry
            </Button>
          }
        >
          Could not load the schema <code className="font-mono">{unreadable[0]}</code>;{' '}
          {unreadable.includes(schemaName ?? '')
            ? 'validation is off until it loads.'
            : 'the fields it describes are not checked until it loads.'}
        </Banner>
      ) : null}

      {draft.saved ? (
        <Banner
          ref={savedRef}
          tabIndex={-1}
          tone="success"
          className="outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          Saved.
        </Banner>
      ) : null}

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

          {undecided ? (
            body
          ) : (
            <>
              <ViewToggle
                view={view}
                onChange={choose}
                unavailable={unavailable}
                panelIds={PANELS}
              />
              {/* Both panels always exist, and only the one on screen has
                  anything in it: a tab pointing at an element that is not there
                  controls nothing, and an editor built inside a hidden box has
                  no width to lay its text out in. */}
              <div
                id={PANELS.form}
                role="tabpanel"
                aria-labelledby={`${PANELS.form}-tab`}
                hidden={view !== 'form'}
                className={view === 'form' ? 'min-h-0 flex-1 overflow-auto pr-1' : undefined}
              >
                {view === 'form' && fields !== null ? (
                  <SchemaForm
                    slug={slug}
                    env={env}
                    defaultLocale={defaultLocale}
                    documentKey={doc.key}
                    fields={fields}
                    value={draft.content}
                    problems={problems}
                    // Back through the draft, which is the one place a document
                    // becomes text: the form never holds a body of its own.
                    onChange={(next) => void draft.applyJson(() => next)}
                  />
                ) : null}
              </div>
              <div
                id={PANELS.json}
                role="tabpanel"
                aria-labelledby={`${PANELS.json}-tab`}
                hidden={view !== 'json'}
                className={view === 'json' ? 'flex min-h-0 flex-1 flex-col' : undefined}
              >
                {view === 'json' ? body : null}
              </div>
            </>
          )}

          {/* Under the editor rather than beside it: these are about the text,
              and a person fixing one is reading the text while they do. Only
              where there is a body a schema describes: nothing else can produce
              a path, and a row under a Markdown editor would have nowhere to
              send anybody — which is also why `save` only takes a refusal out
              of the form's hands for a json body. In the form view only what no
              field could hold, because everything else is already under the
              control it is about. */}
          <SchemaErrors
            problems={doc.type === 'json' ? (view === 'form' ? unplaced : problems) : []}
            onSelect={(problem) => {
              // From the form there is no text to point at, so the row does the
              // one thing that helps: it opens the view that has one.
              if (view === 'form') {
                // `show` rather than `choose`: this is the screen taking
                // somebody to the text, not somebody saying they would rather
                // have the text — and a remembered "json" would make every
                // later visit open in the escape hatch.
                show('json')
                return
              }
              // The same walk the markers were placed by, over the same text —
              // so the row and the marker can never send somebody to two
              // different places.
              const range = locate(draft.draft, problemSegments(problem.path))
              editor.current?.focusAt(range?.from ?? 0)
            }}
          />
        </div>

        {/* Named, because a complementary landmark with no name is just
            "complementary" in a screen reader's list of them — and named by
            a heading of its own, so the column has an entry in the outline
            as well as in the landmarks. The heading says what the panels
            below have in common, and is for the reader who navigates by
            them: on screen the panels' own headings already do the job. */}
        <aside aria-labelledby={asideId} className="flex min-w-0 flex-col gap-4">
          <h2 id={asideId} className="sr-only">
            About this document
          </h2>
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

          {referable ? (
            <UsedByPanel
              slug={slug}
              env={env}
              documentKey={doc.key}
              locale={doc.locale}
              defaultLocale={defaultLocale}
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
            onBanner={setMetadataBanner}
          />
        </aside>
      </div>
    </div>
  )
}
