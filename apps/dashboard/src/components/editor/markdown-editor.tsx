import CodeMirror from '@uiw/react-codemirror'
import { markdown } from '@codemirror/lang-markdown'
import { EditorView } from '@codemirror/view'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeSanitize from 'rehype-sanitize'
import { cn } from 'cn'
import { assetUrlTransform } from '@/lib/asset-path'
import { codeTheme } from './code-theme'
import { contentLabel, readOnlyExtension } from './content-label'
import { useIsDark } from '@/lib/theme'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { NARROW, useMediaQuery } from '@/lib/use-media-query'

export interface MarkdownEditorProps {
  value: string
  onChange: (value: string) => void
  /** Shown rather than edited — the default locale beside an untranslated one. */
  readOnly?: boolean
  /** What the surface is called; only worth overriding when it is read-only. */
  label?: string
  /**
   * Attributes for the editing surface itself — `id`, `aria-describedby`,
   * `aria-invalid`.
   *
   * How this becomes a *form field*: a schema may ask for a Markdown widget on
   * one property (`x-quillet.widget`), and a field's label, help and error have
   * to reach the element that actually has the textbox role. That element is a
   * `contenteditable` several levels inside CodeMirror, so the attributes go
   * through the editor rather than onto any wrapper here.
   */
  contentAttributes?: Record<string, string>
  /**
   * The rendered document alone, without the text beside it (§3.3).
   *
   * Only the wide layout has two panes to choose between: narrow is already
   * tabs, and its Preview tab is this same thing by another route. Read rather
   * than held here because the toggle belongs in the document editor's
   * toolbar, above both of them.
   */
  previewOnly?: boolean
}

/**
 * The Markdown of a document, as the text it is.
 *
 * Exported under its own name because it is now one of two ways to write the
 * same body (§3.1): the visual editor's Source tab is this component and
 * nothing else, so the escape hatch is the editor people already know rather
 * than a second, thinner one written for the occasion.
 */
export function MarkdownSource({
  value,
  onChange,
  readOnly,
  label,
  contentAttributes,
}: MarkdownEditorProps) {
  const isDark = useIsDark()
  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      // `none`, so the package's own light theme is never installed: it paints
      // a white surface under text that takes the page's colour, which in the
      // dark theme is white on white. `codeTheme` supplies both halves.
      theme="none"
      extensions={[
        markdown(),
        codeTheme(isDark),
        contentLabel(label),
        ...(contentAttributes ? [EditorView.contentAttributes.of(contentAttributes)] : []),
        ...(readOnly ? [readOnlyExtension] : []),
      ]}
      height="100%"
      className="h-full overflow-auto rounded-lg border text-sm"
    />
  )
}

/**
 * The preview, as a landmark of its own.
 *
 * Named and labelled rather than a bare `<div>`: it is a second copy of the
 * same document, and a screen reader moving through the page has to be able to
 * tell which of the two it has landed in.
 *
 * Sanitised with the default schema, which is the SDK's `renderMarkdown`
 * pipeline and not a precaution: without it a `<script>` in a body previews
 * here and vanishes on the site, so the one screen whose job is to say what
 * the reader will see would be the one screen that lies about it.
 *
 * `urlTransform` is react-markdown's own sanitising with one step after it: a
 * picture is stored as `/d/v1/<slug>/assets/<id>`, which a browser resolves
 * against the document it is drawn in, and this says out loud that the document
 * it belongs to is the API's (`asset-path.ts`).
 */
function Preview({ value, className }: { value: string; className?: string }) {
  return (
    <div
      aria-label="Preview"
      role="region"
      className={cn(
        'prose prose-sm prose-quillet dark:prose-invert h-full max-w-none overflow-auto rounded-lg border p-4',
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize]}
        urlTransform={assetUrlTransform}
      >
        {value}
      </ReactMarkdown>
    </div>
  )
}

/**
 * A Markdown document, written on the left and read on the right (spec §9.2).
 *
 * The preview is not a mode you switch into: seeing what a table or a footnote
 * turned into while you are still typing it is the point, and a preview behind
 * a button is one people stop pressing. It becomes a tab only when the window
 * cannot hold both — and then it is *tabs*, not a toggle, because two named
 * views of one document is exactly what a tablist is for.
 */
export function MarkdownEditor({
  value,
  onChange,
  readOnly,
  label,
  contentAttributes,
  previewOnly = false,
}: MarkdownEditorProps) {
  const narrow = useMediaQuery(NARROW)

  if (narrow) {
    return (
      // `Write` first and selected: this is a screen for writing, and the
      // preview is what you check, not what you arrive at.
      <Tabs defaultValue="write" className="flex min-h-0 flex-1 flex-col">
        <TabsList>
          <TabsTrigger value="write">Write</TabsTrigger>
          <TabsTrigger value="preview">Preview</TabsTrigger>
        </TabsList>
        <TabsContent value="write" className="min-h-0">
          <MarkdownSource
            value={value}
            onChange={onChange}
            readOnly={readOnly}
            label={label}
            contentAttributes={contentAttributes}
          />
        </TabsContent>
        <TabsContent value="preview" className="min-h-0">
          <Preview value={value} />
        </TabsContent>
      </Tabs>
    )
  }

  // The whole width, and the text not merely narrowed but gone: a pane half a
  // screen wide is what the person just asked to stop looking at, and the one
  // they are reading is a rendered page rather than a column of markup.
  if (previewOnly) return <Preview value={value} className="min-h-0 flex-1" />

  return (
    <div className="grid min-h-0 flex-1 grid-cols-2 gap-4">
      <MarkdownSource
        value={value}
        onChange={onChange}
        readOnly={readOnly}
        label={label}
        contentAttributes={contentAttributes}
      />
      <Preview value={value} />
    </div>
  )
}
