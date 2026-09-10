import { Global, Module } from '@nestjs/common'
import { MongooseModule } from '@nestjs/mongoose'
import { ConfigService } from '../config/config.module'

@Global()
@Module({
  imports: [
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      // Off in production, on everywhere else, and spelled out rather than
      // left to mongoose's default so the two halves of that sentence are
      // visible together.
      //
      // Lazy index building is fine for a laptop and wrong for a deployment:
      // the index arrives when whichever pod served the first write got round
      // to it, so the writes *before* it ran against a collection that had no
      // unique constraint — and a duplicate accepted then is a duplicate no
      // later build can remove. In production the indexes are built ahead of
      // the rollout by `npm run migrate` (spec §12.3), which is idempotent and
      // finishes before any new pod takes traffic.
      useFactory: (config: ConfigService) => ({
        uri: config.get().mongoUri,
        autoIndex: process.env.NODE_ENV !== 'production',
      }),
    }),
  ],
  exports: [MongooseModule],
})
export class MongoModule {}
