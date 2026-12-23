import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Browser } from './testing/browser.test.ts'
import type { Page } from './testing/browser.test.ts'

const TASK = 'https://task.legan.test'
const FACTORY = 'https://factory.legan.test'
const APPS = { [TASK]: 'task', [FACTORY]: 'factory' } as const
type Origin = keyof typeof APPS
const KEY = 'legan.drafts.acct_1'
const MARK = 'legan.left.acct_1'
const TEXT: Record<string, string> = { [TASK]: 'comment:ENG-1', [FACTORY]: 'factory:comment:requirement:r-1' }
const PAIRS: [Origin, Origin][] = [[TASK, FACTORY], [FACTORY, TASK]]

function split(): Browser {
  const browser = new Browser()
  browser.tags = { 'legan-places': `factory=${FACTORY} task=${TASK}` }
  return browser
}

async function open(browser: Browser, ...origins: string[]): Promise<Page[]> {
  const pages = []
  for (const origin of origins) pages.push(await browser.open(origin))
  await browser.clock.run(4000)
  assert.ok(pages.every(page => page.started))
  return pages
}

const put = (browser: Browser, origin: string, text: string, key = TEXT[origin]!) => browser.at(origin).storage.set(KEY, JSON.stringify({ composerDrafts: { [key]: text } }))
const textsAt = (browser: Browser, origin: string) => JSON.parse(browser.at(origin).storage.get(KEY) ?? '{}').composerDrafts ?? {}
const named = (page: Page) => page.leaving?.left.map(({ collection, id, app }) => [collection, id, app])

for (const [here, there] of PAIRS) {
  const [mine, theirs] = [APPS[here], APPS[there]]

  test(`logging out of ${mine} takes the open tab of ${theirs} along and leaves nothing at either address`, async () => {
    const browser = split()
    const [a, b] = await open(browser, here, there) as [Page, Page]
    void a.logOut()
    await browser.clock.run(400)
    await browser.clock.run(3000)
    assert.deepEqual([a.path, b.path, browser.left(here), browser.left(there), browser.sessionsEnded], ['/logout', '/login', [], [], 1])
  })

  for (const isOpen of [true, false]) test(`text in ${theirs}, ${isOpen ? 'open' : 'not open'}, is in the question of ${mine}: stay keeps it, lose deletes it`, async () => {
    const browser = split()
    put(browser, there, 'Unsent')
    const [a, b] = await open(browser, here, ...(isOpen ? [there] : [])) as [Page, Page | undefined]
    for (const answer of ['stay', 'lose'] as const) {
      const done = a.logOut()
      await browser.clock.run(1500)
      assert.deepEqual([a.leaving?.state, named(a)], ['asking', [['unsent', TEXT[there], theirs]]], answer)
      a[answer]()
      await browser.clock.run(2500)
      assert.equal(await done, answer === 'lose')
      if (answer === 'lose') break
      assert.deepEqual([a.closed, a.leaving, b?.leaving ?? null, textsAt(browser, there), browser.at(there).storage.has(MARK)], [false, null, null, { [TEXT[there]!]: 'Unsent' }, false])
    }
    assert.deepEqual([a.path, b?.path, browser.left(here), browser.left(there)], ['/logout', isOpen ? '/login' : undefined, [], []])
  })
}

