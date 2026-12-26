import test from 'node:test'
import assert from 'node:assert/strict'

const FACTORY = 'https://legan.app'
const TASK = 'https://task.legan.app'

let url = new URL(TASK + '/acme/issues')
let loads: string[] = []
let tag: string | null = null
let others: string | null = null
const handlers: Record<string, ((event: unknown) => void)[]> = {}
globalThis.document = { querySelector: (selector: string) => {
  const content = selector === 'meta[name="legan-places"]' ? tag : others
  return content ? { content } : null
} } as unknown as Document
globalThis.location = {
  get href() { return url.href },
  get origin() { return url.origin },
  get pathname() { return url.pathname },
  get search() { return url.search },
  get hash() { return url.hash },
  assign: (to: string) => loads.push('assign ' + to),
  replace: (to: string) => loads.push('replace ' + to),
} as unknown as Location
const put = (_state: unknown, _title: string, to: string) => {
  const next = new URL(to, url)
  if (next.origin !== url.origin) throw new Error(`the browser refuses to show ${next} at ${url.origin}`)
  url = next
}
globalThis.history = { state: null, pushState: put, replaceState: put } as unknown as History
globalThis.addEventListener = ((type: string, fn: (event: unknown) => void) => (handlers[type] ??= []).push(fn)) as typeof globalThis.addEventListener

const { chooseAddress, homeHere, otherAddress, productOf, placesFrom, placesTag } = await import('./places/places.ts')
const { hrefTo, navigate, routeByPath } = await import('./router.ts')
const { pageLink } = await import('./pageLink.ts')

function openAt(address: string, content: string | null = `factory=${FACTORY} task=${TASK}`): void {
  url = new URL(address)
  tag = content
  loads = []
  for (const type of Object.keys(handlers)) delete handlers[type]
  routeByPath(() => 'acme')
}

test('a page belongs to the Factory by its first segment alone', () => {
  for (const path of ['/factory', '/factory?a=b', '/factory/p1/tests', '/requirement/REQ-1', '//theme/THM-1', '/work-order/WO-1/review#x']) assert.equal(productOf(path)?.key, 'factory', path)
  for (const path of ['/issues', '/factoryx', '/project/factory', '/search?type=factory']) assert.equal(productOf(path)?.key, 'task', path)
  for (const path of ['', '/', '/?a=b']) assert.equal(productOf(path), null, path)
})

test('a page is titled by its product', () => {
  assert.deepEqual(['/workspace', '/issue/ENG-1', '/settings/preferences', '/factory/p-1/requirements?q=x', '/requirement/REQ-1', '/'].map(path => productOf(path)?.title),
    ['Legan Office', 'Legan Office', 'Legan Office', 'Legan Factory', 'Legan Factory', undefined])
})

test('the tag holds one address per app, or nothing', () => {
  assert.deepEqual(placesFrom(/content="([^"]*)"/.exec(placesTag({ factory: FACTORY, task: TASK }))![1]), { factory: FACTORY, task: TASK })
  assert.deepEqual(placesFrom('factory=https://a.example task=https://b.example crm=https://c.example'), { factory: 'https://a.example', task: 'https://b.example', crm: 'https://c.example' })
  for (const text of [null, undefined, '', 'nonsense']) assert.equal(placesFrom(text), null)
})

for (const [own, other, mine, theirs] of [[TASK, FACTORY, '/issue/LEG-1?tab=a', '/work-order/WO-1/review?attempt=2'], [FACTORY, TASK, '/factory/p1/tests', '/issues?tab=active']] as const) {
  test(`at ${own} a page of the other address has a full link and loads there`, () => {
    openAt(own + '/acme')
    assert.equal(hrefTo(mine), '/acme' + mine)
    assert.equal(hrefTo(theirs), other + '/acme' + theirs)
    assert.equal(pageLink(theirs), other + '/acme' + theirs)
    assert.equal(hrefTo(''), '/acme')
    assert.equal(homeHere(), own === FACTORY ? '/factory' : '')
    assert.deepEqual([otherAddress(mine), otherAddress(theirs)], [null, other])
    navigate(mine)
    assert.equal(url.href, own + '/acme' + mine)
    navigate(theirs)
    navigate(theirs, { replace: true })
    assert.deepEqual(loads, ['assign ' + other + '/acme' + theirs, 'replace ' + other + '/acme' + theirs])
    assert.equal(url.href, own + '/acme' + mine)
  })

  test(`at ${own} an old #/ link and a full link to the other address lead there`, () => {
    openAt(own + '/acme#' + theirs)
    assert.deepEqual(loads, ['replace ' + other + '/acme' + theirs])
    openAt(own + '/acme')
    const event = { button: 0, defaultPrevented: false, preventDefault() { this.defaultPrevented = true }, target: { closest: () => ({ href: own + '/acme' + theirs, target: '', hasAttribute: () => false, getAttribute: () => 'x' }) } }
    handlers['click']!.forEach(fn => fn(event))
    assert.deepEqual([loads, event.defaultPrevented], [['assign ' + other + '/acme' + theirs], true])
  })
}

test('the pages of a product whose address is not open stay in the app the person is in', () => {
  for (const own of [TASK, FACTORY]) {
    openAt(own + '/acme')
    for (const path of ['/router', '/router/hubs?a=b', '/bot']) {
      assert.equal(otherAddress(path), null, path)
      assert.equal(hrefTo(path), '/acme' + path)
      navigate(path)
      assert.equal(url.href, own + '/acme' + path)
    }
    assert.deepEqual(loads, [])
  }
})

test('without the tag every page stays at the address it is opened at', () => {
  for (const own of [FACTORY, TASK]) {
    openAt(own + '/acme', null)
    for (const path of ['/issues', '/factory/p1', '/theme/THM-1']) {
      assert.equal(hrefTo(path), '/acme' + path)
      assert.equal(otherAddress(path), null)
      navigate(path)
      assert.equal(url.href, own + '/acme' + path)
    }
    assert.equal(homeHere(), '')
    assert.deepEqual(loads, [])
  }
})

test('the way back to the choose page leads to legan.app, and there is none where the page names no product addresses', () => {
  others = 'https://legan.app https://task.legan.app'
  openAt(FACTORY + '/acme')
  assert.equal(chooseAddress('acme'), 'https://legan.app/acme?choose')
  openAt(TASK + '/acme', null)
  assert.equal(chooseAddress('acme'), null)
  others = null
  openAt(TASK + '/acme')
  assert.equal(chooseAddress('acme'), null)
})
