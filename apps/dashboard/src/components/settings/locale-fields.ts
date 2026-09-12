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

/**
 * The API's `locales.3` under the one input this form has for locales.
 *
 * `useApiForm` would file `locales.3` as a nested path, which the `Field`
 * drawing the picker never reads. The first message wins, as in `zodToFields`.
 */
export function underLocales(fields: Record<string, string>): Record<string, string> {
  const placed: Record<string, string> = {}
  for (const [path, message] of Object.entries(fields)) {
    const key = /^locales\.\d+$/.test(path) ? 'locales' : path
    placed[key] ??= message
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
