import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Actor } from '../../auth/actor'
import { toEnvironmentView } from '../../environments/views'
import type { Need } from '../../projects/guards/authorise'
import { defineTool, fields } from './define'
import type { ToolServices } from './index'

/**
 * `environments.list`'s guard: `@RequireRole('viewer')` and no scope. The tool
 * is still *listed* under Read, which is where the approval page promises it;
 * the need is the route's, so the two surfaces answer a call the same way.
 */
const LIST_ENVIRONMENTS: Need = { role: 'viewer', scopes: [] }

/** Where a conversation starts: which projects there are, and their environments. */
export function registerProjectTools(server: McpServer, actor: Actor, services: ToolServices) {
  defineTool(server, actor, {
    name: 'list_projects',
    title: 'List projects',
    description:
      'Every Quillet project you are a member of, with your role in it and its locales. ' +
      'Start here: every other tool names a project by the `slug` this returns.',
    scope: 'content:read',
    readOnly: true,
    input: {},
    // `projects.list` is a session-only route, so there is no guard to mirror:
    // the list is the person's memberships, which is all visibility is. The
    // controller's own call, as the spec says (§5.5), cut to what a model
    // needs to choose a project — the dashboard's settings and limits are not.
    run: async (_args, who) => {
      if (who.kind !== 'user') return []
      const rows = await services.projects.listFor(who.userId)
      return rows.map(({ project, role }) => ({
        slug: project.slug,
        name: project.name,
        role,
        defaultLocale: project.defaultLocale,
        locales: project.locales,
      }))
    },
  })

  defineTool(server, actor, {
    name: 'list_environments',
    title: 'List environments',
    description:
      'The environments of a project — separate copies of its content, such as a live one ' +
      'and a staging one — each with its `key`. Named per project, so read them here ' +
      'rather than assuming one; every content tool takes one of these keys as `environment`.',
    scope: 'content:read',
    readOnly: true,
    input: { project: fields.project },
    run: async ({ project: slug }, who) => {
      const { project } = await services.context.project(who, slug, LIST_ENVIRONMENTS)
      const found = await services.environments.list(project._id.toString())
      return found.map(toEnvironmentView)
    },
  })
}
