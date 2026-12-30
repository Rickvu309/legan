import assert from 'node:assert/strict'
import { test } from 'node:test'
import { printOf } from './stored.ts'
import { Browser, KEPT_WITH_ONE_MEMORY } from './testing/browser.test.ts'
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
const edit = (from: object, to: object, kind = 'comment') => ({ op: 'put', collection: 'activity', data: { value: [{ id: 'm-1', kind }] }, from: {}, ask: 'refused', changed: [{ id: 'm-1', from: { id: 'm-1', ...from }, to: { id: 'm-1', ...to } }] })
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
  'an edited comment': [changed(edit({ text: 'Asked' }, { text: 'Ask' })), ['comments ENG-1']],
  'a reply to a comment': [changed(edit({ replies: [] }, { replies: [{ id: 'r-1', kind: 'reply', who: 'me', text: 'Ask' }] })), ['comments ENG-1']],
  'a reaction': [changed(edit({ reactions: { '👍': [] } }, { reactions: { '👍': ['me'] } }, 'reaction')), ['reactions ENG-1']],
  'a change that others follow': [changed({ follow: [change({ id: 'c-2' })] }), ['issues ENG-1']],
}

const UNREAD: Record<string, Record<string, string>> = {
  'text that is not JSON': { [KEY]: 'Ask' },
  'a list of drafts of an unknown kind': { [KEY]: JSON.stringify({ sheetDrafts: { a: 'Ask' } }) },
  'a new issue that lacks fields': { [KEY]: JSON.stringify({ issueDrafts: { eng: { words: 'Ask' } } }) },
  'a draft that is not text': { [KEY]: JSON.stringify({ composerDrafts: { work: { words: 'Ask' } } }) },
  'files that cannot be read': draft('session:s-1:files:unsent', '[{'),
  'an own key of an unknown kind': own('sheetDrafts', 'a', { sheetDrafts: { a: 'Ask' } }),
  'an own key that is not JSON': { 'legan.drafts.one.acct_1.composerDrafts.work': 'Ask' },
  'an own key with more in it': own('composerDrafts', 'work', { composerDrafts: {}, sheet: 'Ask' }),
  'a draft in an own key with more in it': own('composerDrafts', 'work', { composerDrafts: { work: 'Words' }, sheet: 'Ask' }),
  'an own key without a list': own('composerDrafts', 'work', { composerDrafts: 'Ask' }),
  'text put aside': { 'legan.drafts.one.acct_1.aside.3.1.2.composerDrafts.work': JSON.stringify({ composerDrafts: { work: 'Ask' } }) },
  'documents that are not JSON': { 'legan.drafts.documents.acct_1.7': 'Ask' },
  'a document in an unknown form': { 'legan.drafts.documents.acct_1': JSON.stringify({ d: 'Ask' }) },
  'changes in a later format': changed({}, 2),
  'changes that are not JSON': { 'legan.drafts.changes.acct_1.7': 'Ask' },
  'a change of an unknown kind': changed({ op: 'move' }),
  'a change with a field of a later version': changed({ sheet: 'Ask' }),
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
  for (const [name, stored] of Object.entries(UNREAD)) {
    test(`${name} at ${place} is in the question as a change without a name, stays with "Stay logged in" and goes only after the yes`, async () => {
      const { browser, page } = await leaveWith(origin, stored)
      assert.deepEqual([page.leaving?.state, page.leaving?.left.map(({ collection }) => collection), storedAt(browser, origin)], ['asking', ['other'], stored])
      page.stay()
      await browser.clock.run(3000)
      assert.deepEqual([page.closed, browser.sessionsEnded, storedAt(browser, origin)], [false, 0, stored])
      void press(browser, page)
      await browser.clock.run(3000)
      page.lose()
      await browser.clock.run(5000)
      assert.deepEqual([page.path, page.behind, browser.sessionsEnded, storedAt(browser, origin)], ['/login?here', false, 1, {}])
    })
    test(`${name} at ${place} that changed after the question does not go with that yes`, async () => {
      const { browser, page } = await leaveWith(origin, stored)
      const [key, text] = Object.entries(stored)[0]!
      const later = text.replace('Ask', 'Ask again').replace('"done"', '"todo"').replace('"[{"', '"[{ "')
      assert.notEqual(later, text)
      browser.at(origin).storage.set(key, later)
      page.lose()
      await browser.clock.run(9000)
      if (page.closed) assert.deepEqual([page.path, page.behind], ['/login?here', true])
      else assert.deepEqual([page.leaving?.state, page.leaving?.left.map(({ collection }) => collection)], ['asking', ['other']])
      assert.deepEqual(storedAt(browser, origin), { [key]: later })
    })
  }
  for (const [name, stored] of Object.entries(EMPTY)) test(`${name} at ${place} holds nothing, so nothing is asked or said`, async () => {
    const { browser, page } = await leaveWith(origin, stored)
    await browser.clock.run(5000)
    assert.deepEqual([page.path, page.behind, browser.sessionsEnded], ['/login?here', false, 1])
  })
  test(`at ${place} the yes takes what was named and what could not be read beside it, for both were in the question`, async () => {
    const [good, bad] = [change(), change({ id: 'c-2', op: 'move' })]
    const { browser, page } = await leaveWith(origin, { 'legan.drafts.changes.acct_1.7': JSON.stringify({ format: 1, changes: [good, bad] }) })
    assert.deepEqual(page.leaving?.left.map(({ collection }) => collection).sort(), ['issues', 'other'])
    page.lose()
    await browser.clock.run(5000)
    assert.deepEqual([page.path, page.behind, storedAt(browser, origin)], ['/login?here', false, {}])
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

test('what cannot be read at an app is in the question also when a tab is open there, and goes with the yes like what the tab holds', async () => {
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
  assert.deepEqual(page.leaving?.left.map(({ collection }) => collection).sort(), ['other', 'unsent'])
  page.lose()
  await browser.clock.run(9000)
  assert.deepEqual([page.path, page.behind, tab.path?.split('?')[0], Object.keys(storedAt(browser, TASK))], ['/login?here', false, '/login', []])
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

const THEIRS: Record<string, string> = {
  'legan.drafts.acct_10': 'Theirs',
  'legan.drafts.sheets.acct_10.7': 'Theirs',
  'legan.drafts.changes.acct_10.7': 'Theirs',
  'legan.drafts.documents.acct_10': 'Theirs',
  'legan.drafts.one.acct_10.composerDrafts.work': 'Theirs',
  'legan.drafts.one.acct_2.composerDrafts.comment:x.acct_1.y': 'Theirs',
}
const NOBODYS: Record<string, string> = { 'legan.drafts.sheets': 'Kept', 'legan.drafts.back': '["r-1"]', 'legan.theme': 'dark', 'legan.factory.last': 'p', 'legan.sidebar.teams': '{}' }

for (const place of ['the page where you choose', 'Task', 'the Factory'] as const) for (const [where, origin] of Object.entries({ Task: TASK, 'the Factory': FACTORY })) {
  test(`logging out at ${place} counts and clears text of a later version at ${where}, and leaves another account, keys without an account and small choices`, async () => {
    const browser = new Browser()
    const mine = UNREAD['a store that came later']!
    const here = { ...THEIRS, ...(place === 'the page where you choose' ? NOBODYS : { ...NOBODYS, 'legan.drafts.back': '' }) }
    for (const [key, text] of Object.entries({ ...here, ...mine })) browser.at(origin).storage.set(key, text)
    browser.tags = place === 'the page where you choose' ? tagsOf(TODAY) : { ...tagsOf(TODAY), 'legan-other-address': place === 'Task' ? SITE : `${SITE} ${TASK}` }
    const page = place === 'the page where you choose' ? await hub(browser) : await browser.open(place === 'Task' ? TASK : FACTORY)
    await browser.clock.run(4000)
    void press(browser, page)
    await browser.clock.run(3000)
    assert.deepEqual([page.leaving?.state, page.leaving?.left.map(({ collection }) => collection)], ['asking', ['other']])
    page.lose()
    await browser.clock.run(9000)
    const left = Object.fromEntries([...browser.at(origin).storage].filter(([key]) => !key.startsWith('legan.left.')))
    assert.deepEqual([page.closed, browser.sessionsEnded], [true, 1])
    const expected = place === where ? { ...here, 'legan.person': 'acct_1' } : here
    assert.deepEqual({ ...left, 'legan.drafts.back': here['legan.drafts.back'] }, expected)
  })
}

for (const [place, origin] of Object.entries({ 'legan.app': SITE, Task: TASK, 'the Factory': FACTORY })) for (const [name, key, told] of [
  ['with this account elsewhere in its key', 'legan.drafts.sheets.v2.acct_1.7', true],
  ['with another account in its key', 'legan.drafts.sheets.v2.acct_10.7', false],
] as const) test(`a store of a later version at ${place} ${name} stays without a question${told ? ', and the login page says that something may be left' : ' or a word'}`, async () => {
  const { browser, page } = await leaveWith(origin, { [key]: 'Ask' })
  await browser.clock.run(5000)
  assert.deepEqual([page.path, page.behind, browser.sessionsEnded, storedAt(browser, origin)], ['/login?here', told, 1, { [key]: 'Ask' }])
})

for (const origin of [SITE, TASK]) test(`Choose asks again when a listed draft at ${origin} changes`, async () => {
  const browser = new Browser()
  browser.opening = 'opening'
  put(browser, origin, { work: 'First' })
  const page = await hub(browser)
  void page.logOut()
  await browser.clock.run(3000)
  assert.equal(page.leaving?.state, 'asking')
  put(browser, origin, { work: 'Second' })
  page.lose()
  await browser.clock.run(3000)
  assert.deepEqual([browser.sessionsEnded, page.leaving?.changed], [0, true])
  page.lose()
  await browser.clock.run(5000)
  assert.deepEqual([browser.sessionsEnded, browser.left(origin)], [1, []])
})

test('Choose keeps text at an earlier address that has no matching list', async () => {
  const browser = new Browser()
  browser.opening = 'opening'
  browser.keptCode = KEPT_WITH_ONE_MEMORY
  put(browser, TASK, { work: 'Keep this' })
  const page = await hub(browser)
  void page.logOut()
  await browser.clock.run(3000)
  assert.equal(page.leaving?.state, 'asking')
  page.lose()
  await browser.clock.run(5000)
  assert.deepEqual([browser.sessionsEnded, page.behind, browser.at(TASK).storage.has(KEY)], [1, true, true])
})

for (const next of ['ended', 'returned', 'refused'] as const) test(`Choose settles the logout after OK when ${next === 'ended' ? 'the login has ended' : next === 'returned' ? 'the login is still open' : 'the server refuses the logout'}`, async () => {
  const browser = new Browser()
  browser.opening = 'first'
  put(browser, SITE, { work: 'Local' })
  put(browser, TASK, { work: 'Other' })
  const page = await hub(browser)
  browser.net = path => path === '/auth/sign-out' ? { fail: next === 'ended' ? 'answer lost' : 'cut' } : null
  void page.logOut()
  await browser.clock.run(3000)
  page.lose()
  await browser.clock.run(12000)
  const recorded = () => [...browser.at(SITE).storage.keys()].some(key => key.startsWith('legan.exit.'))
  assert.deepEqual([page.leaving?.state, page.leaving?.pending, recorded()], ['offline', true, true])
  page.stay()
  await browser.clock.run(100)
  assert.equal(recorded(), true)
  if (next === 'refused') {
    browser.net = path => path === '/auth/sign-out' ? { fail: 'refused' } : null
    void page.logOut()
    await browser.clock.run(3000)
    assert.equal(recorded(), false)
    page.lose()
    await browser.clock.run(3000)
    assert.equal(page.failures, 1)
  }
  await browser.signInPage()
  await browser.clock.run(2000)
  assert.equal(recorded(), false)
  browser.over = true
  await browser.signInPage()
  await browser.clock.run(2000)
  assert.deepEqual([browser.at(SITE).storage.has(KEY), browser.at(TASK).storage.has(KEY)], [next !== 'ended', true])
})
