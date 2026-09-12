import {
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
import type { Readable } from 'node:stream'
import { ConfigError, type S3Config } from '../../config/config.schema'
import type { AssetStore, StoredObject } from './asset-store'

/** How many keys one `DeleteObjects` takes — the API's own ceiling. */
const DELETE_PAGE = 1000

function isNotFound(err: unknown): boolean {
  const e = err as Partial<S3ServiceException> & { $metadata?: { httpStatusCode?: number } }
  return e?.name === 'NotFound' || e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404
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
    })
  }

  /** `ASSET_S3_PREFIX` in front, for a bucket shared with something else. */
  private keyOf(key: string): string {
    return this.config.prefix ? `${this.config.prefix}/${key}` : key
  }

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

  async get(key: string, range?: { start: number; end: number }): Promise<StoredObject | null> {
    try {
      const out = await this.client.send(
        new GetObjectCommand({
          Bucket: this.config.bucket,
          Key: this.keyOf(key),
          ...(range ? { Range: `bytes=${range.start}-${range.end}` } : {}),
        }),
      )
      // `ContentRange` is `bytes 2-5/16`; the whole size sits after the slash.
      const size = range
        ? Number(out.ContentRange?.split('/')[1] ?? out.ContentLength ?? 0)
        : Number(out.ContentLength ?? 0)
      return { stream: out.Body as Readable, size, range: range ?? null }
    } catch (err) {
      if (isNotFound(err)) return null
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
    let token: string | undefined
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.config.bucket,
          Prefix: this.keyOf(prefix),
          ContinuationToken: token,
          MaxKeys: DELETE_PAGE,
        }),
      )
      const keys = (page.Contents ?? []).map((o) => ({ Key: o.Key as string }))
      if (keys.length > 0) {
        await this.client.send(
          new DeleteObjectsCommand({
            Bucket: this.config.bucket,
            Delete: { Objects: keys, Quiet: true },
          }),
        )
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined
    } while (token)
  }

  async check(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.config.bucket }))
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      throw new ConfigError(
        `ASSET_S3_BUCKET: cannot reach bucket "${this.config.bucket}" at ${this.config.endpoint} (${reason})`,
      )
    }
  }
}
