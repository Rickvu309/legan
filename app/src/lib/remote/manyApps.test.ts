import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { readDrafts } from './drafts.ts'
import { NAMES } from './owners.ts'
import type { DraftStorage } from './drafts.ts'
import { Browser, owning } from './testing/browser.test.ts'
import type { Page } from './testing/browser.test.ts'
import type { AppState } from '../store.ts'

const freshBrowser = () => new Browser(undefined, { readOnce: true })
const at = (name: string) => `https://${name}.legan.test`
const SITE = 'https://legan.test'
const [TASK, FACTORY, ROUTER, BOT, OFFICE] = [at('task'), at('factory'), at('router'), at('bot'), at('office')]
const KEY = 'legan.drafts.acct_1'
const FACTORY_WORDS: [string, string[]] = ['factory', ['factory', 'factory-chat', 'attempt']]

type Apps = Record<string, string>
type List = { apps: Apps; old: string[]; ready?: string[] }
const TWO: Apps = { task: TASK, factory: FACTORY }
const FOUR: Apps = { ...TWO, router: ROUTER, bot: BOT }
const LISTS: Record<string, List> = {
  'as today': { apps: TWO, old: [] },
  'office. is on': { apps: { ...TWO, task: OFFICE }, old: [TASK] },
  'office. is taken back': { apps: TWO, old: [OFFICE] },
  'a third app is open': { apps: { ...TWO, router: ROUTER }, old: [] },
  'four apps are open': { apps: FOUR, old: [] },
  'four apps and office. are open': { apps: { ...FOUR, task: OFFICE }, old: [TASK] },
  'two addresses are ready': { apps: { ...TWO, task: OFFICE }, old: [TASK], ready: [ROUTER, BOT] },
  'a third app is open and one is ready': { apps: { ...TWO, router: ROUTER }, old: [], ready: [BOT] },
}

const nameOf = (list: List) => createHash('sha256').update(JSON.stringify(list)).digest('hex').slice(0, 16)

function tagsAt(here: string, list: List): Record<string, string> {
  const { apps, old, ready = [] } = list
  const texts = [SITE, apps['task']!, ...old].filter(origin => origin !== here)
  return { 'legan-places': Object.entries(apps).map(([key, origin]) => `${key}=${origin}`).join(' '), 'legan-other-address': texts.join(' '), 'legan-late-address': ready.join(' '), 'legan-kept': nameOf(list) }
}

async function open(browser: Browser, origin: string, list: List = { apps: FOUR, old: [] }): Promise<Page> {
  browser.tags = tagsAt(origin, list)
  const page = await browser.open(origin)
  await browser.clock.run(4000)
  assert.ok(page.started, origin)
  return page
}

const put = (browser: Browser, origin: string, texts: Record<string, string>) => browser.at(origin).storage.set(KEY, JSON.stringify({ composerDrafts: texts }))
const deviceOf = (box: Map<string, string>): DraftStorage => ({ length: box.size, key: i => [...box.keys()][i] ?? null, getItem: key => box.get(key) ?? null, setItem: (key, text) => void box.set(key, text), removeItem: key => void box.delete(key) })
const textsAt = (browser: Browser, origin: string) => readDrafts(deviceOf(browser.at(origin).storage), 'acct_1').composerDrafts
const named = (page: Page) => page.leaving?.left.map(({ id, where }) => `${id} ${where ?? 'here'}`).sort()
const keyAt = (origin: string) => `session:${new URL(origin).host.split('.')[0]}`
const everywhere = ({ apps, old, ready = [] }: List) => [SITE, ...Object.values(apps), ...old, ...ready]

for (const [name, list] of Object.entries(LISTS)) for (const [app, here] of Object.entries(list.apps)) {
  test(`${name}: a logout at ${app} takes every open tab along, and names, keeps or deletes the text of every address`, async () => {
    const browser = freshBrowser()
    const others = everywhere(list).filter(origin => origin !== here)
    const pages: Page[] = []
    for (const [key, origin] of Object.entries(list.apps)) if (key !== app) pages.push(await open(browser, origin, list))
    const page = await open(browser, here, list)
    for (const origin of others) put(browser, origin, { [keyAt(origin)]: 'Unsent' })
    const wanted = others.map(origin => {
      const owner = Object.entries(list.apps).find(([, one]) => one === origin)?.[0] ?? 'task'
      return `${keyAt(origin)} ${owner === app ? 'here' : NAMES[owner]}`
    }).sort()
    for (const answer of ['stay', 'lose'] as const) {
      const done = page.logOut()
      await browser.clock.run(2500)
      assert.deepEqual([page.leaving?.state, named(page)], ['asking', wanted], answer)
      page[answer]()
      await browser.clock.run(4000)
      assert.equal(await done, answer === 'lose')
      if (answer === 'lose') break
      for (const origin of others) assert.ok([origin, here].some(one => keyAt(origin) in (textsAt(browser, one) ?? {})), origin)
      assert.ok([page, ...pages].every(one => !one.closed && !one.leaving))
    }
    assert.deepEqual([page.path, pages.map(one => one.path?.split('?')[0]), browser.sessionsEnded], ['/logout', pages.map(() => '/login'), 1])
    for (const origin of [here, ...others]) {
            assert.deepEqual(textsAt(browser, origin) ?? {}, {}, origin)
      assert.deepEqual(browser.left(origin), [], origin)
    }
  })
}

