import { Module, type OnApplicationBootstrap } from '@nestjs/common'
import { InjectModel, MongooseModule } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { ConfigService } from '../config/config.module'
import { Environment, EnvironmentSchema } from '../environments/schemas/environment.schema'
import { Project, ProjectSchema } from '../projects/schemas/project.schema'
import { Clock } from './clock'
import { WebhookDeliverer } from './deliverer'
import { DnsResolver } from './dns-resolver'
import { WebhookHttpClient } from './http-client'
import { LeaderLease } from './lease'
import { WebhooksOutbox } from './outbox'
import { DeliveryRunner } from './runner'
import {
  WebhookDelivery,
  WebhookDeliverySchema,
  type WebhookDeliveryDocument,
} from './schemas/webhook-delivery.schema'
import {
  WebhookSubscription,
  WebhookSubscriptionSchema,
  type WebhookSubscriptionDocument,
} from './schemas/webhook-subscription.schema'
import { SecretBox } from './secret-box'
import { WebhookWakeup } from './wakeup'
import { WebhookWorker } from './worker'

/**
 * The half of webhooks that producers and the worker need, with no project
 * routing in it.
 *
 * It deliberately imports no feature module: `ProjectsModule` has to raise
 * `environment.created`, `DocumentsModule` and `SyncModule` the content
 * events, `AssetsModule` the asset ones — and every one of them importing a
 * module that imported `ProjectsModule` back would be a cycle. The `Project`
 * and `Environment` models are registered again here for the same reason:
 * the envelope needs a slug and a key, and `forFeature` on a schema already
 * compiled elsewhere shares the model rather than making a second one.
 * `WebhooksModule` is the other half: the controller behind `ProjectRoleGuard`.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: WebhookSubscription.name, schema: WebhookSubscriptionSchema },
      { name: WebhookDelivery.name, schema: WebhookDeliverySchema },
      { name: Project.name, schema: ProjectSchema },
      { name: Environment.name, schema: EnvironmentSchema },
    ]),
  ],
  providers: [
    {
      provide: SecretBox,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => new SecretBox(config.get().webhooks.secretKey),
    },
    Clock,
    DeliveryRunner,
    DnsResolver,
    LeaderLease,
    WebhookDeliverer,
    WebhookHttpClient,
    WebhookWakeup,
    WebhookWorker,
    WebhooksOutbox,
  ],
  exports: [
    Clock,
    DeliveryRunner,
    DnsResolver,
    SecretBox,
    WebhookDeliverer,
    WebhookHttpClient,
    WebhookWakeup,
    WebhookWorker,
    WebhooksOutbox,
    MongooseModule,
  ],
})
export class WebhooksCoreModule implements OnApplicationBootstrap {
  constructor(
    @InjectModel(WebhookSubscription.name)
    private readonly subscriptions: Model<WebhookSubscriptionDocument>,
    @InjectModel(WebhookDelivery.name) private readonly deliveries: Model<WebhookDeliveryDocument>,
  ) {}

  async onApplicationBootstrap() {
    // Waited for, as every other module does: the worker's claim query and the
    // listing's keyset are these indexes, and the TTL is the retention policy.
    await Promise.all([this.subscriptions.init(), this.deliveries.init()])
  }
}
