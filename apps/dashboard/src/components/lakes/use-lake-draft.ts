import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError, bodyErrorMessage, isApiError } from '@/api/errors'
import { documentQuery, readDocument, usePutDocument } from '@/api/hooks/documents'
import { CONFLICT_CODE, UNPROCESSABLE } from '@/components/editor/use-document-draft'
import {
  MAX_LAKE_FIELDS,
  pathProblems,
  readLakeBody,
  writeLakeBody,
  type LakeEntry,
} from '@/lib/lakes'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

/**
 * One row of the field table: a field's path (`name`) and the copy it points at.
 *
 * `id` is the row's own, not its path: the path is the thing being edited, and
 * a row keyed by it would remount — and lose focus — on every keystroke, and
 * two rows that briefly share a path would be one row to React.
 */
export interface DraftField {
  id: string
  name: string
  key: string
}

export interface LakeDraft {
  /** The rows in stored order — the order a save sends; the table sorts its own copy. */
  fields: DraftField[]
  dirty: boolean
  /** Why each row cannot be saved, by row id: the browser's check, then the last save's 422. */
  problems: ReadonlyMap<string, string>
  /** What the last save was refused for that no row can hold — or why a Reload failed — or `null`. */
  refusal: string | null
  /** Which of the two `refusal` is about, so its banner can say which failed. */
  refusalOf: 'save' | 'reload'
  saving: boolean
  /** Whether the last save landed, for the "Saved." banner; gone with the next edit. */
  saved: boolean
  conflict: boolean
  /** The body a save would send, as the conflict comparison prints it; printed when read. */
  readonly serialized: string
  /** The body the draft started from, printed the same way. */
  readonly baseline: string
  full: boolean
  rename(id: string, name: string): void
  remove(id: string): void
  add(entries: LakeEntry[]): void
  /**
   * Saves the rows. Answers whether the API refused particular rows — said
   * under them, so the page can take the person to the first.
   */
  save(): Promise<boolean>
  /**
   * Saves a new title over the lake as saved, and answers whether it landed —
   * `false` for a conflict, which is the page's banner to say; any other
   * refusal is thrown for the dialog's form to place.
   */
  saveTitle(title: string | null): Promise<boolean>
  reload(): Promise<void>
  resolved(saved: DocumentView): void
}

/**
 * The DOM id of a row's path input, by the row's id — so the page can hand
 * focus to a row after another is removed, or back to one that moved. Here rather than beside the table,
 * which exports components only.
 */
export const fieldInputId = (id: string) => `${id}-name`

/** Where a 422 files a message about one field: `content.<path>`, dots and all. */
const FIELD_PATH = /^content\.(.+)$/

const NONE: ReadonlyMap<string, string> = new Map()

/** How long "Saved." stays on screen before it stops being news — the editor's three seconds. */
const SAVED_FOR = 3000

let rows = 0
const nextId = () => `field-${++rows}`

function seed(content: unknown): DraftField[] {
  return readLakeBody(content).map((entry) => ({ id: nextId(), ...entry }))
}

/** The body as text — two spaces, as the editor and the version viewer print JSON. */
function print(entries: readonly LakeEntry[]): string {
  return JSON.stringify(writeLakeBody(entries), null, 2)
}

/**
 * The draft compared as pairs rather than as the body: `writeLakeBody` folds
 * two rows with one name into one property, and a draft with a duplicate in it
 * must never compare equal to a body that has neither. Pair by pair rather
 * than printed, since this runs on every keystroke and a lake holds 10 000.
 */
function samePairs(a: readonly LakeEntry[], b: readonly LakeEntry[]): boolean {
  return (
    a.length === b.length &&
    a.every((entry, i) => entry.name === b[i].name && entry.key === b[i].key)
  )
}

/**
 * Everything between the field table on screen and the lake in the API.
 *
 * The lake page's `useDocumentDraft`: the same conflict contract (a save is
 * conditioned on the head this page last agreed with the API, a 409 is a
 * banner with two ways out, and `resolved` adopts what the comparison saved),
 * over rows instead of text. The rows are seeded on the way in — the page is
 * keyed by environment and name, so another lake or another environment is a
 * new draft rather than this one reseeded underneath an edit — and again when
 * the document arrives at a head this draft does not hold while there is
 * nothing on it to lose (see `seen`).
 *
 * `dirty` is a comparison with what was last agreed, not a flag, so renaming a
 * field and renaming it back leaves nothing to save. The rows stay in stored
 * order here, and the body, `dirty` and a save with them: the table draws them
 * sorted by path, and a sort is never an edit.
 */
