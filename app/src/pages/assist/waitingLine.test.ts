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
  ['/lib/remote/index.ts', `export { ApiError } from '${new URL('../../lib/remote/api.ts', import.meta.url).href}'; export const remote = () => null, flushDrafts = () => true, newRequestId = () => crypto.randomUUID(), api = () => { throw Error() }, flushDocument = () => null`],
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
const { lineAloud, lineOf, othersLine, readText, setTaken, takesLine, tendLine, whyWaits } = await import('./waitingLine.ts')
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
const draft = () => getState().composerDrafts?.[replyDraftKey(ID)] ?? ''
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

for (const state of ['running', 'done'] as const) test(`an edit that another window made first stays in the box of a chat that is ${state}, and goes as a new message then`, async t => {
  const { sent, answers } = open(t, state)
  backToBox(ID, { text: 'By train', quote: null, with: { insteadOf: ['old-1'] } })
  followUp(ID, 'By train')
  await settled()
  assert.deepEqual([sent[0]?.insteadOf, draft()], [['old-1'], ''])
  answers[0]!.fail({ status: 409, code: 'edited_elsewhere' })
  await settled()
  assert.deepEqual([draft(), kept(), shown(), getState().pendingReplies?.[ID]], ['By train', [], [], undefined])
  followUp(ID, 'By train')
  await settled()
  assert.equal(sent[1]?.insteadOf, undefined)
  assert.notEqual(sent[1]?.requestId, sent[0]?.requestId)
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
  assert.deepEqual(says('done', item('a', 'paused', { reason: 'away' })), ['Waits, because Legan was away for a while. Send it if you still want it.', true])
  const stopped = (more: object) => whyWaits(second, { runs: [{ ...chatOf('stopped').runs[0]!, ...more }] }, [item('a', 'paused'), second])
  assert.deepEqual(stopped({}), { text: 'Starts in a moment.', canSend: false }, 'sent after Stop')
  assert.deepEqual(stopped({ interrupted: true }), { text: 'Waits, because the work before it stopped.', canSend: true })
  assert.deepEqual(stopped({ moving: { state: 'refused' } }), { text: 'Waits, because the work before it stopped.', canSend: true })
  assert.deepEqual(stopped({ reason: 'source_closed' }), { text: 'Waits, because the work before it stopped.', canSend: true }, 'its page was closed to the person')
  assert.deepEqual(stopped({ interrupted: true, reason: 'withdrawn' }), { text: 'Starts in a moment.', canSend: false })
  const [no, after] = [item('a', 'refused', { says: 'A file is gone.' }), item('b', 'paused')]
  assert.deepEqual(says('done', no, [no, after]), ['Not sent. A file is gone.', true])
  assert.deepEqual(says('done', after, [no, after]), ['Waits, because a message before it wasn’t sent.', true])
  assert.deepEqual([othersLine(1), othersLine(3)], ['A message waits.', '3 messages wait.'])
})

const words = (id: string) => getState().waitingTexts?.[id]?.text
const answer = (one: WaitingItem, text: string) => ({ id: one.id, requestId: one.requestId, state: one.state, text, sent: {} })

test('the page forgets the words of a message that was refused, and shows only what the server gives after that', t => {
  open(t, 'running')
  const [waits, no] = [item('a'), item('a', 'refused', { reason: 'quote_closed', says: 'What you quoted is closed.' })]
  update({ agentSessions: [chatOf('running', [waits])] })
  readText(ID, waits, answer(waits, '> **Offer**\n> Secret price\n\nCompare it'))
  assert.match(words('a')!, /Secret/)
  update({ agentSessions: [chatOf('done', [no])] })
  assert.equal(words('a'), undefined)
  readText(ID, waits, answer(waits, 'Secret price, from an answer that was late'))
  assert.equal(words('a'), undefined)
  readText(ID, no, answer(no, 'Compare it'))
  assert.equal(words('a'), 'Compare it')
  update({ agentSessions: [chatOf('done', [{ ...no, reason: 'file_not_found' }])] })
  assert.equal(words('a'), undefined, 'refused again for another reason')
})

