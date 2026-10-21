import { useMemo } from 'react'
import { Link } from '@tanstack/react-router'
import { useReferences } from '@/api/hooks/references'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Badge } from '@/components/ui/badge'
import { folderOf } from '@/lib/key'
import { documentPath } from '@/lib/tree'
import { SideCard } from './side-card'
import type { components } from '@/api/schema'

type ReferenceUse = components['schemas']['ReferenceUse']

/**
 * How many places are listed before the panel starts counting them.
 *
 * The API caps its own answer at 200, which is more rows than an aside can
 * hold and more than anybody reads: past fifty the useful information is that
 * there are a lot of them.
 */
const MAX_PLACES = 50

/** One referring document, in one locale, and every slot it points from. */
interface Referrer {
  key: string
  locale: string
  paths: string[]
}

/**
 * The referrers grouped by the document they are in, and how many places were
 * left out.
 *
 * Grouped, because the same page using a component in three slots is one
 * document to go and open and three places to fix once it is open — the link
 * is per document and the paths are under it.
 */
function group(usedBy: ReferenceUse[]): { referrers: Referrer[]; more: number } {
  const byDocument = new Map<string, Referrer>()
  let shown = 0
  for (const use of usedBy) {
    if (shown >= MAX_PLACES) break
    // Keyed by locale too: a reference names none, so a document translated
    // into three locales points from all three, and each is its own link.
    const id = `${use.key}@${use.locale}`
    const held = byDocument.get(id)
    if (held) held.paths.push(use.path)
    else byDocument.set(id, { key: use.key, locale: use.locale, paths: [use.path] })
    shown += 1
  }
  return { referrers: [...byDocument.values()], more: usedBy.length - shown }
}

interface UsedByPanelProps {
  slug: string
  env: string
  documentKey: string
  /** The locale being edited — what a referrer's own locale is compared to. */
  locale: string
  /**
   * The locale the question is *asked* in, which is the project's default
   * whatever is being edited: a reference names no locale, so every locale gets
   * the same answer — and asking in one of them is what lets this panel and the
   * tree's row actions share a single query.
   */
  defaultLocale: string
}

/**
 * Everything that points at this document (spec §6).
 *
 * The panel that makes a reference a two-way thing: a component knows nothing
 * about the pages using it, and until this existed the only way to find out was
 * to delete it and read the refusal. It is also what the refusal points at —
 * the dialog names five referrers, this names them all.
 *
 * One row per *place* rather than per document, because that is what an author
 * has to go and change. The whole environment, in every locale: a reference
 * carries no locale of its own, so the German page pointing here is as much a
 * referrer as the English one.
 *
 * Drawn only while it has something to say (spec §5.3): a card saying "not
 * referenced" on every component instance is a card most documents carry for
 * nothing. Still drawn while the answer is on its way and when it failed —
 * neither is an answer, and an empty column there would read as one.
 */
export function UsedByPanel({ slug, env, documentKey, locale, defaultLocale }: UsedByPanelProps) {
  const query = useReferences(slug, env, documentKey, defaultLocale)
  const { referrers, more } = useMemo(() => group(query.data?.usedBy ?? []), [query.data])

  if (query.isSuccess && referrers.length === 0) return null

  return (
    <SideCard title="Used by" className="gap-2">
      {query.isPending ? (
        <LoadingState label="Loading references" rows={2} />
      ) : query.isError ? (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          className="px-3 py-6"
        />
      ) : (
        <>
          <ul className="flex flex-col gap-2">
            {referrers.map((referrer) => (
              <li key={`${referrer.key}@${referrer.locale}`} className="flex min-w-0 flex-col">
                <span className="flex min-w-0 items-center gap-1.5">
                  <Link
                    to={documentPath(slug, referrer.key)}
                    // The referrer's own locale, and the folder it lives in:
                    // following this is opening that document where it is,
                    // rather than landing on it with the tree folded shut.
                    search={(current) => ({
                      ...current,
                      locale: referrer.locale,
                      prefix: folderOf(referrer.key),
                    })}
                    className="truncate text-sm hover:underline"
                  >
                    {referrer.key}
                  </Link>
                  {/* Only where it differs: a badge on every row saying the
                      locale you are already in is noise. */}
                  {referrer.locale === locale ? null : (
                    <Badge variant="outline">{referrer.locale}</Badge>
                  )}
                </span>
                {referrer.paths.map((path) => (
                  <span
                    key={path}
                    className="truncate pl-2 font-mono text-xs text-muted-foreground"
                  >
                    {path}
                  </span>
                ))}
              </li>
            ))}
          </ul>
          {/* Places, because that is what the rows are: ten documents can hold
              thirteen more slots between them. */}
          {more > 0 ? (
            <p className="text-xs text-muted-foreground">and {more} more places</p>
          ) : null}
        </>
      )}
    </SideCard>
  )
}
