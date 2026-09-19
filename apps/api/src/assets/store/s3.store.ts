import {
  CopyObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type S3ServiceException,
} from '@aws-sdk/client-s3'
import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { ConfigError, type S3Config } from '../../config/config.schema'
import { AssetKeyError, assertAssetKey, type AssetStore, type StoredObject } from './asset-store'

/** How many keys one `DeleteObjects` takes — the API's own ceiling. */
const DELETE_PAGE = 1000

function isNotFound(err: unknown): boolean {
  const e = err as Partial<S3ServiceException> & { $metadata?: { httpStatusCode?: number } }
  return e?.name === 'NotFound' || e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404
}

/** A `Range` that starts past the last byte. Disk answers it with no bytes; so does this. */
function isRangeNotSatisfiable(err: unknown): boolean {
  const e = err as Partial<S3ServiceException> & { $metadata?: { httpStatusCode?: number } }
  return e?.name === 'InvalidRange' || e?.$metadata?.httpStatusCode === 416
}

/**
 * Why a `HeadBucket` failed, in words an operator can act on.
 *
 * HEAD carries no body, so the SDK has no error document to parse and
 * `err.message` is the bare string `UnknownError` for every failure there is —
 * a typo in the bucket name, a rotated key and an unreachable endpoint all read
 * the same. The status code is what separates them, and §4.5 makes this message
 * the whole of the evidence: boot fails, the process exits, the pod restarts.
 * The credentials are never part of it.
 */
function bucketFailure(err: unknown): string {
  const e = err as { name?: string; message?: string; $metadata?: { httpStatusCode?: number } }
  const name = e?.name ?? 'Error'
  switch (e?.$metadata?.httpStatusCode) {
    case 404:
      return `${name} HTTP 404 — no bucket of that name at this endpoint`
    case 403:
      return `${name} HTTP 403 — the access key is refused for this bucket`
    case 301:
    case 400:
      return `${name} HTTP ${e.$metadata?.httpStatusCode} — wrong region, or wrong path/virtual-host style`
    default: {
      const status = e?.$metadata?.httpStatusCode
      if (status) return `${name} HTTP ${status}`
      // No status at all means the request never got an answer: DNS, TLS, a
      // refused connection. That message is the useful one, so keep it.
      return e?.message && e.message !== name ? `${name}: ${e.message}` : name
    }
  }
}

/**
 * An S3-compatible bucket: DigitalOcean Spaces in production, MinIO in the
 * suite. Objects are written with no ACL — the bucket stays private and the
 * API is the only reader (§4.4).
 */
export class S3AssetStore implements AssetStore {
  private readonly client: S3Client

  constructor(private readonly config: S3Config) {
    this.client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: config.forcePathStyle,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
      // Not every S3-compatible store is AWS. The SDK's default
      // (`WHEN_SUPPORTED`) sends a `PutObject` as `content-encoding:
      // aws-chunked` with a `STREAMING-UNSIGNED-PAYLOAD-TRAILER` and a CRC32
      // trailer, and no real `Content-Length` — 106 bytes on the wire for a
      // 64-byte file. MinIO parses that framing, so the suite would never
      // notice; a store that does not either rejects the request or persists
      // the framing as the object's bytes. `WHEN_REQUIRED` sends the file.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    })
  }

  /**
   * `ASSET_S3_PREFIX` in front, for a bucket shared with something else.
   *
   * The shared grammar is checked here rather than trusted: a bucket takes
   * almost any byte sequence as a key, so `p/../escape` would be stored under
   * that name instead of being refused as it is on disk, and the two backends
   * would disagree about what this API can address. It is checked on the
   * *joined* key as well, because `ASSET_S3_PREFIX` is addressed by this
   * adapter exactly as a key is.
   */
  private keyOf(key: string): string {
    assertAssetKey(key)
    const scoped = this.config.prefix ? `${this.config.prefix}/${key}` : key
    // The joined key too, and not only the caller's half: the prefix is
    // configuration, and one grammar for everything an adapter addresses means
    // there is no second way in even if the schema that validates it changes.
    assertAssetKey(scoped)
    return scoped
  }

  /**
   * A prefix as a *directory*, which is what `deletePrefix` means on disk.
   *
   * `ListObjectsV2` takes a literal string, so `p/a3` would take `p/a30/` with
   * it while disk's `rm` of a resolved directory would not; the trailing slash
   * is what makes the two adapters answer the same.
   *
   * The empty prefix is refused exactly as disk refuses the empty key, and for
   * the same reason twice over: with `ASSET_S3_PREFIX` unset — `values.yaml`'s
   * default — it lists and deletes every object in the bucket and reports
   * success, and with one set it still takes everything this deployment owns.
   * No caller means either; `assetPrefix()` never produces it.
   */
  private scopeOf(prefix: string): string {
    // Before the shared guard, which would refuse the empty prefix in more
    // general words: this one is worth naming for what it would have done.
    if (prefix === '') {
      throw new AssetKeyError('Asset prefix "" would delete every object under this store')
    }
    const key = this.keyOf(prefix)
    return key.endsWith('/') ? key : `${key}/`
  }