for (const here of Object.values(FOUR)) {
  test(`a page at ${here} that closes at any moment of the logout, or is refused, costs no text at any of the four`, async () => {
    for (let ms = 0; ms <= 2600; ms += 260) for (const refused of [false, true]) {
      const browser = freshBrowser()
      const others = [SITE, ...Object.values(FOUR)].filter(origin => origin !== here)
      const beside = await open(browser, here === ROUTER ? BOT : ROUTER)
      const page = await open(browser, here)
      for (const origin of others) put(browser, origin, { [keyAt(origin)]: 'Unsent' })
      browser.net = path => (path === '/auth/sign-out' ? { before: 200, after: 200, ...(refused && { fail: 'refused' }) } : null)
      void page.logOut()
      browser.clock.at(1000, () => page.lose())
      await browser.clock.run(ms)
      page.close(ms % 520 === 0)
      await browser.clock.run(16_000)
      const label = `closed after ${ms} ms${refused ? ', refused' : ''}`
      if (browser.over && !beside.closed) {
        assert.deepEqual([beside.leaving, textsAt(browser, beside.origin)], [null, { [keyAt(beside.origin)]: 'Unsent' }], label)
        beside.type('title', 'next')
        beside.leaveField()
        await browser.clock.run(3000)
      }
      if (browser.over) assert.ok(beside.closed, label)
      else {
        assert.deepEqual([beside.closed, beside.leaving], [false, null], label)
        for (const origin of others) assert.ok([origin, here].some(one => keyAt(origin) in (textsAt(browser, one) ?? {})), `${label}: ${origin}`)
      }
    }
  })
}

const SLOW: Record<string, { after: Record<string, number>; gone: number; stays: string[] }> = {
  'answers at once': { after: {}, gone: 500, stays: [] },
  'needs 1.2 seconds to delete its copy': { after: { [FACTORY]: 1200 }, gone: 2000, stays: [] },
  'never answers': { after: { [FACTORY]: Infinity }, gone: 5500, stays: [FACTORY] },
  'is slow while another never answers': { after: { [FACTORY]: 1200, [ROUTER]: Infinity }, gone: 5500, stays: [ROUTER] },
}
for (const [name, { after, gone, stays }] of Object.entries(SLOW)) for (const from of ['an app', 'the choose page']) {
  test(`a logout from ${from} when another app ${name}: it waits for the copy, five seconds at most, and a second press does nothing`, async () => {
    const browser = freshBrowser()
    const hub = from === 'the choose page'
    browser.tags = tagsAt(hub ? SITE : TASK, { apps: FOUR, old: [] })
    const page = hub ? await browser.openHub(SITE) : await browser.open(TASK)
    await browser.clock.run(4000)
    put(browser, FACTORY, { work: 'Unsent' })
    for (const origin of [FACTORY, ROUTER]) browser.at(origin).copies.set('acct_1', { seq: 1 })
    void page.logOut()
    await browser.clock.run(3000)
    assert.equal(page.leaving?.state, 'asking')
    browser.storesAfter = after
    const pressed = browser.clock.now
    page.lose()
    while (!page.path && browser.clock.now < pressed + 9000) {
      await browser.clock.run(50)
      if (page.path || browser.clock.now < pressed + 400) continue
      assert.deepEqual([page.leaving?.state, page.leaving?.left], ['saving', []], 'it shows that it is logging out')
      void page.logOut()
      page.lose()
    }
    const took = browser.clock.now - pressed
    assert.ok(took <= gone, `it left after ${took} ms`)
    assert.deepEqual([page.path, browser.sessionsEnded, hub ? page.behind : null], [hub ? '/login?here' : '/logout', 1, hub ? stays.length > 0 : null])
    await browser.clock.run(3000)
    assert.deepEqual([FACTORY, ROUTER, BOT].filter(origin => browser.at(origin).copies.has('acct_1')), stays)
    assert.deepEqual(textsAt(browser, FACTORY) ?? {}, {})
  })
}

test('all four apps that log out at the same moment end the session once and never wait for each other', async () => {
  for (const gap of [0, 1, 7, 30, 100, 300]) {
    const browser = freshBrowser()
    const pages: Page[] = []
    for (const origin of Object.values(FOUR)) pages.push(await open(browser, origin))
    for (const page of pages) {
      if (!page.closed) void page.logOut()
      await browser.clock.run(gap)
    }
    await browser.clock.run(6000)
    assert.deepEqual([pages.map(page => page.closed), Object.values(FOUR).flatMap(origin => browser.left(origin)), browser.endedNew], [[true, true, true, true], [], []], `gap ${gap}`)
  }
})

