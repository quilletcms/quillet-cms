import {
  Controller,
  Get,
  Head,
  Inject,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  Param,
  Req,
  Res,
} from '@nestjs/common'
import { ApiExcludeEndpoint } from '@nestjs/swagger'
import type { Request, Response } from 'express'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { isAssetId } from '../assets/asset-id'
import { deliveredFilename } from '../assets/asset-name'
import { AssetSigner } from '../assets/asset-signer'
import { AssetsService } from '../assets/assets.service'
import type { AssetDocument } from '../assets/schemas/asset.schema'
import {
  AssetKeyError,
  ASSET_STORE,
  variantKey,
  type AssetStore,
  type StoredObject,
} from '../assets/store/asset-store'
import { parseVariantQuery, variantQuerySchema } from '../assets/variant-query'
import { VariantsService, type Variant } from '../assets/variants.service'
import { StorageUnavailableException } from '../common/errors/storage-unavailable'
import { TransformBusyException } from '../common/errors/transform-busy'
import { ifNoneMatches } from '../common/http/if-none-match'
import { ConfigService } from '../config/config.module'
import { basicCredentials } from '../keys/guards/api-key.guard'
import { KeysService } from '../keys/keys.service'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { ProjectsService } from '../projects/projects.service'
import {
  ASSET_CACHE_CONTROL,
  contentTypeOf,
  dispositionFor,
  nameForVariant,
  parseRange,
  privateCacheControl,
  SVG_CSP,
} from './asset-headers'
import { DELIVERY_BASE } from './delivery.path'
import { NOT_FOUND } from './inputs'

const BYTES_HEADERS = {
  ETag: {
    description:
      'Strong: the sha256 of the bytes served, with a `-w{width}-{format}` suffix on a variant.',
    schema: { type: 'string' },
  },
  'Cache-Control': {
    description:
      '`public, max-age=31536000, immutable` on a public asset: the bytes at this URL ' +
      'never change. On a private one, `private, max-age=<seconds left on the token>`, or ' +
      '`private, max-age=300` when a key opened it — either way a shared cache must not hold it.',
    schema: { type: 'string' },
  },
  'Content-Disposition': {
    description:
      '`inline` for images, PDFs, video and audio; `attachment` for everything else. ' +
      'Carries the asset’s name.',
    schema: { type: 'string' },
  },
  'Accept-Ranges': {
    description: '`bytes`. One `Range` is honoured on an original; a variant ignores it.',
    schema: { type: 'string' },
  },
  'X-Content-Type-Options': {
    description: '`nosniff`: the sniffed type is the only type.',
    schema: { type: 'string' },
  },
}

/**
 * What a 206 adds, and what tells it apart from the 200 on the wire.
 *
 * Kept out of `BYTES_HEADERS` because the 304 census holds that map to
 * *exactly* the 200's header set, and a 304 carries neither of these.
 */
const RANGE_HEADERS = {
  ...BYTES_HEADERS,
  'Content-Range': {
    description: '`bytes {start}-{end}/{size}`, measured from the stored object.',
    schema: { type: 'string' },
  },
  'Content-Length': {
    description: 'The length of the part served, not of the whole object.',
    schema: { type: 'string' },
  },
}

/**
 * A 416 is a failure, so it wears none of a 200's promises (§6.1): no `ETag`,
 * no type, no filename, and `no-store` rather than a year of `immutable` — a
 * shared cache must never be able to answer one client's bogus range to
 * everybody else.
 */
const UNSATISFIABLE_HEADERS = {
  'Content-Range': {
    description: '`bytes */{size}` — the size the range was refused against.',
    schema: { type: 'string' },
  },
  'Cache-Control': {
    description: '`no-store`: a refusal is never stored.',
    schema: { type: 'string' },
  },
  'X-Content-Type-Options': {
    description: '`nosniff`, which survives every failure on this route.',
    schema: { type: 'string' },
  },
}

