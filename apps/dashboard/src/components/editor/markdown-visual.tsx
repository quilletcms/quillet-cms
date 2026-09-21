import { useEffect, useRef, useState, type RefObject } from 'react'
import { Extension } from '@tiptap/core'
import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import { UploadPanel } from '@/components/media/upload-panel'
import { MARKDOWN_EXTENSIONS } from '@/lib/markdown/extensions'
import { parseMarkdown } from '@/lib/markdown/parse'
import { CONTENT_LABEL } from './content-label'
import { insertPicture } from './insert-picture'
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
  /**
   * What `Escape` means here, and whether it meant anything.
   *
   * The screen's, not this surface's: the only thing `Escape` does in a
   * Markdown document is give the width back, and the width belongs to
   * whoever is drawing the aside. It is taken as a callback rather than left
   * to a listener outside because a key pressed inside a ProseMirror view
   * never reaches one usefully — the view calls `preventDefault()` on every
   * `Escape` — so the answer has to be given from a keyboard shortcut, which
   * runs first. `false` means nothing was done and the key falls through.
   */
  onEscape?: () => boolean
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
  onEscape,
}: MarkdownVisualProps) {
  // Everything this editor has emitted since something else last set its
  // content — the same bounded list, and the same reason, as the rich text
  // field's (`tiptap-surface.tsx`).
  const emitted = useRef<string[]>([])
  // The current answer, for an extension built once and never rebuilt: a
  // shortcut registered at mount would otherwise be holding the first render's
  // idea of whether anything is expanded. Seeded rather than left empty, so
  // the first press before any effect has run still reaches the right
  // callback — the same "latest callback" the upload hook beside it keeps.
  const escape = useRef(onEscape)
  useEffect(() => {
    escape.current = onEscape
  })
  /**
   * `Escape`, asked of the screen before ProseMirror swallows it (§3.3).
   *
   * Created once — a new extension object per render would rebuild the whole
   * editor — and reaching the current callback through the ref above. A
   * `false` answer is a key this editor has no use for, and TipTap lets it
   * fall through to everything that would have had it.
   */
  const [escapeShortcut] = useState(() =>
    Extension.create({
      name: 'quilletEscapeCollapse',
      addKeyboardShortcuts: () => ({ Escape: () => escape.current?.() ?? false }),
    }),
  )
  // The bytes this editor last agreed with: what it was given, or what it last
  // reported. The second of the three no-op rules compares against it.
  const last = useRef(value)
  // Parsed once. `useEditor` rebuilds its options object on every render and
  // reads `content` only when it creates the editor, so a call written inline
  // would be a full Markdown parse per keystroke whose answer is thrown away.
  // Every later body arrives through `setMarkdown`.
  const [opening] = useState(() => parseMarkdown(value).toJSON())
  // The editor's props have to name the paste handlers, and the thing that
  // makes them has to be able to put a picture into the editor — so one of the
  // two is reached through a box rather than through a binding. `ImageUploads`
  // below fills it, and only for a body somebody can write to: a read-only
  // surface has no queue, asks the project for no upload cap, and answers
  // every paste the way it would have without any of this.
  const images = useRef<ImagePaste['handlers'] | null>(null)
  const editor = useEditor({
    extensions: [...MARKDOWN_EXTENSIONS, MarkdownIO, escapeShortcut],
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
      handleDrop: (view, event) => images.current?.handleDrop(view, event as DragEvent) ?? false,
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

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto rounded-lg border focus-within:ring-2 focus-within:ring-ring">
      {readOnly ? null : (
        <MarkdownToolbar
          editor={editor}
          image={(roving) => (
            <MarkdownImageButton
              slug={slug}
              onInsert={(asset) => {
                if (editor !== null) insertPicture(editor, asset, slug)
              }}
              {...roving}
            />
          )}
        />
      )}
      <EditorContent editor={editor} />
      {readOnly ? null : <ImageUploads slug={slug} editor={editor} handlersRef={images} />}
    </div>
  )
}

/**
 * The upload side of the surface, and the panel that reports it.
 *
 * A component of its own rather than a branch inside the surface, because a
 * hook cannot be called conditionally and a read-only body must not ask the
 * project for its upload cap or build a queue for files nobody can add to it.
 * Mounted below the text on purpose: a picture going up is news about the
 * document, and the paragraph somebody is writing is what they are looking at.
 */
function ImageUploads({
  slug,
  editor,
  handlersRef,
}: {
  slug: string
  editor: Editor | null
  handlersRef: RefObject<ImagePaste['handlers'] | null>
}) {
  const paste = useImagePaste({ slug, editor })
  const { handlers } = paste
  // A real dependency list, because the handlers are stable for the life of
  // the hook: without that this would be a write per keystroke and a list
  // that never matched. Cleared on the way out, so a surface that becomes
  // read-only stops taking pastes with it.
  useEffect(() => {
    handlersRef.current = handlers
    return () => {
      handlersRef.current = null
    }
  }, [handlersRef, handlers])

  return (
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
  )
}