test('sleeping tabs at every address hold a logout for about a second, however many there are', async () => {
  const took = async (apps: Apps) => {
    const browser = freshBrowser()
    for (const origin of Object.values(apps).slice(1)) (await open(browser, origin, { apps, old: [] })).freeze(true)
    const page = await open(browser, TASK, { apps, old: [] })
    const from = browser.clock.now
    void page.logOut()
    await browser.clock.run(10_000, () => page.closed)
    assert.ok(page.closed)
    return browser.clock.now - from
  }
  assert.ok(await took(FOUR) - await took(TWO) < 200)
})

const READY: List = { apps: { ...TWO, task: OFFICE }, old: [TASK], ready: [ROUTER, BOT] }
const ROUTER_OPEN: List = { apps: { ...READY.apps, router: ROUTER }, old: [TASK], ready: [BOT] }

test('an address that was open and leads to Office again: what was typed there comes to Office after its start, joins what is there, and stays there when the address opens again', async () => {
  const browser = new Browser()
  const router = await open(browser, ROUTER, ROUTER_OPEN)
  put(browser, ROUTER, { work: 'From Router', 'comment:ENG-1': 'A comment' })
  router.close()
  put(browser, OFFICE, { 'comment:ENG-2': 'In Office' })
  const office = await open(browser, OFFICE, READY)
  await browser.clock.run(4000)
  assert.deepEqual(textsAt(browser, OFFICE), { 'comment:ENG-2': 'In Office', work: 'From Router', 'comment:ENG-1': 'A comment' })
  assert.deepEqual(textsAt(browser, ROUTER) ?? {}, {})
  office.close()
  await open(browser, ROUTER, ROUTER_OPEN)
  await open(browser, OFFICE, ROUTER_OPEN)
  assert.equal([ROUTER, OFFICE].filter(origin => textsAt(browser, origin)?.['work'] === 'From Router').length, 1)
})

test('a half-written issue at an address that closed again comes along at the next start, before the page runs, and the start after that asks nobody first', async () => {
  const browser = new Browser()
  const router = await open(browser, ROUTER, ROUTER_OPEN)
  const half = { team: 'eng', title: 'Half an issue', description: '', links: [], subs: [] }
  browser.at(ROUTER).storage.set(KEY, JSON.stringify({ issueDrafts: { eng: half } }))
  router.close()
  const issues = () => readDrafts(deviceOf(browser.at(OFFICE).storage), 'acct_1').issueDrafts ?? {}
  const marks = () => [...browser.at(OFFICE).storage.keys()].filter(key => key.startsWith('legan.askFirst.'))
  ;(await open(browser, OFFICE, READY)).close()
  assert.deepEqual([issues(), marks().length], [{}, 1])
  ;(await open(browser, OFFICE, READY)).close()
  assert.deepEqual([issues(), marks()], [{ eng: half }, []])
})

const ENDS = ['while the question is on screen', 'after the yes, before the server answers', 'after the yes, and Router is loaded once more'] as const
for (const since of [READY, ROUTER_OPEN]) for (const ends of ENDS) test(`Router’s tab closes ${ends}: the session goes on, so the text typed there stays, with a tab of Office from ${since === READY ? 'before Router opened' : 'after that'}`, async () => {
  const browser = new Browser()
  const office = await open(browser, OFFICE, since)
  const router = await open(browser, ROUTER, ROUTER_OPEN)
  router.set('comment:ENG-1', 'Typed there')
  await browser.clock.run(1000)
  browser.net = path => (path === '/auth/sign-out' ? { before: 60_000 } : null)
  void router.logOut()
  await browser.clock.run(1500)
  assert.deepEqual([router.leaving?.state, router.leaving?.left.map(({ id }) => id)], ['asking', ['comment:ENG-1']])
  if (ends !== ENDS[0]) router.lose()
  await browser.clock.run(1500)
  assert.equal(browser.at(ROUTER).storage.has('legan.left.acct_1'), ends !== ENDS[0])
  router.close(false)
  if (ends === ENDS[2]) (await open(browser, ROUTER, ROUTER_OPEN)).close()
  await browser.clock.run(15_000)
  void office.logOut()
  await browser.clock.run(1500)
  assert.deepEqual([office.leaving?.state, office.leaving?.left.map(({ id }) => id)], ['asking', ['comment:ENG-1']])
  assert.deepEqual([OFFICE, ROUTER].flatMap(origin => textsAt(browser, origin)?.['comment:ENG-1'] ?? []), ['Typed there'])
})

