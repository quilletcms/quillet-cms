import { ApiError, isApiError, nameKeys } from '@/api/errors'
import type { LocaleView } from '@/api/hooks/locales'
import type { FieldWiring } from '@/components/form/field'

/**
 * Everything the locale fields need that is not a component.
 *
 * Beside `locale-picker.tsx` rather than in it: a module that exports both a
 * component and a plain function is a module fast refresh has to reload
 * whole, which `react-refresh/only-export-components` says so about. The
 * picker's own sentences stay with the picker — a constant is exempt, and a
 * test asserting one wants it from the file that draws it.
 */

/**
 * The copy both project forms show around the locale fields.
 *
 * Here rather than in either form because there are two of them — the create
 * page and the settings panel — and the rule they state is the same rule, so a
 * sentence that drifted in one would be the same screen saying two things. The
 * API writes its own copies of the first three (and the msw double a third
 * set), which nothing in TypeScript can hold together; this at least holds the
 * dashboard's two together.
 */
export const localeCopy = {
  /** The API's own sentence for a default that is not one of the locales. */
  defaultNotListed: 'Choose one of the project locales as the default.',
  /** Nothing picked as the default yet. */
  chooseDefault: 'Choose the locale documents are written in first.',
  /** An empty locale list. */
  chooseOne: 'Choose at least one locale.',
  /** Under the Locales field on both forms. */
  localesHelp: 'Every locale this project is written in. Search the list by name or tag.',
} as const

/** A locale's English name, or its tag while the catalogue is not there to ask. */
export function localeName(tag: string, catalogue: LocaleView[] | undefined): string {
  return catalogue?.find((locale) => locale.tag === tag)?.name ?? tag
}

/**
 * The accessibility wiring out of what a `Field` hands its control.
 *
 * `Field` passes react-hook-form's own props and the four attributes the
 * layout computed in one object, and the picker wants only the second half:
 * it holds the value itself and puts the wiring on the search box. Picked out
 * by name rather than by destructuring the rest away, so a prop
 * react-hook-form adds later never lands on that box by accident.
 */
export function wiringOf(field: FieldWiring): FieldWiring {
  return {
    id: field.id,
    'aria-describedby': field['aria-describedby'],
    'aria-invalid': field['aria-invalid'],
    'data-invalid': field['data-invalid'],
  }
}

/** `locales.3` and nothing else: the position the API keyed a refusal by. */
const BY_POSITION = /^locales\.(\d+)$/

/**
 * The API's `locales.3` under the one input this form has for locales.
 *
 * `useApiForm` would file `locales.3` as a nested path, which the `Field`
 * drawing the picker never reads — so every such message moves onto `locales`,
 * where the picker is.
 *
 * Moving them there loses what the index was saying, and the index was the
 * whole naming: the API's sentence is "Choose a locale from the list." for
 * every offending position, and one of those under a field of chips that all
 * look fine says nothing anybody can act on. So the tags come back into it,
 * resolved through the list that was sent — which is why this is a closure
 * over that list rather than a plain rewriter. Every position is named, not
 * just the first: the API reports them all at once so that a form with three
 * stale chips is told three things rather than one per round trip.
 *
 * Grouped by sentence rather than assuming there is only one, so a future
 * refusal that says something else about a position is not folded into this
 * one. Positions the list has no tag for keep the bare sentence — a body that
 * disagrees with the contract must not produce `undefined` in a message.
 */
export const underLocales =
  (chosen: string[]) =>
  (fields: Record<string, string>): Record<string, string> => {
    const placed: Record<string, string> = {}
    /** Each sentence about a position, and the tags it turned out to be about. */
    const byMessage = new Map<string, string[]>()
    for (const [path, message] of Object.entries(fields)) {
      const position = BY_POSITION.exec(path)
      if (!position) {
        placed[path] ??= message
        continue
      }
      const tags = byMessage.get(message) ?? []
      const tag = chosen[Number(position[1])]
      if (tag !== undefined) tags.push(tag)
      byMessage.set(message, tags)
    }
    if (byMessage.size > 0) {
      placed.locales ??= [...byMessage]
        .map(([message, tags]) =>
          tags.length === 0 ? message : `${message.replace(/\.$/, '')}: ${tags.join(', ')}.`,
        )
        .join(' ')
    }
    return placed
  }

/**
 * A 409 `in_use` as a message under Locales.
 *
 * The refusal is about one input — the list somebody just took a locale out
 * of — so it belongs under that input, not in the banner. The API's sentence
 * counts the documents; the first keys follow it so there is somewhere to go.
 * Anything that is not that refusal is rethrown as it was.
 */
export function asLocaleRefusal(err: unknown): unknown {
  if (!isApiError(err) || err.code !== 'in_use') return err
  const keys = [...new Set(err.usedBy.map((use) => use.key))]
  const message = keys.length === 0 ? err.message : `${err.message} Among them: ${nameKeys(keys)}.`
  return new ApiError(err.status, err.code, err.message, { locales: message }, err.usedBy)
}