  /**
   * One `PutObject` with a real `ContentLength`, and a single attempt: the SDK
   * will not retry a request whose body is a filesystem stream it cannot replay.
   * That is the right default over a retry storm, but it does mean an upload has
   * no resilience to a transient 5xx — a caller that wants one must re-`put`.
   */
  async put(key: string, file: { path: string; size: number; mime: string }): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: this.keyOf(key),
        Body: createReadStream(file.path),
        ContentLength: file.size,
        ContentType: file.mime,
      }),
    )
  }

  async move(from: string, to: string): Promise<void> {
    // A server-side copy and a delete: S3 has no rename, and the bytes never
    // travel through this process. `CopySource` is `bucket/key` with each
    // segment escaped and the slashes between them left alone —
    // `encodeURIComponent` per segment rather than `encodeURI` over the lot,
    // which leaves `?`, `#` and `+` as they are and would address a different
    // object than the one named.
    const source = `${this.config.bucket}/${this.keyOf(from)}`
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/')
    await this.client.send(
      new CopyObjectCommand({
        Bucket: this.config.bucket,
        CopySource: source,
        Key: this.keyOf(to),
      }),
    )
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.config.bucket, Key: this.keyOf(from) }),
    )
  }

  async get(key: string, range?: { start: number; end: number }): Promise<StoredObject | null> {
    try {
      const out = await this.client.send(
        new GetObjectCommand({
          Bucket: this.config.bucket,
          Key: this.keyOf(key),
          ...(range ? { Range: `bytes=${range.start}-${range.end}` } : {}),
        }),
      )
      // `ContentRange` is `bytes 2-5/16`; the whole size sits after the slash,
      // and is `*` on a store that will not say. Its absence means the range
      // was *ignored* and the whole object came back, so say so rather than
      // handing a caller a full body labelled as a part of one.
      const whole = Number(out.ContentRange?.split('/')[1] ?? NaN)
      const served = range && out.ContentRange ? range : null
      const size = Number.isFinite(whole) ? whole : Number(out.ContentLength ?? 0)
      return { stream: out.Body as Readable, size, range: served }
    } catch (err) {
      if (isNotFound(err)) return null
      if (isRangeNotSatisfiable(err)) {
        // Disk answers a range that starts past the last byte with an empty
        // stream and the whole size; one interface, one answer. The size has to
        // be asked for separately — the 416 is a HEAD-shaped error with no body.
        const found = await this.head(key)
        return found ? { stream: Readable.from([]), size: found.size, range: range ?? null } : null
      }
      throw err
    }
  }

  async head(key: string): Promise<{ size: number } | null> {
    try {
      const out = await this.client.send(
        new HeadObjectCommand({ Bucket: this.config.bucket, Key: this.keyOf(key) }),
      )
      return { size: Number(out.ContentLength ?? 0) }
    } catch (err) {
      if (isNotFound(err)) return null
      throw err
    }
  }

  async deletePrefix(prefix: string): Promise<void> {
    const scope = this.scopeOf(prefix)
    let token: string | undefined
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.config.bucket,
          Prefix: scope,
          ContinuationToken: token,
          MaxKeys: DELETE_PAGE,
        }),
      )
      const keys = (page.Contents ?? []).map((o) => ({ Key: o.Key as string }))
      if (keys.length > 0) {
        const out = await this.client.send(
          new DeleteObjectsCommand({
            Bucket: this.config.bucket,
            Delete: { Objects: keys, Quiet: true },
          }),
        )
        // `Quiet: true` means the response carries the *failures* and nothing
        // else. Discarding them is how an asset is recorded as gone while its
        // bytes stay in the bucket, billed and readable, with nobody told — a
        // scoped key with per-prefix permissions produces exactly that. Disk's
        // `rm` throws, so this does too.
        const failed = out.Errors ?? []
        if (failed.length > 0) {
          throw new Error(
            `Deleting under "${scope}" failed for ${failed.length} key(s), first ` +
              `"${failed[0].Key}": ${failed[0].Code ?? 'unknown'}`,
          )
        }
      }
      if (!page.IsTruncated) return
      // A store that says there is more and then does not say where would drop
      // us out of the loop reporting success over objects still standing.
      if (!page.NextContinuationToken) {
        throw new Error(`Listing "${scope}" came back truncated with no continuation token`)
      }
      token = page.NextContinuationToken
    } while (token)
  }

  async check(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.config.bucket }))
    } catch (err) {
      throw new ConfigError(
        `ASSET_S3_BUCKET: cannot reach bucket "${this.config.bucket}" at ` +
          `${this.config.endpoint} (${bucketFailure(err)})`,
      )
    }
  }
}
