import { Module, type OnApplicationBootstrap } from '@nestjs/common'
import { InjectModel, MongooseModule } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { ApiKeyGuard } from './guards/api-key.guard'
import { KeysService } from './keys.service'
import { ApiKey, ApiKeySchema, type ApiKeyDocument } from './schemas/api-key.schema'

/**
 * API keys as a way to *authenticate*, with no controller of its own.
 *
 * It deliberately imports nothing: `AuthModule` needs `ApiKeyGuard` to build
 * `ActorGuard`, and `ProjectsModule` — which hosts `KeysController`, because
 * every key route is project-scoped and guarded by `ProjectRoleGuard` — needs
 * `KeysService`. Keeping this module a leaf is what stops those two from
 * becoming a cycle.
 */
@Module({
  imports: [MongooseModule.forFeature([{ name: ApiKey.name, schema: ApiKeySchema }])],
  providers: [KeysService, ApiKeyGuard],
  exports: [KeysService, ApiKeyGuard, MongooseModule],
})
export class KeysModule implements OnApplicationBootstrap {
  constructor(@InjectModel(ApiKey.name) private readonly keys: Model<ApiKeyDocument>) {}

  async onApplicationBootstrap() {
    // Mongoose builds the unique `keyId` index in the background as soon as the
    // model compiles. Waiting here means the very first mint is already
    // protected, rather than racing an index that is still building — a
    // duplicate key id would let one key's secret unlock another's project.
    await this.keys.init()
  }
}
