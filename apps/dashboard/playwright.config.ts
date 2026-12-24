import path from 'node:path'
import { defineConfig, devices } from '@playwright/test'
import { readApiEnv } from './e2e/global-setup'
import { API_ORIGIN, API_PORT, API_PORT_MOVED } from './e2e/origin'

/** The repository root: both dev servers are workspace scripts run from there. */
const root = path.resolve(import.meta.dirname, '../..')

/**
 * The browser verification of the dashboard (spec §9.5).
 *
 * Against the real stack, deliberately: Mongo and Redis from `docker
 * compose`, the API on :3000 (or on `E2E_API_PORT`, `e2e/origin.ts`), and the
 * dashboard through Vite on :5173 with its proxy carrying `/api` and `/d` to
 * the API. Nothing here is mocked except the two states that cannot be
 * produced on demand — a request still in flight, and one that failed — which
 * `page.route` supplies per test.
 *
 * Two projects rather than two viewport arguments, because the width is what
 * the screenshots are named after and what the layout assertions differ on:
 * `narrow` additionally refuses a horizontal scrollbar on every populated
 * screen, which is the one thing 1024 px can break that 1280 px cannot.
 */
export default defineConfig({
  testDir: 'e2e',
  // Generous, because a test here registers an account, seeds a project and
  // waits on a real Mongo write — and argon2 is slow on purpose.
  timeout: 60_000,
  // None. A browser test that only passes on the second attempt is a flake
  // somebody has to see, and retries are how a suite stops showing them.
  retries: 0,
  // Ten seconds rather than the default five. Every assertion here waits on a
  // round trip to a real API over a dev server that may still be compiling the
  // module it was asked for, with four other workers doing the same — and an
  // assertion that times out under load is a failure about this machine rather
  // than about the dashboard.
  expect: { timeout: 10_000 },
  globalSetup: './e2e/global-setup.ts',
  // The e2e files' own tsconfig, so the `@/*` alias resolves the same way for
  // Playwright's loader as it does for `tsc -p tsconfig.e2e.json`.
  tsconfig: './tsconfig.e2e.json',
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'wide', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    {
      name: 'narrow',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1024, height: 768 } },
    },
  ],
  webServer: [
    {
      // `env` rather than a wrapper script: Playwright hands these to the child
      // and nothing else has to know the file exists. `api.env` stays the one
      // description of what the API needs to run a suite against.
      command: 'npm run dev -w apps/api',
      cwd: root,
      // With `E2E_API_PORT` set, its `PORT` (`e2e/origin.ts`, which the specs
      // read too) and asset URLs built on the same origin: `.env.example` sets
      // `ASSET_PUBLIC_URL` to :3000, and a URL a spec fetches has to name the
      // API it started. Both win over the root `.env`: the dev script loads
      // that file with `--env-file-if-exists`, and Node never overrides a
      // variable the process was already given. Unset, nothing is overridden.
      env: API_PORT_MOVED
        ? { ...readApiEnv(), PORT: API_PORT, ASSET_PUBLIC_URL: API_ORIGIN }
        : readApiEnv(),
      url: `${API_ORIGIN}/readyz`,
      // A dev server somebody already has open is the one they are watching the
      // logs of. Reused rather than fought with — see CONTRIBUTING.md's warning
      // about which environment that server was started with. Not on CI, where
      // a listening port is a leaked process from an earlier job and reusing it
      // would run the suite against a server nobody configured.
      reuseExistingServer: !process.env.CI,
      // Nest compiles the whole API before it listens.
      timeout: 120_000,
    },
    {
      command: 'npm run dev -w apps/dashboard',
      cwd: root,
      // The router devtools are a floating panel over the app: in every
      // screenshot, and audited by axe as though we had written them.
      // With `E2E_API_PORT` set, `VITE_API_ORIGIN` is where `vite.config.ts`
      // proxies `/api` and `/d`, so the dashboard talks to the API started
      // above; unset, Vite's own default (:3000) stands.
      env: API_PORT_MOVED
        ? { VITE_DEVTOOLS: 'off', VITE_API_ORIGIN: API_ORIGIN }
        : { VITE_DEVTOOLS: 'off' },
      url: 'http://localhost:5173',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
})
