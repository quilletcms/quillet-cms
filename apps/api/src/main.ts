import { NestFactory } from '@nestjs/core'
import { AppModule } from './app.module'
import { parseConfig } from './config/config.schema'

async function bootstrap() {
  // Validate before anything else: a bad environment must crash here, listing
  // every offending variable, rather than half-start and fail on first request.
  const config = parseConfig(process.env)
  const app = await NestFactory.create(AppModule)
  app.enableShutdownHooks()
  await app.listen(config.port)
}

void bootstrap()
