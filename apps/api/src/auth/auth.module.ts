import { Module, type OnApplicationBootstrap } from '@nestjs/common'
import { InjectModel, MongooseModule } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { AuthController } from './auth.controller'
import { AuthService } from './auth.service'
import { RateLimitGuard } from './guards/rate-limit.guard'
import { SessionGuard } from './guards/session.guard'
import { User, UserSchema, type UserDocument } from './schemas/user.schema'
import { SessionStore } from './session.store'

@Module({
  imports: [MongooseModule.forFeature([{ name: User.name, schema: UserSchema }])],
  controllers: [AuthController],
  providers: [AuthService, SessionStore, SessionGuard, RateLimitGuard],
  // Later slices guard their own routes with `SessionGuard` and read sessions
  // through the store; neither should be reimplemented anywhere else.
  exports: [SessionStore, SessionGuard, MongooseModule],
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
