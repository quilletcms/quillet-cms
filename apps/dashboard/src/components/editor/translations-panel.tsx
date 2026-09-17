import { useId } from 'react'
import { Link } from '@tanstack/react-router'
import { useTranslations } from '@/api/hooks/translations'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Badge } from '@/components/ui/badge'
import type { components } from '@/api/schema'

type TranslationStatus = components['schemas']['TranslationStatus']

const STATE_LABEL: Record<TranslationStatus['state'], string> = {
  source: 'Source',
  missing: 'Missing',
  partial: 'Partial',
  translated: 'Translated',
}

interface TranslationsPanelProps {
  slug: string
  env: string
  documentKey: string
  /** The locale on screen, so the list can say which row is this one. */
  locale: string
}

/**
 * Every locale of this document and how complete each is (feature review F3).
 *
 * The answer to "what is still untranslated?" without opening each locale:
 * the inherited-fields panel answers it for the locale on screen, and this is
 * the same measure — the API's, from the same merge — for all of them. A
 * missing locale links to the address that offers to start it, which is the
 * same link the locale switcher would follow.
 *
 * Each row is a link rather than a button because it is navigation: the
 * address changes, and the address is something a person can send.
 */
export function TranslationsPanel({ slug, env, documentKey, locale }: TranslationsPanelProps) {
  const query = useTranslations(slug, env, documentKey)
  const headingId = useId()

  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-2">
      <h3 id={headingId} className="font-heading text-sm font-medium">
        Translations
      </h3>

      {query.isPending ? (
        <LoadingState label="Loading translations" rows={2} />
      ) : query.isError ? (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          className="px-3 py-6"
        />
      ) : (
        <ul className="flex flex-col gap-1">
          {query.data.locales.map((row) => (
            <li key={row.locale} className="flex flex-wrap items-center gap-1.5 text-sm">
              <Link
                to="."
                search={(previous) => ({ ...previous, locale: row.locale })}
                // Said here rather than left to the router: the address on
                // screen need not carry a `?locale=` at all, so the default
                // locale's row would otherwise be the one row that never
                // marks itself. The router only ever sets the same `page`.
                aria-current={row.locale === locale ? 'page' : undefined}
                className="font-mono text-xs underline-offset-4 hover:underline aria-[current]:font-medium"
              >
                {row.locale}
              </Link>
              <Badge
                variant={
                  row.state === 'missing' || row.state === 'partial' ? 'outline' : 'secondary'
                }
              >
                {STATE_LABEL[row.state]}
              </Badge>
              {/* Only for a partial one: a count beside "Translated" would be
                  a zero, and beside "Missing" it would be the whole document. */}
              {row.state === 'partial' ? (
                <span className="text-xs text-muted-foreground">
                  {`${row.fallbacks.length} field${row.fallbacks.length === 1 ? '' : 's'} inherited`}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
