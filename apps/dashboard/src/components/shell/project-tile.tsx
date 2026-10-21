import { cn } from 'cn'
import { initials } from '@/lib/initials'

/**
 * A project's initials on a muted tile, in place of the picture a project does
 * not have.
 *
 * One component for the header's project switcher and the projects list's
 * cards, so a project is the same mark in both at two sizes and somebody who
 * picked it out of the list finds it again in the corner. The caller gives the
 * size, the corner and the type size. Hidden from screen readers: the name is
 * always beside it, and "A M, Acme Marketing" says it twice.
 */
export function ProjectTile({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'grid shrink-0 place-items-center bg-muted font-semibold text-on-muted',
        className,
      )}
    >
      {initials(name)}
    </span>
  )
}
