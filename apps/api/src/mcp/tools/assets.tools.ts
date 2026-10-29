import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { Actor } from '../../auth/actor'
import type { AssetContext } from '../../assets/assets.service'
import { DEFAULT_LIST, MAX_LIST, MAX_QUERY, parseListAssetsQuery } from '../../assets/inputs'
import type { Need } from '../../projects/guards/authorise'
import { defineTool, fields } from './define'
import type { ToolServices } from './index'

/** `assets.list`, `assets.get` and `folders.list`: `@RequireRole('viewer')`, `@RequireScope('content:read')`. */
const READ_FILES: Need = { role: 'viewer', scopes: ['content:read'] }

/**
 * The files of a project. Project-level rather than per environment, as the
 * routes are (§5 of the assets design): a file is inert until a document
 * names it, so there is no environment to ask for.
 */
export function registerAssetTools(server: McpServer, actor: Actor, services: ToolServices) {
  /** What `AssetsController`'s own `contextOf` builds: the project, and who is asking. */
  async function filesOf(who: Actor, slug: string): Promise<AssetContext> {
    const { project } = await services.context.project(who, slug, READ_FILES)
    return { project, actor: who }
  }

  defineTool(server, actor, {
    name: 'list_assets',
    title: 'List files',
    description:
      'A project’s uploaded files (images, video, documents), newest first, each with its ' +
      'id, name, type, size, alt text and URL, and the project’s storage use. Narrow with ' +
      '`q` (part of a name) or `folder`; page with `cursor`. A document refers to a file by ' +
      'its `id`.',
    scope: 'content:read',
    readOnly: true,
    input: {
      project: fields.project,
      q: z
        .string()
        .max(MAX_QUERY, `Use at most ${MAX_QUERY} characters.`)
        .optional()
        .describe('Part of a file name, matched without regard to case.'),
      folder: z
        .string()
        .optional()
        .describe('A folder id from `list_folders`, or `root`. Left out, files at every level.'),
      limit: fields.limit(MAX_LIST, DEFAULT_LIST, 'assets'),
      cursor: fields.cursor,
    },
    // Through the route's own parser rather than around it, so the defaults,
    // the cursor's decoding and its refusal are the route's: the limit goes in
    // as the query string would carry it.
    run: async ({ project, q, folder, limit, cursor }, who) => {
      const ctx = await filesOf(who, project)
      const query = parseListAssetsQuery({
        q,
        folder,
        limit: limit === undefined ? undefined : String(limit),
        cursor,
      })
      return services.assets.list(ctx, query)
    },
  })

  defineTool(server, actor, {
    name: 'get_asset',
    title: 'Read a file’s details',
    description:
      'One file’s metadata by id: name, type, size, dimensions, alt text, folder and URL. ' +
      'Not its bytes.',
    scope: 'content:read',
    readOnly: true,
    input: {
      project: fields.project,
      id: z.string().describe('The file’s id, as `list_assets` gives it.'),
    },
    run: async ({ project, id }, who) => services.assets.byId(await filesOf(who, project), id),
  })

  defineTool(server, actor, {
    name: 'list_folders',
    title: 'List file folders',
    description:
      'Every folder a project’s files are filed in, by name, each with its id and its ' +
      'parent’s. Pass an id to `list_assets` as `folder` to list what is in it.',
    scope: 'content:read',
    readOnly: true,
    input: { project: fields.project },
    run: async ({ project }, who) => services.assetFolders.list(await filesOf(who, project)),
  })
}
