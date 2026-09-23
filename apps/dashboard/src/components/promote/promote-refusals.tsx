import { Link } from '@tanstack/react-router'
import { errorMessage, isApiError } from '@/api/errors'
import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import { folderOf } from '@/lib/key'
import { documentPath } from '@/lib/tree'
import { copy } from '@/lib/copy'

interface PromoteRefusalsProps {
  slug: string
  /** The target, named by every sentence here (§9.10). */
  to: string
  /** What refused the run, or `null` while nothing has. */
  error: unknown
  /** Re-runs the comparison and re-applies what survived it (§9.6). */
  onCompareAgain: () => void
  /** Drops the named keys from the selection, whatever locale they are in. */
  onDeselect: (keys: string[]) => void
  onRetry: () => void
}

/**
 * Where a refused promotion is answered (§9.6).
 *
 * The page banner carries what is about the *call* — a stale base, a deletion
 * something still points at, a folder policy, a 429. What is about one entry
 * goes on the row it is about, which is the table's business and not this
 * component's: a sentence about `landing/spring` in a banner over a table with
 * `landing/spring` in it is a sentence in the wrong place.
 *
 * Nothing here retries by itself. Every one of these refusals means the
 * selection or the report is wrong, and a retry that sent the same entries
 * against the same moved heads would simply be refused again — so each banner
 * offers the thing that actually changes the answer.
 */
export function PromoteRefusals({
  slug,
  to,
  error,
  onCompareAgain,
  onDeselect,
  onRetry,
}: PromoteRefusalsProps) {
  if (error === null || error === undefined) return null

  if (!isApiError(error)) {
    return <Wrapper>{<Banner tone="error">{copy.somethingWentWrong}</Banner>}</Wrapper>
  }

  // The target moved under the bases the compare handed out. The rows that
  // moved are marked in the table; what belongs here is the way out of it.
  if (error.code === 'base_mismatch') {
    return (
      <Wrapper>
        <Banner
          tone="error"
          title={copy.promote.changedSinceCompared(to)}
          action={
            <Button type="button" variant="outline" size="sm" onClick={onCompareAgain}>
              {copy.promote.compareAgain}
            </Button>
          }
        >
          {error.message}
        </Banner>
      </Wrapper>
    )
  }

  // A deletion that live content in the target still points at. Each referrer
  // is a link rather than a key, because the fix is to go and edit it.
  if (error.code === 'in_use') {
    return (
      <Wrapper>
        <Banner tone="error" title={copy.promote.stillInUse(to)}>
          <ul className="mt-1 list-disc pl-5 font-mono text-xs">
            {error.usedBy.map((use) => {
              const name = use.locale ? `${use.key} (${use.locale})` : use.key
              return (
                <li key={name}>
                  <Link
                    to={documentPath(slug, use.key)}
                    search={(current) => ({
                      ...current,
                      env: to,
                      ...(use.locale ? { locale: use.locale } : {}),
                      prefix: folderOf(use.key),
                    })}
                    target="_blank"
                    rel="noopener"
                    className="underline underline-offset-4"
                  >
                    {name}
                  </Link>
                </li>
              )
            })}
          </ul>
          <span className="mt-2 block font-sans">{copy.promote.inUseHelp}</span>
        </Banner>
      </Wrapper>
    )
  }

  // Folder policy, keyed by document key (`ForbiddenBatch`). The keys are what
  // the person has to act on, so they are listed with their reasons rather
  // than counted.
  if (error.code === 'batch_forbidden') {
    const refused = Object.entries(error.fields)
    return (
      <Wrapper>
        <Banner
          tone="error"
          title={copy.promote.forbiddenFolders(refused.length)}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onDeselect(refused.map(([key]) => key))}
            >
              {copy.promote.deselectThem}
            </Button>
          }
        >
          <ul className="mt-1 flex flex-col gap-1">
            {refused.map(([key, reason]) => (
              <li key={key}>
                <span className="font-mono text-xs break-all">{key}</span>
                <span className="mt-0.5 block text-xs">{reason}</span>
              </li>
            ))}
          </ul>
        </Banner>
      </Wrapper>
    )
  }

  if (error.status === 429) {
    return (
      <Wrapper>
        <Banner
          tone="error"
          action={
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              {copy.promote.retry}
            </Button>
          }
        >
          {copy.promote.tooManyPromotions}
        </Banner>
      </Wrapper>
    )
  }

  // A 422's per-entry sentences are on their rows. What is left for the banner
  // is `_form`, anything else the API keyed by something that is not an entry,
  // and — above all — the fact that none of it was applied.
  const orphans = Object.entries(error.fields).filter(([path]) => !path.startsWith('entries.'))
  return (
    <Wrapper>
      <Banner tone="error">
        {orphans.length > 0 ? (
          <span className="block">{orphans.map(([, message]) => message).join(' ')}</span>
        ) : error.hasFieldErrors ? null : (
          <span className="block">{errorMessage(error)}</span>
        )}
        {/* Said out loud, because the table behind this banner still shows a
            selection and every row of it is unchanged in the target. */}
        <span className="mt-1 block font-medium">{copy.promote.nothingWasPromoted}</span>
      </Banner>
    </Wrapper>
  )
}

function Wrapper({ children }: { children: React.ReactNode }) {
  return <div data-testid="promote-refusal">{children}</div>
}
