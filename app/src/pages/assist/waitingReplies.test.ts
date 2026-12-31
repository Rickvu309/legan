import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { setImmediate as settled } from 'node:timers/promises'
import type { AgentSession, MessageWriter, RunState } from '../../../../shared/index.ts'

const standIns = new Map([
  ['/lib/mode.ts', 'export const remoteMode = () => true, shownHost = () => ""'],
  ['/design-system/index.ts', 'export const statusLabel = id => id, confirmDialog = async () => true, toast = () => {}'],
  ['/lib/router.ts', 'export const getRoute = () => ({ path: "" }), navigate = () => {}'],
  ['/lib/agent/agentTransport.ts', 'export const transport = {}'],
  ['/lib/remote/index.ts', `export { ApiError } from '${new URL('../../lib/remote/api.ts', import.meta.url).href}'; export const remote = () => null, newRequestId = () => crypto.randomUUID(), api = () => { throw Error() }, flushDocument = () => null`],
  ['/workspace/documents/index.ts', 'export const flushOpenEdits = () => {}'],
  ['/workspace/documents/documentBlocks.ts', 'export const blockLines = () => []'],
  ['/assist/keptUploads.ts', 'export const fileGone = () => false, filesKey = key => key, putBackFiles = () => {}, savedFiles = () => []'],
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
const { followUp } = await import('./sessions.ts')
const { scriptLocks } = await import('./sendLock.ts')
const { discardReply, editReply, keptReplies, needsEdit, olderKey, replyDraftKey, scriptRuns } = await import('./replies.ts')
const { scriptDraftOwner } = await import('./putBackOnce.ts')
const { saveDraft } = await import('../../lib/drafts.ts')
const { endDrafts, keepDrafts } = await import('../../lib/remote/testing/unsent.ts')
const { forgetWaiting, goesOnByItself } = await import('./waitingReplies.ts')
hooks.deregister()

const ID = 'ses-main'
const at = new Date(Date.now() - 60_000).toISOString()
type Turn = { id: string; state: RunState; by?: MessageWriter; interrupted?: true; requestId?: string }
const LEGAN: MessageWriter = { by: 'legan' }
const chatOf = (turns: readonly Turn[], id = ID): AgentSession => ({
  id, title: 'Trip', issue: null, document: null, project: null, agent: 'claude', creator: 'mv', createdAt: at, sessionId: null, plan: null,
  runs: turns.map(({ id: run, state, interrupted, requestId }) => ({ id: run, state, ...(requestId && { requestId }), startedAt: at, agent: 'claude', model: 'sonnet', ...(interrupted && { interrupted }) })),
  activities: turns.map(({ id: run, by }) => ({ id: `${run}-ask`, runId: run, at, type: 'prompt', body: 'Go on', ...(by && { by }) })),
})
const FIRST: Turn = { id: 'run-1', state: 'done' }
const own = (state: RunState, more: Partial<Turn> = {}): Turn => ({ id: 'wake-1', state, by: LEGAN, ...more })
const sub = chatOf([{ id: 'sub-1', state: 'done', by: { by: 'agent', chat: ID } }], 'ses-sub')

function open(t: { after(fn: () => void): void }, ...turns: Turn[]) {
  const stored = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: Object.defineProperties({}, {
    length: { get: () => stored.size }, key: { value: (i: number) => [...stored.keys()][i] ?? null }, getItem: { value: (key: string) => stored.get(key) ?? null }, setItem: { value: (key: string, value: string) => stored.set(key, value) }, removeItem: { value: (key: string) => stored.delete(key) },
  }) })
  const sent: { requestId: string; message: string }[] = []
  const server = { busy: false }
  scriptLocks(null)
  scriptDraftOwner('mv')
  scriptRuns({ start: async (input: { requestId: string; message: string }) => {
    sent.push(input)
    if (server.busy) throw Object.assign(new Error('Legan is still working on this.'), { status: 409, code: 'session_busy' })
    return { id: `run-of-${input.requestId}`, state: 'queued' }
  } } as unknown as Parameters<typeof scriptRuns>[0])
  t.after(() => {
    endDrafts()
    for (const [, { requestId }] of keptReplies(getState())) forgetWaiting(requestId)
    update({ composerDrafts: {}, agentSessions: [] })
    scriptRuns(null)
    scriptLocks(undefined)
    scriptDraftOwner(undefined)
  })
  update({
    session: { me: 'mv', signedIn: true }, people: [{ id: 'mv', role: 'Admin' }], settings: { agent: { enabled: true } }, inbox: [], remote: { status: 'live' },
    agentSessions: [chatOf(turns)], stoppedWork: {}, pendingWork: {}, pendingReplies: {}, olderReplies: {}, refusedRuns: {}, rerunning: {}, composerDrafts: {}, projects: [], teams: [], documents: [], connections: [], activity: {}, agentAccounts: [], agentRuns: [], issues: [],
    computers: [{ id: 'laptop', name: 'Laptop', status: 'online', lastSeenAt: at, agents: [{ agent: 'claude', state: 'ready', version: '9.0.0' }] }],
    computer: { status: 'online', name: 'Laptop', agent: 'claude', agents: { claude: { version: '9.0.0', state: 'ready' } }, enabled: {}, models: {} },
  } as unknown as Parameters<typeof update>[0])
  const now = async (...next: Turn[]) => { update({ agentSessions: [chatOf(next), sub] }); await settled(); await settled() }
  const kept = () => keptReplies(getState()).map(([, reply]) => [reply.text, reply.reason])
  const reload = () => {
    for (const [, { requestId }] of keptReplies(getState())) forgetWaiting(requestId)
    update({ pendingReplies: {}, olderReplies: {} })
  }
  let page = new EventTarget()
  const openPage = () => {
    page = new EventTarget()
    keepDrafts({ store: { getState, subscribe, update: next => update(next as Parameters<typeof update>[0]) }, storage: localStorage, account: 'mv', page })
  }
  const closePage = () => {
    page.dispatchEvent(new Event('pagehide'))
    endDrafts()
    const requests = keptReplies(getState()).map(([, { requestId }]) => requestId)
    update({ agentSessions: [], composerDrafts: {}, pendingReplies: {}, olderReplies: {}, remote: { status: 'offline' } } as unknown as Parameters<typeof update>[0])
    requests.forEach(forgetWaiting)
  }
  const openAgain = async (...next: Turn[]) => {
    openPage()
    await now(...next)
    update({ remote: { status: 'live' } } as unknown as Parameters<typeof update>[0])
    await settled()
  }
  return { sent, server, now, kept, reload, openPage, closePage, openAgain, texts: () => sent.map(({ message }) => message) }
}

