import { classify, type DiffStatus, type LocalEntry, type RemoteEntry } from '../src/sync/classify'

/** The remote side every row below compares against, unless it has none. */
const remote: RemoteEntry = { key: 'landing/hero', locale: 'en-US', version: 3, hash: 'remote-3' }

/** A local entry, with the fields a row cares about spelled out. */
function local(fields: Partial<LocalEntry>): LocalEntry {
  return { key: 'landing/hero', locale: 'en-US', hash: 'remote-3', ...fields }
}

describe('classify', () => {
  /**
   * The whole decision, as a table.
   *
   * Every row is a state a working copy can genuinely be in, and the six
   * statuses are the complete set of answers — so a change to the rules shows
   * up here as a row that no longer holds rather than as a CLI that silently
   * overwrites somebody's afternoon.
   */
  const table: [string, LocalEntry | null, RemoteEntry | null, DiffStatus][] = [
    [
      'a file the server has never heard of',
      local({ key: 'landing/brand-new', hash: 'newlocal' }),
      null,
      'new-local',
    ],
    ['a document the client did not send at all', null, remote, 'missing-local'],
    [
      'a file and a lock that both match the server',
      local({ hash: 'remote-3', lockHash: 'remote-3', lockVersion: 3 }),
      remote,
      'unchanged',
    ],
    [
      'a file edited since the last sync',
      local({ hash: 'edited', lockHash: 'remote-3', lockVersion: 3 }),
      remote,
      'local-change',
    ],
    [
      'a server that moved on while the file stayed put',
      local({ hash: 'remote-2', lockHash: 'remote-2', lockVersion: 2 }),
      remote,
      'remote-change',
    ],
    [
      'both sides edited since the last sync',
      local({ hash: 'edited', lockHash: 'remote-2', lockVersion: 2 }),
      remote,
      'conflict',
    ],
    [
      'a file never synced whose content happens to match the server',
      local({ hash: 'remote-3' }),
      remote,
      'unchanged',
    ],
    [
      'a file never synced that differs from the server',
      local({ hash: 'localonly' }),
      remote,
      'conflict',
    ],
  ]

  it.each(table)('calls %s %s', (_what, localEntry, remoteEntry, expected) => {
    expect(classify(localEntry, remoteEntry)).toBe(expected)
  })

  /**
   * Half a lock is no lock.
   *
   * A `quillet.lock` written by an older CLI, or hand-edited, can carry one of
   * the two facts and not the other. Guessing from the half that is there is
   * how a "no changes" report ends up overwriting a colleague's edit, so both
   * halves have to be present before the three-way comparison is trusted.
   */
  it.each([
    ['only the hash', { lockHash: 'remote-3' }],
    ['only the version', { lockVersion: 3 }],
  ])('treats a lock entry with %s as no lock at all', (_what, half) => {
    expect(classify(local({ hash: 'edited', ...half }), remote)).toBe('conflict')
    expect(classify(local({ hash: 'remote-3', ...half }), remote)).toBe('unchanged')
  })

  it('reports a version the client last synced that the server has since passed', () => {
    // The hashes agree and the versions do not: the server has been written to
    // and written back to the same content. There is nothing to pull, but the
    // lock is stale, and saying so is what lets the CLI refresh it.
    expect(
      classify(local({ hash: 'remote-3', lockHash: 'remote-3', lockVersion: 2 }), remote),
    ).toBe('remote-change')
  })
})
