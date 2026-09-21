import { useEffect, useRef, useState } from 'react'
import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import type { AssetView } from '@/api/hooks/assets'
import { UploadPanel } from '@/components/media/upload-panel'
import { MARKDOWN_EXTENSIONS } from '@/lib/markdown/extensions'
import { parseMarkdown } from '@/lib/markdown/parse'
import { CONTENT_LABEL } from './content-label'
import { MarkdownImageButton } from './markdown-image-button'
import { MarkdownIO } from './markdown-io'
import { MarkdownToolbar } from './markdown-toolbar'
import { useImagePaste, type ImagePaste } from './use-image-paste'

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
}

/**
 * Where a picture lands (spec §3.2): a paragraph of its own, after the block
 * the cursor is in.
 *
 * The node itself is inline — `![alt](src)` can sit mid-sentence, and the
 * schema holds it that way so a body that has one comes back out unchanged.
 * Inserting one *into* a sentence is a different question, and the answer is
 * no: picking a picture out of the media library is not typing a word, and a
 * photograph spliced between two of them is a paragraph nobody meant to write.
 * So the node is inline and the insert is a block, which is also the spelling
 * §2's Image row shows — `![alt](src)` alone on its line.
 *
 * An empty paragraph is filled rather than followed, so a picture is the first
 * thing in an empty document rather than the second.
 *
 * `src` is the asset's `url` exactly as `AssetView` carries it — the public
 * delivery URL, with no `?w=` variant, because the site decides how to scale
 * (§2) — and `alt` is the file's own, which the description popover then lets
 * this *use* of the file override.
 */
function insertPicture(editor: Editor, asset: AssetView): void {
  const picture = { type: 'image', attrs: { src: asset.url, alt: asset.alt ?? '' } }
  const { $from, empty } = editor.state.selection
  const blank = empty && $from.parent.isTextblock && $from.parent.content.size === 0
  if (blank || $from.depth === 0) {
    void editor.chain().focus().insertContent(picture).run()
    return
  }
  void editor
    .chain()
    .focus()
    .insertContentAt($from.after($from.depth), { type: 'paragraph', content: [picture] })
    .run()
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
  slug,
  contentAttributes,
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
  // The editor's props have to name the paste handlers, and the hook that
  // makes them has to be able to put a picture into the editor — so one of the
  // two is reached through a box rather than through a binding. A ref rather
  // than a second editor option, because what is read from it is read from an
  // event, long after both of them exist.
  const images = useRef<ImagePaste | null>(null)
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
      // `true` means the event is taken and ProseMirror leaves it alone; a
      // paste of text, or of anything that is not a picture, answers `false`
      // and falls through to everything it would have done without this.
      handlePaste: (_view, event) => images.current?.handlePaste(event) ?? false,
      handleDrop: (_view, event) => images.current?.handleDrop(event as DragEvent) ?? false,
    },
    onUpdate: ({ editor: current }) => {
      const markdown = current.storage.markdownIo.get()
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
    if (value === editor.storage.markdownIo.get() || emitted.current.includes(value)) return
    editor.commands.setMarkdown(value)
    emitted.current = []
    last.current = value
  }, [editor, value])

  const paste = useImagePaste({
    slug,
    onInsert: (asset) => {
      if (editor !== null) insertPicture(editor, asset)
    },
  })
  useEffect(() => {
    images.current = readOnly ? null : paste
  })

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto rounded-lg border focus-within:ring-2 focus-within:ring-ring">
      {readOnly ? null : (
        <MarkdownToolbar
          editor={editor}
          image={(roving) => (
            <MarkdownImageButton
              slug={slug}
              onInsert={(asset) => {
                if (editor !== null) insertPicture(editor, asset)
              }}
              {...roving}
            />
          )}
        />
      )}
      <EditorContent editor={editor} />
      {/* Under the text rather than over it: a picture going up is news about
          the document, and the paragraph somebody is writing is what they are
          looking at. The same panel, the same rows and the same review link
          the picker draws — an upload that failed reads the same sentence
          wherever it was started from. */}
      <UploadPanel
        rows={paste.rows}
        summary={paste.summary}
        onDismiss={paste.dismiss}
        onRetry={paste.retry}
        onUseExisting={paste.useExisting}
        // A link to Media rather than a handler, for the reason the picker
        // gives: a sheet opened over an editor would put a dialog on top of a
        // draft somebody is in the middle of.
        reviewHref={(asset) => `/p/${slug}/media?asset=${encodeURIComponent(asset.id)}`}
      />
    </div>
  )
}
