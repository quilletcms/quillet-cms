import { ShutdownSignal } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { SwaggerModule } from '@nestjs/swagger'
import { AppModule } from './app.module'
import { configureApp } from './app.setup'
import { installSignalHandlers } from './app/lifecycle'
import { servedRoles } from './app/roles'
import { JsonLogger } from './common/logging/logger'
import { hasDashboardBuild } from './dashboard/dashboard.config'
import { parseConfig } from './config/config.schema'
import { buildOpenApiDocument } from './openapi'

/** Where a developer reads the API, and nowhere near the delivery surface. */
const DOCS_PATH = 'api/docs'

async function bootstrap() {
  // Validate before anything else: a bad environment must crash here, listing
  // every offending variable, rather than half-start and fail on first request.
  const config = parseConfig(process.env)
  // Replaces Nest's own logger, so even the framework's boot lines are JSON.
  const logger = new JsonLogger({ level: config.logLevel })
  const app = await NestFactory.create(AppModule, {
    logger,
    // Replaced by `JsonBodyMiddleware`, which is sized from `JSON_BODY_LIMIT`
    // and reports a body it cannot read through this API's exception filter
    // rather than through Express's default error page.
    bodyParser: false,
  })
  // Shared with the test harness, so what the suite exercises is what runs.
  configureApp(app)

  // Off in production. The committed `openapi.json` is the contract clients are
  // built from; this is the same document rendered for whoever is working on it,
  // and a browsable index of every route is not something a public deployment
  // needs to serve. Mounted here rather than in `configureApp` so no test ever
  // asserts against a surface production does not have. Nor on an instance that
  // does not serve the API (§8): Swagger registers on Express directly, ahead
  // of `RoleGateMiddleware`, and would be the one page under `/api` still
  // answering there.
  if (process.env.NODE_ENV !== 'production' && config.serve.api) {
    SwaggerModule.setup(DOCS_PATH, app, buildOpenApiDocument(app))
  }

  // `SIGTERM` and `SIGINT` — the two an orchestrator and a terminal send — get
  // the graceful sequence: fail the probe, stop accepting, drain, then close.
  // The rest are handled by Nest's own hooks, which close immediately; nothing
  // sends them in normal operation, and a `SIGQUIT` is a request to stop being
  // careful.
  installSignalHandlers(app)
  app.enableShutdownHooks([ShutdownSignal.SIGHUP, ShutdownSignal.SIGQUIT])

  await app.listen(config.port)

  // The one line an ordinary start prints. Nest's own boot lines say a hundred
  // things about the framework and nothing about this deployment, so they are
  // written at `debug`; this says what someone actually needs to know — where
  // the instance is, where an asset's bytes go, and which of the API, the
  // dashboard and MCP it answers (§8). A dashboard switched on over a missing
  // build is left out: `DashboardModule` has already said why — and when that
  // was the only role switched on, the line says `nothing` rather than trailing
  // off, because an instance that boots and answers only its probes is exactly
  // the one this line has to make obvious.
  const roles = servedRoles(config, hasDashboardBuild(config.dashboardDist))
  logger.log(
    `Listening on ${config.baseUrl} — assets on ${config.assets.backend}, ` +
      `serving ${roles.join(', ') || 'nothing'}`,
    'Quillet',
  )
}

void bootstrap()
