import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test, { type TestContext } from 'node:test'
import { setImmediate as settled } from 'node:timers/promises'
import type { AppState } from '../../lib/store.ts'
import type { AgentSession, RunState, WaitingItem, WaitingText } from '../../../../shared/index.ts'

const standIns = new Map([
  ['/lib/mode.ts', 'export const remoteMode = () => true, shownHost = () => ""'],
  ['/design-system/index.ts', 'export const statusLabel = id => id, confirmDialog = async () => true, toast = text => { globalThis.said.push(text) }'],
  ['/lib/router.ts', 'export const getRoute = () => ({ path: "" }), navigate = () => {}'],
  ['/lib/agent/agentTransport.ts', 'export const transport = {}'],
  ['/lib/remote/index.ts', `export { ApiError } from '${new URL('../../lib/remote/api.ts', import.meta.url).href}'; export const remote = () => null, flushDrafts = () => true, newRequestId = () => crypto.randomUUID(), api = () => { throw Error() }, flushDocument = () => null, currentSaveState = () => ({ online: true })`],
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
const { getState, update } = await import('../../lib/store.ts')
const { ApiError } = await import('../../lib/remote/index.ts')
const { followUp, setSessionModel, stopRun, tryAgain } = await import('./sessions.ts')
const { scriptLocks } = await import('./sendLock.ts')
const { editReply, keptReplies, replyDraftKey, scriptRuns, sentAgainWith, unsentReply } = await import('./replies.ts')
const { scriptDraftOwner } = await import('./putBackOnce.ts')
const { editWaiting, putInBox } = await import('./lateEdit.ts')
const { takeBack } = await import('./takeBack.ts')
const { extrasOf, typeDraft } = await import('./keptExtras.ts')
const { filesKey, savedFiles } = await import('./keptUploads.ts')
const { endDrafts } = await import('../../lib/remote/testing/unsent.ts')
hooks.deregister()

type Sent = { requestId: string; message: string; duringRun?: string; insteadOf?: string[]; model?: string | null; documentId?: string | null; sources?: string[]; addedByHand?: string[] }
type Answer = { requestId: string; text: string; insteadOf?: string[]; pick?: object; sources?: string[]; addedByHand?: string[] }

const said = globalThis as unknown as { said: string[] }
const at = new Date(Date.now() - 60_000).toISOString()
let ID = ''

const chatOf = (state: RunState, line: WaitingItem[] = []): AgentSession => ({
  id: ID, title: 'Trip', issue: null, document: null, project: null, agent: 'claude', creator: 'mv', createdAt: at, sessionId: null, plan: null, line,
  runs: [{ id: 'run-1', state, startedAt: at, agent: 'claude', model: 'sonnet' }], activities: [{ id: 'ask', runId: 'run-1', at, type: 'prompt', body: 'Plan it' }],
})
const show = (state: RunState, line: WaitingItem[] = []) => update({ agentSessions: [chatOf(state, line)] })

function open(t: TestContext, state: RunState, waiting: object = {}) {
  ID = crypto.randomUUID()
  said.said = []
  const device = new Map<string, string>()
  const tab = new Map<string, string>()
  for (const [name, kept] of [['localStorage', device], ['sessionStorage', tab]] as const) Object.defineProperty(globalThis, name, { configurable: true, value: {
    getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value), removeItem: (key: string) => kept.delete(key), key: () => null, length: 0,
  } })
  const sent: Sent[] = []
  const answered: [run: string, input: Answer][] = []
  const refusals: object[] = []
  const answers: { give: (answer?: object) => void; fail: (error: object) => void }[] = []
  scriptLocks(null)
  scriptDraftOwner('mv')
  scriptRuns({
    waiting, stop: async () => ({}),
    answer: async (run: string, input: Answer) => {
      answered.push([run, input])
      const refused = refusals.shift()
      if (refused) throw Object.assign(new Error('No.'), refused)
      return { id: 'run-2', state: 'queued' }
    },
    start: (input: Sent) => new Promise((resolve, reject) => {
      sent.push(input)
      answers.push({ give: answer => resolve(answer ?? { id: 'run-2', state: 'queued' }), fail: error => reject(Object.assign(new Error('No.'), error)) })
    }),
  } as unknown as Parameters<typeof scriptRuns>[0])
  t.after(async () => {
    answers.forEach(({ give }) => give())
    await settled()
    endDrafts()
    update({ composerDrafts: {}, agentSessions: [], waitingTexts: {}, takenBack: [], linesUp: false })
    scriptRuns(null)
    scriptLocks(undefined)
    scriptDraftOwner(undefined)
  })
  update({
    session: { me: 'mv', signedIn: true }, people: [{ id: 'mv', role: 'Admin' }], settings: { agent: { enabled: true } }, inbox: [{ id: 'asks', session: ID, outcome: 'waiting_input', read: false }], remote: { status: 'live' }, linesUp: true, waitingTexts: {}, takenBack: [],
    agentSessions: [chatOf(state)], stoppedWork: {}, pendingWork: {}, pendingReplies: {}, olderReplies: {}, refusedRuns: {}, rerunning: {}, composerDrafts: {}, projects: [], teams: [], documents: [], connections: [], activity: {}, agentAccounts: [], agentRuns: [], issues: [],
    computers: [{ id: 'laptop', name: 'Laptop', status: 'online', lastSeenAt: at, agents: [{ agent: 'claude', state: 'ready', version: '9.0.0' }] }],
    computer: { status: 'online', name: 'Laptop', agent: 'claude', agents: { claude: { version: '9.0.0', state: 'ready' } }, enabled: {}, models: {} },
  } as unknown as Parameters<typeof update>[0])
  return { sent, answers, answered, refusals }
}

const box = () => replyDraftKey(ID)
const draft = () => getState().composerDrafts?.[box()] ?? ''
const WORDS = 'Choose hotels near the station.'
const handed: WaitingItem = { id: 'wait-one', requestId: 'one', at, state: 'handed', run: 'run-1' }
const textOf = (state: WaitingText['state']): WaitingText => ({ id: 'wait-one', requestId: 'one', state, text: WORDS, sent: { sources: ['doc-1'] } })
const sonnet = { agent: 'claude', model: 'sonnet', pick: { agent: 'claude', source: 'claude/first', model: 'sonnet' } } as const
const opus = { agent: 'claude', model: 'opus', pick: { agent: 'claude', source: 'claude/second', model: 'opus' } } as const

test('an edited message sent while Legan asks something is the answer and takes the place of the old one', async t => {
  const { sent, answered } = open(t, 'waiting_input')
  putInBox(ID, { text: 'By train', sent: { ...sonnet, sources: ['doc-3'] }, insteadOf: ['one'] })
  assert.equal(followUp(ID, draft()), true)
  await settled()
  const [[run, { requestId, ...input }] = ['', {} as Answer]] = answered
  assert.ok(requestId)
  assert.deepEqual([run, input, sent], ['run-1', { text: 'By train', insteadOf: ['one'], pick: sonnet.pick, sources: ['doc-3'] }, []])
  assert.deepEqual([draft(), getState().inbox.map(({ read }) => read)], ['', [true]])
})

test('the answer brings along a document that only the edited message had', async t => {
  const { answered } = open(t, 'waiting_input')
  putInBox(ID, { text: 'By train', sent: { ...sonnet, documentId: 'doc-1', sources: ['doc-3'] }, insteadOf: ['one'] })
  followUp(ID, draft())
  await settled()
  assert.deepEqual([answered[0]?.[1].sources, answered[0]?.[1].addedByHand], [['doc-3', 'doc-1'], ['doc-1']])
})

test('an answer goes with the model that the person changed in the reply box', async t => {
  const { answered } = open(t, 'waiting_input')
  setSessionModel(ID, 'haiku')
  followUp(ID, 'By train')
  await settled()
  assert.deepEqual(answered.map(([, { text, pick }]) => [text, pick]), [['By train', { agent: 'claude', model: 'haiku' }]])
})

test('an answer goes with the model that was picked for it alone', async t => {
  const { answered } = open(t, 'waiting_input')
  followUp(ID, 'By train', { touched: { agent: 'claude', model: 'haiku' } })
  await settled()
  assert.deepEqual(answered.map(([, { pick }]) => pick), [{ agent: 'claude', model: 'haiku' }])
})

test('a message goes on with the model that worked when the chosen one is no longer offered', async t => {
  const { sent } = open(t, 'succeeded')
  setSessionModel(ID, 'gone')
  followUp(ID, 'By train')
  await settled()
  assert.deepEqual(sent.map(({ message, model }) => [message, model]), [['By train', 'sonnet']])
})

test('an answer names no model when the box shows the one that asked', async t => {
  const { answered } = open(t, 'waiting_input')
  setSessionModel(ID, 'haiku')
  setSessionModel(ID, 'sonnet')
  followUp(ID, 'By train')
  await settled()
  assert.deepEqual(answered.map(([, input]) => Object.keys(input).toSorted()), [['requestId', 'text']])
})

test('the answer to a build names no model', async t => {
  const { answered } = open(t, 'waiting_input')
  update({ agentRuns: [{ id: 'run-1', work: { order: 'ORD-1', attempt: 1 } }] as unknown as NonNullable<AppState['agentRuns']> })
  t.after(() => update({ agentRuns: [] }))
  setSessionModel(ID, 'haiku')
  followUp(ID, 'By train')
  await settled()
  assert.deepEqual(answered.map(([, { pick }]) => pick), [undefined])
})

test('an answer does not bring along the document that is open beside the chat', async t => {
  const { answered } = open(t, 'waiting_input')
  followUp(ID, 'By train', { documentId: 'doc-1' })
  await settled()
  assert.deepEqual(answered.map(([, { sources, addedByHand }]) => [sources, addedByHand]), [[undefined, undefined]])
})

test('the document of the chat is not brought along as another one', async t => {
  const { answered } = open(t, 'waiting_input')
  update({ agentSessions: [{ ...chatOf('waiting_input'), document: 'doc-1' }] })
  putInBox(ID, { text: 'By train', sent: { ...sonnet, documentId: 'doc-1' }, insteadOf: ['one'] })
  followUp(ID, draft())
  await settled()
  assert.deepEqual([answered[0]?.[1].insteadOf, answered[0]?.[1].sources], [['one'], undefined])
})

test('an edited message that failed while Legan asks something is sent again as the same answer', async t => {
  const { sent, answered, refusals } = open(t, 'waiting_input')
  refusals.push({ network: true })
  putInBox(ID, { text: 'By train', sent: sonnet, insteadOf: ['one'] })
  followUp(ID, draft())
  await settled()
  const reply = keptReplies(getState())[0]![1]
  assert.deepEqual([reply.with?.insteadOf, reply.with?.original], [['one'], sonnet])
  followUp(ID, reply.text, sentAgainWith(reply))
  await settled()
  assert.equal(answered.length, 2)
  assert.deepEqual([answered[1], sent], [answered[0], []])
})

test('an edited message goes as the answer also while the computer is away', async t => {
  const { answered } = open(t, 'waiting_input')
  update(({ computers = [] }) => ({ computers: computers.map(one => ({ ...one, status: 'offline' as const })) }))
  putInBox(ID, { text: 'By train', sent: sonnet, insteadOf: ['one'] })
  assert.equal(followUp(ID, draft()), true)
  await settled()
  assert.deepEqual(answered.map(([, { insteadOf }]) => insteadOf), [['one']])
})

for (const code of ['not_waiting', 'run_superseded']) test(`when the question is answered elsewhere (${code}), the edited message still replaces the old one and takes its turn`, async t => {
  const { sent, answers, answered, refusals } = open(t, 'waiting_input')
  refusals.push({ status: 409, code })
  putInBox(ID, { text: 'By train', sent: { ...opus, sources: ['doc-3'] }, insteadOf: ['one'] })
  followUp(ID, draft())
  await settled()
  const { requestId } = answered[0]![1]
  assert.deepEqual(sent, [{ ...sent[0], ...opus, requestId, message: 'By train', insteadOf: ['one'], waits: true, sources: ['doc-3'] }])
  answers[0]!.give({ waiting: { id: 'wait-2', requestId, state: 'waiting' } })
  await settled()
  assert.deepEqual([draft(), keptReplies(getState())], ['', []])
})

test('an answer that came too late while the computer is away still replaces the old message when it is sent as a new one', async t => {
  const { sent, refusals } = open(t, 'waiting_input')
  const { computers = [] } = getState()
  refusals.push({ status: 409, code: 'not_waiting' })
  update({ computers: computers.map(one => ({ ...one, status: 'offline' as const })) })
  putInBox(ID, { text: 'By train', sent: sonnet, insteadOf: ['one'] })
  followUp(ID, draft())
  await settled()
  const reply = keptReplies(getState())[0]![1]
  assert.deepEqual([reply.reason, sent], ['refused', []])
  update({ computers })
  tryAgain(ID, reply)
  await settled()
  assert.deepEqual(sent.map(({ message, insteadOf }) => [message, insteadOf]), [['By train', ['one']]])
})

test('words that replace nothing are an answer as before', async t => {
  const { sent, answered, refusals } = open(t, 'waiting_input')
  refusals.push({ status: 409, code: 'not_waiting' })
  followUp(ID, 'By train')
  await settled()
  const { requestId } = answered[0]![1]
  assert.deepEqual([answered, sent, keptReplies(getState())[0]![1].reason], [[['run-1', { requestId, text: 'By train' }]], [], 'refused'])
})

test('Edit on a message that Legan has brings its words back later, also when the first answer is lost', async t => {
  open(t, 'running', { remove: async () => { throw new Error('offline') }, read: async () => textOf('removed') })
  show('running', [handed])
  assert.equal(await takeBack(ID, handed, true), null)
  show('running', [{ ...handed, leaving: true }])
  await settled()
  assert.equal(draft(), '')
  show('running')
  await settled()
  await settled()
  assert.deepEqual([draft(), extrasOf(box()).insteadOf, extrasOf(box()).sources], [WORDS, ['one'], ['doc-1']])
})

test('Edit whose answer is lost brings nothing into the box when Legan reads the message after all', async t => {
  open(t, 'running', { remove: async () => { throw new Error('offline') }, read: async () => textOf('read') })
  show('running', [handed])
  await takeBack(ID, handed, true)
  show('running')
  await settled()
  await settled()
  assert.equal(draft(), '')
})

for (const how of ['Remove', 'a refused Edit']) test(how + ' of a message that Legan has leaves nothing to come back later', async t => {
  open(t, 'running', { remove: async () => { throw how === 'Remove' ? new Error('offline') : new ApiError({ code: 'already_given', status: 409 }) }, read: async () => textOf('removed') })
  show('running', [handed])
  await takeBack(ID, handed, how !== 'Remove')
  show('running')
  await settled()
  await settled()
  assert.equal(draft(), '')
})

test('a second Edit after a lost answer puts the words into the box once', async t => {
  open(t, 'running', { remove: async () => { throw new Error('offline') }, read: async () => textOf('removed') })
  show('running', [handed])
  await takeBack(ID, handed, true)
  const waits: WaitingItem = { id: handed.id, requestId: handed.requestId, at, state: 'waiting' }
  show('done', [waits])
  await editWaiting(ID, waits, async () => textOf('waiting'), async () => textOf('removed'), () => {})
  show('done')
  await settled()
  await settled()
  assert.equal(draft(), WORDS)
})

test('a second edit joins the words, the files and the sources, and the choices of the box stay', t => {
  open(t, 'running')
  putInBox(ID, { text: 'First', sent: { ...sonnet, documentId: 'doc-1', sources: ['doc-3'], files: [{ fileId: 'file-1', name: 'one.txt' }] }, insteadOf: ['one'] })
  setSessionModel(ID, 'haiku')
  said.said = []
  putInBox(ID, { text: 'Second', sent: { ...opus, documentId: 'doc-2', sources: ['doc-4'], files: [{ fileId: 'file-2', name: 'two.txt' }] }, insteadOf: ['two'] })
  const { original, sources, addedByHand, insteadOf } = extrasOf(box())
  assert.deepEqual([draft(), insteadOf?.toSorted(), original?.model, original?.documentId], ['Second\n\nFirst', ['one', 'two'], 'haiku', 'doc-1'])
  assert.deepEqual([sources.toSorted(), addedByHand], [['doc-2', 'doc-3', 'doc-4'], ['doc-2']])
  assert.deepEqual(savedFiles(getState().composerDrafts?.[filesKey(box())] ?? '').map(({ fileId }: { fileId: string }) => fileId).toSorted(), ['file-1', 'file-2'])
  assert.deepEqual(said.said, ['Both messages are in the reply box now. They go together, with the AI that the box shows.'])
})

test('a second edit with the same choices says nothing, and a document it brings is kept', t => {
  open(t, 'running')
  putInBox(ID, { text: 'First', sent: sonnet, insteadOf: ['one'] })
  putInBox(ID, { text: 'Second', sent: { ...sonnet, documentId: 'doc-2' }, insteadOf: ['two'] })
  assert.deepEqual([extrasOf(box()).original?.documentId, extrasOf(box()).sources, said.said], ['doc-2', [], []])
})

test('a failed edit that goes back to a box with another edit leaves its choices', async t => {
  const { sent, answers } = open(t, 'running')
  putInBox(ID, { text: 'First', sent: opus, insteadOf: ['one'] })
  followUp(ID, draft())
  await settled()
  answers[0]!.fail({ network: true })
  await settled()
  putInBox(ID, { text: 'Second', sent: sonnet, insteadOf: ['two'] })
  assert.equal(editReply(ID, sent[0]!.requestId), true)
  assert.deepEqual([draft(), extrasOf(box()).original?.model], ['First\n\nSecond', 'sonnet'])
})

for (const [name, documentId, kept] of [['another', 'doc-9', ['doc-8', 'doc-9']], ['the same', 'doc-1', ['doc-8']]] as const) test(`a failed message that joins a box with an edit leaves its choices, and ${name} document is kept`, async t => {
  const { sent, answers } = open(t, 'running')
  followUp(ID, 'Ordinary', { documentId, sources: ['doc-8'], touched: { agent: 'claude', model: 'opus' } })
  await settled()
  answers[0]!.fail({ network: true })
  await settled()
  putInBox(ID, { text: 'Edited', sent: { ...sonnet, documentId: 'doc-1' }, insteadOf: ['one'] })
  assert.deepEqual(said.said, [])
  assert.equal(editReply(ID, sent[0]!.requestId), true)
  const { original, sources, insteadOf } = extrasOf(box())
  assert.deepEqual([draft(), original?.model, original?.documentId, sources.toSorted(), insteadOf], ['Ordinary\n\nEdited', 'sonnet', 'doc-1', kept, ['one']])
})

test('a failed message that goes back to a box without an edit says nothing', async t => {
  const { sent, answers } = open(t, 'running')
  followUp(ID, 'Ordinary', { documentId: 'doc-9' })
  await settled()
  answers[0]!.fail({ network: true })
  await settled()
  assert.equal(editReply(ID, sent[0]!.requestId), false)
  assert.equal(extrasOf(box()).original, undefined)
})

test('an edit takes its own choices when the box holds only typed words', t => {
  open(t, 'running')
  typeDraft(box(), 'And by bus')
  putInBox(ID, { text: 'First', sent: opus, insteadOf: ['one'] })
  assert.deepEqual([extrasOf(box()).original?.model, said.said], ['opus', []])
})

async function failedBeforeStop(t: TestContext) {
  const page = open(t, 'running')
  followUp(ID, 'By train')
  await settled()
  page.answers[0]!.fail({ network: true })
  await settled()
  await stopRun(ID)
  show('stopped')
  return { ...page, reply: keptReplies(getState())[0]![1] }
}

test('Try again pressed after Stop sends the message as one written after it', async t => {
  const { sent, reply } = await failedBeforeStop(t)
  assert.equal(sent[0]!.duringRun, 'run-1')
  tryAgain(ID, reply)
  await settled()
  assert.deepEqual([sent[1]!.requestId, sent[1]!.duringRun], [sent[0]!.requestId, undefined])
})

test('a message that goes again by itself after Stop still names the work it was written in', async t => {
  const { sent, reply } = await failedBeforeStop(t)
  followUp(ID, reply.text, sentAgainWith(reply))
  await settled()
  assert.equal(sent[1]!.duringRun, 'run-1')
})

test('Try again pressed before Stop names the work that goes on', async t => {
  const { sent, answers } = open(t, 'running')
  followUp(ID, 'By train')
  await settled()
  answers[0]!.fail({ network: true })
  await settled()
  tryAgain(ID, keptReplies(getState())[0]![1])
  await settled()
  assert.equal(sent[1]!.duringRun, 'run-1')
})

test('Try again repeats the same message, also when the chat has another model since', async t => {
  const { sent, answers } = open(t, 'done')
  followUp(ID, 'By train')
  await settled()
  answers[0]!.fail({ network: true })
  await settled()
  setSessionModel(ID, 'haiku')
  tryAgain(ID, keptReplies(getState())[0]![1])
  await settled()
  assert.equal(sent.length, 2)
  assert.deepEqual(sent[1], sent[0])
})

test('Try again in a chat at work that holds no line sends nothing and keeps the message', async t => {
  const { sent, answers } = open(t, 'done')
  followUp(ID, 'By train')
  await settled()
  answers[0]!.fail({ network: true })
  await settled()
  update({ linesUp: false })
  show('running')
  const reply = keptReplies(getState())[0]![1]
  assert.equal(tryAgain(ID, reply), false)
  await settled()
  assert.deepEqual([sent.length, keptReplies(getState()).length], [1, 1])
})
