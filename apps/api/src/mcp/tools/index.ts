import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Injectable } from '@nestjs/common'
import { AssetsService } from '../../assets/assets.service'
import { AssetFoldersService } from '../../assets/folders/asset-folders.service'
import type { Actor } from '../../auth/actor'
import { ConfigService } from '../../config/config.module'
import { DocumentsQueryService } from '../../documents/documents-query.service'
import { DocumentsService } from '../../documents/documents.service'
import { PublishImpactService } from '../../documents/publish-impact.service'
import { PublishingService } from '../../documents/publishing.service'
import { TranslationsService } from '../../documents/translations.service'
import { WorkQueueService } from '../../documents/work-queue.service'
import { EnvironmentsService } from '../../environments/environments.service'
import { ProjectsService } from '../../projects/projects.service'
import { SchemaValidationService } from '../../schemas/schema-validation.service'
import { SchemasService } from '../../schemas/schemas.service'
import { registerAssetTools } from './assets.tools'
import { registerChatGptTools } from './chatgpt.tools'
import { registerDocumentReadTools } from './documents-read.tools'
import { registerDocumentWriteTools } from './documents-write.tools'
import { registerProjectTools } from './projects.tools'
import { registerPublishingTools } from './publishing.tools'
import { registerSchemaTools } from './schemas.tools'
import { ToolContextResolver } from './tool-context'

/**
 * Every service a tool calls, in one injectable, so `McpServerFactory` takes
 * one dependency rather than a constructor that grows with each tool file.
 *
 * The services the controllers call, and only those (§6.3): a tool is the
 * controller's handler with a different transport in front of it, never a
 * request to the API over HTTP. `context` is the guards' half; `config` is
 * where ChatGPT's `search` and `fetch` learn the dashboard's origin, for the
 * links they cite.
 */
@Injectable()
export class ToolServices {
  constructor(
    readonly context: ToolContextResolver,
    readonly projects: ProjectsService,
    readonly environments: EnvironmentsService,
    readonly schemas: SchemasService,
    readonly schemaValidation: SchemaValidationService,
    readonly queries: DocumentsQueryService,
    readonly translations: TranslationsService,
    readonly workQueue: WorkQueueService,
    readonly documents: DocumentsService,
    readonly publishing: PublishingService,
    readonly impacts: PublishImpactService,
    readonly assets: AssetsService,
    readonly assetFolders: AssetFoldersService,
    readonly config: ConfigService,
  ) {}
}

/**
 * Registers every tool `actor` may be offered on `server`.
 *
 * Which ones that is, is each tool's own `scope` (`defineTool`), so this only
 * calls every file's `register…` in turn; the order is the order a client
 * lists them in.
 */
export function registerTools(server: McpServer, actor: Actor, services: ToolServices): void {
  registerProjectTools(server, actor, services)
  registerSchemaTools(server, actor, services)
  registerDocumentReadTools(server, actor, services)
  registerDocumentWriteTools(server, actor, services)
  registerPublishingTools(server, actor, services)
  registerAssetTools(server, actor, services)
  registerChatGptTools(server, actor, services)
}
