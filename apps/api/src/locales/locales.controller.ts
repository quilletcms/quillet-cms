import { Controller, Get, Req, Res, UseGuards } from '@nestjs/common'
import type { Request, Response } from 'express'
import { createHash } from 'node:crypto'
import { ActorGuard } from '../auth/guards/actor.guard'
import { ifNoneMatches } from '../common/http/if-none-match'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { LOCALES } from './catalogue'
import { toLocaleView, type LocaleCatalogue } from './views'

/** The one answer this route ever gives, built once: the list is compiled in. */
const CATALOGUE: LocaleCatalogue = { items: LOCALES.map(toLocaleView) }

/**
 * A strong ETag over the exact bytes served.
 *
 * Strong rather than the `W/` the delivery API uses, because this answer *is*
 * byte-identical every time: it is one constant object serialised the same way
 * on every request. Sixteen bytes of the digest is more than enough to tell one
 * release's catalogue from another's. Exported so a test can send it back.
 */
export const CATALOGUE_ETAG = `"${createHash('sha256')
  .update(JSON.stringify(CATALOGUE))
  .digest('hex')
  .slice(0, 32)}"`

/**
 * `public` although the route needs a credential: the list is the same for
 * everyone and secret from nobody — the credential is there because every
 * management route takes one, not to gate the data. That is only safe because
 * the handler strips the session cookie `SessionGuard` re-issues on every
 * request: `public` is the explicit invitation to a shared cache to keep a
 * credentialed answer, and a `Set-Cookie` riding on it would be one user's
 * session token handed to the next caller of the same URL. An hour, because
 * the only way the answer changes is a deploy, and a dashboard asking again an
 * hour later is not a cost anyone will notice.
 */
const CACHE_CONTROL = 'public, max-age=3600'

const CATALOGUE_HEADERS = {
  ETag: {
    description: 'Strong, over the exact bytes served; changes only with a release.',
    schema: { type: 'string' as const },
  },
  'Cache-Control': {
    description: '`public, max-age=3600`: the same list for everyone, for an hour.',
    schema: { type: 'string' as const },
  },
}

/**
 * The locales a project may be authored in.
 *
 * Its own controller under `AuthModule`'s `ActorGuard` rather than a project
 * route: the list is needed *before* a project exists — the create form asks
 * for it — and it belongs to nobody, so any session or key may read it.
 */
@Controller('api/v1/locales')
@UseGuards(ActorGuard)
@ApiResource('locales')
export class LocalesController {
  @Get()
  @ApiRoute({
    id: 'locales.list',
    connectedApp: true,
    summary: 'List the locales a project may use',
    description:
      'Every locale `POST /projects` and `PATCH /projects/{project}` accept in `locales` ' +
      'and `defaultLocale`, alphabetised by tag, with an English name, the language’s own ' +
      'name for itself and its writing direction. Any session or key may read it. The ' +
      'list is compiled into the API and changes only with a release, so the answer is ' +
      'cached for an hour and a client holding the `ETag` spends a 304 to learn nothing ' +
      'has changed.',
    auth: [SESSION_AUTH, KEY_AUTH],
    headers: [
      {
        name: 'If-None-Match',
        description: 'One or more ETags this client already holds, or `*`.',
      },
    ],
    status: 200,
    response: view('LocaleCatalogue'),
    responseDescription: 'The catalogue.',
    responseHeaders: CATALOGUE_HEADERS,
    extraResponses: [
      {
        status: 304,
        description:
          'The copy the caller already holds is current. The `ETag` and `Cache-Control` ' +
          'are the same as on a 200, so a cache keeps holding it for the same hour.',
        headers: CATALOGUE_HEADERS,
      },
    ],
  })
  list(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): LocaleCatalogue | undefined {
    // This route forgoes the session's sliding-expiry refresh: the answer is
    // shared-cacheable, and a cookie must never be. The same idiom logout uses.
    res.removeHeader('Set-Cookie')
    res.setHeader('Cache-Control', CACHE_CONTROL)
    res.setHeader('ETag', CATALOGUE_ETAG)
    const header = req.headers['if-none-match']
    if (ifNoneMatches(typeof header === 'string' ? header : undefined, CATALOGUE_ETAG)) {
      res.status(304)
      return undefined
    }
    return CATALOGUE
  }
}
