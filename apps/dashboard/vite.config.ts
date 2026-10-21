import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const api = process.env.VITE_API_ORIGIN ?? 'http://localhost:3000'

/**
 * The release this build is, for the sign-in page's footer (`lib/version.ts`).
 * Read from this package's manifest because the dashboard and the API ship
 * under one version; `vitest.config.ts` defines the same constant the same way.
 */
const { version } = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, 'package.json'), 'utf8'),
) as { version: string }

/**
 * One line when the dev server is actually listening, in the shape the API
 * writes — so `npm run dev` ends in two lines that say the same kind of thing
 * about both halves, rather than Vite's banner beside a JSON record.
 *
 * Vite's own banner still prints; this is the line that matches the API's, and
 * it is the one that is true of the port finally bound, which is not always the
 * configured one when something else already holds it.
 */
function announce() {
  return {
    name: 'quillet-announce',
    apply: 'serve' as const,
    configureServer(server: {
      httpServer: { once(e: string, fn: () => void): void } | null
      resolvedUrls: { local: string[] } | null
    }) {
      server.httpServer?.once('listening', () => {
        // Deferred a tick: `resolvedUrls` is filled in after this event.
        setTimeout(() => {
          const url = server.resolvedUrls?.local[0] ?? 'http://localhost:5173'
          process.stdout.write(
            JSON.stringify({
              level: 'info',
              time: new Date().toISOString(),
              requestId: null,
              context: 'Quillet',
              message: `Dashboard listening on ${url.replace(/\/$/, '')} — API on ${api}`,
            }) + '\n',
          )
        }, 0)
      })
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [
    // Order matters: the router plugin must run before react so route files are
    // generated before the React plugin transforms them.
    tanstackRouter({ target: 'react', autoCodeSplitting: true }),
    react(),
    tailwindcss(),
    announce(),
  ],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  define: { __APP_VERSION__: JSON.stringify(version) },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: api, changeOrigin: false },
      '/d': { target: api, changeOrigin: false },
    },
  },
  // Source maps in development and in a preview build, never in the one that
  // ships: the API serves `/assets/` publicly with a year of `immutable`
  // caching, so a production map is the whole unminified dashboard — every
  // comment in this repository included — handed to anybody who asks. They are
  // also most of the build's weight: 6.4 MB of 8.1 MB.
  build: { outDir: 'dist', sourcemap: mode !== 'production' },
}))
