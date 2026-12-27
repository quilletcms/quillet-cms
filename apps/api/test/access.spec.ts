import {
  GROUP_NAME,
  MAX_GROUPS,
  MAX_LIMITS,
  accessFingerprint,
  deniedFolders,
  lakeReadable,
  limitShapesDocument,
  limitShapesLake,
  limitShapesListing,
  limitsOf,
  nestingProblem,
  underAny,
  type AccessLimit,
} from '../src/access/access'

describe('access rules', () => {
  const limits: AccessLimit[] = [
    { kind: 'folder', path: 'email/', groupIds: ['b'] },
    { kind: 'folder', path: 'site/', groupIds: ['w', 'm'] },
    { kind: 'folder', path: 'vault/', groupIds: [] },
    { kind: 'lake', path: 'backend', groupIds: ['b'] },
  ]

  it('denies every limited folder to a key with no group', () =>
    expect(deniedFolders(limits, null)).toEqual(['email/', 'site/', 'vault/']))

  it('opens a folder to each group it names', () => {
    expect(deniedFolders(limits, 'w')).toEqual(['email/', 'vault/'])
    expect(deniedFolders(limits, 'b')).toEqual(['site/', 'vault/'])
  })

  it('denies nothing when nothing is limited', () => expect(deniedFolders([], null)).toEqual([]))

  it('matches whole folders only', () => {
    expect(underAny('email/welcome', ['email/'])).toBe(true)
    expect(underAny('email/', ['email/'])).toBe(true)
    expect(underAny('emails/welcome', ['email/'])).toBe(false)
    expect(underAny('email', ['email/'])).toBe(false)
  })

  it('reads a lake that is public or names the group', () => {
    expect(lakeReadable(limits, 'web', null)).toBe(true)
    expect(lakeReadable(limits, 'backend', 'b')).toBe(true)
    expect(lakeReadable(limits, 'backend', 'w')).toBe(false)
    expect(lakeReadable(limits, 'backend', null)).toBe(false)
  })

  it('fingerprints a denied set whatever its order', () => {
    expect(accessFingerprint([])).toBe('-')
    expect(accessFingerprint(['b/', 'a/'])).toBe(accessFingerprint(['a/', 'b/']))
    expect(accessFingerprint(['a/'])).toMatch(/^[0-9a-f]{16}$/)
  })

  it('refuses a limit inside or above another, and allows changing one', () => {
    expect(nestingProblem(limits, 'email/receipts/')).toContain('"email/"')
    expect(nestingProblem([{ kind: 'folder', path: 'a/b/', groupIds: [] }], 'a/')).toContain(
      '"a/b/"',
    )
    expect(nestingProblem(limits, 'docs/')).toBeNull()
    expect(nestingProblem(limits, 'email/')).toBeNull()
  })

  it('reads a project row that has no limits field', () => expect(limitsOf({})).toEqual([]))

  // Beyond the cases above: what a row written before access groups existed
  // means for every key, and what a limit with no group left means.
  it('leaves everything public for a row written before limits existed', () => {
    const none = limitsOf({})
    expect(deniedFolders(none, null)).toEqual([])
    expect(deniedFolders(none, 'w')).toEqual([])
    expect(lakeReadable(none, 'backend', null)).toBe(true)
  })

  it('shuts every key out of a limit that names no group, never opening it', () => {
    const emptied: AccessLimit[] = [
      { kind: 'folder', path: 'vault/', groupIds: [] },
      { kind: 'lake', path: 'secrets', groupIds: [] },
    ]
    for (const group of [null, 'w', 'b']) {
      expect(deniedFolders(emptied, group)).toEqual(['vault/'])
      expect(lakeReadable(emptied, 'secrets', group)).toBe(false)
    }
  })

  it('reads stored limits with their ids as strings', () => {
    const id = { toString: () => '66f1c0b8a1b2c3d4e5f60718' }
    expect(
      limitsOf({
        accessLimits: [{ kind: 'lake', path: 'backend', groupIds: [id], updatedBy: 'x' }],
      }),
    ).toEqual([{ kind: 'lake', path: 'backend', groupIds: ['66f1c0b8a1b2c3d4e5f60718'] }])
  })

  it('keeps a lake limit out of the folders it denies, and a folder out of the lakes', () => {
    const mixed: AccessLimit[] = [
      { kind: 'lake', path: 'email', groupIds: [] },
      { kind: 'folder', path: 'web/', groupIds: [] },
    ]
    expect(deniedFolders(mixed, null)).toEqual(['web/'])
    expect(lakeReadable(mixed, 'web', null)).toBe(true)
    expect(nestingProblem(mixed, 'email/')).toBeNull()
  })

  it('says a document is shaped by a limit when its key lies in any limited folder', () => {
    expect(limitShapesDocument(limits, 'email/welcome')).toBe(true)
    expect(limitShapesDocument(limits, 'vault/deep/key')).toBe(true)
    expect(limitShapesDocument(limits, 'emails/welcome')).toBe(false)
    expect(limitShapesDocument(limits, 'docs/intro')).toBe(false)
    // A lake limit names a lake, not a folder of its name.
    expect(limitShapesDocument(limits, 'backend/notes')).toBe(false)
    expect(limitShapesDocument([], 'email/welcome')).toBe(false)
  })

  it('says a lake is shaped by a limit only when it has one of its own', () => {
    expect(limitShapesLake(limits, 'backend')).toBe(true)
    expect(limitShapesLake(limits, 'web')).toBe(false)
    expect(limitShapesLake([{ kind: 'folder', path: 'web/', groupIds: [] }], 'web')).toBe(false)
    expect(limitShapesLake([], 'backend')).toBe(false)
  })

  it('says a listing is shaped by a limit when its prefix lies in a limited folder or above one', () => {
    expect(limitShapesListing(limits, 'email/')).toBe(true)
    expect(limitShapesListing(limits, 'email/receipts/')).toBe(true)
    expect(limitShapesListing([{ kind: 'folder', path: 'a/b/', groupIds: [] }], 'a/')).toBe(true)
    // No prefix lies above every folder.
    expect(limitShapesListing(limits, '')).toBe(true)
    expect(limitShapesListing(limits, 'docs/')).toBe(false)
    expect(limitShapesListing(limits, 'emails/')).toBe(false)
    expect(limitShapesListing([{ kind: 'lake', path: 'backend', groupIds: [] }], '')).toBe(false)
    expect(limitShapesListing([], '')).toBe(false)
  })

  it('names groups in lowercase with dashes, at most 64 characters', () => {
    expect(GROUP_NAME.test('web')).toBe(true)
    expect(GROUP_NAME.test('backend-2')).toBe(true)
    expect(GROUP_NAME.test('Web App')).toBe(false)
    expect(GROUP_NAME.test('-web')).toBe(false)
    expect(GROUP_NAME.test('a'.repeat(64))).toBe(true)
    expect(GROUP_NAME.test('a'.repeat(65))).toBe(false)
    expect([MAX_GROUPS, MAX_LIMITS]).toEqual([50, 200])
  })
})
