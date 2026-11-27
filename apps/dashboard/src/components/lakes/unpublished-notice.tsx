import type { LakeField } from '@/api/hooks/lakes'
import { copy } from '@/lib/copy'
import { unpublishedFields } from '@/lib/lakes'

interface UnpublishedNoticeProps {
  /**
   * The lake's fields, or `null` until the fields read answers. Only those
   * with nothing live in `defaultLocale` are listed, so an already-filtered
   * list reads the same.
   */
  fields: LakeField[] | null
  /** Whether the fields read failed, so there is no list to give. */
  failed: boolean
  defaultLocale: string
}

/**
 * What a lake's publish confirmation says first (design §5.4, §16 item 13):
 * the fields a site will get as `null`, because their copy does not exist or
 * has nothing published in the default locale — the one locale every other
 * falls back to.
 *
 * A warning, never a refusal: publishing the lake anyway is allowed, so the
 * notice says that too, and a fields read that failed or has not answered yet
 * is said as such rather than holding the button back.
 *
 * Nothing at all for an empty list: every field will be delivered, and there
 * is nothing to warn about.
 */
export function UnpublishedNotice({ fields, failed, defaultLocale }: UnpublishedNoticeProps) {
  if (failed) return <p className="mb-2 text-muted-foreground">{copy.lakes.couldNotCheck}</p>
  if (fields === null) {
    return <p className="mb-2 text-muted-foreground">{copy.lakes.checkingCopies}</p>
  }
  const empty = unpublishedFields(fields, defaultLocale)
  if (empty.length === 0) return null

  return (
    <div className="mb-2">
      <p>{copy.lakes.emptyOnDelivery(empty.length)}</p>
      <ul className="mt-1 list-disc pl-5 text-xs">
        {empty.map((field) => (
          <li key={field.name}>{copy.lakes.emptyBecause(field.name, field.key, field.exists)}</li>
        ))}
      </ul>
      <p className="mt-1 text-muted-foreground">{copy.lakes.emptyFix}</p>
    </div>
  )
}
