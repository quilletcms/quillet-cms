/**
 * Which section is the one being looked at, and never a section that merely
 * contains it.
 *
 * `exact` matters in these lists and nowhere else in the dashboard:
 * `/settings` is a prefix of `/settings/keys`, so without it the router marks
 * Project active on every one of those screens — two `aria-current="page"` in
 * one navigation, and two lifted rows to go with them.
 */
export const EXACT_SECTION = { exact: true } as const

/**
 * What one section looks like in a panel's list: a quiet row, and the one
 * being looked at lifted off the panel as a card — the mark Media's folder
 * list uses for where you are (spec §3.3).
 *
 * Shared by every list of sections drawn in a panel — a project's settings,
 * the Account page's — so the two never drift apart.
 */
export const SECTION_LINK =
  'block rounded-md px-2.5 py-2 text-sm text-foreground/80 outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=page]:bg-background aria-[current=page]:font-medium aria-[current=page]:text-foreground aria-[current=page]:shadow-sm aria-[current=page]:ring-1 aria-[current=page]:ring-foreground/10'
