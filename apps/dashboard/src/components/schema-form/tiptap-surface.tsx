import { useEffect, useRef, useState } from 'react'
import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import {
  Bold,
  Code,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  Minus,
  Quote,
  Strikethrough,
  Underline,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { FieldDescription, FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { BAD_SCHEME, SCHEMES, schemeProblem } from '@/lib/link-address'
import type { FieldWiring } from '@/components/form/field'

/**
 * The one module that touches TipTap.
 *
 * StarterKit already carries every mark the API's allow-list holds and none it
 * does not — there is no image or table extension in it — so the configuration
 * here is the two facts that differ: headings go to level six, because the
 * allow-list does, and a link may use the four schemes the API accepts and no
 * others, so a link the editor lets somebody make is a link that survives the
 * save.
 *
 * `trailingNode` is off. It appends an empty paragraph after a document ending
 * in anything else, which is a transaction nobody typed — the draft would come
 * up dirty on open and the body would gain a `<p></p>` on save.
 */
const EXTENSIONS = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3, 4, 5, 6] },
    link: { protocols: SCHEMES.map((scheme) => scheme.replace(':', '')), openOnClick: false },
    trailingNode: false,
  }),
]

/**
 * How many of this editor's own emissions to recognise on the way back in.
 *
 * Only ever the handful of renders between a keystroke and its echo through
 * the draft; a bound rather than a growing list, because the alternative is a
 * string per keystroke kept for the length of a session.
 */
const REMEMBERED = 20

/** What the toolbar offers, which is the allow-list in the order it reads. */
interface Mark {
  label: string
  icon: typeof Bold
  /** Whether the selection already has it. */
  active: (editor: Editor) => boolean
  /** Turning it on, or off again. */
  run: (editor: Editor) => void
}

const MARKS: Mark[] = [
  {
    label: 'Bold',
    icon: Bold,
    active: (editor) => editor.isActive('bold'),
    run: (editor) => void editor.chain().focus().toggleBold().run(),
  },
  {
    label: 'Italic',
    icon: Italic,
    active: (editor) => editor.isActive('italic'),
    run: (editor) => void editor.chain().focus().toggleItalic().run(),
  },
  {
    label: 'Underline',
    icon: Underline,
    active: (editor) => editor.isActive('underline'),
    run: (editor) => void editor.chain().focus().toggleUnderline().run(),
  },
  {
    label: 'Strikethrough',
    icon: Strikethrough,
    active: (editor) => editor.isActive('strike'),
    run: (editor) => void editor.chain().focus().toggleStrike().run(),
  },
  {
    label: 'Heading 1',
    icon: Heading1,
    active: (editor) => editor.isActive('heading', { level: 1 }),
    run: (editor) => void editor.chain().focus().toggleHeading({ level: 1 }).run(),
  },
  {
    label: 'Heading 2',
    icon: Heading2,
    active: (editor) => editor.isActive('heading', { level: 2 }),
    run: (editor) => void editor.chain().focus().toggleHeading({ level: 2 }).run(),
  },
  {
    label: 'Heading 3',
    icon: Heading3,
    active: (editor) => editor.isActive('heading', { level: 3 }),
    run: (editor) => void editor.chain().focus().toggleHeading({ level: 3 }).run(),
  },
  {
    label: 'Bulleted list',
    icon: List,
    active: (editor) => editor.isActive('bulletList'),
    run: (editor) => void editor.chain().focus().toggleBulletList().run(),
  },
  {
    label: 'Numbered list',
    icon: ListOrdered,
    active: (editor) => editor.isActive('orderedList'),
    run: (editor) => void editor.chain().focus().toggleOrderedList().run(),
  },
  {
    label: 'Quote',
    icon: Quote,
    active: (editor) => editor.isActive('blockquote'),
    run: (editor) => void editor.chain().focus().toggleBlockquote().run(),
  },
  {
    label: 'Code block',
    icon: Code,
    active: (editor) => editor.isActive('codeBlock'),
    run: (editor) => void editor.chain().focus().toggleCodeBlock().run(),
  },
  {
    label: 'Divider',
    icon: Minus,
    active: () => false,
    run: (editor) => void editor.chain().focus().setHorizontalRule().run(),
  },
]