/**
 * The headers a 200 set and a failure after it must take back off again.
 *
 * `Content-Type` among them: Express's `res.json` leaves an existing one alone,
 * so a 404 raised after the asset's own type was set would go out as a JSON
 * body labelled `image/png` — which `nosniff`, still set, then forbids the
 * browser from reading as anything else.
 */
const SERVING_HEADERS = [
  'Content-Range',
  'Content-Length',
  'Content-Type',
  'ETag',
  'Content-Disposition',
  'Accept-Ranges',
  'Content-Security-Policy',
]

/** What a socket that went away looks like, whichever end noticed first. */
const CLIENT_GONE = new Set([
  'ERR_STREAM_PREMATURE_CLOSE',
  'ECONNRESET',
  'EPIPE',
  'ERR_STREAM_DESTROYED',
])

function isClientGone(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code
  return typeof code === 'string' && CLIENT_GONE.has(code)
}

/**
 * How long a caller who opened a private file with a key may hold the bytes.
 *
 * A key carries no expiry of its own, so one is invented for the only thing
 * `serve()` measures against an expiry: the `max-age` a private answer goes out
 * with. Five minutes is the same posture a token-opened answer has near the end
 * of its window, and it is the whole of what revoking the key has to wait for —
 * nothing that is already in a browser or a proxy's cache can be reached, so
 * the number is a promise about how long a revocation takes to be felt.
 *
 * Exactly this many seconds reach the wire because `serve()` reads the clock
 * once and both the expiry and the header it is measured against are derived
 * from that one reading.
 */
const KEY_WINDOW = 300

/**
 * The public bytes route: no key, no rate limit, no `Vary` (§6.1).
 *
 * Its own controller, mounted at `d/v1/:project/assets` and registered before
 * `DeliveryController`; the reserved environment key `assets` is the other half
 * of what keeps the two apart. An `<img>` sends no `Authorization`, so the id
 * — 128 bits of base32 — is the whole of what stands between the bytes and a
 * reader who does not know it, and a public immutable URL is what a CDN in
 * front is for.
 *
 * Which makes every failure here a deliberate answer: a caller gets a status, a
 * two-field envelope and nothing about storage. The reasons go to the log.
 */
@Controller(`${DELIVERY_BASE}/:project/assets`)
@ApiResource('delivery')
export class AssetDeliveryController {
  private readonly logger = new Logger(AssetDeliveryController.name)

  constructor(
    private readonly projects: ProjectsService,
    private readonly assets: AssetsService,
    private readonly variants: VariantsService,
    private readonly signer: AssetSigner,
    private readonly keys: KeysService,
    private readonly config: ConfigService,
    @Inject(ASSET_STORE) private readonly store: AssetStore,
  ) {}

  /**
   * The same headers and no body. Excluded from the document rather than given
   * an operation of its own: the route is documented once, on `GET`, and the
   * contract test refuses an operation id it did not name.
   *
   * Declared **before** `@Get(':id')`, and that ordering is load-bearing:
   * Express answers a `HEAD` with a path's `GET` route whenever that route has
   * no `HEAD` handler of its own, and it takes the first route that matches. So
   * with `GET` registered first this method never ran — every `HEAD` opened the
   * store and streamed the whole object, only for Node to drop the body at the
   * socket. On S3 that is a full `GetObject` in bandwidth and in cost for a
   * request whose whole point is that it carries no bytes.
   */
  @Head(':id')
  @ApiExcludeEndpoint()
  async head(
    @Req() req: Request,
    @Res() res: Response,
    @Param('project') slug: string,
    @Param('id') id: string,
  ): Promise<void> {
    await this.serve(req, res, slug, id, false)
  }

