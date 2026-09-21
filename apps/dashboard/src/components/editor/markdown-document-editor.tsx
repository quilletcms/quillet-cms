import { lazy, Suspense } from 'react'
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
 * ProseMirror at all. Radix unmounts the panel that is not on screen, so the
 * import is not reached until somebody is actually looking at Visual.
 */
const MarkdownVisual = lazy(async () => ({
  default: (await import('./markdown-visual')).MarkdownVisual,
}))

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
 * Two named views of one body, so a tablist — and `Visual` first, because
 * writing prose is what the screen is for and the text is the escape hatch.
 * Which one a document opens in is one question asked of two different things:
 * what the writer last chose, which is a preference, and whether the visual
 * schema can hold this body at all, which is a fact. The fact wins.
 *
 * The check reads the bytes on screen rather than the bytes the editor opened
 * with. Somebody who pastes a `<div>` into Source has made the document
 * unrepresentable and has to be told before they reach for Visual, and a body
 * whose `*` bullets Visual has just rewritten is canonical now, so its notice
 * goes away by itself. It costs a Markdown parse per change, which is the same
 * order as the serialisation Visual already does on every transaction.
 */
export function MarkdownDocumentEditor({
  value,
  onChange,
  readOnly,
  label,
  slug,
  documentKey,
  locale,
}: MarkdownDocumentEditorProps) {
  const check = representabilityOf(value)
  const { mode, setMode } = useMarkdownMode(slug, documentKey, locale, check.representable)

  // One sentence or none. The respelling note is not shown on a body nobody
  // can edit: "the first time you edit" is a promise about a keystroke that
  // read-only makes impossible.
  const notice = !check.representable
    ? unrepresentableNotice(check.what)
    : check.canonical || readOnly
      ? null
      : copy.markdownRespelling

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
        if (next === 'visual' && !check.representable) return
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
          <TabsTrigger value="visual" aria-disabled={check.representable ? undefined : true}>
            Visual
          </TabsTrigger>
          <TabsTrigger value="source">Source</TabsTrigger>
        </TabsList>
      </EditorToolbar>
      <TabsContent value="visual" className="flex min-h-0 flex-1 flex-col">
        <Suspense fallback={<LoadingState label="Loading the editor" rows={4} />}>
          <MarkdownVisual
            value={value}
            onChange={onChange}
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
        <MarkdownEditor value={value} onChange={onChange} readOnly={readOnly} label={label} />
      </TabsContent>
    </Tabs>
  )
}
