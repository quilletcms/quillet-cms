import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useEditorState, type Editor } from '@tiptap/react'
import { BubbleMenu } from '@tiptap/react/menus'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bold,
  Code,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  ListTodo,
  Minus,
  Quote,
  Redo2,
  SquareCode,
  Strikethrough,
  Table,
  Trash,
  Undo2,
} from 'lucide-react'
import { NativeSelect } from '@/components/ui/native-select'
import { ImageAttributesPopover } from './image-attributes-popover'
import { LinkDialog } from './link-dialog'
import { TOOLBAR_BUTTON, useRovingToolbar, type RovingItem } from './use-roving-toolbar'

/** The paragraph/heading select's options, in the order §3.1 lists them. */
const LEVELS = [1, 2, 3, 4, 5, 6] as const

/** One command in the strip. */
interface Control {
  label: string
  icon: typeof Bold
  /**
   * Whether the text under the cursor already has it — and, by its absence,
   * that this is a command rather than a toggle. A button that *does*
   * something once has no pressed state to announce, and `aria-pressed="false"`
   * on Undo would tell a screen reader that undoing is a mode nobody is in.
   */
  active?: (editor: Editor) => boolean
  run: (editor: Editor) => void
}

/** Everything up to the link, which opens a dialog and is drawn by hand. */
const BEFORE_LINK: Control[] = [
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
    label: 'Strikethrough',
    icon: Strikethrough,
    active: (editor) => editor.isActive('strike'),
    run: (editor) => void editor.chain().focus().toggleStrike().run(),
  },
  {
    label: 'Code',
    icon: Code,
    active: (editor) => editor.isActive('code'),
    run: (editor) => void editor.chain().focus().toggleCode().run(),
  },
]

/** Everything after the two image controls, the first of which the caller supplies. */
const AFTER_IMAGE: Control[] = [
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
    label: 'Task list',
    icon: ListTodo,
    active: (editor) => editor.isActive('taskList'),
    run: (editor) => void editor.chain().focus().toggleTaskList().run(),
  },
  {
    label: 'Quote',
    icon: Quote,
    active: (editor) => editor.isActive('blockquote'),
    run: (editor) => void editor.chain().focus().toggleBlockquote().run(),
  },
  {
    label: 'Code block',
    icon: SquareCode,
    active: (editor) => editor.isActive('codeBlock'),
    run: (editor) => void editor.chain().focus().toggleCodeBlock().run(),
  },
  {
    label: 'Table',
    icon: Table,
    // Three by three with a header row: GFM has no table without one — the
    // delimiter line under the first row *is* the syntax — so an editor that
    // offered a headerless table would be offering something it cannot write.
    run: (editor) =>
      void editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
  },
  {
    label: 'Divider',
    icon: Minus,
    run: (editor) => void editor.chain().focus().setHorizontalRule().run(),
  },
  {
    label: 'Undo',
    icon: Undo2,
    run: (editor) => void editor.chain().focus().undo().run(),
  },
  {
    label: 'Redo',
    icon: Redo2,
    run: (editor) => void editor.chain().focus().redo().run(),
  },
]

/** What a table offers once the cursor is inside one. */
const TABLE_CONTROLS: Control[] = [
  {
    label: 'Add row above',
    icon: ArrowUp,
    run: (editor) => void editor.chain().focus().addRowBefore().run(),
  },
  {
    label: 'Add row below',
    icon: ArrowDown,
    run: (editor) => void editor.chain().focus().addRowAfter().run(),
  },
  {
    label: 'Add column before',
    icon: ArrowLeft,
    run: (editor) => void editor.chain().focus().addColumnBefore().run(),
  },
  {
    label: 'Add column after',
    icon: ArrowRight,
    run: (editor) => void editor.chain().focus().addColumnAfter().run(),
  },
  {
    label: 'Delete row',
    icon: Minus,
    run: (editor) => void editor.chain().focus().deleteRow().run(),
  },
  {
    label: 'Delete column',
    icon: Minus,
    run: (editor) => void editor.chain().focus().deleteColumn().run(),
  },
  {
    label: 'Delete table',
    icon: Trash,
    run: (editor) => void editor.chain().focus().deleteTable().run(),
  },
]

