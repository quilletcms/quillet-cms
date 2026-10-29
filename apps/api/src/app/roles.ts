import type { AppConfig } from '../config/config.schema'

/** A surface one Quillet process can be told to serve (§8). */
export type Role = 'api' | 'dashboard' | 'mcp'

/**
 * What `/api` and `/d` answer on an instance whose `SERVE_API` is off.
 *
 * A sentence rather than the framework's `Cannot GET ...`: the realistic way
 * to meet it is a client pointed at the wrong host of a split deployment, and
 * "this route does not exist" would send its author looking for a typo in a
 * path that is perfectly right — on another instance.
 */
export const API_NOT_SERVED = 'This instance does not serve the API.'

/** What `/mcp` and its metadata answer on an instance whose `SERVE_MCP` is off. */
export const MCP_NOT_SERVED = 'This instance does not serve MCP.'

/**
 * The surfaces this process is actually answering, in a fixed order, for the
 * line `main.ts` prints at boot.
 *
 * The dashboard needs two things where the others need one: its switch, and a
 * build to serve. A switch left on over a missing build serves nothing, and a
 * boot line claiming otherwise is the one place an operator would look to find
 * out why `/` is a 404. The build is passed in rather than looked for here, so
 * this stays a function of what it is given.
 */
export function servedRoles(config: AppConfig, hasDashboardBuild: boolean): Role[] {
  const roles: Role[] = []
  if (config.serve.api) roles.push('api')
  if (config.serve.dashboard && hasDashboardBuild) roles.push('dashboard')
  if (config.serve.mcp) roles.push('mcp')
  return roles
}
