import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const script = new URL('./check-release-version.mjs', import.meta.url).pathname

function fixture(version, changelog) {
  const dir = mkdtempSync(join(tmpdir(), 'release-check-'))
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'x', version }))
  writeFileSync(join(dir, 'CHANGELOG.md'), changelog)
  return dir
}

function run(dir, ...args) {
  try {
    return { code: 0, out: execFileSync('node', [script, ...args], { cwd: dir, encoding: 'utf8', stdio: 'pipe' }) }
  } catch (err) {
    return { code: err.status, out: String(err.stdout), err: String(err.stderr) }
  }
}

const CHANGELOG = '# Changelog\n\n## [Unreleased]\n\n## [0.1.0] - 2026-10-01\n\n### Added\n\n- First.\n\n## [0.0.1] - 2026-01-01\n\n- Old.\n'

test('a tag that matches package.json passes', () => {
  assert.equal(run(fixture('0.1.0', CHANGELOG), 'v0.1.0').code, 0)
})

test('a tag that disagrees with package.json fails and says both', () => {
  const r = run(fixture('0.1.0', CHANGELOG), 'v0.1.1')
  assert.equal(r.code, 1)
  assert.match(r.err, /v0\.1\.1/)
  assert.match(r.err, /0\.1\.0/)
})

test('a tag without the v prefix fails', () => {
  assert.equal(run(fixture('0.1.0', CHANGELOG), '0.1.0').code, 1)
})

test('--notes prints only that version section', () => {
  const r = run(fixture('0.1.0', CHANGELOG), '--notes', '0.1.0')
  assert.equal(r.code, 0)
  assert.match(r.out, /### Added/)
  assert.doesNotMatch(r.out, /Old\./)
  assert.doesNotMatch(r.out, /## \[0\.1\.0\]/)
})

test('--notes for a version the changelog lacks fails', () => {
  assert.equal(run(fixture('0.1.0', CHANGELOG), '--notes', '9.9.9').code, 1)
})
