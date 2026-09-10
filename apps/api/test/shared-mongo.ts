import type { MongoMemoryReplSet } from 'mongodb-memory-server'

/**
 * The one replica set the whole run shares, parked where both halves can see it.
 *
 * On `globalThis` because jest loads `globalSetup` and `globalTeardown` into
 * separate module registries, so a module-level binding written by one is not
 * the one the other reads. Declared here rather than in either of them so both
 * files — and nothing else — agree on the type.
 */
declare global {
  // eslint-disable-next-line no-var -- augmenting `globalThis` requires `var`.
  var __quilletMongo: MongoMemoryReplSet | undefined
}

export function setSharedMongo(replSet: MongoMemoryReplSet | undefined): void {
  globalThis.__quilletMongo = replSet
}

export function sharedMongo(): MongoMemoryReplSet | undefined {
  return globalThis.__quilletMongo
}
