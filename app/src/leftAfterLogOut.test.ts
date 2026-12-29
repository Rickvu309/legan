import assert from 'node:assert/strict'
import { test } from 'node:test'
import { slug } from './pages/workspace/kit/lists.ts'
import { Browser } from './lib/remote/testing/browser.test.ts'
import type { Page } from './lib/remote/testing/browser.test.ts'

type Data = Record<string, unknown>
type App = 'task' | 'factory'
type State = Record<string, unknown>
type Store = { getState(): State; update(change: (state: State) => State): void }

const SITE = 'https://legan.test'
const AT: Record<App, string> = { task: 'https://task.legan.test', factory: 'https://factory.legan.test' }
const ORIGINS = [SITE, AT.task, AT.factory]
const OTHER: Record<App, App> = { task: 'factory', factory: 'task' }
const NAMED = slug('Wordofproject')
const IN_IDS = ['legan.factory.last', `legan.factory.recent.${NAMED}`, 'legan.factory.open', `legan.tree.factory.${NAMED}.requirement`, `legan.taken.acct_1@legan.test\n["drafts","composerDrafts","factory-chat:${NAMED}"]`]
const NOW = '2026-12-26T00:00:00.000Z'

const load = async <T>(page: Page, path: string): Promise<T> => await import(`${new URL(path, import.meta.url).href}?page=${page.id}`) as T

async function openAt(browser: Browser, app: App): Promise<Page> {
  browser.tags = { 'legan-places': `factory=${AT.factory} task=${AT.task}`, 'legan-other-address': app === 'factory' ? `${SITE} ${AT.task}` : SITE }
  const page = await browser.open(AT[app])
  await browser.clock.run(3000)
  assert.ok(page.started, `${app} started`)
  return page
}

const RECORDS = [
  { collection: 'issues', id: 'ENG-1', data: { id: 'ENG-1', title: 'One', description: '', status: 'todo', priority: 'none', assignee: null, team: 'eng' } },
  { collection: 'issues', id: 'ENG-2', data: { id: 'ENG-2', title: 'Two', description: '', status: 'todo', priority: 'none', assignee: null, team: 'eng' } },
  { collection: 'projects', id: 'p', data: { id: 'p', name: 'Project', status: 'planned', team: 'eng' } },
]

function newBrowser() {
  const browser = new Browser()
  const answer = browser.answer.bind(browser)
  browser.answer = (path, method, body, page) => {
    const given = answer(path, method, body, page)
    const said = given.body as Data | undefined
    if (path === '/sync/snapshot' && given.status === 200) return { ...given, body: { ...said, records: [...said!['records'] as Data[], ...RECORDS.map(record => ({ ...record, rev: 1, deleted: false }))] } }
    if (path !== '/sync/mutations' || given.status !== 200) return given
    const results = (said!['results'] as Data[]).map((result, i) => {
      const sent = (body['mutations'] as Data[])[i]!
      const mine = RECORDS.find(record => record.collection === sent['collection'] && record.id === sent['id'])
      return JSON.stringify(sent).includes('refusedtitle') ? { mutationId: sent['mutationId'], status: 'refused', reason: 'forbidden', record: { ...mine, rev: 1, deleted: false } } : result
    })
    return { ...given, body: { results } }
  }
  return browser
}