  @Get(':id')
  @ApiRoute({
    id: 'delivery.asset',
    summary: 'Read a file’s bytes',
    description:
      'Public and immutable for a `public` file: an `<img>` sends no key, and the id is the only thing ' +
      'between the bytes and a reader who does not know it. A `private` file additionally requires the ' +
      '`exp` and `sig` this API mints; without them, or with them tampered or expired, the answer is the ' +
      'same 404 an unknown id gets. A `delivery` key of the project holding `assets:private`, sent as ' +
      'HTTP basic auth, opens a private file as a token does; the answer is `private, max-age=300`. ' +
      '`?w=` and `?f=` ask for a scaled, re-encoded copy of a raster ' +
      'image; both are ignored on an SVG, an animated GIF or a non-image. `HEAD` answers the same headers.',
    auth: [],
    params: ['project', 'id'],
    query: variantQuerySchema,
    headers: [
      { name: 'If-None-Match', description: 'The strong ETag this client holds, or `*`.' },
      { name: 'Range', description: 'One `bytes=` range, honoured on an original.' },
    ],
    status: 200,
    contentType: 'application/octet-stream',
    response: { type: 'string', format: 'binary' },
    responseDescription: 'The bytes, under the sniffed content type.',
    responseHeaders: BYTES_HEADERS,
    extraResponses: [
      {
        status: 206,
        description: 'The requested range, with `Content-Range`.',
        headers: RANGE_HEADERS,
      },
      {
        status: 304,
        description:
          'The copy the caller holds is the bytes. `ETag` and `Cache-Control` are repeated.',
        headers: BYTES_HEADERS,
      },
      {
        status: 416,
        description:
          'The range starts past the end. `Content-Range: bytes */<size>`, and none of the ' +
          'headers a 200 carries.',
        headers: UNSATISFIABLE_HEADERS,
      },
    ],
    errors: ['notFound', 'validation', 'storageUnavailable'],
  })
  async get(
    @Req() req: Request,
    @Res() res: Response,
    @Param('project') slug: string,
    @Param('id') id: string,
  ): Promise<void> {
    await this.serve(req, res, slug, id, true)
  }

