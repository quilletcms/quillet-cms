import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  canonicalityOf,
  representabilityOf,
  unrepresentableNotice,
  type Representability,
} from '@/lib/markdown/representable'
import { copy } from '@/lib/copy'
import { LoadingState } from '@/components/states/loading-state'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { NARROW, useMediaQuery } from '@/lib/use-media-query'
import { EditorToolbar, ExpandToggle, PreviewOnlyToggle } from './editor-toolbar'
import { MarkdownEditor } from './markdown-editor'
import { useMarkdownMode, type MarkdownMode } from './use-markdown-mode'

/**
 * Behind a `lazy()` of its own, inside this file rather than in
 * `document-body.tsx`: a document that opens in Source — every document this
 * editor refuses, and every one whose writer prefers the text — never fetches
 * `@tiptap/react`, the toolbar or the table menu. Radix unmounts the panel
 * that is not on screen, so the import is not reached until somebody is
 * actually looking at Visual. The round-trip library itself is not deferred,
 * because the representability check below reads it on every document.
 */
const MarkdownVisual = lazy(async () => ({
  default: (await import('./markdown-visual')).MarkdownVisual,
}))

/**
 * How many of this editor's own emissions to recognise on the way back in —
 * the same bound, and the same reason, as `markdown-visual.tsx`'s.
 */
const REMEMBERED = 20

/** One of this editor's own emissions, and the surface that made it. */
interface Said {
  body: string
  /** Which editor was on screen when it was written; `null` before one is. */
  from: MarkdownMode | null
}

export interface MarkdownDocumentEditorProps {
  /**
   * The Markdown this document holds, and the string it is written back
   * through.
   *
   * **The parent must echo what `onChange` gave it, byte for byte.** This
   * editor tells a keystroke from a body arriving out of nowhere — a reload, a
   * conflict resolved, a version restored — by recognising its own bytes
   * coming home through the draft, and a body it does not recognise is a
   * document opening: the check is run again and the editing surface is
   * rebuilt. A parent that trimmed, normalised or re-serialised the string on
   * the way through would make every keystroke look like a restore, which is a
   * surface rebuilt and a caret lost per letter typed. `useDocumentDraft`'s
   * `setDraft` stores the string as given, which is what makes this hold.
   *
   * Recognising the bytes rather than guessing at them is deliberate: a
   * comparison that tolerated a difference would be a comparison that
   * sometimes calls a real restore a keystroke, and that one is silent.
   */
  value: string
  onChange: (value: string) => void
  /** Shown rather than edited — the default locale beside an untranslated one. */
  readOnly?: boolean
  /** What the surface is called; only worth overriding when it is read-only. */
  label?: string
  /** The project this document belongs to, and an image would be picked from. */
  slug: string
  /** The document's key: the mode is remembered per document. */
  documentKey: string
  /** And per locale, because the same key in two locales is two bodies. */
  locale: string
  /**
   * Whether the content column has taken the whole width (§3.3).
   *
   * Held by the screen rather than here because the aside it hides is the
   * screen's, not this editor's — and taken as a prop pair rather than read
   * from a context so the one `md` branch in `document-body.tsx` says plainly
   * what a Markdown body needs from whoever is drawing it.
   */
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
}

/**
 * A Markdown document, and what counts as opening one (§3.1).
 *
 * Everything below is decided when a document *opens* — which mode, which
 * notice, which remembered preference — so this decides when that happens, and
 * says so with a `key`. A remount rather than an effect per piece of it,
 * because a list of resets is a list with one forgotten in it.
 *
 * Three things count as opening. Another key or another locale in this slot
 * is plainly a different document. So is a body this editor never wrote: a
 * reload, a conflict resolved, a version restored into the draft. That second
 * one is why `said` exists — the writer's own keystrokes come back through
 * `value` a render or two later by way of the draft, and those are not a new
 * document, they are the same one being written. Without the distinction, a
 * restore that brings back raw HTML would land inside a visual editor the
 * writer had chosen for the body it replaced, with the tab still enabled and
 * nothing said about it.
 *
 * And so, third, is a body Visual cannot hold arriving into Visual from the
 * *other* surface — even one this editor itself wrote, a keystroke earlier,
 * in Source. Being recognised is not a licence to land anywhere: `said`
 * answers who wrote these bytes, and the question Visual is asking is whether
 * it can hold them.
 *
 * The comparison is made while rendering rather than in an effect, and `said`
 * is state for that reason alone: by the time an effect could look, the visual
 * surface below has already been handed the new body and has already tried to
 * parse it.
 */
