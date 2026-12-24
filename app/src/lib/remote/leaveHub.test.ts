import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Browser } from './testing/browser.test.ts'
import type { Page } from './testing/browser.test.ts'

const at = (name: string) => `https://${name}.legan.test`
const SITE = 'https://legan.test'
const [TASK, FACTORY, ROUTER, OFFICE] = [at('task'), at('factory'), at('router'), at('office')]
const KEY = 'legan.drafts.acct_1'
const CHOICE = 'legan.choose.last.acct_1'

type List = { apps: Record<string, string>; old: string[] }
const TODAY: List = { apps: { task: TASK, factory: FACTORY }, old: [] }
const OFFICE_ON: List = { apps: { task: OFFICE, factory: FACTORY }, old: [TASK] }
const THREE: List = { apps: { ...TODAY.apps, router: ROUTER }, old: [] }

const tagsOf = ({ apps, old }: List) => ({ 'legan-places': Object.entries(apps).map(([key, origin]) => `${key}=${origin}`).join(' '), 'legan-other-address': [...Object.values(apps), ...old].join(' ') })
const put = (browser: Browser, origin: string, texts: Record<string, string>) => browser.at(origin).storage.set(KEY, JSON.stringify({ composerDrafts: texts }))
const named = (page: Page) => page.leaving?.left.map(({ id, where }) => `${id} in ${where}`).sort()
const placesOf = ({ apps, old }: List) => [SITE, ...Object.values(apps), ...old]

async function hub(browser: Browser, list = TODAY): Promise<Page> {
  browser.tags = tagsOf(list)
  const page = await browser.openHub(SITE)
  await browser.clock.run(1000)
  return page
}

async function press(browser: Browser, page: Page) {
  const done = page.logOut()
  await browser.clock.run(3000)
  return done
}

for (const [name, list] of Object.entries({ 'as today': TODAY, 'office. is on': OFFICE_ON, 'a third app is open': THREE })) test(`the choose page names text of every app before it logs out, ${name}: stay keeps it, lose clears every address`, async () => {
  const browser = new Browser()
  for (const origin of placesOf(list)) {
    put(browser, origin, { [`comment:${new URL(origin).host}`]: 'Unsent' })
    browser.at(origin).copies.set('acct_1', { seq: 1 })
  }
  browser.at(SITE).storage.set(CHOICE, 'x')
  const page = await hub(browser, list)
  const before = placesOf(list).map(origin => browser.texts(origin))
  const app = (origin: string) => ({ [FACTORY]: 'the Factory', [ROUTER]: 'Router' }[origin] ?? 'Task')
  const all = placesOf(list).map(origin => `comment:${new URL(origin).host} in ${app(origin)}`).sort()

  void press(browser, page)
  await browser.clock.run(3000)
  assert.deepEqual([page.leaving?.state, named(page)], ['asking', all])
  page.stay()
  await browser.clock.run(3000)
  assert.deepEqual([page.closed, page.leaving, browser.sessionsEnded, placesOf(list).map(origin => browser.texts(origin))], [false, null, 0, before])
  assert.ok(placesOf(list).every(origin => !browser.at(origin).storage.has('legan.left.acct_1')))

  void press(browser, page)
  await browser.clock.run(3000)
  assert.deepEqual(named(page), all)
  page.lose()
  await browser.clock.run(5000)
  assert.deepEqual([page.path, browser.sessionsEnded, placesOf(list).flatMap(origin => browser.left(origin)), browser.at(SITE).storage.has(CHOICE)], ['/logout', 1, [], false])
})

test('with nothing unsent the choose page logs out without a question, closes the open tabs and clears their copies', async () => {
  const browser = new Browser()
  browser.tags = tagsOf(TODAY)
  const tabs = [await browser.open(TASK), await browser.open(FACTORY)]
  await browser.clock.run(4000)
  const page = await hub(browser)
  let asked = false
  void page.logOut()
  await browser.clock.run(6000, () => { asked ||= page.leaving?.state === 'asking'; return false })
  assert.deepEqual([asked, page.path, tabs.map(tab => tab.path), browser.sessionsEnded, [TASK, FACTORY].flatMap(origin => browser.left(origin))], [false, '/logout', ['/login', '/login'], 1, []])
})

test('what an open tab is still holding is in the question of the choose page', async () => {
  const browser = new Browser()
  browser.tags = tagsOf(TODAY)
  const tab = await browser.open(TASK)
  await browser.clock.run(4000)
  const page = await hub(browser)
  tab.type('message', 'just-typed')
  void press(browser, page)
  await browser.clock.run(3000)
  assert.deepEqual(named(page), ['session:just-typed in Task'])
  page.stay()
  await browser.clock.run(3000)
  assert.deepEqual([tab.closed, tab.leaving, tab.shows('just-typed')], [false, null, true])
})

test('an app that opened after the choose page was loaded is asked too', async () => {
  const browser = new Browser()
  const page = await hub(browser)
  put(browser, ROUTER, { 'session:s-1': 'Unsent' })
  browser.answerKept({ page: Object.entries(tagsOf(THREE)).map(([name, content]) => `<meta name="${name}" content="${content}">`).join('\n') })
  browser.tags = tagsOf(THREE)
  void press(browser, page)
  await browser.clock.run(3000)
  assert.deepEqual(named(page), ['session:s-1 in Router'])
})

for (const fail of ['refused', 'cut'] as const) test(`when logging out is ${fail}, the choose page says so and everything stays`, async () => {
  const browser = new Browser()
  put(browser, TASK, { work: 'Unsent' })
  const page = await hub(browser)
  browser.net = path => (path === '/auth/sign-out' ? { fail } : null)
  void press(browser, page)
  await browser.clock.run(3000)
  page.lose()
  await browser.clock.run(12_000)
  assert.deepEqual([page.closed, page.failures, page.leaving?.state ?? null, browser.sessionsEnded], fail === 'refused' ? [false, 1, null, 0] : [false, 0, 'offline', 0])
  assert.match(browser.texts(TASK), /Unsent/)
  assert.ok(!browser.at(TASK).storage.has('legan.left.acct_1'))
})

for (const [name, blocked, asks] of [['one app', FACTORY, ['work in Task']], ['every app', true, undefined]] as const) test(`${name} not answering never holds the logout on the choose page: what is known is asked about, and text there stays on the device`, async () => {
  const browser = new Browser()
  put(browser, TASK, { work: 'Unsent' })
  put(browser, FACTORY, { 'factory:p': 'Not reached' })
  browser.blocked = blocked
  const page = await hub(browser)
  void press(browser, page)
  await browser.clock.run(3000, () => page.leaving?.state === 'asking' || page.closed)
  assert.deepEqual(named(page), asks)
  if (asks) page.lose()
  await browser.clock.run(9000)
  assert.deepEqual([page.path, browser.sessionsEnded, page.failures], ['/logout', 1, 0])
  assert.match(browser.texts(FACTORY), /Not reached/)
  assert.equal(/Unsent/.test(browser.texts(TASK)), !asks)
})
