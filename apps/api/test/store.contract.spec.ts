import { randomBytes } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AssetStore } from '../src/assets/store/asset-store'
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
            return { store, cleanup: () => store.deletePrefix('') }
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
