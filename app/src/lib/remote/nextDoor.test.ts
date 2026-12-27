import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readDrafts } from './drafts.ts'
import type { DraftStorage } from './drafts.ts'
import { itemsOf } from './onDevice.ts'
import { Browser, KEPT_WITH_ONE_MEMORY } from './testing/browser.test.ts'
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
const deviceOf = (box: Map<string, string>): DraftStorage => ({ length: box.size, key: i => [...box.keys()][i] ?? null, getItem: key => box.get(key) ?? null, setItem: (key, text) => void box.set(key, text), removeItem: key => void box.delete(key) })
const textsAt = (browser: Browser, origin: string) => readDrafts(deviceOf(browser.at(origin).storage), 'acct_1').composerDrafts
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

const FORM = { title: '', description: '', links: [], subs: [] }
const START = {
  'a new issue': (title: string) => ({ issueDrafts: { eng: { ...FORM, title } } }),
  'a new requirement': (title: string) => ({ composerDrafts: { 'factory:new:requirement:p': JSON.stringify({ title, text: '', extra: { parent: null } }) } }),
}
type Place = 'this tab' | 'another tab' | 'a closed tab' | 'an open tab of the other app' | 'the other app, not open'

for (const [here, there] of PAIRS) for (const [what, make] of Object.entries(START)) for (const place of ['this tab', 'another tab', 'a closed tab', 'an open tab of the other app', 'the other app, not open'] as Place[]) {
  test(`${what} started in ${place} is asked about before a logout in ${APPS[here]}: stay keeps it, lose deletes it, and an empty one is no question`, async () => {
    for (const title of ['New pricing', ' ']) {
      const browser = split()
      const lies = place.includes('other app') ? there : here
      const [typing] = await open(browser, lies) as [Page]
      const a = place === 'this tab' ? typing : (await open(browser, here) as [Page])[0]
      typing.change(() => make(title) as never)
      if (place === 'a closed tab' || place === 'the other app, not open') {
        await browser.clock.run(1000)
        typing.close()
      }
      void a.logOut()
      await browser.clock.run(3000)
      if (!title.trim()) {
        assert.deepEqual([a.path, browser.sessionsEnded], ['/logout', 1])
        continue
      }
      assert.deepEqual([a.leaving?.state, a.leaving?.left.map(item => [item.collection, item.title]), browser.sessionsEnded], ['asking', [['started', title]], 0])
      a.stay()
      await browser.clock.run(3000)
      assert.match(browser.texts(lies), /New pricing/)
      void a.logOut()
      await browser.clock.run(3000)
      a.lose()
      await browser.clock.run(4000)
      assert.deepEqual([a.path, browser.left(here), browser.left(there)], ['/logout', [], []])
    }
  })
}

test('an issue that a tab of an older version wrote and does not tell is still asked about, for it is read from the device', async () => {
  const browser = split()
  const [a, b] = await open(browser, TASK, TASK) as [Page, Page]
  b.mute()
  browser.at(TASK).storage.set('legan.drafts.one.acct_1.issueDrafts.eng', JSON.stringify(START['a new issue']('Written there')))
  void a.logOut()
  await browser.clock.run(3000)
  assert.deepEqual([a.leaving?.state, a.leaving?.left.map(({ title }) => title)], ['asking', ['Written there']])
})

test('an issue open in two tabs is named once, as it was last written', async () => {
  const browser = split()
  browser.at(TASK).storage.set(KEY, JSON.stringify(START['a new issue']('New')))
  const [a, b] = await open(browser, TASK, TASK) as [Page, Page]
  b.change(() => START['a new issue']('New pricing') as never)
  void a.logOut()
  await browser.clock.run(3000)
  assert.deepEqual(a.leaving?.left.map(({ title }) => title), ['New pricing'])
})

const REPLY = 'session:ses-1'

