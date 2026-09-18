import { useCallback, useEffect, useState } from 'react'
import { ApiError, isApiError } from '@/api/errors'
import { usePutDocument } from '@/api/hooks/documents'
import { CONTENT, type Problem } from '@/lib/json-schema-problems'
import type { DocumentMetadata } from './metadata-form'
import type { DocumentType } from '@/api/hooks/documents'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

/** How long "Saved" stays on screen before it stops being news. */
const SAVED_FOR = 3000

/** What the API answers when the head moved out from under this edit. */
export const CONFLICT_CODE = 'conflict'

/** The status a body refused by its schema comes back with. */
export const UNPROCESSABLE = 422

/** Nothing refused. A constant, so clearing twice is not two renders. */
const NO_PROBLEMS: Problem[] = []

/**
 * Whether a 422 names a place *inside the body* rather than a field of the
 * metadata form: `content` itself, or anything under it.
 *
 * Exported for the conflict panel, which has the same two audiences for a
 * refusal — the editor holding the result, and a banner for everything else —
 * and would otherwise decide the question its own way.
 */
export function aboutTheBody(field: string): boolean {
  return field === CONTENT || field.startsWith(`${CONTENT}.`)
}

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
export function serialiseContent(type: DocumentType, content: unknown): string {
  return type === 'json' ? JSON.stringify(content ?? null, null, 2) : String(content ?? '')
}

/**
 * The same for a whole document, which is what the editor holds.
 *
 * Split in two because a past version is content with no document around it,
 * and the two have to print identically: a viewer that formatted JSON
 * differently from the editor would make every restore look like a change.
 */
