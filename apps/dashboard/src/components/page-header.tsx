import type { ReactNode, Ref } from 'react'

interface PageHeaderProps {
  /** The page's one `h1`. */
  title: string
  /** A short state drawn beside the title, such as who may read what the page is about. */
  badge?: ReactNode
  /** One line of muted explanation under the title. */
  description?: ReactNode
  /** The page's actions, the primary one last. */
  actions?: ReactNode
  /**
   * Whether something on the page hands focus to the heading — the content
   * index does, when the banner above it is dismissed and takes its button
   * away. Only then is the heading focusable, and only by script: a heading
   * every page made focusable would take focus on any click, for nothing.
   */
  focusable?: boolean
  /** The heading, for the page that moves focus to it. */
  headingRef?: Ref<HTMLHeadingElement>
}

/**
 * How every index page starts (spec §3.5): what the page is, one line on what
 * it is for, and what can be done from it.
 *
 * The page names itself here rather than in a bar above it, because an index
 * page has no actions that must stay in reach while it scrolls — those are the
 * editor's and the builder's, and they get the page bar (§3.4). The actions
 * sit on the right with the primary one last, where the eye ends the row.
 * From 640 px they keep their place however long the explanation is: the row
 * does not wrap, the text column shrinks and wraps its own lines, and the
 * actions do not shrink. Only on a phone do they drop under the title.
 *
 * Nothing about spacing below: the page decides what follows the header, and
 * a gap from its own layout keeps one rule in one place.
 */
export function PageHeader({
  title,
  badge,
  description,
  actions,
  focusable = false,
  headingRef,
}: PageHeaderProps) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 sm:flex-nowrap">
      <div className="min-w-0">
        {badge ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Heading title={title} focusable={focusable} headingRef={headingRef} />
            {badge}
          </div>
        ) : (
          <Heading title={title} focusable={focusable} headingRef={headingRef} />
        )}
        {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  )
}

function Heading({
  title,
  focusable,
  headingRef,
}: Pick<PageHeaderProps, 'title' | 'focusable' | 'headingRef'>) {
  return (
    <h1
      ref={headingRef}
      tabIndex={focusable ? -1 : undefined}
      className="text-2xl font-semibold tracking-tight outline-none"
    >
      {title}
    </h1>
  )
}
