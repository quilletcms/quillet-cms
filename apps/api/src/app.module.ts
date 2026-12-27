import { Module, RequestMethod, type MiddlewareConsumer, type NestModule } from '@nestjs/common'
import { APP_FILTER } from '@nestjs/core'
import { EventEmitterModule } from '@nestjs/event-emitter'
import { AboutController } from './about/about.controller'
import { AccessModule } from './access/access.module'
import { ShutdownService } from './app/lifecycle'
import { RoleGateMiddleware } from './app/role-gate.middleware'
import { AssetsModule } from './assets/assets.module'
import { AuthModule } from './auth/auth.module'
import { FormBodyMiddleware } from './auth/oauth-server/form-body.middleware'
import { OAuthServerModule } from './auth/oauth-server/oauth-server.module'
import { FieldErrorFilter } from './common/errors/field-error.filter'
import { ImportBodyMiddleware, JsonBodyMiddleware } from './common/http/json-body.middleware'
import { RequestIdMiddleware } from './common/logging/request-id.middleware'
import { ConfigModule } from './config/config.module'
import { DashboardModule } from './dashboard/dashboard.module'
import { DeliveryModule } from './delivery/delivery.module'
import { MongoModule } from './db/mongo.module'
import { RedisModule } from './db/redis.module'
import { DocumentsModule } from './documents/documents.module'
import { HealthController } from './health/health.controller'
import { ImportModule } from './import/import.module'
import { KeysModule } from './keys/keys.module'
import { LocalesModule } from './locales/locales.module'
import { McpModule } from './mcp/mcp.module'
import { PreviewCoreModule } from './preview/preview-core.module'
import { PreviewModule } from './preview/preview.module'
import { PromotionModule } from './promotion/promotion.module'
import { ProjectsModule } from './projects/projects.module'
import { SearchCoreModule } from './search/search-core.module'
import { SearchModule } from './search/search.module'
import { SyncModule } from './sync/sync.module'
import { WebhooksCoreModule } from './webhooks/webhooks-core.module'
import { WebhooksModule } from './webhooks/webhooks.module'

@Module({
  imports: [
    ConfigModule,
    // In-process, and global, so a module that publishes and a module that
    // caches never have to import each other: delivery's cache learns that
    // something went live by subscribing rather than by being called. Nothing
    // here crosses a process boundary — an event lost to a crash is a cache
    // entry that expires on its own.
    EventEmitterModule.forRoot(),
    MongoModule,
    RedisModule,
    KeysModule,
    AuthModule,
    // The authorization server MCP clients sign in through (§5). After
    // `AuthModule`, whose guards and token service it builds on.
    OAuthServerModule,
    // `/mcp` and its protected-resource metadata (§6), behind `SERVE_MCP`.
    // After `AuthModule` too, for the token service its guard verifies with.
    McpModule,
    LocalesModule,
    ProjectsModule,
    // Access groups and limits. After `ProjectsModule`, whose model and guard it uses.
    AccessModule,
    DocumentsModule,
    AssetsModule,
    DeliveryModule,
    SyncModule,
    PromotionModule,
    PreviewCoreModule,
    PreviewModule,
    SearchCoreModule,
    SearchModule,
    WebhooksCoreModule,
    WebhooksModule,
    ImportModule,
    // Last, so every API route is registered before the dashboard's catch-all
    // fallback is. Nest adds `ServeStaticModule`'s middleware in its module
    // init hook, after routing, so this is belt and braces — but the order in
    // which a wildcard is registered is not a thing to leave to chance.
    DashboardModule,
  ],
  // The two routes about the installation itself rather than any project in
  // it. `AboutController` needs `ActorGuard`, which `AuthModule` exports.
  controllers: [HealthController, AboutController],
  // Registered here rather than in `main.ts` so the tests get the same error
  // contract the process does, without either copy drifting from the other.
  providers: [
    { provide: APP_FILTER, useClass: FieldErrorFilter },
    // In the root module because `HealthController` above reads it and
    // `configureApp` attaches the HTTP server to it — there is one shutdown
    // per process, and it is a property of the application rather than of any
    // feature.
    ShutdownService,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // Express 5 (Nest 12) routes through path-to-regexp v8, where a wildcard
    // has to be named — Nest only still accepts the Express 4 `'*'` by quietly
    // rewriting it, so the named form is spelled out here. It matches every
    // request, probes included: an unidentified request is exactly the one you
    // end up needing to trace.
    //
    // In this order: the request id has to exist before anything can log under
    // it, and a body the parser refuses is logged and answered under the id of
    // the request that sent it.
    consumer.apply(RequestIdMiddleware).forRoutes({ path: '*path', method: RequestMethod.ALL })
    // Second, so a refusal is still logged under the request's id, and ahead of
    // both body parsers: an instance whose `SERVE_API` is off reads no body for
    // a surface it does not serve. `/api` and `/d` are spelled out beside their
    // wildcards so the bare prefixes are refused in the same sentence rather
    // than left to whatever else happens to answer them. The probes are under
    // neither, which is what keeps them answering under every switch.
    consumer
      .apply(RoleGateMiddleware)
      .forRoutes(
        { path: 'api/{*path}', method: RequestMethod.ALL },
        { path: 'api', method: RequestMethod.ALL },
        { path: 'd/{*path}', method: RequestMethod.ALL },
        { path: 'd', method: RequestMethod.ALL },
      )
    // Before the general parser and on one route only: `body-parser` marks a
    // request it has read and every later parser skips a marked one, so this
    // is what gives `POST /import` its own `IMPORT_MAX_BYTES` ceiling while
    // every other route keeps `JSON_BODY_LIMIT`. A limit raised for the whole
    // API so that one endpoint could work would be a denial-of-service control
    // given away for nothing.
    consumer.apply(ImportBodyMiddleware).forRoutes({
      path: 'api/v1/projects/:project/import',
      method: RequestMethod.POST,
    })
    // The same mechanism for the two routes an OAuth client posts a form to
    // (RFC 6749 §4.1.3, RFC 7009 §2.1), so a form is read there and nowhere
    // else — every other route stays JSON, which is half of what keeps a
    // cross-site form from posting to a session route.
    consumer
      .apply(FormBodyMiddleware)
      .forRoutes(
        { path: 'api/v1/oauth/token', method: RequestMethod.POST },
        { path: 'api/v1/oauth/revoke', method: RequestMethod.POST },
      )
    consumer.apply(JsonBodyMiddleware).forRoutes({ path: '*path', method: RequestMethod.ALL })
  }
}
