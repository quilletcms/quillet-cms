import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { contentHash } from '../documents/content-hash'
import { joinKey } from '../documents/inputs'
import type { ResolvedDocument } from '../documents/resolved'
import { ResolverService, type ResolveContext } from '../documents/resolver.service'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { KEY_AUTH } from '../openapi/security'
import { DeliveryCacheService } from './delivery-cache.service'
import { DELIVERY_BASE } from './delivery.path'
import { DeliveryQueryService } from './delivery-query.service'
import { DeliveryKeyGuard, deliveryOf } from './guards/delivery-key.guard'
import { DeliveryPreAuthGuard } from './guards/delivery-preauth.guard'
import { DeliveryRateLimitGuard } from './guards/delivery-rate-limit.guard'
import { withCacheHeaders } from './http-cache'
import {
  contentQuerySchema,
  listQuerySchema,
  NOT_FOUND,
  parseContentQuery,
  parseDeliveryKey,
  parseListQuery,
} from './inputs'
import type { DeliveryListView } from './views'

/** What every delivery answer carries, and what a cache in front may do with it. */
const CACHE_HEADERS = {
  ETag: {
    description: 'Weak, and taken from the resolved answer — not from where it came from.',
    schema: { type: 'string' },
  },
  'Cache-Control': {
    description:
      'Short in the browser and longer at the edge, because the edge is the copy a ' +
      'publish can invalidate. `no-store` for a pinned `?at=` read.',
    schema: { type: 'string' },
  },
  Vary: {
    description:
      '`Authorization`, always: two projects’ keys address the same URL shape, and a ' +
      'shared cache that ignored the credential would hand one project’s content to ' +
      'another’s reader.',
    schema: { type: 'string' },
  },
}

/**
 * The public read API: published content, one environment, nothing else.
 *
 * Its own controller under its own path prefix, sharing no base class and no
 * guard with `/api/v1`. That is the whole security model of this surface: there
 * is no handler here that writes, no `req.actor` for a management guard to find,
 * and no route that can be reached with anything but a delivery key bound to
 * this exact environment. A shared base would make every future addition to the
 * management API a thing somebody had to check had not become public.
 *
 * The three guards run in order and each matters. `DeliveryPreAuthGuard` counts
 * the caller's *address* and is the only one that runs before anything
 * expensive: authenticating costs an Argon2 verification, and a stranger
 * presenting rubbish used to be able to buy one per request for as long as they
 * liked. `DeliveryKeyGuard` then decides who is asking, and
 * `DeliveryRateLimitGuard` — which reads the key that guard resolved — decides
 * whether they have asked too often. The per-key budget cannot be moved in
 * front of the key guard, because it has no key to count against until that one
 * has run; that is why there are two budgets rather than one.
 */
@Controller(`${DELIVERY_BASE}/:project/:env`)
@UseGuards(DeliveryPreAuthGuard, DeliveryKeyGuard, DeliveryRateLimitGuard)
@ApiResource('delivery')
export class DeliveryController {
  constructor(
    private readonly resolver: ResolverService,
    private readonly queries: DeliveryQueryService,
    private readonly cache: DeliveryCacheService,
  ) {}

  /**
   * One document, resolved into the locale that was asked for.
   *
   * The key is a wildcard because it is a path — `docs/guides/intro` is one key
   * and not three segments to be walked.
   */
  @Get('content/*key')
  @ApiRoute({
    id: 'delivery.content',
    summary: 'Read a published document',
    description:
      'The requested locale’s content, with the project default filling any gap, ' +
      'and `_meta` recording the difference. Every `{ "$ref": … }` in the body is ' +
      'replaced by the document it names — `refs=` levels deep, each resolved into ' +
      'the same locale in its own right, `null` where the target is not published — ' +
      'and `_meta.refs` lists what was reached. Every answer carries a weak `ETag` ' +
      'taken from the resolved body, references included, so a conditional request ' +
      'costs a 304. A folder’s `_index` is not content and is never served here. ' +
      'A field marked `x-quillet.translatable: false` is shared across locales: every ' +
      'merge takes the default locale’s value there, and it is not listed in ' +
      '`_meta.fallbacks` — it is not untranslated, it is shared. Inside a list or a ' +
      'block list the flag is inert, because an array is merged whole. ' +
      'Every `{ "$asset": … }` — at any depth, whatever `refs=` says — becomes the ' +
      'asset’s `InlinedAsset` (`{ id, url, name, mime, size, width, height, alt, ' +
      'variants }`) or `null`, and `_meta.assets` lists each.',
    auth: [KEY_AUTH],
    params: ['project', 'env', 'key'],
    query: contentQuerySchema,
    headers: [
      {
        name: 'If-None-Match',
        description: 'One or more ETags this client already holds, or `*`.',
      },
    ],
    status: 200,
    response: view('ResolvedDocument'),
    responseDescription: 'The document, resolved into the requested locale.',
    responseHeaders: CACHE_HEADERS,
    extraResponses: [
      {
        status: 304,
        description:
          'The copy the caller already holds is current. The `ETag` is the one to send ' +
          'back next time, and `Cache-Control` and `Vary` are the same as on a 200 — a ' +
          '304 that dropped them would have a shared cache forget how long to hold the ' +
          'copy it is revalidating.',
        headers: CACHE_HEADERS,
      },
    ],
    errors: ['forbidden', 'notFound', 'validation', 'rateLimited', 'unavailable'],
  })
  async content(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param('key') raw: unknown,
    @Query() query: unknown,
  ): Promise<ResolvedDocument | undefined> {
    const { project } = deliveryOf(req)
    const { locale, at, refs } = parseContentQuery(project, query)
    const key = parseDeliveryKey(joinKey(raw))
    const ctx = contextOf(req)

    const produce = async (): Promise<ResolvedDocument | null> => {
      const resolved = await this.resolver.resolve(ctx, key, locale, at, refs)
      // The resolver's body aliases the `content` of the Mongoose version
      // documents it read — for a single-locale answer it *is* that value. A
      // clone is what keeps a response, or a JSON serialisation into Redis,
      // from reaching into a hydrated document the model still owns.
      return resolved === null ? null : structuredClone(resolved)
    }

    // A pinned read bypasses the cache in both directions: what was live at an
    // instant never changes, so nothing would invalidate the entry, and the
    // instants are one-off, so nothing would ever read it again either.
    const document = at
      ? await produce()
      : await this.cache.remember(
          ctx.envId,
          // The depth is part of the key: `refs=0` and `refs=3` are two
          // different bodies for one document, and sharing an entry would
          // serve whichever of them was read first.
          this.cache.contentKey(ctx.projectId, ctx.envId, key, locale, refs, ctx.signPrivateAssets),
          produce,
        )
    if (!document) throw new NotFoundException(NOT_FOUND)

    const { notModified } = withCacheHeaders(req, res, document._meta.contentHash, at)
    return notModified ? undefined : document
  }

