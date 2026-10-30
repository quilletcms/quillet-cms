import { Injectable, Logger, Module, type OnModuleInit } from '@nestjs/common'
import type { AbstractHttpAdapter, ApplicationConfig } from '@nestjs/core'
import {
  AbstractLoader,
  ExpressLoader,
  ServeStaticModule,
  type ServeStaticModuleOptions,
} from '@nestjs/serve-static'
import type { Express, NextFunction, Request, Response } from 'express'
import type { ServerResponse } from 'node:http'
import { extname, join, sep } from 'node:path'
import { ConfigService } from '../config/config.module'
import { hasDashboardBuild } from './dashboard.config'

/**
 * The prefixes the API owns, as its controllers mount them.
 *
 * `/.well-known` among them since the authorization server (design §5.1): its
 * documents are API routes, and a miss there — an MCP client falling back to
 * `openid-configuration` — has to be a JSON 404, not a 200 of HTML that the
 * client then fails to parse. Nothing the dashboard serves lives under it.
 *
 * `/mcp` for the same reason (§6.1). The endpoint itself is a registered route
 * and wins on its own, but `/mcp/` or `/mcp/sse` — a client configured with a
 * trailing slash, or one still trying the old SSE transport's path — is a miss
 * the shell would otherwise answer 200 with a page, which reads to the client
 * as a server that is up and speaking nonsense rather than as a wrong URL. A
 * prefix rather than an exact path because the misses are exactly what is
 * under it, and the dashboard has no route there to lose.
 */
const API_PREFIXES = ['/api', '/d', '/.well-known', '/mcp']

/** The paths the API owns exactly. */
const API_EXACT = ['/healthz', '/readyz']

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
const API_PATHS = [...API_PREFIXES.map((prefix) => `${prefix}/{*path}`), ...API_EXACT]

/**
 * The request path with its escapes resolved, for the rules that read it.
 *
 * Express does not decode `req.path` before matching, so `/robots%2Etxt`
 * reaches these rules as three characters where the dot should be and looks
 * like an extensionless route. Nothing dangerous follows from that —
 * `express.static` still serves only files that exist, and the fallback only
 * ever sends a fixed `index.html` — but a crawler asking for a file should not
 * be handed a page.
 *
 * A lone `%` is not a valid escape and `decodeURIComponent` throws on it, so
 * the undecodable path answers for itself: it is still the thing that was
 * asked for, and it contains no hidden dot by definition.
 */
function decodedPath(path: string): string {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

/** Whether a path belongs to the API rather than to the dashboard. */
function isApiPath(path: string): boolean {
  return (
    API_EXACT.includes(path) ||
    API_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))
  )
}

/**
 * The top-level paths the dashboard's router owns.
 *
 * Enumerated from `apps/dashboard/src/routes`: `_app/index.tsx` (`/` itself),
 * `login.tsx`, `register.tsx`, `oauth.authorize.tsx` (the approval page an MCP
 * client opens, outside the signed-in shell), `_app/account.tsx`,
 * `_app/projects.new.tsx` and the whole `_app/p.$project` tree. `_app` is a
 * pathless layout and contributes no segment of its own, so these six names
 * plus the root are the entire public surface. A route added to that tree
 * belongs here too — which is the one maintenance cost of this rule, and the
 * reason the list is named rather than inlined into the pattern below.
 */
const APP_ROUTES = ['account', 'login', 'oauth', 'register', 'p', 'projects'] as const

/**
 * A final segment carrying no extension — with `%2E` counted as the dot it is.
 *
 * `renderPath` is a pattern rather than a predicate, so this is where the
 * encoded case has to be handled: `decodedPath` covers the other rule below,
 * and an alternation that accepted `robots%2Etxt` here would answer it with
 * `index.html` before anything else was consulted.
 */
const NO_EXTENSION = '(?:(?!%2[eE])[^/.])*'

/**
 * The paths the SPA fallback answers for.
 *
 * Two alternatives, and the first is what makes the second safe. A path under
 * an app route is the app's, whatever its last segment looks like: a document
 * key may contain a dot (`key.util.ts`'s `SEGMENT` allows one), so
 * `/p/acme/docs/landing/hero.md` is a deep link to the document `landing/hero.md`
 * and a reader reloading that page must get the application. Everything else
 * gets the shell only if its final segment carries no dot.
 *
 * `@nestjs/serve-static` otherwise sends `index.html` for every path its
 * `exclude` list does not cover, which is right for a route and wrong for a
 * file. `/robots.txt` answered as HTML with a 200 is a robots file a crawler
 * reads as "allow everything"; `/favicon.ico` answered as HTML is an icon the
 * browser fails to parse and asks for again on the next page.
 *
 * Files the build *does* ship are unaffected — `express.static` runs before
 * this and serves them — so this only ever decides what a miss looks like.
 */
