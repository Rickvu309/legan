import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test, { after, type TestContext } from 'node:test'
import type { AgentSession, WaitingItem, WaitingText } from '../../../../shared/index.ts'

const standIns = new Map([
  ['/lib/mode.ts', 'export const remoteMode = () => true, shownHost = () => ""'],
  ['/design-system/index.ts', 'export const statusLabel = id => id, confirmDialog = async () => true, toast = text => { globalThis.said.push(text) }'],
  ['/lib/router.ts', 'export const getRoute = () => ({ path: "" }), navigate = () => {}'],
  ['/lib/agent/agentTransport.ts', 'export const transport = {}'],
  ['/lib/remote/index.ts', `export { ApiError } from '${new URL('../../lib/remote/api.ts', import.meta.url).href}'; export { flushDrafts } from '${new URL('../../lib/remote/drafts.ts', import.meta.url).href}'; export const remote = () => null, newRequestId = () => crypto.randomUUID(), api = () => { throw Error() }, flushDocument = () => null`],
  ['/workspace/documents/index.ts', 'export const flushOpenEdits = () => {}'],
  ['/workspace/documents/documentBlocks.ts', 'export const blockLines = () => []'],
  ['/uploads/uploads.ts', 'export const useUploads = () => {}'],
  ['/uploads/takenAway.ts', 'export const createTakenAway = () => ({ back() {}, has: () => false, say() {} })'],
  ['/assist/AccountLine.tsx', 'export const AccountLine = null, usesHeader = () => false'],
  ['/assist/outsideChoice.tsx', 'export const OutsidePlace = null, useOutsideChoice = () => ({})'],
])
const hooks = registerHooks({
  load(url, context, next) {
    for (const [path, source] of standIns) if (url.endsWith(path)) return { format: 'module', shortCircuit: true, source }
    return next(url, context)
  },
})
const { getState, subscribe, update } = await import('../../lib/store.ts')
const { ApiError } = await import('../../lib/remote/index.ts')
const { backToBox, replyDraftKey } = await import('./replies.ts')
const { extrasOf } = await import('./keptExtras.ts')
const { filesKey, savedFiles } = await import('./keptUploads.ts')
const { scriptDraftOwner, storedDraft } = await import('./putBackOnce.ts')
const { scriptLocks } = await import('./sendLock.ts')
const { endDrafts, keepDrafts } = await import('../../lib/remote/testing/unsent.ts')
const { lineOf, readText, tendLine } = await import('./waitingLine.ts')
after(() => hooks.deregister())

type Page = typeof import('./lateEdit.ts')
let opened = 0
const openPage = async (): Promise<Page> => await import(`./lateEdit.ts?page=${opened++}`) as Page

const ID = 'ses-late'
const AT = '2027-01-01T09:00:00.000Z'
const WORDS = 'Choose hotels near the station.'
const item: WaitingItem = { id: 'wait-1', requestId: 'req-1', at: AT, state: 'handed', run: 'run-1', leaving: true }
const opening: AgentSession['activities'][number] = { id: 'ask', runId: 'run-1', at: AT, type: 'prompt', body: 'Plan it' }
const later: AgentSession['activities'][number] = { id: 'later', requestId: 'req-1', runId: 'run-1', at: AT, type: 'prompt', body: WORDS, inside: true }
const chat = (line: WaitingItem[], activities = [opening]): AgentSession => ({
  id: ID, title: 'Trip', issue: null, document: null, project: null, agent: 'claude', creator: 'mv', createdAt: AT, sessionId: null, plan: null, line,
  runs: [{ id: 'run-1', state: 'lost', startedAt: AT, agent: 'claude', model: 'sonnet' }], activities,
})
const removed: WaitingText = { id: 'wait-1', requestId: 'req-1', state: 'removed', text: WORDS, sent: { sources: ['doc-1'] } }
const draft = () => getState().composerDrafts?.[replyDraftKey(ID)] ?? ''
const said = globalThis as unknown as { said: string[] }

