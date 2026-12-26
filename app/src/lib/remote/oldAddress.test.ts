import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Browser } from './testing/browser.test.ts'
import type { Page } from './testing/browser.test.ts'

const SITE = 'https://legan.test'
const TASK = 'https://task.legan.test'
const OFFICE = 'https://office.legan.test'
const FACTORY = 'https://factory.legan.test'
const KEY = 'legan.drafts.acct_1'
const MARK = 'legan.left.acct_1'
const ALL = [SITE, TASK, OFFICE, FACTORY]
const tagsWith = (home: string, here: string) => ({ 'legan-places': `factory=${FACTORY} task=${home}`, 'legan-other-address': [...new Set([SITE, TASK, home])].filter(at => at !== here).join(' ') })

async function switched(there: string = OFFICE): Promise<{ browser: Browser; old: Page; page: Page }> {
  const browser = new Browser(undefined, { readOnce: true })
  browser.tags = tagsWith(TASK, TASK)
  const old = await browser.open(TASK)
  await browser.clock.run(4000)
  browser.tags = tagsWith(OFFICE, there)
  const page = await browser.open(there)
  await browser.clock.run(6000)
  assert.deepEqual([old.started, page.started], [true, true])
  return { browser, old, page }
}

test('logging out at the new address takes the tab left open at the old one along, and leaves nothing at any address', async () => {
  const { browser, old, page } = await switched()
  void page.logOut()
  await browser.clock.run(6000)
  assert.deepEqual([page.path, old.path, browser.sessionsEnded, ...ALL.map(at => browser.left(at))], ['/logout', '/login', 1, [], [], [], []])
})

test('text typed in that tab is in the question: stay keeps it in the tab, lose deletes it everywhere', async () => {
  const { browser, old, page } = await switched()
  assert.ok(old.type('message', 'typed there'))
  await browser.clock.run(2500)
  for (const answer of ['stay', 'lose'] as const) {
    const done = page.logOut()
    await browser.clock.run(2500)
    assert.deepEqual([page.leaving?.state, page.leaving?.left.map(({ collection, id }) => [collection, id])], ['asking', [['unsent', 'session:typed there']]], answer)
    page[answer]()
    await browser.clock.run(6000)
    assert.equal(await done, answer === 'lose')
    if (answer === 'lose') break
    assert.deepEqual([old.leaving, old.shows('typed there'), browser.at(TASK).storage.has(MARK)], [null, true, false])
  }
  assert.deepEqual([page.path, old.path, ...ALL.map(at => browser.left(at))], ['/logout', '/login', [], [], [], []])
  browser.signInAgain()
  const again = await browser.open(OFFICE)
  await browser.clock.run(6000)
  assert.equal(again.shows('typed there'), false)
})

for (const [here, app] of [[OFFICE, undefined], [FACTORY, 'task']] as const) test(`what is typed in that tab after the switch is named once by a logout at ${here}, as text of Task`, async () => {
  const { browser, old, page } = await switched(here)
  assert.ok(old.type('message', 'later'))
  await browser.clock.run(1500)
  void page.logOut()
  await browser.clock.run(2500)
  assert.deepEqual(page.leaving?.left.map(({ collection, id, app }) => [collection, id, app]), [['unsent', 'session:later', app]])
  page.lose()
  await browser.clock.run(6000)
  assert.deepEqual([page.path, old.path, ...ALL.map(at => browser.left(at))], ['/logout', '/login', [], [], [], []])
})

test('logging out in that tab ends the session once, and leaves nothing it was asked about', async () => {
  const { browser, old } = await switched()
  assert.ok(old.type('message', 'typed there'))
  await browser.clock.run(1500)
  void old.logOut()
  await browser.clock.run(2500)
  assert.equal(old.leaving?.state, 'asking')
  old.lose()
  await browser.clock.run(8000)
  assert.deepEqual([old.path, browser.sessionsEnded, browser.left(TASK), browser.left(FACTORY)], ['/logout', 1, [], []])
})

