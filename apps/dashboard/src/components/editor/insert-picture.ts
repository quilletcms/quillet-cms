import type { Editor } from '@tiptap/react'
import type { AssetView } from '@/api/hooks/assets'
import { assetPath } from '@/lib/asset-path'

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
 * An empty block is filled rather than followed, so a picture is the first
 * thing in an empty document rather than the second — but only where the block
 * can actually hold one. An empty fenced code block is empty in exactly the
 * same way and holds text and nothing else, so it is asked rather than
 * assumed: `canReplaceWith` is the schema's own answer, and filling a fence
 * with an image would be an insert ProseMirror throws away.
 *
 * `src` is the asset's delivery *path* — `/d/v1/<slug>/assets/<id>`, with no
 * `?w=` variant, because the site decides how to scale (§2) — rather than the
 * absolute `url` `AssetView` carries. `asset-path.ts` says why: an origin in a
 * stored body is the address of whatever host was serving the CMS that
 * afternoon, and a move or a restore elsewhere breaks every picture in every
 * Markdown document and hides them all from "Used by". `alt` is the file's own,
 * which the description popover then lets this *use* of the file override.
 *
 * One module, read by both ways in: the toolbar's picker and a paste or a drop
 * into the text. Two copies of this rule would be two answers to "where does a
 * picture go", and the one nobody looks at is the one that drifts.
 */
export function insertPicture(editor: Editor, asset: AssetView, projectSlug: string): void {
  const picture = {
    type: 'image',
    attrs: { src: assetPath(projectSlug, asset.id), alt: asset.alt ?? '' },
  }
  const { $from, empty } = editor.state.selection
  const blank =
    empty &&
    $from.parent.content.size === 0 &&
    $from.parent.canReplaceWith(0, 0, editor.schema.nodes.image)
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
