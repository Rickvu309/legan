import { env } from 'node:process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { hoverGate } from './scripts/hover-gate.mjs'
import { pageRoutes } from './scripts/page-routes.mjs'
import { bootFrame } from './scripts/boot-frame.mjs'
import { PACKAGE_LIST, licences } from './scripts/licences.mjs'

const server = { port: 5173, strictPort: true, proxy: { '/api': env.LEGAN_API || 'http://localhost:8787' } }

const withoutInlineScripts = {
  name: 'legan-without-inline-scripts',
  transformIndexHtml: html => html.replace(/<script>[^<]*<\/script[^>]*>\n?/gi, ''),
}

const withoutFontPreload = {
  name: 'legan-without-font-preload',
  transformIndexHtml: { order: 'pre', handler: html => html.replace(/<link rel="preload" as="font"[^>]*>\n?/g, '') },
}

const unusedPart = /[\\/]design-system[\\/](?:components|hooks|layout|overlays|templates)[\\/](?!modality\.ts$).*\.tsx?$/

const demoSignIn = /[\\/]src[\\/]auth[\\/]Auth\.tsx$/

const appDir = fileURLToPath(new URL('.', import.meta.url))

const css = { postcss: { plugins: [hoverGate] } }

const product = {
  plugins: [react(), withoutInlineScripts, bootFrame(appDir, { product: true }), pageRoutes(appDir), licences(appDir)],
  resolve: { alias: [{ find: /^\.\/pagePacks\.ts$/, replacement: fileURLToPath(new URL('src/pagePacks.lazy.ts', import.meta.url)) }] },
  base: '/assets/app/',
  define: { 'import.meta.env.VITE_LEGAN_REMOTE': JSON.stringify('1') },
  build: {
    outDir: 'dist/product', assetsDir: '', license: { fileName: PACKAGE_LIST },
    rolldownOptions: {
      treeshake: { moduleSideEffects: [{ test: unusedPart, sideEffects: false }, { test: demoSignIn, sideEffects: false }] },
      input: { index: fileURLToPath(new URL('index.html', import.meta.url)), login: fileURLToPath(new URL('login.html', import.meta.url)), choose: fileURLToPath(new URL('choose.html', import.meta.url)), unsent: fileURLToPath(new URL('unsent.html', import.meta.url)), oauth: fileURLToPath(new URL('oauth.html', import.meta.url)) },
      output: { codeSplitting: { groups: [{ name: 'react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ }, { name: 'remote', test: /[\\/]src[\\/]lib[\\/]remote[\\/](?!auth|device|doors|grants|invitations|kept|leave|leftText|nextDoor|places|removed|stored|tabs|takeover)/, includeDependenciesRecursively: false }] } },
    },
    assetsInlineLimit: 0, chunkSizeWarningLimit: 100000, sourcemap: false },
  css,
  server,
}

export default defineConfig(({ mode }) => mode === 'product' ? product : {
  plugins: [react(), withoutFontPreload, bootFrame(appDir, { product: false }), viteSingleFile()],
  build: { outDir: 'dist', assetsInlineLimit: 100000000, chunkSizeWarningLimit: 100000 },
  css,
  server,
})
