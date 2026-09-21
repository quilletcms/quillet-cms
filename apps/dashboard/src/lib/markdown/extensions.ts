import { Extension, getSchema, type Attributes, type Extensions } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import Link from '@tiptap/extension-link'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import TaskItem from '@tiptap/extension-task-item'
import TaskList from '@tiptap/extension-task-list'
import { relativeAssetPath, resolveAssetPath } from '@/lib/asset-path'

/**
 * Exactly the dialect of §2, as ProseMirror nodes and marks.
 *
 * One list, read twice: the editor mounts it and the round trip derives its
 * schema from it. Two lists would eventually describe two different documents
 * — a node the editor can make and the serialiser cannot write is a body that
 * saves as something else — so there is one, and it lives beside the parser
 * rather than beside the React component.
 *
 * `trailingNode: false` for the reason `tiptap-surface.tsx` gives: it appends
 * an empty paragraph nobody typed, which would dirty the draft on open and add
 * a blank line to every body on save.
 *
 * `AssetImage` — `Image` with the asset-path resolution below — is
 * `inline: true` because a Markdown image *is* inline — `![a](b)` can sit
 * mid-sentence, and a block image would be a node the paragraph it was parsed
 * inside cannot hold, so every image in the document would be dropped on the
 * way in.
 *
 * `codeBlock` keeps its `language` attribute because a fence carries one;
 * `underline` is off because Markdown has no underline and StarterKit's would
 * be a mark with nothing to serialise it to. `Link` is `openOnClick: false`:
 * this is an editor, and following a link out of a half-written document is
 * never what a click in one meant — and `autolink: false`, because the parser
 * beside it is `linkify: false` and two answers to "is this bare URL a link"
 * is a body that changes the first time somebody opens it.
 */
/**
 * Whether a list's items are separated by a blank line, which Markdown has and
 * TipTap does not.
 *
 * A loose list renders each item's text in its own paragraph and a tight one
 * does not, so dropping the distinction would change the page — and rewrite the
 * body the first time it was saved. It is a global attribute rather than three
 * extended nodes so StarterKit keeps configuring its own lists, and `rendered:
 * false` keeps it out of the editor's HTML: it is a fact about the Markdown,
 * not about the document.
 */
const ListTightness = Extension.create({
  name: 'quilletListTightness',
  addGlobalAttributes() {
    return [
      {
        types: ['bulletList', 'orderedList', 'taskList'],
        attributes: { tight: { default: true, rendered: false } },
      },
    ]
  },
})

/**
 * The image node, drawn from the API and stored as a path.
 *
 * What the document holds is `/d/v1/<slug>/assets/<id>` — that is what the
 * serialiser writes into the body, and it reads `node.attrs.src` directly, so
 * nothing here can reach it. This is only the `src` the browser is handed:
 * relative would resolve against whatever document the surface is drawn in, and
 * the picture belongs to the API (`asset-path.ts`).
 *
 * `parseHTML` is the same step backwards, and it is not symmetry for its own
 * sake: a picture copied and pasted inside the editor goes out through the
 * clipboard as HTML and comes back through this, so without the inverse the
 * node would quietly turn absolute again and the body would be saved with an
 * origin in it — exactly what this slice removed.
 */
const AssetImage = Image.extend({
  addAttributes() {
    const inherited = (this.parent?.() ?? {}) as Attributes
    return {
      ...inherited,
      src: {
        ...inherited.src,
        parseHTML: (element: HTMLElement) => relativeAssetPath(element.getAttribute('src') ?? ''),
        renderHTML: (attributes: Record<string, unknown>) =>
          typeof attributes.src === 'string' ? { src: resolveAssetPath(attributes.src) } : {},
      },
    }
  },
})

export const MARKDOWN_EXTENSIONS: Extensions = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3, 4, 5, 6] },
    codeBlock: { languageClassPrefix: 'language-' },
    link: false,
    underline: false,
    trailingNode: false,
  }),
  Link.configure({
    openOnClick: false,
    // `protocols` **adds** schemes to linkify's own list rather than replacing
    // it, so naming four there allowed every default one beside them. The
    // guard that actually refuses is `isAllowedUri`, and this is the whole of
    // it: an address relative to the site — a fragment, a root-relative path,
    // `./` or `../` — or one of the four schemes the API accepts, which is
    // `link-address.ts`'s `SCHEMES` and the same list the link dialog refuses
    // against. Everything else, `javascript:` first among them, is not a link,
    // whether it was typed, pasted or parsed out of a stored body.
    isAllowedUri: (url) => /^(?:#|\/|\.{1,2}\/)/.test(url) || /^(?:https?|mailto|tel):/i.test(url),
    autolink: false,
  }),
  AssetImage.configure({ inline: true, allowBase64: false }),
  Table.configure({ resizable: false }),
  TableRow,
  TableHeader,
  TableCell,
  TaskList,
  TaskItem.configure({ nested: true }),
  ListTightness,
]

/** The same list as a ProseMirror schema, for the parser and the serialiser. */
export const markdownSchema = getSchema(MARKDOWN_EXTENSIONS)
