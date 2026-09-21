import { Extension } from '@tiptap/core'
import { parseMarkdown } from '@/lib/markdown/parse'
import { serialiseMarkdown } from '@/lib/markdown/serialise'

/** What the extension calls itself, and therefore where its storage sits. */
const NAME = 'markdownIo'

/** Reading the document out as Markdown, without reaching for the serialiser. */
interface MarkdownIoStorage {
  get: () => string
}

declare module '@tiptap/core' {
  interface Storage {
    markdownIo: MarkdownIoStorage
  }
  interface Commands<ReturnType> {
    markdownIo: {
      /** Replaces the whole document with the Markdown given, silently. */
      setMarkdown: (markdown: string) => ReturnType
    }
  }
}

/**
 * The two directions between a Markdown string and the document on screen.
 *
 * An extension rather than a pair of helpers inside the component, because the
 * conversion belongs to the *editor* and not to the React tree around it: the
 * surface is one place, the editor may be recreated under it, and both the
 * mode switch and the outside-value effect need the same thing — a command
 * they can call on whatever editor is there now.
 *
 * `setMarkdown` goes through `setContent` with `emitUpdate: false`, which is
 * the first of the three rules that keep a no-op open from dirtying a draft:
 * content only ever arrives through this command or through the initial
 * `content:` option, and neither of them reports an edit. The transaction is
 * also marked `addToHistory: false` — a value arriving from outside the editor
 * is not a step the writer took, so undo must not walk back into it.
 *
 * The content crosses as JSON rather than as a node. `parseMarkdown` builds
 * against the schema `src/lib/markdown/extensions.ts` derives, and the editor
 * builds a second Schema object from the same list: identical in shape, and a
 * different object, which is all ProseMirror needs to refuse a node from one
 * inside the other.
 */
export const MarkdownIO = Extension.create<Record<string, never>, MarkdownIoStorage>({
  name: NAME,

  addStorage() {
    // Filled in `onCreate`, because storage is built before the editor exists
    // and this answer is about the editor's current document.
    return { get: () => '' }
  },

  onCreate() {
    this.storage.get = () => serialiseMarkdown(this.editor.state.doc)
  },

  addCommands() {
    return {
      setMarkdown:
        (markdown: string) =>
        ({ tr, commands }) => {
          tr.setMeta('addToHistory', false)
          return commands.setContent(parseMarkdown(markdown).toJSON(), { emitUpdate: false })
        },
    }
  },
})
