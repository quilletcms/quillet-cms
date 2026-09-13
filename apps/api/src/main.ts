import { ShutdownSignal } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { SwaggerModule } from '@nestjs/swagger'
import { AppModule } from './app.module'
import { configureApp } from './app.setup'
import { installSignalHandlers } from './app/lifecycle'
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
  // asserts against a surface production does not have.
  if (process.env.NODE_ENV !== 'production') {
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
  // the API is, where an asset's bytes go, and whether there is a dashboard to
  // serve at `/` or only the API.
  logger.log(
    `Listening on ${config.baseUrl} — assets on ${config.assets.backend}, ` +
      `${hasDashboardBuild(config.dashboardDist) ? 'serving the dashboard' : 'API only, no dashboard build'}`,
    'Quillet',
  )
}

void bootstrap()
