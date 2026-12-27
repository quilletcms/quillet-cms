import type { ReferenceObject, SchemaObject } from '@nestjs/swagger'
import type { ZodType } from 'zod'
import { aboutViewSchema } from '../about/views.schema'
import {
  accessGroupViewSchema,
  accessLimitViewSchema,
  accessViewSchema,
} from '../access/views.schema'
import {
  assetPageSchema,
  assetReferencesViewSchema,
  assetReferenceUseSchema,
  assetUsageSchema,
  assetVariantsSchema,
  assetViewSchema,
  inlinedAssetSchema,
} from '../assets/views.schema'
import { folderListSchema, folderViewSchema } from '../assets/folders/views.schema'
import {
  authOptionsViewSchema,
  keyMeViewSchema,
  meViewSchema,
  personMeViewSchema,
  userViewSchema,
} from '../auth/views.schema'
import {
  mintedPersonalTokenViewSchema,
  personalTokenViewSchema,
} from '../auth/personal-tokens/views.schema'
import {
  authorizeRedirectViewSchema,
  authorizeRequestViewSchema,
  oauthClientViewSchema,
  oauthRevokeViewSchema,
  oauthTokenViewSchema,
} from '../auth/oauth-server/views.schema'
import {
  deliveryFolderMetaSchema,
  deliveryFolderSchema,
  deliveryItemSchema,
  deliveryListViewSchema,
  lakeFieldMetaSchema,
  resolvedAssetReferenceSchema,
  resolvedDocumentSchema,
  resolvedLakeMetaSchema,
  resolvedLakeSchema,
  resolvedMetaSchema,
  resolvedReferenceSchema,
  searchHitSchema,
  searchResultSchema,
} from '../delivery/views.schema'
import {
  documentPageSchema,
  documentVersionViewSchema,
  documentViewSchema,
  lakeFieldLocaleSchema,
  lakeFieldsViewSchema,
  lakeFieldViewSchema,
  publishBlockerSchema,
  publishImpactViewSchema,
  publishResponseSchema,
  publishResultSchema,
  referencesViewSchema,
  referenceUseSchema,
  reviewStatusSchema,
  translationStatusSchema,
  translationsViewSchema,
  versionPageSchema,
  workQueueItemSchema,
  workQueuePageSchema,
} from '../documents/views.schema'
import {
  environmentDeletionSchema,
  environmentDetailViewSchema,
  environmentViewSchema,
} from '../environments/views.schema'
import { livenessSchema, readinessSchema } from '../health/views.schema'
import {
  importCommitViewSchema,
  importFailureSchema,
  importStagedViewSchema,
  importStateViewSchema,
  importWarningSchema,
} from '../import/views.schema'
import { keyViewSchema, mintedKeyViewSchema } from '../keys/views.schema'
import { localeCatalogueSchema, localeViewSchema } from '../locales/views.schema'
import { previewTokenViewSchema } from '../preview/views.schema'
import { memberViewSchema, projectLimitsSchema, projectViewSchema } from '../projects/views.schema'
import {
  compareItemSchema,
  compareResponseSchema,
  promoteResponseSchema,
  promoteResultSchema,
  promotionPageSchema,
  promotionSummaryViewSchema,
  promotionViewSchema,
} from '../promotion/views.schema'
import {
  schemaSummarySchema,
  schemasViewSchema,
  validateResponseSchema,
  validateResultSchema,
} from '../schemas/views.schema'
import { searchReindexViewSchema } from '../search/views.schema'
import {
  bulkResponseSchema,
  bulkResultSchema,
  diffResponseSchema,
  diffResultSchema,
} from '../sync/views.schema'
import {
  createdWebhookViewSchema,
  deliveryAttemptSchema,
  deliveryDetailViewSchema,
  deliveryPageSchema,
  deliveryPayloadSchema,
  deliveryViewSchema,
  webhookLastDeliverySchema,
  webhookPauseSchema,
  webhookViewSchema,
} from '../webhooks/views.schema'
import { namedComponents } from './zod-to-openapi'

/**
 * The vocabulary of the contract: every response shape that has a name.
 *
 * Components rather than a shape inlined at each of the four operations that
 * answer it — the argument `errors.ts` makes for the envelopes applies here
 * too, and more so. A generated SDK reads one `ProjectView` type and one
 * function that decodes it; from a document that repeated the shape it would
 * write four anonymous structural twins the caller cannot pass between.
 *
 * Nested shapes are named as well, so a `_meta` or a listing entry is a type a
 * client can hold on its own rather than an anonymous object reachable only
 * through its parent.
 */
