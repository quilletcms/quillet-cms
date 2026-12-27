import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import {
  accessFingerprint,
  deniedFolders,
  lakeReadable,
  limitShapesDocument,
  limitShapesLake,
  limitShapesListing,
  limitsOf,
  underAny,
  type AccessLimit,
} from '../access/access'
import { contentHash } from '../documents/content-hash'
import { joinKey } from '../documents/inputs'
import { MAX_LAKE_FIELDS } from '../documents/lake-rules'
import type { ResolvedDocument } from '../documents/resolved'
import { ResolverService, type ResolveContext } from '../documents/resolver.service'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { KEY_AUTH } from '../openapi/security'
import { PreviewTokenSigner } from '../preview/preview-token'
import { searchEnabled } from '../projects/search-setting'
import { SearchQueryService } from '../search/search-query.service'
import { DeliveryCacheService } from './delivery-cache.service'
import { DELIVERY_BASE } from './delivery.path'
import { DeliveryQueryService } from './delivery-query.service'
import { DeliveryKeyGuard, deliveryOf } from './guards/delivery-key.guard'
import { DeliveryPreAuthGuard } from './guards/delivery-preauth.guard'
import { DeliveryRateLimitGuard } from './guards/delivery-rate-limit.guard'
import { withCacheHeaders } from './http-cache'
import {
  contentQuerySchema,
  lakeQuerySchema,
  listQuerySchema,
  NOT_FOUND,
  parseContentQuery,
  parseDeliveryKey,
  parseLakeName,
  parseLakeQuery,
  parseListQuery,
  parseSearchQuery,
  searchQuerySchema,
} from './inputs'
import { LakeDeliveryService } from './lake-delivery.service'
import type { DeliveryListView, ResolvedLake, SearchResultView } from './views'

/** The 401 a preview read gets, whatever is wrong with the token (§6). */
export const PREVIEW_NOT_VALID = 'The preview token is not valid for this request.'