  private async serve(
    req: Request,
    res: Response,
    slug: string,
    id: string,
    withBody: boolean,
  ): Promise<void> {
    // Parsed before anything is looked up: a bad segment is a 404, never a query.
    const asset = isAssetId(id) ? await this.lookup(slug, id) : null
    if (!asset) {
      res.setHeader('Cache-Control', 'no-store')
      throw new NotFoundException(NOT_FOUND)
    }
    // One reading of the clock decides all three of "is the token still live",
    // "how long does a key open this for", and "how much of that is left when
    // the header is written". Reading it again per question is what made a
    // window of exactly `KEY_WINDOW` seconds go out a second short: the
    // header's own `new Date()` landed after the expiry had been computed, and
    // `privateCacheControl` floors what is left.
    const now = new Date()
    // Before a single serving header is set, and before the variant query is
    // even read: a refusal is about to be a JSON envelope, and it must not
    // inherit this asset's ETag, its filename or a year of immutable caching.
    // A 404 rather than a 403, and the same 404 an unknown id gets: a 403 would
    // confirm the asset exists to somebody who guessed 128 random bits.
    //
    // Written as "not public" rather than "is private" so this fails closed:
    // `AssetVisibility` is documented as likely to grow a third member, and a
    // value that is neither today's `public` nor `private` must be verified
    // by default, not served in the clear because nobody taught this line its
    // name yet.
    let expiry: number | null = null
    if (asset.visibility !== 'public') {
      expiry = this.signer.verify(
        String(asset.projectId),
        asset._id,
        req.query.exp,
        req.query.sig,
        now,
      )
      // A key where the token was. A server proxying these bytes to its own
      // readers — so the browser never learns this host — has a key and no way
      // to mint a token, and a proxy URL that carried one would go dead hours
      // after the page that embedded it was rendered.
      if (expiry === null) expiry = await this.keyOpens(req, asset, now)
      if (expiry === null) {
        res.setHeader('Cache-Control', 'no-store')
        throw new NotFoundException(NOT_FOUND)
      }
    }
    // Before a single serving header is set. A refused `?w=` must not go out
    // wearing a year of immutable caching, an `ETag` and a filename for bytes
    // this answer does not carry.
    let variant: Variant | null
    try {
      const asked = parseVariantQuery(req.query, this.config.get().assets.imageWidths)
      variant = this.variants.decide(asset, asked)
    } catch (err) {
      this.retract(res)
      throw err
    }

    // The variant's own strong tag (§6.5): the same URL with a different `?w=`
    // is different bytes, and a cache in front has to be able to tell them
    // apart without asking.
    const etag = variant
      ? `"${asset.sha256}-w${variant.width}-${variant.format}"`
      : `"${asset.sha256}"`
    const mime = variant ? `image/${variant.format}` : asset.mime
    res.setHeader('ETag', etag)
    res.setHeader(
      'Cache-Control',
      expiry === null ? ASSET_CACHE_CONTROL : privateCacheControl(expiry, now),
    )
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Type', variant ? mime : contentTypeOf(asset.mime))
    // The upload's own filename, never the editable `name` (§6.1): this answer
    // is `immutable` for a year under a tag that is the sha256 of the bytes, so
    // a rename could never reach a cache that already holds it.
    const filename = deliveredFilename(asset)
    res.setHeader(
      'Content-Disposition',
      dispositionFor(mime, variant ? nameForVariant(filename, variant.format) : filename),
    )
    // A variant is small and never ranged (§6.1), so it does not advertise
    // what it will not honour. An SVG never becomes a variant, so its CSP is
    // unconditional.
    if (!variant) res.setHeader('Accept-Ranges', 'bytes')
    if (asset.mime === 'image/svg+xml') res.setHeader('Content-Security-Policy', SVG_CSP)

    // Both conditional answers are decided before the store is asked for
    // anything, so neither can leave a stream behind to be cleaned up — and a
    // 304 on a variant costs no transform at all.
    const header = req.headers['if-none-match']
    if (ifNoneMatches(typeof header === 'string' ? header : undefined, etag)) {
      res.status(304).end()
      return
    }
    if (variant) {
      await this.transform(res, asset, variant, withBody)
      return
    }
    // A range wholly past the end is answered here rather than by the adapters:
    // both of them hand back an empty stream with the object's `size` set,
    // which is exactly what `Content-Range: bytes */<size>` needs and exactly
    // what a caller would otherwise mistake for a zero-length 206.
    const range = parseRange(
      typeof req.headers.range === 'string' ? req.headers.range : undefined,
      asset.size,
    )
    if (range === 'unsatisfiable') {
      // A failure, so it takes back what a 200 had promised — before
      // `Content-Range`, which is the one header a 416 owes. 416 is not
      // cacheable by default, but an explicit `public, max-age` makes it
      // storable, and with no `Vary` a shared cache may reuse it for a plain
      // `GET` of the same URL: one client's bogus `Range` would make the image
      // answer 416 to everyone behind that cache for a year, with `immutable`
      // forbidding the revalidation that would undo it.
      this.retract(res)
      res.setHeader('Content-Range', `bytes */${asset.size}`)
      res.status(416).end()
      return
    }
    await this.stream(res, asset.storageKey, range, withBody)
  }

  /**
   * What a `delivery` key of this project holding `assets:private` opens, as an
   * expiry — or `null`, which is every other answer.
   *
   * Shaped like a verified token so that nothing downstream has to know which
   * of the two let the caller in. All three conditions are required and none
   * of them says which one failed: the refusal is the same 404 an unknown id
   * gets, for the reason the token's is (§5.2 of the private-assets design),
   * and it is nothing to log.
   *
   * The key's environment is deliberately not checked. An asset belongs to the
   * project, this route names no environment, and the scope is the thing that
   * says a key may see private files at all.
   *
   * `now` is the caller's, not this method's: the expiry it answers is measured
   * against the same instant the header will be, so the window is exact.
   */
  private async keyOpens(req: Request, asset: AssetDocument, now: Date): Promise<number | null> {
    // No header at all is the ordinary case — an `<img>` — and it must cost
    // nothing: `verify` hashes with argon2 even when it is going to fail.
    const credentials = basicCredentials(req.headers.authorization)
    if (!credentials) return null
    const key = await this.keys.verify(credentials.keyId, credentials.secret)
    if (!key || key.kind !== 'delivery') return null
    if (!key.projectId.equals(asset.projectId)) return null
    if (!key.scopes.includes('assets:private')) return null
    return now.getTime() / 1000 + KEY_WINDOW
  }

