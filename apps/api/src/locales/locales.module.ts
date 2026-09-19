import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { KeysModule } from '../keys/keys.module'
import { LocalesController } from './locales.controller'

/**
 * The catalogue route, and nothing else.
 *
 * `AuthModule` and `KeysModule` for `ActorGuard`: it is built from
 * `SessionGuard`, `ApiKeyGuard` and `PersonalTokenGuard`, and Nest resolves a
 * guard's dependencies in the module that declares the controller, so all
 * three have to be reachable from here. No providers: the catalogue is a
 * constant, and `ProjectsService` imports it as data rather than asking a
 * service.
 */
@Module({
  imports: [AuthModule, KeysModule],
  controllers: [LocalesController],
})
export class LocalesModule {}
