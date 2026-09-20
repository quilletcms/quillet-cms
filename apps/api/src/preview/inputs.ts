import { z } from 'zod'

/** The heading on every 422 from the mint route (§5). */
export const COULD_NOT_OPEN = 'Could not open the preview.'

/**
 * The 404 when the environment holds no such `(key, locale)` (§5).
 *
 * Re-exported from the content routes' own rather than written again, so the
 * management API cannot end up with two spellings of the same refusal.
 */
export { NO_SUCH_DOCUMENT } from '../documents/inputs'

/**
 * The 403 an API key gets (§5, §8).
 *
 * "or use a personal token" is load-bearing: a personal access token is a
 * *person's* credential and authenticates as a user actor, so the CLI has a
 * way to mint one. What is refused is a machine credential minting a token
 * that opens unpublished work.
 */
export const NEEDS_A_PERSON = 'This needs a person: sign in or use a personal token.'

/** The `_form` sentence when the environment has no preview URL (§5). */
export const NO_PREVIEW_URL = 'Set a website preview URL for this environment first.'

/**
 * Thirty a minute per person (§5).
 *
 * Enough that an editor flicking between twenty pages never meets it, and low
 * enough that a stuck button cannot turn one session into a supply of tokens
 * for every document in an environment.
 */
export const PREVIEW_MINTS_PER_MINUTE = 30

export const mintPreviewTokenSchema = z.strictObject({
  key: z
    .string('Enter a key.')
    .meta({ description: 'The document to open, exactly as the editor addresses it.' }),
  locale: z
    .string()
    .optional()
    .meta({ description: 'The locale to open. Defaults to the project’s default.' }),
})
