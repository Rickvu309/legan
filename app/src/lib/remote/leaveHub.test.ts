import assert from 'node:assert/strict'
import { test } from 'node:test'
import { printOf } from './stored.ts'
import { Browser } from './testing/browser.test.ts'
import { NAMES } from './owners.ts'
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
  const app = (origin: string) => ({ [FACTORY]: 'the Factory', [ROUTER]: 'Router' }[origin] ?? NAMES['task'])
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
  assert.deepEqual([page.path, page.behind, browser.sessionsEnded, placesOf(list).flatMap(origin => browser.left(origin)), browser.at(SITE).storage.has(CHOICE)], ['/login?here', false, 1, [], false])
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
  assert.deepEqual([asked, page.behind, page.path, tabs.map(tab => tab.path), browser.sessionsEnded, [TASK, FACTORY].flatMap(origin => browser.left(origin))], [false, false, '/login?here', ['/login', '/login'], 1, []])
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
  assert.deepEqual(named(page), [`session:just-typed in ${NAMES['task']}`])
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

for (const [name, blocked, asks] of [['one app', FACTORY, [`work in ${NAMES['task']}`]], ['every app', true, undefined]] as const) test(`${name} not answering never holds the logout on the choose page: what is known is asked about, and text there stays on the device`, async () => {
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
  assert.deepEqual([page.path, page.behind, browser.sessionsEnded, page.failures], ['/login?here', true, 1, 0])
  assert.match(browser.texts(FACTORY), /Not reached/)
  assert.equal(/Unsent/.test(browser.texts(TASK)), !asks)
})

const draft = (id: string, text: string) => ({ [KEY]: JSON.stringify({ composerDrafts: { [id]: text } }) })
const own = (slice: string, id: string, saved: object) => ({ [`legan.drafts.one.acct_1.${slice}.${id}`]: JSON.stringify(saved) })
const change = (more: object = {}) => ({ id: 'c-1', turn: 1, at: 1, op: 'patch', collection: 'issues', record: 'ENG-1', data: { status: 'done' }, from: { status: 'todo' }, ...more })
const changed = (more: object = {}, format = 1) => ({ 'legan.drafts.changes.acct_1.7': JSON.stringify({ format, changes: [change(more)] }) })
const issue = { title: 'Cups', description: '', links: [], subs: [] }
const kept = { baseRev: 1, content: { body: ['Ask'] } }
const older = JSON.stringify({ composerDrafts: { work: 'Ask' } })
const files = (state: string) => JSON.stringify([{ name: 'a.pdf', state }])

const NAMED: Record<string, [stored: Record<string, string>, named: string[]]> = {
  'a comment': [draft('comment:ENG-1', 'Ask'), ['unsent comment:ENG-1']],
  'a comment under its own key': [own('composerDrafts', 'comment:ENG-1', { composerDrafts: { 'comment:ENG-1': 'Ask' } }), ['unsent comment:ENG-1']],
  'text of a kind that came later': [draft('someday:x', 'Ask'), ['unsent someday:x']],
  'a new issue': [{ [KEY]: JSON.stringify({ issueDrafts: { eng: issue } }) }, ['started eng']],
  'a new issue under its own key': [own('issueDrafts', 'eng', { issueDrafts: { eng: issue } }), ['started eng']],
  'a new Factory item': [draft('factory:new:requirement:p', '{"title":"Cups"}'), ['started factory:new:requirement:p']],
  'a Factory edit': [draft('factory:edit:workOrders:w-1', '{"title":"Cups"}'), ['unsent factory:edit:workOrders:w-1']],
  'a chat that never started': [draft('start:r-1', '{"text":"Ask"}'), ['messages r-1']],
  'a reply that was not sent': [draft('session:s-1:unsent', '{"text":"Ask"}'), ['messages s-1']],
  'an attached file': [draft('session:s-1:files:unsent', files('ready')), ['unsent session:s-1']],
  'a file that could not be read in': [draft('session:s-1:files:unsent', files('failed')), ['other session:s-1:files:unsent']],
  'extras of a message': [draft('session:s-1:extras:unsent', '{"skill":"x"}'), ['unsent session:s-1']],
  'an attached source': [draft('session:s-1:sources', '["d-1"]'), ['unsent session:s-1']],
  'a stop that was not sent': [draft('session:s-1:stop:unsent', '["r-1"]'), ['stops s-1']],
  'a document': [{ 'legan.drafts.documents.acct_1': JSON.stringify({ d: kept }) }, ['documents d']],
  'a document of one tab': [{ 'legan.drafts.documents.acct_1.7': JSON.stringify({ d: kept }) }, ['documents d']],
  'a version set aside': [{ 'legan.drafts.documents.acct_1.7': JSON.stringify({ 'd\n2': kept }) }, ['documents d']],
  'a change with words': [changed({ data: { title: 'New cups' } }), ['issues ENG-1']],
  'a change without words': [changed(), ['issues ENG-1']],
  'a change to a record without a name': [changed({ collection: 'comments', record: 'm-1' }), ['comments m-1']],
  'a change that others follow': [changed({ follow: [change({ id: 'c-2' })] }), ['issues ENG-1']],
}