  /**
   * A scaled, re-encoded copy — from the store, or made now (§7).
   *
   * Everything the answer had promised comes back off on a failure, the busy
   * 503 included: the caller is about to be handed a JSON envelope, and it must
   * not inherit the year of immutable caching a transform that did not happen
   * would have earned.
   */
  private async transform(
    res: Response,
    asset: AssetDocument,
    variant: Variant,
    withBody: boolean,
  ): Promise<void> {
    // A `HEAD` asks the store for a header first, exactly as the original path
    // does: a variant some replica has already made needs nothing but its
    // length, and `serve()` would open the object to get it — a whole
    // `GetObject` on S3, destroyed a line later, for a request that carries no
    // bytes. A variant nobody has made yet falls through and is transformed,
    // because there is no other way to know how long it is; that transform
    // warms it for the `GET` that follows.
    if (!withBody) {
      let known: number | null
      try {
        known = await this.variants.peek(asset, variant)
      } catch (err) {
        this.retract(res)
        throw this.retryable(res, err)
      }
      if (known !== null) {
        res.setHeader('Content-Length', String(known))
        res.end()
        return
      }
    }
    let made: { stream: Readable; size: number }
    try {
      made = await this.variants.serve(asset, variant)
    } catch (err) {
      this.retract(res)
      throw this.retryable(res, err)
    }
    res.setHeader('Content-Length', String(made.size))
    // A cold variant had to be made to be measured: the length the transform
    // produced, and none of its bytes.
    if (!withBody) {
      made.stream.destroy()
      res.end()
      return
    }
    await this.send(
      res,
      made.stream,
      variantKey(String(asset.projectId), asset._id, variant.width, variant.format),
    )
  }

  private async lookup(slug: string, id: string): Promise<AssetDocument | null> {
    const project = await this.projects.bySlug(slug)
    return project ? this.assets.byIdInProject(project._id, id) : null
  }

  /** The bytes from the store, whole or ranged; `HEAD` gets the headers alone. */
  private async stream(
    res: Response,
    key: string,
    range: { start: number; end: number } | null,
    withBody: boolean,
  ): Promise<void> {
    // A `HEAD` asks the store for a header rather than a body: it opens
    // nothing and holds no pooled connection, and it is what lets `HEAD` agree
    // with `GET` about a row whose bytes are gone — which used to answer 200
    // with a full header set and a year of `immutable` caching where `GET`
    // answered 404 and `no-store`.
    if (!withBody) {
      let found: { size: number } | null
      try {
        found = await this.store.head(key)
      } catch (err) {
        this.retract(res)
        throw this.retryable(res, this.unservable(key, err))
      }
      if (!found) {
        this.retract(res)
        throw new NotFoundException(NOT_FOUND)
      }
      if (this.measure(res, found.size, range)) res.end()
      return
    }

    let object: StoredObject | null
    try {
      object = await this.store.get(key, range ?? undefined)
    } catch (err) {
      this.retract(res)
      throw this.retryable(res, this.unservable(key, err))
    }
    // A row whose bytes are missing — a restore from two different moments
    // (§12) — is a 404 the next request notices.
    if (!object) {
      this.retract(res)
      throw new NotFoundException(NOT_FOUND)
    }
    // `object.range` is what the adapter actually served, which is `null` when
    // it ignored the range and handed back the whole object.
    if (!this.measure(res, object.size, object.range)) {
      object.stream.destroy()
      return
    }
    await this.send(res, object.stream, key)
  }

