import { Module, type OnApplicationBootstrap } from '@nestjs/common'
import { InjectModel, MongooseModule } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { ConfigService } from '../config/config.module'
import { KeysModule } from '../keys/keys.module'
import { AuthController } from './auth.controller'
import { AuthService } from './auth.service'
import { ActorGuard } from './guards/actor.guard'
import { RateLimitGuard } from './guards/rate-limit.guard'
import { SessionGuard } from './guards/session.guard'
import { GitHubProvider } from './oauth/github.provider'
import { GoogleProvider } from './oauth/google.provider'
import { OAuthSignInService } from './oauth/oauth-sign-in.service'
import { GITHUB_PROVIDER, GOOGLE_PROVIDER } from './oauth/provider'
import { User, UserSchema, type UserDocument } from './schemas/user.schema'
import { SessionStore } from './session.store'

@Module({
  imports: [
    MongooseModule.forFeature([{ name: User.name, schema: UserSchema }]),
    // An API key is a way to authenticate, so the module that owns
    // authentication is where the two ways are joined into `ActorGuard`.
    KeysModule,
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    SessionStore,
    SessionGuard,
    ActorGuard,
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
  exports: [SessionStore, SessionGuard, ActorGuard, MongooseModule],
})
export class AuthModule implements OnApplicationBootstrap {
  constructor(@InjectModel(User.name) private readonly users: Model<UserDocument>) {}

  async onApplicationBootstrap() {
    // Mongoose builds the unique email index in the background as soon as the
    // model compiles. Waiting for it here means the very first registration is
    // already protected, rather than racing an index that is still building.
    await this.users.init()
  }
}
