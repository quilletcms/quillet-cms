import { useId } from 'react'
import { ExternalLink, Eye } from 'lucide-react'
import { IconNameTip } from '@/components/shell/icon-name-tip'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  useWebsitePreview,
  type WebsitePreviewTarget,
} from '@/components/versions/use-website-preview'
import { copy } from '@/lib/copy'

interface PreviewMenuProps extends WebsitePreviewTarget {
  /**
   * The content preview's switch, where this document has one — only a body
   * a component describes can be drawn — or left out, and the menu offers
   * only the website.
   */
  contentPreview?: { open: boolean; onToggle: () => void }
}

/**
 * The two ways to look at this document as a reader would, behind one button
 * on the page bar (spec §5.3).
 *
 * They used to be two controls in two places: "Content preview" beside
 * Form/JSON and "Preview on website" in the top bar. Both are *looking* rather
 * than *doing*, and one quiet menu keeps Save and Publish the only loud things
 * on the bar. The names inside still tell them apart — one draws the body here
 * from its component, the other opens the real site — because somebody choosing
 * between them has to know which is which (draft-preview §7).
 *
 * "Content preview" is a checkbox item, the pressed state the toggle used to
 * carry: it is a column that is open or not, and the per-document remembered
 * choice behind it (`usePreviewChoice`) is the caller's, unchanged.
 *
 * "On website" is offered unavailable, never hidden or skipped, without a preview URL,
 * and the reason is written under it inside the menu as well as being its
 * description: a menu item has no tooltip, and the rule that gates it has to
 * be readable without one (R18(c)).
 *
 * The mint's failure is drawn beside the button rather than in the menu,
 * because the menu has closed by the time the API answers.
 */
export function PreviewMenu({ contentPreview, ...target }: PreviewMenuProps) {
  const website = useWebsitePreview(target)
  const hintId = useId()
  const unavailable = website.blocked !== null || website.pending

  return (
    <>
      {/* Not modal, the trade the publishing-actions menu beside it makes: a
          modal menu hides the whole page from assistive technology for a
          two-item list on one row. */}
      <DropdownMenu modal={false}>
        <IconNameTip name="Preview">
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm">
              <Eye aria-hidden="true" />
              {/* `sr-only` rather than gone below 1280 px: the button is still
                  called Preview by anything that reads names, and the bar
                  keeps room for Save and Publish (spec §3.6). */}
              <span className="max-xl:sr-only">Preview</span>
            </Button>
          </DropdownMenuTrigger>
        </IconNameTip>
        <DropdownMenuContent align="end" className="w-64">
          {contentPreview ? (
            <DropdownMenuCheckboxItem
              checked={contentPreview.open}
              onCheckedChange={() => contentPreview.onToggle()}
            >
              {copy.contentPreview}
            </DropdownMenuCheckboxItem>
          ) : null}
          {/* `aria-disabled` rather than Radix's `disabled`, the trade Save and
              Publish make: a disabled item is skipped by the arrow keys, so a
              keyboard or screen-reader user would never reach it or hear the
              reason it is described by. Reachable, it refuses the choice
              instead — and the menu stays open on the reason. Unavailable
              while a mint is in flight too: a second press would open a
              second blank tab for the same answer. */}
          <DropdownMenuItem
            aria-disabled={unavailable || undefined}
            aria-describedby={website.blocked === null ? undefined : hintId}
            // 70 rather than 50, as on Save: `aria-disabled` is not exempt
            // from axe's contrast check, and 70% is still plainly dimmed.
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-70"
            // From the select itself, which runs inside the click: the tab has
            // to be opened during the gesture or the browser blocks it.
            onSelect={(event) => {
              if (unavailable) {
                event.preventDefault()
                return
              }
              website.open()
            }}
          >
            <ExternalLink aria-hidden="true" />
            On website
          </DropdownMenuItem>
          {website.blocked === null ? null : (
            <div id={hintId} className="px-1.5 pt-0.5 pb-1 text-xs text-muted-foreground">
              {website.blocked}
            </div>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {website.failure === null ? null : (
        <p role="alert" className="text-sm text-destructive">
          {website.failure}
        </p>
      )}
    </>
  )
}