function memory(): Map<string, string> & { as(name: 'localStorage' | 'sessionStorage'): void } {
  const kept = new Map<string, string>()
  return Object.assign(kept, { as: (name: string) => {
    Object.defineProperty(globalThis, name, { configurable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value), removeItem: (key: string) => kept.delete(key), key: (at: number) => [...kept.keys()][at] ?? null, get length() { return kept.size } } })
  } })
}

function open(t: TestContext, own = '', isKept = false) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const device = memory()
  const tab = memory()
  device.as('localStorage')
  tab.as('sessionStorage')
  scriptLocks(null)
  scriptDraftOwner('mv')
  said.said = []
  const stop = isKept ? endDrafts : subscribe(() => { device.set('legan.drafts.mv', JSON.stringify({ composerDrafts: getState().composerDrafts })) })
  t.after(() => {
    stop()
    update({ composerDrafts: {}, agentSessions: [], waitingTexts: {}, linesUp: false })
    scriptLocks(undefined)
    scriptDraftOwner(undefined)
  })
  update({ linesUp: true, waitingTexts: {}, takenBack: [], composerDrafts: own ? { [replyDraftKey(ID)]: own } : {}, agentSessions: [chat([item])] })
  const asked: string[] = []
  const server: { answer: () => WaitingText } = { answer: () => removed }
  const read = async (id: string) => {
    asked.push(id)
    return server.answer()
  }
  const settle = async (page: Page, line: WaitingItem[], activities = [opening]) => {
    update({ agentSessions: [chat(line, activities)] })
    tendLine(getState())
    page.tendEdits(getState(), read)
    await rest()
  }
  return { tab, device, asked, server, read, settle }
}

const rest = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }
const giveUp = (page: Page, read: (id: string) => Promise<WaitingText>, insteadOf: string[] = []) => {
  page.beginEdit('req-1', { session: ID, id: 'wait-1', insteadOf })
  page.leaveEdit('req-1', read)
}

for (const isLoaded of [true, false]) {
  test(`words come back once, before what is there, when a message is taken back after Edit gave up, ${isLoaded ? 'loaded' : 'not loaded'} before`, async t => {
    const { read, settle, asked } = open(t, 'See you there.')
    const page = await openPage()
    if (isLoaded) readText(ID, item, { ...removed, state: 'handed' })
    giveUp(page, read, ['req-0'])
    await settle(page, [item])
    assert.deepEqual([draft(), asked], ['See you there.', []])
    await settle(page, [])
    await settle(page, [])
    assert.equal(draft(), `${WORDS}\n\nSee you there.`)
    assert.deepEqual(extrasOf(replyDraftKey(ID)).insteadOf, ['req-0', 'req-1'])
    assert.deepEqual(extrasOf(replyDraftKey(ID)).sources, ['doc-1'])
    assert.deepEqual(asked, ['wait-1'])
    assert.deepEqual(said.said, ['Your message was taken back. It is in the reply box now.'])
    assert.deepEqual(lineOf(getState().agentSessions[0]!, getState()), [])
  })
}

test('a message that was read after Edit gave up never reaches the reply box', async t => {
  for (const [name, isInThread] of [['the thread shows it', true], ['only the server says so', false]] as const) {
    await t.test(name, async one => {
      const { read, settle, server, tab } = open(one, 'See you there.')
      const page = await openPage()
      giveUp(page, read)
      server.answer = () => ({ ...removed, state: 'read' })
      await settle(page, [], isInThread ? [opening, later] : [opening])
      server.answer = () => removed
      await settle(page, [])
      assert.equal(draft(), 'See you there.')
      assert.equal(extrasOf(replyDraftKey(ID)).insteadOf, undefined)
      assert.equal(tab.get('legan.edits'), '{}')
    })
  }
})

