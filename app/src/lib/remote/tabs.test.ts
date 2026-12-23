import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Browser } from './testing/browser.test.ts'
import type { Kind, Page } from './testing/browser.test.ts'

const DEVICE = [] as string[]

async function twoTabs(browser = new Browser()): Promise<{ browser: Browser; a: Page; b: Page }> {
  const [a, b] = [await browser.open(), await browser.open()]
  await browser.clock.run(3000)
  assert.ok(a.started && b.started)
  return { browser, a, b }
}

const out = (...pages: Page[]) => () => pages.every(page => page.closed)

for (const kind of ['document', 'title', 'message', 'slide'] satisfies Kind[]) {
  for (const gap of [0, 50, 200, 500, 1000]) {
    test(`${kind} typed in one tab ${gap} ms after the other tab began to log out is not lost`, async () => {
      const { browser, a, b } = await twoTabs()
      b.type(kind, 'typed')
      await browser.clock.run(10)
      void a.logOut()
      await browser.clock.run(gap)
      if (!b.closed) void b.logOut()
      await browser.clock.run(4000, out(a, b))
      if (kind === 'message') {
        assert.deepEqual([a.leaving?.state, a.leaving?.left.map(item => item.id)], ['asking', ['session:typed']])
        a.lose()
        await browser.clock.run(2000, out(a, b))
      } else assert.deepEqual(browser.lost(), [])
      await browser.clock.run(1000)
      assert.deepEqual([a.closed, b.closed, browser.left()], [true, true, DEVICE])
    })
  }
}

test('after a logout the other tab goes to the sign-in page too, and writes neither the workspace copy nor text back', async () => {
  const { browser, a, b } = await twoTabs()
  b.type('title', 'typed')
  b.leaveField()
  await browser.clock.run(400)
  void a.logOut()
  await browser.clock.run(8000)
  assert.deepEqual([a.path, b.path, browser.left(), browser.lost(), browser.sessionsEnded], ['/logout', '/login', DEVICE, [], 1])
})

test('a page closed at any moment of the logout leaves nothing once the sign-in page has opened', async () => {
  let ended = 0
  for (let ms = 0; ms <= 180; ms += 5) {
    const browser = new Browser()
    const page = await browser.open()
    await browser.clock.run(3000)
    assert.equal(browser.copies.size, 2)
    void page.logOut()
    await browser.clock.run(ms)
    page.close()
    await browser.clock.run(200)
    if (!browser.over) continue
    ended++
    await browser.signInPage()
    await browser.clock.run(500)
    assert.deepEqual(browser.left(), DEVICE, `closed after ${ms} ms`)
    assert.equal(browser.storage.get('legan.left.acct_1'), 'done')
  }
  assert.ok(ended > 0)
})

test('a session that only ran out keeps the text and drops the workspace copy', async () => {
  const { browser, a, b } = await twoTabs()
  b.type('message', 'typed')
  await browser.clock.run(1000)
  browser.over = true
  for (const page of [a, b]) {
    page.type('title', `title in ${page.id}`)
    page.leaveField()
  }
  await browser.clock.run(3000)
  assert.deepEqual([a.path, b.path], ['/login', '/login'])
  assert.match(String(browser.storage.get('legan.drafts.acct_1')), /typed/)
  assert.ok(!browser.left().includes('workspace copy'))
  assert.equal([...browser.storage].filter(([key, value]) => key.startsWith('legan.drafts.changes.') && value.includes('title in')).length, 2)
})

test('two tabs that log out at the same moment both end on the sign-in page', async () => {
  for (const gap of [0, 1, 3, 10, 25]) {
    const { browser, a, b } = await twoTabs()
    a.type('document', 'typed in a')
    b.type('title', 'typed in b')
    void a.logOut()
    await browser.clock.run(gap)
    if (!b.closed) void b.logOut()
    await browser.clock.run(3000)
    assert.deepEqual([a.closed, b.closed, browser.lost(), browser.left(), browser.sessionsEnded], [true, true, [], DEVICE, 1], `gap ${gap}`)
  }
})

test('while one tab logs out the other is covered, and a refused logout uncovers it with its text', async () => {
  const { browser, a, b } = await twoTabs()
  browser.net = path => (path === '/auth/sign-out' ? { before: 2000, fail: 'refused' } : null)
  void a.logOut()
  await browser.clock.run(500)
  assert.deepEqual([b.leaving, browser.storage.get('legan.left.acct_1')], [{ state: 'saving', reachable: true, left: [] }, '1'])
  await browser.clock.run(3000)
  assert.deepEqual([a.leaving, b.leaving, a.closed, b.closed, browser.storage.has('legan.left.acct_1')], [null, null, false, false, false])
  assert.ok(b.type('message', 'typed after'))
  await browser.clock.run(1000)
  assert.match(String(browser.storage.get('legan.drafts.acct_1')), /typed after/)
})

