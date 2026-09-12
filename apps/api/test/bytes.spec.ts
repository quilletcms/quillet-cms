import { formatBytes, parseByteSize } from '../src/common/bytes'

describe('byte sizes', () => {
  it.each([
    ['25mb', 25 * 1024 * 1024],
    ['512kb', 512 * 1024],
    ['5gb', 5 * 1024 * 1024 * 1024],
    ['1.5mb', Math.floor(1.5 * 1024 * 1024)],
    ['1024', 1024],
    ['0', 0],
    ['2tb', 2 * 1024 ** 4],
    [' 10 MB ', 10 * 1024 * 1024],
  ])('parses %p as %d', (text, expected) => {
    expect(parseByteSize(text)).toBe(expected)
  })

  it.each(['', 'mb', '-1', '10 megs', '1e3', 'ten'])('refuses %p', (text) => {
    expect(parseByteSize(text)).toBeNull()
  })

  it.each([
    [0, '0 B'],
    [999, '999 B'],
    [1024, '1 KB'],
    [26214400, '25 MB'],
    [10 * 1024 * 1024, '10 MB'],
    [31457280, '30 MB'],
    [5 * 1024 * 1024 * 1024, '5 GB'],
    [Math.round(4.9 * 1024 * 1024 * 1024), '4.9 GB'],
    // Every unit `parseByteSize` accepts has a step here, or a quota written
    // as `2tb` would be read back to a person as `2048 GB`.
    [2 * 1024 ** 4, '2 TB'],
    [Math.round(1.5 * 1024 ** 4), '1.5 TB'],
  ])('formats %d as %p', (bytes, expected) => {
    expect(formatBytes(bytes)).toBe(expected)
  })
})