for (const isOpen of [false, true]) test(`the mark of a logout at a ready address and at an old one, ${isOpen ? 'each with a tab open' : 'no tab open'}: ${isOpen ? 'both hold their text back' : 'the ready one gives its text to Office, the old one deletes it'}`, async () => {
  const browser = new Browser()
  if (isOpen) {
    await open(browser, TASK, { apps: TWO, old: [] })
    await open(browser, ROUTER, ROUTER_OPEN)
  }
  for (const origin of [ROUTER, TASK]) {
    put(browser, origin, { [keyAt(origin)]: 'Typed there' })
    browser.at(origin).storage.set('legan.left.acct_1', String(1_800_000_000_000))
  }
  await open(browser, OFFICE, READY)
  await browser.clock.run(4000)
  const now = [ROUTER, TASK].map(origin => [Object.keys(textsAt(browser, origin) ?? {}), browser.at(origin).storage.has('legan.left.acct_1')])
  assert.deepEqual(now, isOpen ? [[['session:router'], true], [['session:task'], true]] : [[[], false], [[], false]])
  assert.deepEqual(textsAt(browser, OFFICE) ?? {}, isOpen ? {} : { 'session:router': 'Typed there' })
})

for (const isGivenUp of [true, false]) test(`another account in Office gets no text from a ready address and deletes none, ${isGivenUp ? 'also when it was given up in a logout that did not finish' : 'when no logout was begun'}; its owner gets it at the next sign-in`, async () => {
  const browser = new Browser()
  const router = browser.at(ROUTER).storage
  const theirs = { composerDrafts: { 'comment:ENG-1': 'Typed there' }, issueDrafts: { eng: { team: 'eng', title: 'Started there', description: '', links: [], subs: [] } } }
  router.set(KEY, JSON.stringify(theirs))
  if (isGivenUp) router.set('legan.left.acct_1', String(1_800_000_000_000))
  const before = [...router]
  const isTheirs = (text: string) => /Typed there|Started there/.test(text)
  const seen = () => [SITE, OFFICE, TASK, FACTORY, BOT].flatMap(origin => [...browser.at(origin).storage.values()].filter(isTheirs))
  browser.signInAgain('acct_2')
  for (const ends of ['close', 'log out'] as const) {
    const other = await open(browser, OFFICE, READY)
    await browser.clock.run(12_000)
    let shown = 'nothing read'
    other.change(({ composerDrafts, issueDrafts }) => (shown = JSON.stringify([composerDrafts, issueDrafts]), {}))
    assert.deepEqual([shown === 'nothing read', isTheirs(shown)], [false, false])
    assert.deepEqual([[...router], seen()], [before, []], ends)
    if (ends === 'close') {
      other.close()
      continue
    }
    other.set('comment:ENG-2', 'Of the other account')
    await browser.clock.run(1000)
    void other.logOut()
    await browser.clock.run(2500)
    assert.deepEqual(named(other), ['comment:ENG-2 here'])
    other.lose()
    await browser.clock.run(4000)
    assert.equal(other.path, '/logout')
  }
  assert.deepEqual([[...router], seen()], [before, []])
  browser.signInAgain()
  for (let start = 0; start < 2; start++) {
    const own = await open(browser, OFFICE, READY)
    await browser.clock.run(12_000)
    own.close()
  }
  const { composerDrafts, issueDrafts } = readDrafts(deviceOf(browser.at(OFFICE).storage), 'acct_1')
  assert.deepEqual({ composerDrafts, issueDrafts }, theirs)
})

test('a ready address that does not answer yet holds neither the start of Office nor its logout', async () => {
  const startsAfter = async (blocked: string | false) => {
    const browser = new Browser()
    browser.tags = tagsAt(OFFICE, READY)
    browser.blocked = blocked
    const page = await browser.open(OFFICE)
    const from = browser.clock.now
    await browser.clock.run(8000, () => page.started)
    const started = browser.clock.now - from
    await browser.clock.run(4000)
    void page.logOut()
    await browser.clock.run(10_000, () => page.closed)
    return { started, closed: page.closed }
  }
  const [free, blocked] = [await startsAfter(false), await startsAfter(ROUTER)]
  assert.deepEqual([free.closed, blocked.closed], [true, true])
  assert.equal(blocked.started, free.started)
})

type Kept = Parameters<Browser['answerKept']>[0]
async function oldTab(answer?: Kept, here = TASK): Promise<{ browser: Browser; old: Page; router: Page; counts: string[] }> {
  const browser = freshBrowser()
  const old = await open(browser, here, { apps: TWO, old: [] })
  put(browser, SITE, { 'session:site': 'Unsent' })
  const router = await open(browser, ROUTER)
  put(browser, ROUTER, { 'session:router': 'Unsent' })
  browser.tags = tagsAt(here, { apps: FOUR, old: [] })
  if (answer) browser.answerKept(answer)
  const counts: string[] = []
  void old.logOut()
  for (let ms = 0; ms < 4000; ms += 20) {
    await browser.clock.run(20)
    if (old.leaving?.state === 'asking' && counts.at(-1) !== named(old)!.join()) counts.push(named(old)!.join())
  }
  return { browser, old, router, counts }
}