test('words written while Legan goes on by itself wait, and go once when it is done', async t => {
  const { now, kept, texts } = open(t, FIRST, own('running'))
  assert.equal(followUp(ID, 'Prefer the train'), true)
  assert.deepEqual([kept(), texts()], [[['Prefer the train', 'waits']], []])
  await now(FIRST, own('stopping'))
  assert.deepEqual(texts(), [])
  await now(FIRST, own('done'))
  await now(FIRST, own('done'))
  assert.deepEqual([kept(), texts()], [[], ['Prefer the train']])
})

test('while that turn has not begun, the words go at once and take its place', async t => {
  const { kept, texts } = open(t, FIRST, own('queued'))
  assert.equal(followUp(ID, 'Prefer the train'), true)
  await settled()
  assert.deepEqual([kept(), texts()], [[], ['Prefer the train']])
})

test('an ordinary turn takes no words before it ends, as before', t => {
  const { kept, texts } = open(t, { id: 'run-1', state: 'running' })
  assert.equal(followUp(ID, 'Prefer the train'), false)
  assert.deepEqual([kept(), texts()], [[], []])
})

test('two messages go one after the other', async t => {
  const { now, kept, texts, sent } = open(t, FIRST, own('running'))
  followUp(ID, 'First')
  followUp(ID, 'Second')
  await now(FIRST, own('done'))
  assert.deepEqual([kept(), texts()], [[['Second', 'waits']], ['First']])
  const next = { id: `run-of-${sent[0]!.requestId}`, state: 'running' as const, requestId: sent[0]!.requestId }
  await now(FIRST, own('done'), next)
  assert.deepEqual(texts(), ['First'])
  await now(FIRST, own('done'), { ...next, state: 'done' })
  assert.deepEqual([kept(), texts()], [[], ['First', 'Second']])
})

