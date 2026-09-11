import type { ApiParamOptions } from '@nestjs/swagger'
import { SLUG_PATTERN_SOURCE } from '../common/slug'

/**
 * Every path parameter the API has, described once.
 *
 * Once, because the same `{project}` appears in seventeen paths and a
 * description written seventeen times is a description that disagrees with
 * itself by the third release.
 */
export const PATH_PARAMETERS = {
  project: {
    name: 'project',
    required: true,
    description: 'The project’s slug, as it was created — never its id.',
    schema: { type: 'string', pattern: SLUG_PATTERN_SOURCE, example: 'marketing-site' },
  },
  env: {
    name: 'env',
    required: true,
    description: 'The environment’s key within the project.',
    schema: { type: 'string', pattern: SLUG_PATTERN_SOURCE, example: 'main' },
  },
  /**
   * The wildcard.
   *
   * A document key *is* a path — `docs/guides/intro` is one key, not three
   * segments — so this single parameter holds the slashes rather than the route
   * splitting on them. `style: simple` with `allowReserved` says exactly that:
   * substitute the value as written, reserved characters and all, instead of
   * percent-encoding the separators into `docs%2Fguides%2Fintro`, which no
   * route here matches.
   */
  key: {
    name: 'key',
    required: true,
    description:
      'The document key: a slash-separated path, substituted into the URL as ' +
      'written. Lowercase letters, digits, hyphens and underscores per segment.',
    style: 'simple',
    allowReserved: true,
    schema: { type: 'string', example: 'docs/guides/intro' },
  },
  name: {
    name: 'name',
    required: true,
    description: 'A schema’s name — the segment after `_schemas/`, never the whole key.',
    schema: { type: 'string', pattern: SLUG_PATTERN_SOURCE, example: 'hero' },
  },
  userId: {
    name: 'userId',
    required: true,
    description: 'The member’s user id, as `GET /members` reports it.',
    schema: { type: 'string', example: '66f1c0b8a1b2c3d4e5f60718' },
  },
  keyId: {
    name: 'keyId',
    required: true,
    description:
      'The API key’s public `keyId` — the half of the credential that is safe to ' +
      'store and to name in a URL, not the database `id`.',
    schema: { type: 'string', pattern: '^qk_', example: 'qk_9f2cA1b3D4e5F6g7' },
  },
} as const satisfies Record<string, ApiParamOptions>

export type PathParameterName = keyof typeof PATH_PARAMETERS
