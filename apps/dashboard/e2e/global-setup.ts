import { readFileSync } from 'node:fs'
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

/**
 * Empties the e2e database before the first test runs.
 *
 * The suite seeds what it needs and never cleans up — a failed run's data is
 * evidence, and deleting it in a teardown would throw away the one copy of the
 * state a flake happened in. Dropping at the *start* gets the same isolation
 * and keeps that evidence until the next run asks for the room.
 *
 * `mongodb` is mongoose's own driver, already in the tree because `apps/api`
 * depends on it. Nothing new is installed to run one command.
 */
export default async function dropTheDatabase(): Promise<void> {
  const uri = readApiEnv().MONGO_URI
  if (!uri) throw new Error(`No MONGO_URI in ${API_ENV}`)

  const client = new MongoClient(uri)
  try {
    await client.connect()
    // The database named in the URI — `quillet-e2e` — and never a default.
    await client.db().dropDatabase()
  } finally {
    await client.close()
  }
}
