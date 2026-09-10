import { MongoMemoryReplSet } from 'mongodb-memory-server'
import { setSharedMongo } from './shared-mongo'

/**
 * One mongod for the whole test run, started before any worker exists.
 *
 * Every suite used to start a replica set of its own inside its `beforeAll`.
 * Starting a mongod is by a wide margin the most expensive thing in the run,
 * and doing it inside a hook put it under jest's hook deadline — so under any
 * real parallel load it was the *setup* that ran out of time. Jest reports that
 * by failing every test in the block and then running them anyway, against an
 * application whose routes were never registered, so the symptom was a handful
 * of unrelated assertions failing a few percent of the time with a 404 from
 * Express on a route that certainly exists.
 *
 * Started here instead, in the parent process, where nothing is racing a
 * deadline and one boot serves every suite. The URI reaches the workers through
 * `process.env`, which jest copies into each one as it forks them. Isolation is
 * kept by giving every suite a database of its own on this one server — see
 * `withTestApp`.
 */
export default async function globalSetup(): Promise<void> {
  const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
  setSharedMongo(replSet)
  // Without a database name on the end: `withTestApp` adds its own.
  process.env.TEST_MONGO_URI = replSet.getUri()
}
