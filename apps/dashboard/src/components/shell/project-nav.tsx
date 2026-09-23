import { Link } from '@tanstack/react-router'
import { ArrowRightLeft, Boxes, FileText, Image, Settings } from 'lucide-react'
import type { components } from '@/api/schema'

type EnvironmentView = components['schemas']['EnvironmentView']

/** What one section looks like, whichever one is being looked at. */
const SECTION =
  'flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-foreground/70 outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=page]:bg-muted aria-[current=page]:font-medium aria-[current=page]:text-foreground'

/**
 * The five things a project is: its content, the files that content embeds,
 * the components it is built from, moving that content between the project's
 * copies of itself, and everything about the project that is none of those
 * (spec §9.1).
 *
 * In the sidebar rather than the top bar because it is where you *are*, not
 * what you can do about it: the top bar is the breadcrumb and the open
 * document's actions, and a section switcher there would be the first thing
 * competing with Save for the same corner.
 *
 * `?env=` is carried on every link, and only when it is worth carrying: the
 * default environment is what a bare address resolves to anyway, so spelling it
 * out would grow a query parameter onto every URL in the dashboard for nothing.
 * Anything else has to be carried or a click here would quietly move somebody
 * from staging back to main.
 *
 * Content matches on the prefix and the others do not have to: `/content` is
 * the parent of every open document, so it stays current while one is open,
 * and none of `/media`, `/components` or `/settings` is a prefix of another
 * section. One `aria-current` at a time, which is the whole contract of a
 * navigation (spec §9.4).
 */
export function ProjectNav({ slug, env }: { slug: string; env: EnvironmentView }) {
  const params = { project: slug }
  const search = { env: env.isDefault ? undefined : env.key }

  return (
    <nav aria-label="Project sections">
      <ul className="flex flex-col gap-0.5">
        <li>
          <Link to="/p/$project/content" params={params} search={search} className={SECTION}>
            <FileText aria-hidden="true" className="size-4 shrink-0" />
            Content
          </Link>
        </li>
        <li>
          <Link to="/p/$project/media" params={params} search={search} className={SECTION}>
            <Image aria-hidden="true" className="size-4 shrink-0" />
            Media
          </Link>
        </li>
        <li>
          <Link to="/p/$project/components" params={params} search={search} className={SECTION}>
            <Boxes aria-hidden="true" className="size-4 shrink-0" />
            Components
          </Link>
        </li>
        <li>
          <Link to="/p/$project/promote" params={params} search={search} className={SECTION}>
            <ArrowRightLeft aria-hidden="true" className="size-4 shrink-0" />
            Promote
          </Link>
        </li>
        <li>
          <Link to="/p/$project/settings" params={params} search={search} className={SECTION}>
            <Settings aria-hidden="true" className="size-4 shrink-0" />
            Settings
          </Link>
        </li>
      </ul>
    </nav>
  )
}