interface Props {
  value: unknown
  /** The HTML the editor now holds, or `undefined` once it holds nothing. */
  onChange: (next: unknown) => void
  label: string
  wiring: FieldWiring
  required: boolean
}

/**
 * A rich text field's editing surface (§8.2).
 *
 * **The API is the authority on what survives.** It sanitises on every save,
 * the answer carries the sanitised string, and this editor replaces its content
 * with the answer as after any save — so a paste from a word processor is
 * cleaned by the server and what comes back is what the site will render.
 * Configuring the editor to the same allow-list is a courtesy, so the cleaning
 * is not a surprise, and never a substitute.
 */
export function TipTapSurface({ value, onChange, label, wiring, required }: Props) {
  // Everything this editor has emitted since something else last set its
  // content.
  //
  // A value arriving through the `value` prop is usually this editor's own
  // HTML coming home a render or two later, by way of the draft — and setting
  // the content from a *stale* one of those throws away every keystroke that
  // happened in between, which is how a fast typist loses letters. So an
  // incoming value that this editor produced is ignored however old it is, and
  // only a value it has never produced — the sanitised answer to a save, a
  // reload, an edit made in the JSON view — replaces what is on screen.
  //
  // Bounded, because it only has to cover the renders between a keystroke and
  // its echo, and emptied whenever an outside value is accepted.
  const emitted = useRef<string[]>([])
  const editor = useEditor({
    extensions: EXTENSIONS,
    content: typeof value === 'string' ? value : '',
    editorProps: {
      // On the element that actually has the textbox role, which is the
      // `contenteditable` several levels inside TipTap — the same reason the
      // Markdown field hands its wiring to CodeMirror rather than to a wrapper.
      attributes: {
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': label,
        id: wiring.id,
        ...(wiring['aria-describedby'] === undefined
          ? {}
          : { 'aria-describedby': wiring['aria-describedby'] }),
        ...(wiring['aria-invalid'] === undefined ? {} : { 'aria-invalid': 'true' }),
        ...(required ? { 'aria-required': 'true' } : {}),
        // A floor, for the reason the code field has one: a rich text field
        // holding one line would be a one-line box, and a paragraph is the
        // smallest thing anybody writes in one.
        class:
          'prose prose-sm prose-quillet dark:prose-invert min-h-32 max-w-none p-3 focus:outline-none',
      },
    },
    // An emptied editor is a property the document does not have, the same as
    // an emptied box: TipTap's empty document is `<p></p>`, which would be a
    // field somebody filled in with nothing.
    onUpdate: ({ editor: current }) => {
      const html = current.getHTML()
      emitted.current = [html, ...emitted.current].slice(0, REMEMBERED)
      onChange(current.isEmpty ? undefined : html)
    },
    immediatelyRender: false,
  })

  useEffect(() => {
    // What the server stored, after a save that cleaned it (§8.2) — and
    // nothing this editor said itself. Compared before setting, because
    // `setContent` moves the cursor and doing it on every render would make
    // typing impossible.
    if (editor === null || typeof value !== 'string') return
    if (value === editor.getHTML() || emitted.current.includes(value)) return
    editor.commands.setContent(value, { emitUpdate: false })
    emitted.current = []
  }, [editor, value])

  return (
    <div
      className="rounded-lg border focus-within:ring-2 focus-within:ring-ring"
      data-invalid={wiring['data-invalid']}
    >
      <Toolbar editor={editor} />
      <EditorContent editor={editor} />
    </div>
  )
}

/**
 * The marks, as a toolbar (WAI-ARIA's own pattern).
 *
 * One tab stop and arrow keys between the buttons, rather than thirteen tab
 * stops in front of the box somebody is trying to type in: a toolbar is one
 * control made of many, which is what `role="toolbar"` means and why a screen
 * reader announces it as one.
 */
