import { Module, type OnApplicationBootstrap } from '@nestjs/common'
import { InjectModel, MongooseModule } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { ConfigService } from '../config/config.module'
import { Environment, EnvironmentSchema } from '../environments/schemas/environment.schema'
import { KeysModule } from '../keys/keys.module'
import { Project, ProjectSchema } from '../projects/schemas/project.schema'
import { AuthController } from './auth.controller'
import { AuthService } from './auth.service'
import { ActorGuard } from './guards/actor.guard'
import { KeyIdentityService } from './key-identity.service'
import { PersonalTokenGuard } from './guards/personal-token.guard'
import { RateLimitGuard } from './guards/rate-limit.guard'
import { SessionGuard } from './guards/session.guard'
import { GitHubProvider } from './oauth/github.provider'
import { GoogleProvider } from './oauth/google.provider'
import { OAuthSignInService } from './oauth/oauth-sign-in.service'
import { GITHUB_PROVIDER, GOOGLE_PROVIDER } from './oauth/provider'
import { OAuthClient, OAuthClientSchema } from './oauth-server/oauth-client.schema'
import { PersonalTokensController } from './personal-tokens/personal-tokens.controller'
import { PersonalTokensService } from './personal-tokens/personal-tokens.service'
import {
  PersonalToken,
  PersonalTokenSchema,
  type PersonalTokenDocument,
} from './personal-tokens/schemas/personal-token.schema'
import { User, UserSchema, type UserDocument } from './schemas/user.schema'
import { SessionStore } from './session.store'

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      // A personal access token belongs to a person rather than to a project,
      // so it lives here beside the people rather than with the API keys.
      { name: PersonalToken.name, schema: PersonalTokenSchema },
      // Written, never read, and only by `PersonalTokensService.recordUse`: a
      // token an approval issued keeps its OAuth client's registration alive.
      // `OAuthServerModule` owns the collection and imports this module, so
      // the model is registered here too rather than imported back.
      { name: OAuthClient.name, schema: OAuthClientSchema },
      // Read only, and only by `KeyIdentityService`, so that `auth/me` can name
      // a key's project and environment rather than answer with their ids.
      // Registered here as `AssetsModule` registers the document models it
      // reads: `ProjectsModule` imports this one, so importing it back would be
      // a cycle.
      { name: Project.name, schema: ProjectSchema },
      { name: Environment.name, schema: EnvironmentSchema },
    ]),
    // An API key is a way to authenticate, so the module that owns
    // authentication is where the ways in are joined into `ActorGuard`. It is
    // also where `SecretHasher` comes from, so a token's secret is hashed with
    // a key's parameters and under a key's concurrency bound.
    KeysModule,
  ],
  controllers: [AuthController, PersonalTokensController],
  providers: [
    AuthService,
    KeyIdentityService,
    SessionStore,
    SessionGuard,
    ActorGuard,
    PersonalTokenGuard,
    PersonalTokensService,
    RateLimitGuard,
    OAuthSignInService,
    // Built from the configuration once, and `null` while the switch is off —
    // so a route can answer 404 and the test app can replace either by token.
    {
      provide: GITHUB_PROVIDER,
      useFactory: (config: ConfigService) => {
        const github = config.get().auth.github
        return github ? new GitHubProvider(github) : null
      },
      inject: [ConfigService],
    },
    {
      provide: GOOGLE_PROVIDER,
      useFactory: (config: ConfigService) => {
        const google = config.get().auth.google
        return google ? new GoogleProvider(google) : null
      },
      inject: [ConfigService],
    },
  ],
  // `/auth/*` is the only place `SessionGuard` is used on its own; every
  // project-scoped route guards with `ActorGuard`, which accepts a session or
  // a key. Sessions are read through the store, and neither is reimplemented
  // anywhere else.
  // `PersonalTokenGuard` is exported for the same reason `SessionGuard` is:
  // Nest builds `ActorGuard` in whichever module declares the controller using
  // it, and resolves its constructor there — so every half of it has to be
  // reachable from a module that imports this one.
  exports: [
    SessionStore,
    SessionGuard,
    ActorGuard,
    PersonalTokenGuard,
    PersonalTokensService,
    MongooseModule,
  ],
})
export class AuthModule implements OnApplicationBootstrap {
  constructor(
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(PersonalToken.name) private readonly tokens: Model<PersonalTokenDocument>,
  ) {}

  async onApplicationBootstrap() {
    // Mongoose builds these unique indexes in the background as soon as the
    // models compile. Waiting for them here means the very first registration
    // and the very first mint are already protected, rather than racing an
    // index that is still building — a duplicate `tokenId` would let one
    // token's secret unlock another person's account.
    await Promise.all([this.users.init(), this.tokens.init()])
  }
}
