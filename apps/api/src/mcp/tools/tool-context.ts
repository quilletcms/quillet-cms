import { Injectable, NotFoundException } from '@nestjs/common'
import type { Actor } from '../../auth/actor'
import type { ContentContext } from '../../documents/context'
import { EnvironmentsService } from '../../environments/environments.service'
import { authoriseActor, NO_SUCH_PROJECT, type Need } from '../../projects/guards/authorise'
import { MembershipsService } from '../../projects/memberships.service'
import { ProjectsService } from '../../projects/projects.service'
import type { MembershipDocument } from '../../projects/schemas/membership.schema'
import type { ProjectDocument } from '../../projects/schemas/project.schema'

/**
 * A refusal a tool raises itself, in a sentence meant for the model to read.
 *
 * For the few answers a service gives as a value rather than a throw — a
 * schema read that comes back `null` — so that a tool can say what the HTTP
 * route would have said without inventing an HTTP status to say it with.
 * `defineTool` turns it into a tool error, exactly as it does an
 * `HttpException`; nothing else about it is special.
 */
export class McpToolError extends Error {
  override readonly name = 'McpToolError'
}

/**
 * What `ProjectRoleGuard` and `EnvironmentParamGuard` do for a route, done for a
 * tool call (design §6.3): find the project the call names, find the caller's
 * membership in it, ask `authoriseActor` whether that is enough for `need`,
 * then — for a content tool — find the environment.
 *
 * In the guards' order and with their answers, so a tool and the route it
 * mirrors cannot disagree: the project before anything else, and the
 * environment only once the caller is known to be allowed to see the project,
 * because an environment lookup first would confirm which projects exist. A
 * project the person is not a member of is `NO_SUCH_PROJECT`, the same 404 a
 * slug nobody holds gets — `authoriseActor` says so, not this.
 *
 * No rule of its own: what an actor may do is `authoriseActor`'s alone, which
 * is the point (§2, anti-goals). What is here is only finding the two rows to
 * ask it about.
 */
@Injectable()
export class ToolContextResolver {
  constructor(
    private readonly projects: ProjectsService,
    private readonly memberships: MembershipsService,
    private readonly environments: EnvironmentsService,
  ) {}

  /** The project `slug` names, if the actor may do what `need` asks in it. */
  async project(
    actor: Actor,
    slug: string,
    need: Need,
  ): Promise<{ project: ProjectDocument; membership: MembershipDocument | null }> {
    // `McpAuthGuard` admits a personal token and nothing else, so a key never
    // gets here. Were one to, the guard's other half — a key is confined to
    // the one project it was minted for — is not repeated below, and a key
    // let through without it would reach every project; so it is refused
    // outright, as a wiring fault rather than as a tool error.
    if (actor.kind !== 'user') throw new Error('MCP tools act for a person, never for a key')

    // `bySlug` follows a renamed project's old slugs, as the route does, so
    // an assistant holding an old name still finds it.
    const project = slug ? await this.projects.bySlug(slug) : null
    if (!project) throw new NotFoundException(NO_SUCH_PROJECT)
    const membership = await this.memberships.find(actor.userId, project._id.toString())
    authoriseActor(actor, membership, need)
    return { project, membership }
  }

  /**
   * The `ContentContext` a content route's handler gets from `contextOf`, for
   * the project and environment a call names.
   *
   * `byKey` throws `No such environment.` for a key the project does not have,
   * the guard's own answer.
   */
  async content(actor: Actor, slug: string, envKey: string, need: Need): Promise<ContentContext> {
    const { project, membership } = await this.project(actor, slug, need)
    const environment = await this.environments.byKey(project._id.toString(), envKey)
    return { project, environment, actor, role: membership?.role ?? null }
  }

  /**
   * A `ContentContext` for every environment of the project `slug` names, for
   * a tool that reads across all of them — ChatGPT's `search`, which is given
   * a query and nothing else to narrow it with.
   *
   * The project is authorised once, by `project` above and so by
   * `authoriseActor`; every environment of a project is open to whoever may
   * read the project, which is what `content` asks of each one in turn. What
   * this saves is only the repeated lookups, never a check.
   */
  async everyEnvironment(actor: Actor, slug: string, need: Need): Promise<ContentContext[]> {
    const { project, membership } = await this.project(actor, slug, need)
    const found = await this.environments.list(project._id.toString())
    return found.map((environment) => ({
      project,
      environment,
      actor,
      role: membership?.role ?? null,
    }))
  }
}
