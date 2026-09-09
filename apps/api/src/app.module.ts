import { Module } from '@nestjs/common'
import { ConfigModule } from './config/config.module'
import { MongoModule } from './db/mongo.module'
import { RedisModule } from './db/redis.module'
import { HealthController } from './health/health.controller'

@Module({
  imports: [ConfigModule, MongoModule, RedisModule],
  controllers: [HealthController],
})
export class AppModule {}
