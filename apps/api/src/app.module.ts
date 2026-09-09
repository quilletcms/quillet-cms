import { Module, RequestMethod, type MiddlewareConsumer, type NestModule } from '@nestjs/common'
import { APP_FILTER } from '@nestjs/core'
import { AuthModule } from './auth/auth.module'
import { FieldErrorFilter } from './common/errors/field-error.filter'
import { RequestIdMiddleware } from './common/logging/request-id.middleware'
import { ConfigModule } from './config/config.module'
import { MongoModule } from './db/mongo.module'
import { RedisModule } from './db/redis.module'
import { DocumentsModule } from './documents/documents.module'
import { HealthController } from './health/health.controller'
import { KeysModule } from './keys/keys.module'
import { ProjectsModule } from './projects/projects.module'

@Module({
  imports: [
    ConfigModule,
    MongoModule,
    RedisModule,
    KeysModule,
    AuthModule,
    ProjectsModule,
    DocumentsModule,
  ],
  controllers: [HealthController],
  // Registered here rather than in `main.ts` so the tests get the same error
  // contract the process does, without either copy drifting from the other.
  providers: [{ provide: APP_FILTER, useClass: FieldErrorFilter }],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // Express 5 (Nest 12) routes through path-to-regexp v8, where a wildcard
    // has to be named — Nest only still accepts the Express 4 `'*'` by quietly
    // rewriting it, so the named form is spelled out here. It matches every
    // request, probes included: an unidentified request is exactly the one you
    // end up needing to trace.
    consumer.apply(RequestIdMiddleware).forRoutes({ path: '*path', method: RequestMethod.ALL })
  }
}
