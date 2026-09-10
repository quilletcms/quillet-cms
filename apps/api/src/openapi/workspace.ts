import { readFileSync } from 'node:fs'
import { dirname, join, parse } from 'node:path'

/** The workspace this file belongs to, whichever build laid it out. */
const PACKAGE_NAME = '@quillet/api'

type Manifest = { name?: string; version: string }

/**
 * Where `apps/api` sits on disk, found by walking up from this module.
 *
 * Walked rather than written as a fixed `../..` because this file is loaded
 * from two different depths: straight out of `src` under ts-jest, and out of
 * the generator's build directory when `npm run openapi` runs it. A relative
 * path that suited one would silently resolve somewhere else in the other — and
 * the thing being located is where a committed file gets written.
 *
 * Matched by package *name*, so a stray `package.json` in an output directory
 * cannot become the answer.
 */
export function apiDirectory(): string {
  const { root } = parse(__dirname)
  for (let directory = __dirname; ; directory = dirname(directory)) {
    if (manifestAt(directory)?.name === PACKAGE_NAME) return directory
    if (directory === root) break
  }
  throw new Error(`Could not find ${PACKAGE_NAME}'s package.json above ${__dirname}`)
}

/**
 * The version the document reports.
 *
 * Read rather than imported, so the compiler is never asked to emit JSON and
 * the build layout stays the same shape as the rest of the app's.
 */
export function apiVersion(): string {
  const manifest = manifestAt(apiDirectory())
  if (!manifest) throw new Error(`Could not read ${PACKAGE_NAME}'s package.json`)
  return manifest.version
}

function manifestAt(directory: string): Manifest | null {
  try {
    return JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as Manifest
  } catch {
    // Absent, or not ours to read: either way, keep walking.
    return null
  }
}