/** One control, drawn the same way wherever it sits. */
function ControlButton({
  control,
  editor,
  roving,
}: {
  control: Control
  editor: Editor | null
  roving?: RovingItem
}) {
  const Icon = control.icon
  const active =
    control.active === undefined ? undefined : editor !== null && control.active(editor)
  return (
    <button
      type="button"
      aria-label={control.label}
      aria-pressed={active}
      disabled={editor === null}
      onClick={() => editor !== null && control.run(editor)}
      className={TOOLBAR_BUTTON}
      {...roving}
    >
      <Icon aria-hidden="true" className="size-4" />
    </button>
  )
}

/**
 * What a writer can do to a Markdown body, in §3.1's order.
 *
 * Every one of these is a construct §2's contract can spell, and nothing else
 * is offered: a merge-cells button would make a table the serialiser has no
 * syntax for, so the body would save as something other than what is on
 * screen. The Markdown input rules StarterKit already brings (`# `, `- `,
 * `1. `, `> `, a fence) stay on, so somebody who types Markdown gets structure
 * without reaching for any of this.
 *
 * The Image control arrives as a node rather than as one more entry in the
 * lists above: inserting a picture means the media library, its picker and its
 * upload queue, and none of that belongs in the module that draws a strip of
 * buttons. It is handed its place in the strip rather than taking one, because
 * the keyboard order is this module's to know — a control outside it would be
 * a second tab stop in a toolbar whose whole contract is that it has one.
 *
 * The description beside it is not supplied, because it needs nothing but the
 * editor: what a picture is called in this body is a fact about the document,
 * not about the project's files.
 */
export function MarkdownToolbar({
  editor,
  image,
}: {
  editor: Editor | null
  /**
   * The Image control, given its place in the strip. Required rather than
   * optional, because the keyboard order is counted from the controls the
   * strip has: an optional slot would be a count that is right for one caller
   * and one short for the other, and `End` would land on nothing.
   */
  image: (roving: RovingItem) => ReactNode
}) {
  /** Whether the link dialog is open. */
  const [linking, setLinking] = useState(false)
  /** The style select, the link, and the two image controls. */
  const count = BEFORE_LINK.length + AFTER_IMAGE.length + 4
  const { onKeyDown, item } = useRovingToolbar(count)
  // The strip is a view of the *selection*, not only of the text. Whether Bold
  // is pressed, which heading the select shows and whether there is a picture
  // to describe are all answers about where the cursor is — and TipTap 3 does
  // not re-render on a transaction unless something asks it to, so without
  // this the strip is drawn once and then frozen: clicking a picture leaves
  // Image description refusing, and a caret walked out of a bold run leaves
  // Bold announcing itself as pressed.
  //
  // Subscribed here rather than through `useEditor`'s own
  // `shouldRerenderOnTransaction`, which re-renders the *surface*: that hook
  // rebuilds its options object every render and TipTap answers a changed
  // `editorProps` with `setOptions` → `view.updateState`, so a render per
  // transaction becomes a transaction per render. Measured, not guessed — it
  // is an infinite loop the moment a picture is clicked. Only the strip needs
  // redrawing, and the two controls drawn outside this module are its children.
  useEditorState({ editor, selector: ({ transactionNumber }) => transactionNumber })
  const linkRoving = item(BEFORE_LINK.length + 1)
  const linkButton = useRef<HTMLButtonElement | null>(null)
  /** Whether the dialog that just closed was dismissed rather than applied. */
  const restoreFocus = useRef(false)

  /**
   * The keyboard back on the button the dialog was opened from.
   *
   * Closing the dialog is unmounting it, so Radix's focus scope never runs its
   * restore and a dismissal leaves the keyboard on `<body>` — no place in the
   * document at all for anybody not using a mouse. In an effect rather than in
   * `onClose`, because at the moment the press is handled the caret is still
   * inside the dialog and taking focus then would only lose it again to the
   * unmount a moment later.
   *
   * Only on a dismissal, which the dialog says rather than this guessing at
   * it: Apply and Remove put the caret back in the body, and TipTap does that
   * inside a `requestAnimationFrame` — so a test of `document.activeElement`
   * here would see `<body>` and steal focus out of the text somebody had just
   * linked.
   */
  useEffect(() => {
    if (linking || !restoreFocus.current) return
    restoreFocus.current = false
    linkButton.current?.focus()
  }, [linking])

  const level = LEVELS.find((each) => editor?.isActive('heading', { level: each }) === true)

  return (
    <>
      <div
        role="toolbar"
        aria-label="Formatting"
        aria-orientation="horizontal"
        onKeyDown={onKeyDown}
        className="flex flex-wrap items-center gap-0.5 border-b p-1"
      >
        <NativeSelect
          aria-label="Text style"
          value={level === undefined ? 'p' : `h${level}`}
          disabled={editor === null}
          onChange={(event) => {
            if (editor === null) return
            const chosen = LEVELS.find((each) => `h${each}` === event.target.value)
            if (chosen === undefined) void editor.chain().focus().setParagraph().run()
            else void editor.chain().focus().setHeading({ level: chosen }).run()
          }}
          className="mr-1 h-7"
          {...item(0)}
        >
          <option value="p">Paragraph</option>
          {LEVELS.map((each) => (
            <option key={each} value={`h${each}`}>{`Heading ${each}`}</option>
          ))}
        </NativeSelect>
        {BEFORE_LINK.map((control, index) => (
          <ControlButton
            key={control.label}
            control={control}
            editor={editor}
            roving={item(index + 1)}
          />
        ))}
        <button
          type="button"
          aria-label="Link"
          aria-pressed={editor !== null && editor.isActive('link')}
          disabled={editor === null}
          onClick={() => setLinking(true)}
          className={TOOLBAR_BUTTON}
          {...linkRoving}
          // After the spread, and calling through to the strip's own ref: this
          // button is both a member of the roving toolbar and the place the
          // dialog's focus goes home to.
          ref={(element) => {
            linkButton.current = element
            linkRoving.ref(element)
          }}
        >
          <LinkIcon aria-hidden="true" className="size-4" />
        </button>
        {image(item(BEFORE_LINK.length + 2))}
        <ImageAttributesPopover editor={editor} {...item(BEFORE_LINK.length + 3)} />
        {AFTER_IMAGE.map((control, index) => (
          <ControlButton
            key={control.label}
            control={control}
            editor={editor}
            roving={item(BEFORE_LINK.length + 4 + index)}
          />
        ))}
      </div>
      {/* Mounted only while it is open, so its box starts on the address the
          selection had and nothing has to be pushed into it afterwards. */}
      {linking ? (
        <LinkDialog
          editor={editor}
          onClose={(reason) => {
            restoreFocus.current = reason === 'dismissed'
            setLinking(false)
          }}
        />
      ) : null}
      {editor === null ? null : <TableMenu editor={editor} />}
    </>
  )
}

