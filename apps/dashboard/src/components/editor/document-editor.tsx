import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { getRouteApi, Link } from '@tanstack/react-router'
import { PanelRightClose, PanelRightOpen } from 'lucide-react'
import { isApiError } from '@/api/errors'
import { usePublish, useUnpublish } from '@/api/hooks/publishing'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { IconNameTip } from '@/components/shell/icon-name-tip'
import { TopBarActions } from '@/components/shell/slots'
import { Banner } from '@/components/states/banner'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { HistorySheet } from '@/components/versions/history-sheet'
import { PublishControls } from '@/components/versions/publish-controls'
import { SchemaForm } from '@/components/schema-form/schema-form'
import { copy } from '@/lib/copy'
import { blockText } from '@/lib/insert-block'
import { isObject } from '@/lib/json-schema-problems'
import { locate } from '@/lib/json-locate'
import { isCopyKey, isIndexKey, isSchemaKey, SCHEMAS_SEGMENT } from '@/lib/key'
import { problemSegments } from '@/lib/json-schema-problems'
import { NARROW, useMediaQuery } from '@/lib/use-media-query'
import { useStoredOpen } from '@/lib/use-stored-choice'
import { ConflictRecovery } from './conflict-recovery'
import { DocumentBody } from './document-body'
import { InheritedPanel } from './inherited-panel'
import { InsertAssetButton } from './insert-asset-button'
import { InsertComponentButton } from './insert-component-button'
import { MetadataForm } from './metadata-form'
import { PreviewMenu } from './preview-menu'
import { PreviewPane } from './preview-pane'
import { SchemaErrors } from './schema-errors'
import { TranslationsPanel } from './translations-panel'
import { UnsavedGuard } from './unsaved-guard'
import { UsedByPanel } from './used-by-panel'
import { CONFLICT_MESSAGE, useDocumentDraft } from './use-document-draft'
import { MAX_SCHEMAS } from './use-document-schema'
import { useEditorProblems } from './use-editor-problems'
import { useEditorView } from './use-editor-view'
import { usePreviewChoice } from './use-preview-choice'
import { ViewToggle } from './view-toggle'
import type { JsonEditorApi } from './json-editor'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

const shell = getRouteApi('/_app/p/$project')

/**
 * The metadata form's DOM id, and the reason Save can be in the page bar while
 * belonging to a form in the content area (spec §9.2).
 */
const METADATA_FORM = 'document-metadata'

/**
 * The body's card (spec §5.3): the form, or the editor with its own toolbar
 * — Markdown's Visual/Source included — inside one frame.
 */
