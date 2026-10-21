import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { History } from 'lucide-react'
import { IconNameTip } from '@/components/shell/icon-name-tip'
import { usePerson } from '@/api/hooks/auth'
import { useVersions } from '@/api/hooks/publishing'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { VersionList } from './version-list'

interface HistorySheetProps {
  slug: string
  env: string
  documentKey: string
  /** The locale being edited: each locale has a history of its own. */
  locale: string
  /** The version on screen, when the address is showing a past one. */
  viewing?: number
  /**
   * Controlled openness, for a sheet the address opens.
   *
   * The builder's library row links to `?versions=` (§6.7), which is a *link*:
   * a menu item that had to mount the screen and then reach into it would be
   * one click that navigates and a second that opens. Left out, the sheet owns
   * the state itself, which is what the trigger wants.
   */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /**
   * What this list is called here, for a screen that already has a word for it.
   *
   * A component's history is **Versions** everywhere the builder says it — the
   * library's row action, the builder's own sheet — and pressing View in that
   * sheet used to land on a screen whose page bar called the same list History.
   * One list, two names, two screens apart.
   */
  label?: string
  /**
   * The editor's page bar draws its trigger quiet — ghost, with the icon, the
   * words hidden below 1280 px — because Save and Publish are what that bar is
   * for (spec §5.3). The builder's own Versions sheet draws its trigger the
   * same way; version mode keeps the outlined button, its bar's one action.
   */
  quiet?: boolean
}

/**
 * The history, beside the document rather than instead of it.
 *
 * A sheet because a version list is a thing you consult and dismiss: it is read
 * against the document that is open, and a screen of its own would mean leaving
 * the editor to answer "what changed" and coming back to find out.
 *
 * The request waits for the sheet to open. History is not needed to edit a
 * document, and fetching it for every document anybody opens would be a request
 * per navigation for a panel most visits never show.
 */
export function HistorySheet({
  slug,
  env,
  documentKey,
  locale,
  viewing,
  open: controlledOpen,
  onOpenChange,
  label = 'History',
  quiet = false,
}: HistorySheetProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  const navigate = useNavigate()
  const me = usePerson()
  const open = controlledOpen ?? uncontrolledOpen
  const versions = useVersions(slug, env, documentKey, locale, { enabled: open })

  function setOpen(next: boolean) {
    if (controlledOpen === undefined) setUncontrolledOpen(next)
    onOpenChange?.(next)
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      {quiet ? (
        <IconNameTip name={label}>
          <SheetTrigger asChild>
            <Button variant="ghost" size="sm">
              <History aria-hidden="true" />
              {/* `sr-only` rather than gone: the button keeps its name. */}
              <span className="max-xl:sr-only">{label}</span>
            </Button>
          </SheetTrigger>
        </IconNameTip>
      ) : (
        <SheetTrigger asChild>
          <Button variant="outline" size="sm">
            {label}
          </Button>
        </SheetTrigger>
      )}
      <SheetContent side="right" className="gap-0 overflow-y-auto">
        <SheetHeader>
          <SheetTitle>{label}</SheetTitle>
          <SheetDescription>
            {documentKey} ({locale})
          </SheetDescription>
        </SheetHeader>

        {versions.isPending ? (
          <LoadingState label="Loading the history" rows={3} className="p-4" />
        ) : versions.isError ? (
          <ErrorState
            error={versions.error}
            onRetry={() => void versions.refetch()}
            className="m-4"
          />
        ) : (
          <VersionList
            versions={versions.items}
            me={me?.id}
            viewing={viewing}
            onView={(number) => {
              // Closed first: the sheet is a view of the document, and leaving
              // it hanging over the version it just put on screen would hide
              // the thing the person asked to see.
              setOpen(false)
              void navigate({ to: '.', search: (previous) => ({ ...previous, version: number }) })
            }}
          />
        )}
      </SheetContent>
    </Sheet>
  )
}