test('a tab that dies while it logs out does not keep the others covered', async () => {
  for (const reached of [false, true]) {
    const { browser, a, b } = await twoTabs()
    browser.net = path => (path === '/auth/sign-out' ? { before: reached ? 5 : 5000, after: 5000 } : null)
    void a.logOut()
    await browser.clock.run(200)
    assert.ok(b.leaving)
    a.close(false)
    await browser.clock.run(300)
    assert.deepEqual([b.path, b.leaving, browser.storage.has('legan.left.acct_1')], reached ? ['/login', null, true] : [null, null, false])
    if (reached) assert.deepEqual(browser.left(), DEVICE)
  }
})

for (const [state, expected] of [['over', '/login'], ['alive', null], ['no answer', null]] as const) {
  test(`a tab that hangs while it logs out keeps the others covered for no longer than the limit, session ${state}`, async () => {
    const { browser, a, b } = await twoTabs()
    browser.net = path => (path === '/auth/sign-out' ? { before: state === 'over' ? 5 : 60_000, after: 60_000 } : state === 'no answer' && path === '/auth/session' ? { fail: 'cut' } : null)
    void a.logOut()
    await browser.clock.run(200)
    a.freeze(true)
    await browser.clock.run(11_000)
    assert.ok(b.leaving)
    await browser.clock.run(1500)
    assert.deepEqual([b.path, b.leaving], [expected, null])
    if (state === 'over') return assert.deepEqual(browser.left(), DEVICE)
    assert.ok(b.type('message', 'typed after'))
    await browser.clock.run(1000)
    assert.match(String(browser.storage.get('legan.drafts.acct_1')), /typed after/)
    browser.net = () => null
    void b.logOut()
    await browser.clock.run(2500)
    assert.equal(b.leaving?.state, 'asking')
  })
}

test('a sleeping tab holds the logout for a second, and what it stored is still in the question', async () => {
  for (const typed of [false, true]) {
    const { browser, a, b } = await twoTabs()
    if (typed) {
      browser.net = path => (path === '/sync/mutations' ? { fail: 'refused' } : null)
      b.type('title', 'typed')
    }
    b.freeze(true)
    await browser.clock.run(500)
    void a.logOut()
    await browser.clock.run(900)
    assert.deepEqual([browser.sessionsEnded, a.leaving?.state], [0, typed ? 'saving' : 'saving'])
    await browser.clock.run(300)
    if (typed) assert.deepEqual(a.leaving, { state: 'asking', reachable: true, left: [{ collection: 'tabs', id: 'other', stuck: true }] })
    else assert.equal(a.path, '/logout')
    if (!typed) continue
    a.lose()
    await browser.clock.run(1000)
    b.freeze(false)
    await browser.clock.run(1000)
    assert.deepEqual([a.path, b.path, browser.left()], ['/logout', '/login', DEVICE])
  }
})

test('a sleeping tab that hears of the logout does not hold up the next start', async () => {
  const { browser, a, b } = await twoTabs()
  b.freeze(true, true)
  await browser.clock.run(500)
  void a.logOut()
  await browser.clock.run(3000)
  assert.equal(a.path, '/logout')
  Object.assign(browser, { cookie: true, over: false })
  const next = await browser.open()
  await browser.clock.run(1000)
  assert.ok(next.started)
})

test('a tab that wakes up after the same person signed in again keeps the text of the new session', async () => {
  const { browser, a, b } = await twoTabs()
  b.freeze(true)
  await browser.clock.run(500)
  void a.logOut()
  await browser.clock.run(3000)
  assert.equal(a.path, '/logout')
  Object.assign(browser, { cookie: true, over: false })
  const again = await browser.open()
  await browser.clock.run(3000)
  again.type('message', 'typed later')
  await browser.clock.run(500)
  b.freeze(false)
  await browser.clock.run(3000)
  assert.deepEqual([again.closed, b.closed, b.leaving], [false, false, null])
  assert.match(String(browser.storage.get('legan.drafts.acct_1')), /typed later/)
})

test('with everything saved, a second tab does not slow the logout down', async () => {
  const took = async (tabs: number) => {
    const browser = new Browser()
    const pages = [await browser.open(), ...(tabs > 1 ? [await browser.open()] : [])]
    await browser.clock.run(3000)
    const began = browser.clock.now
    void pages[0]!.logOut()
    await browser.clock.run(3000, () => pages[0]!.closed)
    return browser.clock.now - began
  }
  const [one, two] = [await took(1), await took(2)]
  assert.ok(one < 50 && two < 70, `${one} ms and ${two} ms`)
})