async function fill(browser: Browser, page: Page, app: App): Promise<string[]> {
  const words: string[] = []
  const word = (name: string) => {
    const one = `${name}${app}word`
    words.push(one)
    return one
  }
  const store = await load<Store>(page, './lib/store.ts')
  const { saveDraft } = await load<typeof import('./lib/drafts.ts')>(page, './lib/drafts.ts')
  const patch = (key: string, id: string, fields: Data) => store.update(s => ({ [key]: (s[key] as Data[]).map(one => (one['id'] === id ? { ...one, ...fields } : one)) }))

  patch('issues', 'ENG-2', { title: word('refusedtitle') })
  await browser.clock.run(3000)
  const before = browser.net
  browser.net = (path, method, asking) => (asking === page && method === 'POST' && path !== '/auth/sign-out' ? { fail: 'refused' } : before(path, method, asking))

  patch('issues', 'ENG-1', { title: word('issuetitle') })
  patch('issues', 'ENG-1', { description: word('issuedescription') })
  patch('projects', 'p', { name: word('projectname') })
  store.update(s => ({ issues: [...s['issues'] as Data[], { id: 'ENG-3', title: word('newissue'), description: word('newissuetext'), status: 'todo', priority: 'none', assignee: null, team: 'eng', creator: 'me' }] }))
  store.update(s => ({ activity: { ...s['activity'] as Data, 'ENG-1': [{ id: 'c-1', type: 'comment', actor: 'me', text: word('sentcomment'), at: NOW }] } }))
  for (const kind of ['document', 'title', 'message', 'slide'] as const) {
    assert.ok(page.type(kind, word(kind)), kind)
    await browser.clock.run(500)
  }
  page.leaveField()
  patch('documents', 's', { slides: [{ id: 'slide-1', title: word('pagetitle'), nodes: [{ id: 'n', type: 'text', text: word('pagetext') }] }] })

  const { keptForm } = await import('./pages/issue/testing/unsent.ts')
  const form = { team: 'eng', status: 'todo', priority: 'none', assignee: null, labels: [], project: null, due: null, parent: null, delegate: false, title: word('formtitle'), description: word('formtext'), links: [{ id: 'l', url: word('formlink') }], subs: [word('formsub')], tool: { id: 'tool', values: { ask: word('formtool') }, files: [] } }
  store.update(s => ({ issueDrafts: keptForm(s['issueDrafts'] as never, 'eng', form as never).drafts }))
  store.update(s => ({ issueDrafts: { ...s['issueDrafts'] as Data, 'eng:2': { ...form, title: word('secondform') } } }))

  saveDraft('work', word('newchat'))
  saveDraft('comment:ENG-1', word('comment'))
  saveDraft('activity:comment:project:p', word('activitycomment'))
  saveDraft('activity:update:initiative:i', JSON.stringify({ version: 2, by: null, author: null, health: 'At risk', lines: [word('activityupdate')], links: [] }))
  saveDraft('reply:c-9', word('replytocomment'))
  saveDraft('comment:ENG-1:tool', JSON.stringify({ id: 'tool', values: { ask: word('toolinput') } }))
  saveDraft('bot', word('bot'))
  saveDraft('session:s-1:sources', word('sources'))
  const { createOutbox } = await load<typeof import('./pages/bot/testing/unsent.ts')>(page, './pages/bot/testing/unsent.ts')
  createOutbox({ send: () => Promise.reject(new Error('offline')), newId: () => 'msg-1', onRepeat() {} }).send(word('botmessage'), [{ fileId: 'file-2', name: word('botfile') } as never], null)
  const { keepExtras } = await load<typeof import('./pages/assist/testing/unsent.ts')>(page, './pages/assist/testing/unsent.ts')
  keepExtras('session:s-1', { sources: ['d'], quote: { text: word('quote'), label: word('quotelabel') } as never })
  const { changeFiles } = await load<typeof import('./lib/uploads/testing/unsent.ts')>(page, './lib/uploads/testing/unsent.ts')
  changeFiles('session:s-1', () => [{ key: 'upload-1', fileId: 'file-1', name: word('filename'), state: 'ready', progress: 1 } as never])
  const { keptStart, startKey } = await load<typeof import('./pages/assist/testing/unsent.ts')>(page, './pages/assist/testing/unsent.ts')
  saveDraft(startKey('job-1'), keptStart({ requestId: 'request-1', message: word('job') }, NOW))
  const { haltReply, sendReply } = await load<typeof import('./pages/assist/testing/unsent.ts')>(page, './pages/assist/testing/unsent.ts')
  let fail = (_error: unknown) => {}
  void sendReply('s-2', { requestId: 'request-2', text: word('reply'), quote: { text: word('replyquote'), label: 'Label' } as never }, trip => {
    ;(trip as { left: boolean }).left = true
    return new Promise((_, reject) => { fail = reject })
  })
  void haltReply('s-2')
  await browser.clock.run(50)
  fail(Object.assign(new Error('gone'), { status: 503 }))

  saveDraft('factory:p', word('ask'))
  saveDraft('factory-chat:p', word('factorychat'))
  saveDraft('attempt:a-1:answer', word('answer'))
  saveDraft('factory:comment:requirement:REQ-1:b1', word('factorycomment'))
  saveDraft('factory:reply:c-1', word('factoryreply'))
  saveDraft('factory:new:requirement:p', JSON.stringify({ title: word('recordtitle'), text: word('recordtext'), project: 'p', requestId: 'request-3', extra: { parent: word('recordextra') } }))
  saveDraft('factory:result:run-1:case-1', JSON.stringify({ step: 1, note: word('resultnote'), status: 'failed', away: false }))
  const { writeForm } = await import('./pages/factory/testing/unsent.ts')
  saveDraft('factory:feedback-form:p', writeForm({ from: word('feedbackfrom'), source: word('feedbacksource'), type: 'other' }))
  const { foundKey } = await load<typeof import('./pages/factory/testing/unsent.ts')>(page, './pages/factory/testing/unsent.ts')
  saveDraft(foundKey({ attempt: 'a-1', finding: 'f-1' } as never), JSON.stringify({ title: word('ordertitle'), text: word('ordertext'), project: 'p', requestId: 'request-4', extra: {} }))
  const { writeDraft } = await load<typeof import('./pages/factory/testing/unsent.ts')>(page, './pages/factory/testing/unsent.ts')
  saveDraft('factory:review:a-1', writeDraft({ verdicts: { c: 'met' as never }, notes: { c: word('reviewnote') }, step: 'changes', note: word('reviewtext'), acceptNote: word('reviewaccept'), lesson: word('reviewlesson'), change: { kind: 'requirement', of: 'REQ-1', title: word('reviewtitle'), body: [{ id: 'b', type: 'p', text: word('reviewbody') }], criteria: [{ id: 'c', text: word('reviewcriterion') }], why: word('reviewwhy') } as never }))
  const { createEdits } = await load<typeof import('./pages/factory/testing/unsent.ts')>(page, './pages/factory/testing/unsent.ts')
  createEdits({ server: () => ({ title: word('editbase') }), write() {}, settled: () => Promise.resolve(), reachable: () => false, keep: saveDraft as never, kept: () => ({}), problem: () => null, later: () => () => {} }).edit('requirements', 'REQ-1', { title: word('edit') })
  const { unsentKey } = await load<typeof import('./pages/factory/testing/unsent.ts')>(page, './pages/factory/testing/unsent.ts')
  const result = { id: 'result-1', run: 'run-1', case: 'case-1', status: 'failed', recordedAt: NOW, tested: {}, note: word('result') }
  saveDraft(unsentKey(result as never), JSON.stringify({ result }))
  await browser.clock.run(2500)
  return words
}