for (const here of [TASK, FACTORY]) test(`a tab at ${here} from before an app opened asks that app too, and its question never changes its count`, async () => {
  const { browser, old, router, counts } = await oldTab(undefined, here)
  assert.equal(counts.length, 1)
  assert.equal(counts[0], here === TASK ? 'session:router Router,session:site here' : 'session:router Router,session:site Office')
  old.lose()
  await browser.clock.run(4000)
  assert.deepEqual([old.path, router.path?.split('?')[0], ...[SITE, TASK, FACTORY, ROUTER].flatMap(origin => browser.left(origin))], ['/logout', '/login'])
})

test('a tab from before the switch to office. logs that address out too', async () => {
  const browser = freshBrowser()
  const old = await open(browser, TASK, LISTS['as today'])
  const office = await open(browser, OFFICE, LISTS['office. is on'])
  put(browser, OFFICE, { 'comment:ENG-1': 'Unsent' })
  browser.tags = tagsAt(TASK, LISTS['office. is on']!)
  void old.logOut()
  await browser.clock.run(2500)
  assert.deepEqual(named(old), ['comment:ENG-1 here'])
  old.lose()
  await browser.clock.run(4000)
  assert.deepEqual([old.path, office.path?.split('?')[0], browser.left(TASK), browser.left(OFFICE)], ['/logout', '/login', [], []])
})

const WRONG: Record<string, Kept> = {
  'no answer': { fail: 'cut' },
  'a server error': { fail: 'refused' },
  'an answer after the limit': { before: 1500 },
  'a page without addresses': { page: '<p>Not found</p>' },
  'addresses that are none': { page: `<meta name="legan-places" content="router=http://router.legan.test bot=javascript:1 x=https://a.test/path"><meta name="legan-other-address" content="ftp://a.test https:// 7">` },
  'fewer addresses than the tab knows': { page: `<meta name="legan-places" content="task=${TASK}">` },
}
for (const [name, answer] of Object.entries(WRONG)) test(`with ${name} from /kept the tab asks every address it knew, once, and no other`, async () => {
  const { browser, old, counts } = await oldTab(answer)
  assert.deepEqual(counts, ['session:site here'])
  old.lose()
  await browser.clock.run(4000)
  assert.deepEqual([old.path, browser.left(SITE), textsAt(browser, ROUTER)], ['/logout', [], { 'session:router': 'Unsent' }])
  assert.ok(browser.pages.filter(page => page.kind === 'kept').every(page => everywhere({ apps: FOUR, old: [] }).includes(page.origin)))
})

const NOTES = at('notes')
const NOTES_LIST = { apps: { ...TWO, 'team-notes': NOTES, bot: BOT }, old: [] as string[] }
const WHOLE = { 'note:site': 'From the site', 'note:task': 'From Task', 'note:factory': 'From the Factory' }

async function beforeNotesOpened(): Promise<Browser> {
  owning.owners = [FACTORY_WORDS]
  const browser = freshBrowser()
  put(browser, SITE, { 'note:site': WHOLE['note:site'] })
  put(browser, TASK, { 'note:task': WHOLE['note:task'], work: 'For Task', bot: 'Half a sentence', 'bot:m-1': 'A reply' })
  put(browser, FACTORY, { 'note:factory': WHOLE['note:factory'], 'factory:p': 'For the Factory', bot: 'Half a sentence' })
  const page = await open(browser, FACTORY, { apps: TWO, old: [] })
  page.close()
  owning.owners = [FACTORY_WORDS, ['team-notes', ['note', 'note-reply']]]
  return browser
}

const STAYS = [{ work: 'For Task', bot: 'Half a sentence', 'bot:m-1': 'A reply' }, { 'factory:p': 'For the Factory', bot: 'Half a sentence' }]

for (const end of ['close', 'crash', 'log out'] as const) for (const ms of [0, 300, 900, 1050, 1150, 1300, 2000, 8000]) test(`text of a product whose pages stood in other apps comes over exactly once, though the first page there ends after ${ms} ms: ${end}; what a bot panel holds stays`, async t => {
  t.after(() => { owning.owners = null })
  const browser = await beforeNotesOpened()
  browser.tags = tagsAt(NOTES, NOTES_LIST)
  const first = await browser.open(NOTES)
  await browser.clock.run(ms)
  if (end === 'log out') {
    if (first.started) void first.logOut()
    await browser.clock.run(2500)
    first.stay()
    await browser.clock.run(1000)
  }
  if (!first.closed) first.close(end === 'crash')
  if (browser.over) return assert.fail('nobody said yes')
  for (let start = 0; start < 2; start++) {
    const page = await open(browser, NOTES, NOTES_LIST)
    await browser.clock.run(12_000)
    page.close()
  }
  assert.deepEqual(textsAt(browser, NOTES), WHOLE)
  assert.deepEqual([textsAt(browser, TASK), textsAt(browser, FACTORY), textsAt(browser, SITE)], [...STAYS, {}])
  const page = await open(browser, NOTES, NOTES_LIST)
  for (const key of Object.keys(WHOLE)) page.clear(key)
  await browser.clock.run(3000)
  page.close()
  const again = await open(browser, NOTES, NOTES_LIST)
  await browser.clock.run(12_000)
  assert.ok(!again.shows('From'), 'sent text came back')
})