const SPA_FALLBACK = new RegExp(
  `^/(?:${APP_ROUTES.join('|')})(?:/|$)` + '|' + `^/(?:[^?]*/)?${NO_EXTENSION}$`,
)

/** A path whose final segment carries an extension: a request for a file. */
const FILE_REQUEST = /\/[^/]*\.[^/]*$/

/** What an unknown file path is told, instead of being handed the application. */
const NO_SUCH_FILE = { error: 'not_found', message: 'No such file.' } as const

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
    // Nothing to serve is nothing to 404 about: an API-only deployment
    // registers no dashboard at all, and this route would be the module
    // claiming a surface it is not serving.
    if (optionsArr.length === 0) return

    // After `super`, deliberately: the static middleware and the SPA fallback
    // are both registered by the call above, so a request only reaches this
    // when neither answered it. Two kinds arrive here and they want different
    // answers — an unknown `/api/v1/...` is this API's own 404 and keeps its
    // own message, and an unknown file is this one.
    //
    // Registered on the Express instance rather than through the adapter, the
    // way `ExpressLoader.register` registers its own fallback: Nest's adapter
    // signature makes `next` optional (`next?: Function`), and a handler that
    // has to guard a `next` Express always passes would be a branch that can
    // only ever hang a request.
    const app = httpAdapter.getInstance<Express>()
    app.get('/{*path}', (req: Request, res: Response, next: NextFunction) => {
      // Decoded for both questions: an encoded dot hides an extension, and an
      // encoded slash hides the prefix that says whose 404 this is.
      const path = decodedPath(req.path)
      if (!FILE_REQUEST.test(path) || isApiPath(path)) {
        next()
        return
      }
      res.status(404).json(NO_SUCH_FILE)
    })
  }
}

/** A year, which is what a filename containing a content hash is good for. */
const IMMUTABLE = 'public, max-age=31536000, immutable'

/**
 * What every page of the dashboard says about being framed: never, by anyone.
 *
 * The approval page an MCP client opens (design §5.3) has one button that
 * hands a credential to an app, which is exactly the page a clickjacker puts
 * in an invisible frame under a decoy — and it is a deep link served by the
 * same fallback as every other route, so the refusal goes on the shell as a
 * whole rather than on one route. Nothing frames the dashboard, so nothing
 * is lost by it.
 *
 * Both headers, because they cover different browsers: `frame-ancestors` is
 * the standard and wins where it is understood, `X-Frame-Options` is what an
 * older one still reads. The policy is that one directive and nothing more —
 * a `default-src` here would be a decision about scripts and styles that this
 * rule has no business making.
 */
const FRAME_HEADERS = {
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'",
} as const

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
        const { dashboardDist: dist, serve } = config.get()
        // An empty array is the "serve nothing" answer: the loader iterates it,
        // so no middleware and no fallback route are added at all. Both reasons
        // end here — `SERVE_DASHBOARD=off` (§8) and no build to serve — and
        // under either a page is a 404 like any other unknown path, even with
        // a build sitting in `dist`.
        if (!serve.dashboard || !hasDashboardBuild(dist)) return []

        const assets = join(dist, 'assets') + sep
        return [
          {
            rootPath: dist,
            exclude: API_PATHS,
            // Without this, `renderPath` defaults to "every path", which is how
            // the fallback came to answer for files.
            renderPath: SPA_FALLBACK,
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
                // Pages only. The loader calls this for the SPA fallback too,
                // with the path of `index.html`, so a deep link gets the same
                // refusal as `/` without a second hook — and a script or an
                // image is not something a browser frames.
                if (extname(path) === '.html') {
                  for (const [name, value] of Object.entries(FRAME_HEADERS))
                    res.setHeader(name, value)
                }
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
   * Says once, at boot, that this process is serving no dashboard, and why.
   *
   * Not a warning: an API-only deployment is legitimate. But "the dashboard is
   * a 404" and "the front-end build did not run" look identical from outside,
   * and this line — with the directory that was looked in — is what separates
   * them without a shell in the container. The switch is named when it is the
   * reason, so an operator who turned it off is not sent looking for a build.
   *
   * No longer "serving the API only": with the role switches (§8) that is not
   * this module's to say, and the boot line in `main.ts` names what is served.
   */
  onModuleInit() {
    const { dashboardDist: dist, serve } = this.config.get()
    if (!serve.dashboard) {
      this.logger.log('dashboard.disabled: SERVE_DASHBOARD is off')
      return
    }
    if (hasDashboardBuild(dist)) return
    this.logger.log(`dashboard.disabled: no dashboard build at ${dist}`)
  }
}
