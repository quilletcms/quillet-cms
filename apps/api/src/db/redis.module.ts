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
        new Redis(config.get().redisUrl, { maxRetriesPerRequest: 1, lazyConnect: false }),
    },
  ],
  exports: [REDIS],
})
export class RedisModule implements OnModuleDestroy {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async onModuleDestroy() {
    // `quit()` rejects if the socket is already closed; `disconnect()` then
    // guarantees the handle is released so the process can exit.
    await this.redis.quit().catch(() => undefined)
    this.redis.disconnect()
  }
}
