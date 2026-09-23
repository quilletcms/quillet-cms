/**
 * Everything the environments field needs that is not a component.
 *
 * Beside `environment-picker.tsx` for the reason `locale-fields.ts` sits beside
 * its picker: a module exporting both a component and a plain function is one
 * fast refresh has to reload whole.
 */

import { z } from 'zod'

/**
 * The environment a project is created with unless its creator says otherwise.
 *
 * Named here because two things need it — the form's initial value and the
 * test that says what the form starts with — and because it is the dashboard's
 * copy of an API constant. If they ever disagree the API wins: it is the one
 * that writes the row.
 *
 * A key and nothing else. The form never sends a display name, because the API
 * derives one from the key by the same rule for every environment, and a form
 * that sent `Prod` for `prod` would be handing the server its own default back
 * as though somebody had decided it.
 */
export const DEFAULT_ENVIRONMENT_KEY = 'prod'

/**
 * Keys the delivery API has taken for itself, and the sentence it refuses them
 * with. The API enforces this; saying it here only saves a round trip.
 */
export const RESERVED_ENVIRONMENT_KEYS: readonly string[] = ['assets']

/**
 * The API's own grammar for a key, and the API's own sentence about it.
 *
 * A copy, unavoidably: the rule lives in `apps/api/src/common/slug.ts` and
 * there is no shared package between the two halves. Copied as the same
 * expression and the same words so that being told twice is not being told two
 * different things — and the API is still the authority, because a key that
 * slips past this is refused by the request rather than stored.
 */
export const ENVIRONMENT_KEY_PATTERN = /^[a-z0-9][a-z0-9-]*$/

export const environmentCopy = {
  chooseOne: 'Choose at least one environment.',
  /** The API's own sentence for a default that is not one of the environments. */
  defaultNotListed: 'Choose one of the project environments as the default.',
  duplicate: 'This project already has an environment with that key.',
  badKey: 'Use lowercase letters, numbers and hyphens, starting with a letter or number.',
  tooShort: 'Use at least 2 characters.',
  tooLong: 'Use at most 64 characters.',
  reserved: (key: string) => `"${key}" is reserved.`,
  environmentsHelp:
    'Each one is a separate copy of this project’s content, with its own delivery URL. ' +
    'The default is the one the dashboard opens.',
  addLabel: 'Environment key',
  addPlaceholder: 'staging',
} as const

/**
 * The two fields an environment is created with, and the only rules they are
 * held to on the way in.
 *
 * Here rather than in the dialog that submits them, because there are two of
 * those now — New environment and Clone environment (§9.8) — and "Key and Name
 * as the create form has them" has to be a fact rather than a copied
 * paragraph. The sentences are `environmentCopy`'s, so a key refused in one
 * dialog is refused with the same words in the other and in the project form
 * above them both.
 */
export const newEnvironmentSchema = z.object({
  key: z
    .string()
    .trim()
    .min(2, environmentCopy.tooShort)
    .max(64, environmentCopy.tooLong)
    .regex(ENVIRONMENT_KEY_PATTERN, environmentCopy.badKey),
  name: z.string().trim().min(1, 'Give the environment a name.'),
})

/** The Help under Key, wherever an environment is created. */
export const NEW_ENVIRONMENT_KEY_HELP =
  'Lowercase letters, numbers and hyphens; cannot be changed later.'

/**
 * The name an environment gets when nobody wrote one: the key with its first
 * letter capitalised. The API's rule, applied here only so a chip can be
 * labelled before the project exists.
 */
export function environmentNameFor(key: string): string {
  return key.charAt(0).toUpperCase() + key.slice(1)
}

/**
 * Why this key cannot be added, or `null` when it can.
 *
 * In the order the API checks them, so the first complaint is the same first
 * complaint: the grammar before the reserved list, because a key that is not a
 * key at all is the more fundamental problem.
 */
export function environmentKeyProblem(raw: string, existing: readonly string[]): string | null {
  const key = raw.trim().toLowerCase()
  if (key.length < 2) return environmentCopy.tooShort
  if (key.length > 64) return environmentCopy.tooLong
  if (!ENVIRONMENT_KEY_PATTERN.test(key)) return environmentCopy.badKey
  if (RESERVED_ENVIRONMENT_KEYS.includes(key)) return environmentCopy.reserved(key)
  if (existing.includes(key)) return environmentCopy.duplicate
  return null
}

/** A path like `environments.2.key`, and the position inside it. */
const BY_POSITION = /^environments\.(\d+)\.key$/

/**
 * The API's per-row complaints, moved onto the one field that draws the rows.
 *
 * `underLocales` does the same job for the same reason: the form has a single
 * Environments control holding a list, so a message keyed by position has
 * nowhere of its own to land — and an error shown under no field is an error
 * nobody sees. Each distinct sentence is said once and names the keys it was
 * about, which is what makes two bad rows two facts rather than two copies.
 *
 * `chosen` is the list that was actually sent, so a position can be turned
 * back into the key it was.
 */
export const underEnvironments =
  (chosen: readonly string[]) =>
  (fields: Record<string, string>): Record<string, string> => {
    const placed: Record<string, string> = {}
    const byMessage = new Map<string, string[]>()
    for (const [path, message] of Object.entries(fields)) {
      const position = BY_POSITION.exec(path)
      if (!position) {
        placed[path] ??= message
        continue
      }
      const keys = byMessage.get(message) ?? []
      const key = chosen[Number(position[1])]
      if (key !== undefined) keys.push(key)
      byMessage.set(message, keys)
    }
    if (byMessage.size > 0) {
      placed.environments ??= [...byMessage]
        .map(([message, keys]) =>
          keys.length === 0 ? message : `${message.replace(/\.$/, '')}: ${keys.join(', ')}.`,
        )
        .join(' ')
    }
    return placed
  }
