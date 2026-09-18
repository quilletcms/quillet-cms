import { useAssetReferences, type AssetView } from '@/api/hooks/assets'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { group } from './asset-used-by'

type Visibility = AssetView['visibility']

/**
 * What each direction costs, said before it is paid.
 *
 * The public→private half is the warning the details form already carried
 * inline, kept word for word in substance: the origin stops answering at once
 * and nothing this API does can recall a copy a CDN edge or a browser already
 * holds. The other direction is the one nobody warns about — a file made
 * public is public to whoever finds the link, and making it private again does
 * not un-cache what was served in between.
 */
const CONSEQUENCE: Record<Visibility, string> = {
  private:
    'Links already handed out stop working straight away, but cached copies — in a CDN, or in ' +
    'someone’s browser — may stay readable for up to a year.',
  public:
    'Anyone with the link will be able to open it, and caches may keep a copy after it is made ' +
    'private again.',
}

interface VisibilityConfirmProps {
  slug: string
  asset: AssetView
  /** The visibility being moved to, which is what the question is about. */
  to: Visibility
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => Promise<void>
}

/**
 * A visibility change touches every document that shows the file, in every
 * environment of the project — the list is the same one the delete guard
 * reads, shown before the change rather than after a refusal (spec §1).
 *
 * The count is asked for only while the dialog is open, and the confirm waits
 * for it: a person pressing "Make private" over the word "Checking…" is being
 * asked to decide without the thing they opened the dialog to see.
 */
export function VisibilityConfirm({
  slug,
  asset,
  to,
  open,
  onOpenChange,
  onConfirm,
}: VisibilityConfirmProps) {
  const references = useAssetReferences(slug, asset.id, { enabled: open })
  const grouped = references.data ? group(references.data.usedBy) : null
  const environments = grouped ? new Set(grouped.referrers.map((row) => row.env)).size : 0
  const documents = grouped ? grouped.referrers.length : 0
  // `group()` stops after fifty *places*, so past that both numbers are floors:
  // the places it did not read may be in documents and environments this list
  // never names. "At least" is the honest word for a count that is one.
  const capped = grouped !== null && grouped.more > 0

  function used(): string {
    if (documents === 0) return 'Not used by any document.'
    const docs = `${documents} document${documents === 1 ? '' : 's'}`
    const envs = `${environments} environment${environments === 1 ? '' : 's'}`
    return `Used by ${capped ? 'at least ' : ''}${docs}, in ${capped ? 'at least ' : ''}${envs}:`
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Make this file ${to}?`}
      target={asset.name}
      confirmLabel={`Make ${to}`}
      destructive={to === 'private'}
      confirmDisabled={references.isPending}
      onConfirm={onConfirm}
      description={
        <>
          {/* `span`s with `block`/`list-item`, never `ul`/`div`: the whole
              description is rendered inside `DialogDescription`'s `<p>`, and a
              block element in there is invalid markup the browser un-nests. */}
          <span className="block">
            {references.isPending
              ? 'Checking where this file is used…'
              : references.isError
                ? 'Could not check where this file is used.'
                : used()}
          </span>
          {grouped && grouped.referrers.length > 0 ? (
            <span role="list" className="mt-1 block">
              {grouped.referrers.map((referrer) => (
                <span
                  role="listitem"
                  key={`${referrer.env}|${referrer.key}|${referrer.locale}`}
                  className="list-item font-mono text-xs"
                >
                  {`${referrer.env} · ${referrer.key} · ${referrer.locale}`}
                </span>
              ))}
              {/* Places, because that is what was counted — the same sentence
                  the Used by panel shows for the same cap, and the reason the
                  sentence above says "at least". */}
              {capped ? (
                <span className="block text-muted-foreground">
                  {`and ${grouped.more} more place${grouped.more === 1 ? '' : 's'}`}
                </span>
              ) : null}
            </span>
          ) : null}
          <span className="mt-1 block">
            This applies everywhere the file is used, in every environment.
          </span>
          <span className="mt-1 block">{CONSEQUENCE[to]}</span>
        </>
      }
    />
  )
}
