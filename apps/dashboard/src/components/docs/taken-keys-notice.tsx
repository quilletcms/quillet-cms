import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'
import { KEYS_UNCHECKED_MESSAGE } from '@/lib/key'
import type { TakenKeys } from './use-taken-keys'

/**
 * What a key dialog shows in place of a guard it cannot run.
 *
 * The failure is a banner rather than a message under the field, because it is
 * not about the key that was typed — it is about the dialog being unable to
 * answer the question at all — and it carries the retry, because that listing
 * is the only thing between the person and a submit button that works.
 */
export function TakenKeysNotice({ keys }: { keys: TakenKeys }) {
  if (keys.isError) {
    return (
      <Banner tone="error">
        <span className="flex flex-wrap items-center gap-3">
          {KEYS_UNCHECKED_MESSAGE}
          <Button type="button" variant="outline" size="sm" onClick={keys.refetch}>
            {copy.tryAgain}
          </Button>
        </span>
      </Banner>
    )
  }

  if (keys.isPending) {
    return (
      <p role="status" aria-live="polite" className="text-xs text-muted-foreground">
        Checking existing keys&hellip;
      </p>
    )
  }

  return null
}
