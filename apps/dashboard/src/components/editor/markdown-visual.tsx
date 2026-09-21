import { useEffect, useRef, useState, type ReactNode } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import { MARKDOWN_EXTENSIONS } from '@/lib/markdown/extensions'
import { parseMarkdown } from '@/lib/markdown/parse'
import { serialiseMarkdown } from '@/lib/markdown/serialise'
import { CONTENT_LABEL } from './content-label'
import { MarkdownIO } from './markdown-io'
import { MarkdownToolbar } from './markdown-toolbar'

/**
 * How many of this editor's own emissions to recognise on the way back in.
 *
 * Only ever the handful of renders between a keystroke and its echo through
 * the draft; a bound rather than a growing list, because the alternative is a
 * string per keystroke kept for the length of a session.
 */
const REMEMBERED = 20

export interface MarkdownVisualProps {
  value: string
  onChange: (value: string) => void
  /** Shown rather than edited — the default locale beside an untranslated one. */
  readOnly?: boolean
  /** What the surface is called; only worth overriding when it is read-only. */
  label?: string
  /** The project an image is picked from. */
  slug: string
  /** Attributes for the editing surface itself — `id`, `aria-describedby`. */
  contentAttributes?: Record<string, string>
  /** The Image control, supplied rather than imported (`markdown-toolbar.tsx`). */
  image?: ReactNode
}

/**
 * A Markdown document, edited as what it means (spec §3.1).
 *
 * **What is stored is Markdown.** This editor keeps a ProseMirror document in
 * memory and serialises it on every transaction into the same
 * `onChange(markdown)` the CodeMirror view has always called — so autosave,
 * `If-Match` conflict detection and the version message flow are untouched, and
 * the bytes the CLI pulls are the bytes this editor wrote.
 *
 * **A no-op never dirties.** Three rules, each with a test. Content arrives
 * only through `content:` and `setMarkdown`, neither of which emits an update.
 * `onUpdate` compares its serialisation with the last value this editor was
 * given and says nothing when they match, so a cursor move or an undo back to
 * the start reports nothing. And `trailingNode` is off, for the reason
 * `tiptap-surface.tsx` gives: it appends a paragraph nobody typed.
 *
 * **The value coming home.** As in the rich text field, an incoming `value`
 * this editor produced is ignored however old it is — the draft echoes it back
 * a render or two later, and setting content from a stale echo throws away
 * every keystroke in between. Only a value it has never produced (a reload, a
 * conflict resolution, an edit made in Source) replaces what is on screen.
 *
 * It answers to `CONTENT_LABEL` — the same name the JSON, Markdown and text
 * surfaces already carry, from `content-label.ts`: which editor is on screen
 * is a consequence of the document's type and not something the person chose,
 * so the control they are typing into must not change its name underneath
 * them. A read-only body takes `readOnlyLabel(locale)` from the same module,
 * because a textbox called "Document content" that refuses every keystroke is
 * a bug to anybody who cannot see it.
 */
export function MarkdownVisual({
  value,
  onChange,
  readOnly,
  label,
  contentAttributes,
  image,
}: MarkdownVisualProps) {
  // Everything this editor has emitted since something else last set its
  // content — the same bounded list, and the same reason, as the rich text
  // field's (`tiptap-surface.tsx`).
  const emitted = useRef<string[]>([])
  // The bytes this editor last agreed with: what it was given, or what it last
  // reported. The second of the three no-op rules compares against it.
  const last = useRef(value)
  // Parsed once. `useEditor` rebuilds its options object on every render and
  // reads `content` only when it creates the editor, so a call written inline
  // would be a full Markdown parse per keystroke whose answer is thrown away.
  // Every later body arrives through `setMarkdown`.
  const [opening] = useState(() => parseMarkdown(value).toJSON())
  const editor = useEditor({
    extensions: [...MARKDOWN_EXTENSIONS, MarkdownIO],
    content: opening,
    editable: !readOnly,
    editorProps: {
      // On the element that actually has the textbox role, which is the
      // `contenteditable` several levels inside TipTap — the same reason the
      // Source view hands its label to CodeMirror rather than to a wrapper.
      attributes: {
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': label ?? CONTENT_LABEL,
        class:
          'prose prose-sm prose-quillet dark:prose-invert min-h-64 max-w-none p-4 focus:outline-none',
        ...(contentAttributes ?? {}),
      },
    },
    onUpdate: ({ editor: current }) => {
      const markdown = serialiseMarkdown(current.state.doc)
      if (markdown === last.current) return
      last.current = markdown
      emitted.current = [markdown, ...emitted.current].slice(0, REMEMBERED)
      onChange(markdown)
    },
    immediatelyRender: false,
  })

  useEffect(() => {
    // A value from somewhere else — a reload, a conflict resolution, an edit
    // made in Source — and nothing this editor said itself. Serialising the
    // current document to compare is cheaper than the alternative: setting
    // content moves the cursor, and doing it on every render would make typing
    // impossible.
    if (editor === null) return
    if (value === serialiseMarkdown(editor.state.doc) || emitted.current.includes(value)) return
    editor.commands.setMarkdown(value)
    emitted.current = []
    last.current = value
  }, [editor, value])

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto rounded-lg border focus-within:ring-2 focus-within:ring-ring">
      {readOnly ? null : <MarkdownToolbar editor={editor} image={image} />}
      <EditorContent editor={editor} />
    </div>
  )
}
