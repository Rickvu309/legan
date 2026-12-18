import test from 'node:test'
import assert from 'node:assert/strict'

let url = new URL('https://legan.app/kestrelco/inbox#/projects?tab=all')
const pushed = []
const handlers = {}
globalThis.location = {
  get href() { return url.href },
  get origin() { return url.origin },
  get pathname() { return url.pathname },
  get search() { return url.search },
  get hash() { return url.hash },
}
globalThis.history = {
  state: null,
  pushState(state, title, to) { url = new URL(to, url); pushed.push(url.pathname + url.search) },
  replaceState(state, title, to) { url = new URL(to, url) },
}
globalThis.addEventListener = (type, fn) => (handlers[type] ??= []).push(fn)
const fire = (type, event) => handlers[type]?.forEach(fn => fn(event))
const here = () => url.pathname + url.search + url.hash

const { update } = await import('./store.js')
const { getRoute, hrefTo, navigate, onRoute, routeByPath } = await import('./router.js')

function click(href, extra = {}) {
  const anchor = { href: new URL(href, url).href, target: '', hasAttribute: () => false, getAttribute: () => href }
  const event = { button: 0, defaultPrevented: false, target: { closest: () => anchor }, preventDefault() { this.defaultPrevented = true }, ...extra }
  fire('click', event)
  return event.defaultPrevented
}

let slug = 'kestrelco'

test('before a workspace is known, routes live in the hash', () => {
  assert.equal(hrefTo('/issues'), '#/issues')
  assert.equal(getRoute().path, '/projects')
})

test('an old #/ address moves to a path under the workspace', () => {
  routeByPath(() => slug)
  assert.equal(here(), '/kestrelco/projects?tab=all')
  assert.deepEqual(getRoute(), { path: '/projects', query: { tab: 'all' }, raw: '/projects?tab=all' })
})

test('links and navigation use /<workspace>/<path>', () => {
  assert.equal(hrefTo('/issue/MKT-12'), '/kestrelco/issue/MKT-12')
  let heard = 0
  const stop = onRoute(() => heard++)
  navigate('/issue/MKT-12')
  stop()
  assert.equal(here(), '/kestrelco/issue/MKT-12')
  assert.equal(getRoute().path, '/issue/MKT-12')
  assert.equal(heard, 1)
  navigate('/issue/MKT-12')
  assert.deepEqual(pushed, ['/kestrelco/issue/MKT-12'])
  navigate('/issues?tab=created', { replace: true })
  assert.deepEqual(pushed, ['/kestrelco/issue/MKT-12'])
  assert.deepEqual(getRoute().query, { tab: 'created' })
})

test('back and forward follow the address', () => {
  url = new URL('/kestrelco/projects', url)
  fire('popstate', {})
  assert.equal(getRoute().path, '/projects')
  url = new URL('/kestrelco/projects#/inbox', url)
  fire('hashchange', {})
  assert.equal(here(), '/kestrelco/inbox')
  assert.equal(getRoute().path, '/inbox')
})

test('a plain click on a workspace link stays in the app; other clicks are the browser’s', () => {
  assert.equal(click('/kestrelco/team/mkt/issues?view=board'), true)
  assert.equal(here(), '/kestrelco/team/mkt/issues?view=board')
  for (const extra of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }, { defaultPrevented: true }]) {
    assert.equal(click('/kestrelco/projects', extra), extra.defaultPrevented ?? false, JSON.stringify(extra))
  }
  assert.equal(click('/someone-else/projects'), false)
  assert.equal(click('/kestrelcox/projects'), false)
  assert.equal(click('#/projects'), false)
  assert.equal(click('https://example.com/kestrelco/projects'), false)
  assert.equal(here(), '/kestrelco/team/mkt/issues?view=board')
})

test('a new workspace slug redraws links without moving the route', () => {
  let heard = 0
  const stop = onRoute(() => heard++)
  slug = 'minh-law'
  update({})
  stop()
  assert.equal(heard, 1)
  assert.equal(hrefTo('/projects'), '/minh-law/projects')
  assert.equal(getRoute().path, '/team/mkt/issues')
})