const KEPT: Record<string, Record<string, string>> = {
  'text that is not JSON': { [KEY]: 'Ask' },
  'a list of drafts of an unknown kind': { [KEY]: JSON.stringify({ sheetDrafts: { a: 'Ask' } }) },
  'a new issue that lacks fields': { [KEY]: JSON.stringify({ issueDrafts: { eng: { words: 'Ask' } } }) },
  'a draft that is not text': { [KEY]: JSON.stringify({ composerDrafts: { work: { words: 'Ask' } } }) },
  'files that cannot be read': draft('session:s-1:files:unsent', '[{'),
  'an own key of an unknown kind': own('sheetDrafts', 'a', { sheetDrafts: { a: 'Ask' } }),
  'an own key that is not JSON': { 'legan.drafts.one.acct_1.composerDrafts.work': 'Ask' },
  'an own key with more in it': own('composerDrafts', 'work', { composerDrafts: {}, sheet: 'Ask' }),
  'documents that are not JSON': { 'legan.drafts.documents.acct_1.7': 'Ask' },
  'a document in an unknown form': { 'legan.drafts.documents.acct_1': JSON.stringify({ d: 'Ask' }) },
  'changes in a later format': changed({}, 2),
  'changes that are not JSON': { 'legan.drafts.changes.acct_1.7': 'Ask' },
  'a change of an unknown kind': changed({ op: 'move' }),
  'a change without an id': changed({ id: undefined }),
  'a store that came later': { 'legan.drafts.sheets.acct_1.7': JSON.stringify({ a: 'Ask' }) },
}

const EMPTY: Record<string, Record<string, string>> = {
  'a blank draft': draft('work', '  '),
  'an empty list of files': draft('session:s-1:files:unsent', '[]'),
  'an empty list of stops': draft('session:s-1:stop:unsent', '[]'),
}

const itemsAsked = (page: Page) => page.leaving?.left.map(({ collection, id }) => `${collection} ${id}`)
const storedAt = (browser: Browser, origin: string) => Object.fromEntries([...browser.at(origin).storage].filter(([key]) => key.startsWith('legan.drafts.')))

async function leaveWith(origin: string, stored: Record<string, string>) {
  const browser = new Browser()
  for (const [key, text] of Object.entries(stored)) browser.at(origin).storage.set(key, text)
  const page = await hub(browser)
  void press(browser, page)
  await browser.clock.run(3000, () => page.leaving?.state === 'asking' || page.closed)
  return { browser, page }
}