export const RESPONSE_VIEWS = {
  AboutView: aboutViewSchema,
  AccessGroupView: accessGroupViewSchema,
  AccessLimitView: accessLimitViewSchema,
  AccessView: accessViewSchema,
  AssetPage: assetPageSchema,
  AssetReferenceUse: assetReferenceUseSchema,
  AssetReferencesView: assetReferencesViewSchema,
  AssetUsage: assetUsageSchema,
  AssetVariants: assetVariantsSchema,
  AssetView: assetViewSchema,
  AuthOptionsView: authOptionsViewSchema,
  AuthorizeRedirectView: authorizeRedirectViewSchema,
  AuthorizeRequestView: authorizeRequestViewSchema,
  BulkResponse: bulkResponseSchema,
  BulkResult: bulkResultSchema,
  CompareItem: compareItemSchema,
  CompareResponse: compareResponseSchema,
  CreatedWebhookView: createdWebhookViewSchema,
  DeliveryAttempt: deliveryAttemptSchema,
  DeliveryDetailView: deliveryDetailViewSchema,
  DeliveryFolder: deliveryFolderSchema,
  DeliveryFolderMeta: deliveryFolderMetaSchema,
  DeliveryItem: deliveryItemSchema,
  DeliveryListing: deliveryListViewSchema,
  DeliveryPage: deliveryPageSchema,
  DeliveryPayload: deliveryPayloadSchema,
  DeliveryView: deliveryViewSchema,
  DiffResponse: diffResponseSchema,
  DiffResult: diffResultSchema,
  DocumentPage: documentPageSchema,
  DocumentView: documentViewSchema,
  EnvironmentDeletion: environmentDeletionSchema,
  EnvironmentDetailView: environmentDetailViewSchema,
  EnvironmentView: environmentViewSchema,
  FolderList: folderListSchema,
  FolderView: folderViewSchema,
  ImportCommitView: importCommitViewSchema,
  ImportFailure: importFailureSchema,
  ImportStagedView: importStagedViewSchema,
  ImportStateView: importStateViewSchema,
  ImportWarning: importWarningSchema,
  InlinedAsset: inlinedAssetSchema,
  KeyMeView: keyMeViewSchema,
  KeyView: keyViewSchema,
  LakeFieldLocale: lakeFieldLocaleSchema,
  LakeFieldMeta: lakeFieldMetaSchema,
  LakeFieldView: lakeFieldViewSchema,
  LakeFieldsView: lakeFieldsViewSchema,
  Liveness: livenessSchema,
  LocaleCatalogue: localeCatalogueSchema,
  LocaleView: localeViewSchema,
  MeView: meViewSchema,
  MemberView: memberViewSchema,
  MintedKeyView: mintedKeyViewSchema,
  MintedPersonalTokenView: mintedPersonalTokenViewSchema,
  OAuthClientView: oauthClientViewSchema,
  OAuthRevokeView: oauthRevokeViewSchema,
  OAuthTokenView: oauthTokenViewSchema,
  PersonMeView: personMeViewSchema,
  PersonalTokenView: personalTokenViewSchema,
  PreviewTokenView: previewTokenViewSchema,
  ProjectLimits: projectLimitsSchema,
  ProjectView: projectViewSchema,
  PromoteResponse: promoteResponseSchema,
  PromoteResult: promoteResultSchema,
  PromotionPage: promotionPageSchema,
  PromotionSummaryView: promotionSummaryViewSchema,
  PromotionView: promotionViewSchema,
  PublishBlocker: publishBlockerSchema,
  PublishImpactView: publishImpactViewSchema,
  PublishResponse: publishResponseSchema,
  PublishResult: publishResultSchema,
  Readiness: readinessSchema,
  ReferenceUse: referenceUseSchema,
  ReferencesView: referencesViewSchema,
  ResolvedAssetReference: resolvedAssetReferenceSchema,
  ResolvedDocument: resolvedDocumentSchema,
  ResolvedLake: resolvedLakeSchema,
  ResolvedLakeMeta: resolvedLakeMetaSchema,
  ResolvedMeta: resolvedMetaSchema,
  ResolvedReference: resolvedReferenceSchema,
  ReviewStatus: reviewStatusSchema,
  SchemaSummary: schemaSummarySchema,
  SchemasView: schemasViewSchema,
  SearchHit: searchHitSchema,
  SearchReindexView: searchReindexViewSchema,
  SearchResult: searchResultSchema,
  TranslationStatus: translationStatusSchema,
  TranslationsView: translationsViewSchema,
  UserView: userViewSchema,
  ValidateResponse: validateResponseSchema,
  ValidateResult: validateResultSchema,
  VersionPage: versionPageSchema,
  VersionView: documentVersionViewSchema,
  WebhookLastDelivery: webhookLastDeliverySchema,
  WebhookPause: webhookPauseSchema,
  WebhookView: webhookViewSchema,
  WorkQueueItem: workQueueItemSchema,
  WorkQueuePage: workQueuePageSchema,
} as const satisfies Record<string, ZodType>

export type ViewName = keyof typeof RESPONSE_VIEWS

/** A reference to one of them, for a route's success response. */
export function view(name: ViewName): SchemaObject & ReferenceObject {
  return { $ref: `#/components/schemas/${name}` }
}

/** The same, for a route that answers a bare array of them. */
export function viewArray(name: ViewName): SchemaObject {
  return { type: 'array', items: view(name) }
}

/**
 * The `components.schemas` entry for every view above.
 *
 * Converted in one pass rather than one schema at a time, because that is what
 * lets a shape nested inside another become a `$ref` to its own component
 * instead of a second copy of it.
 */
export function viewComponents(): Record<string, SchemaObject> {
  return namedComponents(RESPONSE_VIEWS)
}
