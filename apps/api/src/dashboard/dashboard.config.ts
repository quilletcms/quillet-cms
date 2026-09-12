import { existsSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { apiDirectory } from '../openapi/workspace'

/**
 * Where the dashboard's build lands in this repository, relative to `apps/api`.
 *
 * The default rather than an absolute path, because there isn't one that is
 * true of both a checkout and a container. The Docker image sets
 * `DASHBOARD_DIST` explicitly (Plan 4); everywhere else this is the answer.
 */
export const DASHBOARD_DIST_DEFAULT = '../dashboard/dist'

/**
 * A configured path as an absolute one.
 *
 * A relative value is resolved against `apps/api` — the package that reads it —
 * and not against the working directory, which is whatever `turbo`, `nest
 * start` or a container entrypoint happened to leave it as. That is also what
 * makes one written-down default work from `src` under ts-jest and from `dist`
 * after `nest build`: `apiDirectory()` walks up to the package either way.
 *
 * `DASHBOARD_DIST` was the first path settled this way and `ASSET_DISK_ROOT`
 * is the second, so the rule lives in one function rather than in two that
 * would drift.
 */
export function resolveAgainstApi(value: string): string {
  if (isAbsolute(value)) return value
  try {
    return resolve(apiDirectory(), value)
  } catch {
    // A layout this file cannot recognise — no `package.json` above it. Falling
    // back to the working directory keeps a relative value meaningful; if it
    // resolves to nothing, the dashboard is simply not served, which is a
    // supported way to run the API, and the asset store says so at boot.
    return resolve(process.cwd(), value)
  }
}

/** What this function was called when `DASHBOARD_DIST` was the only path it settled. */
export const resolveDashboardDist = resolveAgainstApi

/**
 * Whether there is a dashboard to serve at `dist`.
 *
 * The `index.html` rather than the directory: it is the file the SPA fallback
 * sends for every unknown path, and a directory without one would answer every
 * deep link with a 500 instead. An empty `dist/` left behind by a failed build
 * is the realistic way to get there.
 */
export function hasDashboardBuild(dist: string): boolean {
  return existsSync(join(dist, 'index.html'))
}
