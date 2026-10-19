import { randomBytes } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AssetKeyError, type AssetStore } from '../src/assets/store/asset-store'
import { DiskAssetStore } from '../src/assets/store/disk.store'
import { S3AssetStore } from '../src/assets/store/s3.store'
import { ConfigError } from '../src/config/config.schema'

/** The whole stream, so a range can be compared byte for byte. */
async function drain(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

/** The S3 run is proved wherever MinIO is up, and skipped — visibly — where it is not. */
const S3_ENDPOINT = process.env.TEST_S3_ENDPOINT
if (!S3_ENDPOINT) console.log('store.contract: TEST_S3_ENDPOINT is unset, skipping the s3 run')

const s3Config = (prefix: string) => ({
  endpoint: S3_ENDPOINT ?? 'http://localhost:9002',
  region: 'us-east-1',
  bucket: 'quillet-test',
  accessKeyId: 'quillet',
  secretAccessKey: 'quillet-local',
  forcePathStyle: true,
  prefix,
})

type Adapter = {
  name: string
  make: () => Promise<{ store: AssetStore; cleanup: () => Promise<void> }>
}

const ADAPTERS: Adapter[] = [
  {
    name: 'disk',
    make: async () => {
      const root = await mkdtemp(join(tmpdir(), 'quillet-store-'))
      return {
        store: new DiskAssetStore(root),
        cleanup: () => rm(root, { recursive: true, force: true }),
      }
    },
  },
  ...(S3_ENDPOINT
    ? [
        {
          name: 's3 (MinIO)',
          make: async () => {
            const prefix = `contract-${randomBytes(4).toString('hex')}`
            const store = new S3AssetStore(s3Config(prefix))
            // `p/` and not `''`: an empty prefix is a whole-bucket delete, which
            // both adapters now refuse outright. Every key below is under `p/`.
            return { store, cleanup: () => store.deletePrefix('p/') }
          },
        },
      ]
    : []),
]

describe.each(ADAPTERS)('the $name store honours the contract', ({ make }) => {
  let store: AssetStore
  let cleanup: () => Promise<void>
  let scratch: string

  beforeAll(async () => {
    ;({ store, cleanup } = await make())
    await store.check()
    scratch = await mkdtemp(join(tmpdir(), 'quillet-store-src-'))
  })
  afterAll(async () => {
    await cleanup()
    await rm(scratch, { recursive: true, force: true })
  })

  async function file(name: string, bytes: Buffer) {
    const path = join(scratch, name)
    await writeFile(path, bytes)
    return { path, size: bytes.length, mime: 'application/octet-stream' }
  }

  it('answers null for a key that holds nothing', async () => {
    expect(await store.head('p/missing/original')).toBeNull()
    expect(await store.get('p/missing/original')).toBeNull()
  })

  it('puts, heads and gets whole objects and inclusive ranges', async () => {
    const bytes = Buffer.from('0123456789abcdef')
    await store.put('p/a1/original', await file('a1', bytes))
    expect(await store.head('p/a1/original')).toEqual({ size: 16 })

    const whole = await store.get('p/a1/original')
    expect(whole?.size).toBe(16)
    expect(whole?.range).toBeNull()
    expect(await drain(whole!.stream)).toEqual(bytes)

    const part = await store.get('p/a1/original', { start: 2, end: 5 })
    expect(part?.range).toEqual({ start: 2, end: 5 })
    expect(part?.size).toBe(16)
    expect((await drain(part!.stream)).toString()).toBe('2345')
  })

  it('overwrites idempotently', async () => {
    await store.put('p/a2/original', await file('a2-first', Buffer.from('first')))
    await store.put('p/a2/original', await file('a2-second', Buffer.from('second')))
    await store.put('p/a2/original', await file('a2-third', Buffer.from('second')))
    expect((await drain((await store.get('p/a2/original'))!.stream)).toString()).toBe('second')
  })

  it('moves an object, replacing what was at the destination', async () => {
    await store.put('p/m1/staged', await file('m1-staged', Buffer.from('moved')))
    await store.put('p/m1/original', await file('m1-old', Buffer.from('old')))
    await store.move('p/m1/staged', 'p/m1/original')
    expect(await store.head('p/m1/staged')).toBeNull()
    expect((await drain((await store.get('p/m1/original'))!.stream)).toString()).toBe('moved')
    // Into a directory that does not exist yet, as an import's first promotion is.
    await store.put('p/m2/staged', await file('m2-staged', Buffer.from('fresh')))
    await store.move('p/m2/staged', 'p/m2-final/original')
    expect((await drain((await store.get('p/m2-final/original'))!.stream)).toString()).toBe('fresh')
  })

  it('refuses to move what is not there', async () => {
    await expect(store.move('p/missing/staged', 'p/missing/original')).rejects.toThrow()
    expect(await store.head('p/missing/original')).toBeNull()
  })

  it('round-trips a multi-megabyte binary body byte for byte', async () => {
    // Short ASCII round-trips through a store that reframes or transcodes the
    // body; three megabytes of random bytes across many chunks does not.
    const bytes = randomBytes(3 * 1024 * 1024)
    await store.put('p/a4/original', await file('a4', bytes))
    expect(await store.head('p/a4/original')).toEqual({ size: bytes.length })
    // `Buffer.equals`, not `toEqual`: Jest compares a Buffer element by element
    // through its own recursion, which is seconds for three megabytes on a
    // loaded two-core runner and was the one timeout in the first CI run.
    expect((await drain((await store.get('p/a4/original'))!.stream)).equals(bytes)).toBe(true)

    const mid = await store.get('p/a4/original', { start: 1_048_576, end: 1_048_585 })
    expect(mid?.size).toBe(bytes.length)
    expect(await drain(mid!.stream)).toEqual(bytes.subarray(1_048_576, 1_048_586))
  })

  it('clamps a range that runs past the end, and empties one wholly past it', async () => {
    await store.put('p/a5/original', await file('a5', Buffer.from('abc')))
    // Overlapping the end serves what there is; `size` is always the whole
    // object, so a caller can tell the two apart and answer 206 or 416 itself.
    const overlapping = await store.get('p/a5/original', { start: 1, end: 99 })
    expect(overlapping?.size).toBe(3)
    expect((await drain(overlapping!.stream)).toString()).toBe('bc')

    const past = await store.get('p/a5/original', { start: 50, end: 99 })
    expect(past?.size).toBe(3)
    expect(past?.range).toEqual({ start: 50, end: 99 })
    expect(await drain(past!.stream)).toEqual(Buffer.alloc(0))
  })

  it('scopes a delete to the directory, trailing slash or not', async () => {
    await store.put('p/a6/original', await file('a6', Buffer.from('x')))
    await store.put('p/a60/original', await file('a60', Buffer.from('y')))
    await store.deletePrefix('p/a6')
    expect(await store.head('p/a6/original')).toBeNull()
    expect(await store.head('p/a60/original')).toEqual({ size: 1 })
  })

  /**
   * One grammar, not two.
   *
   * Nothing in a key comes from a request — `assetPrefix` builds every one of
   * them — but the two adapters used to disagree about what a legal key was:
   * disk refused a backslash, a percent escape and anything that resolved out
   * of its root, while S3 would have written `p/../escape` into the bucket as a
   * key spelled exactly that way. A shared guard is what makes a key that one
   * backend refuses a key the other refuses too, so a bug cannot be a
   * containment failure on one deployment and a working URL on the next.
   */
  it.each(['', 'p/../escape', '/p/a', 'p//a', 'p\\a', 'p/a%2Fb', 'p/./a', 'p/a b'])(
    'refuses the key %p, whichever backend it is',
    async (key) => {
      await expect(store.head(key)).rejects.toBeInstanceOf(AssetKeyError)
      await expect(store.get(key)).rejects.toBeInstanceOf(AssetKeyError)
      await expect(store.deletePrefix(key)).rejects.toBeInstanceOf(AssetKeyError)
    },
  )

  it('refuses the empty prefix rather than emptying the whole store', async () => {
    await store.put('p/a7/original', await file('a7', Buffer.from('x')))
    await expect(store.deletePrefix('')).rejects.toThrow()
    expect(await store.head('p/a7/original')).toEqual({ size: 1 })
  })

  it('deletes everything under a prefix, and nothing beside it', async () => {
    await store.put('p/a3/original', await file('a3', Buffer.from('x')))
    await store.put('p/a3/w640.webp', await file('a3v', Buffer.from('y')))
    await store.put('p/a30/original', await file('a30', Buffer.from('z')))
    await store.deletePrefix('p/a3/')
    expect(await store.head('p/a3/original')).toBeNull()
    expect(await store.head('p/a3/w640.webp')).toBeNull()
    expect(await store.head('p/a30/original')).toEqual({ size: 1 })
    // Missing keys are not an error.
    await expect(store.deletePrefix('p/never/')).resolves.toBeUndefined()
  })
})

const describeS3 = S3_ENDPOINT ? describe : describe.skip
describeS3('the s3 store at boot', () => {
  it('fails check() against a bucket that does not exist', async () => {
    const store = new S3AssetStore({ ...s3Config('x'), bucket: 'quillet-no-such-bucket' })
    await expect(store.check()).rejects.toBeInstanceOf(ConfigError)
    await expect(store.check()).rejects.toThrow(/ASSET_S3_BUCKET/)
  })
})

/**
 * A store that answers *badly*, which MinIO never does.
 *
 * The failures that matter most for a bucket in production — a per-key refusal
 * inside a bulk delete, a listing that says there is more and then does not say
 * where, a 403 from a rotated key — cannot be provoked from a healthy MinIO, and
 * every one of them is a silent success or an unreadable message if the adapter
 * gets it wrong. A stub speaking S3's XML back at the SDK provokes all three, and
 * it needs no container, so these run on every checkout.
 */
describe('the s3 store against a store that answers badly', () => {
  let server: Server
  let handler: (req: IncomingMessage, res: ServerResponse) => void

  beforeAll(async () => {
    server = createServer((req, res) => handler(req, res))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  })
  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    )
  })

  const xml = (res: ServerResponse, status: number, body: string) => {
    res.writeHead(status, { 'content-type': 'application/xml' })
    res.end(`<?xml version="1.0" encoding="UTF-8"?>${body}`)
  }

  const listing = (contents: string, truncated = false) =>
    `<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">` +
    `<Name>quillet-test</Name><IsTruncated>${truncated}</IsTruncated>${contents}` +
    `</ListBucketResult>`

  const stubStore = () =>
    new S3AssetStore({
      endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      region: 'us-east-1',
      bucket: 'quillet-test',
      accessKeyId: 'stub',
      secretAccessKey: 'stub-secret',
      forcePathStyle: true,
      prefix: '',
    })

  it('puts the file itself, not an aws-chunked reframing of it', async () => {
    // The SDK's default checksum behaviour sends a PutObject as
    // `content-encoding: aws-chunked` with a CRC32 trailer and no real
    // Content-Length. MinIO parses that, so the contract run above stays green
    // either way; a store that does not either refuses the request or stores
    // the framing as the object. Only the wire shows it, so assert the wire.
    const seen: Record<string, string | string[] | undefined> = {}
    let bodyBytes = 0
    handler = (req, res) => {
      Object.assign(seen, req.headers)
      req.on('data', (chunk: Buffer) => {
        bodyBytes += chunk.length
      })
      req.on('end', () => res.writeHead(200, { etag: '"stub"' }).end())
    }

    const path = join(tmpdir(), `quillet-put-${randomBytes(4).toString('hex')}`)
    const bytes = randomBytes(64)
    await writeFile(path, bytes)
    try {
      await stubStore().put('p/a/original', { path, size: 64, mime: 'application/octet-stream' })
    } finally {
      await rm(path, { force: true })
    }

    expect(seen['content-length']).toBe('64')
    expect(seen['content-encoding']).toBeUndefined()
    expect(seen['x-amz-content-sha256']).not.toBe('STREAMING-UNSIGNED-PAYLOAD-TRAILER')
    expect(bodyBytes).toBe(64)
  })

  it('fails deletePrefix when a key in the batch was refused', async () => {
    handler = (req, res) => {
      if (req.url?.includes('list-type=2')) {
        return xml(res, 200, listing('<Contents><Key>p/a/original</Key><Size>1</Size></Contents>'))
      }
      // `Quiet: true`, so the response carries the failures and nothing else.
      return xml(
        res,
        200,
        `<DeleteResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Error>` +
          `<Key>p/a/original</Key><Code>AccessDenied</Code><Message>Access Denied</Message>` +
          `</Error></DeleteResult>`,
      )
    }
    await expect(stubStore().deletePrefix('p/')).rejects.toThrow(/p\/a\/original.*AccessDenied/)
  })

  it('fails deletePrefix when a truncated listing hands back no continuation token', async () => {
    handler = (req, res) => {
      if (req.url?.includes('list-type=2')) {
        return xml(
          res,
          200,
          listing('<Contents><Key>p/a/original</Key><Size>1</Size></Contents>', true),
        )
      }
      return xml(res, 200, `<DeleteResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"/>`)
    }
    await expect(stubStore().deletePrefix('p/')).rejects.toThrow(/truncated/i)
  })

  it('says which kind of failure check() met, since HEAD carries no error body', async () => {
    handler = (_req, res) => res.writeHead(404).end()
    await expect(stubStore().check()).rejects.toThrow(/HTTP 404/)

    handler = (_req, res) => res.writeHead(403).end()
    await expect(stubStore().check()).rejects.toThrow(/HTTP 403/)
  })

  it('keeps the credentials out of the reason it reports', async () => {
    handler = (_req, res) => res.writeHead(403).end()
    const err = await stubStore()
      .check()
      .catch((e: unknown) => e as Error)
    const everything = JSON.stringify(err, Object.getOwnPropertyNames(err))
    expect(everything).not.toContain('stub-secret')
  })
})