export function MarkdownDocumentEditor(props: MarkdownDocumentEditorProps) {
  const { value, onChange, slug, documentKey, locale } = props
  const identity = `${slug}\u0000${documentKey}\u0000${locale}`

  // What is on screen, reported back up by the document below and therefore
  // current rather than one opening behind. Two readers: the next opening, so
  // a body replacing another moves nobody between editors unless it must — a
  // writer reading a refused body in Source stays in Source when a clean one
  // is restored — and the opening test below, which has to know whether a
  // body Visual cannot hold is a body arriving *into Visual*. Cleared when
  // the *document* changes, because another key or another locale is not the
  // reading somebody was in the middle of.
  const [previousMode, setPreviousMode] = useState<MarkdownMode | null>(null)

  // What this editor has said, and which of its two surfaces said it. The
  // surface matters because the two make different promises: bytes Visual
  // wrote are bytes Visual was holding a moment ago, while bytes Source wrote
  // are only bytes somebody typed — Source is where raw HTML gets in.
  const [said, setSaid] = useState<Said[]>([])
  const report = useCallback(
    (next: string) => {
      setSaid((before) => [{ body: next, from: previousMode }, ...before].slice(0, REMEMBERED))
      onChange(next)
    },
    [onChange, previousMode],
  )

  // Which of this editor's own emissions these bytes are, if they are one.
  // Read twice below: once to decide how dearly the answer about them has to
  // be bought, and once by the opening test.
  const echo = said.find((one) => one.body === value)

  // A body Visual is holding *and wrote*, which is what a keystroke in Visual
  // produces and nothing else does.
  const ownVisualBody = previousMode === 'visual' && echo?.from === 'visual'

  // The body as it stands, asked once per body and asked here rather than in
  // the document below because both of them read it now: the opening test
  // needs it before the document is rendered, and the tab gate and the notice
  // need it after. One call per body either way — it is handed down rather
  // than asked twice.
  //
  // Two different calls, though, because two different questions are live.
  // The full check renders the body twice — the round trip's output and the
  // source — to answer whether Visual could hold it, and while Visual *is*
  // holding it that answer is read by nobody: the tab gate is `null` from
  // Visual by construction, and the opening test's third clause asks about a
  // body the *other* surface wrote. What is still read is `canonical`, which
  // is the round trip alone. So a keystroke in Visual pays for one parse and
  // one serialisation rather than for those plus two more parses, which on a
  // 40 KB document is the difference between a comfortable keystroke and a
  // visibly slow one. Everything else — a body arriving from outside, a
  // keystroke in Source, a document opening — still asks the whole question.
  const live = useMemo(
    () => (ownVisualBody ? canonicalityOf(value) : representabilityOf(value)),
    [ownVisualBody, value],
  )

  // Which opening this is: the document it was, the body as it stood on the
  // last render, and a count that makes every opening a new `key` even when
  // the same document is opened twice.
  //
  // `seen` is the *previous render's* body and not the body this editor
  // opened on, which is the difference between noticing a restore and missing
  // one: a writer who takes the raw HTML out of a body and is then handed the
  // original back by a restore is being given a body that equals the one this
  // editor opened on, and that is an opening like any other. Compared against
  // what it opened on, it would look like nothing had happened at all — and
  // the raw HTML would sit inside the visual editor as literal text.
  const [opened, setOpened] = useState(() => ({ identity, seen: value, at: 0 }))
  if (identity !== opened.identity || value !== opened.seen) {
    // A document opens when the slot names a different one, when a body this
    // editor never wrote replaces the one on screen, or when a body Visual
    // cannot hold arrives into Visual from the other surface.
    //
    // That third clause is there because `report` is the `onChange` of both
    // of them: raw HTML typed into Source is in `said` like anything else, so
    // a restore handing that body back after the writer has moved on to
    // Visual would be read as their own typing, and the raw HTML would sit
    // inside TipTap as literal text under a tab still offering to edit it.
    // Being recognised is not a licence to land anywhere — `said` answers who
    // wrote these bytes, and Visual is asking whether it can hold them.
    //
    // Which is why the clause asks *which* surface wrote them, and not only
    // whether Visual is the one on screen. Both other readings are wrong in a
    // way a test pins. A body Visual itself wrote is one Visual was holding a
    // moment ago, however the check reads it on the way back — somebody
    // typing `$x = 1$` into a paragraph has written something that parses as
    // math, and throwing them out of the editor they are typing in over a
    // half-written formula is the whole thing the opening answer exists to
    // prevent. And while Source is on screen a refused body is that writer's
    // own typing too, so remounting would cost a caret per letter of the
    // `<div>` they are halfway through; the live check has already disabled
    // the tab, and nothing else has to happen.
    //
    // Anything else is the writer's own keystroke coming home through the
    // draft, which moves `seen` and nothing else.
    //
    // Adjusting state while rendering, which React re-runs before it renders
    // any child — so nothing below ever sees a body from one document under
    // the key of another.
    const opening =
      identity !== opened.identity ||
      echo === undefined ||
      (!live.representable && previousMode === 'visual' && echo.from !== 'visual')
    setOpened({ identity, seen: value, at: opening ? opened.at + 1 : opened.at })
    if (opening) setSaid([])
    if (identity !== opened.identity) setPreviousMode(null)
  }

  return (
    <MarkdownDocument
      key={`${opened.identity}\u0000${opened.at}`}
      {...props}
      live={live}
      onChange={report}
      previousMode={previousMode}
      onModeChange={setPreviousMode}
    />
  )
}

