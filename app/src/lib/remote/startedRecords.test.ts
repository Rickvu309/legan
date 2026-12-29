import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Browser } from './testing/browser.test.ts'
import type { Page } from './testing/browser.test.ts'
import type { AppState } from '../store.ts'

const [SITE, OFFICE, TASK, FACTORY] = ['', 'office.', 'task.', 'factory.'].map(name => `https://${name}legan.test`) as [string, string, string, string]
const KEY = 'legan.drafts.acct_1'
const NEVER = 'legan.test.never'

type Stored = { issueDrafts?: Record<string, object>; composerDrafts?: Record<string, string> }
type Named = [id: string, title: string | undefined]

const blank = { team: 'eng', title: '', description: '', links: [] as string[], subs: [] as string[] }
const issue = (more: object = {}): Stored => ({ issueDrafts: { eng: { ...blank, ...more } } })
const record = (kind: string, title: string, more: object = {}): Stored => ({ composerDrafts: { [`factory:new:${kind}:p`]: JSON.stringify({ title, text: '', project: 'p', requestId: 'r-1', extra: {}, ...more }) } })

const STARTED: Record<string, [stored: Stored, named: Named]> = {
  'an issue': [issue({ title: ' Order cups ' }), ['eng', 'Order cups']],
  'an issue with a description alone': [issue({ description: 'Twelve of them' }), ['eng', undefined]],
  'an issue with a sub-issue alone': [issue({ subs: ['Ask the shop'] }), ['eng', undefined]],
  'an issue whose content this code does not know': [issue({ sheet: { rows: 3 } }), ['eng', undefined]],
  'a requirement': [record('requirement', 'Cups'), ['factory:new:requirement:p', 'Cups']],
  'a blueprint without a title': [record('blueprint', '', { text: 'Two shelves' }), ['factory:new:blueprint:p', undefined]],
  'a work order with a choice alone': [record('workOrder', '', { extra: { phase: 'ph-1' } }), ['factory:new:workOrder:p', undefined]],
  'feedback': [{ composerDrafts: { 'factory:new:feedback:p': 'They want more cups' } }, ['factory:new:feedback:p', undefined]],
  'a record of a kind that came later': [record('sheet', 'Cups'), ['factory:new:sheet:p', 'Cups']],
  'a record that cannot be read': [{ composerDrafts: { 'factory:new:requirement:p': '{"title":"Cu' } }, ['factory:new:requirement:p', undefined]],
}

const tagsAt = (here: string) => ({ 'legan-places': `task=${OFFICE} factory=${FACTORY}`, 'legan-other-address': [SITE, OFFICE, TASK].filter(origin => origin !== here).join(' ') })
const put = (browser: Browser, origin: string, stored: Stored, account = 'acct_1') => browser.at(origin).storage.set(KEY.replace('acct_1', account), JSON.stringify(stored))

async function open(browser: Browser, origin: string): Promise<Page> {
  browser.tags = tagsAt(origin)
  const page = await (origin === SITE ? browser.openHub(origin) : browser.open(origin))
  await browser.clock.run(4000)
  assert.ok(page.started)
  return page
}

async function press(browser: Browser, page: Page): Promise<void> {
  void page.logOut()
  await browser.clock.run(2500)
}

const namedIn = (page: Page) => page.leaving?.left.filter(({ collection }) => collection === 'started').map(({ id, title }) => [id, title])
const EVERYWHERE = [SITE, OFFICE, TASK, FACTORY]
const leftIn = (browser: Browser) => EVERYWHERE.flatMap(origin => browser.left(origin))
const type = (page: Page, stored: Stored) => page.change(stored as Partial<AppState>)