async function closedAt(ms: number, here: string, lose: boolean, both: boolean): Promise<{ over: boolean; kept: boolean; back: boolean }> {
  const { browser, old, page } = await switched(here)
  browser.net = path => (path === '/auth/sign-out' ? { before: 200, after: 200 } : null)
  assert.ok(old.type('message', 'typed there'))
  await browser.clock.run(1000)
  if (lose) {
    void page.logOut()
    await browser.clock.run(1500)
    page.lose()
    await browser.clock.run(ms)
  }
  page.close()
  if (both) old.close()
  await browser.clock.run(20_000)
  old.close()
  const [over, kept] = [browser.over, browser.kept('typed there')]
  if (over) {
    browser.tags = tagsWith(OFFICE, OFFICE)
    const visit = await browser.open(OFFICE)
    await browser.clock.run(3000)
    assert.equal(visit.path?.startsWith('/login'), true)
  }
  browser.signInAgain()
  browser.tags = tagsWith(OFFICE, OFFICE)
  const again = await browser.open(OFFICE)
  await browser.clock.run(9000)
  return { over, kept, back: again.shows('typed there') }
}

const ENDS_LATE = 130
const MOMENTS = Array.from({ length: 11 }, (_, i) => i * ENDS_LATE)

for (const here of [OFFICE, FACTORY]) for (const both of [false, true]) test(`text given up at ${here} never comes back, whenever the page${both ? ' and that tab' : ''} closes, and text nobody gave up always does`, async () => {
  assert.deepEqual(await closedAt(0, here, false, both), { over: false, kept: true, back: true })
  const ends = await Promise.all(MOMENTS.map(async ms => ({ ms, ...await closedAt(ms, here, true, both) })))
  assert.deepEqual(ends.filter(({ over, kept }) => !over && !kept), [], 'the session goes on, so the text stays')
  assert.deepEqual(ends.filter(({ ms, over, back }) => over && back && !(ms === ENDS_LATE && !both)).map(({ ms }) => ms), [])
  assert.ok(ends.filter(({ over }) => over).length > 8)
})

async function marked(mark: string, open: boolean): Promise<{ shows: boolean; there: string[]; mark: string | undefined }> {
  const browser = new Browser(undefined, { readOnce: true })
  browser.tags = tagsWith(TASK, TASK)
  if (open) await browser.open(TASK)
  await browser.clock.run(4000)
  browser.at(TASK).storage.set(KEY, JSON.stringify({ composerDrafts: { 'comment:1': 'typed there' } }))
  browser.at(TASK).storage.set(MARK, mark)
  browser.tags = tagsWith(OFFICE, OFFICE)
  const page = await browser.open(OFFICE)
  await browser.clock.run(1500)
  return { shows: page.shows('typed there'), there: browser.left(TASK).filter(name => name !== 'workspace copy'), mark: browser.at(TASK).storage.get(MARK) }
}

test('a mark from before the split gives up nothing: its text comes over', async () => {
  assert.equal((await marked('1', false)).shows, true)
})

test('a mark of a logout holds its text back while a tab is open there, and deletes it once none is', async () => {
  const time = String(1_800_000_000_000)
  const open = await marked(time, true)
  assert.deepEqual([open.shows, open.there], [false, [KEY]])
  assert.deepEqual(await marked(time, false), { shows: false, there: [], mark: undefined })
})

test('text of a tab from before the split comes over once: its copy stays when that tab closes late, and the next start takes it away, also after the text was sent', async () => {
  const browser = new Browser(undefined, { readOnce: true })
  browser.tags = { 'legan-other-address': SITE }
  const old = await browser.open(TASK)
  await browser.clock.run(4000)
  assert.ok(old.type('message', 'typed there'))
  await browser.clock.run(2500)
  browser.tags = tagsWith(OFFICE, OFFICE)
  const page = await browser.open(OFFICE)
  await browser.clock.run(4000)
  assert.equal(page.shows('typed there'), true)
  old.close()
  await browser.clock.run(20_000)
  assert.equal(browser.left(TASK).filter(name => name !== 'workspace copy').length, 1)
  page.clear('session:typed there')
  await browser.clock.run(2500)
  page.close()
  const again = await browser.open(OFFICE)
  await browser.clock.run(9000)
  assert.deepEqual([again.started, again.shows('typed there'), browser.left(TASK), browser.left(OFFICE)], [true, false, [], ['workspace copy']])
})