for (const [name, end, reason, edits] of [
  ['asks something, the words are never its answer', own('waiting_input'), null, true],
  ['is stopped by the person, the words are not sent', own('stopped'), 'stopped', false],
] as const) test(`when that turn ${name}`, async t => {
  const { now, kept, texts } = open(t, FIRST, own('running'))
  followUp(ID, 'Prefer the train')
  await now(FIRST, end)
  assert.deepEqual([kept(), texts()], [[['Prefer the train', reason]], []])
  assert.equal(needsEdit(chatOf([FIRST, end]), keptReplies(getState())[0]![1]), edits)
})

for (const [name, end] of [['fails', own('failed')], ['is stopped by the computer', own('stopped', { interrupted: true })]] as const) test(`when that turn ${name}, the words go`, async t => {
  const { now, texts } = open(t, FIRST, own('running'))
  followUp(ID, 'Prefer the train')
  await now(FIRST, end)
  assert.deepEqual(texts(), ['Prefer the train'])
})

test('after a reload the words still wait, and go when the turn ends', async t => {
  const { now, kept, texts, reload } = open(t, FIRST, own('running'))
  followUp(ID, 'Prefer the train')
  reload()
  assert.deepEqual(kept(), [['Prefer the train', 'waits']])
  await now(FIRST, own('done'))
  assert.deepEqual(texts(), ['Prefer the train'])
})

test('a page that opens after the turn ended sends no old words by itself', async t => {
  const { now, kept, texts, reload } = open(t, FIRST, own('running'))
  followUp(ID, 'Prefer the train')
  update({ remote: { status: 'offline' } } as unknown as Parameters<typeof update>[0])
  reload()
  await now(FIRST, own('done'))
  assert.deepEqual([kept(), texts()], [[['Prefer the train', 'waits']], []], 'nothing is decided from an old copy')
  update({ remote: { status: 'live' } } as unknown as Parameters<typeof update>[0])
  await settled()
  assert.deepEqual([kept(), texts()], [[['Prefer the train', null]], []])
})

const box = () => getState().composerDrafts[replyDraftKey(ID)] ?? ''
const WORDS = 'Ưu tiên tàu hỏa,\nkhông bay trước 7 giờ'

test('a page closed right after the words were written has them again when it opens, still waiting, and they go once', async t => {
  const { sent, now, kept, texts, openPage, closePage, openAgain } = open(t, FIRST, own('running'))
  openPage()
  saveDraft(replyDraftKey(ID), WORDS)
  followUp(ID, WORDS, { sources: ['doc-1'], files: [{ fileId: 'file-1', name: 'stock.csv' }] })
  assert.equal(box(), '')
  closePage()
  assert.deepEqual([kept(), texts()], [[], []])
  await openAgain(FIRST, own('running'))
  assert.deepEqual([kept(), box(), texts()], [[[WORDS, 'waits']], '', []])
  closePage()
  await openAgain(FIRST, own('running'))
  await now(FIRST, own('done'))
  await now(FIRST, own('done'))
  assert.deepEqual([kept(), texts()], [[], [WORDS]])
  const { sources, files } = sent[0] as unknown as { sources: string[]; files: { fileId: string }[] }
  assert.deepEqual([sources, files.map(({ fileId }) => fileId)], [['doc-1'], ['file-1']])
})