test('the page forgets the words of a message that has started, was removed, or whose chat is gone', t => {
  open(t, 'running')
  const line = [item('a'), item('b'), item('c')]
  update({ agentSessions: [chatOf('running', line)] })
  for (const one of line) readText(ID, one, answer(one, `Words of ${one.requestId}`))
  assert.deepEqual(Object.keys(getState().waitingTexts!), ['a', 'b', 'c'])
  const started = chatOf('running', line.slice(1))
  update({ agentSessions: [{ ...started, runs: [...started.runs, { ...started.runs[0]!, id: 'run-2', requestId: 'a' }] }] })
  assert.deepEqual(Object.keys(getState().waitingTexts!), ['b', 'c'])
  update({ agentSessions: [chatOf('running', line.slice(2))] })
  assert.deepEqual(Object.keys(getState().waitingTexts!), ['c'])
  update({ agentSessions: [] })
  assert.deepEqual(getState().waitingTexts, {})
})

test('a message that failed to reach the server or started at once leaves no copy of its words', async t => {
  const { answers } = open(t, 'running')
  followUp(ID, 'First')
  followUp(ID, 'Second')
  await settled()
  answers[0]!.fail({ network: true })
  await settled()
  answers[1]!.give({ id: 'run-2', state: 'queued' })
  await settled()
  assert.deepEqual(getState().waitingTexts, {})
})

test('why messages wait is said once for the chat, and each refused message once', () => {
  const said = (state: RunState, line: WaitingItem[]) => lineAloud(chatOf(state), line).map(({ text }) => text)
  assert.deepEqual(said('stopped', [item('a', 'paused'), item('b', 'paused'), item('c', 'paused')]), ['Your messages wait, because you stopped Legan.'])
  assert.deepEqual(said('stopping', [item('a', 'paused'), item('b')]), ['Your message waits, because you stopped Legan.'], 'the one sent after Stop starts by itself')
  assert.deepEqual(said('failed', [item('a')]), ['Your message waits, because the work before it failed.'])
  assert.deepEqual(said('failed', [item('a'), item('b')]), ['Your messages wait, because the work before them failed.'])
  assert.deepEqual(said('done', [item('a', 'refused', { reason: 'x', says: 'A file is gone.' }), item('b', 'paused')]), ['A message wasn’t sent. A file is gone.'])
  const away = (id: string) => item(id, 'paused', { reason: 'away' })
  assert.deepEqual(said('done', [away('a')]), ['Your message waits, because Legan was away for a while. Send it if you still want it.'])
  assert.deepEqual(said('done', [away('a'), away('b')]), ['Your messages wait, because Legan was away for a while. Send them if you still want them.'])
  assert.deepEqual([said('done', [item('a')]), said('running', [])], [[], []])
  const key = (line: WaitingItem[]) => lineAloud(chatOf('running'), line)[0]!.key
  assert.equal(key([item('a')]), key([item('a'), item('b')]), 'one more message is not said again')
})

const turnThatTakes = { agentRuns: [{ id: 'run-1', takesMessages: true }] }

for (const [name, more, later, now] of [
  ['a message goes into the work when the turn takes messages', turnThatTakes, undefined, true],
  ['a message sent after this waits, also when the turn takes messages', turnThatTakes, true, undefined],
  ['a turn that takes no messages gets the same request as before', {}, undefined, undefined],
] as const) test(name, async t => {
  const { sent, answers } = open(t, 'running', more)
  followUp(ID, 'By train', { later })
  await settled()
  answers[0]!.give()
  await settled()
  assert.deepEqual(sent.map(({ waits, ...one }) => [waits, 'now' in one ? one.now : undefined]), [[true, now]])
})

test('a message that went in at once shows that, before the chat itself comes back', async t => {
  const { answers } = open(t, 'running', turnThatTakes)
  followUp(ID, 'By train')
  await settled()
  const [requestId] = Object.keys(getState().waitingTexts!)
  answers[0]!.give({ waiting: { id: 'wait-1', requestId, state: 'handed', run: 'run-1' } })
  await settled()
  assert.deepEqual(lineOf(chat(), getState()).map(({ state, run }) => [state, run]), [['handed', 'run-1']])
  update({ agentSessions: [{ ...chat(), activities: [...chat().activities, { id: 'later', requestId: requestId!, runId: 'run-1', at, type: 'prompt', body: 'By train', inside: true }] }] })
  assert.deepEqual(lineOf(chat(), getState()), [])
  tendLine(getState())
  assert.deepEqual(getState().waitingTexts, {})
})
