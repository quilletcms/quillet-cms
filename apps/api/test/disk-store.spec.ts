import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DiskAssetStore } from '../src/assets/store/disk.store'
import { ConfigError } from '../src/config/config.schema'

describe('the disk store', () => {
  let root: string
  let store: DiskAssetStore

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'quillet-disk-store-'))
    store = new DiskAssetStore(root)
    await store.check()
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  it.each([
    '../escape',
    'p/../../escape',
    '/etc/passwd',
    'p/a/..%2F..%2Fescape',
    'p\\..\\escape',
    '',
  ])('refuses the key %p before touching the filesystem', async (key) => {
    await expect(store.head(key)).rejects.toThrow(/outside the asset root/)
    await expect(store.deletePrefix(key)).rejects.toThrow(/outside the asset root/)
  })

  it('writes through a temporary file and renames it into place', async () => {
    const source = join(root, 'incoming.bin')
    await writeFile(source, Buffer.from('hello'))
    await store.put('p1/a1/original', { path: source, size: 5, mime: 'application/octet-stream' })
    expect(await readFile(join(root, 'p1', 'a1', 'original'), 'utf8')).toBe('hello')
    // No `.tmp-*` left behind next to it.
    expect(await readdir(join(root, 'p1', 'a1'))).toEqual(['original'])
  })

  it('reads back what it stored, whole and by range, and nothing for a missing key', async () => {
    const source = join(root, 'incoming.bin')
    await writeFile(source, Buffer.from('hello world'))
    await store.put('p1/a1/original', { path: source, size: 11, mime: 'text/plain' })

    expect(await store.head('p1/a1/original')).toEqual({ size: 11 })
    expect(await store.head('p1/a1/w320.webp')).toBeNull()
    expect(await store.get('p1/a1/w320.webp')).toBeNull()

    const whole = await store.get('p1/a1/original')
    expect(whole?.size).toBe(11)
    expect(whole?.range).toBeNull()

    // The range is inclusive, and `size` stays the whole object's, whatever was asked for.
    const part = await store.get('p1/a1/original', { start: 6, end: 10 })
    expect(part?.size).toBe(11)
    expect(part?.range).toEqual({ start: 6, end: 10 })
    const chunks: Buffer[] = []
    for await (const chunk of part!.stream) chunks.push(chunk as Buffer)
    expect(Buffer.concat(chunks).toString('utf8')).toBe('world')
  })

  it('overwrites a key idempotently and removes a whole prefix at once', async () => {
    const source = join(root, 'incoming.bin')
    await writeFile(source, Buffer.from('first'))
    await store.put('p1/a1/original', { path: source, size: 5, mime: 'text/plain' })
    await writeFile(source, Buffer.from('second'))
    await store.put('p1/a1/original', { path: source, size: 6, mime: 'text/plain' })
    expect(await readFile(join(root, 'p1', 'a1', 'original'), 'utf8')).toBe('second')

    await store.put('p1/a1/w320.webp', { path: source, size: 6, mime: 'image/webp' })
    await store.deletePrefix('p1/a1/')
    expect(await store.head('p1/a1/original')).toBeNull()
    expect(await store.head('p1/a1/w320.webp')).toBeNull()
    // A prefix that is not there is not an error: a delete runs after a failed upload too.
    await expect(store.deletePrefix('p1/a1/')).resolves.toBeUndefined()
  })

  /**
   * The one way a lexically clean key can still leave the root. Nothing in a
   * key comes from a request, so this is defence in depth — but the bytes under
   * this root are served publicly, and a link planted in it would be too.
   */
  it('never writes through a symlink that leaves the root', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'quillet-outside-'))
    const source = join(root, 'incoming.bin')
    try {
      await writeFile(source, Buffer.from('hello'))
      await symlink(outside, join(root, 'p2'))
      await expect(
        store.put('p2/a1/original', { path: source, size: 5, mime: 'text/plain' }),
      ).rejects.toThrow(/outside the asset root/)
      expect(await readdir(outside)).toEqual([])
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })

  it('never deletes through a symlink that leaves the root', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'quillet-outside-'))
    try {
      await writeFile(join(outside, 'keep.txt'), 'keep')
      await symlink(outside, join(root, 'p3'))
      await expect(store.deletePrefix('p3/a1/')).rejects.toThrow(/outside the asset root/)
      expect(await readdir(outside)).toEqual(['keep.txt'])
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })

  it('serves nothing for a key that is a symlink rather than a file', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'quillet-outside-'))
    try {
      await writeFile(join(outside, 'secret.txt'), 'secret')
      await mkdir(join(root, 'p4', 'a1'), { recursive: true })
      await symlink(join(outside, 'secret.txt'), join(root, 'p4', 'a1', 'original'))
      expect(await store.head('p4/a1/original')).toBeNull()
      expect(await store.get('p4/a1/original')).toBeNull()
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })

  it('fails boot when the root cannot be used', async () => {
    const file = join(root, 'not-a-directory')
    await writeFile(file, 'x')
    await expect(new DiskAssetStore(file).check()).rejects.toBeInstanceOf(ConfigError)
    await expect(new DiskAssetStore(file).check()).rejects.toThrow(/ASSET_DISK_ROOT/)
  })

  it('leaves no probe behind when the root is usable', async () => {
    await new DiskAssetStore(root).check()
    expect(await readdir(root)).toEqual([])
  })
})
