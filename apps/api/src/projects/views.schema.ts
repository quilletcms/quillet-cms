import { z } from 'zod'
import { isoDateTime } from '../openapi/wire'
import { ROLES } from './roles'

/** `ProjectLimits`: what this deployment accepts, so a client need not guess. */
export const projectLimitsSchema = z.strictObject({ assetMaxBytes: z.number() }).meta({
  description:
    'The configured caps a client should check before it sends: today the largest ' +
    'single upload, in bytes.',
})

/**
 * `ProjectView`, as it arrives on the wire.
 *
 * Written beside `views.ts` and checked against a real response by
 * `views.e2e-spec`, so the documented shape and the served one cannot drift:
 * a field added to `toProjectView` and not to this fails the suite.
 */
export const projectViewSchema = z
  .strictObject({
    id: z.string(),
    slug: z.string(),
    /** Old slugs that still answer for this project, oldest first, until an owner removes them. */
    previousSlugs: z.array(z.string()),
    name: z.string(),
    defaultLocale: z.string(),
    locales: z.array(z.string()),
    /** Opaque to the API: a place for a client to keep its own configuration. */
    settings: z.record(z.string(), z.unknown()),
    createdAt: isoDateTime,
    /** The caller's own role, or null for an API key, which holds scopes instead. */
    role: z.enum(ROLES).nullable(),
    limits: projectLimitsSchema,
  })
  .meta({
    description:
      'A project: its slug, its locales and its settings. `role` is the caller’s own ' +
      'membership rather than a fact about the project — `null` for an API key, which ' +
      'holds scopes and no role.',
  })

/** `MemberView`: one row of the member list, joined with the person it names. */
export const memberViewSchema = z
  .strictObject({
    userId: z.string(),
    email: z.string(),
    name: z.string(),
    role: z.enum(ROLES),
  })
  .meta({ description: 'One member of a project, and the role they hold in it.' })
