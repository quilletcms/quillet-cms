import type { Direction, LocaleEntry } from './catalogue'

/** One locale as a client sees it — the catalogue entry, and nothing internal. */
export type LocaleView = {
  tag: string
  name: string
  nativeName: string
  direction: Direction
}

/** What `GET /locales` answers: an object rather than a bare array, so it can grow a field. */
export type LocaleCatalogue = { items: LocaleView[] }

export function toLocaleView(entry: LocaleEntry): LocaleView {
  return {
    tag: entry.tag,
    name: entry.name,
    nativeName: entry.nativeName,
    direction: entry.direction,
  }
}
