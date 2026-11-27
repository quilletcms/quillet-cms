import { copy } from '@/lib/copy'
import type { EmptyReason, LakeNotice } from '@/lib/lakes'

interface UnpublishedNoticeProps {
  /**
   * What to say, as `lakeNotice` decided it. Never `null`: the page passes no
   * notice at all when there is nothing to say, because the dialog frames
   * whatever it is given.
   */
  notice: LakeNotice
  /** Named where a copy has nothing published in it, rather than called "the default locale". */
  defaultLocale: string
}

/** One field's line, in the words for why it will be empty. */
function because(name: string, key: string, reason: EmptyReason, defaultLocale: string): string {
  if (reason.kind === 'publishedOnlyIn') {
    return copy.lakes.emptyBecausePublishedOnlyIn(name, key, reason.locales)
  }
  return copy.lakes.emptyBecause(name, key, reason.kind === 'notPublished', defaultLocale)
}

/**
 * What a lake's publish confirmation says first (design §5.4, §16 item 13):
 * the fields a site will get as `null`, because their copy does not exist or
 * has nothing published in the default locale — the one locale every other
 * falls back to. A copy published only in other locales says which: their
 * readers are served it, and everyone else gets `null`.
 *
 * A warning, never a refusal: publishing the lake anyway is allowed, so the
 * notice says that too, and a fields read that failed or has not answered yet
 * is said as such rather than holding the button back.
 */
export function UnpublishedNotice({ notice, defaultLocale }: UnpublishedNoticeProps) {
  if (notice.kind === 'failed') {
    return <p className="mb-2 text-muted-foreground">{copy.lakes.couldNotCheck}</p>
  }
  if (notice.kind === 'checking') {
    return <p className="mb-2 text-muted-foreground">{copy.lakes.checkingCopies}</p>
  }
  return (
    <div className="mb-2">
      <p>{copy.lakes.emptyOnDelivery(notice.fields.length)}</p>
      <ul className="mt-1 list-disc pl-5 text-xs">
        {notice.fields.map(({ field, reason }) => (
          <li key={field.name}>{because(field.name, field.key, reason, defaultLocale)}</li>
        ))}
      </ul>
      <p className="mt-1 text-muted-foreground">{copy.lakes.emptyFix}</p>
    </div>
  )
}
