import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Browser } from './testing/browser.test.ts'
import type { Kind, Page } from './testing/browser.test.ts'

const DEVICE = [] as string[]
const freshBrowser = () => new Browser(undefined, { readOnce: true })

async function twoTabs(browser = freshBrowser()): Promise<{ browser: Browser; a: Page; b: Page }> {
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
    const browser = freshBrowser()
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
  assert.equal(a.draft('session:typed'), undefined)
  assert.equal(b.draft('session:typed'), 'typed')
  await browser.clock.run(1000)
  browser.over = true
  for (const page of [a, b]) {
    page.type('title', `title in ${page.id}`)
    page.leaveField()
  }
  await browser.clock.run(3000)
  assert.deepEqual([a.path, b.path], ['/login?next=%2Flinh-law', '/login?next=%2Flinh-law'])
  assert.match(browser.texts(), /typed/)
  assert.ok(!browser.left().includes('workspace copy'))
  assert.equal([...browser.storage].filter(([key, value]) => key.startsWith('legan.drafts.changes.') && value.includes('title in')).length, 2)
})

for (const givenUp of [true, false]) test(`document text ${givenUp ? 'given up at a logout is stored and sent by nobody' : 'nobody gave up comes back'}, however long the old page takes to clear up`, async () => {
  for (const slow of [60, 120, 220]) {
    const browser = freshBrowser()
    const saves: string[] = []
    browser.net = (path, _method, page) => {
      if (path.endsWith('/save')) {
        saves.push(page.id)
        return { before: 90_000 }
      }
      return path === '/auth/sign-out' ? { before: 5, after: 400 } : null
    }
    const a = await browser.open()
    await browser.clock.run(3000)
    a.type('document', 'typed')
    await browser.clock.run(3000)
    void a.logOut()
    await browser.clock.run(6000)
    assert.equal(a.leaving?.state, 'asking')
    const from = saves.length
    browser.over = true
    if (givenUp) a.lose()
    else {
      a.stay()
      await browser.clock.run(20)
      a.type('slide', 'renamed')
      a.leaveField()
    }
    const { set } = browser.storage
    const stored: string[] = []
    await browser.clock.run(2000, () => a.closed || browser.sessionsEnded > 0 || browser.storage.has('legan.left.acct_1'))
    await browser.clock.run(20)
    browser.storage.set = function (key, value) {
      if (key.startsWith('legan.drafts.') && value.includes('typed')) stored.push(key)
      return set.call(this, key, value)
    }
    browser.signInAgain()
    const b = await browser.open()
    for (let i = 0; i < 40 && !a.closed; i++) {
      await browser.clock.run(10)
      if (i === 20 || i === 30) for (let n = 0; n < slow; n++) browser.transact(b, () => {})
    }
    await browser.clock.run(10_000)
    assert.ok(a.closed && b.started && !b.closed)
    assert.deepEqual([stored.length > 0, saves.length > from, browser.kept('typed')], givenUp ? [false, false, false] : [true, true, true], `clears up for ${slow} steps`)
  }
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
  assert.deepEqual([b.leaving, browser.storage.has('legan.left.acct_1')], [{ state: 'saving', reachable: true, left: [] }, true])
  await browser.clock.run(3000)
  assert.deepEqual([a.leaving, b.leaving, a.closed, b.closed, browser.storage.has('legan.left.acct_1')], [null, null, false, false, false])
  assert.ok(b.type('message', 'typed after'))
  await browser.clock.run(1000)
  assert.match(browser.texts(), /typed after/)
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
    assert.match(browser.texts(), /typed after/)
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
  browser.signInAgain()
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
  browser.signInAgain()
  const again = await browser.open()
  await browser.clock.run(3000)
  again.type('message', 'typed later')
  await browser.clock.run(500)
  b.freeze(false)
  await browser.clock.run(3000)
  assert.deepEqual([again.closed, b.closed, b.leaving], [false, false, null])
  assert.match(browser.texts(), /typed later/)
})

