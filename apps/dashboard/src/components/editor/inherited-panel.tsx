import { useMemo } from 'react'
import { FallbackBadge } from './fallback-badge'
import { SideCard } from './side-card'
import { Button } from '@/components/ui/button'
import { fallbackPaths } from '@/lib/fallback'
import { getAtPath, setAtPath } from '@/lib/json-path'

interface InheritedPanelProps {
  /** The locale being edited. */
  locale: string
  defaultLocale: string
  /** The default locale's content, which is what the fields are inherited from. */
  defaultContent: unknown
  /**
   * The paths the component shares across locales (§5), which are not
   * inherited: they are edited in the default locale and nowhere else.
   */
  sharedPaths: ReadonlySet<string>
  /**
   * The paths whose value falls back as one (every plural field): one that
   * this translation has not supplied is one row, and adding it copies the
   * default locale's forms whole.
   */
  wholePaths: ReadonlySet<string>
  /** The draft as a shape: the last text that parsed, from the draft itself. */
  content: unknown
  /** Whether the draft parses *now*; `content` is a keystroke stale when it does not. */
  valid: boolean
  /** `applyJson` from the draft: `false` when the text is not JSON. */
  onApply: (change: (content: unknown) => unknown) => boolean
}

/**
 * The fields this translation does not have, and one press each to start
 * translating them (spec §4.9).
 *
 * Measured against the *draft* rather than against what the API last served:
 * the API's own `_meta.fallbacks` is computed over published content, and the
 * whole point of this panel is the hour between adding a field and publishing
 * it. Adding a field here therefore takes it off the list immediately, which is
 * also the only feedback the press can give — the value it inserts is in the
 * default locale, and looks no different from the one that was being inherited.
 *
 * The list survives a draft that has stopped parsing, because `content` is the
 * last shape the text had. Somebody types a comma and the text is briefly not
 * JSON; blanking the panel for that keystroke would say "nothing is inherited",
 * which is a worse answer than one keystroke old. The buttons go unavailable
 * instead, and say why.
 */
export function InheritedPanel({
  locale,
  defaultLocale,
  defaultContent,
  sharedPaths,
  wholePaths,
  content,
  valid,
  onApply,
}: InheritedPanelProps) {
  const paths = useMemo(
    () => fallbackPaths(defaultContent, content, sharedPaths, wholePaths),
    [defaultContent, content, sharedPaths, wholePaths],
  )

  const heading =
    paths.length === 0
      ? `Nothing inherited from ${defaultLocale}`
      : `${paths.length} field${paths.length === 1 ? '' : 's'} inherited from ${defaultLocale}`

  return (
    <SideCard title={heading} label="Inherited fields" className="gap-2">
      {paths.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          Every field the {defaultLocale} document has, this one has too.
        </p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            Add one to translate it here. Until you do, readers get the {defaultLocale} value.
          </p>
          {valid ? null : (
            <p role="status" className="text-xs text-destructive">
              Fix the JSON before adding a field to it.
            </p>
          )}
          <ul className="flex flex-col gap-1">
            {paths.map((path) => (
              <li key={path} className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!valid}
                  className="font-mono text-xs"
                  onClick={() =>
                    onApply((draft) => setAtPath(draft, path, getAtPath(defaultContent, path)))
                  }
                >
                  {path}
                </Button>
                <FallbackBadge locale={locale} defaultLocale={defaultLocale} />
              </li>
            ))}
          </ul>
        </>
      )}
    </SideCard>
  )
}