/** What every delivery answer carries, and what a cache in front may do with it. */
const CACHE_HEADERS = {
  ETag: {
    description: 'Weak, and taken from the resolved answer — not from where it came from.',
    schema: { type: 'string' },
  },
  'Cache-Control': {
    description:
      '`public, max-age=60, s-maxage=300, stale-while-revalidate=60`: short in the browser ' +
      'and longer at the edge, because the edge is the copy a publish can invalidate. ' +
      '`no-store` for a pinned `?at=` read, and for a `?preview=` read, which also carries ' +
      'no `ETag`. An answer that holds content an access limit protects is ' +
      '`private, max-age=60` instead, and is not kept by a shared cache; a browser or client ' +
      'cache may keep it for up to 60 seconds. That is, for a key in a group a limit names: ' +
      'a document in a folder limited to that group, a lake limited to it, and a listing or a ' +
      'search whose `prefix` lies in such a folder or above one — with no `prefix`, whenever ' +
      'a folder is limited to the key’s group. An answer to a key outside every limit it ' +
      'touches carries the header a project with no limits sends. A change to an access ' +
      'limit or to a key’s group applies here on the next request, except to a copy a ' +
      'cache already holds: a browser or client cache may keep one for up to 60 seconds, ' +
      'and a shared cache that stored an answer while the content was still public may go ' +
      'on serving it to the same key for up to 300 seconds, and 60 more while it ' +
      'revalidates, after the folder or lake is limited.',
    schema: { type: 'string' },
  },
  Vary: {
    description:
      '`Authorization`, always: two projects’ keys address the same URL shape, and a ' +
      'shared cache that ignored the credential would hand one project’s content to ' +
      'another’s reader. An answer that holds content an access limit protects does not ' +
      'rely on it, because it is never kept by a shared cache. Two answers that hold ' +
      'content from a limited folder or lake are kept by a shared cache and do rely on it: ' +
      'a public document that inlines a record from a limited folder, and a public lake ' +
      'that holds copies from one.',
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
    private readonly preview: PreviewTokenSigner,
    // Named `searches` rather than `search`: a property and the `search()`
    // handler below cannot share a name on one class.
    private readonly searches: SearchQueryService,
    private readonly lakes: LakeDeliveryService,
  ) {}

  /**
   * Checks the scope a `preview=` token opens, or refuses the read.
   *
   * One sentence for expired, wrong scope and malformed alike: the caller is
   * the public web, and telling them *which* of the three it was is telling
   * them how to get closer. `key` is compared only where there is one — a
   * listing is not one document, and the token still binds the project and the
   * environment — and the locale compared is the request's *after* defaulting,
   * so a token for `en-US` opens `?locale=`-less reads of a project whose
   * default is `en-US`.
   */
  private assertPreviewScope(
    ctx: DeliveryReadContext,
    token: string,
    document: { key: string; locale: string } | null,
  ): void {
    const scope = this.preview.verify(token)
    const matches =
      scope !== null &&
      scope.projectId === ctx.projectId &&
      scope.envId === ctx.envId &&
      (document === null || (scope.key === document.key && scope.locale === document.locale))
    if (!matches) throw new UnauthorizedException(PREVIEW_NOT_VALID)
  }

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
      'A plural field (`x-quillet.widget: "plural"`) falls back as one value: a ' +
      'translation that holds it is served its own forms, and one that leaves it out the ' +
      'default locale’s whole, listed once in `_meta.fallbacks` — never a mix of the two. ' +
      'Every `{ "$asset": … }` — at any depth, whatever `refs=` says — becomes the ' +
      'asset’s `InlinedAsset` (`{ id, url, name, mime, size, width, height, alt, ' +
      'variants }`) or `null`, and `_meta.assets` lists each. ' +
      '`preview=<token>` answers the **draft** instead of the published version: the ' +
      'document’s current version merged with the default locale’s current version by ' +
      'the same per-field fallback, references inlined from *their* drafts, and ' +
      '`_meta.preview: true`. A preview is never cached anywhere — `Cache-Control: ' +
      'no-store`, no `ETag`, no 304 — and is refused with 401 if the token does not ' +
      'name this project, this environment, this key and this locale. `preview` and ' +
      '`at` together is a 422. ' +
      'A document in a folder limited to access groups is a 404, as a missing one is, to a ' +
      'delivery key outside those groups, draft or published; a `{ "$ref" }` into such a ' +
      'folder from a document the key may read is still inlined.',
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
    errors: ['unauthorized', 'forbidden', 'notFound', 'validation', 'rateLimited', 'unavailable'],
  })
  async content(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param('key') raw: unknown,
    @Query() query: unknown,
  ): Promise<ResolvedDocument | undefined> {
    const { project } = deliveryOf(req)
    const { locale, at, refs, preview } = parseContentQuery(project, query)
    const key = parseDeliveryKey(joinKey(raw))
    const ctx = contextOf(req)
    // After the key, so a `_index` is the 404 it is with or without a token,
    // and before anything is read: an unopened scope buys no query.
    if (preview) this.assertPreviewScope(ctx, preview, { key, locale })
    // After the token, so a limited document and a missing one answer alike
    // with or without one; before the cache and before `If-None-Match`, so no
    // answer a key inside the limit was given ever reaches a key outside it.
    const { limits, groupId, denied } = accessOf(req)
    if (underAny(key, denied)) throw new NotFoundException(NOT_FOUND)

    const produce = async (): Promise<ResolvedDocument | null> => {
      const resolved = await this.resolver.resolve(
        ctx,
        key,
        locale,
        at,
        refs,
        preview ? 'draft' : 'published',
      )
      // The resolver's body aliases the `content` of the Mongoose version
      // documents it read — for a single-locale answer it *is* that value. A
      // clone is what keeps a response, or a JSON serialisation into Redis,
      // from reaching into a hydrated document the model still owns.
      return resolved === null ? null : structuredClone(resolved)
    }

    // A pinned read bypasses the cache in both directions: what was live at an
    // instant never changes, so nothing would invalidate the entry, and the
    // instants are one-off, so nothing would ever read it again either. A
    // preview takes the same bypass and goes one further: what a draft says is
    // nobody else's answer, nothing would invalidate it, and an entry keyed
    // without the token would serve a draft to a reader. No cache key is
    // computed for either, because it is an argument of the branch not taken.
    const document =
      at || preview
        ? await produce()
        : await this.cache.remember(
            ctx.envId,
            // The depth is part of the key: `refs=0` and `refs=3` are two
            // different bodies for one document, and sharing an entry would
            // serve whichever of them was read first.
            this.cache.contentKey(
              ctx.projectId,
              ctx.envId,
              key,
              locale,
              refs,
              ctx.signPrivateAssets,
            ),
            produce,
          )
    if (!document) throw new NotFoundException(NOT_FOUND)

    const { notModified } = withCacheHeaders(
      req,
      res,
      document._meta.contentHash,
      preview
        ? 'preview'
        : at
          ? 'pinned'
          : limitShapesDocument(limits, key, groupId)
            ? 'limited'
            : 'live',
    )
    return notModified ? undefined : document
  }

  /** One data lake: every copy it holds, resolved into one locale, in one answer. */
  @Get('lake/:name')
  @ApiRoute({
    id: 'delivery.lake',
    summary: 'Read a published data lake',
    description:
      'The data lake `_lakes/{name}` resolved into one locale. `fields` is a tree: each ' +
      'field’s path (dotted segments such as `errors.card-declined`) is split on `.`. A ' +
      'group is an object holding only its own paths. A leaf holds its copy’s `content`, ' +
      'exactly as `content/<key>?locale=&refs=0` serves it — a string for a `text` or ' +
      'Markdown copy, the merged object for a `json` copy, with the same per-field ' +
      'fallback to the default locale. A group appears where its first path appears, and ' +
      'paths keep stored order inside it, except that a segment written as a plain whole ' +
      'number from `0` to `4294967294` without leading zeros (such as `404`, not `007`) ' +
      'comes first at its level of `fields`, in ascending order, whether it names a copy ' +
      'or a group. In the flat `_meta.fields` only a one-segment path that is such a ' +
      'number moves (`404`, not `errors.404`). Order carries no meaning. A field whose ' +
      'copy has nothing published in the locale asked for or the default one, or does not exist, ' +
      'is `null`, and `_meta.fields` says `{ key, missing: true }` for it; otherwise it ' +
      'names the copy, the locale that answered, the version and what was filled from the ' +
      'default locale, `fallbacks` relative to that copy. `_meta.fields` is flat, keyed by ' +
      'the full path: a path present there is a copy, which is how a json copy is told ' +
      'from a group. ' +
      'Only the **published** lake and published copies are ever served — never a draft. ' +
      '`preview` and `at` are refused with a 422. A copy’s own `{ "$ref" }`s are not ' +
      'followed: a site that needs the nested document reads that copy through ' +
      '`content/`. `{ "$asset" }` pointers inside a json copy are inlined and listed in ' +
      '`_meta.assets` with paths relative to `fields` that run through the groups ' +
      '(`page.home.hero.image`); a Markdown copy is served as its ' +
      'string, and its asset URLs are not reported here. ' +
      `A lake holds at most ${MAX_LAKE_FIELDS} fields. ` +
      'An unknown name, a malformed one and a lake with no published version ' +
      'are all a 404. Every answer carries a weak `ETag` taken from the resolved fields, ' +
      'so it moves when the lake or any copy in it changes for this locale — and not ' +
      'when the fields are only reordered. ' +
      'A lake limited to access groups is a 404, as a missing one is, to a delivery key ' +
      'outside those groups; a lake the key may read is served whole, whatever folders its ' +
      'copies live in.',
    auth: [KEY_AUTH],
    params: ['project', 'env', 'lake'],
    query: lakeQuerySchema,
    headers: [
      {
        name: 'If-None-Match',
        description: 'One or more ETags this client already holds, or `*`.',
      },
    ],
    status: 200,
    response: view('ResolvedLake'),
    responseDescription: 'The data lake, resolved into the requested locale.',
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
    errors: ['unauthorized', 'forbidden', 'notFound', 'validation', 'rateLimited', 'unavailable'],
  })
  async lake(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param('name') raw: string,
    @Query() query: unknown,
  ): Promise<ResolvedLake | undefined> {
    const { project } = deliveryOf(req)
    const { locale } = parseLakeQuery(project, query)
    const name = parseLakeName(raw)
    // Before the cache: the entry is shared by every key that may read the lake.
    const { limits, groupId } = accessOf(req)
    if (!lakeReadable(limits, name, groupId)) throw new NotFoundException(NOT_FOUND)
    const ctx = contextOf(req)

    // Cloned for the reason `content` clones: the fields alias the `content`
    // of the version documents the batch read loaded.
    const produce = async (): Promise<ResolvedLake | null> => {
      const lake = await this.lakes.read(ctx, name, locale)
      return lake === null ? null : structuredClone(lake)
    }
    const lake = await this.cache.remember(
      ctx.envId,
      this.cache.lakeKey(ctx.projectId, ctx.envId, name, locale, ctx.signPrivateAssets),
      produce,
    )
    if (!lake) throw new NotFoundException(NOT_FOUND)

    const { notModified } = withCacheHeaders(
      req,
      res,
      lake._meta.contentHash,
      limitShapesLake(limits, name, groupId) ? 'limited' : 'live',
    )
    return notModified ? undefined : lake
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
      'which is how a site reads its settings — while `_schemas/` and `_lakes/` never appear. ' +
      '`preview=<token>` answers the **drafts**: every document under the prefix that ' +
      'has a current version, `publishedAt: null` for those never published, and the ' +
      'folders drawn from the current `_index` documents. A listing is not one ' +
      'document, so the token is checked for this project and this environment only. ' +
      'It is never cached — `Cache-Control: no-store`, no `ETag`, no 304 — and ' +
      '`preview` and `at` together is a 422. ' +
      'For a delivery key outside the groups a folder is limited to, the folder’s documents ' +
      'are left out of `items` and `folders`, and a `prefix` inside it lists as a folder ' +
      'with nothing in it: no `folder`, no `folders`, no `items`.',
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
    errors: ['unauthorized', 'forbidden', 'notFound', 'validation', 'rateLimited', 'unavailable'],
  })
  async list(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Query() query: unknown,
  ): Promise<DeliveryListView | undefined> {
    const { project } = deliveryOf(req)
    const access = accessOf(req)
    const parsed = { ...parseListQuery(project, query), denied: access.denied }
    const ctx = contextOf(req)
    // No key and no locale to compare against: a listing is not one document,
    // and the token still binds the project and the environment (§6).
    if (parsed.preview) this.assertPreviewScope(ctx, parsed.preview, null)
    // The denied folders are left out by the query, and the cache entry is the
    // denied set's. A prefix inside one is not refused: it lists as a folder
    // with nothing in it, so a key cannot tell a limited folder from an empty one.

    const produce = () => this.queries.list(ctx, parsed, parsed.preview ? 'draft' : 'published')
    // The content route's bypass, for the same two reasons, and no cache key
    // is computed for either: it is an argument of the branch not taken.
    const listing =
      parsed.at || parsed.preview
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
              access.fingerprint,
            ),
            produce,
          )

    // Hashed rather than carried: a listing is assembled here and has no stored
    // hash of its own, and `contentHash` is the same canonicalisation the rest
    // of the system compares content with — so the ETag does not move when two
    // equal listings happen to serialise their keys in a different order.
    const { notModified } = withCacheHeaders(
      req,
      res,
      contentHash(listing),
      parsed.preview
        ? 'preview'
        : parsed.at
          ? 'pinned'
          : limitShapesListing(access.limits, parsed.prefix, access.groupId)
            ? 'limited'
            : 'live',
    )
    return notModified ? undefined : listing
  }

  /** Which published pages answer a question, and where in each page. */
  @Get('search')
  @ApiRoute({
    id: 'delivery.search',
    summary: 'Search published content',
    description:
      'The published pages that answer `q`, best first, each naming the document, the ' +
      'heading the answer was found under and that heading’s `anchor` — so a site can ' +
      'link straight to the place rather than to the page. `snippet` is plain text: the ' +
      'site marks the terms itself. ' +
      'Only **published** content is ever searched, in one environment. A locale with ' +
      'nothing published for a key is answered from the project’s default locale, and ' +
      'that hit carries `fallbackLocale` — but only where the key has *nothing* in the ' +
      'requested locale, because a hit whose snippet is in a language the reader will ' +
      'not be served is a lie. ' +
      '`prefix` and `tags` filter exactly as they do on `list`. `q` may use Mongo’s own ' +
      'grammar (`"a phrase"`, `-excluded`); there is no fuzzy matching and no prefix ' +
      'matching. ' +
      'Paging reaches the first 200 results and no further: `total` is the size of that ' +
      'window and is exact for everything reachable. `score` is comparable within one ' +
      'answer and meaningless across two. ' +
      '`preview` and `at` are refused with a 422 — there is no draft in this index and ' +
      'it stores one state, the present. A project that has turned search off answers ' +
      '**404**: the route does not exist for it. ' +
      'For a delivery key outside the groups a folder is limited to, the folder’s pages are ' +
      'left out of `hits` and of `total`, and a `prefix` inside it answers as a folder with ' +
      'nothing in it: no `hits`, `total` 0.',
    auth: [KEY_AUTH],
    params: ['project', 'env'],
    query: searchQuerySchema,
    headers: [
      {
        name: 'If-None-Match',
        description: 'One or more ETags this client already holds, or `*`.',
      },
    ],
    status: 200,
    response: view('SearchResult'),
    responseDescription: 'The pages that answer the question, and where in each.',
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
    errors: ['unauthorized', 'forbidden', 'notFound', 'validation', 'rateLimited', 'unavailable'],
  })
  async search(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Query() query: unknown,
  ): Promise<SearchResultView | undefined> {
    const { project } = deliveryOf(req)
    // Before the query is even parsed, and read off the project the key guard
    // already loaded, so this costs no extra round trip. A 404 rather than a
    // 422 or an empty list: a project that turned search off has not asked a
    // question badly, and an empty `hits` array would have a site render "No
    // results" for every query for ever.
    if (!searchEnabled(project)) throw new NotFoundException(NOT_FOUND)

    const access = accessOf(req)
    const parsed = { ...parseSearchQuery(project, query), denied: access.denied }
    // As on `list`: filtered in the query, a prefix inside a denied folder
    // included, and cached per denied set.
    const ctx = contextOf(req)

    const produce = () => this.searches.search(ctx, parsed)
    const result = await this.cache.remember(
      ctx.envId,
      await this.cache.searchKey(
        ctx.projectId,
        ctx.envId,
        parsed.locale,
        parsed.prefix,
        parsed.tags,
        parsed.limit,
        parsed.offset,
        parsed.q,
        access.fingerprint,
      ),
      produce,
    )

    // `live`, like a listing: a search answer changes when a publish changes
    // it, and a 304 on a repeated query is the cheapest possible answer —
    // `limited` where a limit shapes it, as a listing's. Hashed rather than
    // carried, for the reason a listing's is: there is no stored hash of an
    // assembled answer.
    const { notModified } = withCacheHeaders(
      req,
      res,
      contentHash(result),
      limitShapesListing(access.limits, parsed.prefix, access.groupId) ? 'limited' : 'live',
    )
    return notModified ? undefined : result
  }
}

