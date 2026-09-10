import { useRef } from 'react'
import { useBlocker } from '@tanstack/react-router'
import { ConfirmDialog } from '@/components/confirm-dialog'

/**
 * The blocker is registered only while there is something to lose, so
 * `shouldBlockFn` has nothing left to decide. Module-level and therefore stable
 * — the hook re-registers with the history when it changes identity, and an
 * inline arrow would tear the blocker down and rebuild it on every keystroke.
 */
const ALWAYS = () => true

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
export function UnsavedGuard({ dirty, target }: { dirty: boolean; target: string }) {
  const blocker = useBlocker({ shouldBlockFn: ALWAYS, withResolver: true, disabled: !dirty })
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
      description="Your changes will be lost."
      confirmLabel="Leave"
      destructive
      onConfirm={() => {
        leaving.current = true
        blocker.proceed?.()
      }}
    />
  )
}