for (const isOpen of [false, true]) test(`a reply typed in a Factory chat belongs to a logout there, though its key is one Task uses too, Factory ${isOpen ? 'open' : 'not open'}`, async () => {
  const browser = split()
  put(browser, FACTORY, 'My reply', REPLY)
  const [a] = await open(browser, TASK, ...(isOpen ? [FACTORY] : [])) as [Page]
  void a.logOut()
  await browser.clock.run(1500)
  assert.deepEqual(named(a), [['unsent', REPLY, 'factory']])
  a.lose()
  await browser.clock.run(3000)
  assert.deepEqual([a.path, browser.left(FACTORY)], ['/logout', []])
})

test('everything stored in the Factory is named, so a page that closes after the yes never deletes a text nobody was asked about', async () => {
  const browser = split()
  browser.at(FACTORY).storage.set(KEY, JSON.stringify({ composerDrafts: { [TEXT[FACTORY]!]: 'A comment', [REPLY]: 'My reply', work: 'Typed here', 'comment:ENG-1': 'On a work item', 'reply:c-1': 'To a comment' } }))
  const [a] = await open(browser, TASK) as [Page]
  void a.logOut()
  await browser.clock.run(1500)
  assert.deepEqual(named(a)?.map(([, id, app]) => `${id} ${app}`).sort(), [TEXT[FACTORY], REPLY, 'work', 'comment:ENG-1', 'reply:c-1'].map(key => `${key} factory`).sort())
})

test('a title in an open tab of the other app that cannot be saved is named, and gone after the yes', async () => {
  for (const [here, there] of PAIRS) {
    const browser = split()
    const [a, b] = await open(browser, here, there) as [Page, Page]
    browser.net = path => (path === '/sync/mutations' ? { fail: 'refused' } : null)
    b.type('title', 'cannot be saved')
    b.leaveField()
    await browser.clock.run(1000)
    void a.logOut()
    await browser.clock.run(6500)
    assert.deepEqual([a.leaving?.state, named(a)], ['asking', [['documents', 'd', APPS[there]]]])
    a.lose()
    await browser.clock.run(3000)
    assert.deepEqual([a.path, b.closed, browser.left(there)], ['/logout', true, []], APPS[there])
  }
})

test('unsaved document text of a sleeping tab in the other app is named too', async () => {
  const browser = split()
  const [a, b] = await open(browser, TASK, FACTORY) as [Page, Page]
  browser.net = (path, _method, page) => (page === b && path.endsWith('/save') ? { fail: 'refused' } : null)
  b.type('document', 'typed and not saved')
  b.leaveField()
  await browser.clock.run(1500)
  b.freeze(true)
  await browser.clock.run(200)
  void a.logOut()
  await browser.clock.run(6500)
  assert.deepEqual(named(a), [['documents', 'd', 'factory']])
})

test('a text the Factory took over, whose copy still waits to be deleted at Task, is asked about once, and not at all once it is sent', async () => {
  for (const isSent of [false, true]) {
    const browser = split()
    browser.tags = { ...browser.tags, 'legan-other-address': TASK }
    put(browser, TASK, 'A comment', TEXT[FACTORY]!)
    browser.at(TASK).locks.held.push({ name: 'legan.drafts.changes.acct_1.old', mode: 'exclusive', page: null as never, free() {}, stolen() {} })
    const [a] = await open(browser, FACTORY) as [Page]
    assert.ok(a.shows('A comment') && JSON.stringify(textsAt(browser, TASK)).includes('A comment'))
    browser.at(TASK).locks.held = []
    if (isSent) a.clear(TEXT[FACTORY]!)
    await browser.clock.run(500)
    void a.logOut()
    await browser.clock.run(1500)
    if (isSent) assert.equal(a.path, '/logout')
    else {
      assert.equal(named(a)?.length, 1)
      a.lose()
      await browser.clock.run(2500)
    }
    assert.deepEqual([a.path, browser.left(TASK), browser.left(FACTORY)], ['/logout', [], []])
  }
})

