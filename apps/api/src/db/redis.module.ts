import { Global, Inject, Module, type OnModuleDestroy } from '@nestjs/common'
import Redis from 'ioredis'
import { ConfigService } from '../config/config.module'

export const REDIS = Symbol('REDIS')

@Global()
@Module({
  providers: [
    {
      provide: REDIS,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        // `maxRetriesPerRequest: 1` keeps a readiness `ping()` from queueing
        // forever while the server is unreachable — it rejects instead.
        //
        // `keyPrefix` is what every key in this process is written under, so
        // no caller spells the namespace itself — see `REDIS_KEY_PREFIX`. One
        // exception, and it is ioredis's rather than ours: the `MATCH`
        // argument of `SCAN` is not a key and is left alone, so the one place
        // that scans adds the prefix by hand
        // (`DeliveryCacheService.purge`).
        new Redis(config.get().redisUrl, {
          keyPrefix: config.get().redisKeyPrefix,
          maxRetriesPerRequest: 1,
          lazyConnect: false,
        }),
    },
  ],
  exports: [REDIS],
})
export class RedisModule implements OnModuleDestroy {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async onModuleDestroy() {
    // `quit()` is a command, so it only lands on a live connection — on a
    // client that is still retrying it would queue and never settle. Waiting
    // for it when we can, and always following with `disconnect()`, releases
    // the socket in both cases so the process can exit.
    if (this.redis.status === 'ready') await this.redis.quit().catch(() => undefined)
    this.redis.disconnect()
  }
}
