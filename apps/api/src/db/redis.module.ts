import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common'
import Redis from 'ioredis'
import { ConfigService } from '../config/config.module'

export const REDIS = Symbol('REDIS')

/**
 * Stores a value only if the environment's generation is still what the caller
 * saw — one command, so nothing can land between the two.
 *
 * `KEYS[1]` is the generation counter and `KEYS[2]` the entry to write;
 * `ARGV[1]` is the generation the caller read before it went to Mongo,
 * `ARGV[2]` the value and `ARGV[3]` its life in seconds. Answers 1 when it
 * stored and 0 when a publish got there first.
 *
 * Why a script at all: `DeliveryCacheService.remember` used to compare the
 * generation and then `SET`, which left one round trip in which a publish could
 * invalidate the cache *before* an already-stale answer was written into it —
 * and that entry then stayed addressable for the whole hour of its TTL. Redis
 * runs a script to completion with nothing interleaved, so there is no longer
 * an instant for the publish to land in.
 *
 * The generation key is *missing* until something is published, and `GET`
 * answers `false` for it in Lua — hence the `or '0'`, which is the same zero
 * `DeliveryCacheService.generation` reports on this side.
 */
const SET_IF_GENERATION = `
  if tonumber(redis.call('GET', KEYS[1]) or '0') ~= tonumber(ARGV[1]) then return 0 end
  redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[3])
  return 1
`

/**
 * The client, plus the scripts this application defines on it.
 *
 * ioredis builds a method per `defineCommand`, which its own types cannot know
 * about; declaring the shape here keeps the call sites checked rather than cast.
 * Registered on the client rather than by whoever uses it, because a script is
 * a property of the connection — and because a stub standing in for this
 * provider should not have to implement `defineCommand` to be wired up.
 */
export type RedisWithScripts = Redis & {
  setIfGeneration: (
    generationKey: string,
    cacheKey: string,
    expected: string,
    value: string,
    ttlSeconds: string,
  ) => Promise<number>
}

@Global()
@Module({
  providers: [
    {
      provide: REDIS,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        // `maxRetriesPerRequest: 1` keeps a readiness `ping()` from queueing
        // forever while the server is unreachable — it rejects instead.
        //
        // `keyPrefix` is what every key in this process is written under, so
        // no caller spells the namespace itself — see `REDIS_KEY_PREFIX`. It
        // reaches commands and Lua `KEYS` alike, with one exception that is
        // ioredis's rather than ours: the `MATCH` argument of `SCAN` is not a
        // key and is left alone, so the one place that scans adds the prefix by
        // hand (`DeliveryCacheService.purge`).
        const redis = new Redis(config.get().redisUrl, {
          keyPrefix: config.get().redisKeyPrefix,
          maxRetriesPerRequest: 1,
          lazyConnect: false,
        }) as RedisWithScripts
        // ioredis puts the client's `keyPrefix` on a script's `KEYS` the way
        // it does for any other command, so the script addresses the same
        // namespaced keys the rest of the application does.
        redis.defineCommand('setIfGeneration', { numberOfKeys: 2, lua: SET_IF_GENERATION })
        return redis
      },
    },
  ],
  exports: [REDIS],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async onApplicationShutdown() {
    // In `onApplicationShutdown`, where Mongoose closes too: `onModuleDestroy`
    // is the first hook `app.close()` runs, and the webhook worker uses it to
    // release its lease and finish its in-flight attempts — which needs Redis
    // and Mongo still open.
    //
    // `quit()` is a command, so it only lands on a live connection — on a
    // client that is still retrying it would queue and never settle. Waiting
    // for it when we can, and always following with `disconnect()`, releases
    // the socket in both cases so the process can exit.
    if (this.redis.status === 'ready') await this.redis.quit().catch(() => undefined)
    this.redis.disconnect()
  }
}
