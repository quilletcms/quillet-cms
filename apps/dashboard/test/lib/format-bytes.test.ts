import { describe, expect, it } from 'vitest'
import { formatBytes } from '@/lib/format-bytes'

describe('formatBytes', () => {
  it.each([
    [0, '0 B'],
    [999, '999 B'],
    [1024, '1 KB'],
    [482113, '471 KB'],
    [26214400, '25 MB'],
    [10 * 1024 * 1024, '10 MB'],
    [31457280, '30 MB'],
    [Math.round(1.2 * 1024 ** 3), '1.2 GB'],
    [5 * 1024 ** 3, '5 GB'],
    [Math.round(4.9 * 1024 ** 3), '4.9 GB'],
  ])('spells %d as %s, the way the API spells its own limits', (bytes, expected) => {
    expect(formatBytes(bytes)).toBe(expected)
  })
})
