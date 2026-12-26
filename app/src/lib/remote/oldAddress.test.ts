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

const [COMMENT, REPLY] = ['comment:ENG-1', 'factory:comment:requirement:r-1']
const THERE = { [COMMENT]: 'From Office', [REPLY]: 'From the Factory' }
const ASKED: Record<string, string[]> = { [SITE]: [`${COMMENT} in Office`, `${REPLY} in the Factory`], [OFFICE]: [`${COMMENT} here`, `${REPLY} in the Factory`], [FACTORY]: [`${COMMENT} in Office`, `${REPLY} here`] }
const textFor = (texts: object) => JSON.stringify({ composerDrafts: texts })
const askedBy = (page: Page) => page.leaving?.left.map(({ id, where }) => `${id} ${where ? `in ${where}` : 'here'}`).sort()

async function leavingFrom(here: string, texts: Record<string, Record<string, string>>, { silent = false, copies = ['acct_1'] } = {}): Promise<{ browser: Browser; page: Page }> {
  const browser = new Browser(undefined, { readOnce: true })
  browser.tags = tagsWith(OFFICE, here)
  if (silent) browser.blocked = TASK
  const page = here === SITE ? await browser.openHub(SITE) : await browser.open(here)
  await browser.clock.run(4000)
  for (const [origin, words] of Object.entries(texts)) browser.at(origin).storage.set(KEY, textFor(words))
  for (const account of copies) browser.at(TASK).copies.set(account, { seq: 1 })
  return { browser, page }
}

const lyingAt = (browser: Browser, origin: string) => JSON.stringify([[...browser.at(origin).storage].filter(([name]) => name.startsWith('legan.drafts')).sort(), [...browser.at(origin).copies.keys()].filter(name => name.startsWith('acct_'))])

const PLACES: Record<string, Record<string, Record<string, string>>> = { 'task.': { [TASK]: THERE }, 'legan.app': { [SITE]: THERE }, 'both addresses': { [TASK]: THERE, [SITE]: THERE }, 'task. and the new addresses': { [TASK]: THERE, [OFFICE]: { [COMMENT]: 'From Office' }, [FACTORY]: { [REPLY]: 'From the Factory' } } }
for (const here of [SITE, OFFICE, FACTORY]) for (const [name, texts] of Object.entries(PLACES)) test(`a logout at ${here} asks once about text left at ${name}: a no loses none of it, a yes deletes it with the workspace copy`, async () => {
  const { browser, page } = await leavingFrom(here, texts)
  const before = ALL.filter(origin => origin !== here).map(origin => lyingAt(browser, origin))
  const stayed = page.logOut()
  await browser.clock.run(3000)
  assert.deepEqual([page.leaving?.state, askedBy(page)], ['asking', ASKED[here]])
  page.stay()
  assert.equal(await stayed, false)
  await browser.clock.run(3000)
  if (here === SITE) assert.deepEqual(ALL.filter(origin => origin !== here).map(origin => lyingAt(browser, origin)), before)
  else for (const [origin, words] of Object.entries(texts)) for (const [key, word] of Object.entries(words)) {
    const moves = (key === COMMENT) === (here === OFFICE)
    assert.ok(lyingAt(browser, moves ? here : origin).includes(word), `${key} from ${origin}`)
  }
  void page.logOut()
  await browser.clock.run(3000)
  assert.deepEqual(askedBy(page), ASKED[here])
  page.lose()
  await browser.clock.run(8000)
  assert.deepEqual([browser.sessionsEnded, here === SITE && page.behind, ...ALL.map(origin => browser.left(origin))], [1, false, [], [], [], []])
})