for (const [here, there] of PAIRS) {
  test(`when the server refuses, both apps go on and nothing is lost, from ${APPS[here]}`, async () => {
    const browser = split()
    put(browser, there, 'Unsent')
    const [a, b] = await open(browser, here, there) as [Page, Page]
    browser.net = path => (path === '/auth/sign-out' ? { before: 800, fail: 'refused' } : null)
    void a.logOut()
    await browser.clock.run(1500)
    a.lose()
    await browser.clock.run(400)
    assert.deepEqual([b.leaving, browser.at(there).storage.has(MARK)], [{ state: 'saving', reachable: true, left: [] }, true])
    await browser.clock.run(3000)
    assert.deepEqual([a.leaving, b.leaving, a.closed, b.closed, textsAt(browser, there), browser.at(there).storage.has(MARK)], [null, null, false, false, { [TEXT[there]!]: 'Unsent' }, false])
    assert.ok(b.type('message', 'typed after'))
    await browser.clock.run(1000)
    assert.match(JSON.stringify(textsAt(browser, there)), /typed after/)
  })

  test(`a page of ${APPS[here]} that closes at any moment of the logout leaves the other app free or logged out, and no text lost`, async () => {
    for (let ms = 0; ms < 2600; ms += 130) {
      const browser = split()
      put(browser, there, 'Unsent')
      const [a, b] = await open(browser, here, there) as [Page, Page]
      browser.net = path => (path === '/auth/sign-out' ? { before: 200, after: 200 } : null)
      void a.logOut()
      browser.clock.at(1000, () => a.lose())
      await browser.clock.run(ms)
      a.close(ms % 2 === 0)
      await browser.clock.run(16_000)
      if (browser.over && !b.closed) {
        assert.deepEqual([b.leaving, textsAt(browser, there)], [null, { [TEXT[there]!]: 'Unsent' }], `closed after ${ms} ms: the other app heard the server too early`)
        b.type('title', 'next')
        b.leaveField()
        await browser.clock.run(3000)
        assert.match(JSON.stringify(textsAt(browser, there)), /Unsent/)
      }
      if (browser.over) assert.ok(b.closed, `closed after ${ms} ms: the session is over`)
      else assert.deepEqual([b.closed, b.leaving, textsAt(browser, there), browser.at(there).storage.has(MARK)], [false, null, { [TEXT[there]!]: 'Unsent' }, false], `closed after ${ms} ms`)
    }
  })

  test(`a sleeping tab of ${APPS[there]} holds the logout for a second, its stored text is in the question, and it is out when it wakes`, async () => {
    const browser = split()
    put(browser, there, 'Unsent')
    const [a, b] = await open(browser, here, there) as [Page, Page]
    b.freeze(true)
    void a.logOut()
    await browser.clock.run(1500)
    assert.deepEqual([a.leaving?.state, named(a)], ['asking', [['unsent', TEXT[there], APPS[there]]]])
    a.lose()
    await browser.clock.run(1500)
    assert.equal(a.path, '/logout')
    b.freeze(false)
    await browser.clock.run(4000)
    assert.deepEqual([b.path?.split('?')[0], browser.left(there)], ['/login', []])
  })
}

test('both apps that log out at the same moment never wait for each other', async () => {
  for (const gap of [0, 1, 3, 10, 30, 100, 300]) {
    const browser = split()
    const [a, b] = await open(browser, TASK, FACTORY) as [Page, Page]
    void a.logOut()
    await browser.clock.run(gap)
    if (!b.closed) void b.logOut()
    await browser.clock.run(4000)
    assert.deepEqual([a.closed, b.closed, browser.left(TASK), browser.left(FACTORY), browser.endedNew], [true, true, [], [], []], `gap ${gap}`)
  }
})

test('a frame that does not load holds nothing up, and the text there stays', async () => {
  const browser = split()
  browser.blocked = true
  put(browser, FACTORY, 'Unsent')
  const [a] = await open(browser, TASK) as [Page]
  void a.logOut()
  await browser.clock.run(3000)
  assert.deepEqual([a.path, textsAt(browser, FACTORY), browser.at(FACTORY).storage.has(MARK)], ['/logout', { [TEXT[FACTORY]!]: 'Unsent' }, false])
})

test('only what the question named is deleted at the other address: not what changed since, and not what another account typed', async () => {
  const browser = split()
  put(browser, FACTORY, 'Unsent')
  browser.at(FACTORY).storage.set('legan.drafts.acct_2', '{"composerDrafts":{"factory:reply:c":"theirs"}}')
  const [a] = await open(browser, TASK) as [Page]
  browser.net = path => {
    if (path === '/auth/sign-out') put(browser, FACTORY, 'Unsent, and more')
    return null
  }
  void a.logOut()
  await browser.clock.run(1500)
  a.lose()
  await browser.clock.run(2500)
  assert.deepEqual([a.path, textsAt(browser, FACTORY), browser.at(FACTORY).storage.has(MARK), browser.at(FACTORY).storage.has('legan.drafts.acct_2')], ['/logout', { [TEXT[FACTORY]!]: 'Unsent, and more' }, false, true])
})

test('a new item and an unsaved document of the other app are named too', async () => {
  const browser = split()
  browser.at(TASK).storage.set(KEY, JSON.stringify({ issueDrafts: { eng: { title: 'New', description: '', links: [], subs: [] } } }))
  browser.at(TASK).storage.set('legan.drafts.documents.acct_1', JSON.stringify({ d: { requestId: 'r', baseRev: 1, content: { body: ['typed'] } } }))
  const [a] = await open(browser, FACTORY) as [Page]
  void a.logOut()
  await browser.clock.run(1500)
  assert.deepEqual(named(a)?.sort(), [['documents', 'd', 'task'], ['started', 'eng', 'task']])
  a.lose()
  await browser.clock.run(2500)
  assert.deepEqual([a.path, browser.left(TASK)], ['/logout', []])
})
