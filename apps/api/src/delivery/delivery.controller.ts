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
import { DeliveryCacheService } from './delivery-cache.service'
import { DeliveryQueryService } from './delivery-query.service'
import { DeliveryKeyGuard, deliveryOf } from './guards/delivery-key.guard'
import { DeliveryRateLimitGuard } from './guards/delivery-rate-limit.guard'
import { withCacheHeaders } from './http-cache'
import { NOT_FOUND, parseContentQuery, parseDeliveryKey, parseListQuery } from './inputs'
import type { DeliveryListView } from './views'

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
 * The two guards run in order and both matter: `DeliveryKeyGuard` decides who
 * is asking, and `DeliveryRateLimitGuard` — which reads the key that guard
 * resolved — decides whether they have asked too often.
 */
@Controller('d/v1/:project/:env')
@UseGuards(DeliveryKeyGuard, DeliveryRateLimitGuard)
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
  async content(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param('key') raw: unknown,
    @Query() query: unknown,
  ): Promise<ResolvedDocument | undefined> {
    const { project } = deliveryOf(req)
    const { locale, at } = parseContentQuery(project, query)
    const key = parseDeliveryKey(joinKey(raw))
    const ctx = contextOf(req)

    const produce = async (): Promise<ResolvedDocument | null> => {
      const resolved = await this.resolver.resolve(ctx, key, locale, at)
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
          this.cache.contentKey(ctx.projectId, ctx.envId, key, locale),
          produce,
        )
    if (!document) throw new NotFoundException(NOT_FOUND)

    const { notModified } = withCacheHeaders(req, res, document._meta.contentHash, at)
    return notModified ? undefined : document
  }

  /** The navigation under a folder: what is published, and where it sits. */
  @Get('list')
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
 * `ResolveContext` takes either an id or a string; here they are always strings
 * because they also go into a cache key, and an `ObjectId` interpolated into
 * one would be a second spelling of the same entry.
 */
type DeliveryContext = ResolveContext & { projectId: string; envId: string }

/** The project and environment the guard resolved, as the resolver wants them. */
function contextOf(req: Request): DeliveryContext {
  const { project, environment } = deliveryOf(req)
  return {
    projectId: project._id.toString(),
    envId: environment._id.toString(),
    defaultLocale: project.defaultLocale,
  }
}
