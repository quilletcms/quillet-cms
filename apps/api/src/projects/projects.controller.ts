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
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view, viewArray } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard, projectOf } from './guards/project-role.guard'
import { RequireRole } from './guards/require-role.decorator'
import { ProjectsService } from './projects.service'
import { toProjectView, type ProjectView } from './views'

// Lowercase, digits and hyphens, starting with a letter or digit. The slug is
// the project's path segment in every URL the CLI and the delivery API build,
// so anything needing escaping is refused rather than encoded.
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/

// BCP-47 shaped: a 2-3 letter language, then any number of subtags. Deliberately
// looser than the registry — nobody should have to wait for a release to use a
// tag we did not think of — but tight enough that `locales` cannot become a
// place to store arbitrary strings.
const LOCALE_PATTERN = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/

const slug = z
  .string('Enter a slug.')
  .trim()
  .toLowerCase()
  .min(2, 'Use at least 2 characters.')
  .max(64, 'Use at most 64 characters.')
  .regex(
    SLUG_PATTERN,
    'Use lowercase letters, numbers and hyphens, starting with a letter or number.',
  )

const locale = z
  .string('Enter a locale.')
  .regex(LOCALE_PATTERN, 'Use a language tag such as "en" or "en-GB".')

const name = z
  .string('Enter a name.')
  .trim()
  .min(1, 'Enter a name.')
  .max(200, 'Use at most 200 characters.')

const locales = z.array(locale).min(1, 'Choose at least one locale.')

// `z.record(key, value)` is the zod 4 spelling; settings are opaque to the API,
// so only the shape of the container is checked.
const settings = z.record(z.string(), z.unknown())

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
  constructor(private readonly projects: ProjectsService) {}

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
      'make another.',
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
    return toProjectView(project)
  }

  /** Only the caller's own projects: membership is the only way to see one. */
  @Get()
  @UseGuards(SessionGuard)
  @ApiRoute({
    id: 'projects.list',
    summary: 'List your projects',
    description: 'Only the caller’s own: membership is the only way to see a project.',
    auth: [SESSION_AUTH],
    status: 200,
    response: viewArray('ProjectView'),
    responseDescription: 'Every project the caller belongs to.',
  })
  async list(@Req() req: Request): Promise<ProjectView[]> {
    const projects = await this.projects.listFor(userIdOf(req))
    return projects.map(toProjectView)
  }

  @Get(':project')
  @UseGuards(ActorGuard, ProjectRoleGuard)
  @RequireRole('viewer')
  @ApiRoute({
    id: 'projects.get',
    summary: 'Read a project',
    description:
      'A project the caller is not a member of answers 404, not 403: slugs are ' +
      'global and guessable, and a 403 would confirm which ones exist.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project'],
    status: 200,
    response: view('ProjectView'),
    responseDescription: 'The project.',
    errors: ['forbidden', 'notFound'],
  })
  read(@Req() req: Request): ProjectView {
    // Already loaded by the guard, which had to fetch it to authorise at all.
    return toProjectView(projectOf(req))
  }

  @Patch(':project')
  @UseGuards(ActorGuard, ProjectRoleGuard)
  @RequireRole('owner')
  @ApiRoute({
    id: 'projects.update',
    summary: 'Update a project',
    description:
      'Owners only, and never the slug: the slug is the project’s URL, and renaming ' +
      'it would break every link, key and cached response pointing at the old one.',
    auth: [SESSION_AUTH],
    params: ['project'],
    body: updateProjectSchema,
    status: 200,
    response: view('ProjectView'),
    responseDescription: 'The project as it now stands.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async update(@Req() req: Request, @Body() body: unknown): Promise<ProjectView> {
    const parsed = updateProjectSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), 'Could not update the project.')
    }
    const project = await this.projects.update(projectOf(req), parsed.data)
    return toProjectView(project)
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
