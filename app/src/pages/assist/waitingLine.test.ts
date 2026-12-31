import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { setImmediate as settled } from 'node:timers/promises'
import type { AgentSession, RunState, WaitingItem } from '../../../../shared/index.ts'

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
const { getState, update } = await import('../../lib/store.ts')
const { followUp } = await import('./sessions.ts')
const { scriptLocks } = await import('./sendLock.ts')
const { backToBox, keptReplies, replyDraftKey, scriptRuns } = await import('./replies.ts')
const { scriptDraftOwner } = await import('./putBackOnce.ts')
const { saveDraft } = await import('../../lib/drafts.ts')
const { typeDraft } = await import('./keptExtras.ts')
const { endDrafts } = await import('../../lib/remote/testing/unsent.ts')
const { lineOf, othersLine, setTaken, takesLine, whyWaits } = await import('./waitingLine.ts')
hooks.deregister()

const ID = 'ses-main'
const at = new Date(Date.now() - 60_000).toISOString()
const chatOf = (state: RunState, line: WaitingItem[] = []): AgentSession => ({
  id: ID, title: 'Trip', issue: null, document: null, project: null, agent: 'claude', creator: 'mv', createdAt: at, sessionId: null, plan: null, line,
  runs: [{ id: 'run-1', state, startedAt: at, agent: 'claude', model: 'sonnet' }], activities: [{ id: 'ask', runId: 'run-1', at, type: 'prompt', body: 'Plan it' }],
})
const item = (id: string, state: WaitingItem['state'] = 'waiting', more: Partial<WaitingItem> = {}): WaitingItem => ({ id: `wait-${id}`, requestId: id, at, state, ...more })

type Sent = { requestId: string; message: string; waits?: true; insteadOf?: string[] }

function open(t: { after(fn: () => void): void }, state: RunState, more: object = {}) {
  const stored = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key), key: () => null, length: 0 } })
  const sent: Sent[] = []
  const answers: { give: (answer?: object) => void; fail: (error: object) => void }[] = []
  scriptLocks(null)
  scriptDraftOwner('mv')
  scriptRuns({ start: (input: Sent) => new Promise((resolve, reject) => {
    sent.push(input)
    answers.push({ give: answer => resolve(answer ?? { waiting: { id: `wait-${input.requestId}`, requestId: input.requestId, state: 'waiting' } }), fail: error => reject(Object.assign(new Error('No.'), error)) })
  }) } as unknown as Parameters<typeof scriptRuns>[0])
  t.after(() => {
    endDrafts()
    update({ composerDrafts: {}, agentSessions: [], waitingTexts: {}, takenBack: [], linesUp: false })
    scriptRuns(null)
    scriptLocks(undefined)
    scriptDraftOwner(undefined)
  })
  update({
    session: { me: 'mv', signedIn: true }, people: [{ id: 'mv', role: 'Admin' }], settings: { agent: { enabled: true } }, inbox: [], remote: { status: 'live' }, linesUp: true, waitingTexts: {}, takenBack: [],
    agentSessions: [chatOf(state)], stoppedWork: {}, pendingWork: {}, pendingReplies: {}, olderReplies: {}, refusedRuns: {}, rerunning: {}, composerDrafts: {}, projects: [], teams: [], documents: [], connections: [], activity: {}, agentAccounts: [], agentRuns: [], issues: [],
    computers: [{ id: 'laptop', name: 'Laptop', status: 'online', lastSeenAt: at, agents: [{ agent: 'claude', state: 'ready', version: '9.0.0' }] }],
    computer: { status: 'online', name: 'Laptop', agent: 'claude', agents: { claude: { version: '9.0.0', state: 'ready' } }, enabled: {}, models: {} }, ...more,
  } as unknown as Parameters<typeof update>[0])
  return { sent, answers }
}
const chat = () => getState().agentSessions[0]!
const shown = () => lineOf(chat(), getState()).map(({ requestId }) => getState().waitingTexts?.[requestId]?.text)
const kept = () => keptReplies(getState()).map(([, { text, reason }]) => [text, reason])

test('a message written while Legan works stands in the chat at once, and waits on the server', async t => {
  const { sent, answers } = open(t, 'running')
  assert.equal(followUp(ID, 'By train'), true)
  assert.equal(getState().olderReplies?.[keptReplies(getState())[0]![1].requestId]?.reason, 'sending')
  await settled()
  assert.deepEqual(sent.map(({ message, waits }) => [message, waits]), [['By train', true]])
  answers[0]!.give()
  await settled()
  assert.deepEqual([kept(), shown()], [[], ['By train']])
  const { requestId } = sent[0]!
  update({ agentSessions: [chatOf('running', [item(requestId)])] })
  assert.deepEqual(shown(), ['By train'])
  update({ agentSessions: [chatOf('running')] })
  assert.deepEqual(shown(), [], 'once the server had it in the chat, only the server says that it waits')
})

test('two messages go one after the other, in the order in which they were written', async t => {
  const { sent, answers } = open(t, 'running')
  followUp(ID, 'First')
  followUp(ID, 'Second')
  await settled()
  assert.deepEqual(sent.map(({ message }) => message), ['First'])
  answers[0]!.give()
  await settled()
  assert.deepEqual(sent.map(({ message }) => message), ['First', 'Second'])
  answers[1]!.give()
  await settled()
  assert.deepEqual(shown(), ['First', 'Second'])
})

