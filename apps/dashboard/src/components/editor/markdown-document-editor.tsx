import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { representabilityOf, unrepresentableNotice } from '@/lib/markdown/representable'
import { copy } from '@/lib/copy'
import { LoadingState } from '@/components/states/loading-state'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { EditorToolbar } from './editor-toolbar'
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

export interface MarkdownDocumentEditorProps {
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
 * A Markdown document, in whichever of its two editors it belongs in (§3.1).
 *
 * Everything below is decided when a document *opens* — which mode, which
 * notice, which remembered preference — so the document it was decided for has
 * to be the one on screen. A `key` rather than an effect per piece of that,
 * because a list of resets is a list with one forgotten in it: another key or
 * another locale in this slot is a different body, and a different body is a
 * fresh editor.
 */
export function MarkdownDocumentEditor(props: MarkdownDocumentEditorProps) {
  return (
    <MarkdownDocument
      key={`${props.slug}\u0000${props.documentKey}\u0000${props.locale}`}
      {...props}
    />
  )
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
}: MarkdownDocumentEditorProps) {
  // What this editor has said, so a body arriving through `value` can be told
  // from the writer's own keystrokes coming home a render later by way of the
  // draft. Bounded and a ref, exactly as the visual surface's own list is.
  const reported = useRef<string[]>([])
  const report = useCallback(
    (next: string) => {
      reported.current = [next, ...reported.current].slice(0, REMEMBERED)
      onChange(next)
    },
    [onChange],
  )

  // The body this editor opened on, and the answer for it. Replaced only when
  // a body it has never written arrives — a reload, a conflict resolution, a
  // version restored into the draft — because that is a different document to
  // open, and never for an edit the writer made.
  const [opened, setOpened] = useState(() => ({ body: value, check: representabilityOf(value) }))
  useEffect(() => {
    if (value === opened.body || reported.current.includes(value)) return
    reported.current = []
    setOpened({ body: value, check: representabilityOf(value) })
  }, [value, opened.body])

  const { mode, setMode } = useMarkdownMode(slug, documentKey, locale, opened.check.representable)

  // Whether Visual could be entered *now*, which is the one thing the live
  // body is allowed to decide. Asked only from Source: what Visual writes is
  // representable by construction — its schema has no room for anything else
  // — so a parse per keystroke to confirm it would be a cost with no question
  // behind it. From Source it is not optional: `parseMarkdown` throws on a
  // token it has no spec for, so a tab left enabled over raw HTML would be a
  // tab that breaks the editor when it is pressed.
  const live = useMemo(() => (mode === 'visual' ? null : representabilityOf(value)), [mode, value])
  const refusal = live !== null && !live.representable ? live.what : null

  // One sentence or none. The refusal is the disabled tab's explanation, so
  // it comes and goes with the tab rather than with the mode: a sentence
  // saying the editor cannot represent this body, sitting beside a Visual tab
  // somebody can now click, would be the screen contradicting itself. The
  // respelling note is about the body as it opened, which is the only body it
  // is a true statement about — and it is not shown on one nobody can edit,
  // because "the first time you edit" is a promise about a keystroke that
  // read-only makes impossible.
  const notice =
    refusal !== null
      ? unrepresentableNotice(refusal)
      : !readOnly && opened.check.representable && !opened.check.canonical
        ? copy.markdownRespelling
        : null

  return (
    <Tabs
      value={mode}
      // The refusal lives here rather than on the trigger's `disabled`. A
      // `disabled` tab is a tab the keyboard cannot reach, so the one control
      // that explains why the document is in Source would be the one control
      // somebody browsing by keyboard never finds; `aria-disabled` announces
      // it and leaves it reachable, and this is what makes the announcement
      // true.
      onValueChange={(next) => {
        if (next === 'visual' && refusal !== null) return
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
      </EditorToolbar>
      <TabsContent value="visual" className="flex min-h-0 flex-1 flex-col">
        <Suspense fallback={<LoadingState label="Loading the editor" rows={4} />}>
          <MarkdownVisual
            value={value}
            onChange={report}
            readOnly={readOnly}
            label={label}
            slug={slug}
          />
        </Suspense>
      </TabsContent>
      <TabsContent value="source" className="flex min-h-0 flex-1 flex-col">
        {/* The whole of the existing editor, preview and all: Source is not a
            thinner view of the document, it is the one the dashboard has
            always had (§3.1), and what a body renders as is exactly what
            somebody editing its markup by hand needs beside them. */}
        <MarkdownEditor value={value} onChange={report} readOnly={readOnly} label={label} />
      </TabsContent>
    </Tabs>
  )
}
