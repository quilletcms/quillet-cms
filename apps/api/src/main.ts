import { NestFactory } from '@nestjs/core'
import { AppModule } from './app.module'
import { configureApp } from './app.setup'
import { JsonLogger } from './common/logging/logger'
import { parseConfig } from './config/config.schema'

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
  app.enableShutdownHooks()
  await app.listen(config.port)
}

void bootstrap()
