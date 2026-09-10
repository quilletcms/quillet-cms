import { useCallback, useEffect, useRef, useState } from 'react'
import { isApiError } from '@/api/errors'
import { usePutDocument } from '@/api/hooks/documents'
import type { DocumentMetadata } from './metadata-form'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

/** How long "Saved" stays on screen before it stops being news. */
const SAVED_FOR = 3000

/** What the API answers when the head moved out from under this edit. */
const CONFLICT_CODE = 'conflict'

export const CONFLICT_MESSAGE =
  'Someone else saved this document — reload to see their version, then reapply your change.'

/**
 * A document's body as text, whatever its type.
 *
 * JSON is edited as text and parsed on the way out — never held as an object —
 * because a half-typed object is not an object, and an editor that could only
 * hold valid states would have to refuse keystrokes. Two spaces because that is
 * what Pretty-print produces, so a document that has never been touched and one
 * that has just been tidied are the same bytes.
 */
export function serialise(document: DocumentView): string {
  return document.type === 'json'
    ? JSON.stringify(document.content ?? null, null, 2)
    : String(document.content ?? '')
}

interface Options {
  slug: string
  env: string
  document: DocumentView
  /** Re-reads the document from the API; how a conflict is escaped. */
  refetch: () => Promise<{ data?: DocumentView }>
}

/**
 * Everything between the text on screen and the document in the API.
 *
 * The one rule the whole editor turns on: a save is offered when the text has
 * changed *and* is something the API will accept. `dirty` is a comparison
 * rather than a flag — a person who edits a document back to what it was has
 * nothing to save, and a flag would keep insisting otherwise.
 */
export function useDocumentDraft({ slug, env, document, refetch }: Options) {
  const [draft, setDraft] = useState(() => serialise(document))
  // The text the draft is measured against — what was last agreed with the
  // API, not what the API would print. Comparing against `serialise` alone
  // would call a document dirty for ever after its first save: `{"a":1}` and
  // the two-space form of the same object are the same document and different
  // strings, and rewriting somebody's formatting to settle the argument is not
  // an editor's business.
  const [baseline, setBaseline] = useState(() => serialise(document))
  const [valid, setValid] = useState(true)
  const [conflict, setConflict] = useState(false)
  const [saved, setSaved] = useState(false)
  // The text a reload threw away, kept for the length of the session so
  // "reapply your change" is something the screen can actually offer rather
  // than an instruction to remember what you had typed.
  const [discarded, setDiscarded] = useState<string | null>(null)
  const put = usePutDocument(slug, env)

  // What the editor already parsed, so a save never parses the text a second
  // time and cannot send something other than what was checked.
  const parsed = useRef<unknown>(document.content)

  const onValidity = useCallback((next: boolean, value?: unknown) => {
    setValid(next)
    if (next) parsed.current = value
  }, [])

  // The confirmation is news for a moment and clutter after it. Cleared on the
  // way out too, so a save that finishes as the person leaves cannot leave a
  // timer running against a component that is gone.
  useEffect(() => {
    if (!saved) return
    const timer = setTimeout(() => setSaved(false), SAVED_FOR)
    return () => clearTimeout(timer)
  }, [saved])

  const dirty = draft !== baseline

  /** Saves, and answers whether the API took it. */
  async function save(metadata: DocumentMetadata): Promise<boolean> {
    setConflict(false)
    setSaved(false)
    try {
      await put.mutateAsync({
        key: document.key,
        locale: document.locale,
        body: {
          type: document.type,
          content: document.type === 'json' ? parsed.current : draft,
          title: metadata.title,
          order: metadata.order,
          tags: metadata.tags,
          searchable: metadata.searchable,
          ...(metadata.message === undefined ? {} : { message: metadata.message }),
        },
      })
      // What is on screen is now what the API holds, whatever it does to the
      // whitespace on the way in.
      setBaseline(draft)
      setSaved(true)
      // Whatever a reload discarded is now two saves old, and offering to put
      // it back over a document that has moved on twice would be a trap.
      setDiscarded(null)
      return true
    } catch (error) {
      // A conflict is not a form that failed validation: nothing the person
      // typed is wrong, somebody else simply got there first. It is answered
      // with a button, not with a sentence under a field — so it is caught
      // here, and anything else is left for the form to place.
      if (isApiError(error) && error.code === CONFLICT_CODE) {
        setConflict(true)
        return false
      }
      throw error
    }
  }

  /**
   * Their version, in place of the draft. The way out of a conflict.
   *
   * Lossy, so the caller confirms it first (spec §9.2) — and lossy is still
   * not the same as lost: an edit this replaced is held in `discarded` and can
   * be put back, which is the half of "reload, then reapply your change" a
   * button has to provide.
   */
  async function reload() {
    const replaced = dirty ? draft : null
    const { data } = await refetch()
    if (data) {
      const text = serialise(data)
      setDraft(text)
      setBaseline(text)
    }
    setConflict(false)
    setDiscarded(replaced)
  }

  /** The discarded edit, back in the editor and unsaved again. */
  function restore() {
    if (discarded === null) return
    setDraft(discarded)
    setDiscarded(null)
  }

  return {
    draft,
    setDraft,
    onValidity,
    valid,
    dirty,
    saving: put.isPending,
    conflict,
    saved,
    discarded,
    save,
    reload,
    restore,
  }
}
