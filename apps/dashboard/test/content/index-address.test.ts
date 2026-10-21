import { afterEach, describe, expect, it, vi } from 'vitest'
import { recallIndexAddress, rememberIndexAddress } from '@/lib/index-address'

afterEach(() => {
  window.sessionStorage.clear()
  vi.restoreAllMocks()
})

describe('the remembered index address', () => {
  it('remembers the last index search per project and environment, in this tab only', () => {
    rememberIndexAddress('acme', 'main', { view: 'missing', locale: 'de-DE' })

    expect(recallIndexAddress('acme', 'main')).toEqual({ view: 'missing', locale: 'de-DE' })
    // Another environment of the same project is a different list.
    expect(recallIndexAddress('acme', 'staging')).toBeNull()
    expect(recallIndexAddress('other', 'main')).toBeNull()
  })

  it('forgets an address with nothing in it, rather than remembering the plain index', () => {
    rememberIndexAddress('acme', 'main', { view: 'missing' })
    rememberIndexAddress('acme', 'main', {})
    // Back on All content with no filters there is nothing to come back to,
    // and a stale "Back to list" is worse than none.
    expect(recallIndexAddress('acme', 'main')).toBeNull()
  })

  it('does not call a folder on its own a list to come back to', () => {
    // The tree is on screen beside the editor, so a link back to the folder it
    // is already showing would be furniture. With a view beside it, the folder
    // is part of the list and is kept.
    rememberIndexAddress('acme', 'main', { prefix: 'docs/' })
    expect(recallIndexAddress('acme', 'main')).toBeNull()

    rememberIndexAddress('acme', 'main', { view: 'missing', prefix: 'docs/' })
    expect(recallIndexAddress('acme', 'main')).toEqual({ view: 'missing', prefix: 'docs/' })
  })

  it('remembers the status filter and the ordering with the rest of the list', () => {
    rememberIndexAddress('acme', 'main', { status: 'draft', sort: 'key', dir: 'asc' })
    expect(recallIndexAddress('acme', 'main')).toEqual({ status: 'draft', sort: 'key', dir: 'asc' })
  })

  it('drops values that are not what the index writes', () => {
    window.sessionStorage.setItem(
      'quillet:index:acme:main',
      JSON.stringify({ view: 42, q: 'hi', status: 'live' }),
    )
    expect(recallIndexAddress('acme', 'main')).toEqual({ q: 'hi' })
  })

  it('survives a storage that throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded')
    })
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Denied')
    })

    // A private window, or site data blocked: a convenience must not be the
    // reason a screen fails to draw.
    expect(() => rememberIndexAddress('acme', 'main', { view: 'missing' })).not.toThrow()
    expect(recallIndexAddress('acme', 'main')).toBeNull()
  })

  it('reads nothing out of a value it did not write', () => {
    window.sessionStorage.setItem('quillet:index:acme:main', 'not json')
    expect(recallIndexAddress('acme', 'main')).toBeNull()
    window.sessionStorage.setItem('quillet:index:acme:main', '["missing"]')
    expect(recallIndexAddress('acme', 'main')).toBeNull()
  })
})
