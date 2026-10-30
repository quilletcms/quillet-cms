import { Module, type OnApplicationBootstrap } from '@nestjs/common'
import { InjectModel, MongooseModule } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { AuthModule } from '../auth.module'
import { RateLimitGuard } from '../guards/rate-limit.guard'
import { AuthorizationCodesStore } from './authorization-codes.store'
import { OAuthClient, OAuthClientSchema, type OAuthClientDocument } from './oauth-client.schema'
import { OAuthClientsService } from './oauth-clients.service'
import { OAuthMetadataController } from './oauth-metadata.controller'
import { OAuthServerController } from './oauth-server.controller'
import { OAuthServerService } from './oauth-server.service'

/**
 * Quillet as an OAuth 2.1 authorization server for MCP clients (design §5).
 *
 * Its own module rather than more of `AuthModule`, which is about how a person
 * or a key authenticates *to* this API; this is the API issuing credentials to
 * somebody else's app. It imports `AuthModule` for what the approval needs —
 * the session and actor guards, and `PersonalTokensService`, because what an
 * approval mints is an ordinary personal token with scopes on it.
 *
 * Mounted from `AppModule`, not from `AuthModule`: importing it there would be
 * a cycle, since this one needs what that one exports.
 */
@Module({
  imports: [
    MongooseModule.forFeature([{ name: OAuthClient.name, schema: OAuthClientSchema }]),
    AuthModule,
  ],
  controllers: [OAuthServerController, OAuthMetadataController],
  // `RateLimitGuard` bare is the auth budget, per handler per address. Listed
  // here because Nest builds a guard in the module of the controller naming
  // it, as `WebhooksModule` lists its own variant.
  providers: [OAuthClientsService, OAuthServerService, AuthorizationCodesStore, RateLimitGuard],
  exports: [OAuthClientsService],
})
export class OAuthServerModule implements OnApplicationBootstrap {
  constructor(
    @InjectModel(OAuthClient.name) private readonly clients: Model<OAuthClientDocument>,
  ) {}

  async onApplicationBootstrap() {
    // As `AuthModule` waits for its indexes: the unique `clientId` index has
    // to exist before the first registration, and the TTL index is what keeps
    // free registrations from piling up.
    await this.clients.init()
  }
}