for (const [place, origin] of Object.entries({ 'legan.app': SITE, Task: TASK, 'the Factory': FACTORY })) {
  for (const [name, [stored, asked]] of Object.entries(NAMED)) test(`${name} at ${place} is in the question, stays with "Stay logged in" and goes only after the yes`, async () => {
    const { browser, page } = await leaveWith(origin, stored)
    assert.deepEqual([page.leaving?.state, itemsAsked(page), storedAt(browser, origin)], ['asking', asked, stored])
    page.stay()
    await browser.clock.run(3000)
    assert.deepEqual([page.closed, browser.sessionsEnded, storedAt(browser, origin)], [false, 0, stored])
    void press(browser, page)
    await browser.clock.run(3000)
    page.lose()
    await browser.clock.run(5000)
    assert.deepEqual([page.path, page.behind, browser.sessionsEnded, storedAt(browser, origin)], ['/login?here', false, 1, {}])
  })
  for (const [name, stored] of Object.entries(KEPT)) test(`${name} at ${place} stays as it is, and the person is logged out and told that something may be left`, async () => {
    const { browser, page } = await leaveWith(origin, stored)
    await browser.clock.run(5000)
    assert.deepEqual([page.path, page.behind, browser.sessionsEnded, storedAt(browser, origin)], ['/login?here', true, 1, stored])
  })
  for (const [name, stored] of Object.entries(EMPTY)) test(`${name} at ${place} holds nothing, so nothing is asked or said`, async () => {
    const { browser, page } = await leaveWith(origin, stored)
    await browser.clock.run(5000)
    assert.deepEqual([page.path, page.behind, browser.sessionsEnded], ['/login?here', false, 1])
  })
  test(`at ${place} the yes takes what was named and leaves what could not be read beside it`, async () => {
    const [good, bad] = [change(), change({ id: 'c-2', op: 'move' })]
    const { browser, page } = await leaveWith(origin, { 'legan.drafts.changes.acct_1.7': JSON.stringify({ format: 1, changes: [good, bad] }) })
    assert.deepEqual(itemsAsked(page), ['issues ENG-1'])
    page.lose()
    await browser.clock.run(5000)
    assert.deepEqual([page.path, page.behind, storedAt(browser, origin)], ['/login?here', true, { 'legan.drafts.changes.acct_1.7': JSON.stringify({ format: 1, changes: [bad] }) }])
  })
  test(`text that came to ${place} after the question was asked does not go with the yes`, async () => {
    const { browser, page } = await leaveWith(origin, draft('work', 'Ask'))
    const late = own('composerDrafts', 'comment:ENG-1', { composerDrafts: { 'comment:ENG-1': 'Later' } })
    for (const [key, text] of Object.entries(late)) browser.at(origin).storage.set(key, text)
    page.lose()
    await browser.clock.run(9000)
    if (page.closed) assert.deepEqual([page.path, page.behind], ['/login?here', true])
    else assert.deepEqual([page.leaving?.state, itemsAsked(page)], ['asking', ['unsent comment:ENG-1']])
    assert.equal(page.closed, origin === SITE)
    assert.match(browser.texts(origin), /Later/)
  })
}

test('text at legan.app that changed after it was named stays', async () => {
  const { browser, page } = await leaveWith(SITE, draft('work', 'Ask'))
  browser.at(SITE).storage.set(KEY, draft('work', 'Ask again')[KEY]!)
  page.lose()
  await browser.clock.run(9000)
  assert.deepEqual([page.path, page.behind, storedAt(browser, SITE)], ['/login?here', true, draft('work', 'Ask again')])
})

test('when the browser refuses to change what it keeps, the logout still ends at the login page, which says that something may be left', async () => {
  const stored = { [KEY]: JSON.stringify({ composerDrafts: { work: 'Ask', other: 'Tell' }, later: { work: 'Later' } }), [CHOICE]: 'x' }
  const { browser, page } = await leaveWith(SITE, stored)
  assert.equal(page.leaving?.state, 'asking')
  const { storage } = browser.at(SITE)
  const refuse = () => { throw new DOMException('Refused', 'QuotaExceededError') }
  Object.assign(storage, { set: refuse, delete: refuse })
  page.lose()
  await browser.clock.run(9000)
  assert.deepEqual([page.path, page.behind, browser.sessionsEnded, page.failures], ['/login?here', true, 1, 0])
})

test('a draft that was sent since the older copy was written is not asked about, and both copies go', async () => {
  const { browser, page } = await leaveWith(SITE, { [KEY]: older, ...own('composerDrafts', 'work', { over: printOf('Ask') }) })
  await browser.clock.run(5000)
  assert.deepEqual([page.path, page.behind, storedAt(browser, SITE)], ['/login?here', false, {}])
})

test('text of another account at legan.app and at an app is neither named nor touched', async () => {
  const browser = new Browser()
  const theirs = { 'legan.drafts.acct_2': JSON.stringify({ composerDrafts: { work: 'Theirs' } }) }
  for (const origin of [SITE, TASK]) for (const [key, text] of Object.entries(theirs)) browser.at(origin).storage.set(key, text)
  const page = await hub(browser)
  void press(browser, page)
  await browser.clock.run(6000)
  assert.deepEqual([page.path, page.behind, storedAt(browser, SITE), storedAt(browser, TASK)], ['/login?here', false, theirs, theirs])
})