const HERE: Record<string, (browser: Browser, from: string, stored: Stored) => Promise<Page>> = {
  'written in this tab': async (browser, from, stored) => {
    const page = await open(browser, from)
    type(page, stored)
    return page
  },
  'written in another tab': async (browser, from, stored) => {
    const other = await open(browser, from)
    const page = await open(browser, from)
    type(other, stored)
    return page
  },
  'left by a closed tab': async (browser, from, stored) => {
    const other = await open(browser, from)
    type(other, stored)
    await browser.clock.run(1500)
    other.close()
    return open(browser, from)
  },
}
const ELSEWHERE: typeof HERE = {
  'at another address, with a tab open there': async (browser, from, stored) => {
    const at = from === FACTORY ? OFFICE : FACTORY
    type(await open(browser, at), stored)
    await browser.clock.run(1500)
    return open(browser, from)
  },
  'at another address, with no tab there': async (browser, from, stored) => {
    const at = from === FACTORY ? OFFICE : FACTORY
    put(browser, at, stored)
    return open(browser, from)
  },
}

for (const [from, places] of [[OFFICE, { ...HERE, ...ELSEWHERE }], [FACTORY, { ...HERE, ...ELSEWHERE }], [SITE, ELSEWHERE]] as const) for (const [place, start] of Object.entries(places)) for (const [what, [stored, named]] of Object.entries(STARTED)) {
  test(`${what} ${place}: a logout from ${from} asks about it by name, Stay keeps it, and it goes only after the yes`, async () => {
    const browser = new Browser()
    const page = await start(browser, from, stored)
    await press(browser, page)
    assert.deepEqual([page.leaving?.state, namedIn(page)], ['asking', [named]])
    page.stay()
    await browser.clock.run(2500)
    assert.deepEqual([page.closed, browser.sessionsEnded, leftIn(browser).length > 0], [false, 0, true])
    await press(browser, page)
    assert.deepEqual(namedIn(page), [named])
    page.lose()
    await browser.clock.run(8000)
    assert.deepEqual([page.closed, leftIn(browser), browser.sessionsEnded], [true, [], 1])
  })
}

for (const from of [OFFICE, FACTORY, SITE]) test(`a form that keeps nothing holds nobody up at ${from}`, async () => {
  const browser = new Browser()
  put(browser, from, { issueDrafts: {}, composerDrafts: { 'factory:new:requirement:p': '' } })
  const page = await open(browser, from)
  let asked = false
  void page.logOut()
  await browser.clock.run(6000, () => { asked ||= page.leaving?.state === 'asking'; return page.closed })
  assert.deepEqual([asked, page.closed], [false, true])
})

test('an issue with files and no words is asked about', async () => {
  const browser = new Browser()
  const page = await open(browser, OFFICE)
  type(page, { ...issue(), composerDrafts: { 'issue:eng:files:unsent': JSON.stringify([{ key: 'k', name: 'cups.pdf', state: 'ready', fileId: 'f-1' }]) } })
  await press(browser, page)
  assert.deepEqual([page.leaving?.state, namedIn(page)], ['asking', [['eng', undefined]]])
})

for (const from of [OFFICE, FACTORY, SITE]) test(`two issues begun in one team, at office. and at its old address, are two lines for a logout from ${from}`, async () => {
  const browser = new Browser()
  put(browser, OFFICE, issue({ description: 'In Office' }))
  put(browser, TASK, issue({ description: 'At the old address' }))
  const page = await open(browser, from)
  await press(browser, page)
  assert.deepEqual(page.leaving?.left.map(({ collection, id }) => [collection, id]), [['started', 'eng'], ['started', 'eng']])
  page.lose()
  await browser.clock.run(8000)
  assert.deepEqual([page.closed, leftIn(browser)], [true, []])
})

test('a record begun in another tab while the question is on screen is asked about by itself after the yes', async () => {
  const browser = new Browser()
  const page = await open(browser, OFFICE)
  type(page, issue({ title: 'Order cups' }))
  await press(browser, page)
  assert.deepEqual(namedIn(page), [['eng', 'Order cups']])
  browser.at(FACTORY).storage.set(KEY, JSON.stringify(record('requirement', 'Later')))
  page.lose()
  await browser.clock.run(6000)
  assert.deepEqual([page.closed, namedIn(page)], [false, [['factory:new:requirement:p', 'Later']]])
  assert.match(browser.texts(FACTORY), /Later/)
})

for (const at of [SITE, OFFICE]) test(`a Factory record that lies at ${at} is named with the Factory`, async () => {
  const browser = new Browser()
  put(browser, at, record('requirement', 'Cups'))
  const page = await open(browser, SITE)
  await press(browser, page)
  assert.deepEqual(page.leaving?.left.map(({ id, title, app, where }) => [id, title, app, where]), [['factory:new:requirement:p', 'Cups', 'factory', 'the Factory']])
})