test('a second message right after the first in a chat that does nothing waits behind it', async t => {
  const { sent, answers } = open(t, 'done')
  followUp(ID, 'First')
  assert.equal(followUp(ID, 'Second'), true)
  await settled()
  assert.deepEqual(sent.map(({ message, waits }) => [message, waits]), [['First', true]])
  answers[0]!.give({ id: 'run-2', state: 'queued' })
  await settled()
  assert.deepEqual(sent.map(({ message }) => message), ['First', 'Second'])
  answers[1]!.give()
  await settled()
})

test('a chat that turned out to be busy keeps the message in the line, and not twice', async t => {
  const { answers } = open(t, 'done')
  followUp(ID, 'By train')
  await settled()
  answers[0]!.give()
  await settled()
  assert.deepEqual([getState().pendingReplies?.[ID], kept(), shown()], [undefined, [], ['By train']])
})

test('a message that did not reach the server stays with the person, says why, and lets the next one go', async t => {
  const { sent, answers } = open(t, 'running')
  followUp(ID, 'First')
  followUp(ID, 'Second')
  await settled()
  answers[0]!.fail({ status: 409, code: 'line_full', message: '20 messages already wait in this chat.' })
  await settled()
  const failed = getState().olderReplies![sent[0]!.requestId]!
  assert.deepEqual([failed.text, failed.state, failed.note], ['First', 'failed', '20 messages already wait in this chat.'])
  assert.equal(sent[1]?.message, 'Second')
  answers[1]!.give()
  await settled()
})

test('an edited message names all that it replaces, and a cleared box starts anew', async t => {
  const { sent, answers } = open(t, 'running')
  const back = () => backToBox(ID, { text: 'By train', quote: null, with: { insteadOf: ['old-1', 'old-2'] } })
  back()
  saveDraft(replyDraftKey(ID), 'By bus')
  followUp(ID, 'By bus')
  await settled()
  assert.deepEqual(sent[0]?.insteadOf, ['old-1', 'old-2'])
  answers[0]!.give()
  await settled()
  back()
  typeDraft(replyDraftKey(ID), '')
  typeDraft(replyDraftKey(ID), 'Something else')
  followUp(ID, 'Something else')
  await settled()
  assert.equal(sent[1]?.insteadOf, undefined)
  answers[1]!.give()
  await settled()
})

test('a build, a chat of another person and a server without the line take no waiting message', t => {
  open(t, 'running')
  assert.equal(takesLine(chat()), true)
  update({ linesUp: false })
  assert.equal(takesLine(chat()), false)
  assert.equal(followUp(ID, 'By train'), false)
  update({ linesUp: true, agentRuns: [{ id: 'run-1', work: { action: 'build' } }] } as unknown as Parameters<typeof update>[0])
  assert.equal(takesLine(chat()), false)
  update(s => ({ agentRuns: [], workspace: { ...s.workspace, isShared: true } }))
  assert.equal(takesLine(chat()), false)
  update(s => ({ workspace: { ...s.workspace, isShared: false } }))
})

test('a message taken back leaves the chat at once, and is there again when that failed', t => {
  open(t, 'running')
  update({ agentSessions: [chatOf('running', [item('a'), item('b')])] })
  const ids = () => lineOf(chat(), getState()).map(({ requestId }) => requestId)
  setTaken('a', true)
  assert.deepEqual(ids(), ['b'])
  setTaken('a', false)
  assert.deepEqual(ids(), ['a', 'b'])
})

test('each waiting message says what it waits for, and offers Send only when nothing else starts it', () => {
  const says = (state: RunState, one = item('a'), line = [one]) => Object.values(whyWaits(one, chatOf(state), line))
  assert.deepEqual(says('running'), ['Waits until Legan is done.', false])
  assert.deepEqual(says('waiting_input'), ['Waits until you answer.', false])
  assert.deepEqual(says('waiting_input', item('a', 'paused')), ['Waits until you answer.', false])
  assert.deepEqual(says('done'), ['Starts in a moment.', false])
  assert.deepEqual(says('failed'), ['Waits, because the work before it failed.', true])
  const second = item('b')
  assert.deepEqual(says('failed', second, [item('a'), second]), ['Waits, because the work before it failed.', false])
  assert.deepEqual(says('failed', second, [item('a', 'paused'), second]), ['Waits, because the work before it failed.', true])
  assert.deepEqual(says('lost'), ['Waits, because the computer lost contact.', true])
  assert.deepEqual(says('stopped', item('a', 'paused')), ['Waits, because you stopped Legan.', true])
  const [no, after] = [item('a', 'refused', { says: 'A file is gone.' }), item('b', 'paused')]
  assert.deepEqual(says('done', no, [no, after]), ['Not sent. A file is gone.', true])
  assert.deepEqual(says('done', after, [no, after]), ['Waits, because a message before it wasn’t sent.', true])
  assert.deepEqual([othersLine(1), othersLine(3)], ['A message waits.', '3 messages wait.'])
})