async function choose(page: Page, project: string) {
  const { openedProject, visited } = await load<typeof import('./pages/factory/testing/unsent.ts')>(page, './pages/factory/testing/unsent.ts')
  const { rememberOpen } = await load<typeof import('./pages/factory/testing/unsent.ts')>(page, './pages/factory/testing/unsent.ts')
  const { saveStored } = await load<typeof import('./design-system/testing/unsent.ts')>(page, './design-system/testing/unsent.ts')
  openedProject(project)
  visited(project, { kind: 'requirement', id: 'req-1' })
  rememberOpen('requirement', project, 'REQ-1')
  saveStored(`legan.tree.factory.${project}.requirement`, ['req-1'])
  saveStored('legan.pane.factory-agent', 400)
}

async function handOver(browser: Browser, page: Page, app: App, project: string, words: string[]) {
  const store = await load<Store>(page, './lib/store.ts')
  const { takeOver } = await load<typeof import('./lib/remote/testing/unsent.ts')>(page, './lib/remote/testing/unsent.ts')
  const text = `moved${app}word`
  words.push(text)
  const places = [['drafts', 'composerDrafts', app === 'factory' ? 'factory:comment:requirement:REQ-7' : 'comment:ENG-7'], ['drafts', 'composerDrafts', app === 'factory' ? `factory-chat:${project}` : 'reply:c-7']]
  const { localStorage, crypto } = (globalThis as unknown as { leganPages: Map<string, { localStorage: Storage; crypto: Crypto }> }).leganPages.get(page.id)!
  const { clock } = browser
  const taken = takeOver({
    account: 'acct_1', app, at: 'legan.test', storage: localStorage, running: () => store as never, locks: null,
    pause: ms => new Promise(resolve => { clock.at(ms, () => resolve(undefined)) }),
    hash: async said => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(said))), byte => byte.toString(16).padStart(2, '0')).join(''),
    ask: async ({ type }) => (type === 'list' ? { drafts: places.map((parts, i) => ({ place: JSON.stringify(parts), value: JSON.stringify(`${text}${i}`) })), held: [] } : {}),
  })
  await clock.run(4000)
  assert.equal((await taken).came, 2)
}