const signOuts = (browser: Browser) => browser.sessionsEnded + browser.endedNew.length

test('when someone else signed in since the choose page was loaded, Log out asks nothing, signs nobody out, deletes nothing and loads the page again', async () => {
  const browser = new Browser()
  for (const origin of [SITE, TASK]) put(browser, origin, { work: 'Unsent' })
  const page = await hub(browser)
  const before = [SITE, TASK].map(origin => storedAt(browser, origin))
  browser.signInAgain('acct_2')
  let asked = false
  void page.logOut()
  await browser.clock.run(6000, () => { asked ||= page.leaving?.state === 'asking'; return false })
  assert.deepEqual([asked, page.path, signOuts(browser), browser.over, [SITE, TASK].map(origin => storedAt(browser, origin))], [false, 'again', 0, false, before])
})

test('when the sign-in is already over at the press, Log out asks nothing, deletes nothing, and the login page says that something may be left', async () => {
  const browser = new Browser()
  put(browser, TASK, { work: 'Unsent' })
  const page = await hub(browser)
  const before = [SITE, TASK].map(origin => storedAt(browser, origin))
  browser.over = true
  let asked = false
  void page.logOut()
  await browser.clock.run(6000, () => { asked ||= page.leaving?.state === 'asking'; return false })
  assert.deepEqual([asked, page.path, page.behind, signOuts(browser), [SITE, TASK].map(origin => storedAt(browser, origin))], [false, 'again', true, 0, before])
})

test('when someone else signs in while the question is open, the yes signs nobody out and deletes nothing', async () => {
  const browser = new Browser()
  for (const origin of [SITE, TASK]) put(browser, origin, { work: 'Unsent' })
  const page = await hub(browser)
  const before = [SITE, TASK].map(origin => storedAt(browser, origin))
  void press(browser, page)
  await browser.clock.run(3000)
  assert.equal(page.leaving?.state, 'asking')
  browser.signInAgain('acct_2')
  page.lose()
  await browser.clock.run(9000)
  assert.deepEqual([page.path, signOuts(browser), browser.over, [SITE, TASK].map(origin => storedAt(browser, origin)), browser.at(TASK).storage.has('legan.left.acct_1')], ['again', 0, false, before, false])
})

test('what cannot be read at an app stays also when a tab is open there, and what the tab holds goes with the yes', async () => {
  const browser = new Browser()
  browser.tags = tagsOf(TODAY)
  const later = 'legan.drafts.documents.acct_1.closed'
  const tab = await browser.open(TASK)
  await browser.clock.run(4000)
  browser.at(TASK).storage.set(later, 'Ask')
  const page = await hub(browser)
  tab.type('message', 'just-typed')
  void press(browser, page)
  await browser.clock.run(3000)
  assert.deepEqual(named(page), [`session:just-typed in ${NAMES['task']}`])
  page.lose()
  await browser.clock.run(9000)
  assert.deepEqual([page.path, page.behind, tab.path?.split('?')[0], Object.keys(storedAt(browser, TASK))], ['/login?here', true, '/login', [later]])
})

test('an app that goes silent after the question never holds the logout: its text stays and the person is told', async () => {
  const browser = new Browser()
  for (const origin of [TASK, FACTORY]) put(browser, origin, { work: 'Unsent' })
  const page = await hub(browser)
  void press(browser, page)
  await browser.clock.run(3000)
  assert.equal(page.leaving?.state, 'asking')
  page.frames.find(({ origin }) => origin === FACTORY)!.freeze(true)
  page.lose()
  await browser.clock.run(9000)
  assert.deepEqual([page.path, page.behind, browser.sessionsEnded, storedAt(browser, TASK)], ['/login?here', true, 1, {}])
  assert.match(browser.texts(FACTORY), /Unsent/)
})

test('the question gets the names of the records from the server, and is asked without them when they do not come', async () => {
  for (const slow of [false, true]) {
    const browser = new Browser()
    browser.net = path => (slow && path === '/sync/snapshot' ? { before: 30_000 } : null)
    browser.at(TASK).storage.set('legan.drafts.documents.acct_1', JSON.stringify({ d: kept }))
    const page = await hub(browser)
    void press(browser, page)
    await browser.clock.run(3000)
    assert.deepEqual([page.leaving?.state, page.records['documents']?.map(({ title }) => title)], ['asking', slow ? undefined : ['Plan', 'Deck']])
  }
})