function Toolbar({ editor }: { editor: Editor | null }) {
  const [at, setAt] = useState(0)
  /** The address the link dialog opened on, or `null` while it is closed. */
  const [linking, setLinking] = useState<string | null>(null)
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  /** Thirteen: the twelve marks and the link, which opens a dialog. */
  const count = MARKS.length + 1

  function moveFocus(to: number) {
    const next = (to + count) % count
    setAt(next)
    buttons.current[next]?.focus()
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      moveFocus(at + 1)
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      moveFocus(at - 1)
    } else if (event.key === 'Home') {
      event.preventDefault()
      moveFocus(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      moveFocus(count - 1)
    }
  }

  return (
    <>
      <div
        role="toolbar"
        aria-label="Formatting"
        aria-orientation="horizontal"
        onKeyDown={onKeyDown}
        className="flex flex-wrap items-center gap-0.5 border-b p-1"
      >
        {MARKS.map((mark, index) => {
          const Icon = mark.icon
          const active = editor !== null && mark.active(editor)
          return (
            <button
              key={mark.label}
              type="button"
              ref={(element) => {
                buttons.current[index] = element
              }}
              tabIndex={index === at ? 0 : -1}
              aria-label={mark.label}
              aria-pressed={active}
              disabled={editor === null}
              onFocus={() => setAt(index)}
              onClick={() => editor !== null && mark.run(editor)}
              className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground aria-pressed:bg-muted aria-pressed:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <Icon aria-hidden="true" className="size-4" />
            </button>
          )
        })}
        <button
          type="button"
          ref={(element) => {
            buttons.current[MARKS.length] = element
          }}
          tabIndex={MARKS.length === at ? 0 : -1}
          aria-label="Link"
          aria-pressed={editor !== null && editor.isActive('link')}
          disabled={editor === null}
          onFocus={() => setAt(MARKS.length)}
          // Opened on whatever the selection already links to, so changing an
          // address is an edit rather than a retype. Read here rather than in
          // an effect inside the dialog, because "what was linked when the
          // button was pressed" is a fact about the press.
          onClick={() => setLinking(editor === null ? '' : hrefOf(editor))}
          className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground aria-pressed:bg-muted aria-pressed:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <LinkIcon aria-hidden="true" className="size-4" />
        </button>
      </div>
      {/* Mounted only while it is open, so its box starts on the address the
          selection had and nothing has to be pushed into it afterwards. */}
      {linking === null ? null : (
        <LinkDialog editor={editor} initial={linking} onClose={() => setLinking(null)} />
      )}
    </>
  )
}

/**
 * Where a link's address is typed.
 *
 * A dialog rather than a prompt, because an address is a field: it has a label,
 * it has a rule about what it may be, and the refusal belongs under the box
 * rather than in an alert somebody has to dismiss to fix it.
 */
/**
 * Where a link's address is typed.
 *
 * A dialog rather than a prompt, because an address is a field: it has a label,
 * it has a rule about what it may be, and the refusal belongs under the box
 * rather than in an alert somebody has to dismiss to fix it.
 */
function LinkDialog({
  editor,
  initial,
  onClose,
}: {
  editor: Editor | null
  initial: string
  onClose: () => void
}) {
  const [address, setAddress] = useState(initial)

  const problem = schemeProblem(address)
  const empty = address.trim() === ''
  // Refused before the API sees it, and for the same reason: an address the
  // API will not store is one this editor should not have offered.
  const blocked = empty || problem !== null || !parses(address)

  function apply() {
    if (editor === null || blocked) return
    editor.chain().focus().extendMarkRange('link').setLink({ href: address }).run()
    onClose()
  }

  function clear() {
    if (editor === null) return
    editor.chain().focus().extendMarkRange('link').unsetLink().run()
    onClose()
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Link</DialogTitle>
        </DialogHeader>
        <div className="grid gap-1.5">
          <label htmlFor="richtext-link-address" className="text-sm font-medium">
            Address
          </label>
          <Input
            id="richtext-link-address"
            value={address}
            autoComplete="off"
            aria-invalid={problem === null ? undefined : true}
            aria-describedby={problem === null ? 'richtext-link-help' : 'richtext-link-error'}
            onChange={(event) => setAddress(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              apply()
            }}
          />
          {problem === null ? (
            <FieldDescription id="richtext-link-help">{BAD_SCHEME}</FieldDescription>
          ) : (
            <FieldError id="richtext-link-error">{problem}</FieldError>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={clear}>
            Remove link
          </Button>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button onClick={apply} disabled={blocked}>
            Apply
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** What the selection is linked to now, or nothing at all. */
function hrefOf(editor: Editor): string {
  const href: unknown = editor.getAttributes('link').href
  return typeof href === 'string' ? href : ''
}

/** Whether this is an absolute address at all, which is what `setLink` needs. */
function parses(address: string): boolean {
  try {
    new URL(address)
    return true
  } catch {
    return false
  }
}
