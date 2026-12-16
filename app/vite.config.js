import { env } from 'node:process'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { leganWorker } from './worker/legan-worker.mjs'

export default defineConfig({
  plugins: [react(), viteSingleFile(), leganWorker()],
  build: { outDir: 'dist', assetsInlineLimit: 100000000, chunkSizeWarningLimit: 100000 },
  server: { port: 5173, strictPort: true, proxy: { '/api': env.LEGAN_API || 'http://localhost:8787' } },
})
