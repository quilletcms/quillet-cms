import { Module } from '@nestjs/common'
import { ProjectsModule } from '../projects/projects.module'
import { DeliveryCacheService } from './delivery-cache.service'

/**
 * The delivery cache alone, so two listeners can retire the same answers.
 *
 * `SearchIndexListener` bumps the environment's generation after its own write
 * (§6.6) — which is what makes the order it and `DeliveryInvalidationListener`
 * run in irrelevant — and it cannot reach `DeliveryCacheService` through
 * `DeliveryModule` without importing a module full of public controllers. The
 * split is `PreviewCoreModule`'s, for the same reason: a module that is only a
 * capability should not drag a surface along with it.
 *
 * `ProjectsModule` supplies the `Project` and `Document` models the service
 * reads; Redis is global.
 */
@Module({
  imports: [ProjectsModule],
  providers: [DeliveryCacheService],
  exports: [DeliveryCacheService],
})
export class DeliveryCacheModule {}