  /** The navigation under a folder: what is published, and where it sits. */
  @Get('list')
  @ApiRoute({
    id: 'delivery.list',
    summary: 'List published content under a folder',
    description:
      'The navigation under a prefix: the prefix’s own `_index` as `folder`, the ' +
      'folders below it as their published `_index` describes them, and the items in ' +
      'it. Each of the three is null or empty rather than absent when there is ' +
      'nothing to say. Bodies are deliberately absent. ' +
      'The reserved folder `_singletons/` is listed like any other — `_singletons/<name>` ' +
      'is the one instance of the component `<name>` and reports it as its `schema`, ' +
      'which is how a site reads its settings — while `_schemas/` never appears.',
    auth: [KEY_AUTH],
    params: ['project', 'env'],
    query: listQuerySchema,
    headers: [
      {
        name: 'If-None-Match',
        description: 'One or more ETags this client already holds, or `*`.',
      },
    ],
    status: 200,
    response: view('DeliveryListing'),
    responseDescription: 'What is published under the prefix.',
    responseHeaders: CACHE_HEADERS,
    extraResponses: [
      {
        status: 304,
        description:
          'The copy the caller already holds is current. The `ETag` is the one to send ' +
          'back next time, and `Cache-Control` and `Vary` are the same as on a 200 — a ' +
          '304 that dropped them would have a shared cache forget how long to hold the ' +
          'copy it is revalidating.',
        headers: CACHE_HEADERS,
      },
    ],
    errors: ['forbidden', 'notFound', 'validation', 'rateLimited', 'unavailable'],
  })
  async list(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Query() query: unknown,
  ): Promise<DeliveryListView | undefined> {
    const { project } = deliveryOf(req)
    const parsed = parseListQuery(project, query)
    const ctx = contextOf(req)

    const produce = () => this.queries.list(ctx, parsed)
    const listing = parsed.at
      ? await produce()
      : await this.cache.remember(
          ctx.envId,
          await this.cache.listKey(
            ctx.projectId,
            ctx.envId,
            parsed.prefix,
            parsed.depth,
            parsed.locale,
            parsed.tags,
          ),
          produce,
        )

    // Hashed rather than carried: a listing is assembled here and has no stored
    // hash of its own, and `contentHash` is the same canonicalisation the rest
    // of the system compares content with — so the ETag does not move when two
    // equal listings happen to serialise their keys in a different order.
    const { notModified } = withCacheHeaders(req, res, contentHash(listing), parsed.at)
    return notModified ? undefined : listing
  }
}

/**
 * The context both handlers work in.
 *
 * Named apart from `DeliveryKeyGuard`'s `DeliveryContext`, which is the
 * authenticated *key*'s project, environment and keyId. This is what the
 * resolver wants: ids as strings, because they also go into a cache key, and an
 * `ObjectId` interpolated into one would be a second spelling of the same entry.
 */
type DeliveryReadContext = ResolveContext & { projectId: string; envId: string }

/** The project and environment the guard resolved, as the resolver wants them. */
function contextOf(req: Request): DeliveryReadContext {
  const { project, environment, scopes } = deliveryOf(req)
  return {
    projectId: project._id.toString(),
    envId: environment._id.toString(),
    // The slug rather than the id: an asset URL names the project by slug
    // (§4.3), and the guard has already loaded the row it comes from.
    projectSlug: project.slug,
    defaultLocale: project.defaultLocale,
    signPrivateAssets: scopes.includes('assets:private'),
  }
}
