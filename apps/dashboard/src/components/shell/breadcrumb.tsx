import { Link, type LinkProps } from '@tanstack/react-router'
import { cn } from 'cn'

export interface Crumb {
  label: string
  /**
   * Where the crumb leads, as `Link` props. Plain data on purpose: a route
   * hands its crumbs to the shell through state, so anything that cannot
   * survive being serialised does not belong here.
   */
  link?: LinkProps
}

/**
 * Where you are, as the path that got you here (spec §9.2).
 *
 * The last crumb is never a link — it is the page being looked at, and a link
 * to the current page is a promise of somewhere to go that is not kept. It
 * carries `aria-current="page"` instead, which is how a screen reader says the
 * same thing.
 */
export function Breadcrumb({ items, className }: { items: Crumb[]; className?: string }) {
  return (
    <nav aria-label="Breadcrumb" className={cn('min-w-0', className)}>
      <ol className="flex min-w-0 items-center gap-1.5 text-sm">
        {items.map((item, index) => {
          const last = index === items.length - 1
          return (
            <li
              key={`${index}-${item.label}`}
              // The earlier crumbs give way first: they shrink four times as
              // fast as the last, which is the page being looked at and the
              // one crumb worth keeping readable when the row is short.
              className={cn('flex min-w-0 items-center gap-1.5', last ? 'shrink' : 'shrink-[4]')}
            >
              {index > 0 ? (
                <span aria-hidden="true" className="text-muted-foreground">
                  /
                </span>
              ) : null}
              {item.link && !last ? (
                <Link
                  {...item.link}
                  className="truncate rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {item.label}
                </Link>
              ) : (
                <span aria-current={last ? 'page' : undefined} className="truncate">
                  {item.label}
                </span>
              )}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
