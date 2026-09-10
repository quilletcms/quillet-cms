import { NestFactory } from '@nestjs/core'
import { SwaggerModule } from '@nestjs/swagger'
import { AppModule } from './app.module'
import { configureApp } from './app.setup'
import { JsonLogger } from './common/logging/logger'
import { parseConfig } from './config/config.schema'
import { buildOpenApiDocument } from './openapi'

/** Where a developer reads the API, and nowhere near the delivery surface. */
const DOCS_PATH = 'api/docs'

async function bootstrap() {
  // Validate before anything else: a bad environment must crash here, listing
  // every offending variable, rather than half-start and fail on first request.
  const config = parseConfig(process.env)
  // Replaces Nest's own logger, so even the framework's boot lines are JSON.
  const app = await NestFactory.create(AppModule, {
    logger: new JsonLogger({ level: config.logLevel }),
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

  app.enableShutdownHooks()
  await app.listen(config.port)
}

void bootstrap()
