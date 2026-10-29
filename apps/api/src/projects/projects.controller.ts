import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import type { Request } from 'express'
import { z } from 'zod'
import { ActorGuard } from '../auth/guards/actor.guard'
import { NOT_SIGNED_IN, SessionGuard } from '../auth/guards/session.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { BAD_SLUG, SLUG_PATTERN } from '../common/slug'
import { ConfigService } from '../config/config.module'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view, viewArray } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { environmentKey, environmentName } from '../environments/environment-key'
import { ProjectRoleGuard, projectOf } from './guards/project-role.guard'
import { RequireRole } from './guards/require-role.decorator'
import { ProjectDeletionService } from './project-deletion.service'
import { ProjectsService } from './projects.service'
import { assertSearchSetting } from './search-setting'
import { toProjectView, type ProjectLimits, type ProjectView } from './views'

// A language and a region, and nothing else: `en-US`, `uk-UA`, `es-419` (a
// UN M.49 area counts as a region). Never a bare language — content is written
// for a market, and `en` alone leaves every later question about spelling,
// currency and date order unanswered. The grammar only; whether a tag is one a
// project may *use* is the catalogue's question, answered in `ProjectsService`
// — where a tag the project already holds is exempt, which a schema cannot know.
const LOCALE_PATTERN = /^[a-z]{2,3}-(?:[A-Z]{2}|\d{3})$/

const slug = z
  .string('Enter a slug.')
  .trim()
  .toLowerCase()
  .min(2, 'Use at least 2 characters.')
  .max(64, 'Use at most 64 characters.')
  .regex(SLUG_PATTERN, BAD_SLUG)

const locale = z
  .string('Enter a locale.')
  .regex(LOCALE_PATTERN, 'Use a locale such as "en-US" or "uk-UA".')

const name = z
  .string('Enter a name.')
  .trim()
  .min(1, 'Enter a name.')
  .max(200, 'Use at most 200 characters.')

const locales = z.array(locale).min(1, 'Choose at least one locale.')

/**
 * How many environments a project may be created with in one call.
 *
 * Not a limit on how many a project may *have* — `POST /environments` adds
 * them one at a time and has never had a ceiling. It is a limit on what one
 * unvalidated request body can make the creation transaction do, and ten is
 * more environments than a form has room for.
 */
export const MAX_ENVIRONMENTS_AT_CREATION = 10

/**
 * The environments a project is born with, each a key and an optional name.
 *
 * The key rules are `environment-key.ts`'s, which is the same module
 * `POST /environments` parses with — so a key this form accepts is a key that
 * route would have accepted too. The name is optional here and required there
 * on purpose: adding one environment deliberately is a moment to name it,
 * while listing three on a creation form is not, and an omitted name is
 * derived from the key.
 *
 * Duplicates are refused at the index they repeat rather than deduplicated
 * silently: two rows with one key is a form somebody filled in wrong, and a
 * project that quietly came back with fewer environments than were asked for
 * would be the kind of answer nobody reads closely enough to catch.
 */
const environments = z
  .array(z.object({ key: environmentKey, name: environmentName.optional() }))
  .min(1, 'Choose at least one environment.')
  .max(MAX_ENVIRONMENTS_AT_CREATION, `Use at most ${MAX_ENVIRONMENTS_AT_CREATION} environments.`)
  .superRefine((rows, ctx) => {
    const seen = new Set<string>()
    rows.forEach((row, index) => {
      if (seen.has(row.key)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'key'],
          message: 'This project already has an environment with that key.',
        })
      }
      seen.add(row.key)
    })
  })

/**
 * How large a project's `settings` may be, serialised.
 *
 * Settings are opaque to the API — a place for a client to keep its own
 * configuration — which is exactly why they need a ceiling: every read of the
 * project carries them, `ProjectRoleGuard` loads the project on every
 * project-scoped request, and an unbounded opaque field is a document store
 * with no schema and no limit behind an endpoint any owner can reach. 64 KB is
 * far more configuration than a dashboard has.
 */
export const MAX_SETTINGS_BYTES = 64 * 1024

// `z.record(key, value)` is the zod 4 spelling; settings are opaque to the API,
// so only the shape and the size of the container are checked.
const settings = z
  .record(z.string(), z.unknown())
  .refine(
    (value) => Buffer.byteLength(JSON.stringify(value), 'utf8') <= MAX_SETTINGS_BYTES,
    `Use at most ${MAX_SETTINGS_BYTES} bytes of settings.`,
  )

const createProjectSchema = z.object({
  slug,
  name,
  defaultLocale: locale,
  locales,
  environments: environments.optional(),
  // Not `environmentKey`: this one names a row rather than creating one, so it
  // is compared to the keys as parsed and the service says whether it is among
  // them. Lower-cased and trimmed the same way, so `Prod` finds `prod`.
  defaultEnvironment: z.string().trim().toLowerCase().optional(),
  settings: settings.optional(),
})