test('the wish lasts over a reload, for both answers', async t => {
  for (const state of ['removed', 'read'] as const) {
    await t.test(state, async one => {
      const { settle, server } = open(one)
      const before = await openPage()
      before.beginEdit('req-1', { session: ID, id: 'wait-1', insteadOf: [] })
      const after = await openPage()
      server.answer = () => ({ ...removed, state })
      await settle(after, [item])
      assert.equal(draft(), '')
      await settle(after, [])
      await settle(await openPage(), [])
      assert.equal(draft(), state === 'removed' ? WORDS : '')
    })
  }
})

test('a reload in the moment the words appear finds them once, with the wish gone and the mark set', async t => {
  const { read, settle, tab, device } = open(t, 'See you there.', true)
  const keep = () => keepDrafts({ store: { getState, subscribe, update: next => update(next as Parameters<typeof update>[0]) }, storage: localStorage, account: 'mv' })
  keep()
  const page = await openPage()
  giveUp(page, read)
  await settle(page, [])
  assert.equal(draft(), `${WORDS}\n\nSee you there.`)
  assert.deepEqual([tab.get('legan.edits'), device.get('legan.drafts.back')], ['{}', '["edit:req-1"]'])
  endDrafts()
  update({ composerDrafts: {} })
  keep()
  await settle(await openPage(), [])
  assert.equal(draft(), `${WORDS}\n\nSee you there.`)
  assert.deepEqual(extrasOf(replyDraftKey(ID)).insteadOf, ['req-1'])
})

test('a request that is already replaced is named once', t => {
  open(t)
  for (const insteadOf of [['req-0', 'req-1'], ['req-1']]) backToBox(ID, { text: WORDS, quote: null, with: { insteadOf } })
  assert.deepEqual(extrasOf(replyDraftKey(ID)).insteadOf, ['req-0', 'req-1'])
})

test('Remove after Edit gave up means gone, so no words come back', async t => {
  const { read, settle, asked } = open(t, 'See you there.')
  const page = await openPage()
  giveUp(page, read)
  page.forgetEdit('req-1')
  await settle(page, [])
  assert.deepEqual([draft(), asked], ['See you there.', []])
})

test('only the window where Edit was pressed gets the words, and a copy of that window does not add them again', async t => {
  const { read, settle, tab } = open(t)
  giveUp(await openPage(), read)
  memory().as('sessionStorage')
  await settle(await openPage(), [])
  assert.equal(draft(), '')
  tab.as('sessionStorage')
  const [own, copy] = [await openPage(), await openPage()]
  await settle(own, [])
  await settle(copy, [])
  assert.equal(draft(), WORDS)
})

test('a message that nobody can say was read ends the wish, and so does one whose text is gone', async t => {
  const { read, settle, asked, server, tab } = open(t)
  const page = await openPage()
  giveUp(page, read)
  await settle(page, [{ ...item, state: 'unclear' }])
  assert.deepEqual([asked, tab.get('legan.edits')], [[], '{}'])
  for (const answer of [() => ({ ...removed, text: '', sent: {} }), () => { throw new ApiError({ code: 'not_found', message: 'Nothing is here.', status: 404 }) }]) {
    update({ agentSessions: [chat([item])] })
    giveUp(page, read)
    server.answer = answer
    await settle(page, [])
    assert.deepEqual([draft(), said.said, tab.get('legan.edits')], ['', [], '{}'])
  }
})

test('without an answer it asks again after a while, not at each change', async t => {
  const { read, settle, asked, server } = open(t)
  const page = await openPage()
  giveUp(page, read)
  server.answer = () => { throw new Error('No connection') }
  await settle(page, [])
  await settle(page, [])
  assert.equal(asked.length, 1)
  server.answer = () => removed
  t.mock.timers.tick(5000)
  await rest()
  assert.deepEqual([asked.length, draft()], [2, WORDS])
})

