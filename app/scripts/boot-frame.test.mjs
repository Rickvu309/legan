import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { bundleBoot, BOOT_SCRIPT } from './boot-frame.mjs'
import { FRAME_WIDE_FROM, SIDEBAR_SIZE, sidebarHiddenKey, sidebarKey } from '../src/design-system/frameSizes.ts'
import { FACTORY, FACTORY_SIDEBAR_SIZE, HOME_SIDEBAR } from '../src/shell/home.ts'

const appDir = fileURLToPath(new URL('..', import.meta.url))
const code = await bundleBoot(appDir)

function boot(pathname, stored = {}, { storage, innerWidth = 1440 } = {}) {
  const style = new Map()
  const attributes = new Map()
  const documentElement = {
    style: { setProperty: (name, value) => style.set(name, value) },
    setAttribute: (name, value) => attributes.set(name, value),
  }
  const localStorage = storage ?? { getItem: key => stored[key] ?? null }
  runInNewContext(code, { location: { pathname }, localStorage, innerWidth, document: { documentElement } })
  return { side: style.get('--boot-side') ?? null, framed: attributes.has('data-boot-frame'), ...(attributes.has('data-look') && { look: attributes.get('data-look') }) }
}

test('a home page draws the panel beside the default sidebar width', () => {
  assert.deepEqual(boot('/acme/issues'), { side: SIDEBAR_SIZE.initial + 'px', framed: true })
})

test('a home page uses the width the app stored for the Home sidebar, kept inside its limits', () => {
  assert.equal(boot('/acme/issue/LEG-1', { [sidebarKey(HOME_SIDEBAR)]: '320' }).side, '320px')
  assert.equal(boot('/acme/issues', { [sidebarKey(HOME_SIDEBAR)]: '999' }).side, SIDEBAR_SIZE.max + 'px')
  assert.equal(boot('/acme/issues', { [sidebarKey(HOME_SIDEBAR)]: '20' }).side, SIDEBAR_SIZE.min + 'px')
})

test('a collapsed Home sidebar puts the panel against the rail', () => {
  assert.equal(boot('/acme/issues', { [sidebarHiddenKey(HOME_SIDEBAR)]: 'true', [sidebarKey(HOME_SIDEBAR)]: '320' }).side, '0px')
})

test('pages whose sidebar the page draws, bare pages and unknown addresses get no panel edge', () => {
  for (const pathname of ['/acme/inbox', '/acme/workbench/t1', '/acme/settings', '/acme/no-such-page', '/', '/acme']) {
    assert.deepEqual(boot(pathname), { side: null, framed: false }, pathname)
  }
})

test('a Factory address has the Factory look and its own sidebar width before the first paint', () => {
  const side = (stored, innerWidth) => boot('/acme/factory/invoices', stored, { innerWidth }).side
  assert.deepEqual(boot('/acme/requirement/REQ-1'), { side: FACTORY_SIDEBAR_SIZE.initial + 'px', framed: false, look: FACTORY })
  assert.equal(side({}, 1152), FACTORY_SIDEBAR_SIZE.narrowInitial + 'px')
  assert.equal(side({}, 820), '0px')
  assert.equal(side({ [sidebarKey(FACTORY)]: '340' }, 1152), '340px')
  assert.equal(side({ [sidebarKey(FACTORY)]: 'null' }, 1440), FACTORY_SIDEBAR_SIZE.initial + 'px')
  assert.equal(side({ [sidebarHiddenKey(FACTORY)]: 'true' }, 1440), '0px')
})

test('storage that throws or holds junk leaves the default width', () => {
  const throwing = { getItem: () => { throw new Error('denied') } }
  assert.equal(boot('/acme/issues', {}, { storage: throwing }).side, SIDEBAR_SIZE.initial + 'px')
  assert.equal(boot('/acme/issues', { [sidebarKey(HOME_SIDEBAR)]: '{oops' }).side, SIDEBAR_SIZE.initial + 'px')
})

test('a page that throws while booting keeps the plain shell and raises nothing', () => {
  assert.doesNotThrow(() => runInNewContext(code, { location: { pathname: '/acme/issues' }, localStorage: { getItem: () => null }, document: {} }))
})

test('the boot stylesheet matches the frame it stands in for', () => {
  const css = readFileSync(new URL('../boot.css', import.meta.url), 'utf8')
  assert.match(css, new RegExp(`@media \\(max-width: ${FRAME_WIDE_FROM - 1}px\\)`))
  assert.match(css, new RegExp(`var\\(--boot-side, ${SIDEBAR_SIZE.initial}px\\)`))
})

test('the page loads the boot script before its body', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  assert.ok(html.indexOf(BOOT_SCRIPT) > 0 && html.indexOf(BOOT_SCRIPT) < html.indexOf('<body>'))
})
