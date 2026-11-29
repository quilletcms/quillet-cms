import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import { readFileSync } from 'node:fs'
import path from 'node:path'

/** The same `__APP_VERSION__` the build defines, so the tests see a real one. */
const { version } = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, 'package.json'), 'utf8'),
) as { version: string }

export default defineConfig({
  plugins: [
    // The same generator the dev server and the build run, so a route file
    // added without a build in between is still in the tree the tests mount.
    // Without code splitting: a test has no use for lazy chunks, and the extra
    // async boundary would only add suspense to assert around.
    tanstackRouter({ target: 'react', autoCodeSplitting: false }),
    react(),
  ],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  define: { __APP_VERSION__: JSON.stringify(version) },
  test: {
    environment: 'jsdom',
    globals: false,
    setupFiles: ['./test/setup.ts'],
    css: false,
    include: ['test/**/*.test.{ts,tsx}'],
    // Room for several of setup.ts's three-second waits in one test or hook.
    testTimeout: 15_000,
    hookTimeout: 15_000,
  },
})