const BOT_OPEN: List = { apps: { ...TWO, task: OFFICE, bot: BOT }, old: [TASK], ready: [ROUTER] }

test('a half-written message to Bot: the one from Office and the one at bot. are joined there, an open Office tab from before keeps its next one until Bot starts again, and after a way back Office has both', async t => {
  t.after(() => { owning.owners = null })
  owning.owners = [FACTORY_WORDS]
  const browser = new Browser()
  const old = await open(browser, OFFICE, READY)
  old.set('bot', 'Typed in Office')
  await browser.clock.run(3000)
  owning.owners = [FACTORY_WORDS, ['bot', ['bot']]]
  put(browser, BOT, { bot: 'Typed at Bot' })
  const bot = await open(browser, BOT, BOT_OPEN)
  await browser.clock.run(12_000)
  assert.equal(bot.draft('bot'), 'Typed at Bot\n\nTyped in Office')
  bot.close()
  old.set('bot', 'Typed in Office. Then more')
  await browser.clock.run(3000)
  assert.equal(textsAt(browser, OFFICE)?.['bot'], 'Typed in Office. Then more')
  old.close()
  const again = await open(browser, BOT, BOT_OPEN)
  await browser.clock.run(12_000)
  for (const text of ['Typed at Bot', 'Typed in Office. Then more']) assert.ok(again.draft('bot')?.includes(text), again.draft('bot'))
  again.close()
  assert.equal(textsAt(browser, OFFICE)?.['bot'], undefined)
  owning.owners = [FACTORY_WORDS]
  const back = await open(browser, OFFICE, READY)
  await browser.clock.run(8000)
  for (const text of ['Typed at Bot', 'Typed in Office. Then more']) assert.ok(back.draft('bot')?.includes(text), back.draft('bot'))
  void back.logOut()
  await browser.clock.run(3000)
  back.lose()
  await browser.clock.run(5000)
  assert.deepEqual([browser.left(OFFICE), browser.left(BOT)], [[], []])
})

test('a half-written message to Bot and its files, typed only in Office, both come to Bot, and a logout at Bot names them there and clears them at both addresses', async t => {
  t.after(() => { owning.owners = null })
  owning.owners = [FACTORY_WORDS, ['bot', ['bot']]]
  const browser = new Browser()
  const files = JSON.stringify([{ key: 'one', name: 'Beans.pdf', size: 12, state: 'ready', fileId: 'file_1' }])
  put(browser, OFFICE, { bot: 'Typed in Office', 'bot:files:unsent': files })
  const bot = await open(browser, BOT, BOT_OPEN)
  await browser.clock.run(12_000)
  assert.deepEqual([bot.draft('bot'), bot.draft('bot:files:unsent')], ['Typed in Office', files])
  assert.deepEqual(textsAt(browser, OFFICE) ?? {}, {})
  void bot.logOut()
  await browser.clock.run(3000)
  assert.ok(named(bot)?.includes('bot here'), String(named(bot)))
  bot.lose()
  await browser.clock.run(5000)
  assert.deepEqual([bot.closed, browser.left(BOT), browser.left(OFFICE)], [true, [], []])
})

test('text that arrives late never replaces or joins what the person has begun in the same box, and is there again at the next start', async t => {
  t.after(() => { owning.owners = null })
  for (const ms of [0, 200, 950, 1000, 1050]) {
    const browser = await beforeNotesOpened()
    browser.tags = tagsAt(NOTES, NOTES_LIST)
    const page = await browser.open(NOTES)
    await browser.clock.run(9000, () => page.started)
    await browser.clock.run(ms)
    page.set('note:factory', 'Begun here')
    await browser.clock.run(6000)
    assert.equal(page.draft('note:factory'), 'Begun here', `begun after ${ms} ms`)
    assert.equal(textsAt(browser, FACTORY)?.['note:factory'], WHOLE['note:factory'])
    page.close()
    const next = await open(browser, NOTES, NOTES_LIST)
    await browser.clock.run(6000)
    assert.equal(next.draft('note:factory'), 'Begun here')
    next.set('note:factory', '')
    await browser.clock.run(3000)
    next.close()
    const last = await open(browser, NOTES, NOTES_LIST)
    await browser.clock.run(12_000)
    assert.equal(last.draft('note:factory'), WHOLE['note:factory'])
    assert.equal(textsAt(browser, FACTORY)?.['note:factory'], undefined)
  }
})

test('text at an address that does not load at logout stays on the device, another account never sees it, and its owner gets it back', async () => {
  const browser = freshBrowser()
  put(browser, SITE, { 'comment:ENG-1': 'Not reached' })
  browser.blocked = true
  const page = await open(browser, TASK)
  void page.logOut()
  await browser.clock.run(6000)
  assert.deepEqual([page.path, textsAt(browser, SITE)], ['/logout', { 'comment:ENG-1': 'Not reached' }])
  browser.blocked = false
  browser.signInAgain('acct_2')
  const other = await open(browser, TASK)
  await browser.clock.run(6000)
  assert.equal(other.shows('Not reached'), false)
  other.close()
  browser.signInAgain()
  assert.ok((await open(browser, TASK)).shows('Not reached'))
})