interface MarkdownDocumentProps extends MarkdownDocumentEditorProps {
  /** Whether the body as it stands can be held visually, asked once per body. */
  live: Representability
  /** What was on screen when this document replaced another, if it did. */
  previousMode: MarkdownMode | null
  /** Told what is on screen, so the opening after this one can carry it. */
  onModeChange: (mode: MarkdownMode) => void
}

/**
 * One document, from the moment it opens to the moment it is replaced.
 *
 * Two named views of one body, so a tablist — and `Visual` first, because
 * writing prose is what the screen is for and the text is the escape hatch.
 * Which one a document opens in is one question asked of two different things:
 * what the writer last chose, which is a preference, and whether the visual
 * schema can hold this body at all, which is a fact. The fact wins.
 *
 * **The mode is decided once, and then only by a click.** The check runs on
 * the body this editor opened, not on the body as it is being typed. A writer
 * deleting the last `<` of a `<div>` in Source would otherwise be thrown into
 * Visual mid-keystroke, and a writer typing `$x = 1$` or `[^1]` in Visual would
 * be thrown into Source under a notice about a document they are halfway
 * through writing. What a live check may do is enable or disable the Visual
 * *tab* — so the raw HTML coming out makes the tab available, and clicking it
 * is still the writer's move to make. A body written in Visual that reads as
 * math by the time it is saved opens in Source the next time, which is where
 * that answer belongs: at the opening.
 */