test('while the page still waits for the answer itself, nothing is added beside it', async t => {
  const { settle, asked } = open(t)
  const page = await openPage()
  page.beginEdit('req-1', { session: ID, id: 'wait-1', insteadOf: [] })
  await settle(page, [])
  page.forgetEdit('req-1')
  await settle(page, [])
  assert.deepEqual([asked, draft()], [[], ''])
})

test('a lost removal response leaves a saved edit with the original choices after reload', async t => {
  open(t, '', true)
  const keep = () => keepDrafts({ store: { getState, subscribe, update: next => update(next as Parameters<typeof update>[0]) }, storage: localStorage, account: 'mv' })
  keep()
  const page = await openPage()
  const original = { agent: 'claude', model: 'opus', machineId: 'desk', pick: { agent: 'claude', source: 'claude/default', account: 'main' }, documentId: 'plan' } as const
  const message: WaitingText = { ...removed, state: 'waiting', sent: { ...original, sources: ['doc-1'], files: [{ fileId: 'file-1', name: 'plan.txt', size: 123 }] } }
  let atRemoval: unknown
  const box = replyDraftKey(ID)
  await page.editWaiting(ID, message, async () => message, async () => {
    atRemoval = [storedDraft(box), savedFiles(storedDraft(filesKey(box)) ?? '').map(file => file.fileId)]
    throw new Error('Offline')
  }, () => {})
  assert.deepEqual(atRemoval, [WORDS, ['file-1']])
  endDrafts()
  update({ composerDrafts: {}, waitingTexts: {}, agentSessions: [chat([])] })
  keep()
  assert.equal(draft(), WORDS)
  assert.deepEqual(savedFiles(getState().composerDrafts?.[filesKey(box)] ?? '').map(file => file.fileId), ['file-1'])
  const extras = extrasOf(box)
  assert.deepEqual([extras.insteadOf, extras.sources, extras.original], [['req-1'], ['doc-1'], original])
  assert.match(said.said[0]!, /draft is saved/)
})

const waiting: WaitingText = { ...removed, state: 'waiting' }
const LOST = async () => { throw new Error('Offline') }
const answers = (state: WaitingText['state'], withoutQuotes?: true) => async (): Promise<WaitingText> => ({ ...removed, state, ...(withoutQuotes && { withoutQuotes }) })

for (const [name, read, remove, calls, words, says] of [
  ['the message can not be loaded', LOST, answers('removed'), [], '', /couldn’t load/],
  ['the message has changed', answers('handed'), answers('removed'), [], '', /has changed/],
  ['the message is removed', answers('waiting'), answers('removed'), ['focus', 'remove'], WORDS, null],
  ['the message is removed, and a quote is closed', answers('waiting', true), answers('removed'), ['focus', 'remove'], WORDS, /quoted is no longer open/],
  ['the message is not removed', answers('waiting'), answers('started'), ['focus', 'remove'], WORDS, /before sending it again/],
] as const) test('Edit says what happened when ' + name, async t => {
  open(t)
  const page = await openPage()
  const done: string[] = []
  await page.editWaiting(ID, waiting, read, async () => {
    done.push('remove')
    return remove()
  }, () => { done.push('focus') })
  assert.deepEqual([done, draft()], [calls, words])
  assert.equal(said.said.length, says ? 1 : 0)
  if (says) assert.match(said.said[0]!, says)
})

test('Edit leaves the message in the chat when the browser can not save the draft', async t => {
  const { device } = open(t, '', true)
  keepDrafts({ store: { getState, subscribe, update: next => update(next as Parameters<typeof update>[0]) }, storage: localStorage, account: 'mv' })
  const page = await openPage()
  device.set = () => { throw new Error('Full') }
  let removals = 0
  await page.editWaiting(ID, waiting, async () => waiting, async () => {
    removals++
    return removed
  }, () => {})
  assert.deepEqual([removals, draft()], [0, WORDS])
  assert.match(said.said[0]!, /still in the chat/)
})
