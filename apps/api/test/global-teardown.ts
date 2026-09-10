import { setSharedMongo, sharedMongo } from './shared-mongo'

/**
 * Stops the replica set `global-setup.ts` started.
 *
 * The only thing that reaps that mongod, and it has to run: jest will not exit
 * while a child process is still alive, so a missed teardown here is a hung
 * test run rather than a quiet leak.
 */
export default async function globalTeardown(): Promise<void> {
  await sharedMongo()?.stop()
  setSharedMongo(undefined)
}
