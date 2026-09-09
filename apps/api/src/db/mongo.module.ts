import { Global, Module } from '@nestjs/common'
import { MongooseModule } from '@nestjs/mongoose'
import { ConfigService } from '../config/config.module'

@Global()
@Module({
  imports: [
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      // `autoIndex` is on by default, but only outside production — spelled
      // out so every environment builds the same indexes, and a unique
      // constraint is never quietly missing where it matters most.
      useFactory: (config: ConfigService) => ({ uri: config.get().mongoUri, autoIndex: true }),
    }),
  ],
  exports: [MongooseModule],
})
export class MongoModule {}