const everything = (browser: Browser, origin: string) => {
  const { storage, copies } = browser.at(origin)
  return [...[...storage].map(([key, value]) => [key, value]), ...[...copies].map(([key, value]) => [`copy ${key}`, JSON.stringify(value)])] as [string, string][]
}
const holding = (browser: Browser, origin: string, word: string) => everything(browser, origin).filter(([key, value]) => `${key} ${value}`.toLowerCase().includes(word.toLowerCase())).map(([key]) => key)

for (const app of ['task', 'factory'] as const) for (const place of ['closed', 'open', 'out of reach'] as const) {
  test(`after Log out inside ${app}, with the other app ${place}, no unsent word is in the storage that Log out reaches`, async () => {
    const browser = newBrowser()
    const other = await openAt(browser, OTHER[app])
    const here = await openAt(browser, app)
    const theirs = await fill(browser, other, OTHER[app])
    const ours = await fill(browser, here, app)
    await choose(here, NAMED)
    await choose(other, NAMED)
    await handOver(browser, here, app, NAMED, ours)
    await handOver(browser, other, OTHER[app], NAMED, theirs)
    await browser.clock.run(2000)

    for (const [origin, words] of [[AT[app], ours], [AT[OTHER[app]], theirs]] as const) {
      const missing = words.filter(word => !holding(browser, origin, word).length)
      assert.deepEqual(missing.filter(word => !word.startsWith('slide')), [], 'the test sees every kind before the log-out, but for one change to a slide, which is only in memory')
      assert.ok(everything(browser, origin).some(([key]) => key.startsWith('copy ')), 'the test sees the copy of the workspace')
    }

    assert.ok([AT.task, AT.factory].every(origin => everything(browser, origin).some(([key]) => key.startsWith('legan.taken.'))), 'the test sees the marks of moved text')
    if (place !== 'open') other.close()
    if (place === 'out of reach') for (const page of browser.pages) if (page.kind === 'kept') page.close()
    void here.logOut()
    await browser.clock.run(20_000, () => here.closed || here.leaving?.state === 'asking')
    if (!here.closed) here.lose()
    await browser.clock.run(60_000, () => here.closed && other.closed)
    await browser.clock.run(10_000)
    assert.ok(here.closed, 'logged out')

    const reached = place === 'out of reach' ? [SITE, AT[app]] : ORIGINS
    const found: string[] = []
    for (const origin of reached) {
      for (const word of [...ours, ...theirs]) for (const key of holding(browser, origin, word)) found.push(`${origin} ${word} in ${key}`)
    }
    assert.deepEqual(found, [])
    for (const origin of reached) assert.deepEqual(holding(browser, origin, NAMED).filter(key => !IN_IDS.includes(key)), [], 'a new key holds the words of an id')
    assert.deepEqual(holding(browser, AT[app], NAMED).filter(key => !key.startsWith('legan.taken.')).sort(), IN_IDS.filter(key => !key.startsWith('legan.taken.')).sort())
  })
}
