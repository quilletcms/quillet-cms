import { EllipsisVertical } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { WebhookView } from '@/api/hooks/webhooks'
import type { WebhookAction } from './webhooks-panel'

interface WebhookRowMenuProps {
  webhook: WebhookView
  /** True while this row's test event is in flight (§10.5). */
  testing: boolean
  onAction: (action: WebhookAction) => void
}

/**
 * The six things that can be done to one webhook (spec §10.1).
 *
 * The trigger is named after the webhook — "Actions for Marketing site" —
 * because a column of identical ellipses is a column nobody reading with a
 * screen reader can tell apart, and two of the items behind it are
 * irreversible.
 *
 * "Turn off" and "Turn on" are one item with two words rather than two items
 * one of which is always wrong: the menu says what pressing it would do to
 * *this* webhook, which is the only thing a menu can honestly say.
 */
export function WebhookRowMenu({ webhook, testing, onAction }: WebhookRowMenuProps) {
  return (
    // Not modal: a modal menu hides the rest of the page from assistive
    // technology while it is open — `aria-hidden` over everything behind it,
    // focusable controls and all — which for a dialog is the point and for a
    // six-item menu on one row is the whole screen going quiet. Every other
    // row menu in this dashboard makes the same trade, and axe measures the
    // difference: `aria-hidden-focus`, serious, over the skip link and the
    // whole shell.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={`Actions for ${webhook.name}`}>
          <EllipsisVertical aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onAction({ kind: 'edit', webhook })}>
          Edit
        </DropdownMenuItem>
        <DropdownMenuItem disabled={testing} onSelect={() => onAction({ kind: 'test', webhook })}>
          {testing ? 'Sending…' : 'Send test event'}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onAction({ kind: 'deliveries', webhook })}>
          View deliveries
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onAction({ kind: 'rotate', webhook })}>
          Rotate secret
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => onAction({ kind: 'off', webhook })}>
          {webhook.active ? 'Turn off' : 'Turn on'}
        </DropdownMenuItem>
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => onAction({ kind: 'delete', webhook })}
        >
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
