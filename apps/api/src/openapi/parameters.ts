import type { ApiParamOptions } from '@nestjs/swagger'
import { ASSET_ID_PATTERN } from '../assets/asset-id'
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
    description:
      'The project’s slug — its current one, or an old one it still answers to after a ' +
      'rename. Never its id.',
    schema: { type: 'string', pattern: SLUG_PATTERN_SOURCE, example: 'marketing-site' },
  },
  slug: {
    name: 'slug',
    required: true,
    description: 'One of the project’s `previousSlugs`.',
    schema: { type: 'string', pattern: SLUG_PATTERN_SOURCE, example: 'old-marketing-site' },
  },
  env: {
    name: 'env',
    required: true,
    description: 'The environment’s key within the project.',
    schema: { type: 'string', pattern: SLUG_PATTERN_SOURCE, example: 'prod' },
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
  /** The key is `lake`; the wire name is `name`, as the path spells it. */
  lake: {
    name: 'name',
    required: true,
    description: 'A data lake’s name — the segment after `_lakes/`, never the whole key.',
    schema: { type: 'string', example: 'checkout-errors' },
  },
  id: {
    name: 'id',
    required: true,
    description: 'The asset id: 26 lowercase base32 characters.',
    schema: {
      type: 'string',
      pattern: ASSET_ID_PATTERN.source,
      example: 'b7k2m9x4q1w8e5r3t6y2u1i8o4',
    },
  },
  importId: {
    name: 'importId',
    required: true,
    description: 'The staged import’s id, as `POST …/import` answered it.',
    schema: { type: 'string', example: '66f1c0b8a1b2c3d4e5f60718' },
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
  group: {
    name: 'group',
    required: true,
    description: 'An access group’s name, as `GET …/access` reports it.',
    schema: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,63}$', example: 'backend' },
  },
  /**
   * A personal access token's database id, as `GET /auth/tokens` reports it —
   * not its public `tokenId`.
   *
   * Keyed `tokenDbId` here and named `id` on the wire because `id` is already
   * taken by the asset id, whose pattern is nothing like this one. Revoking
   * takes the row's id rather than the credential's, because the credential is
   * the half somebody may have pasted into a terminal's history.
   */
  tokenDbId: {
    name: 'id',
    required: true,
    description: 'The token’s id, as `GET /auth/tokens` reports it — never its `tokenId`.',
    schema: { type: 'string', example: '66f1c0b8a1b2c3d4e5f60718' },
  },
  folderId: {
    name: 'folderId',
    required: true,
    description: 'The folder’s id, as `GET /folders` reports it.',
    schema: { type: 'string', example: '66f1c0b8a1b2c3d4e5f60718' },
  },
  /** The key is `webhook`; the wire name is `id`, as the path spells it. */
  webhook: {
    name: 'id',
    required: true,
    description: 'The webhook’s id, as the list reports it.',
    schema: { type: 'string', pattern: '^[0-9a-f]{24}$', example: '66f1c0b8a1b2c3d4e5f60718' },
  },
  /** The key is `promotion`; the wire name is `id`, as the path spells it. */
  promotion: {
    name: 'id',
    required: true,
    description: 'The promotion’s id, as `GET …/promotions` reports it.',
    schema: { type: 'string', pattern: '^[0-9a-f]{24}$', example: '66f1c0b8a1b2c3d4e5f60718' },
  },
  deliveryId: {
    name: 'deliveryId',
    required: true,
    description:
      'The delivery’s id — a ULID, the same one the envelope and `Quillet-Delivery` carry.',
    schema: {
      type: 'string',
      pattern: '^[0-9A-HJKMNP-TV-Z]{26}$',
      example: '01J7QZ3M8T5V9X2K4N6P8R0S2T',
    },
  },
} as const satisfies Record<string, ApiParamOptions>

export type PathParameterName = keyof typeof PATH_PARAMETERS
