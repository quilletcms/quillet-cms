import { Module } from '@nestjs/common'
import { ConfigModule } from '../config/config.module'
import { PreviewTokenSigner } from './preview-token'

/**
 * The signer alone, and nothing else.
 *
 * Its own module for the reason `WebhooksCoreModule` is: `DeliveryModule`
 * needs to *check* a token and `PreviewModule` needs to *mint* one, and
 * delivery deliberately imports no `AuthModule` — a module that carried the
 * mint route would drag `ActorGuard` and `SessionGuard` into reach of the
 * public read API, which is exactly the property `delivery.module.ts` spends
 * a paragraph protecting.
 */
@Module({
  imports: [ConfigModule],
  providers: [PreviewTokenSigner],
  exports: [PreviewTokenSigner],
})
export class PreviewCoreModule {}
