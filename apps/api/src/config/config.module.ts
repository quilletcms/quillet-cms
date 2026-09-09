import { Global, Module } from '@nestjs/common'
import { parseConfig, type AppConfig } from './config.schema'

/** Injectable, already-validated view of the process environment. */
export class ConfigService {
  constructor(private readonly config: AppConfig) {}

  get(): AppConfig {
    return this.config
  }
}

@Global()
@Module({
  providers: [
    {
      provide: ConfigService,
      // Parsed when the module is instantiated, never at import time: tests set
      // `process.env` before compiling the testing module.
      useFactory: () => new ConfigService(parseConfig(process.env)),
    },
  ],
  exports: [ConfigService],
})
export class ConfigModule {}
