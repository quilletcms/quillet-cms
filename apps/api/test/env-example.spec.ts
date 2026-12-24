import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CONFIG_VARIABLES } from '../src/config/config.schema'
import { apiDirectory } from '../src/openapi/workspace'

/**
 * The variables the template leaves blank deliberately, because blank *is* the
 * setting: each reads `''` as unset and falls back to something the template
 * already sets, and a value spelled out would stop following it.
 *
 * - `MCP_ISSUER_URL` follows `BASE_URL` — see the test that pins it.
 */
const BLANK_ON_PURPOSE = new Set(['MCP_ISSUER_URL'])

/** The committed template, at the repo root next to `docker-compose.yml`. */
const EXAMPLE = join(apiDirectory(), '..', '..', '.env.example')

type Entry = { name: string; value: string; comment: string }

/**
 * The `KEY=value` lines of the template, each with the comment block above it.
 *
 * Parsed rather than imported, because the thing under test is the file a
 * person copies to `.env` — a loader that tolerated a typo in a name would
 * hide exactly the mistake this suite exists to catch.
 */
function entries(text: string): Entry[] {
  const found: Entry[] = []
  let comment: string[] = []

  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line.startsWith('#')) {
      comment.push(line.replace(/^#\s?/, ''))
      continue
    }
    const at = line.indexOf('=')
    if (/^[A-Z][A-Z0-9_]*=/.test(line)) {
      found.push({ name: line.slice(0, at), value: line.slice(at + 1), comment: comment.join(' ') })
    }
    // A blank line, or the assignment just recorded: either way the block above
    // it belongs to whatever came before, not to the next variable.
    comment = []
  }

  return found
}

describe('.env.example', () => {
  const text = readFileSync(EXAMPLE, 'utf8')
  const listed = entries(text)
  const named = listed.map((entry) => entry.name)
  const commentOn = (name: string) => listed.find((entry) => entry.name === name)?.comment ?? ''

  /**
   * Both directions at once. A variable the schema reads and the template omits
   * is a deployment that boots and then crashes on a missing value; one the
   * template lists and the schema does not read is a setting somebody will
   * change expecting an effect.
   */
  it('lists exactly the variables the config schema reads', () => {
    expect([...named].sort()).toEqual([...CONFIG_VARIABLES].sort())
  })

  it('names each variable once', () => {
    expect(new Set(named).size).toBe(named.length)
  })

  it('explains each variable in a comment above it', () => {
    expect(listed.filter((entry) => entry.comment === '').map((entry) => entry.name)).toEqual([])
  })

  it('gives every variable a value, so a copied file boots', () => {
    expect(
      listed
        .filter((entry) => entry.value === '' && !BLANK_ON_PURPOSE.has(entry.name))
        .map((entry) => entry.name),
    ).toEqual([])
  })

  /**
   * The issuer follows `BASE_URL` when blank. A template that spelled it out
   * would keep `http://localhost:3000` for whoever copies the file and changes
   * only `BASE_URL`, and every hosted assistant's sign-in would then be sent to
   * a localhost it cannot reach.
   */
  it('ships MCP_ISSUER_URL blank, following BASE_URL', () => {
    expect(listed.find((entry) => entry.name === 'MCP_ISSUER_URL')?.value).toBe('')
    expect(commentOn('MCP_ISSUER_URL')).toMatch(/leave (it )?blank to use BASE_URL/i)
  })

  /** 6379 and 6380 are taken on the machines this runs on — see the compose file. */
  it('points REDIS_URL at the port docker compose publishes', () => {
    expect(listed.find((entry) => entry.name === 'REDIS_URL')?.value).toBe('redis://localhost:6381')
  })

  it('says what TRUST_PROXY has to be behind an ingress', () => {
    expect(commentOn('TRUST_PROXY')).toMatch(/ingress/i)
  })
})

/**
 * The other half of the same problem.
 *
 * Turbo 2 runs tasks in strict environment mode: a variable it has not been
 * told about is simply not there, whatever the shell exported. So a variable
 * documented in `.env.example` but missing from `turbo.json` cannot be set at
 * all through `npm run dev` at the root — the API boots, fails validation, and
 * blames the person who followed CONTRIBUTING.md.
 *
 * `globalPassThroughEnv` rather than `globalEnv`, because these are inputs to
 * the running process and not to the build: listing them in `globalEnv` would
 * put them in the cache key and make a changed `LOG_LEVEL` rebuild the world.
 */
describe('turbo.json', () => {
  const turbo = JSON.parse(
    readFileSync(join(apiDirectory(), '..', '..', 'turbo.json'), 'utf8'),
  ) as { globalPassThroughEnv?: string[] }

  it('passes every configuration variable through to the tasks it runs', () => {
    const passed = turbo.globalPassThroughEnv ?? []
    expect([...CONFIG_VARIABLES].sort().filter((name) => !passed.includes(name))).toEqual([])
  })
})
