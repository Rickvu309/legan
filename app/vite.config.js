import { env } from 'node:process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'

const server = { port: 5173, strictPort: true, proxy: { '/api': env.LEGAN_API || 'http://localhost:8787' } }

const product = {
  plugins: [react()],
  base: '/assets/app/',
  define: { 'import.meta.env.VITE_LEGAN_REMOTE': JSON.stringify('1') },
  build: {
    outDir: 'dist/product', assetsDir: '',
    rollupOptions: { input: { index: fileURLToPath(new URL('index.html', import.meta.url)), login: fileURLToPath(new URL('login.html', import.meta.url)) } },
    assetsInlineLimit: 0, chunkSizeWarningLimit: 100000, sourcemap: false },
  server,
}

export default defineConfig(({ mode }) => mode === 'product' ? product : {
  plugins: [react(), viteSingleFile()],
  build: { outDir: 'dist', assetsInlineLimit: 100000000, chunkSizeWarningLimit: 100000 },
  server,
})
