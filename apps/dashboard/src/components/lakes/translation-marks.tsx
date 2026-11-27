import type { LakeField } from '@/api/hooks/lakes'
import { copy } from '@/lib/copy'
import { LOCALE_STATE_MARK, localeStateLabel } from '@/lib/lakes'

interface TranslationMarksProps {
  field: LakeField
  /** Every project locale, in the project's order — one mark each. */
  locales: string[]
  defaultLocale: string
}

/**
 * What delivery would serve a field in each locale (design §8.2): the locale
 * code and a mark, never colour alone.
 *
 * The visible pair is hidden from assistive technology and said in words
 * instead — "uk-UA: inherited from en-US" rather than "uk-UA hooked arrow" —
 * and the same words are the item's `title`, so a sighted reader who does not
 * know the marks can hover for them.
 *
 * A copy that does not exist has no locales to mark: a dash, said as what it
 * means.
 */
export function TranslationMarks({ field, locales, defaultLocale }: TranslationMarksProps) {
  if (!field.exists) {
    return (
      <span>
        <span aria-hidden="true" className="text-muted-foreground">
          —
        </span>
        <span className="sr-only">{copy.lakes.noSuchCopy}</span>
      </span>
    )
  }
  return (
    // Named by the copy while the field's name is cleared, as the row menu is:
    // a list called "Translations of " is a list called nothing.
    <ul
      aria-label={`Translations of ${field.name === '' ? field.key : field.name}`}
      className="flex flex-wrap gap-x-3 gap-y-1"
    >
      {locales.map((locale) => {
        const state = field.locales[locale]?.state ?? 'missing'
        const label = localeStateLabel(state, locale, defaultLocale)
        return (
          <li
            key={locale}
            title={label}
            data-state={state}
            className="whitespace-nowrap font-mono text-xs data-[state=draft]:text-muted-foreground data-[state=missing]:text-muted-foreground"
          >
            <span aria-hidden="true">
              {locale} {LOCALE_STATE_MARK[state]}
            </span>
            <span className="sr-only">{label}</span>
          </li>
        )
      })}
    </ul>
  )
}
