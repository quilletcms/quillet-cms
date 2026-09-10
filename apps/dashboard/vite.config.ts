import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import path from 'node:path'

const api = process.env.VITE_API_ORIGIN ?? 'http://localhost:3000'

export default defineConfig(({ mode }) => ({
  plugins: [
    // Order matters: the router plugin must run before react so route files are
    // generated before the React plugin transforms them.
    tanstackRouter({ target: 'react', autoCodeSplitting: true }),
    react(),
    tailwindcss(),
  ],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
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
