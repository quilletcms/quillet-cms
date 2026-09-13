import { Logger } from '@nestjs/common'
import type Redis from 'ioredis'
import { StorageUnavailableException } from '../src/common/errors/storage-unavailable'
import { TransformBusyException } from '../src/common/errors/transform-busy'
import { FieldValidationException } from '../src/common/errors/field-error'
import { parseVariantQuery } from '../src/assets/variant-query'
import type { AssetStore } from '../src/assets/store/asset-store'
import { decideVariant, defaultFormatOf, VariantsService } from '../src/assets/variants.service'

const WIDTHS = [320, 640, 960, 1280, 1920, 2560]
const wide = { mime: 'image/png', animated: false, width: 2400 }

describe('variant parameters', () => {
  it('reads w and f, and treats absent or empty as unset', () => {
    expect(parseVariantQuery({ w: '640', f: 'webp' }, WIDTHS)).toEqual({
      width: 640,
      format: 'webp',
    })
    expect(parseVariantQuery({}, WIDTHS)).toEqual({ width: null, format: null })
    expect(parseVariantQuery({ w: '', f: '' }, WIDTHS)).toEqual({ width: null, format: null })
  })

  it.each([
    [{ w: '999' }, 'w', 'Use one of: 320, 640, 960, 1280, 1920, 2560.'],
    [{ w: '640.5' }, 'w', 'Use one of: 320, 640, 960, 1280, 1920, 2560.'],
    [{ f: 'gif' }, 'f', 'Use one of: webp, avif, jpeg, png.'],
    [{ f: 'JPEG' }, 'f', 'Use one of: webp, avif, jpeg, png.'],
  ])('refuses %p on %s', (query, field, message) => {
    expect(() => parseVariantQuery(query, WIDTHS)).toThrow(FieldValidationException)
    try {
      parseVariantQuery(query, WIDTHS)
    } catch (err) {
      expect((err as FieldValidationException).getResponse()).toMatchObject({
        fields: { [field]: message },
      })
    }
  })
})

describe('deciding a variant', () => {
  it('never upscales: a width at or above the image’s own is the image’s width', () => {
    expect(decideVariant(wide, { width: 640, format: 'webp' })).toEqual({
      width: 640,
      format: 'webp',
    })
    expect(decideVariant(wide, { width: 2560, format: null })).toEqual({
      width: 2400,
      format: 'png',
    })
    expect(decideVariant({ ...wide, width: 640 }, { width: 640, format: null })).toEqual({
      width: 640,
      format: 'png',
    })
  })

  it('keeps the original format unless asked, and turns a GIF into PNG', () => {
    expect(
      decideVariant(
        { mime: 'image/jpeg', animated: false, width: 800 },
        { width: null, format: 'avif' },
      ),
    ).toEqual({ width: 800, format: 'avif' })
    expect(
      decideVariant({ mime: 'image/gif', animated: false, width: 8 }, { width: 320, format: null }),
    ).toEqual({ width: 8, format: 'png' })
    expect(defaultFormatOf('image/webp')).toBe('webp')
  })

  it('answers null where a variant cannot be made, or nothing was asked for', () => {
    expect(decideVariant(wide, { width: null, format: null })).toBeNull()
    expect(
      decideVariant(
        { mime: 'image/gif', animated: true, width: 1 },
        { width: 320, format: 'webp' },
      ),
    ).toBeNull()
    expect(
      decideVariant(
        { mime: 'image/svg+xml', animated: false, width: null },
        { width: 320, format: null },
      ),
    ).toBeNull()
    expect(
      decideVariant(
        { mime: 'application/pdf', animated: false, width: null },
        { width: 320, format: 'webp' },
      ),
    ).toBeNull()
  })
})

/**
 * The queue is a denial-of-service control, not an optimisation: the bytes
 * route is public and unauthenticated, and a transform is the most expensive
 * thing this process does. So what matters is that a full queue *refuses*
 * rather than growing, and that a transform which throws gives its slot back —
 * a leaked slot would take the route down for good after 32 failures.
 */
describe('the transform queue', () => {
  const SOURCE = {
    _id: 'aaaaaaaaaaaaaaaaaaaaaaaaaa',
    projectId: 'p1',
    mime: 'image/png',
  } as unknown as Parameters<VariantsService['serve']>[0]
  const slotsOf = (service: VariantsService) => (service as unknown as { pending: number }).pending

  /** A store with nothing in it whose originals cannot be read, and a lock nobody else holds. */
  function failing(): { service: VariantsService; lock: string[] } {
    const lock: string[] = []
    const store = {
      head: async () => null,
      get: async () => {
        throw new Error('the bucket went away')
      },
    } as unknown as AssetStore
    const redis = {
      set: async (key: string) => {
        lock.push(`set ${key}`)
        return 'OK'
      },
      del: async (key: string) => {
        lock.push(`del ${key}`)
        return 1
      },
    } as unknown as Redis
    return { service: new VariantsService(store, redis), lock }
  }

  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
  })
  afterAll(() => {
    jest.restoreAllMocks()
  })

  it('gives the slot back when a transform throws', async () => {
    const { service, lock } = failing()
    await expect(service.serve(SOURCE, { width: 320, format: 'webp' })).rejects.toBeInstanceOf(
      StorageUnavailableException,
    )
    expect(slotsOf(service)).toBe(0)
    // And the cross-replica lock too, or every other replica would wait out its
    // thirty seconds for a file this one already failed to write.
    expect(lock).toEqual([
      'set q:av:aaaaaaaaaaaaaaaaaaaaaaaaaa:320.webp',
      'del q:av:aaaaaaaaaaaaaaaaaaaaaaaaaa:320.webp',
    ])
  })

  it('refuses past MAX_PENDING rather than queueing, and takes no slot doing it', async () => {
    const { service, lock } = failing()
    ;(service as unknown as { pending: number }).pending = VariantsService.MAX_PENDING
    await expect(service.serve(SOURCE, { width: 320, format: 'webp' })).rejects.toBeInstanceOf(
      TransformBusyException,
    )
    expect(slotsOf(service)).toBe(VariantsService.MAX_PENDING)
    expect(lock.at(-1)).toBe('del q:av:aaaaaaaaaaaaaaaaaaaaaaaaaa:320.webp')
  })
})
