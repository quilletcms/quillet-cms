import { Injectable, Logger, Module, type OnModuleInit } from '@nestjs/common'
import type { AbstractHttpAdapter, ApplicationConfig } from '@nestjs/core'
import {
  AbstractLoader,
  ExpressLoader,
  ServeStaticModule,
  type ServeStaticModuleOptions,
} from '@nestjs/serve-static'
import type { ServerResponse } from 'node:http'
import { join, sep } from 'node:path'
import { ConfigService } from '../config/config.module'
import { hasDashboardBuild } from './dashboard.config'

/**
 * The paths the API owns, and the SPA fallback must never answer.
 *
 * Express 5 (Nest 12) matches these with path-to-regexp v8, where a wildcard
 * has to be named and braces make it optional: `'/api/{*path}'` covers `/api`
 * itself as well as everything under it, which the Express 4 `'/api/(.*)'`
 * spelling no longer does — it is not valid syntax there at all. `/api/docs`
 * (Swagger, outside production) is covered by the first entry.
 *
 * What this list protects is not the routes themselves — those are registered
 * before the fallback and win on their own — but the *misses*: a `/api/v1/typo`
 * has to come back as this API's JSON 404 rather than as a page, or the client
 * that made the typo gets a parse error naming nothing.
 */
const API_PATHS = ['/api/{*path}', '/d/{*path}', '/healthz', '/readyz']

/**
 * `ExpressLoader`, minus its assumption that there is an HTTP server.
 *
 * `ServeStaticModule` calls `register` from its init hook unconditionally, and
 * the first thing `ExpressLoader.register` does is dereference the adapter —
 * so booting `AppModule` as an application *context*, which has no adapter at
 * all, dies on a module the context has no use for. That is exactly what the
 * index migration does (`scripts/migrate.ts`), and it is the deploy hook whose
 * failure stops a rollout: without this, every deployment fails at the
 * migration and nothing in the test suite notices, because a testing module
 * always has an adapter.
 *
 * Registering nothing is the whole behaviour: there is no HTTP server for
 * static files to be served *through*. It is deliberately narrower than
 * swapping in the no-op loader wholesale — see the pinning below.
 */
@Injectable()
class HttpOnlyExpressLoader extends ExpressLoader {
  override register(
    // Widened from `ExpressLoader`'s own signature, which promises an adapter
    // that an application context does not have.
    httpAdapter: AbstractHttpAdapter | null,
    config: ApplicationConfig,
    optionsArr: ServeStaticModuleOptions[],
  ): void {
    if (!httpAdapter) return
    super.register(httpAdapter, config, optionsArr)
  }
}

/** A year, which is what a filename containing a content hash is good for. */
const IMMUTABLE = 'public, max-age=31536000, immutable'

/**
 * Serves the built dashboard from this process, at `/`.
 *
 * One origin for the app and the API it calls (spec §12.1) is what lets the
 * session cookie be `SameSite=Lax` and need no CORS at all — the management API
 * deliberately allows no cross-origin access, so a dashboard served from
 * anywhere else could not sign in. It is also one image and one process to
 * deploy instead of two.
 *
 * When there is no build to serve, this registers nothing: an API without a
 * dashboard is a supported way to run (the CLI and the delivery SDK do not need
 * one), and a deployment that fails to boot because a front-end build did not
 * run would be a poor trade for it.
 */
@Module({
  imports: [
    ServeStaticModule.forRootAsync({
      // The loader, pinned rather than detected. `@nestjs/serve-static` picks
      // one by looking at `HttpAdapterHost` as its providers are created, and a
      // testing module creates them *before* an HTTP adapter is attached — so
      // it finds none and quietly installs the no-op loader, serving nothing.
      // Under `NestFactory` the same code finds Express and works, which is the
      // worst version of this: a suite that proves the dashboard is served
      // would be impossible to write, and the one place it breaks is the
      // deployment. This application is `platform-express` and nothing else,
      // so there is nothing to detect.
      extraProviders: [{ provide: AbstractLoader, useClass: HttpOnlyExpressLoader }],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const dist = config.get().dashboardDist
        // An empty array is the "serve nothing" answer: the loader iterates it,
        // so no middleware and no fallback route are added at all.
        if (!hasDashboardBuild(dist)) return []

        const assets = join(dist, 'assets') + sep
        return [
          {
            rootPath: dist,
            exclude: API_PATHS,
            serveStaticOptions: {
              index: 'index.html',
              setHeaders: (res: ServerResponse, path: string) => {
                // Everything under `assets/` is named with a content hash by
                // Vite, so its URL changes whenever its bytes do and it can be
                // cached forever. Everything else — `index.html` above all,
                // which names those hashed files — must be revalidated, or a
                // deploy reaches a returning browser only once its cache
                // decides to expire. `no-cache` still allows a 304.
                res.setHeader('Cache-Control', path.startsWith(assets) ? IMMUTABLE : 'no-cache')
              },
            },
          },
        ]
      },
    }),
  ],
})
export class DashboardModule implements OnModuleInit {
  private readonly logger = new Logger(DashboardModule.name)

  constructor(private readonly config: ConfigService) {}

  /**
   * Says once, at boot, that this process is serving no dashboard.
   *
   * Not a warning: an API-only deployment is legitimate. But "the dashboard is
   * a 404" and "the front-end build did not run" look identical from outside,
   * and this line — with the directory that was looked in — is what separates
   * them without a shell in the container.
   */
  onModuleInit() {
    const dist = this.config.get().dashboardDist
    if (hasDashboardBuild(dist)) return
    this.logger.log(`dashboard.disabled: no dashboard build at ${dist}, serving the API only`)
  }
}
