import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { withTestApp, type TestApp } from './setup'

/**
 * The boot check (§4.5), from the outside.
 *
 * `disk-store.spec.ts` proves the adapter's `check()` refuses an unusable
 * root; this proves the application *calls* it, before it listens. The failure
 * it exists for is a container started without its volume: storage that is
 * wrong should stop the process, not surface as a 500 on whichever upload
 * happens to be first.
 */
describe('booting with an unusable asset root', () => {
  it('refuses to start and names the variable that is wrong', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'quillet-asset-boot-'))
    // A file where the root should be: the way a missing mount usually reads.
    const file = join(directory, 'not-a-directory')
    writeFileSync(file, 'x')
    // Captured so that an application which boots when it should not is still
    // closed: left running it holds Mongo and Redis open, and the suite would
    // hang rather than report the regression it just found.
    let booted: TestApp | undefined
    try {
      await expect(
        withTestApp({ env: { ASSET_DISK_ROOT: file } }).then((app) => {
          booted = app
        }),
      ).rejects.toThrow(/ASSET_DISK_ROOT/)
    } finally {
      await booted?.close()
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