  /**
   * `Content-Length` and `Content-Range` from the *object's* size.
   *
   * The row's `size` describes the bytes that were stored; the store knows what
   * is there now. In precisely the §12 "restore from two different moments"
   * case this route already reasons about, a row whose bytes are present but a
   * different length promised N bytes and delivered M — a hung or truncated
   * transfer rather than an honest answer — while the adapter had the real size
   * in hand and it was being discarded.
   *
   * Answers `false` when it has already sent a 416 instead: bytes shorter than
   * the range names are unsatisfiable against what is actually there, and a 206
   * promising bytes that do not exist is the worse of the two answers.
   */
  private measure(
    res: Response,
    size: number,
    range: { start: number; end: number } | null,
  ): boolean {
    if (!range) {
      res.setHeader('Content-Length', String(size))
      return true
    }
    const end = Math.min(range.end, size - 1)
    if (range.start > end) {
      this.retract(res)
      res.setHeader('Content-Range', `bytes */${size}`)
      res.status(416).end()
      return false
    }
    res.status(206)
    res.setHeader('Content-Range', `bytes ${range.start}-${end}/${size}`)
    res.setHeader('Content-Length', String(end - range.start + 1))
    return true
  }

  /**
   * The bytes out, and the stream closed whatever happens.
   *
   * Shared by the original and the variant, because the invariant is the same
   * for both: a source stream is never left dangling. On S3 it is a pooled
   * socket the SDK cannot reuse until the body is drained or the stream is
   * destroyed, so one abandoned download would cost a connection for good; on a
   * variant it is also the temporary file the transform wrote, which is removed
   * when the stream closes and would otherwise stay in `tmpdir` for ever.
   */
  private async send(res: Response, stream: Readable, key: string): Promise<void> {
    // The client may already have gone while the bytes were being made ready.
    if (res.destroyed) {
      stream.destroy()
      return
    }
    try {
      await pipeline(stream, res)
    } catch (err) {
      stream.destroy()
      // The bytes have begun. There is no status left to change and no envelope
      // left to send, so the only honest signal is a body that stops short —
      // and nothing is rethrown, because the exception filter would otherwise
      // try to write a 500 into a response that is already committed.
      if (!res.writableEnded) res.destroy()
      // A reader closing a tab is the common case, not an incident.
      if (!isClientGone(err)) this.report(key, err)
    }
  }

  /**
   * How long to wait before asking again, when the answer is one worth
   * repeating.
   *
   * Both 503s on this route mean "come back shortly", and §7.2 pairs that word
   * with a number for the transform queue's. The store's said it in prose
   * alone, leaving the caller — an `<img>` behind a CDN, with no key and no
   * SDK — to invent an interval. A 404 and the 500 for a refused key get none:
   * neither is transient.
   */
  private retryable<T>(res: Response, error: T): T {
    if (error instanceof TransformBusyException || error instanceof StorageUnavailableException) {
      res.setHeader('Retry-After', '2')
    }
    return error
  }

  /**
   * Everything the answer had promised, taken back.
   *
   * Nothing has been written yet when this runs, and what goes out instead is a
   * failure envelope — which must not inherit the asset's `ETag`, its
   * `Content-Disposition`, or a year of immutable caching for an answer that
   * will be different as soon as the bytes are back.
   */
  private retract(res: Response): void {
    for (const name of SERVING_HEADERS) res.removeHeader(name)
    res.setHeader('Cache-Control', 'no-store')
  }

  /**
   * Why the bytes could not be opened, as a status.
   *
   * A key the store refuses is not an outage: on disk it is a symlink somebody
   * planted under the asset root, which the adapter refuses rather than reports
   * as missing precisely because a 404 here would hide it. Answering 503 would
   * file that as a transient failure nobody reads, so it is a 500 — logged,
   * with a body that says nothing about storage.
   */
  private unservable(key: string, err: unknown): Error {
    this.report(key, err)
    return err instanceof AssetKeyError
      ? new InternalServerErrorException({ error: 'internal', message: 'Something went wrong.' })
      : new StorageUnavailableException()
  }

  /** One line, with the key — which is ours, never the caller's — and no stack. */
  private report(key: string, err: unknown): void {
    this.logger.error(
      `Asset store failed on ${key}: ${err instanceof Error ? err.message : String(err)}`,
    )
  }
}
