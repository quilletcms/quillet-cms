import { ChevronDown, Download } from 'lucide-react'
import { errorMessage } from '@/api/errors'
import { useDownloadTypes } from '@/api/hooks/schemas'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

interface DownloadTypesButtonProps {
  slug: string
  env: string
  /** Where a failure goes: the page's banner, not a toast (spec §9.2). */
  onFailure: (message: string | null) => void
}

/**
 * The environment's schemas as a `.d.ts`, for the site that reads the content.
 *
 * A menu rather than two buttons because there is one thing being asked for in
 * two versions, and a row of similarly-named buttons makes somebody read both
 * to find out which one they want. Published first: it is what a build against
 * delivery should be typed by, and the drafts are what a site being developed
 * against unpublished content needs.
 *
 * The download is a fetch and a blob — the route is behind the session cookie
 * and answers `text/plain` — so a failure is an ordinary API error with a
 * sentence in it, and it goes where the page shows its failures rather than
 * being saved to disk as a file full of JSON.
 */
export function DownloadTypesButton({ slug, env, onFailure }: DownloadTypesButtonProps) {
  const download = useDownloadTypes()

  const start = (draft: boolean) => {
    onFailure(null)
    download.mutate({ slug, env, draft }, { onError: (error) => onFailure(errorMessage(error)) })
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" disabled={download.isPending}>
          <Download aria-hidden="true" />
          Download types
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => start(false)}>Download published types</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => start(true)}>Download draft types</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