for (const [what, begun] of Object.entries({ issue: (title: string) => issue({ title }), requirement: (title: string) => record('requirement', title) })) test(`the logout question follows the changed title of a started ${what}, and the ${what} stays until the answer`, async () => {
  const browser = new Browser()
  browser.opening = 'opening'
  const at = what === 'issue' ? OFFICE : FACTORY
  put(browser, at, begun('Order cups'))
  const page = await open(browser, SITE)
  await press(browser, page)
  assert.deepEqual(namedIn(page)?.map(([, title]) => title), ['Order cups'])
  put(browser, at, begun('Order plates'))
  page.lose()
  await browser.clock.run(6000)
  assert.deepEqual([page.closed, browser.sessionsEnded, page.leaving?.changed, namedIn(page)?.map(([, title]) => title)], [false, 0, true, ['Order plates']])
  assert.match(browser.texts(at), /Order plates/)
  page.lose()
  await browser.clock.run(8000)
  assert.deepEqual([page.closed, browser.sessionsEnded, leftIn(browser)], [true, 1, []])
})

for (const blocks of [true, false]) test(`after a logout ${blocks ? 'without a record, text at another address stays and the login page says so' : 'with a record, the agreed text at another address is gone'}`, async () => {
  const browser = new Browser()
  browser.opening = 'opening'
  if (blocks) browser.keepsNothingAt = OFFICE
  put(browser, FACTORY, record('requirement', 'Cups'))
  const page = await open(browser, OFFICE)
  await press(browser, page)
  assert.deepEqual(namedIn(page), [['factory:new:requirement:p', 'Cups']])
  page.lose()
  await browser.clock.run(8000)
  assert.deepEqual([page.closed, browser.sessionsEnded, page.path, browser.texts(FACTORY).includes('Cups')], [true, 1, blocks ? '/logout?ended&left' : '/logout?ended', blocks])
})

for (const from of [OFFICE, FACTORY, SITE]) test(`another account at ${from} is told no title and no count of a record begun by the first one, and deletes none`, async () => {
  const browser = new Browser()
  const theirs = Object.assign(issue({ title: NEVER }), record('requirement', NEVER))
  for (const origin of EVERYWHERE) put(browser, origin, theirs, 'acct_2')
  const before = EVERYWHERE.map(origin => browser.texts(origin))
  const page = await open(browser, from)
  const seen: string[] = []
  void page.logOut()
  await browser.clock.run(8000, () => { seen.push(JSON.stringify(page.leaving)); return page.closed })
  assert.deepEqual([page.closed, seen.some(text => text.includes(NEVER) || text.includes('"started"'))], [true, false])
  assert.deepEqual(EVERYWHERE.map(origin => browser.texts(origin)), before)
})

test('the title of a started record reaches no request and no console line', async () => {
  const browser = new Browser()
  const sent: string[] = []
  const answer = browser.answer.bind(browser)
  browser.answer = (path, method, body, page) => { sent.push(path + JSON.stringify(body)); return answer(path, method, body, page) }
  const lines: string[] = []
  const real = { log: console.log, warn: console.warn, error: console.error, info: console.info }
  const hear = (...said: unknown[]) => void lines.push(said.map(String).join(' '))
  Object.assign(console, { log: hear, warn: hear, error: hear, info: hear })
  try {
    put(browser, FACTORY, record('requirement', NEVER))
    const page = await open(browser, OFFICE)
    for (const window of (globalThis as unknown as { leganPages: Map<string, { console: { warn: typeof hear } }> }).leganPages.values()) window.console.warn = hear
    type(page, issue({ title: NEVER }))
    await press(browser, page)
    assert.deepEqual(namedIn(page)?.map(([, title]) => title), [NEVER, NEVER])
    page.lose()
    await browser.clock.run(8000)
    assert.ok(page.closed && sent.length > 0)
  } finally {
    Object.assign(console, real)
  }
  assert.deepEqual([...sent, ...lines].filter(text => text.includes(NEVER)), [])
})
