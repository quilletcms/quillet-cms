import { truncateUtf8 } from '../src/webhooks/truncate'

describe('truncateUtf8', () => {
  it('decodes a short body whole', () => {
    expect(truncateUtf8(Buffer.from('busy'), 4096)).toBe('busy')
  })

  it('cuts at 4 KB on a character boundary, so nothing broken is stored', () => {
    // Two thousand euro signs are six thousand bytes; 4096 falls one byte into
    // the 1366th character, which is dropped rather than half-kept.
    const cut = truncateUtf8(Buffer.from('€'.repeat(2000)), 4096)
    expect(cut).toBe('€'.repeat(1365))
    expect(cut).not.toContain('�')
    expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(4096)
  })

  it('keeps a full 4 KB when the cut lands on a boundary', () => {
    expect(truncateUtf8(Buffer.from('x'.repeat(10_000)), 4096)).toBe('x'.repeat(4096))
    expect(truncateUtf8(Buffer.from('é'.repeat(3000)), 4096)).toBe('é'.repeat(2048))
  })

  it('replaces invalid sequences rather than throwing', () => {
    expect(truncateUtf8(Buffer.from([0x62, 0xff, 0x75]), 4096)).toBe('b�u')
  })
})
