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
import { pipeline } from 'node:stream/promises'
import { isAssetId } from '../assets/asset-id'
import { AssetsService } from '../assets/assets.service'
import type { AssetDocument } from '../assets/schemas/asset.schema'
import {
  AssetKeyError,
  ASSET_STORE,
  type AssetStore,
  type StoredObject,
} from '../assets/store/asset-store'
import { variantQuerySchema } from '../assets/variant-query'
import { StorageUnavailableException } from '../common/errors/storage-unavailable'
import { ifNoneMatches } from '../common/http/if-none-match'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { ProjectsService } from '../projects/projects.service'
import {
  ASSET_CACHE_CONTROL,
  contentTypeOf,
  dispositionFor,
  parseRange,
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
    description: '`public, max-age=31536000, immutable`: the bytes at this URL never change.',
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
    @Inject(ASSET_STORE) private readonly store: AssetStore,
  ) {}

  @Get(':id')
  @ApiRoute({
    id: 'delivery.asset',
    summary: 'Read a file’s bytes',
    description:
      'Public and immutable: an `<img>` sends no key, and the id is the only thing between the bytes and a ' +
      'reader who does not know it (§10). `?w=` and `?f=` ask for a scaled, re-encoded copy of a raster ' +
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
        headers: BYTES_HEADERS,
      },
      {
        status: 304,
        description:
          'The copy the caller holds is the bytes. `ETag` and `Cache-Control` are repeated.',
        headers: BYTES_HEADERS,
      },
      {
        status: 416,
        description: 'The range starts past the end. `Content-Range: bytes */<size>`.',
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

  /**
   * The same headers and no body. Excluded from the document rather than given
   * an operation of its own: the route is documented once, on `GET`, and the
   * contract test refuses an operation id it did not name.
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
    const etag = `"${asset.sha256}"`
    res.setHeader('ETag', etag)
    res.setHeader('Cache-Control', ASSET_CACHE_CONTROL)
    res.setHeader('Accept-Ranges', 'bytes')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Type', contentTypeOf(asset.mime))
    res.setHeader('Content-Disposition', dispositionFor(asset.mime, asset.name))
    if (asset.mime === 'image/svg+xml') res.setHeader('Content-Security-Policy', SVG_CSP)

    // Both conditional answers are decided before the store is asked for
    // anything, so neither can leave a stream behind to be cleaned up.
    const header = req.headers['if-none-match']
    if (ifNoneMatches(typeof header === 'string' ? header : undefined, etag)) {
      res.status(304).end()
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
      res.setHeader('Content-Range', `bytes */${asset.size}`)
      res.status(416).end()
      return
    }
    await this.stream(res, asset.storageKey, asset.size, range, withBody)
  }

  private async lookup(slug: string, id: string): Promise<AssetDocument | null> {
    const project = await this.projects.bySlug(slug)
    return project ? this.assets.byIdInProject(project._id, id) : null
  }

  /** The bytes from the store, whole or ranged; `HEAD` gets the headers alone. */
  private async stream(
    res: Response,
    key: string,
    size: number,
    range: { start: number; end: number } | null,
    withBody: boolean,
  ): Promise<void> {
    if (range) {
      res.status(206)
      res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${size}`)
      res.setHeader('Content-Length', String(range.end - range.start + 1))
    } else {
      res.setHeader('Content-Length', String(size))
    }
    // Before the store is opened at all: a `HEAD` that fetched a body would
    // hold a pooled connection open for bytes nobody is going to read.
    if (!withBody) {
      res.end()
      return
    }

    let object: StoredObject | null
    try {
      object = await this.store.get(key, range ?? undefined)
    } catch (err) {
      this.retract(res)
      throw this.unservable(key, err)
    }
    // A row whose bytes are missing — a restore from two different moments
    // (§12) — is a 404 the next request notices.
    if (!object) {
      this.retract(res)
      throw new NotFoundException(NOT_FOUND)
    }
    // The client may already have gone while the store was being opened.
    if (res.destroyed) {
      object.stream.destroy()
      return
    }

    try {
      await pipeline(object.stream, res)
    } catch (err) {
      // The store's stream is never left dangling: on S3 it is a pooled socket
      // the SDK cannot reuse until the body is drained or the stream destroyed,
      // so one abandoned download would cost a connection for good.
      object.stream.destroy()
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
