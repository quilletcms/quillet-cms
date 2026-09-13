import {
  Body,
  Controller,
  Get,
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
import { ProjectRoleGuard, projectOf } from './guards/project-role.guard'
import { RequireRole } from './guards/require-role.decorator'
import { ProjectsService } from './projects.service'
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
  settings: settings.optional(),
})

// The slug is absent on purpose: it is the project's URL, and renaming it would
// break every link, key and cached response pointing at the old one.
const updateProjectSchema = z.object({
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
      'The caller becomes its owner, and a default `main` environment is created ' +
      'alongside it. A session only: a key is issued for one project and cannot ' +
      'make another. `locales` and `defaultLocale` must come from `GET /locales`; ' +
      'a tag outside it is a 422 on `locales.N` or `defaultLocale`. `settings` is ' +
      'opaque to the API and capped at 64 KB serialised; a larger one is a 422 on `settings`.',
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
      'Owners only, and never the slug: the slug is the project’s URL, and renaming ' +
      'it would break every link, key and cached response pointing at the old one. ' +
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
      'is a 422 on `settings`.',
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
    const project = await this.projects.update(projectOf(req), parsed.data)
    // Only an owner reaches this route, and the guard loaded the membership
    // that says so.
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
