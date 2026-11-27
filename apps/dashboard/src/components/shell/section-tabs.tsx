import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowRightLeft, Boxes, Database, FileText, Image, Settings } from 'lucide-react'
import type { components } from '@/api/schema'

type EnvironmentView = components['schemas']['EnvironmentView']

/**
 * What one section looks like, whichever one is being looked at.
 *
 * The underline is drawn by `aria-current` itself, the attribute a screen
 * reader announces, so what a sighted person sees as the current section and
 * what anybody else hears cannot disagree. It is the one place outside a
 * button and a checkbox that the action colour goes (spec §4).
 */
const TAB =
  'group flex shrink-0 items-center gap-2 whitespace-nowrap rounded-t-md border-b-2 border-transparent px-3 pt-2 pb-2.5 text-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=page]:border-action aria-[current=page]:font-medium aria-[current=page]:text-foreground'

/**
 * A section's name, which on a phone only the current one keeps on screen.
 *
 * Six names and the panel's button do not fit in 390 px, and a row that
 * scrolls sideways hides the sections it scrolled away — Settings was off the
 * edge with nothing saying it was there. The icons fit, so below `sm` the
 * others are an icon each and still called what they are called by anything
 * that reads names (`sr-only`, not gone).
 */
const LABEL = 'max-sm:sr-only max-sm:group-aria-[current=page]:not-sr-only'

interface SectionTabsProps {
  slug: string
  env: EnvironmentView
  /**
   * Drawn before the first tab: the button that opens the panel in a narrow
   * window (spec §3.6). A slot rather than the button itself, because the
   * panel is the shell's business and the sections are not.
   */
  start?: ReactNode
}

/**
 * The six things a project is: its content, the data lakes that gather its
 * copies for a site to load at once, the files that content embeds, the
 * components it is built from, moving that content between the project's
 * copies of itself, and everything about the project that is none of those
 * (spec §9.1).
 *
 * Data lakes sits directly after Content rather than where the lakes spec
 * first put it, between Content and Components (data lakes spec §16.12): a
 * lake is made of copies, so it goes beside them, and Media is in between.
 *
 * A row of tabs under the header rather than a list in a sidebar (spec §3.2):
 * a sidebar there whether or not a section had anything to put in it cost
 * every page 280 px, and a section like Components has nothing to navigate by.
 * The row scrolls on its own when it does not fit, so a narrow window loses
 * the end of the row rather than gaining a sideways scroll on the whole page.
 *
 * `?env=` is carried on every link, and only when it is worth carrying: the
 * default environment is what a bare address resolves to anyway, so spelling it
 * out would grow a query parameter onto every URL in the dashboard for nothing.
 * Anything else has to be carried or a click here would quietly move somebody
 * from staging back to main.
 *
 * Content matches on the prefix and the others do not have to: `/content` is
 * the parent of every open document, so it stays current while one is open —
 * as `/lakes` is of every open lake — and none of `/lakes`, `/media`,
 * `/components` or `/settings` is a prefix of another section. One
 * `aria-current` at a time, which is the whole contract of a navigation
 * (spec §9.4).
 */
export function SectionTabs({ slug, env, start }: SectionTabsProps) {
  const params = { project: slug }
  const search = { env: env.isDefault ? undefined : env.key }

  return (
    <div className="flex min-w-0 items-end gap-1 border-b bg-background px-4">
      {start}
      <nav aria-label="Project sections" className="min-w-0 self-stretch overflow-x-auto">
        <ul className="flex h-full items-end gap-1">
          <li>
            <Link to="/p/$project/content" params={params} search={search} className={TAB}>
              <FileText aria-hidden="true" className="size-4 shrink-0" />
              <span className={LABEL}>Content</span>
            </Link>
          </li>
          <li>
            <Link to="/p/$project/lakes" params={params} search={search} className={TAB}>
              <Database aria-hidden="true" className="size-4 shrink-0" />
              <span className={LABEL}>Data lakes</span>
            </Link>
          </li>
          <li>
            <Link to="/p/$project/media" params={params} search={search} className={TAB}>
              <Image aria-hidden="true" className="size-4 shrink-0" />
              <span className={LABEL}>Media</span>
            </Link>
          </li>
          <li>
            <Link to="/p/$project/components" params={params} search={search} className={TAB}>
              <Boxes aria-hidden="true" className="size-4 shrink-0" />
              <span className={LABEL}>Components</span>
            </Link>
          </li>
          <li>
            <Link to="/p/$project/promote" params={params} search={search} className={TAB}>
              <ArrowRightLeft aria-hidden="true" className="size-4 shrink-0" />
              <span className={LABEL}>Promote</span>
            </Link>
          </li>
          <li>
            <Link to="/p/$project/settings" params={params} search={search} className={TAB}>
              <Settings aria-hidden="true" className="size-4 shrink-0" />
              <span className={LABEL}>Settings</span>
            </Link>
          </li>
        </ul>
      </nav>
    </div>
  )
}