export function useLakeDraft(slug: string, env: string, doc: DocumentView): LakeDraft {
  const queryClient = useQueryClient()
  const put = usePutDocument(slug, env)
  const [fields, setFields] = useState<DraftField[]>(() => seed(doc.content))
  const [agreed, setAgreed] = useState<LakeEntry[]>(() => readLakeBody(doc.content))
  // The head this draft is editing on top of, for `If-Match`. State rather
  // than `doc.contentHash` for the editor's reason: the prop lags a save by a
  // refetch, and a second save inside that window would conflict with itself.
  const [head, setHead] = useState(doc.contentHash)
  const [conflict, setConflict] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [refusalOf, setRefusalOf] = useState<'save' | 'reload'>('save')
  const [saved, setSaved] = useState(false)
  // What the API refused particular rows for, by row id, until the draft
  // changes: the server judged bytes that no longer exist once anything moves.
  const [refused, setRefused] = useState<ReadonlyMap<string, string>>(NONE)
  // The head the document last arrived with, so a newer one is noticed once,
  // as it lands. Watched as a change of the prop rather than compared with
  // `head` on every render: `head` runs ahead of the prop after this page's
  // own save, until the refetch catches up, and a rule that compared the two
  // would reseed the rows from the version the save had just replaced.
  const [seen, setSeen] = useState(doc.contentHash)

  function edit(change: (current: DraftField[]) => DraftField[]) {
    setFields(change)
    setRefused((current) => (current.size > 0 ? NONE : current))
    // The confirmation was about the rows as they were saved, not these.
    setSaved(false)
  }

  // The editor's rule: news for a moment, clutter after it, and no timer left
  // running against a page that has gone.
  useEffect(() => {
    if (!saved) return
    const timer = setTimeout(() => setSaved(false), SAVED_FOR)
    return () => clearTimeout(timer)
  }, [saved])

  function reseed(content: unknown, hash: string | null) {
    setFields(seed(content))
    setAgreed(readLakeBody(content))
    setHead(hash)
    setSaved(false)
    setConflict(false)
    setRefused(NONE)
    setRefusal(null)
  }

  /**
   * Every row's path against every other row's *current* path, recomputed on
   * every edit — so renaming one row away from a clash, or a copy away from a
   * group, clears the other row too (Review Focus 1). `pathProblems` judges
   * them all in one pass; the last save's 422 comes after it.
   */
  const problems = useMemo(() => {
    const byPath = pathProblems(fields.map((field) => field.name))
    const found = new Map<string, string>()
    fields.forEach(({ id }, at) => {
      const problem = byPath[at] ?? refused.get(id) ?? null
      if (problem !== null) found.set(id, problem)
    })
    return found.size === 0 ? NONE : found
  }, [fields, refused])

  const dirty = useMemo(() => !samePairs(fields, agreed), [fields, agreed])

  /**
   * A newer version, followed — the Reload path's reseed, unasked — when the
   * page has nothing it could lose: no edit, no conflict standing, no save in
   * flight. A page mounted from a stale cache, or one whose document was read
   * again after somebody else saved, would otherwise go on drawing the old
   * rows beside a status pill and a fields read that are already the new
   * ones. Over an unsaved edit it never reseeds: that stays the 409 a Save
   * answers, with Compare and resolve or Reload. Set while rendering rather
   * than in an effect, so the old rows are never drawn for a frame.
   */
  if (doc.contentHash !== seen) {
    setSeen(doc.contentHash)
    if (!dirty && !conflict && !put.isPending && doc.contentHash !== head) {
      reseed(doc.content, doc.contentHash)
    }
  }

  async function save(): Promise<boolean> {
    if (problems.size > 0) return false
    setConflict(false)
    setRefusal(null)
    setRefusalOf('save')
    setSaved(false)
    const sent = fields
    try {
      const saved = await put.mutateAsync({
        key: doc.key,
        locale: doc.locale,
        ifMatch: head,
        body: {
          type: 'json',
          content: writeLakeBody(sent),
          title: doc.title,
          order: doc.order,
          tags: doc.tags,
          // No note: the request type has no `null` for it, and leaving it out
          // is how the editor says "none" too.
        },
      })
      // What was sent, not what is on screen now: an edit typed while the save
      // was in flight is still unsaved.
      setAgreed(sent.map(({ name, key }) => ({ name, key })))
      setHead(saved.contentHash)
      setSaved(true)
      return false
    } catch (error) {
      if (isApiError(error) && error.code === CONFLICT_CODE) {
        setConflict(true)
        return false
      }
      if (isApiError(error) && error.status === UNPROCESSABLE) {
        // An error path naming a field goes under the row that field was sent from
        // (Review Focus 3); anything else is said in the banner, led by its
        // path, as the editor says what it cannot place.
        const placed = new Map<string, string>()
        const rest: [string, string][] = []
        // The first row sent with each path, looked up rather than searched
        // for per message: a refusal can name thousands of fields.
        const byName = new Map<string, DraftField>()
        for (const field of sent) if (!byName.has(field.name)) byName.set(field.name, field)
        for (const [path, message] of Object.entries(error.fields)) {
          const name = FIELD_PATH.exec(path)?.[1]
          const row = name === undefined ? undefined : byName.get(name)
          if (row) placed.set(row.id, message)
          else rest.push([path, message])
        }
        if (placed.size > 0) {
          setRefused(placed)
          if (rest.length > 0) {
            setRefusal(
              bodyErrorMessage(
                new ApiError(error.status, error.code, error.message, Object.fromEntries(rest)),
              ),
            )
          }
          return true
        }
      }
      setRefusal(bodyErrorMessage(error))
      return false
    }
  }

  /**
   * The title alone, through the one write a document's metadata has — the
   * `PUT` the editor's Details form saves through, conditioned on the same
   * head, with a conflict caught for the banner and anything else left for
   * the form. That write carries a body, so it carries the lake *as saved*,
   * never the rows on screen: the page only offers this while there is no
   * field edit to leak into it. The stored body itself while the page's
   * document is the head, so the bytes are the API's own and no version is
   * appended for a title — what the draft last agreed otherwise, in the
   * moment after a save before the document is read again.
   */
  async function saveTitle(title: string | null): Promise<boolean> {
    setConflict(false)
    setRefusal(null)
    setSaved(false)
    try {
      const saved = await put.mutateAsync({
        key: doc.key,
        locale: doc.locale,
        ifMatch: head,
        body: {
          type: 'json',
          content: doc.contentHash === head ? doc.content : writeLakeBody(agreed),
          title,
          order: doc.order,
          tags: doc.tags,
        },
      })
      setHead(saved.contentHash)
      setSaved(true)
      return true
    } catch (error) {
      if (isApiError(error) && error.code === CONFLICT_CODE) {
        setConflict(true)
        return false
      }
      throw error
    }
  }

  /**
   * Their version, in place of the draft. Lossy, so the page asks first while
   * anything is unsaved. A plain read rather than the cache's, so it is the
   * head as it is now, and written into the cache on success so the page's
   * own `doc` moves with it.
   *
   * Never rejects: a read that fails is said in the refusal banner, under a
   * title of its own (`refusalOf`), and the draft stays as it was. Not through
   * `fetchQuery` for that reason — a failure there lands on the document
   * query the route draws from, which would swap the whole page, edits and
   * all, for an error state.
   */
  async function reload() {
    let latest: DocumentView
    try {
      latest = await readDocument(slug, env, doc.key, doc.locale)
    } catch (error) {
      setRefusalOf('reload')
      setRefusal(bodyErrorMessage(error))
      return
    }
    queryClient.setQueryData(documentQuery(slug, env, doc.key, doc.locale).queryKey, latest)
    reseed(latest.content, latest.contentHash)
  }

  /** The version the comparison saved, adopted whole: it was built from both sides. */
  function resolved(saved: DocumentView) {
    reseed(saved.content, saved.contentHash)
    // A save, made by the comparison: said as the editor says it.
    setSaved(true)
  }

  return {
    fields,
    dirty,
    problems,
    refusal,
    refusalOf,
    saving: put.isPending,
    saved,
    conflict,
    // Printed when read, not on every edit: only the conflict comparison
    // reads them, and printing 10 000 fields is a cost per keystroke.
    get serialized() {
      return print(fields)
    },
    get baseline() {
      return print(agreed)
    },
    full: fields.length >= MAX_LAKE_FIELDS,
    rename: (id, name) =>
      edit((current) => current.map((field) => (field.id === id ? { ...field, name } : field))),
    remove: (id) => edit((current) => current.filter((field) => field.id !== id)),
    add: (entries) =>
      edit((current) =>
        [...current, ...entries.map((entry) => ({ id: nextId(), ...entry }))].slice(
          0,
          MAX_LAKE_FIELDS,
        ),
      ),
    save,
    saveTitle,
    reload,
    resolved,
  }
}