/**
 * The context every handler works in.
 *
 * Named apart from `DeliveryKeyGuard`'s `DeliveryContext`, which is the
 * authenticated *key*'s project, environment and keyId. This is what the
 * resolver wants: ids as strings, because they also go into a cache key, and an
 * `ObjectId` interpolated into one would be a second spelling of the same entry.
 */
type DeliveryReadContext = ResolveContext & { projectId: string; envId: string }

/** What the asking key may read, worked out once per request from the rows the guard loaded. */
type DeliveryAccess = {
  limits: AccessLimit[]
  groupId: string | null
  /** The limited folders this key may not read. */
  denied: string[]
  /** The cache's name for `denied`: `-` when nothing is denied. */
  fingerprint: string
}

function accessOf(req: Request): DeliveryAccess {
  const { project, groupId } = deliveryOf(req)
  const limits = limitsOf(project)
  const denied = deniedFolders(limits, groupId)
  return { limits, groupId, denied, fingerprint: accessFingerprint(denied) }
}

/** The project and environment the guard resolved, as the resolver wants them. */
function contextOf(req: Request): DeliveryReadContext {
  const { project, environment, scopes } = deliveryOf(req)
  return {
    projectId: project._id.toString(),
    envId: environment._id.toString(),
    // The slug rather than the id: an asset URL names the project by slug
    // (§4.3), and the guard has already loaded the row it comes from.
    projectSlug: project.slug,
    previousSlugs: project.previousSlugs,
    defaultLocale: project.defaultLocale,
    signPrivateAssets: scopes.includes('assets:private'),
  }
}
