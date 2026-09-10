import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import path from 'node:path'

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
  test: {
    environment: 'jsdom',
    globals: false,
    setupFiles: ['./test/setup.ts'],
    css: false,
    include: ['test/**/*.test.{ts,tsx}'],
  },
})
