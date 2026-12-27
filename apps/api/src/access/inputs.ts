import { z } from 'zod'
import { isFolderPrefix } from '../documents/inputs'
import { LAKES_PREFIX, isValidLakeName } from '../documents/lake-key'
import { SCHEMAS_SEGMENT } from '../documents/key.util'
import { GROUP_NAME, MAX_GROUPS, MAX_LIMITS } from './access'

export const GROUP_NAME_INVALID =
  'Use lowercase letters, numbers and dashes, starting with a letter or number.'
export const GROUP_NAME_TAKEN = 'This project already has a group with that name.'
export const TOO_MANY_GROUPS = `A project has at most ${MAX_GROUPS} access groups.`
export const TOO_MANY_LIMITS = `A project has at most ${MAX_LIMITS} limits.`
export const noSuchGroup = (name: string): string => `No such access group: ${name}.`
export const PUBLIC_TAKES_NO_GROUPS = 'Public content is not limited to groups.'
export const GROUP_ONLY_FOR_DELIVERY = 'Only a delivery key belongs to an access group.'
export const KEY_IS_REVOKED = 'A revoked key cannot change group.'

/** The sentence a limit on `_lakes/` is refused with: a lake is limited by its name. */
export const LIMIT_A_LAKE_BY_NAME = 'Limit a data lake by its name, with kind "lake".'
/** The sentence a limit on `_schemas/` is refused with: components are not content. */
export const SCHEMAS_ARE_NOT_CONTENT = 'Components are not content, and are not limited.'
/**
 * The sentence a folder limit whose `path` is no folder is refused with: the
 * grammar a listing's prefix has, spelled out, because `Email/` ends in a
 * slash and is still refused.
 */
export const BAD_FOLDER_LIMIT =
  'Use a folder path ending in a slash whose segments start with a lowercase letter or a ' +
  'digit and hold only lowercase letters, digits, dots, dashes and underscores, such as ' +
  'email/receipts/.'
/** The sentence a lake limit whose `path` is no lake name is refused with. */
export const BAD_LAKE_LIMIT = 'Use a data lake’s name, such as checkout-errors.'
/** The sentence a limited limit sent without `groups` is refused with. */
export const LIST_THE_GROUPS = 'List the groups that may read it, or none for no key at all.'
export const MAX_LIMIT_GROUPS = 20

export const COULD_NOT_CREATE_GROUP = 'Could not create the access group.'
export const COULD_NOT_RENAME_GROUP = 'Could not rename the access group.'
export const COULD_NOT_SET_LIMIT = 'Could not change who reads this.'

const SCHEMAS_PREFIX = `${SCHEMAS_SEGMENT}/`

export const groupNameSchema = z
  .string('Enter a name.')
  .trim()
  .min(1, 'Enter a name.')
  .max(64, 'Use at most 64 characters.')
  .regex(GROUP_NAME, GROUP_NAME_INVALID)

/** `POST access/groups` and `PATCH access/groups/:group`. */
export const groupBodySchema = z.object({ name: groupNameSchema })

/**
 * `PUT access/limits`. The grammar of `path` depends on `kind`, so it is
 * checked by `pathProblem` after the shape has parsed, and its sentence is
 * filed under `path`.
 */
export const setLimitSchema = z.object({
  kind: z.enum(['folder', 'lake'], 'Choose folder or lake.'),
  path: z.string('Enter a folder path or a lake name.'),
  access: z.enum(['public', 'limited'], 'Choose public or limited.'),
  groups: z
    .array(z.string('Enter a group name.'), 'List group names.')
    .max(MAX_LIMIT_GROUPS, `Name at most ${MAX_LIMIT_GROUPS} groups.`)
    .refine((groups) => new Set(groups).size === groups.length, 'List each group only once.')
    .optional(),
})

export type SetLimitInput = z.infer<typeof setLimitSchema>

/**
 * Why `path` cannot be limited as `kind`, or `null`.
 *
 * A folder is what the delivery listing reads as a prefix — slash-terminated,
 * through the key grammar — and not the root, nor `_schemas/` or `_lakes/`,
 * which hold rules and lists rather than content. A lake is its name. Neither
 * has to exist yet: a limit set ahead of the content is the safe order.
 */
export function pathProblem(kind: 'folder' | 'lake', path: string): string | null {
  if (kind === 'lake') return isValidLakeName(path) ? null : BAD_LAKE_LIMIT
  if (path === '' || !isFolderPrefix(path)) return BAD_FOLDER_LIMIT
  if (path.startsWith(SCHEMAS_PREFIX)) return SCHEMAS_ARE_NOT_CONTENT
  if (path.startsWith(LAKES_PREFIX)) return LIMIT_A_LAKE_BY_NAME
  return null
}

/** `PATCH keys/:keyId`: the group by name, or `null` for none. */
export const keyGroupSchema = z.object({
  group: z.string('Enter a group name, or null for none.').nullable(),
})
