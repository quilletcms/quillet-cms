// The release gate: a `vX.Y.Z` tag publishes an image, so the tag, the root
// package.json and the changelog have to agree before anything is pushed.
// Dependency-free on purpose — it runs before `npm ci`.
import { readFileSync } from 'node:fs'

const [, , first, second] = process.argv

function fail(message) {
  process.stderr.write(`${message}\n`)
  process.exit(1)
}

if (first === '--notes') {
  const version = second
  if (!version) fail('usage: check-release-version.mjs --notes <version>')
  const lines = readFileSync('CHANGELOG.md', 'utf8').split('\n')
  const start = lines.findIndex((line) => line.startsWith(`## [${version}]`))
  if (start === -1) fail(`CHANGELOG.md has no "## [${version}]" section.`)
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((line) => line.startsWith('## ['))
  process.stdout.write(`${(end === -1 ? rest : rest.slice(0, end)).join('\n').trim()}\n`)
  process.exit(0)
}

const tag = first
if (!tag) fail('usage: check-release-version.mjs <tag>')
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
if (tag !== `v${version}`) {
  fail(`The tag ${tag} does not match package.json's version ${version}; tag v${version} or bump the version first.`)
}