for (const here of [SITE, OFFICE, FACTORY]) {
  test(`a logout at ${here} with nothing unsent deletes the workspace copy at the old address, and an address that does not answer loses nothing`, async () => {
    for (const [silent, texts] of [[false, {}], [true, {}], [true, { [TASK]: THERE }]] as [boolean, Record<string, Record<string, string>>][]) {
      const { browser, page } = await leavingFrom(here, texts, { silent })
      const [before, from] = [lyingAt(browser, TASK), browser.clock.now]
      void page.logOut()
      await browser.clock.run(9000, () => !!page.path)
      assert.ok(browser.clock.now - from <= 3600, `${browser.clock.now - from} ms`)
      assert.deepEqual([page.path, browser.sessionsEnded, here === SITE && page.behind], [here === SITE ? '/login?here' : '/logout', 1, here === SITE && silent])
      await browser.clock.run(8000)
      if (silent) assert.equal(lyingAt(browser, TASK), before)
      else assert.deepEqual(browser.left(TASK), [])
    }
  })

  test(`a yes at ${here} deletes at the old address only what the question named: neither what was written there since nor what another person left`, async () => {
    const { browser, page } = await leavingFrom(here, { [TASK]: THERE })
    const { storage } = browser.at(TASK)
    storage.set('legan.drafts.acct_2', textFor({ work: 'From somebody else' }))
    void page.logOut()
    await browser.clock.run(3000)
    assert.deepEqual(askedBy(page), ASKED[here])
    const other = here === FACTORY ? COMMENT : REPLY
    storage.set(KEY, textFor({ [other]: 'Written since', 'comment:ENG-2': 'New since' }))
    page.lose()
    await browser.clock.run(8000)
    assert.equal(browser.sessionsEnded, 1)
    assert.deepEqual([JSON.parse(storage.get(KEY)!).composerDrafts, JSON.parse(storage.get('legan.drafts.acct_2')!).composerDrafts], [{ [other]: 'Written since', 'comment:ENG-2': 'New since' }, { work: 'From somebody else' }])
    if (here === SITE) assert.equal(page.behind, true)
  })

  for (const [name, asleep] of [['sleeps', true], ['is closed', false]] as const) test(`text given up at ${here} does not come back from a tab at the old address that ${name} meanwhile, and after a no it is still there`, async () => {
    for (const answer of ['lose', 'stay'] as const) {
      const browser = new Browser(undefined, { readOnce: true })
      browser.tags = tagsWith(TASK, TASK)
      const old = await browser.open(TASK)
      await browser.clock.run(4000)
      assert.ok(old.type('message', 'typed there'))
      await browser.clock.run(2500)
      if (asleep) old.freeze(true)
      else old.close()
      browser.tags = tagsWith(OFFICE, here)
      const page = here === SITE ? await browser.openHub(SITE) : await browser.open(here)
      await browser.clock.run(6000)
      void page.logOut()
      await browser.clock.run(4000)
      assert.deepEqual([page.leaving?.state, page.leaving?.left.map(({ id }) => id)], ['asking', ['session:typed there']])
      page[answer]()
      await browser.clock.run(9000)
      assert.equal(browser.sessionsEnded, answer === 'lose' ? 1 : 0)
      if (asleep) old.freeze(false)
      await browser.clock.run(9000)
      if (answer === 'lose') browser.signInAgain()
      browser.tags = tagsWith(OFFICE, TASK)
      const woken = asleep ? old : await browser.open(TASK)
      await browser.clock.run(9000)
      if (!woken.closed) woken.close()
      browser.tags = tagsWith(OFFICE, OFFICE)
      const again = await browser.open(OFFICE)
      await browser.clock.run(9000)
      assert.deepEqual([again.shows('typed there'), browser.kept('typed there')], answer === 'lose' ? [false, false] : [true, true], answer)
    }
  })
}

for (const here of [OFFICE, FACTORY]) test(`after a no at ${here}, text whose writes are all refused there is still at the old address, and comes over once they work`, async () => {
  const [key, word] = here === OFFICE ? [COMMENT, 'From Office'] : [REPLY, 'From the Factory']
  for (const refused of [false, true]) {
    const { browser, page } = await leavingFrom(here, { [TASK]: THERE })
    const { storage } = browser.at(here)
    let tries = 0
    if (refused) storage.set = () => { tries++; throw new DOMException('full', 'QuotaExceededError') }
    void page.logOut()
    await browser.clock.run(3000)
    assert.deepEqual(askedBy(page), ASKED[here])
    page.stay()
    await browser.clock.run(9000)
    page.close()
    await browser.clock.run(9000)
    assert.deepEqual([browser.sessionsEnded, lyingAt(browser, TASK).includes(word), lyingAt(browser, here).includes(word), tries > 0], [0, refused, !refused, refused], key)
    Reflect.deleteProperty(storage, 'set')
    const again = await browser.open(here)
    await browser.clock.run(9000)
    assert.equal(again.shows(word), true)
  }
})

for (const here of [SITE, FACTORY]) test(`a logout at ${here} while Office is just taking the text over loses none that it did not name, and none that it named comes back`, async () => {
  let [named, unnamed] = [0, 0]
  for (let ms = 0; ms <= 3000; ms += 100) {
    const { browser, page } = await leavingFrom(here, { [TASK]: { [COMMENT]: 'From Office' } })
    browser.tags = tagsWith(OFFICE, OFFICE)
    const office = await browser.open(OFFICE)
    await browser.clock.run(ms)
    void page.logOut()
    await browser.clock.run(5000, () => page.leaving?.state === 'asking' || !!page.path)
    const asked = askedBy(page)?.includes(`${COMMENT} in Office`) ?? false
    await browser.clock.run(200)
    if (page.leaving?.state === 'asking') page.lose()
    await browser.clock.run(9000)
    if (!office.closed) office.close()
    assert.equal(browser.sessionsEnded, 1, `${ms} ms`)
    browser.signInAgain()
    browser.tags = tagsWith(OFFICE, OFFICE)
    const again = await browser.open(OFFICE)
    await browser.clock.run(9000)
    assert.equal(again.shows('From Office'), !asked, `${ms} ms, ${asked ? 'named' : 'not named'}`)
    if (asked) named++
    else unnamed++
  }
  assert.ok(named > 20, `${named} named, ${unnamed} not`)
})
