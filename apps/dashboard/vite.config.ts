import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import path from 'node:path'

const api = process.env.VITE_API_ORIGIN ?? 'http://localhost:3000'

export default defineConfig({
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
  build: { outDir: 'dist', sourcemap: true },
})
