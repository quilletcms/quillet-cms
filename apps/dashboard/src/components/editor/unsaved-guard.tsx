import { useCallback, useRef } from 'react'
import { useBlocker, type ShouldBlockFn } from '@tanstack/react-router'
import { ConfirmDialog } from '@/components/confirm-dialog'

/**
 * The blocker is registered only while there is something to lose, so
 * `shouldBlockFn` has nothing left to decide. Module-level and therefore stable
 * — the hook re-registers with the history when it changes identity, and an
 * inline arrow would tear the blocker down and rebuild it on every keystroke.
 */
const ALWAYS = () => true

/**
 * Whether a navigation is *away*, which is the only kind this guard is about.
 *
 * A search parameter can be a view of the screen rather than a way off it: the
 * builder opens its Versions sheet with `?versions=` (§6.7), which mounts
 * nothing, unmounts nothing and discards nothing — and a "Leave without
 * saving?" over it was the screen arguing with a person who was not leaving,
 * and whose work was still there afterwards either way.
 */
type Keeps = (search: Record<string, unknown>) => boolean

/** Which half of the document has the unsaved edit — or both. */
export type Unsaved = 'content' | 'metadata' | 'both'

/**
 * What leaving would discard, named. "Your changes will be lost" told
 * somebody who had only retyped a title that the text was at stake, which is
 * a reason to press Cancel and go looking for an edit that was never made.
 */
const DESCRIPTIONS: Record<Unsaved, (noun: string) => string> = {
  content: (noun) => `This ${noun} has unsaved changes to its content. Leaving now discards them.`,
  metadata: (noun) =>
    `The title, tags and other details of this ${noun} have unsaved changes. Leaving now discards them.`,
  both: (noun) =>
    `This ${noun} has unsaved changes to its content and its details. Leaving now discards them.`,
}

/**
 * The thing that stands between an unsaved edit and a click on the breadcrumb.
 *
 * One guard covers both ways out. In-app navigation is blocked by the router
 * and answered with a dialog that names the document, because "you have
 * unsaved changes" is useless to somebody with three tabs open. Closing the tab
 * is the browser's own prompt — `useBlocker` registers for `beforeunload` while
 * it is enabled — which cannot be styled or worded, and does not need to be.
 *
 * `disabled` rather than a condition inside `shouldBlockFn`: a document with
 * nothing to save should not be interfering with navigation at all, and it is
 * the same switch that decides whether the tab may close.
 */
export function UnsavedGuard({
  dirty,
  what,
  target,
  keepsDraft,
  noun = 'document',
}: {
  dirty: boolean
  /** Which half is dirty; only read while `dirty` is true. */
  what: Unsaved
  target: string
  /**
   * Given the search parameters a navigation is heading for on *this* route,
   * whether the draft stays on screen. Left out, every navigation is a way
   * out — which is the truth for a screen whose address carries no views of
   * itself. Must be stable; see `ALWAYS`.
   */
  keepsDraft?: Keeps
  /**
   * What the screen calls the thing being edited, in "This … has unsaved
   * changes". A data lake is a document underneath, and its page says
   * "data lake" everywhere else.
   */
  noun?: string
}) {
  const shouldBlock = useCallback<ShouldBlockFn>(
    ({ current, next }) =>
      next.pathname !== current.pathname ||
      !(keepsDraft?.(next.search as Record<string, unknown>) ?? false),
    [keepsDraft],
  )
  const blocker = useBlocker({
    shouldBlockFn: keepsDraft === undefined ? ALWAYS : shouldBlock,
    withResolver: true,
    disabled: !dirty,
  })
  // Confirming closes the dialog, and closing is otherwise how the person says
  // "no, stay". Without this the same close would both proceed and reset.
  const leaving = useRef(false)

  return (
    <ConfirmDialog
      open={blocker.status === 'blocked'}
      onOpenChange={(next) => {
        if (next) leaving.current = false
        else if (!leaving.current) blocker.reset?.()
      }}
      title="Leave without saving?"
      target={target}
      description={DESCRIPTIONS[what](noun)}
      confirmLabel="Leave"
      destructive
      onConfirm={() => {
        leaving.current = true
        blocker.proceed?.()
      }}
    />
  )
}
