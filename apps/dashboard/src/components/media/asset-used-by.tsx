import { useId, useMemo } from 'react'
import { Link } from '@tanstack/react-router'
import { useAssetReferences, type AssetUse, type AssetView } from '@/api/hooks/assets'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
import { folderOf } from '@/lib/key'
import { documentPath } from '@/lib/tree'

/** As many places as the panel lists before it starts counting (spec §9.3). */
const MAX_PLACES = 50

interface Referrer {
  env: string
  key: string
  locale: string
  paths: string[]
}

/** Grouped by document — env, key and locale — with the paths under each. */
export function group(usedBy: AssetUse[]): { referrers: Referrer[]; more: number } {
  const byDocument = new Map<string, Referrer>()
  let shown = 0
  for (const use of usedBy) {
    if (shown >= MAX_PLACES) break
    const id = `${use.env}|${use.key}|${use.locale}`
    const held = byDocument.get(id)
    if (held) held.paths.push(use.path)
    else byDocument.set(id, { env: use.env, key: use.key, locale: use.locale, paths: [use.path] })
    shown += 1
  }
  return { referrers: [...byDocument.values()], more: usedBy.length - shown }
}

interface AssetUsedByProps {
  slug: string
  asset: AssetView
  /** The project's default environment, which a link never spells out. */
  defaultEnv: string
}

/**
 * Every document, in every environment, that embeds this file (spec §9.3) —
 * the one question the Media page can answer that the editor cannot, and the
 * reason a delete is refused. `env` is on every row because the referrers of
 * a file live in more than one environment, and a key alone would send
 * somebody to the wrong copy.
 *
 * Four states, and the failure is one of them: "could not check" is not "not
 * used by anything", and a panel that showed the second for the first would
 * offer a delete the API is about to refuse.
 */
export function AssetUsedBy({ slug, asset, defaultEnv }: AssetUsedByProps) {
  const headingId = useId()
  const query = useAssetReferences(slug, asset.id)
  const { referrers, more } = useMemo(() => group(query.data?.usedBy ?? []), [query.data])

  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-2">
      <h3 id={headingId} className="font-heading text-sm font-medium">
        Used by
      </h3>
      {query.isPending ? (
        <LoadingState label="Checking where this file is used…" rows={2} />
      ) : query.isError ? (
        <div className="flex flex-col items-start gap-2">
          <p role="alert" className="text-sm">
            Could not check where this file is used.
          </p>
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            Retry
          </Button>
        </div>
      ) : referrers.length === 0 ? (
        <p className="text-xs text-muted-foreground">Not used by any document.</p>
      ) : (
        <>
          <ul className="flex flex-col gap-2">
            {referrers.map((referrer) => (
              <li
                key={`${referrer.env}|${referrer.key}|${referrer.locale}`}
                className="flex min-w-0 flex-col"
              >
                <Link
                  to={documentPath(slug, referrer.key)}
                  // The referrer's own environment, locale and folder: following
                  // this is opening that document where it actually is. The
                  // default environment is left unspelled, as every other link
                  // in the dashboard leaves it — `undefined` takes `?env=` off
                  // rather than writing the name the route would have assumed.
                  search={(current) => ({
                    ...current,
                    // The sheet this link is inside is opened by the Media
                    // page's `?asset=`, and the file it names has nothing to
                    // do with the document being opened — so it is dropped on
                    // the way out rather than trailed into the editor's
                    // address, where the next link would carry it further.
                    asset: undefined,
                    env: referrer.env === defaultEnv ? undefined : referrer.env,
                    locale: referrer.locale,
                    prefix: folderOf(referrer.key),
                  })}
                  className="truncate text-sm hover:underline"
                >
                  {`${referrer.env} · ${referrer.key} · ${referrer.locale}`}
                </Link>
                {/* A Markdown body is one string and its reference's path is
                    the body itself, which the API reports as `''`: an empty
                    monospace line under the document's name is furniture. */}
                {referrer.paths.filter(Boolean).map((path) => (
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
          {/* Places, because that is what was counted: fifty rows can be fewer
              than fifty documents, and ten more places may be one more page. */}
          {more > 0 ? <p className="text-xs text-muted-foreground">and {more} more</p> : null}
        </>
      )}
    </section>
  )
}
