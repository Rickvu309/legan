import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const APP = fileURLToPath(new URL('..', import.meta.url))

const ENTRY = `
import { createElement as h } from 'react'
import { renderToString } from 'react-dom/server'
import * as ds from './src/design-system/index.ts'
export const render = (name, props = {}, ...children) => renderToString(h(ds[name], props, ...children))
export const node = (name, props = {}, ...children) => h(ds[name], props, ...children)
`

async function loadDesignSystem() {
  const cache = join(APP, 'node_modules', '.cache')
  mkdirSync(cache, { recursive: true })
  const dir = mkdtempSync(join(cache, 'legan-ds-docs-'))
  const outfile = join(dir, 'ds.mjs')
  await build({
    stdin: { contents: ENTRY, resolveDir: APP, loader: 'js' },
    bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'silent', external: ['react', 'react-dom', 'react/*', 'react-dom/*'],
    jsx: 'automatic', loader: { '.js': 'jsx', '.css': 'empty', '.svg': 'text', '.png': 'empty', '.woff2': 'empty' },
    define: { 'import.meta.env': '{}' },
  })
  const mod = await import(pathToFileURL(outfile).href)
  return { ...mod, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

const ds = await loadDesignSystem()
test.after(() => ds.cleanup())

test('the docs parts render on a server with no window or document', () => {
  assert.equal(typeof globalThis.window, 'undefined')
  assert.equal(typeof globalThis.document, 'undefined')
})

const ITEMS = [{ id: 'install', text: 'Install', depth: 2 }, { id: 'macos', text: 'On macOS', depth: 3 }, { id: 'deep', text: 'Deep', depth: 4 }]

test('PageOutline renders a static list of depth 2 and 3 links with nothing marked current', () => {
  const html = ds.render('PageOutline', { items: ITEMS })
  assert.match(html, /<nav class="outline " aria-labelledby="([^"]+)"><p class="outline-label" id="\1">On this page<\/p>/)
  assert.match(html, /<li class="outline-item depth-2"><a class="outline-link" href="#install">Install<\/a><\/li>/)
  assert.match(html, /<li class="outline-item depth-3"><a class="outline-link" href="#macos">On macOS<\/a><\/li>/)
  assert.doesNotMatch(html, /#deep|aria-current/)
  assert.match(ds.render('PageOutline', { items: ITEMS, label: 'Sections', active: 'macos' }), /Sections<\/p>.*href="#macos" aria-current="location">On macOS/)
  assert.equal(ds.render('PageOutline', { items: [] }), '')
})

test('PagerLinks renders previous and next links with captions, and nothing without either', () => {
  const html = ds.render('PagerLinks', { previous: { title: 'Quickstart', href: '/get-started/quickstart' }, next: { title: 'Work', href: '/product/work' } })
  assert.match(html, /^<nav class="pager " aria-label="More pages">/)
  assert.match(html, /<a class="pager-link is-previous" href="\/get-started\/quickstart" rel="prev"><span class="pager-caption"><span class="ico " aria-hidden="true"[^]*?<\/svg><\/span>Previous<\/span><span class="pager-title">Quickstart<\/span><\/a>/)
  assert.match(html, /<a class="pager-link is-next" href="\/product\/work" rel="next"><span class="pager-caption">Next<span class="ico " aria-hidden="true"[^]*?<\/svg><\/span><\/span><span class="pager-title">Work<\/span><\/a>/)
  assert.doesNotMatch(ds.render('PagerLinks', { next: { title: 'Work', href: '/product/work' } }), /rel="prev"/)
  assert.equal(ds.render('PagerLinks', {}), '')
})