test('a page opened after that turn ended shows the words as not sent, and they can go back into the box', async t => {
  const { kept, texts, openPage, closePage, openAgain } = open(t, FIRST, own('running'))
  openPage()
  followUp(ID, WORDS)
  closePage()
  await openAgain(FIRST, own('done'))
  assert.deepEqual([kept(), texts()], [[[WORDS, null]], []])
  closePage()
  await openAgain(FIRST, own('done'))
  assert.deepEqual([kept(), texts()], [[[WORDS, null]], []])
  editReply(ID, keptReplies(getState())[0]![1].requestId)
  assert.deepEqual([kept(), box()], [[], WORDS])
})

test('words written during an ordinary turn stay in the box, also when the page is closed', async t => {
  const { kept, texts, openPage, closePage, openAgain } = open(t, { id: 'run-1', state: 'running' })
  openPage()
  saveDraft(replyDraftKey(ID), WORDS)
  assert.equal(followUp(ID, WORDS), false)
  closePage()
  assert.equal(box(), '')
  await openAgain({ id: 'run-1', state: 'done' })
  assert.deepEqual([box(), kept(), texts()], [WORDS, [], []])
})

test('a page that was open and lost its connection sends them when it is back', async t => {
  const { now, texts } = open(t, FIRST, own('running'))
  followUp(ID, 'Prefer the train')
  update({ remote: { status: 'offline' } } as unknown as Parameters<typeof update>[0])
  await now(FIRST, own('done'))
  assert.deepEqual(texts(), [])
  update({ remote: { status: 'live' } } as unknown as Parameters<typeof update>[0])
  await settled()
  assert.deepEqual(texts(), ['Prefer the train'])
})

test('a turn the page did not know yet makes the words wait for it, and they are not sent again and again', async t => {
  const { now, kept, texts, server } = open(t, FIRST)
  await now(FIRST)
  server.busy = true
  followUp(ID, 'Prefer the train')
  await settled()
  await now(FIRST)
  await now(FIRST)
  assert.deepEqual([kept(), texts()], [[['Prefer the train', 'waits']], ['Prefer the train']])
  await now(FIRST, own('running'))
  server.busy = false
  await now(FIRST, own('done'))
  assert.deepEqual([kept(), texts()], [[], ['Prefer the train', 'Prefer the train']])
})

test('discarded words are never sent', async t => {
  const { now, kept, texts } = open(t, FIRST, own('running'))
  followUp(ID, 'Prefer the train')
  discardReply(ID, keptReplies(getState())[0]![1].requestId)
  await now(FIRST, own('done'))
  assert.deepEqual([kept(), texts()], [[], []])
})

test('words discarded in another tab are not sent from this one', async t => {
  const { now, texts } = open(t, FIRST, own('running'))
  followUp(ID, 'Prefer the train')
  const key = olderKey(ID, keptReplies(getState())[0]![1].requestId)
  const name = `legan.drafts.one.mv.composerDrafts.${key}`
  const storage = globalThis.localStorage as unknown as Record<string, unknown>
  storage[name] = ''
  localStorage.setItem(name, JSON.stringify({ composerDrafts: { [key]: 'kept' } }))
  await now(FIRST, own('running'))
  delete storage[name]
  await now(FIRST, own('done'))
  assert.deepEqual(texts(), [])
})

test('only a turn that Legan began by itself counts, and not one that is stopping', () => {
  assert.deepEqual([own('queued'), own('running'), own('stopping'), own('done'), FIRST, { id: 'r', state: 'running' as const }, { id: 'r', state: 'running' as const, by: { by: 'agent', chat: 'x' } as const }].map(turn => goesOnByItself(chatOf([turn]))), ['waiting', 'working', null, null, null, null, null])
})