function MarkdownDocument({
  value,
  onChange,
  readOnly,
  label,
  slug,
  documentKey,
  locale,
  expanded,
  onExpandedChange,
  live,
  previousMode,
  onModeChange,
}: MarkdownDocumentProps) {
  // `live` is the body as it stands. Every render but the first is the
  // writer's own editing: an outside replacement remounts this component, so
  // "the first render" and "the opening" are the same moment.
  //
  // Which is what makes this the answer for the body that was opened. A state
  // rather than a second call, so it stays behind while `live` moves on — and
  // the mode this document replaced is frozen for the same reason: it is a
  // fact about the opening, and the parent keeps it current for the next one.
  const [openedRepresentable] = useState(live.representable)
  const [carried] = useState(previousMode)
  const { mode, setMode } = useMarkdownMode(slug, documentKey, locale, openedRepresentable, carried)
  useEffect(() => onModeChange(mode), [mode, onModeChange])

  // Whether the Source tab is showing the rendered document instead of the
  // two panes (§3.3). Per session like the width beside it, and kept here
  // rather than in `MarkdownEditor` because the toolbar the toggle lives in is
  // this component's — the editor below is the one screen the dashboard has
  // always had, and Source is not the only place it is used.
  const [previewOnly, setPreviewOnly] = useState(false)

  // Below the breakpoint the Source editor is already tabs rather than two
  // panes, and its Preview tab already gives the preview the whole width — so
  // there is nothing here to offer, and offering it would be a button that
  // does nothing.
  const narrow = useMediaQuery(NARROW)

  // `Escape` collapses (§3.3), and hands the keyboard back to the button that
  // took the width away — the person may be in the editor, and a collapse that
  // left focus there would leave nothing to press to undo it.
  //
  // On this region rather than on the window, because `Escape` belongs to
  // whatever is on top and the width is the bottom of the stack. A dialog and
  // a popover are portalled out of here, so their `Escape` never reaches this
  // listener at all; one rendered in place is caught by the other two guards.
  // `defaultPrevented` is the reliable half — Radix dismisses on a *capture*
  // listener on the document and calls `preventDefault` when it does, so by
  // the time this bubble-phase handler runs the answer is already recorded —
  // and the focus test covers a layer that dismisses without saying so. This
  // one never calls `preventDefault` itself: nothing else is waiting on it,
  // and the key is not this component's to consume.
  //
  // Bound only while something is expanded, which is what keeps `Escape` free
  // on a JSON document, where nothing is.
  const regionRef = useRef<HTMLDivElement>(null)
  const expandRef = useRef<HTMLButtonElement>(null)

  /**
   * The collapse itself, asked by whoever heard the key.
   *
   * Two things hear it, and they have to give the same answer. The listener
   * below hears an `Escape` pressed on a tab, a toggle or the Source editor.
   * It does **not** hear one pressed inside the visual surface:
   * `prosemirror-view`'s `captureKeyDown` returns true for every `Escape` and
   * the view then calls `preventDefault()`, so by the time this listener runs
   * the guard that exists to leave a dismissable layer its own key reads the
   * editor as having consumed it. So the surface is given this to call from a
   * keyboard shortcut of its own, which runs *before* ProseMirror's capture.
   *
   * Answering `false` when nothing is expanded is what lets the shortcut fall
   * through: `Escape` is not this editor's key unless there is a width to give
   * back.
   */
  const collapse = useCallback(() => {
    if (!expanded) return false
    onExpandedChange(false)
    expandRef.current?.focus()
    return true
  }, [expanded, onExpandedChange])

  useEffect(() => {
    if (!expanded) return
    const region = regionRef.current
    if (region === null) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      // Read off the ref rather than the captured node so the answer is about
      // the region as it stands when the key is pressed.
      if (regionRef.current?.contains(window.document.activeElement) !== true) return
      collapse()
    }
    region.addEventListener('keydown', onKeyDown)
    return () => region.removeEventListener('keydown', onKeyDown)
  }, [expanded, collapse])

  // Whether Visual could be entered *now* — the one thing the live body is
  // allowed to decide. The answer is asked of every body, because the note
  // below needs it anyway, but it is only ever *acted* on from Source. What
  // Visual writes cannot be raw HTML, its schema has no room for it; a writer
  // can certainly type `$x = 1$` into it, and throwing them out of the editor
  // they are typing in over a half-written formula is the whole thing the
  // opening answer exists to prevent. From Source it is not optional:
  // `parseMarkdown` throws on a token it has no spec for, so a tab left
  // enabled over raw HTML would be a tab that breaks the editor when pressed.
  const refusal = mode === 'visual' || live.representable ? null : live.what

  // One sentence or none, both about the body as it stands now. The refusal
  // is the disabled tab's explanation, so it comes and goes with the tab: a
  // sentence saying the editor cannot represent this body, beside a Visual tab
  // somebody can click, would be the screen contradicting itself. It is shown
  // on a read-only body too, because why the document is in Source is worth
  // knowing whether or not it can be written to. The respelling note is a
  // warning about what the next keystroke will do, so it goes when that
  // keystroke has done it — a note still promising to rewrite `*` bullets that
  // are already `-` is a note nobody can act on — and it is *not* shown where
  // there will be no keystroke. Neither ever moves the mode.
  const notice =
    refusal !== null
      ? unrepresentableNotice(refusal)
      : !readOnly && live.representable && !live.canonical
        ? copy.markdownRespelling
        : null

  return (
    <Tabs
      ref={regionRef}
      value={mode}
      // The refusal lives here rather than on the trigger's `disabled`. A
      // `disabled` tab is a tab the keyboard cannot reach, so the one control
      // that explains why the document is in Source would be the one control
      // somebody browsing by keyboard never finds; `aria-disabled` announces
      // it and leaves it reachable, and this is what makes the announcement
      // true.
      onValueChange={(next) => {
        if (next === 'visual' && refusal !== null) return
        // Preview only is a choice about the Source tab's two panes, so it is
        // over when that tab is: coming back to a Source pane that is not
        // there would be a document that had quietly stopped being editable.
        if (next !== 'source') setPreviewOnly(false)
        setMode(next as MarkdownMode)
      }}
      className="flex min-h-0 flex-1 flex-col"
    >
      <EditorToolbar
        message={
          notice === null ? null : (
            <p role="status" className="text-xs text-muted-foreground">
              {notice}
            </p>
          )
        }
      >
        <TabsList>
          <TabsTrigger value="visual" aria-disabled={refusal === null ? undefined : true}>
            Visual
          </TabsTrigger>
          <TabsTrigger value="source">Source</TabsTrigger>
        </TabsList>
        {/* Not on a read-only body: the one screen that shows one — the
            default locale beside an untranslated one — has no aside to hide,
            and a toggle there would be a button that does nothing. */}
        {readOnly ? null : (
          <ExpandToggle
            ref={expandRef}
            expanded={expanded}
            onToggle={() => onExpandedChange(!expanded)}
          />
        )}
        {mode === 'source' && !narrow ? (
          <PreviewOnlyToggle open={previewOnly} onToggle={() => setPreviewOnly((was) => !was)} />
        ) : null}
      </EditorToolbar>
      <TabsContent value="visual" className="flex min-h-0 flex-1 flex-col">
        <Suspense fallback={<LoadingState label="Loading the editor" rows={4} />}>
          <MarkdownVisual
            value={value}
            onChange={onChange}
            readOnly={readOnly}
            label={label}
            slug={slug}
            onEscape={collapse}
          />
        </Suspense>
      </TabsContent>
      <TabsContent value="source" className="flex min-h-0 flex-1 flex-col">
        {/* The whole of the existing editor, preview and all: Source is not a
            thinner view of the document, it is the one the dashboard has
            always had (§3.1), and what a body renders as is exactly what
            somebody editing its markup by hand needs beside them. */}
        <MarkdownEditor
          value={value}
          onChange={onChange}
          readOnly={readOnly}
          label={label}
          previewOnly={previewOnly}
        />
      </TabsContent>
    </Tabs>
  )
}
