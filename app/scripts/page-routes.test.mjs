import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { SIDEBARS } from '../src/shell/home.ts'
import { readPackRoutes, readPageRoutes, routePreloads, specificity } from './page-routes.mjs'

const APP = fileURLToPath(new URL('..', import.meta.url))

test('every page pack route is read with its path, area, layout and pack', () => {
  const routes = readPageRoutes(APP)
  assert.ok(routes.length > 20)
  for (const route of routes) {
    assert.match(route.path, /^\//)
    assert.match(route.pack, /^[a-z-]+$/)
  }
  assert.deepEqual(routes.find(route => route.path === '/issues'), { path: '/issues', area: 'home', layout: 'home', pack: 'issues-list' })
  assert.deepEqual(routes.filter(route => route.area === 'settings').map(route => route.layout), ['settings', 'settings', 'settings'])
  assert.equal(new Set(routes.map(route => route.path)).size, routes.length)
})

test('a feature pack route may take its path from feature.json, and anything the build cannot read fails loudly', () => {
  const feature = { to: '/clients' }
  assert.deepEqual(readPackRoutes('a.jsx', "export const routes = [{ path: feature.to, area: 'home', layout: 'home', Component: Clients }]", feature), [{ path: '/clients', area: 'home', layout: 'home' }])
  assert.deepEqual(readPackRoutes('a.jsx', 'export const other = 1', null), [])
  assert.throws(() => readPackRoutes('a.jsx', "export const routes = [r('/x', X)]", null), /object literal/)
  assert.throws(() => readPackRoutes('a.jsx', 'export const routes = [{ path: base + "/x" }]', null), /plain strings/)
  assert.throws(() => readPackRoutes('a.jsx', 'export const routes = list', null), /array literal/)
})

test('each pack preloads its own chunk and the chunks it imports, minus what the entry page already loads', () => {
  const chunk = (fileName, extra) => ({ type: 'chunk', fileName, imports: [], viteMetadata: { importedCss: new Set() }, ...extra })
  const bundle = {
    'index.js': chunk('index.js', { isEntry: true, name: 'index', imports: ['react.js'], viteMetadata: { importedCss: new Set(['index.css']) } }),
    'react.js': chunk('react.js'),
    'login.js': chunk('login.js', { isEntry: true, name: 'login', imports: ['react.js'] }),
    'issues.js': chunk('issues.js', { isDynamicEntry: true, facadeModuleId: APP + 'src/pages/issues-list/index.tsx', imports: ['react.js', 'board.js'], viteMetadata: { importedCss: new Set(['issues.css']) } }),
    'board.js': chunk('board.js', { viteMetadata: { importedCss: new Set(['board.css', 'index.css']) } }),
    'org.js': chunk('org.js', { isDynamicEntry: true, facadeModuleId: APP + 'src/pages/org/index.tsx' }),
    'docx.js': chunk('docx.js', { isDynamicEntry: true, facadeModuleId: APP + 'node_modules/docx/index.mjs' }),
  }
  const routes = [{ path: '/team/:id', pack: 'org' }, { path: '/team/:id/issues', pack: 'issues-list' }, { path: '/issues', pack: 'issues-list' }]
  assert.deepEqual(routePreloads(APP, bundle, routes), {
    routes: [['/team/:id/issues', 'issues-list'], ['/team/:id', 'org'], ['/issues', 'issues-list']],
    packs: { 'issues-list': { scripts: ['issues.js', 'board.js'], styles: ['issues.css', 'board.css'] }, org: { scripts: ['org.js'], styles: [] } },
  })
  assert.throws(() => routePreloads(APP, bundle, [...routes, { path: '/inbox', pack: 'assist' }]), /No lazy chunk for page packs assist/)
  assert.ok(specificity('/team/:id/issues') > specificity('/team/:id'))
})

test('a page entry written in TypeScript is read the same way, through satisfies and as const', () => {
  const route = [{ path: '/x', area: 'home', layout: 'home' }]
  assert.deepEqual(readPackRoutes('index.tsx', "import type { Route } from '../../lib/router.ts'\nexport const routes = [{ path: '/x', area: 'home', layout: 'home', Component: X }] satisfies Route[]", null), route)
  assert.deepEqual(readPackRoutes('index.tsx', "export const routes = [{ path: '/x', area: 'home', layout: 'home', Component: X }] as const", null), route)
})

const { products } = JSON.parse(readFileSync(APP + '../server/src/platform/products.json', 'utf8'))
const own = products.filter(product => product.pages !== '*')
const first = route => route.path.split('/')[1]

test('a page carries no other product’s layout, and every page of an open product carries its own', () => {
  const routes = readPageRoutes(APP)
  for (const { key, pages, open } of own) {
    assert.deepEqual(routes.filter(route => route.layout === key && !pages.includes(first(route))), [], key)
    if (!open) continue
    assert.deepEqual([...new Set(routes.filter(route => route.layout === key).map(first))].sort(), [...pages].sort(), key)
    assert.deepEqual(routes.filter(route => route.layout !== key && pages.includes(first(route))), [], key)
  }
})

test('every open product with pages of its own has a sidebar size, so the first paint leaves room for it', () => {
  for (const { key } of own.filter(product => product.open)) assert.equal(SIDEBARS[key]?.id, key)
})

test('each of Bot’s pages carries Bot’s layout, so they all change frame together when Bot opens', () => {
  const pages = readPageRoutes(APP).filter(route => first(route) === 'bot')
  assert.deepEqual(pages.map(route => [route.path, route.layout]).sort(), [['/bot', 'bot'], ['/bot/email', 'bot'], ['/bot/telegram', 'bot']])
})