test('with everything saved, a second tab does not slow the logout down', async () => {
  const took = async (tabs: number) => {
    const browser = freshBrowser()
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

const slowSignOut = (ms: number): Browser['net'] => path => (path === '/auth/sign-out' ? { before: ms } : null)

test('a tab that starts while another one logs out is covered until the logout is over', async () => {
  for (const at of [0, 20, 100, 1000]) {
    const browser = freshBrowser()
    const a = await browser.open()
    await browser.clock.run(3000)
    browser.net = slowSignOut(2500)
    void a.logOut()
    await browser.clock.run(100 + at)
    const late = await browser.open()
    await browser.clock.run(400)
    assert.deepEqual([late.leaving, browser.storage.has('legan.left.acct_1')], [{ state: 'saving', reachable: true, left: [] }, true], `opened after ${at} ms`)
    assert.equal(late.type('message', 'typed late'), false)
    await browser.clock.run(4000)
    assert.deepEqual([a.path, late.path, browser.left()], ['/logout', '/login', DEVICE], `opened after ${at} ms`)
  }
})

test('a tab that starts at any moment around a logout never loses what is typed in it', async () => {
  for (let at = 0; at <= 260; at += 20) {
    const browser = freshBrowser()
    const a = await browser.open()
    await browser.clock.run(3000)
    browser.net = slowSignOut(120)
    let late: Page | null = null
    const opening = browser.clock.at(at, () => { void browser.open().then(page => { late = page }) })
    await browser.clock.run(60)
    void a.logOut()
    let typed = false
    for (let i = 0; i < 80 && !typed; i++) {
      await browser.clock.run(4)
      typed = !!(late as Page | null)?.type('message', 'typed late')
    }
    opening()
    await browser.clock.run(16_000)
    assert.deepEqual(browser.lost(), [], `opened at ${at} ms`)
    if (!typed) assert.deepEqual(browser.left(), DEVICE, `opened at ${at} ms`)
  }
})

test('a tab that starts beside a logout that is refused, or whose tab closes, comes up as usual', async () => {
  for (const closes of [false, true]) {
    const browser = freshBrowser()
    const a = await browser.open()
    await browser.clock.run(3000)
    browser.net = path => (path === '/auth/sign-out' ? { before: 1500, fail: 'refused' } : null)
    void a.logOut()
    await browser.clock.run(200)
    const late = await browser.open()
    await browser.clock.run(400)
    assert.ok(late.leaving)
    if (closes) a.close(false)
    await browser.clock.run(2000)
    assert.deepEqual([late.leaving, late.closed, browser.storage.has('legan.left.acct_1')], [null, false, false])
    assert.ok(late.type('message', 'typed after'))
    await browser.clock.run(500)
    assert.ok(browser.kept('typed after'))
  }
})

test('a start without the mark asks for no lock, and one with an old mark is not covered', async () => {
  const browser = freshBrowser()
  let asked = 0
  const query = browser.locks.of.bind(browser.locks)
  browser.locks.of = page => { const locks = query(page); return { ...locks, query: async () => { if (!page.started) asked++; return locks.query() } } }
  await browser.open()
  await browser.clock.run(2000)
  assert.equal(asked, 0)
  browser.storage.set('legan.left.acct_1', '1')
  const page = await browser.open()
  await browser.clock.run(2000)
  assert.deepEqual([page.started, page.leaving, browser.storage.has('legan.left.acct_1')], [true, null, false])
})

test('a tab can log out within the limit although the tab that logs out first has fallen asleep', async () => {
  for (const hears of [false, true]) {
    const browser = freshBrowser()
    const a = await browser.open()
    await browser.clock.run(3000)
    browser.net = (path, _method, page) => (path === '/auth/sign-out' && page === a ? { before: 90_000 } : null)
    void a.logOut()
    await browser.clock.run(200)
    a.freeze(true, hears)
    const b = await browser.open()
    await browser.clock.run(13_000)
    assert.deepEqual([b.started, b.leaving], [true, null])
    void b.logOut()
    await browser.clock.run(16_000)
    assert.deepEqual([b.path, browser.sessionsEnded, browser.left()], ['/logout', 1, DEVICE])
  }
})

test('a tab that is already waiting for the lead takes it over after the limit', async () => {
  const { browser, a, b } = await twoTabs()
  browser.net = (path, _method, page) => (path === '/auth/sign-out' && page === a ? { before: 90_000 } : null)
  void a.logOut()
  void b.logOut()
  await browser.clock.run(100)
  a.freeze(true)
  await browser.clock.run(16_000)
  assert.deepEqual([b.path, browser.sessionsEnded], ['/logout', 1])
})

test('a tab that slept through its own logout never ends the session of someone who signed in since, nor wipes their text', async () => {
  for (const [name, before] of [['before it asked', null], ['while it was asked', 90_000], ['after it was answered', 5]] as const) {
    for (const next of ['acct_1', 'acct_2']) for (const hears of [false, true]) {
      const browser = freshBrowser()
      const a = await browser.open()
      const other = before === null ? await browser.open() : null
      await browser.clock.run(3000)
      browser.net = (path, _method, page) => (path === '/auth/sign-out' && page === a ? { before: before ?? 5, after: 50 } : null)
      void a.logOut()
      if (other) {
        for (let i = 0; i < 200 && !browser.locks.held.some(lock => lock.name === 'legan.leaving.acct_1'); i++) await browser.clock.run(1)
        assert.equal(browser.sessionsEnded, 0)
      } else await browser.clock.run(200, () => browser.over)
      a.freeze(true, hears)
      await browser.clock.run(20_000)
      const b = other && !other.closed ? other : await browser.open()
      await browser.clock.run(14_000)
      if (!b.closed) {
        void b.logOut()
        await browser.clock.run(16_000)
      }
      assert.ok(browser.over, name)
      const ended = browser.sessionsEnded
      browser.signInAgain(next)
      const again = await browser.open()
      await browser.clock.run(3000)
      assert.ok(again.type('message', 'typed since'), name)
      await browser.clock.run(500)
      a.freeze(false)
      await browser.clock.run(16_000)
      assert.deepEqual([browser.sessionsEnded, browser.cookie, browser.over, again.closed, again.leaving], [ended, true, false, false, null], `${name}, ${next}, hears ${hears}: the new session`)
      assert.ok(browser.kept('typed since'), `${name}, ${next}, hears ${hears}: the new text`)
      if (!hears) assert.ok(browser.copies.has(next), `${name}, ${next}, hears ${hears}: the new workspace copy`)
    }
  }
})

test('a sign-out the server refuses because someone else is signed in now wipes only the own text, and leaves their session alone', async () => {
  const browser = freshBrowser()
  const a = await browser.open()
  await browser.clock.run(3000)
  a.type('message', 'mine')
  await browser.clock.run(500)
  browser.storage.set('legan.drafts.acct_2', JSON.stringify({ composerDrafts: { work: 'theirs' } }))
  browser.account = 'acct_2'
  void a.logOut()
  await browser.clock.run(500)
  a.lose()
  await browser.clock.run(2000)
  assert.deepEqual([a.path, browser.sessionsEnded, browser.over, browser.cookie], ['/login', 0, false, true])
  assert.deepEqual([browser.left(), browser.storage.has('legan.drafts.acct_2')], [DEVICE, true])
})

test('a tab that starts covered never stays covered, also when another start has taken the mark away', async () => {
  const browser = freshBrowser()
  const a = await browser.open()
  await browser.clock.run(3000)
  browser.net = slowSignOut(60_000)
  void a.logOut()
  await browser.clock.run(200)
  const late = await browser.open()
  await browser.clock.run(40, () => !!late.leaving)
  assert.ok(late.leaving)
  a.close(false)
  browser.storage.delete('legan.left.acct_1')
  await browser.clock.run(1000)
  assert.deepEqual([late.leaving, late.closed], [null, false])
})

test('a question that stayed open while the tab was in the background for minutes still logs out', async () => {
  const browser = freshBrowser()
  const a = await browser.open()
  await browser.clock.run(3000)
  a.type('message', 'typed')
  void a.logOut()
  await browser.clock.run(1000)
  a.freeze(true)
  await browser.clock.run(600_000)
  a.freeze(false)
  await browser.clock.run(100)
  a.lose()
  await browser.clock.run(1000)
  assert.deepEqual([a.path, browser.left()], ['/logout', DEVICE])
})

test('text of a tab nobody asked stays under its own account: the next person never sees it, and its owner gets it back', async () => {
  const browser = freshBrowser()
  const a = await browser.open()
  const b = await browser.open()
  await browser.clock.run(3000)
  browser.net = path => (path === '/auth/sign-out' ? { before: 300, after: 400 } : path.endsWith('/save') ? { before: 340 } : null)
  const unasked = placeOf(browser, b)
  browser.locks.held = browser.locks.held.filter(lock => lock.page !== b)
  b.mute()
  assert.ok(b.type('message', 'typed unasked'))
  assert.ok(b.type('document', 'unasked text'))
  void a.logOut()
  await browser.clock.run(16_000)
  assert.deepEqual([a.closed, b.path?.split('?')[0]], [true, '/login'])
  assert.deepEqual([browser.left().sort(), browser.lost()], [[`legan.drafts.documents.acct_1.${unasked}`, 'legan.drafts.one.acct_1.composerDrafts.session:typed unasked'], []])
  browser.signInAgain('acct_2')
  const next = await browser.open()
  await browser.clock.run(3000)
  assert.equal(next.shows('typed unasked'), false)
  void next.logOut()
  await browser.clock.run(3000)
  assert.ok(browser.kept('typed unasked'))
  browser.signInAgain('acct_1')
  const owner = await browser.open()
  await browser.clock.run(3000)
  assert.ok(owner.shows('typed unasked'))
})

test('a tab that is on its way to the sign-in page stays covered, whatever another tab says', async () => {
  const { browser, a, b } = await twoTabs()
  const third = await browser.open()
  await browser.clock.run(2000)
  browser.net = (path, _method, page) => (path === '/auth/session' && page === b ? { before: 5, after: 300 } : null)
  void a.logOut()
  await browser.clock.run(3000, () => a.closed)
  await browser.clock.run(450)
  assert.ok(!b.closed && b.leaving)
  third.say({ type: 'closing', run: 'x', round: 1 })
  third.say({ type: 'open' })
  await browser.clock.run(20)
  assert.ok(!b.closed && b.leaving)
  assert.equal(b.type('message', 'typed too late'), false)
  await browser.clock.run(3000)
  assert.equal(b.path, '/login')
})

test('a Task tab counts a Factory draft from before the split only while it is still there', async () => {
  for (const taken of [false, true]) {
    const browser = freshBrowser()
    browser.tags = { 'legan-places': 'factory=https://factory.legan.test task=https://legan.test' }
    browser.storage.set('legan.drafts.acct_1', JSON.stringify({ composerDrafts: { 'factory:comment:x': 'typed before the split' } }))
    const page = await browser.open()
    await browser.clock.run(3000)
    assert.ok(page.shows('typed before the split'))
    if (taken) for (const key of browser.left()) browser.storage.delete(key)
    void page.logOut()
    await browser.clock.run(1500)
    if (taken) {
      assert.equal(page.path, '/logout')
      continue
    }
    assert.deepEqual([page.leaving?.state, page.leaving?.left.map(item => item.id)], ['asking', ['factory:comment:x']])
    page.lose()
    await browser.clock.run(1500)
    assert.deepEqual([page.path, browser.left()], ['/logout', DEVICE])
  }
})

test('a signed-in start deletes the workspace copies of everyone else, and keeps its own', async () => {
  const browser = freshBrowser()
  for (const key of ['acct_2', 'acct_3']) browser.copies.set(key, { seq: 1, records: [] })
  const page = await browser.open()
  await browser.clock.run(3000)
  assert.ok(page.started)
  assert.deepEqual([...browser.copies.keys()].sort(), ['\u0000last', 'acct_1'])
})

const PLACE = 'legan.place.acct_1.'
const placeOf = (browser: Browser, page: Page) => browser.locks.held.find(lock => lock.page === page && lock.name.startsWith(PLACE))!.name.slice(PLACE.length)

async function typing(browser: Browser): Promise<{ page: Page; saves: Map<Page, string[]>; refuse(on: boolean): void }> {
  const saves = new Map<Page, string[]>()
  let refused = true
  browser.net = (path, _method, page) => {
    if (!path.endsWith('/save')) return null
    saves.set(page, [...saves.get(page) ?? [], path])
    return refused ? { fail: 'refused' } : null
  }
  const page = await browser.open()
  await browser.clock.run(3000)
  assert.ok(page.type('document', 'typed here'))
  await browser.clock.run(400)
  page.hide()
  await browser.clock.run(100)
  return { page, saves, refuse: on => { refused = on } }
}

test('a tab that opens leaves the document text of a tab still open alone, and that tab still saves it', async () => {
  const browser = freshBrowser()
  const { page, saves, refuse } = await typing(browser)
  assert.deepEqual(browser.left(), [`legan.drafts.documents.acct_1.${placeOf(browser, page)}`, 'workspace copy'])
  const second = await browser.open()
  await browser.clock.run(4000)
  assert.equal(saves.get(second), undefined)
  refuse(false)
  await browser.clock.run(60_000)
  assert.deepEqual([saves.get(second), browser.saved('typed here'), browser.left()], [undefined, true, ['workspace copy']])
})

test('document text of a closed or crashed tab comes back once, in one of the tabs that open next', async () => {
  for (const ran of [true, false]) {
    const browser = freshBrowser()
    const { page, saves, refuse } = await typing(browser)
    page.close(ran)
    refuse(false)
    saves.clear()
    const next = [await browser.open(), await browser.open()]
    await browser.clock.run(6000)
    assert.deepEqual([next.filter(one => saves.has(one)).length, browser.saved('typed here'), browser.left()], [1, true, ['workspace copy']], String(ran))
  }
})

test('logging out wipes the document text of every tab, open or gone', async () => {
  const browser = freshBrowser()
  const { page } = await typing(browser)
  browser.storage.set('legan.drafts.documents.acct_1', '{"e":{"requestId":"r","baseRev":1,"content":{"body":["before"]}}}')
  const second = await browser.open()
  await browser.clock.run(500)
  browser.storage.set('legan.drafts.documents.acct_1.gone', '{"d":{"requestId":"r2","baseRev":1,"content":{"body":["gone"]}}}')
  void second.logOut()
  await browser.clock.run(2000)
  second.lose()
  await browser.clock.run(5000)
  assert.deepEqual([second.path, page.closed, browser.left()], ['/logout', true, []])
})

for (const what of ['typed just now', 'brought back after a reload'] as const) test(`document text ${what} that cannot be saved is on the device within two seconds, and a crash does not lose it`, async () => {
  const browser = freshBrowser()
  let refused = true
  browser.net = path => (path.endsWith('/save') && refused ? { fail: 'refused' } : null)
  let page = await browser.open()
  await browser.clock.run(3000)
  assert.ok(page.type('document', 'typed here'))
  await browser.clock.run(2000)
  assert.ok(browser.kept('typed here'))
  if (what === 'brought back after a reload') {
    page.close()
    page = await browser.open()
    await browser.clock.run(10_000)
    assert.ok(browser.kept('typed here'))
  }
  page.close(false)
  refused = false
  await browser.open()
  await browser.clock.run(6000)
  assert.deepEqual([browser.saved('typed here'), browser.left()], [true, ['workspace copy']])
})

test('an ordinary save is one request, and leaves no copy on the device and no message', async () => {
  const browser = freshBrowser()
  const saves: string[] = []
  browser.net = path => {
    if (path.endsWith('/save')) saves.push(path)
    return null
  }
  const page = await browser.open()
  await browser.clock.run(3000)
  for (let i = 0; i < 12; i++) {
    assert.ok(page.type('document', `word ${i}`))
    await browser.clock.run(500)
  }
  assert.deepEqual(saves, [])
  assert.ok(browser.kept('word 9'))
  await browser.clock.run(4000)
  assert.deepEqual([saves.length, browser.saved('word 11'), browser.left()], [1, true, ['workspace copy']])
  page.close(false)
  await browser.open()
  await browser.clock.run(5000)
  assert.equal(saves.length, 1)
})

test('both joined tabs leave on removal and keep each message once for the same person only', async () => {
  const browser = freshBrowser()
  const answer = browser.answer.bind(browser)
  let removed = false
  const selected = new Set<Page>()
  const workspace = { id: 'acct_2', name: 'Linh Law', slug: 'linh-law', role: 'Member' }
  browser.answer = (path, method, body, page) => {
    if (browser.account === 'acct_1') {
      if (path === '/auth/workspaces') {
        selected.add(page)
        return { status: 200, body: { person: browser.account, workspaces: removed ? [] : [workspace] } }
      }
      if (path === '/auth/session' && !selected.has(page)) return { status: 409, body: { error: { code: 'workspace_needed' } } }
    }
    return answer(path, method, body, page)
  }
  const { a, b } = await twoTabs(browser)
  a.set('session:first', 'first message')
  b.set('session:second', 'second message')
  await browser.clock.run(500)
  assert.ok(browser.copies.has('acct_1~acct_2'))
  removed = true
  a.fire('pageshow')
  b.fire('pageshow')
  await browser.clock.run(3000)
  assert.deepEqual([a.path, b.path], ['/linh-law', '/linh-law'])
  const words = () => [...browser.storage].filter(([key]) => key.startsWith('legan.unsent.')).map(([, text]) => text).sort()
  assert.deepEqual(words(), ['first message', 'second message'])
  assert.ok(!browser.copies.has('acct_1~acct_2'))
  assert.deepEqual(browser.left(), [])
  browser.signInAgain('acct_10')
  const other = await browser.open()
  await browser.clock.run(3000)
  assert.ok(other.started)
  assert.deepEqual(words(), [])
  assert.ok(!other.shows('first message') && !other.shows('second message'))
})