test('a second tab that logs out while the question is open in the first leaves no workspace copy at the other address', async () => {
  for (const [here, there] of PAIRS) {
    const browser = split()
    put(browser, there, 'Unsent')
    browser.at(there).copies.set('acct_1', { seq: 1, records: [] })
    const [a, c] = await open(browser, here, here) as [Page, Page]
    void a.logOut()
    await browser.clock.run(1500)
    assert.equal(a.leaving?.state, 'asking')
    void c.logOut()
    await browser.clock.run(2500)
    c.lose()
    await browser.clock.run(3000)
    assert.deepEqual([c.path, a.closed, browser.left(there)], ['/logout', true, []], APPS[here])
  }
})

test('document text of a closed Task tab is named by a logout of the Factory, also while another Task tab stays open', async () => {
  const browser = split()
  browser.net = path => (path.endsWith('/save') ? { fail: 'refused' } : null)
  const [a, first, second] = await open(browser, FACTORY, TASK, TASK) as [Page, Page, Page]
  assert.ok(first.type('document', 'typed there'))
  await browser.clock.run(2000)
  first.close()
  assert.equal(second.closed, false)
  void a.logOut()
  await browser.clock.run(1500)
  assert.deepEqual([a.leaving?.state, named(a)], ['asking', [['documents', 'd', 'task']]])
  a.lose()
  await browser.clock.run(3000)
  assert.deepEqual([a.path, browser.left(TASK), browser.lost()], ['/logout', [], []])
})

test('changes on an item that the browser kept are counted, because they do not say whether a saved comment was changed too', () => {
  const kept = (...value: object[]) => itemsOf(() => [], ['changes', 'tab', 'm-1'], { collection: 'activity', record: 'ENG-1', data: { value }, from: {} })
  const line = (kind: string) => ({ id: kind, kind, text: 'x' })
  assert.deepEqual([kept(line('event')), kept(), kept(line('event'), line('comment'))], [
    [{ collection: 'activity', id: 'ENG-1', stuck: true }],
    [{ collection: 'activity', id: 'ENG-1', stuck: true }],
    [{ collection: 'comments', id: 'ENG-1', stuck: true }],
  ])
})

test('a kept edit and a kept reply are named as a comment, and a kept reaction as a reaction', () => {
  const kept = (from: object, to: object, value: object[] = []) => itemsOf(() => [], ['changes', 'tab', 'm-1'], { collection: 'activity', record: 'ENG-1', data: { value }, from: {}, ask: 'refused', changed: [{ id: 'c', from: { id: 'c', ...from }, to: { id: 'c', ...to } }] }).map(({ collection, id }) => `${collection} ${id}`)
  assert.deepEqual([kept({ text: 'a' }, { text: 'b' }, [{ id: 'c', kind: 'comment', text: 'b' }]), kept({ replies: [] }, { replies: [{ id: 'r', text: 'r' }] }, [{ id: 'r', text: 'r' }]), kept({ reactions: { up: [] } }, { reactions: { up: ['me'] } })], [['comments ENG-1'], ['comments ENG-1'], ['reactions ENG-1']])
})

const OLD_TAB = { name: 'legan.drafts.changes.acct_1.old', mode: 'exclusive', page: null as never, free() {}, stolen() {} }

async function besideAnOldTab(prepare: (browser: Browser) => void = () => {}): Promise<{ browser: Browser; page: Page; frames: () => number }> {
  const browser = split()
  browser.tags = { ...browser.tags, 'legan-other-address': TASK }
  put(browser, TASK, 'First', TEXT[FACTORY]!)
  browser.at(TASK).locks.held.push(OLD_TAB)
  prepare(browser)
  const [page] = await open(browser, FACTORY) as [Page]
  return { browser, page, frames: () => page.frames.filter(frame => frame.origin === TASK).length }
}