// A new slug renames the project; the old one stays an alias until an owner
// removes it, so no link, key or asset URL written with it breaks on a rename.
const updateProjectSchema = z.object({
  slug: slug.optional(),
  name: name.optional(),
  defaultLocale: locale.optional(),
  locales: locales.optional(),
  settings: settings.optional(),
})

@Controller('api/v1/projects')
@ApiResource('projects')
export class ProjectsController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly deletion: ProjectDeletionService,
    private readonly config: ConfigService,
  ) {}

  /** The configured caps every `ProjectView` carries (§5.6), read per response. */
  private get limits(): ProjectLimits {
    return { assetMaxBytes: this.config.get().assets.maxBytes }
  }

  /**
   * `SessionGuard` rather than `ActorGuard`, here and on `list` below: these
   * two routes are about a *person's* projects, not about one project. A key
   * is issued for a single project and can neither create another nor have an
   * opinion about which ones somebody belongs to, so it is turned away at the
   * door rather than let in to be refused by the handler.
   */
  @Post()
  @UseGuards(SessionGuard)
  @ApiRoute({
    id: 'projects.create',
    summary: 'Create a project',
    description:
      'The caller becomes its owner, and the project’s environments are created ' +
      'alongside it in one transaction. A session only: a key is issued for one ' +
      'project and cannot make another. `locales` and `defaultLocale` must come from ' +
      '`GET /locales`; a tag outside it is a 422 on `locales.N` or `defaultLocale`. ' +
      '`environments` is a list of `{ key, name? }` — the key rules are the ones ' +
      '`POST /environments` enforces, a repeated key is a 422 on `environments.N.key`, ' +
      'and a missing `name` is the key with its first letter capitalised. Omit the ' +
      'list and the project gets one environment, `prod` (“Prod”). ' +
      '`defaultEnvironment` names the one that carries `isDefault` and defaults to the ' +
      'first in the list; naming one that is not listed is a 422 on `defaultEnvironment`. ' +
      '`settings` is opaque to the API and capped at 64 KB serialised; a larger one is ' +
      'a 422 on `settings`. One key inside it is reserved: `settings.search` must be ' +
      '`{ "enabled": boolean }` when present, and controls whether the delivery API ' +
      'answers searches for this project. It defaults to **on**. Turning it off deletes ' +
      'the project’s search index; turning it back on rebuilds it in the background.',
    auth: [SESSION_AUTH],
    body: createProjectSchema,
    status: 201,
    response: view('ProjectView'),
    responseDescription: 'The project that was created.',
    errors: ['validation'],
  })
  async create(@Req() req: Request, @Body() body: unknown): Promise<ProjectView> {
    const parsed = createProjectSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), 'Could not create the project.')
    }
    assertSearchSetting(parsed.data.settings, 'Could not create the project.')
    const project = await this.projects.create(userIdOf(req), parsed.data)
    // The creator is its owner: that is what `create` grants, in the same
    // transaction that makes the project.
    return toProjectView(project, 'owner', this.limits)
  }

  /** Only the caller's own projects: membership is the only way to see one. */
  @Get()
  @UseGuards(SessionGuard)
  @ApiRoute({
    id: 'projects.list',
    summary: 'List your projects',
    description:
      'Only the caller’s own: membership is the only way to see a project. `role` is ' +
      'the caller’s own membership — `null` for an API key, which holds scopes and no ' +
      'role — so a client can decide what to offer without a second request.',
    auth: [SESSION_AUTH],
    status: 200,
    response: viewArray('ProjectView'),
    responseDescription: 'Every project the caller belongs to.',
  })
  async list(@Req() req: Request): Promise<ProjectView[]> {
    const rows = await this.projects.listFor(userIdOf(req))
    return rows.map(({ project, role }) => toProjectView(project, role, this.limits))
  }

  @Get(':project')
  @UseGuards(ActorGuard, ProjectRoleGuard)
  @RequireRole('viewer')
  @ApiRoute({
    id: 'projects.get',
    connectedApp: true,
    summary: 'Read a project',
    description:
      'A project the caller is not a member of answers 404, not 403: slugs are ' +
      'global and guessable, and a 403 would confirm which ones exist. `role` is ' +
      'the caller’s own membership — `null` for an API key, which holds scopes and no ' +
      'role — so a client can decide what to offer without a second request.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project'],
    status: 200,
    response: view('ProjectView'),
    responseDescription: 'The project.',
    errors: ['forbidden', 'notFound'],
  })
  read(@Req() req: Request): ProjectView {
    // Both already loaded by the guard, which had to fetch them to authorise at
    // all. `req.membership` is null for a key, which is the answer.
    return toProjectView(projectOf(req), req.membership?.role ?? null, this.limits)
  }

  @Patch(':project')
  @UseGuards(ActorGuard, ProjectRoleGuard)
  @RequireRole('owner')
  @ApiRoute({
    id: 'projects.update',
    summary: 'Update a project',
    description:
      'Owners only. A new `slug` renames the project: the old slug joins ' +
      '`previousSlugs` and keeps answering for this project — every API, delivery and ' +
      'asset URL written with it still works, and no other project can take it — until ' +
      'it is removed with `DELETE /projects/{project}/previous-slugs/{slug}`. A slug ' +
      'that is another project’s, current or old, is a 422 on `slug`; taking back one ' +
      'of this project’s own old slugs is allowed. ' +
      'A locale being *added* must come from `GET /locales` (422 on `locales.N`); one ' +
      'the project already holds is kept as it is. A locale being *removed* must hold ' +
      'no live document in any environment, or the update is refused with 409 `in_use` ' +
      'naming them. The default locale cannot be removed without moving it first. ' +
      '**Moving the default locale is refused with 409 `in_use` while any binding ' +
      'would move with it**, and `usedBy` names the rows a binding is read from — a ' +
      'component (`_schemas/<name>`), a folder’s `_index`, or a key’s default-locale ' +
      'row — because those are the rows that would have to say the same thing at the ' +
      'new locale. Every binding in this API is read from the row at the default ' +
      'locale, so moving it silently unbound every document in the project at once, ' +
      'and an unbound body is stored and served exactly as it was sent. A project that ' +
      'holds a component therefore cannot change its default locale, since a schema ' +
      'exists only in the default locale and cannot be prepared at the new one: that is ' +
      'a migration rather than a form field. A project with no bindings moves freely. ' +
      '`settings` is opaque to the API and capped at 64 KB serialised; a larger one ' +
      'is a 422 on `settings`. One key inside it is reserved: `settings.search` must be ' +
      '`{ "enabled": boolean }` when present, and controls whether the delivery API ' +
      'answers searches for this project. It defaults to **on**. Turning it off deletes ' +
      'the project’s search index; turning it back on rebuilds it in the background. ' +
      'A `settings` write replaces the whole bag, so a `search` that is to be kept must ' +
      'be sent with it.',
    auth: [SESSION_AUTH],
    params: ['project'],
    body: updateProjectSchema,
    status: 200,
    response: view('ProjectView'),
    responseDescription: 'The project as it now stands.',
    errors: ['forbidden', 'notFound', 'localeInUse', 'validation'],
  })
  async update(@Req() req: Request, @Body() body: unknown): Promise<ProjectView> {
    const parsed = updateProjectSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), 'Could not update the project.')
    }
    assertSearchSetting(parsed.data.settings, 'Could not update the project.')
    const project = await this.projects.update(projectOf(req), parsed.data)
    // Only an owner reaches this route, and the guard loaded the membership
    // that says so.
    return toProjectView(project, req.membership?.role ?? null, this.limits)
  }

  @Delete(':project')
  @UseGuards(ActorGuard, ProjectRoleGuard)
  @RequireRole('owner')
  @HttpCode(204)
  @ApiRoute({
    id: 'projects.delete',
    summary: 'Delete a project',
    description:
      'Owners only, and not undoable. Removes the project with everything in it: its ' +
      'environments, documents and versions, assets and their files, folders, API ' +
      'keys, webhooks and their deliveries, imports, search entries, promotion records ' +
      'and memberships. Every key of the project stops working, every URL under its ' +
      'slug and its old slugs answers 404, and those slugs are free for any project ' +
      'to take. The database rows go in one transaction; the asset files and cached ' +
      'answers are removed right after it.',
    auth: [SESSION_AUTH],
    params: ['project'],
    status: 204,
    responseDescription: 'The project is gone.',
    errors: ['forbidden', 'notFound'],
  })
  async remove(@Req() req: Request): Promise<void> {
    await this.deletion.remove(projectOf(req))
  }

  @Delete(':project/previous-slugs/:slug')
  @UseGuards(ActorGuard, ProjectRoleGuard)
  @RequireRole('owner')
  @ApiRoute({
    id: 'projects.forgetPreviousSlug',
    summary: 'Remove an old slug',
    description:
      'Owners only. The old slug stops answering for this project at once — API, ' +
      'delivery and asset URLs written with it answer 404 from then on, including links ' +
      'inside content — and is free for any project to take. 404 for a slug that is ' +
      'not one of `previousSlugs`; the current slug is renamed, never removed.',
    auth: [SESSION_AUTH],
    params: ['project', 'slug'],
    status: 200,
    response: view('ProjectView'),
    responseDescription: 'The project as it now stands.',
    errors: ['forbidden', 'notFound'],
  })
  async forgetPreviousSlug(@Req() req: Request, @Param('slug') slug: string): Promise<ProjectView> {
    const project = projectOf(req)
    if (!(await this.projects.forgetPreviousSlug(project, slug))) {
      throw new NotFoundException('That is not one of this project’s old slugs.')
    }
    return toProjectView(project, req.membership?.role ?? null, this.limits)
  }
}

/**
 * The signed-in person behind this request.
 *
 * `SessionGuard` always leaves a user actor; this narrows the type and turns a
 * route accidentally mounted without it into a 401 rather than a crash.
 */
function userIdOf(req: Request): string {
  if (req.actor?.kind !== 'user') throw new UnauthorizedException(NOT_SIGNED_IN)
  return req.actor.userId
}
