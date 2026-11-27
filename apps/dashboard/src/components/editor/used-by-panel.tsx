import { useId, useMemo, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { projectQuery } from '@/api/hooks/projects'
import { useReferences } from '@/api/hooks/references'
import { AddToLakeDialog } from '@/components/lakes/add-to-lake-dialog'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'
import { folderOf, lakeNameOf } from '@/lib/key'
import { lakePath } from '@/lib/lakes'
import { documentPath } from '@/lib/tree'
import { SideCard } from './side-card'
import type { components } from '@/api/schema'

type ReferenceUse = components['schemas']['ReferenceUse']

const shell = getRouteApi('/_app/p/$project')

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

/** One data lake holding the copy, under one field name. */
interface LakeUse {
  name: string
  field: string
}

/**
 * The referrers grouped by the document they are in, and how many places were
 * left out — and, when `splitLakes`, the data lakes apart from them.
 *
 * Grouped, because the same page using a component in three slots is one
 * document to go and open and three places to fix once it is open — the link
 * is per document and the paths are under it.
 *
 * A lake is one entry per lake and field: the field name is what a site reads
 * the copy as, which is the thing worth knowing about it. The cap is the
 * documents' alone — a lake holding the copy is never one of "13 more".
 */
function group(
  usedBy: ReferenceUse[],
  splitLakes: boolean,
): { referrers: Referrer[]; lakes: LakeUse[]; more: number } {
  const byDocument = new Map<string, Referrer>()
  const byLake = new Map<string, LakeUse>()
  let shown = 0
  let documents = 0
  for (const use of usedBy) {
    const lake = splitLakes ? lakeNameOf(use.key) : null
    if (lake !== null) {
      byLake.set(`${lake}\u0000${use.path}`, { name: lake, field: use.path })
      continue
    }
    documents += 1
    if (shown >= MAX_PLACES) continue
    // Keyed by locale too: a reference names none, so a document translated
    // into three locales points from all three, and each is its own link.
    const id = `${use.key}@${use.locale}`
    const held = byDocument.get(id)
    if (held) held.paths.push(use.path)
    else byDocument.set(id, { key: use.key, locale: use.locale, paths: [use.path] })
    shown += 1
  }
  return {
    referrers: [...byDocument.values()],
    lakes: [...byLake.values()],
    more: documents - shown,
  }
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
  /**
   * Whether the document is a copy, which a data lake can hold: the card is
   * then drawn whatever points here, with the lakes as a group of their own
   * and Add to data lake under them (§8.3, §16 item 11).
   */
  lakes: boolean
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
 *
 * A copy is the exception (`lakes`): it always has something to say, because
 * Add to data lake is here — and a copy nothing holds yet is exactly the one
 * somebody is about to put in a lake.
 */
export function UsedByPanel({
  slug,
  env,
  documentKey,
  locale,
  defaultLocale,
  lakes: isCopy,
}: UsedByPanelProps) {
  const query = useReferences(slug, env, documentKey, defaultLocale)
  const { referrers, lakes, more } = useMemo(
    () => group(query.data?.usedBy ?? [], isCopy),
    [query.data, isCopy],
  )
  const lakesId = useId()
  const documentsId = useId()
  const [adding, setAdding] = useState(false)
  // The shell has loaded the project already; the dialog wants the whole of it.
  const project = useQuery({ ...projectQuery(slug), enabled: isCopy }).data
  // The `?env=` the address carries, so a lake opens in the same environment.
  const { env: urlEnv } = shell.useSearch()

  if (!isCopy && query.isSuccess && referrers.length === 0) return null

  const documentList: ReactNode = (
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
              <span key={path} className="truncate pl-2 font-mono text-xs text-muted-foreground">
                {path}
              </span>
            ))}
          </li>
        ))}
      </ul>
      {/* Places, because that is what the rows are: ten documents can hold
          thirteen more slots between them. */}
      {more > 0 ? <p className="text-xs text-muted-foreground">and {more} more places</p> : null}
    </>
  )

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
      ) : !isCopy ? (
        documentList
      ) : (
        <>
          {/* h4: under the card's own h3, so the outline nests them. */}
          <section aria-labelledby={lakesId} className="flex flex-col gap-2">
            <h4 id={lakesId} className="text-xs font-medium text-muted-foreground">
              {copy.lakes.inLakes}
            </h4>
            {lakes.length === 0 ? (
              <p className="text-sm text-muted-foreground">{copy.lakes.notInLake}</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {lakes.map((lake) => (
                  <li
                    key={`${lake.name}\u0000${lake.field}`}
                    className="flex min-w-0 items-baseline gap-1.5"
                  >
                    <Link
                      to={lakePath(slug, lake.name)}
                      search={{ env: urlEnv }}
                      className="truncate text-sm hover:underline"
                    >
                      {lake.name}
                    </Link>
                    <span className="truncate font-mono text-xs text-muted-foreground">
                      {copy.lakes.asField(lake.field)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-fit"
              // The dialog needs the whole project, so the button waits for
              // it. The shell has normally loaded it already; a click before
              // then would open nothing.
              disabled={project === undefined}
              onClick={() => setAdding(true)}
            >
              {copy.lakes.addToLake}
            </Button>
          </section>
          {referrers.length === 0 ? null : (
            <section aria-labelledby={documentsId} className="flex flex-col gap-2">
              <h4 id={documentsId} className="text-xs font-medium text-muted-foreground">
                {copy.lakes.inDocuments}
              </h4>
              {documentList}
            </section>
          )}
        </>
      )}
      {isCopy && project ? (
        <AddToLakeDialog
          project={project}
          env={env}
          urlEnv={urlEnv}
          copyKey={documentKey}
          open={adding}
          onOpenChange={setAdding}
        />
      ) : null}
    </SideCard>
  )
}
