import { Module, type OnApplicationBootstrap } from '@nestjs/common'
import { InjectModel, MongooseModule } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { KeysModule } from '../keys/keys.module'
import { AuthController } from './auth.controller'
import { AuthService } from './auth.service'
import { ActorGuard } from './guards/actor.guard'
import { RateLimitGuard } from './guards/rate-limit.guard'
import { SessionGuard } from './guards/session.guard'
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
  providers: [AuthService, SessionStore, SessionGuard, ActorGuard, RateLimitGuard],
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