/**
 * The row and column commands, on the table rather than in the strip.
 *
 * Seven more buttons in a toolbar that are dead for every document without a
 * table in it is seven more things to read past; on the table they appear when
 * they mean something and say which table they are about.
 *
 * `memo`, and not as a micro-optimisation. `BubbleMenu` registers a
 * ProseMirror plugin from an effect and registering one dispatches a
 * transaction, so a render of this component is a transaction — and the strip
 * above now redraws on every transaction. Rendered again each time, the two
 * would feed each other: React stops at "Maximum update depth exceeded", which
 * is what a real browser showed the moment a picture was clicked. Nothing here
 * depends on the selection anyway — none of `TABLE_CONTROLS` has an `active`,
 * and whether the menu is on screen at all is the plugin's own question, asked
 * of every view update — so the answer is that this is drawn once per editor.
 */
const TableMenu = memo(function TableMenu({ editor }: { editor: Editor }) {
  const roving = useRovingToolbar(TABLE_CONTROLS.length)
  // Stable, so the plugin is registered once rather than on every render this
  // component does make.
  const shouldShow = useCallback(
    ({ editor: current }: { editor: Editor }) => current.isActive('table'),
    [],
  )
  return (
    <BubbleMenu
      editor={editor}
      shouldShow={shouldShow}
      role="toolbar"
      aria-label="Table"
      aria-orientation="horizontal"
      onKeyDown={roving.onKeyDown}
      className="flex items-center gap-0.5 rounded-lg border bg-popover p-1 shadow-md"
    >
      {TABLE_CONTROLS.map((control, index) => (
        <ControlButton
          key={control.label}
          control={control}
          editor={editor}
          roving={roving.item(index)}
        />
      ))}
    </BubbleMenu>
  )
})
