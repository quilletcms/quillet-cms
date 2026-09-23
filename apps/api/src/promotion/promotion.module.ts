import { Module } from '@nestjs/common'
import { MongooseModule } from '@nestjs/mongoose'
import { Promotion, PromotionSchema } from './schemas/promotion.schema'

/**
 * The promotion slice, starting as the collection alone.
 *
 * `MongooseModule.forFeature` is exported rather than kept private because two
 * modules read the collection and neither of them is this one: the environment
 * deletion drops an environment's records (R11), and the migration reconciles
 * its indexes by walking every model on the connection (R12).
 */
@Module({
  imports: [MongooseModule.forFeature([{ name: Promotion.name, schema: PromotionSchema }])],
  exports: [MongooseModule],
})
export class PromotionModule {}
