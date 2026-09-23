import { readFileSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { MongoClient } from 'mongodb'

/** The API's environment for a run, beside this file so the two travel together. */
const API_ENV = path.resolve(import.meta.dirname, 'api.env')

/**
 * `api.env`, parsed.
 *
 * A six-line parser rather than a dependency: the file is ours, every value in
 * it is a single unquoted token, and `dotenv` would be a package installed to
 * read seven lines. `playwright.config.ts` hands the result to the API's
 * `webServer` as its `env`, and this module reads `MONGO_URI` out of it below —
 * one file, so the database the suite drops can never drift from the database
 * the API writes to.
 */
export function readApiEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const line of readFileSync(API_ENV, 'utf8').split('\n')) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const at = trimmed.indexOf('=')
    if (at === -1) continue
    env[trimmed.slice(0, at)] = trimmed.slice(at + 1)
  }
  return env
}

/** The only database this suite is allowed to drop. */
const E2E_DATABASE = 'quillet-e2e'

/**
 * The database a connection string names, or `''` when it names none.
 *
 * Read from the URI rather than from a live connection: the check below has to
 * be able to refuse a URI without ever opening it.
 */
function databaseOf(uri: string): string {
  try {
    return decodeURIComponent(new URL(uri).pathname.replace(/^\//, ''))
  } catch {
    return ''
  }
}

/** The same URI with any password blanked, so a thrown message is safe to paste. */
function redacted(uri: string): string {
  return uri.replace(/(\/\/[^/@]*:)[^@]*@/, '$1***@')
}

/**
 * Empties the e2e database before the first test runs.
 *
 * The suite seeds what it needs and never cleans up — a failed run's data is
 * evidence, and deleting it in a teardown would throw away the one copy of the
 * state a flake happened in. Emptying at the *start* gets the same isolation
 * and keeps that evidence until the next run asks for the room.
 *
 * **Every collection is emptied; the database is not dropped.** Playwright
 * starts the web servers before a global setup runs, so by this point the API
 * has already registered its models and built their indexes — and
 * `dropDatabase()` takes the indexes with the rows. The suite then ran without
 * a single unique constraint: a clone naming a key another environment already
 * held was accepted rather than refused, because `CloneService` detects that by
 * catching the duplicate-key error, and the next run's API refused to start at
 * all when `syncIndexes` met the duplicates it had left behind. `deleteMany`
 * per collection is the same isolation with the schema's own indexes left
 * standing, which is what makes a constraint testable in a browser.
 *
 * `mongodb` is mongoose's own driver, already in the tree because `apps/api`
 * depends on it. Nothing new is installed to run one command.
 */
export async function emptyTheDatabase(): Promise<void> {
  const uri = readApiEnv().MONGO_URI
  if (!uri) throw new Error(`No MONGO_URI in ${API_ENV}`)

  // The one line between a mistyped `api.env` and somebody's real data. The
  // URI is read from a file a developer edits, emptying is unrecoverable and a
  // URI with no database at all would empty the driver's default — so the name
  // is checked here, before anything connects.
  const database = databaseOf(uri)
  if (!database.includes(E2E_DATABASE)) {
    throw new Error(
      `Refusing to empty \`${database || '(none)'}\`: MONGO_URI in ${API_ENV} is ` +
        `${redacted(uri)}, and the e2e suite only empties a database named for ` +
        `\`${E2E_DATABASE}\`.`,
    )
  }

  const client = new MongoClient(uri)
  try {
    await client.connect()
    // The database named in the URI, checked above to be the e2e one. Its rows
    // and not its shape: see the docblock — the indexes the API built at boot
    // are the only ones this database will ever have.
    const collections = await client.db().collections()
    for (const collection of collections) await collection.deleteMany({})
  } finally {
    await client.close()
  }
}

/** The only directory this suite is allowed to empty. */
const E2E_ASSETS = 'e2e-assets'

/**
 * Empties the asset root before the first test runs, for the reason the
 * database is emptied: a run starts from nothing and keeps what it made.
 *
 * Guarded the same way. `rm -rf` on a path from a file a developer edits is
 * the one thing in this suite that could take a directory nobody meant, so the
 * name is checked before anything is removed — and a root that is unset is
 * left alone, because the API then uses its own default under `apps/api/data/`
 * and that is not this suite's to clear.
 *
 * Emptied and then *put back*, which is not a nicety: Playwright starts the
 * web servers before this runs, so by now the API has already created the root
 * and memoised where it really is. A root that simply went missing would make
 * the next upload fail its containment check — the walk up from the key finds
 * nothing until it reaches a directory that is not under the root at all — and
 * every file test would 500 on an API that is working perfectly.
 */
export async function emptyTheAssetRoot(): Promise<void> {
  const root = readApiEnv().ASSET_DISK_ROOT
  if (!root) return
  const resolved = path.resolve(import.meta.dirname, '../../api', root)
  if (!path.basename(resolved).includes(E2E_ASSETS)) {
    throw new Error(
      `Refusing to empty \`${resolved}\`: ASSET_DISK_ROOT in ${API_ENV} must name a ` +
        `directory called for \`${E2E_ASSETS}\`.`,
    )
  }
  await rm(resolved, { recursive: true, force: true })
  await mkdir(resolved, { recursive: true })
}

/**
 * Everything a run starts from nothing: the database and the uploaded files,
 * which are two halves of one state — an asset row whose bytes are missing is
 * a 404 nobody could explain.
 */
export default async function globalSetup(): Promise<void> {
  await emptyTheDatabase()
  await emptyTheAssetRoot()
}