export function serialise(document: DocumentView): string {
  return serialiseContent(document.type, document.content)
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
  const [draft, setDraftText] = useState(() => serialise(document))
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
  // What the API refused this body for, until the body changes again. The
  // metadata form cannot place these — there is no input called
  // `content.faq.2.answer` — and a banner could only repeat them out of reach
  // of the field they are about, so they are held here and listed under the
  // editor beside the problems the browser found itself.
  const [serverProblems, setServerProblems] = useState<Problem[]>(NO_PROBLEMS)
  // The head this editor believes it is editing on top of: the hash of the
  // document it loaded, then of each version it saved, then of whatever a
  // reload brought in. Sent as `If-Match` with every save, so a document that
  // moved on underneath is refused rather than overwritten. State of its own
  // rather than `document.contentHash`, because the prop lags the save by a
  // refetch — and a second save inside that window would otherwise carry the
  // hash of a version this very editor has already replaced, and be refused
  // for a conflict with itself.
  const [head, setHead] = useState(document.contentHash)
  // The metadata the refused save was carrying, for as long as the conflict
  // stands. The `If-Match` token covers the body and nothing else, so a
  // metadata change that lost a race is not detected and not reported — the
  // recovery has to show both sides field by field, and this is the side the
  // person typed. The form itself cannot be asked for it later: it resets to
  // the document whenever the document changes underneath it.
  const [conflictMetadata, setConflictMetadata] = useState<DocumentMetadata | null>(null)
  const put = usePutDocument(slug, env)

  // What the editor already parsed, so a save never parses the text a second
  // time and cannot send something other than what was checked.
  //
  // State rather than a ref because it is read while rendering as well as while
  // saving: the inherited-fields panel is a view of the document as a *shape*,
  // and the last shape the text had is the honest thing to draw while somebody
  // is halfway through typing a comma. Only ever the last text that parsed, so
  // it lags the draft exactly as long as the draft is not JSON.
  const [content, setContent] = useState<unknown>(document.content)

  /**
   * Every change to the text, and the moment a refusal stops being about what
   * is on screen: the server refused bytes that no longer exist, so its verdict
   * goes with them and the browser's own check has the floor again.
   */
  const setDraft = useCallback((text: string) => {
    setDraftText(text)
    setServerProblems((current) => (current.length > 0 ? NO_PROBLEMS : current))
  }, [])

  const onValidity = useCallback((next: boolean, value?: unknown) => {
    setValid(next)
    if (next) setContent(value)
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
      const saved = await put.mutateAsync({
        key: document.key,
        locale: document.locale,
        ifMatch: head,
        body: {
          type: document.type,
          content: document.type === 'json' ? content : draft,
          title: metadata.title,
          order: metadata.order,
          tags: metadata.tags,
          searchable: metadata.searchable,
          // Omitted rather than sent as `null` when the document has no schema
          // field at all: `null` is a value — "inherit from the folder" — and a
          // Markdown document or a folder's settings body has no opinion to
          // send. `undefined` is the only thing the API leaves alone.
          ...(metadata.schema === undefined ? {} : { schema: metadata.schema }),
          ...(metadata.message === undefined ? {} : { message: metadata.message }),
        },
      })
      // What is on screen is now what the API holds — and where those two are
      // not the same thing, the API's answer wins.
      //
      // A body can be changed on the way in: rich text is sanitised before it
      // is stored and the answer carries the cleaned string (§8.2), so an
      // editor that kept showing what it sent would be showing a version of
      // the document that does not exist, and the next save would send it
      // again. Only where it actually differs, though: replacing the text
      // every time would re-print a document somebody had spaced their own way,
      // which is the whole reason the baseline is the draft rather than a
      // re-serialisation of it.
      const sent = document.type === 'json' ? content : draft
      const kept = document.type === 'json' ? saved.content : String(saved.content ?? '')
      if (JSON.stringify(kept) === JSON.stringify(sent)) {
        setBaseline(draft)
      } else {
        const text = serialise(saved)
        setDraft(text)
        setContent(saved.content)
        setBaseline(text)
      }
      setHead(saved.contentHash)
      setSaved(true)
      setServerProblems(NO_PROBLEMS)
      setConflictMetadata(null)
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
        setConflictMetadata(metadata)
        return false
      }
      // A refusal about the body is not a form error either: it names a path
      // inside the JSON, and the only screen that can point at one is the
      // editor. Whatever else the same answer carried — a message about the
      // title, the schema binding, the note — is thrown on for the form to
      // place, so a save refused for two different reasons reports both.
      //
      // For a json body only. A path into a Markdown document addresses
      // nothing a reader could be sent to, so its message stays with the form,
      // where the banner will at least say it.
      if (isApiError(error) && error.status === UNPROCESSABLE && document.type === 'json') {
        const entries = Object.entries(error.fields)
        const body = entries.filter(([field]) => aboutTheBody(field))
        if (body.length > 0) {
          setServerProblems(body.map(([path, message]) => ({ path, message })))
          const rest = entries.filter(([field]) => !aboutTheBody(field))
          if (rest.length === 0) return false
          throw new ApiError(error.status, error.code, error.message, Object.fromEntries(rest))
        }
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
      // Their version is the head now, and the next save says so.
      setHead(data.contentHash)
    }
    setConflict(false)
    setConflictMetadata(null)
    setDiscarded(replaced)
  }

  /**
   * The other way out of a conflict: the version the recovery panel just saved,
   * adopted whole.
   *
   * Everything the conflict left behind goes with it — the banner, the metadata
   * it was carrying, the refusals it collected — and the head becomes the hash
   * of what was written, so the *next* ordinary save is conditioned on the
   * resolved version rather than on the one this editor originally loaded.
   * Nothing is offered to restore: the result was built out of both sides on
   * purpose, and there is no discarded edit hiding behind it.
   */
  function resolved(saved: DocumentView) {
    const text = serialise(saved)
    setDraft(text)
    setBaseline(text)
    setContent(saved.content)
    setHead(saved.contentHash)
    setConflict(false)
    setConflictMetadata(null)
    setDiscarded(null)
    setServerProblems(NO_PROBLEMS)
    setSaved(true)
  }

  /** The discarded edit, back in the editor and unsaved again. */
  function restore() {
    if (discarded === null) return
    setDraft(discarded)
    setDiscarded(null)
  }

  /**
   * A change made to the draft as JSON rather than as text — how the
   * inherited-fields panel adds a field somebody is about to translate.
   *
   * Through here rather than by reaching into the editor because the draft is
   * text and only text: the panel says what it wants done to the document, and
   * the one place that knows how a document becomes text does the parsing and
   * the printing. `false` when the text is not JSON, which is the answer that
   * keeps the panel's buttons honest about being unavailable.
   *
   * Also how the *form view* writes: it hands back the body it has just edited
   * and this turns it into the text the JSON view is showing, so the two views
   * are one draft rather than two copies of one.
   *
   * Re-serialised at two spaces, which is what Pretty-print produces and what
   * an untouched document already looks like — so inserting a field cannot
   * leave a diff of the whole file behind. It does reformat a document somebody
   * had spaced differently, and that is the trade: the alternative is splicing
   * text at an offset, which cannot be done safely without a JSON parser that
   * keeps positions.
   */
  const applyJson = useCallback(
    (change: (content: unknown) => unknown): boolean => {
      let parsed: unknown
      try {
        parsed = JSON.parse(draft)
      } catch {
        return false
      }
      const next = change(parsed)
      setDraft(JSON.stringify(next, null, 2))
      // The parse, said here rather than waited for: the JSON editor is what
      // normally reports it, and the form view edits a document with no JSON
      // editor mounted at all. Without this the save would send the body as it
      // was before the form touched it.
      setContent(next)
      setValid(true)
      return true
    },
    [draft, setDraft],
  )

  return {
    draft,
    setDraft,
    /** The text the local edit started from — one side of the comparison. */
    baseline,
    /** What the API refused this body for, if it has. */
    fieldErrors: serverProblems,
    applyJson,
    content,
    onValidity,
    valid,
    dirty,
    saving: put.isPending,
    conflict,
    /** What the refused save carried, while a conflict stands. */
    conflictMetadata,
    saved,
    discarded,
    save,
    reload,
    resolved,
    restore,
  }
}
