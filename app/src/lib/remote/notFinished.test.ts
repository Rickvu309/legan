import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Browser } from './testing/browser.test.ts'
import type { Page } from './testing/browser.test.ts'

const at = (name: string) => `https://${name}.legan.test`
const SITE = 'https://legan.test'
const [OFFICE, FACTORY, ROUTER] = [at('office'), at('factory'), at('router')]
const APPS = { task: OFFICE, factory: FACTORY, router: ROUTER }
const MARK = 'legan.left.acct_1'
const HALF = { eng: { team: 'eng', title: 'Half an issue', description: '', links: [], subs: [] } }

async function open(browser: Browser, origin: string, ms = 5000): Promise<Page> {
  browser.tags = { 'legan-places': Object.entries(APPS).map(([key, there]) => `${key}=${there}`).join(' '), 'legan-other-address': [SITE, OFFICE].filter(there => there !== origin).join(' ') }
  const page = await browser.open(origin)
  await browser.clock.run(ms)
  return page
}

const storageAt = (browser: Browser, origin: string) => browser.at(origin).storage
const holds = (browser: Browser, origin: string) => [...storageAt(browser, origin)].some(([key, text]) => key.startsWith('legan.drafts.') && text.includes('Half an issue'))
const marked = (browser: Browser) => [OFFICE, FACTORY, ROUTER].filter(origin => /^\d{13}$/.test(storageAt(browser, origin).get(MARK) ?? ''))

function shows(page: Page): boolean {
  let shown = ''
  page.change(state => (shown = JSON.stringify([state.issueDrafts, state.composerDrafts]), {}))
  return shown.includes('Half an issue')
}

async function notFinished(place: string, from: string): Promise<Browser> {
  const browser = new Browser()
  const typing = await open(browser, place)
  typing.change(() => ({ issueDrafts: HALF as never }))
  await browser.clock.run(2000)
  typing.close()
  await browser.clock.run(500)
  const page = await open(browser, from)
  browser.net = path => (path === '/auth/sign-out' ? { before: 60_000 } : null)
  void page.logOut()
  await browser.clock.run(3000)
  if (page.leaving?.state === 'asking') page.lose()
  await browser.clock.run(1500)
  assert.deepEqual([marked(browser), browser.sessionsEnded], [[OFFICE, FACTORY, ROUTER], 0])
  page.close(false)
  browser.net = () => null
  await browser.clock.run(20_000)
  assert.ok(holds(browser, place))
  return browser
}

const askedThere = (browser: Browser) => {
  const asked: string[] = []
  const { net } = browser
  browser.net = (path, method, from) => {
    if (from.kind === 'kept') asked.push(`${method} ${path} ${from.origin}`)
    return net(path, method, from)
  }
  return asked
}

const visit = async (browser: Browser, origin: string, ms?: number) => {
  const page = await open(browser, origin, ms)
  if (!page.closed) page.close()
  await browser.clock.run(1000)
}

for (const place of [ROUTER, FACTORY]) for (const from of [OFFICE, place]) for (const later of ['another account opens it', 'the session ends and it is opened'] as const) {
  test(`a logout at ${from} that did not finish, the same person goes on in Office, then ${later}: the half-written issue at ${place} is still there for them alone`, async () => {
    const browser = await notFinished(place, from)
    await visit(browser, OFFICE)
    assert.deepEqual(marked(browser), [])
    if (later === 'another account opens it') browser.signInAgain('acct_2')
    else browser.over = true
    const next = await open(browser, place)
    if (later === 'another account opens it') assert.equal(shows(next), false)
    if (!next.closed) next.close()
    await browser.clock.run(1000)
    assert.ok(holds(browser, place))
    browser.signInAgain()
    assert.ok(shows(await open(browser, place)))
  })
}

test('the other addresses are asked only while a mark lies there, so an ordinary start costs no request', async () => {
  const browser = await notFinished(ROUTER, OFFICE)
  const asked = askedThere(browser)
  await visit(browser, OFFICE)
  assert.deepEqual(asked.sort(), [FACTORY, ROUTER].map(there => `GET /auth/session ${there}`))
  asked.length = 0
  for (const there of [OFFICE, FACTORY, ROUTER, OFFICE]) await visit(browser, there)
  assert.deepEqual(asked, [])
})

for (const how of ['refused', 'cut', 'too slow', 'no frame'] as const) test(`an address that does not answer keeps the mark and is asked again at the next load: ${how}`, async () => {
  const browser = await notFinished(ROUTER, OFFICE)
  if (how === 'no frame') browser.blocked = ROUTER
  else browser.net = (_path, _method, from) => (from.kind !== 'kept' || from.origin !== ROUTER ? null : how === 'too slow' ? { before: 30_000 } : { fail: how })
  await visit(browser, OFFICE, 9000)
  assert.deepEqual([marked(browser), holds(browser, ROUTER)], [[ROUTER], true])
  browser.blocked = false
  browser.net = () => null
  await visit(browser, OFFICE)
  assert.deepEqual([marked(browser), holds(browser, ROUTER)], [[], true])
})

for (const there of [FACTORY, ROUTER, OFFICE]) for (const ends of ['is gone', 'fails'] as const) test(`a page that starts at ${there} while a logout runs in a tab of Office takes no mark away, and the logout ${ends === 'is gone' ? 'deletes what it would have' : 'that fails gives everything back'}`, async () => {
  const browser = new Browser()
  const typing = await open(browser, ROUTER)
  typing.change(() => ({ issueDrafts: HALF as never }))
  await browser.clock.run(2000)
  typing.close()
  const page = await open(browser, OFFICE)
  browser.net = path => (path === '/auth/sign-out' ? { before: 7000, ...(ends === 'fails' && { fail: 'refused' }) } : null)
  const asked = askedThere(browser)
  void page.logOut()
  await browser.clock.run(3000)
  if (page.leaving?.state === 'asking') page.lose()
  await browser.clock.run(300)
  assert.deepEqual(marked(browser), [OFFICE, FACTORY, ROUTER])
  await open(browser, there, 4500)
  assert.deepEqual([marked(browser), asked, browser.sessionsEnded], [[OFFICE, FACTORY, ROUTER], [], 0])
  await browser.clock.run(20_000)
  assert.deepEqual([browser.sessionsEnded, holds(browser, ROUTER), marked(browser)], ends === 'is gone' ? [1, false, [OFFICE, FACTORY, ROUTER]] : [0, true, []])
})

test('a logout that finished keeps its marks, whoever opens Office next', async () => {
  for (const next of ['acct_2', null]) {
    const browser = new Browser()
    const page = await open(browser, OFFICE)
    void page.logOut()
    await browser.clock.run(5000)
    assert.deepEqual([page.path, browser.sessionsEnded], ['/logout', 1])
    storageAt(browser, ROUTER).set(MARK, '1800000000000')
    const asked = askedThere(browser)
    if (next) browser.signInAgain(next)
    await visit(browser, OFFICE)
    assert.deepEqual([storageAt(browser, ROUTER).get(MARK), asked], ['1800000000000', []])
  }
})
