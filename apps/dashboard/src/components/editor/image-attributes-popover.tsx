import { useId, useState } from 'react'
import type { Editor } from '@tiptap/react'
import { NodeSelection } from '@tiptap/pm/state'
import { Captions } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { copy } from '@/lib/copy'
import { TOOLBAR_BUTTON, type RovingItem } from './use-roving-toolbar'

/** One picture in the body, and where it sits. */
interface PictureAt {
  pos: number
  alt: string
  title: string
}

/**
 * The picture this control is about: the one selected, or the one the caret is
 * against.
 *
 * A node selection is what clicking a picture makes, and it is the obvious
 * answer. The two beside it are not padding: a Markdown image is an *inline*
 * node, so the caret can sit immediately before or after one without selecting
 * it — which is exactly where it is left standing after a picture is inserted,
 * and where the arrow keys put it on the way past. Refusing to describe a
 * picture the caret is touching would be refusing at the one moment somebody
 * is most likely to ask.
 */
function pictureAt(editor: Editor | null): PictureAt | null {
  if (editor === null) return null
  const { selection } = editor.state
  const { $from, empty } = selection
  const read = (pos: number, attrs: Record<string, unknown>): PictureAt => ({
    pos,
    alt: typeof attrs.alt === 'string' ? attrs.alt : '',
    title: typeof attrs.title === 'string' ? attrs.title : '',
  })
  if (selection instanceof NodeSelection && selection.node.type.name === 'image') {
    return read(selection.from, selection.node.attrs)
  }
  if (!empty) return null
  const after = $from.nodeAfter
  if (after?.type.name === 'image') return read($from.pos, after.attrs)
  const before = $from.nodeBefore
  if (before?.type.name === 'image') return read($from.pos - before.nodeSize, before.attrs)
  return null
}

/**
 * What one *use* of a picture says about itself (spec §3.2).
 *
 * Alt lives here and not only on the file because one photograph in two
 * documents is two descriptions: the file's own alt is what it shows, and a
 * body's alt is what it is showing it for. That is the same rule `AssetUse.alt`
 * already encodes for JSON bodies, and Markdown gets it in the only place it
 * has — the `![…]` of this image, in this body.
 *
 * A popover rather than a dialog, which is where it differs from the link
 * beside it: a link's address is typed blind, while a description is written
 * *about* something on screen, and a modal that covered the picture would be
 * asking somebody to describe what it had just hidden.
 *
 * An empty title is stored as `null` rather than `''`, because the serialiser
 * writes any string it is given: `![a](b "")` is a body with an empty title in
 * it, and "no title" is what an empty box means.
 */
export function ImageAttributesPopover({
  editor,
  ...roving
}: { editor: Editor | null } & RovingItem) {
  const [open, setOpen] = useState(false)
  const picture = pictureAt(editor)
  // The reason, for the one control in the strip whose refusal is about where
  // the cursor is rather than about the document. Generated because a Markdown
  // body and a rich text field can be on screen together.
  const reasonId = useId()

  return (
    <Popover
      open={open && picture !== null}
      // The refusal lives here rather than on the button's `disabled`, for the
      // reason the picker's refused tile gives and the Visual tab gives before
      // it: a `disabled` control is one the keyboard cannot reach, and a
      // toolbar with one tab stop that lands on nothing is a toolbar somebody
      // tabs straight past. `aria-disabled` announces the state and leaves the
      // control reachable, and this is what makes the announcement true.
      onOpenChange={(next) => {
        if (picture === null) return
        setOpen(next)
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Image description"
          aria-disabled={picture === null ? true : undefined}
          // Announced with the refusal rather than instead of it: "Image
          // description, dimmed" says only that nothing will happen, and this
          // says what to do about it.
          aria-describedby={picture === null ? reasonId : undefined}
          className={TOOLBAR_BUTTON}
          {...roving}
        >
          <Captions aria-hidden="true" className="size-4" />
        </button>
      </PopoverTrigger>
      {picture === null ? (
        <span id={reasonId} className="sr-only">
          {copy.selectAPictureFirst}
        </span>
      ) : null}
      {/* Mounted only while it is open and only over a picture, so the boxes
          start on that picture's own words and nothing has to be pushed into
          them when the selection moves. */}
      {open && picture !== null ? (
        <PopoverContent>
          <Fields
            picture={picture}
            onApply={(alt, title) => {
              editor
                ?.chain()
                .focus()
                // Named rather than assumed: the caret may only have been
                // *beside* the picture, and `updateAttributes` writes to what
                // is selected.
                .setNodeSelection(picture.pos)
                .updateAttributes('image', { alt, title: title.trim() === '' ? null : title })
                .run()
              setOpen(false)
            }}
          />
        </PopoverContent>
      ) : null}
    </Popover>
  )
}

function Fields({
  picture,
  onApply,
}: {
  picture: PictureAt
  onApply: (alt: string, title: string) => void
}) {
  const id = useId()
  const [alt, setAlt] = useState(picture.alt)
  const [title, setTitle] = useState(picture.title)

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-1.5">
        <label htmlFor={`${id}-alt`} className="text-sm font-medium">
          Alt text
        </label>
        <Input
          id={`${id}-alt`}
          value={alt}
          autoComplete="off"
          onChange={(event) => setAlt(event.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          What the picture shows, for anybody who cannot see it. Leave it empty for decoration.
        </p>
      </div>
      <div className="grid gap-1.5">
        <label htmlFor={`${id}-title`} className="text-sm font-medium">
          Title
        </label>
        <Input
          id={`${id}-title`}
          value={title}
          autoComplete="off"
          onChange={(event) => setTitle(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            onApply(alt, title)
          }}
        />
      </div>
      <div className="flex justify-end">
        <Button size="sm" onClick={() => onApply(alt, title)}>
          Apply
        </Button>
      </div>
    </div>
  )
}