test('an app asks the other apps for its text only once it can be used, so more addresses do not make the start longer', async () => {
  const start = async (apps: Apps, here: string) => {
    const browser = freshBrowser()
    browser.tags = tagsAt(here, { apps, old: [] })
    const page = await browser.open(here)
    await browser.clock.run(9000, () => page.started)
    const [ms, frames] = [browser.clock.now, page.frames.length]
    await browser.clock.run(9000)
    return { ms, frames, later: page.frames.length }
  }
  const [two, four] = [await start(TWO, FACTORY), await start(FOUR, FACTORY)]
  assert.deepEqual([four.ms, four.frames], [two.ms, two.frames])
  assert.ok(four.later > two.later, 'the other addresses are ready before anyone logs out')
  const [twoAtTask, fourAtTask] = [await start(TWO, TASK), await start(FOUR, TASK)]
  assert.deepEqual([fourAtTask.ms, fourAtTask.frames], [twoAtTask.ms, twoAtTask.frames])
})

const CUPS = { id: 'ENG-7', title: 'Buy new cups', description: '', status: 'todo', team: 'ENG', labels: [], links: [], blockedBy: [] }
const POSTED = { id: 'act-1', kind: 'comment', text: 'How many cups' }
const WAITS = ['comments ENG-7', 'issues ENG-7', 'unsent comment:ENG-7']

for (const from of ['Task', 'the Factory', 'the choose page', 'the choose page, with Task closed']) test(`an issue made offline and its comments, logged out from ${from}: the question names them, stay sends the issue first, lose clears them`, async () => {
  for (const answer of ['stay', 'lose'] as const) {
    const list = { apps: TWO, old: [] }
    const browser = freshBrowser()
    const task = await open(browser, TASK, list)
    let offline = true
    browser.net = path => (offline && path === '/sync/mutations' ? { fail: 'cut' } : null)
    task.change(({ issues, activity, composerDrafts }) => ({ issues: [CUPS, ...issues], activity: { ...activity, 'ENG-7': [POSTED] }, composerDrafts: { ...composerDrafts, 'comment:ENG-7': 'And which colour' } }) as unknown as Partial<AppState>)
    await browser.clock.run(1500)
    if (from.endsWith('closed')) task.close()
    browser.tags = tagsAt(SITE, list)
    const page = from === 'Task' ? task : from === 'the Factory' ? await open(browser, FACTORY, list) : await browser.openHub(SITE)
    await browser.clock.run(3000)
    void page.logOut()
    await browser.clock.run(9000)
    const left = page.leaving?.left.map(({ collection, id }) => `${collection} ${id}`) ?? []
    assert.deepEqual([page.leaving?.state, left.filter(item => item.endsWith('ENG-7')).sort()], ['asking', WAITS], answer)
    page[answer]()
    await browser.clock.run(1000)
    offline = false
    if (answer === 'stay' && task.closed) await open(browser, TASK, list)
    await browser.clock.run(20_000)
    const sent = [CUPS.title, POSTED.text].map(text => browser.written.findIndex(data => data.includes(text)))
    if (answer === 'lose') assert.deepEqual([page.closed, browser.sessionsEnded, sent, browser.left(TASK)], [true, 1, [-1, -1], []])
    else {
      assert.ok(sent[0]! >= 0 && sent[0]! < sent[1]!, String(sent))
      assert.deepEqual([page.closed, page.leaving, browser.sessionsEnded, textsAt(browser, TASK)], [false, null, 0, { 'comment:ENG-7': 'And which colour' }])
    }
  }
})

const ROUTER_READY: List = { apps: { ...TWO, task: OFFICE }, old: [TASK], ready: [ROUTER] }
const OPENED: List = { apps: { ...TWO, task: OFFICE, router: ROUTER }, old: [TASK] }
const framesOf = (browser: Browser, origin: string) => browser.frames.filter(src => new URL(src).origin === origin).map(src => new URL(src).searchParams.get('v'))

test('a tab asks for the copy its page names, a reload after a change asks for the new one, and nothing else is ever asked for by name', async () => {
  const browser = new Browser()
  const first = await open(browser, OFFICE, ROUTER_READY)
  assert.deepEqual([...new Set(browser.frames)].sort(), [FACTORY, ROUTER, SITE, TASK].map(origin => `${origin}/kept?v=${nameOf(ROUTER_READY)}`).sort())
  first.close()
  browser.frames.length = 0
  await open(browser, OFFICE, OPENED)
  assert.ok(browser.frames.length)
  assert.deepEqual([...new Set(browser.frames.map(src => new URL(src).searchParams.get('v')))], [nameOf(OPENED)])
})

