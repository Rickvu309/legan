import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { SIDEBAR_SIZE, sidebarKey } from '../src/design-system/frameSizes.ts'
import { productOf } from '../src/lib/places/places.ts'
import { SIDEBARS } from '../src/shell/home.ts'
import { bundleBoot } from './boot-frame.mjs'
import { readPageRoutes } from './page-routes.mjs'

const APP = fileURLToPath(new URL('..', import.meta.url))

test('Router’s pages carry its layout, and the old addresses in Settings do not', () => {
  const carry = readPageRoutes(APP).filter(page => page.pack === 'router').map(page => [page.path, page.layout ?? null])
  assert.deepEqual(carry, [
    ['/router', 'router'], ['/router/models', 'router'], ['/router/computer/:id', 'router'], ['/router/hub', 'router'], ['/router/hub/:id', 'router'], ['/router/hub/:id/details', 'router'], ['/router/used-hub/:id', 'router'],
    ['/settings/agents/computer', null], ['/settings/computer', null], ['/settings/computer/:id', null],
  ])
})

test('Router’s sidebar keeps its width under its own key', () => {
  assert.equal(SIDEBARS.router.id, 'router')
  assert.equal(new Set(Object.values(SIDEBARS).map(({ id }) => id)).size, Object.keys(SIDEBARS).length)
})

test('the first paint of every Router page leaves the room of the sidebar that follows', async () => {
  const code = await bundleBoot(APP)
  const boot = (pathname, stored = {}) => {
    const seen = {}
    const documentElement = { style: { setProperty: (name, value) => { seen[name] = value } }, setAttribute: (name, value) => { seen[name] = value } }
    runInNewContext(code, { location: { pathname }, localStorage: { getItem: key => stored[key] ?? null }, innerWidth: 1440, document: { documentElement } })
    return seen
  }
  const { open } = productOf('/router')
  const id = open ? SIDEBARS.router.id : SIDEBARS.home.id
  const mark = open ? { 'data-look': 'router' } : { 'data-boot-frame': '' }
  for (const path of ['/router', '/router/models', '/router/computer/desktop', '/router/hub', '/router/hub/desktop', '/router/hub/desktop/details']) {
    assert.deepEqual(boot(`/acme${path}`), { '--boot-side': SIDEBAR_SIZE.initial + 'px', ...mark }, path)
    assert.equal(boot(`/acme${path}`, { [sidebarKey(id)]: '320' })['--boot-side'], '320px', path)
  }
})

test('the first paint of an open Router draws the panel where the page will be', () => {
  const css = readFileSync(new URL('../boot.css', import.meta.url), 'utf8')
  assert.match(css, new RegExp(`data-look="router"\\] \\{ --boot-inset: 8px 8px 8px max\\(8px, var\\(--boot-side, ${SIDEBAR_SIZE.initial}px\\)\\)`))
  assert.match(css, /@media \(max-width: 899px\) \{ :root\[data-look="router"\] \{ --boot-inset: 0;/)
})