const BODY_CARD = 'min-h-0 flex-1 rounded-xl border bg-card'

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
  /** Every locale the project has, so the aside can say how each one is doing. */
  locales: string[]
  /** The default locale's content, only when this is a translation of it. */
  defaultContent?: unknown
  /**
   * Whether the default locale's document is not known yet — still being
   * fetched, or fetched and failed with anything but a 404. `useEditorProblems`
   * says why nothing is checked until it is.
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
  locales,
  defaultContent,
  defaultUnknown = false,
}: DocumentEditorProps) {
  const draft = useDocumentDraft({ slug, env, document: doc, refetch })
  // The `?env=` the address carries, so the link out of here stays in this
  // environment. Read off the shell rather than taken as a prop: every screen
  // under it reads the same parameter, and a second copy threaded through the
  // editor would be a second thing that can disagree with the address.
  const { env: urlEnv } = shell.useSearch()
  const asideId = useId()
  const [metadataDirty, setMetadataDirty] = useState(false)
  // The page-level half of a refused save, hoisted out of the aside the form
  // sits in: the field messages stay under their inputs, and this is what was
  // left over — a 403, a message keyed to a field the form does not render.
  const [metadataBanner, setMetadataBanner] = useState<string | null>(null)
  const [confirmReload, setConfirmReload] = useState(false)
  // Whether the person asked to compare the two versions. Only ever true
  // *with* a conflict, so the panel cannot outlive the thing it is about — a
  // reload from the banner behind it resolves the conflict and closes it.
  // State here rather than in the panel because the route keys this editor by
  // environment, document and locale (`content.$.tsx`): the comparison dies
  // with any of the three, and with the session, and nothing about it is ever
  // written to the browser (§4, decision 6).
  const [comparing, setComparing] = useState(false)
  const publish = usePublish(slug, env)
  const unpublish = useUnpublish(slug, env)

  // This document and no other. Publishing takes a batch — a release is many
  // documents at once — but the page bar is about the one that is open, and a
  // button that quietly published its neighbours would be the worst kind of
  // surprise. Memoised so the controls are not handed a new array every render.
  const targets = useMemo(() => [{ key: doc.key, locale: doc.locale }], [doc.key, doc.locale])

  const dirty = draft.dirty || metadataDirty
  const resolving = comparing && draft.conflict
  // Nothing is saved from behind the panel: the result has its own save, made
  // against the version the panel is showing rather than the one this editor
  // loaded, and two Saves meaning two different things would be a trap.
  const canSave = dirty && draft.valid && !draft.saving && !resolving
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
  // What a data lake can hold — Markdown and text included, which are the
  // commonest thing in one — and so where Add to data lake is offered (§8.3).
  const isCopy = isCopyKey(doc.key)
  // A schema and a folder's settings are rules rather than content: they are
  // written in the default locale and nothing merges a translation of them, so
  // a panel counting their locales would be counting a thing that does not
  // exist. Not `referable`, which also excludes Markdown and text — those are
  // content, and they are translated.
  const translatable = locales.length > 1 && !isIndex && !isSchemaKey(doc.key)

  const {
    schemaName,
    problems,
    unplaced,
    fields,
    sharedPaths,
    wholePaths,
    analysis,
    undecided,
    loading,
    unreadable,
    truncated,
    retry,
  } = useEditorProblems({
    slug,
    env,
    doc,
    defaultLocale,
    defaultContent,
    defaultUnknown,
    content: draft.content,
    valid: draft.valid,
    serverProblems: draft.fieldErrors,
  })
  const { view, choose, show, unavailable, panelIds } = useEditorView({
    slug,
    env,
    key: doc.key,
    fields,
    valid: draft.valid,
    analysis,
  })

  // Only where there is something to draw: a component whose schema the form
  // itself could not be built from has no `fields` either, and the same
  // sentence `PreviewTab` already shows for that case is not worth a second
  // draft of it here — the pane simply is not offered.
  const previewOffered = schemaName !== null && fields !== null
  // Closed until asked for, on a page as on anything else: the pane takes half
  // the editor, and the form it takes it from is what the screen is for. Asked
  // for once, it stays open on that document (`usePreviewChoice`).
  const previewChoice = usePreviewChoice(slug, env, doc.key, false)
  const narrow = useMediaQuery(NARROW)

  // Whether the content column has taken the whole width (§3.3), which is to
  // say whether the Details column is closed. Remembered by the browser and
  // for every document at once: somebody who wants the room for writing wants
  // it on the next document too.
  const [detailsOpen, setDetailsOpen] = useStoredOpen('quillet.editor.details')
  const expanded = !detailsOpen
  const detailsToggle = useRef<HTMLButtonElement>(null)
  // What the Markdown editor's `Escape` calls: the column comes back, and the
  // keyboard goes to the button that took it away — the person may be in the
  // text, and there would be nothing under their hands to undo it with.
  const setExpanded = useCallback(
    (next: boolean) => {
      setDetailsOpen(!next)
      if (!next) detailsToggle.current?.focus()
    },
    [setDetailsOpen],
  )

  // The click-through between the form and the preview: which block
  // a click in the preview last pointed the form at, and which block a hover
  // on the form is pointing the preview at. Held here, the one ancestor both
  // `SchemaForm` and `PreviewPane` already sit under, rather than in either —
  // neither panel is the other's parent, so nothing lower down could hold a
  // fact both of them need to agree on.
  const [activeBlock, setActiveBlock] = useState<string | null>(null)
  const [hoveredFormBlock, setHoveredFormBlock] = useState<string | null>(null)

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
      slug={slug}
      documentKey={doc.key}
      locale={doc.locale}
      expanded={expanded}
      onExpandedChange={setExpanded}
      tools={
        // Any json document that can hold content — which is every one of them
        // but a schema, where the API refuses a `$asset` outright (§8.1). A
        // folder's `_index` may hold one; whether it should is the folder's
        // business, and nothing here is better placed to say.
        doc.type === 'json' && !isSchemaKey(doc.key) ? (
          <>
            <InsertAssetButton
              slug={slug}
              // The pointer and nothing else, at the cursor: the text is where
              // the person is, and the shape is the contract (§6.2).
              onInsert={(id) => editor.current?.insertText(`{ "$asset": "${id}" }`)}
            />
            {/* The same condition and the same sentence one level down: a
                reference is refused in a schema body too, where a `$ref` means
                the other thing (§4.1). */}
            <InsertComponentButton
              slug={slug}
              env={env}
              defaultLocale={defaultLocale}
              documentKey={doc.key}
              onInsert={(key) => editor.current?.insertText(`{ "$ref": "${key}" }`)}
              // The block is indented where the reference is not: one line can
              // land anywhere, a pretty-printed object cannot.
              onInsertBlock={(name, schemas) => {
                const api = editor.current
                if (!api) return
                api.insertText(
                  blockText(name, schemas[name], schemas, api.columnAtCursor(), doc.locale),
                )
              }}
            />
          </>
        ) : undefined
      }
    />
  )

  // The Form/JSON editor for this document, named so the grid and the
  // narrow-screen tabs below can place it beside — or as an alternative
  // to — the live pane without holding two copies of it.
  //
  // A floor below the breakpoint, where the details column stacks under it in
  // one grid track each: with `min-h-0` and nothing else, the body's track
  // gave all of the window to the column and drew the body at no height at
  // all, under the cards. With the floor the two stack and the page scrolls.
  const editorColumn = (
    <div className="flex min-h-0 flex-col gap-2 max-lg:min-h-96">
      {/* Above the body rather than beside it: the one thing this document
      can hold that nothing else can is a key in the body itself, so it
      is said where the keys are typed. */}
      {/* A schema document *is* a component, and the builder is where a
      person edits one (§3.1). The ordinary editor still opens — the
      metadata, the history and the publish controls are all here, and a
      hand-written body is exactly what the JSON view is for — so this
      is a link rather than a redirect. */}
      {isSchemaKey(doc.key) ? (
        <p className="text-sm text-muted-foreground">
          This document is a component.{' '}
          <Link
            to="/p/$project/components/$name"
            params={{ project: slug, name: doc.key.slice(SCHEMAS_SEGMENT.length + 1) }}
            search={{ env: urlEnv }}
            className="rounded-sm underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Open it in the builder.
          </Link>
        </p>
      ) : null}

      {isIndex ? (
        <p className="text-xs text-muted-foreground">
          Folder settings. Set <code className="font-mono">defaultSchema</code> to a schema name to
          validate every JSON document in this folder.
        </p>
      ) : null}

      {/* One skeleton on the way in, the same one `DocumentBody` draws
      while an editor's chunk loads: which view this document opens in
      is the schema's to say, and drawing the text before it has said
      would mount the JSON editor, fetch its chunk and throw it away
      for every document that opens as a form. */}
      {loading ? (
        <LoadingState label="Loading the editor" rows={4} />
      ) : undecided ? (
        <div className={`${BODY_CARD} flex flex-col p-4`}>{body}</div>
      ) : (
        <>
          {/* The content preview's switch used to sit here, beside Form/JSON;
          it is in the page bar's Preview menu now (spec §5.3), with the
          website preview it was always being told apart from. */}
          <div className="flex flex-wrap items-center gap-2">
            <ViewToggle
              view={view}
              onChange={choose}
              unavailable={unavailable}
              panelIds={panelIds}
            />
          </div>
          {/* Both panels always exist, and only the one on screen has
          anything in it: a tab pointing at an element that is not there
          controls nothing, and an editor built inside a hidden box has
          no width to lay its text out in. */}
          <div
            id={panelIds.form}
            role="tabpanel"
            aria-labelledby={`${panelIds.form}-tab`}
            hidden={view !== 'form'}
            className={view === 'form' ? `${BODY_CARD} overflow-auto p-6` : undefined}
          >
            {view === 'form' && fields !== null ? (
              <SchemaForm
                slug={slug}
                env={env}
                defaultLocale={defaultLocale}
                documentKey={doc.key}
                fields={fields}
                locale={doc.locale}
                sharedPaths={sharedPaths}
                value={draft.content}
                problems={problems}
                // Back through the draft, which is the one place a document
                // becomes text: the form never holds a body of its own.
                onChange={(next) => void draft.applyJson(() => next)}
                activeBlock={activeBlock}
                onHoverBlock={setHoveredFormBlock}
              />
            ) : null}
          </div>
          <div
            id={panelIds.json}
            role="tabpanel"
            aria-labelledby={`${panelIds.json}-tab`}
            hidden={view !== 'json'}
            className={view === 'json' ? `${BODY_CARD} flex flex-col p-4` : undefined}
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
  )

  // The live pane, named once rather than written at both call sites below: a
  // narrow and a wide layout each need it, and the six props are one fact
  // about this document, not two.
  const previewPane =
    fields === null ? null : (
      <PreviewPane
        fields={fields}
        body={isObject(draft.content) ? draft.content : {}}
        slug={slug}
        documentKey={doc.key}
        onBlockClick={setActiveBlock}
        highlightBlock={hoveredFormBlock}
        onClose={previewChoice.toggle}
      />
    )

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      {/* The page's own heading, for the outline a heading-navigating reader
          moves through: the aside and the problem list are sections of this
          document, and without it they would be the top of the page. Not
          drawn, because the breadcrumb already says it where sighted readers
          look. Key and locale, as the history sheet names the same thing. */}
      <h1 className="sr-only">
        {doc.key} ({doc.locale})
      </h1>
      {/* History and Preview are quiet, the publishing-actions menu is as it
          was, and the two that change the document come last: Save, then
          Publish, the one primary action on the screen. Where the document
          stands, and its locale, are on the bar's left — the route draws
          them, since they outlive this editor (`content.$.tsx`). */}
      <TopBarActions>
        <HistorySheet slug={slug} env={env} documentKey={doc.key} locale={doc.locale} quiet />
        <PreviewMenu
          slug={slug}
          env={env}
          documentKey={doc.key}
          locale={doc.locale}
          // Only where there is something to draw, as the toggle it replaces
          // was: a component whose fields could not be built has no preview.
          contentPreview={
            previewOffered
              ? { open: previewChoice.open, onToggle: previewChoice.toggle }
              : undefined
          }
        />
        {/* Looking rather than doing, like the two before it. `aria-expanded`
            and one name, rather than a name that flips: the button is the
            Details column's, and what a screen reader needs beyond that is
            whether the column is there. */}
        <IconNameTip name="Details">
          <Button
            ref={detailsToggle}
            variant="ghost"
            size="sm"
            aria-expanded={detailsOpen}
            aria-controls={`${asideId}-column`}
            onClick={() => setDetailsOpen(!detailsOpen)}
          >
            {detailsOpen ? (
              <PanelRightClose aria-hidden="true" />
            ) : (
              <PanelRightOpen aria-hidden="true" />
            )}
            <span className="max-xl:sr-only">Details</span>
          </Button>
        </IconNameTip>
        <PublishControls
          slug={slug}
          env={env}
          document={doc}
          dirty={dirty}
          defaultLocale={defaultLocale}
          // Said on the bar's left instead, by `DocumentStatus`.
          status={false}
          // Both awaited, because both confirmations stay open until the call
          // lands and close only if it worked — a dialog that dismissed itself
          // on a refusal would leave nothing on screen to explain it.
          // The version the confirmation summarised travels with the key: the
          // API refuses it if the draft has moved on, rather than publishing
          // content this person never read.
          onPublish={async (version) => {
            await publish.mutateAsync([{ key: doc.key, locale: doc.locale, version }])
          }}
          onUnpublish={async () => {
            await unpublish.mutateAsync(targets)
          }}
          // Both refusals are answered inside the confirmation that asked for
          // them, in front of the overlay rather than behind it: a modal hides
          // the page from sight and from assistive technology alike.
          publishError={publish.error === null ? null : readMessage(publish.error)}
          publishErrorCode={isApiError(publish.error) ? publish.error.code : null}
          onPublishClosed={publish.reset}
          unpublishError={unpublish.error === null ? null : readMessage(unpublish.error)}
          onUnpublishClosed={unpublish.reset}
        >
          <Separator orientation="vertical" className="h-6 w-px" />
          {/* `aria-disabled` rather than `disabled`, the trade the Form tab
              makes: a keyboard user can still land on Save and hear that
              there is nothing to save, and focus has somewhere to come back
              to after a save. The click is refused here — which also covers
              Enter in a field, since implicit submission clicks the form's
              button — and Ctrl+S checks the same flag. Outline, because
              Publish beside it is the screen's one primary (spec §4). */}
          <Button
            type="submit"
            form={METADATA_FORM}
            variant="outline"
            size="sm"
            aria-disabled={!canSave || undefined}
            // 70 rather than 50: `aria-disabled` is not `disabled`, so axe
            // does not exempt this button, and it has to keep its contrast
            // while there is nothing to save. 70% is still plainly dimmed.
            className="aria-disabled:opacity-70"
            onClick={(event) => {
              if (!canSave) event.preventDefault()
            }}
          >
            Save
          </Button>
        </PublishControls>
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
          // Two ways out, in the order they are worth trying: comparing keeps
          // both sides, reloading keeps one. Reloading is also how you lose
          // yours — so with anything unsaved it asks first, naming the
          // document (spec §9.2). With nothing to lose there is nothing to
          // confirm, and a dialog would just be in the way.
          action={
            <>
              <Button variant="outline" size="sm" onClick={() => setComparing(true)}>
                Compare and resolve
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => (dirty ? setConfirmReload(true) : void draft.reload())}
              >
                Reload
              </Button>
            </>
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
            <Button variant="outline" size="sm" onClick={retry}>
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

      {/* The other way a closure stays incomplete for good: it reached the
          bound and a schema past it was never asked for. Said once, here,
          because on screen it looks like nothing — the text, no toggle — and
          the person would otherwise be left wondering where the form went. */}
      {truncated ? (
        <Banner tone="error">
          This schema refers to more than {MAX_SCHEMAS} schemas; the fields past that are not
          checked.
        </Banner>
      ) : null}

      {/* News, not a place: the live region announces it and focus stays
          wherever the save was asked for — on Save after a click (it is
          `aria-disabled` rather than `disabled`, so it can keep focus with
          nothing left to save), in the editor or the Title field after
          Ctrl+S. A banner that took focus would be read twice, and would
          send the next three seconds of keystrokes nowhere. */}
      {draft.saved ? <Banner tone="success">Saved.</Banner> : null}

      {/* Expanded, the grid drops the 320px track rather than narrowing it.
          Below the breakpoint there is no second column to give up, so the
          two class lists are the same there and the toggle changes nothing. */}
      <div
        className={
          expanded
            ? 'grid min-h-0 flex-1 gap-6'
            : 'grid min-h-0 flex-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-8'
        }
      >
        {/* In place of the editor and the preview, and not of the aside: the
            history, the translations and the metadata form are all still worth
            reading while a conflict is being resolved — and the form is where
            the metadata the refused save carried came from. */}
        {resolving ? (
          <ConflictRecovery
            slug={slug}
            env={env}
            document={doc}
            draft={draft.draft}
            baseline={draft.baseline}
            conflictMetadata={draft.conflictMetadata}
            // The refetch is what lets `MetadataForm` reset to the metadata
            // that was just saved — *after* the draft already matches it, so
            // the reset lands on values nobody is still editing.
            onResolved={(saved) => {
              draft.resolved(saved)
              setComparing(false)
              void refetch()
            }}
            onCancel={() => setComparing(false)}
          />
        ) : !previewOffered || !previewChoice.open ? (
          editorColumn
        ) : narrow ? (
          // Below the breakpoint the two stop being readable side by side —
          // markdown-editor.tsx's own approach: tabs rather than
          // two panes squeezed narrow. "Edit" first and selected, because a
          // document editor is a screen for editing; the preview is what you
          // check.
          // A floor of its own below `lg`, for the reason the editor column
          // has one: its grid track is sized by it, and without one the tabs
          // were drawn at no height, over the top of the first card. Room for
          // the column's 384 px and the tab list above it.
          <Tabs defaultValue="edit" className="flex min-h-0 flex-1 flex-col max-lg:min-h-112">
            <TabsList>
              <TabsTrigger value="edit">Edit</TabsTrigger>
              <TabsTrigger value="preview">{copy.contentPreview}</TabsTrigger>
            </TabsList>
            <TabsContent value="edit" className="min-h-0 flex-1">
              {editorColumn}
            </TabsContent>
            <TabsContent value="preview" className="min-h-0 flex-1">
              {previewPane}
            </TabsContent>
          </Tabs>
        ) : (
          <div className="grid min-h-0 flex-1 grid-cols-2 gap-6">
            {editorColumn}
            {previewPane}
          </div>
        )}

        {/* Named, because a complementary landmark with no name is just
            "complementary" in a screen reader's list of them — and named by
            a heading of its own, so the column has an entry in the outline
            as well as in the landmarks. The heading says what the panels
            below have in common, and is for the reader who navigates by
            them: on screen the panels' own headings already do the job —
            and those are one level down, so the outline nests them here. */}
        {/* Hidden while expanded, never unmounted. What is in here is a form
            somebody may be halfway through: unmounting it would throw away a
            title being typed and tell the unsaved guard the document was
            clean again, so closing the column would quietly discard work. `hidden` is
            what takes the column out of the tab order and out of the
            accessibility tree — a landmark left visible-to-assistive-tech at
            nought pixels is one a screen reader still walks into — and the
            class beside it is what makes `display: none` win over `flex`,
            which is a plain class of the same specificity. */}
        <aside
          id={`${asideId}-column`}
          aria-labelledby={asideId}
          hidden={expanded}
          className={expanded ? 'hidden' : 'flex min-w-0 flex-col gap-4'}
        >
          <h2 id={asideId} className="sr-only">
            About this document
          </h2>
          {/* At the top whenever it shows (spec §5.3's ruling): it is the
              one card asking for something — fields this translation is
              still serving in another language — and Apply is right here. */}
          {inherits ? (
            <InheritedPanel
              locale={doc.locale}
              defaultLocale={defaultLocale}
              defaultContent={defaultContent}
              sharedPaths={sharedPaths}
              wholePaths={wholePaths}
              content={draft.content}
              valid={draft.valid}
              onApply={draft.applyJson}
            />
          ) : null}

          {/* About the document as a whole rather than the locale on screen:
              it is what says whether there is anywhere else to go. A project
              with one locale has no translations, and an empty list saying
              so would be furniture. */}
          {translatable ? (
            <TranslationsPanel
              slug={slug}
              env={env}
              documentKey={doc.key}
              locale={doc.locale}
              defaultLocale={defaultLocale}
              dirty={dirty}
            />
          ) : null}

          {/* Draws itself only when something points here — except on a
              copy, which always carries it: Add to data lake is in it. */}
          {referable || isCopy ? (
            <UsedByPanel
              slug={slug}
              env={env}
              documentKey={doc.key}
              locale={doc.locale}
              defaultLocale={defaultLocale}
              lakes={isCopy}
            />
          ) : null}

          {/* Details, Publishing and Change note: one form, three cards, the
              note last because it is the last thing a save carries. */}
          <MetadataForm
            slug={slug}
            env={env}
            defaultLocale={defaultLocale}
            formId={METADATA_FORM}
            document={doc}
            onSave={draft.save}
            disabled={resolving}
            onDirtyChange={setMetadataDirty}
            onBanner={setMetadataBanner}
            // Said here rather than inside the form, which has no idea why:
            // the panel is where both sides of the metadata are shown and
            // answered, and a title typed here meanwhile would go nowhere —
            // the resolved save carries the chosen side, and the read after
            // it puts these fields back to what was saved.
            notice={
              resolving ? (
                <p className="text-xs text-muted-foreground">
                  Metadata is chosen in the comparison while a conflict is open.
                </p>
              ) : null
            }
          />
        </aside>
      </div>
    </div>
  )
}