for (const [name, code, count] of [['the page of this release', null, 1], ['a page that does not keep them apart', KEPT_WITH_ONE_MEMORY, 2]] as const) {
  test(`text typed on in an old tab after the handover stays through a logout that is called off, with ${name}`, async () => {
    const { browser, page, frames } = await besideAnOldTab(browser => { if (code) browser.keptCode = code })
    assert.equal(page.shows('First'), true)
    put(browser, TASK, 'First and more', TEXT[FACTORY]!)
    void page.logOut()
    await browser.clock.run(1500)
    assert.equal(page.leaving?.state, 'asking')
    page.stay()
    await browser.clock.run(1000)
    browser.at(TASK).locks.held = browser.at(TASK).locks.held.filter(lock => lock !== OLD_TAB)
    await browser.clock.run(10_000)
    assert.deepEqual([textsAt(browser, TASK), frames()], [{ [TEXT[FACTORY]!]: 'First and more' }, count])
  })

  test(`text the handover took leaves the old address once the old tab is closed, also after a logout that is called off, with ${name}`, async () => {
    const { browser, page } = await besideAnOldTab(browser => { if (code) browser.keptCode = code })
    void page.logOut()
    await browser.clock.run(1500)
    page.stay()
    await browser.clock.run(1000)
    browser.at(TASK).locks.held = browser.at(TASK).locks.held.filter(lock => lock !== OLD_TAB)
    await browser.clock.run(10_000)
    assert.deepEqual([page.shows('First'), JSON.stringify(textsAt(browser, TASK) ?? {})], [true, '{}'])
  })
}

test('a logout while the handover still waits at the other address takes no longer than with a frame of its own', async () => {
  const took = async (code: string | null) => {
    const { browser, page, frames } = await besideAnOldTab(browser => { if (code) browser.keptCode = code })
    const from = browser.clock.now
    void page.logOut()
    await browser.clock.run(5000, () => page.leaving?.state === 'asking')
    const asked = browser.clock.now - from
    page.lose()
    await browser.clock.run(9000, () => page.path !== null)
    return { ms: [asked, browser.clock.now - from], path: page.path, frames: frames() }
  }
  const [one, two] = [await took(null), await took(KEPT_WITH_ONE_MEMORY)]
  assert.deepEqual([one.path, one.frames, two.frames], ['/logout', 1, 2])
  assert.ok(one.ms.every((ms, i) => ms <= two.ms[i]!), `${one.ms} and ${two.ms}`)
})

test('a frame that did not load at the start is loaded again by a logout, which names the text there and deletes nothing without a yes', async () => {
  const { browser, page, frames } = await besideAnOldTab(browser => { browser.blocked = TASK })
  assert.deepEqual([page.shows('First'), frames()], [false, 0])
  browser.blocked = false
  void page.logOut()
  await browser.clock.run(1500)
  assert.deepEqual([page.leaving?.state, named(page)?.length, frames()], ['asking', 1, 1])
  page.stay()
  await browser.clock.run(10_000)
  assert.equal(textsAt(browser, TASK)?.[TEXT[FACTORY]!], 'First')
})

test('text typed on in an old tab stays when Log out is pressed before the handover has confirmed the text it took', async () => {
  let early = 0
  for (const typedAt of [0, 100, 300]) for (const pressedAfter of [0, 50, 200, 600]) {
    const browser = split()
    browser.tags = { ...browser.tags, 'legan-other-address': TASK }
    put(browser, TASK, 'First', TEXT[FACTORY]!)
    browser.at(TASK).locks.held.push(OLD_TAB)
    const page = await browser.open(FACTORY)
    await browser.clock.run(4000, () => page.started)
    assert.equal(page.shows('First'), true)
    await browser.clock.run(typedAt)
    put(browser, TASK, 'First and more', TEXT[FACTORY]!)
    await browser.clock.run(pressedAfter)
    if (typedAt + pressedAfter < 400) early++
    void page.logOut()
    await browser.clock.run(2500)
    assert.equal(page.leaving?.state, 'asking')
    page.stay()
    await browser.clock.run(1000)
    browser.at(TASK).locks.held = browser.at(TASK).locks.held.filter(lock => lock !== OLD_TAB)
    await browser.clock.run(10_000)
    assert.equal(textsAt(browser, TASK)?.[TEXT[FACTORY]!], 'First and more', `typed after ${typedAt} ms, pressed ${pressedAfter} ms later`)
  }
  assert.ok(early > 5)
})