for (const strange of ['', 'old', 'ABCDEF0123456789', '0123456789abcdef0', '0123456789abcde&x=1', '"><script>']) test(`with ${strange ? `the strange name ${strange}` : 'no name'} in the page every frame asks for the current page`, async () => {
  const browser = new Browser()
  browser.tags = { ...tagsAt(OFFICE, ROUTER_READY), 'legan-kept': strange }
  await browser.open(OFFICE)
  await browser.clock.run(4000)
  const hub = await browser.openHub(SITE)
  await browser.clock.run(1000)
  assert.ok(hub.started)
  assert.ok(browser.frames.length >= 4)
  assert.deepEqual(browser.frames.filter(src => !src.endsWith('/kept')), [])
})

for (const from of ['an app', 'the choose page']) test(`the frame a logout from ${from} opens at a new address gets the current page, also when an older copy lies there`, async () => {
  const browser = new Browser()
  const before: List = { apps: { ...TWO, task: OFFICE }, old: [TASK] }
  browser.tags = tagsAt(from === 'an app' ? OFFICE : SITE, before)
  const page = from === 'an app' ? await browser.open(OFFICE) : await browser.openHub(SITE)
  await browser.clock.run(4000)
  browser.copiesOfKept.set(`${ROUTER}/kept?v=${nameOf(before)}`, { code: '', tags: {} })
  browser.tags = tagsAt(page.origin, OPENED)
  put(browser, ROUTER, { 'session:router': 'Unsent' })
  const router = await open(browser, ROUTER, OPENED)
  browser.tags = tagsAt(page.origin, OPENED)
  void page.logOut()
  await browser.clock.run(3000)
  assert.deepEqual([...new Set(framesOf(browser, ROUTER))], [null])
  assert.deepEqual(named(page), ['session:router Router'])
  page.lose()
  await browser.clock.run(4000)
  assert.deepEqual([router.path?.split('?')[0], browser.left(ROUTER)], ['/login', []])
})

for (const isKept of [true, false]) test(`a frame that opens long after its page is as old as the page ${isKept ? 'when the browser still has the copy' : 'at most, and current when the browser has no copy'}, and a logout there still names and clears the text`, async () => {
  const browser = new Browser()
  if (isKept) (await open(browser, OFFICE, ROUTER_READY)).close()
  browser.tags = tagsAt(OFFICE, ROUTER_READY)
  const page = await browser.open(OFFICE)
  browser.tags = tagsAt(OFFICE, OPENED)
  await browser.clock.run(60_000)
  const asked = framesOf(browser, ROUTER)
  assert.equal(asked.at(-1), nameOf(ROUTER_READY))
  assert.equal(browser.copiesOfKept.has(`${ROUTER}/kept?v=${nameOf(ROUTER_READY)}`), isKept)
  put(browser, ROUTER, { 'session:router': 'Unsent' })
  const router = await open(browser, ROUTER, OPENED)
  browser.tags = tagsAt(OFFICE, OPENED)
  void page.logOut()
  await browser.clock.run(3000)
  assert.deepEqual([page.leaving?.state, named(page)?.map(line => line.split(' ')[0])], ['asking', ['session:router']])
  page.lose()
  await browser.clock.run(4000)
  assert.deepEqual([page.path, router.path?.split('?')[0], browser.left(ROUTER)], ['/logout', '/login', []])
})

test('a copy that never answers is not asked again by the logout: it opens the current page there', async () => {
  const browser = new Browser()
  browser.copiesOfKept.set(`${FACTORY}/kept?v=${nameOf(OPENED)}`, { code: '', tags: {} })
  const page = await open(browser, OFFICE, OPENED)
  put(browser, FACTORY, { 'factory:p': 'Unsent' })
  const factory = await open(browser, FACTORY, OPENED)
  browser.tags = tagsAt(OFFICE, OPENED)
  void page.logOut()
  await browser.clock.run(3000)
  assert.deepEqual(framesOf(browser, FACTORY).slice(-1), [null])
  assert.deepEqual(named(page), ['factory:p the Factory'])
  page.lose()
  await browser.clock.run(4000)
  assert.deepEqual([factory.path?.split('?')[0], browser.left(FACTORY)], ['/login', []])
})

test('a logout ends with the stored copy at the Factory gone although a lock there is never freed, and keeps another account’s', async () => {
  const browser = freshBrowser()
  const page = await open(browser, TASK, LISTS['as today'])
  const factory = browser.at(FACTORY)
  for (const key of ['acct_1', 'acct_1~team', 'acct_2']) factory.copies.set(key, { seq: 1 })
  factory.locks.held.push({ name: 'legan.drafts.changes.acct_1.closing', mode: 'exclusive', page, free() {}, stolen() {} })
  const done = page.logOut()
  await browser.clock.run(10_000)
  assert.deepEqual([await done, page.path, [...factory.copies.keys()]], [true, '/logout', ['acct_2']])
})
