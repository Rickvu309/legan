import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { setImmediate as settled } from 'node:timers/promises'
import type { AgentSession, RunState, WaitingItem, WaitingText } from '../../../../shared/index.ts'

const standIns = new Map([
  ['/lib/mode.ts', 'export const remoteMode = () => true, shownHost = () => ""'],
  ['/design-system/index.ts', 'export const statusLabel = id => id, confirmDialog = async () => true, toast = text => { globalThis.notices?.push(text) }'],
  ['/lib/router.ts', 'export const getRoute = () => ({ path: "" }), navigate = () => {}'],
  ['/lib/agent/agentTransport.ts', 'export const transport = {}'],
  ['/lib/remote/index.ts', `export { ApiError } from '${new URL('../../lib/remote/api.ts', import.meta.url).href}'; export const remote = () => null, flushDrafts = () => true, newRequestId = () => crypto.randomUUID(), api = () => { throw Error() }, flushDocument = () => null`],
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
const { followUp, scriptSaves, setSessionModel, stopRun } = await import('./sessions.ts')
const { scriptLocks } = await import('./sendLock.ts')
const { backToBox, editReply, keptReplies, replyDraftKey, retryReply, scriptRuns, sentAgainWith, unsentReply } = await import('./replies.ts')
const { scriptDraftOwner } = await import('./putBackOnce.ts')
const { saveDraft } = await import('../../lib/drafts.ts')
const { editWaiting, putInBox } = await import('./lateEdit.ts')
const { extrasOf, typeDraft } = await import('./keptExtras.ts')
const { endDrafts } = await import('../../lib/remote/testing/unsent.ts')
const { lineAloud, lineOf, othersLine, readText, setTaken, takesLine, tendLine, whyWaits } = await import('./waitingLine.ts')
hooks.deregister()

let ID = 'ses-main'
const at = new Date(Date.now() - 60_000).toISOString()
const chatOf = (state: RunState, line: WaitingItem[] = []): AgentSession => ({
  id: ID, title: 'Trip', issue: null, document: null, project: null, agent: 'claude', creator: 'mv', createdAt: at, sessionId: null, plan: null, line,
  runs: [{ id: 'run-1', state, startedAt: at, agent: 'claude', model: 'sonnet' }], activities: [{ id: 'ask', runId: 'run-1', at, type: 'prompt', body: 'Plan it' }],
})
const item = (id: string, state: WaitingItem['state'] = 'waiting', more: Partial<WaitingItem> = {}): WaitingItem => ({ id: `wait-${id}`, requestId: id, at, state, ...more })

type Sent = { duringRun?: string; requestId: string; message: string; waits?: true; insteadOf?: string[] }
type Kept = ReturnType<typeof keptReplies>[number][1]

function open(t: { after(fn: () => void): void }, state: RunState, more: object = {}, stop = async () => ({})) {
  ID = crypto.randomUUID()
  const stored = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key), key: () => null, length: 0 } })
  const sent: Sent[] = []
  const answers: { give: (answer?: object) => void; fail: (error: object) => void }[] = []
  scriptLocks(null)
  scriptDraftOwner('mv')
  scriptRuns({ stop, start: (input: Sent) => new Promise((resolve, reject) => {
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
  assert.deepEqual(says('waiting_input', item('a', 'paused')), ['Answer the question first.', false])
  assert.deepEqual(says('done'), ['Starts in a moment.', false])
  assert.deepEqual(says('failed'), ['Waits, because the work before it failed.', true])
  const second = item('b')
  assert.deepEqual(says('failed', second, [item('a'), second]), ['Waits, because the work before it failed.', false])
  assert.deepEqual(says('failed', second, [item('a', 'paused'), second]), ['Waits, because the work before it failed.', true])
  assert.deepEqual(says('lost'), ['Waits, because the computer lost contact.', true])
  assert.deepEqual(says('running', item('a', 'paused', { reason: 'stopped' })), ['Paused when you stopped Legan. Select Send to put it in line.', true])
  assert.deepEqual(says('waiting_input', item('a', 'paused', { reason: 'stopped' })), ['Paused when you stopped Legan. Answer the question first.', false])
  assert.deepEqual(says('stopped', item('a', 'paused', { reason: 'stopped' })), ['Paused when you stopped Legan. Select Send to start it.', true])
  assert.deepEqual(says('done', item('a', 'paused', { reason: 'away' })), ['Waits, because more than an hour passed. Press Send to start it.', true])
  const stopped = (more: object) => whyWaits(second, { runs: [{ ...chatOf('stopped').runs[0]!, ...more }] }, [item('a', 'paused'), second])
  assert.deepEqual(stopped({}), { text: 'Starts in a moment.', canSend: false }, 'sent after Stop')
  assert.deepEqual(stopped({ interrupted: true }), { text: 'Waits, because the work before it stopped.', canSend: true })
  assert.deepEqual(stopped({ moving: { state: 'refused' } }), { text: 'Waits, because the work before it stopped.', canSend: true })
  assert.deepEqual(stopped({ reason: 'source_closed' }), { text: 'Waits, because the work before it stopped.', canSend: true }, 'its page was closed to the person')
  assert.deepEqual(stopped({ interrupted: true, reason: 'withdrawn' }), { text: 'Starts in a moment.', canSend: false })
  const [no, after] = [item('a', 'refused', { says: 'A file is gone.' }), item('b', 'paused', { reason: 'earlier_refused' })]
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
  const stopped = (id: string) => item(id, 'paused', { reason: 'stopped' })
  assert.deepEqual(said('stopped', [stopped('a'), stopped('b'), stopped('c')]), ['Your messages were paused when you stopped Legan. Select Send on a message to start it.'])
  assert.deepEqual(said('stopping', [stopped('a'), item('b')]), ['Your message was paused when you stopped Legan. Select Send to put it in line.'], 'the one sent after Stop starts by itself')
  assert.deepEqual(said('failed', [item('a')]), ['Your message waits, because the work before it failed.'])
  assert.deepEqual(said('failed', [item('a'), item('b')]), ['Your messages wait, because the work before them failed.'])
  assert.deepEqual(said('done', [item('a', 'refused', { reason: 'x', says: 'A file is gone.' }), item('b', 'paused')]), ['A message wasn’t sent. A file is gone.'])
  const away = (id: string) => item(id, 'paused', { reason: 'away' })
  assert.deepEqual(said('done', [away('a')]), ['Your message waits, because more than an hour passed. Press Send to start it.'])
  assert.deepEqual(said('done', [away('a'), away('b')]), ['Your messages wait, because more than an hour passed. Press Send to start them.'])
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

test('Stop separates replies in the order they were written with both answers still pending', async t => {
  const gate = Promise.withResolvers<void>()
  const { sent, answers } = open(t, 'running', {}, async () => {
    await gate.promise
    return { state: 'stopped' }
  })
  followUp(ID, 'First')
  followUp(ID, 'Second')
  await settled()
  const stopped = stopRun(ID)
  followUp(ID, 'Third')
  answers[0]!.give()
  await settled()
  answers[1]!.give()
  await settled()
  const before = sent.map(({ message, duringRun }) => [message, duringRun])
  gate.resolve()
  await stopped
  await settled()
  answers[2]!.give()
  await settled()
  assert.deepEqual(before, [['First', 'run-1'], ['Second', 'run-1']])
  assert.deepEqual(sent.map(({ message, duringRun }) => [message, duringRun]), [...before, ['Third', undefined]])
})

for (const state of ['running', 'done'] as const) test('a listed message stays gone when its answer comes later, starting from ' + state, async t => {
  const { sent, answers } = open(t, state)
  followUp(ID, 'First')
  await settled()
  const { requestId } = sent[0]!
  update({ agentSessions: [chatOf('running', [item(requestId)])] })
  update({ agentSessions: [chatOf('running')] })
  answers[0]!.give()
  await settled()
  update({ agentSessions: [chatOf('done')] })
  assert.deepEqual(shown(), [])
  assert.equal(words(requestId), undefined)
})

test('Edit uses the original target, account, model and computer after the chat changes', async t => {
  const { sent, answers } = open(t, 'running')
  const pick = { agent: 'codex', model: 'gpt-5', machine: 'desk', chosen: true, source: 'codex/default' } as const
  const original = { pick, agent: pick.agent, model: pick.model, machineId: 'desk', issueId: 'issue-1', projectId: 'project-1', documentId: 'doc-1' }
  putInBox(ID, { text: 'Plan', sent: { ...original, sources: ['doc-2'], addedByHand: ['doc-2'] }, insteadOf: ['one'] })
  typeDraft(replyDraftKey(ID), 'Plan tomorrow')
  followUp(ID, draft())
  await settled()
  answers[0]!.give()
  await settled()
  assert.deepEqual({ ...sent[0], ...original, sources: ['doc-2'], addedByHand: ['doc-2'] }, sent[0])
})

test('a pause explains only its saved reason even after the earlier message is gone', () => {
  const says = (reason: string) => whyWaits(item('a', 'paused', { reason }), chatOf('done'), []).text
  assert.match(says('earlier_refused'), /before it wasn’t sent/)
  assert.match(says('late_report'), /computer.*late.*Send/)
  assert.doesNotMatch(says(''), /you stopped/)
  assert.doesNotMatch(whyWaits(item('a', 'paused'), chatOf('waiting_input'), []).text, /until you answer/)
})

test('a paused reply shows the saved reason and revision before the chat refreshes', async t => {
  const { sent, answers } = open(t, 'running')
  followUp(ID, 'Stay here')
  await settled()
  const one = item(sent[0]!.requestId, 'paused', { revision: '101', reason: 'late_report' })
  answers[0]!.give({ waiting: one })
  await settled()
  const [waiting] = lineOf(chat(), getState())
  assert.deepEqual([waiting?.state, waiting?.reason, waiting?.revision], [one.state, one.reason, one.revision])
})

for (const failure of [{ network: true }, { status: 503 }]) test('a reply waits for Stop to finish and retries its own failure after ' + ('network' in failure ? 'going offline' : 'a server error'), async t => {
  const gate = Promise.withResolvers<void>()
  const { sent, answers } = open(t, 'running', {}, async () => {
    await gate.promise
    throw Object.assign(new Error('Stop failed'), failure)
  })
  const notices: string[] = []
  const stopped = assert.rejects(stopRun(ID, text => notices.push(text)), /Stop failed/)
  followUp(ID, 'After')
  await settled()
  assert.equal(sent.length, 0)
  gate.resolve()
  await stopped
  await settled()
  assert.equal(notices.length, 1)
  assert.deepEqual(sent.map(one => [one.message, one.duringRun]), [['After', undefined]])
  assert.equal(retryReply(ID, sent[0]!.requestId), null)
  answers[0]!.fail({ network: true })
  await settled()
  update({ agentSessions: [chatOf('done')] })
  const requestId = sent[0]!.requestId
  const retry = retryReply(ID, requestId)
  await settled()
  assert.deepEqual(sent.map(one => one.requestId), [requestId, requestId])
  answers[1]!.give()
  assert.ok(await retry)
})

const opus = {
  agent: 'claude', model: 'opus', machineId: 'desk', issueId: 'issue-1', projectId: 'project-1', documentId: 'doc-1',
  pick: { agent: 'claude', source: 'claude/second', machine: 'desk', account: 'main', model: 'opus' },
} as const

for (const change of ['model', 'computer']) test('Edit takes a new ' + change + ' and keeps the other choices', async t => {
  const { sent, answers } = open(t, 'running')
  putInBox(ID, { text: 'Plan', sent: opus, insteadOf: ['one'] })
  const before = chat().model
  if (change === 'model') setSessionModel(ID, 'haiku')
  followUp(ID, draft(), change === 'computer' ? { touched: { agent: 'claude', model: null, machine: 'laptop' } } : {})
  await settled()
  const model = change === 'model' ? 'haiku' : 'opus'
  const machine = change === 'computer' ? 'laptop' : 'desk'
  assert.deepEqual(sent[0], { ...sent[0], ...opus, model, machineId: machine, pick: { ...opus.pick, model, ...(change === 'model' && { usualModel: false }), machine } })
  assert.equal(chat().model, before)
  answers[0]!.give()
  await settled()
})

for (const when of ['working', 'reloaded', 'another edit']) test('Try again uses the saved edit while ' + when, async t => {
  const { sent, answers } = open(t, 'running')
  putInBox(ID, { text: 'Plan', sent: { ...opus, sources: ['doc-2'] }, insteadOf: ['one'] })
  followUp(ID, draft())
  await settled()
  answers[0]!.fail({ network: true })
  await settled()
  if (when === 'reloaded') update({ olderReplies: {}, agentSessions: [chatOf('done')] })
  if (when === 'another edit') putInBox(ID, { text: 'Plan', sent: { model: 'haiku', machineId: 'other', issueId: 'issue-2' }, insteadOf: ['two'] })
  const reply = unsentReply(ID, sent[0]!.requestId)!
  followUp(ID, reply.text, { quote: reply.quote, ...sentAgainWith(reply) })
  await settled()
  const { duringRun: _first, ...first } = sent[0]!
  const { duringRun: _again, ...again } = sent[1]!
  assert.deepEqual(again, { ...first, ...opus })
  if (when === 'another edit') assert.deepEqual([draft(), extrasOf(replyDraftKey(ID)).original?.model], ['Plan', 'haiku'])
  answers[1]!.give()
  await settled()
})

for (const order of ['Second first', 'Stop first', 'already ended', 'after Stop', 'after First appears']) test('a quiet chat keeps the order while First is on its way: ' + order, async t => {
  const gate = Promise.withResolvers<void>()
  const { sent, answers } = open(t, 'done', {}, async () => {
    await gate.promise
    return { state: 'stopped' }
  })
  const before = !order.startsWith('after')
  followUp(ID, 'First')
  await settled()
  if (before) followUp(ID, 'Second')
  const stopped = stopRun(ID)
  if (order === 'after Stop') followUp(ID, 'Second')
  answers[0]!.give({ id: 'run-2', state: 'queued' })
  await settled()
  const first = chatOf('running')
  first.runs[0] = { ...first.runs[0]!, id: 'run-2', requestId: sent[0]!.requestId }
  update({ agentSessions: [first] })
  if (order === 'after First appears') followUp(ID, 'Second')
  await settled()
  const held = sent.length
  if (order === 'Second first') answers[1]!.give()
  gate.resolve()
  await stopped
  if (order === 'already ended') update({ agentSessions: [{ ...first, runs: [{ ...first.runs[0]!, state: 'stopped' }] }] })
  await settled()
  assert.equal(held, before ? 2 : 1)
  assert.deepEqual(sent.map(one => [one.message, one.duringRun]), [['First', undefined], ['Second', before ? 'run-2' : undefined]])
  if (order === 'Stop first' || order === 'already ended') {
    answers[1]!.fail({ network: true })
    await settled()
    const reply = unsentReply(ID, sent[1]!.requestId)!
    if (order === 'already ended') void retryReply(ID, reply.requestId)
    else followUp(ID, reply.text, sentAgainWith(reply))
    await settled()
    assert.deepEqual(sent[2], sent[1])
    answers[2]!.give()
  } else if (order !== 'Second first') answers[1]!.give()
  await settled()
})

test('the first failed Stop leaves a second Stop in place', async t => {
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  let calls = 0
  const { sent, answers } = open(t, 'running', {}, async () => {
    await (++calls === 1 ? first : second).promise
    return {}
  })
  const failed = assert.rejects(stopRun(ID), /offline/)
  const stopped = stopRun(ID)
  first.reject(new Error('offline'))
  await failed
  followUp(ID, 'After')
  await settled()
  const held = sent.length
  second.resolve()
  await stopped
  await settled()
  assert.deepEqual([held, sent.length, sent[0]?.duringRun], [0, 1, undefined])
  answers[0]!.give()
  await settled()
})

for (const reason of ['away', 'late_report']) test(reason + ' gives only the next available action', () => {
  const one = item('one', 'paused', { reason })
  const question = whyWaits(one, chatOf('waiting_input'), [])
  assert.equal(question.canSend, false)
  assert.doesNotMatch(question.text, /Send/)
  assert.match(question.text, /Answer/)
  assert.doesNotMatch(whyWaits(one, chatOf('running'), []).text, /start it/)
})

for (const sent of [{ agent: 'codex' } as const, { model: 'opus' }, { machineId: 'desk' }, { pick: { agent: 'claude', machine: 'desk' } } as const]) test('Edit keeps just the saved ' + Object.keys(sent)[0], async t => {
  const actions = open(t, 'running')
  putInBox(ID, { text: 'Plan', sent, insteadOf: ['one'] })
  followUp(ID, draft())
  await settled()
  const first = actions.sent[0]!
  assert.deepEqual(first, { ...first, ...sent, ...('pick' in sent && { machineId: 'desk' }) })
  assert.equal(extrasOf(replyDraftKey(ID)).original, undefined)
  actions.answers[0]!.give()
  await settled()
})

test('Edit checks the state and keeps earlier edits once, until cleared', async t => {
  open(t, 'running')
  const one = item('one')
  const message: WaitingText = { ...one, text: 'Plan', sent: opus }
  update({ agentSessions: [chatOf('running', [one])], waitingTexts: { one: { ...message, at, files: [], session: ID, insteadOf: ['earlier'] } } })
  let removed = 0
  const edit = (value: WaitingText) => editWaiting(ID, one, async () => value, async () => {
    removed++
    return { ...value, state: 'removed' }
  }, () => {})
  await edit({ ...message, state: 'started' })
  assert.deepEqual([draft(), removed], ['', 0])
  await edit(message)
  await edit(message)
  assert.deepEqual([draft(), extrasOf(replyDraftKey(ID)).insteadOf], ['Plan', ['earlier', 'one']])
  typeDraft(replyDraftKey(ID), '')
  assert.equal(extrasOf(replyDraftKey(ID)).original, undefined)
})

for (const status of [409, 503]) test('Second goes without a run when First gets ' + status, async t => {
  const { sent, answers } = open(t, 'done')
  followUp(ID, 'First')
  await settled()
  followUp(ID, 'Second')
  answers[0]!.fail({ status })
  await settled()
  assert.deepEqual(sent.map(one => [one.message, one.duringRun]), [['First', undefined], ['Second', undefined]])
  answers[1]!.give()
  await settled()
})

test('Stop holds the messages written while the first is still being saved', async t => {
  const { sent, answers } = open(t, 'done', { documents: [{ id: 'doc-1', title: 'Plan' }] })
  const save = Promise.withResolvers<null>()
  scriptSaves(() => save.promise)
  t.after(() => scriptSaves(null))
  followUp(ID, 'First', { documentId: 'doc-1' })
  await settled()
  followUp(ID, 'Second')
  const stop = stopRun(ID)
  followUp(ID, 'After')
  await stop
  save.resolve(null)
  await settled()
  assert.deepEqual(sent.map(one => one.message), ['After'])
  answers[0]!.give()
  await settled()
  assert.deepEqual(kept().sort(), [['First', 'stopped'], ['Second', 'stopped']])
})

const tries = { retryReply: (reply: Kept) => void retryReply(ID, reply.requestId), followUp: (reply: Kept) => void followUp(ID, reply.text, sentAgainWith(reply)) }

for (const [name, again] of Object.entries(tries)) for (const times of [1, 2]) test(`a message written after a stopped one was sent again names its run, ${name}, ${times} of 2`, async t => {
  const { sent, answers } = open(t, 'done', { documents: [{ id: 'doc-1', title: 'Plan' }] })
  let save = Promise.withResolvers<null>()
  let saves = true
  scriptSaves(() => saves ? save.promise : null)
  t.after(() => scriptSaves(null))
  followUp(ID, 'First', { documentId: 'doc-1' })
  await settled()
  for (let stopped = 1; stopped <= times; stopped++) {
    await stopRun(ID)
    save.resolve(null)
    await settled()
    assert.deepEqual([kept(), sent.length], [[['First', 'stopped']], 0])
    save = Promise.withResolvers()
    saves = stopped < times
    again(keptReplies(getState())[0]![1])
    await settled()
  }
  followUp(ID, 'Second')
  await settled()
  answers[0]!.give({ id: 'run-2', state: 'queued' })
  await settled()
  assert.deepEqual(sent.map(one => [one.message, one.duringRun]), [['First', undefined], ['Second', 'run-2']])
  answers[1]!.give()
  await settled()
})

const runs = (sent: Sent[]) => sent.map(one => [one.message, one.duringRun])
const withRun = (requestId: string, state: RunState): AgentSession => ({ ...chatOf(state), runs: [{ ...chatOf(state).runs[0]!, id: 'run-2', requestId }] })

test('a message after a Stop that did not arrive names the run that goes on', async t => {
  const { sent, answers } = open(t, 'running', {}, async () => { throw Object.assign(new Error('offline'), { network: true }) })
  await assert.rejects(stopRun(ID), /offline/)
  followUp(ID, 'After')
  await settled()
  assert.deepEqual(runs(sent), [['After', 'run-1']])
  answers[0]!.give()
  await settled()
})

test('a message to a chat that is stopping names no run', async t => {
  const { sent, answers } = open(t, 'stopping')
  followUp(ID, 'After')
  await settled()
  assert.deepEqual(runs(sent), [['After', undefined]])
  answers[0]!.give()
  await settled()
})

test('a message names the run of the one before it, which was written after a Stop', async t => {
  const { sent, answers } = open(t, 'running')
  await stopRun(ID)
  update({ agentSessions: [chatOf('stopped')] })
  followUp(ID, 'First')
  await settled()
  followUp(ID, 'Second')
  answers[0]!.give({ id: 'run-2', state: 'queued' })
  await settled()
  assert.deepEqual(runs(sent), [['First', undefined], ['Second', 'run-2']])
  answers[1]!.give()
  await settled()
})

for (const state of ['running', 'done'] as const) test('First is in the chat as ' + state + ' before its answer, and the next message names ' + (state === 'done' ? 'no run' : 'no stopped run'), async t => {
  const { sent, answers } = open(t, 'done')
  followUp(ID, 'First')
  await settled()
  const stopped = state === 'running' ? stopRun(ID) : null
  update({ agentSessions: [withRun(sent[0]!.requestId, state)] })
  followUp(ID, 'Second')
  await settled()
  answers[0]!.give({ id: 'run-2', state })
  await stopped
  await settled()
  assert.deepEqual(runs(sent), [['First', undefined], ['Second', undefined]])
  answers[1]!.give()
  await settled()
})

test('a message names no earlier run while the one before it is not in the chat yet', async t => {
  const { sent, answers } = open(t, 'done')
  followUp(ID, 'First')
  await settled()
  answers[0]!.give({ id: 'run-2', state: 'queued' })
  await settled()
  update({ agentSessions: [withRun(sent[0]!.requestId, 'running')] })
  followUp(ID, 'Second')
  await settled()
  answers[1]!.give({ id: 'run-3', state: 'queued' })
  await settled()
  update({ agentSessions: [withRun(sent[0]!.requestId, 'done')] })
  followUp(ID, 'Third')
  await settled()
  assert.deepEqual(runs(sent), [['First', undefined], ['Second', 'run-2'], ['Third', undefined]])
  answers[2]!.give()
  await settled()
})

test('a message that is sent again keeps its own run while another one is on its way', async t => {
  const { sent, answers } = open(t, 'running')
  followUp(ID, 'First')
  await settled()
  answers[0]!.fail({ network: true })
  await settled()
  update({ agentSessions: [chatOf('done')] })
  followUp(ID, 'Other')
  await settled()
  const reply = unsentReply(ID, sent[0]!.requestId)!
  followUp(ID, reply.text, sentAgainWith(reply))
  answers[1]!.give({ id: 'run-2', state: 'queued' })
  await settled()
  assert.deepEqual(runs(sent), [['First', 'run-1'], ['Other', undefined], ['First', 'run-1']])
  answers[2]!.give()
  await settled()
})

for (const state of ['running', 'done'] as const) {
  for (const answered of ['removed', 'read', 'started', 'question']) test(`the page forgets the words of a message that is ${answered} at once, in a chat that is ${state}`, async t => {
    const { sent, answers } = open(t, state)
    followUp(ID, 'First')
    await settled()
    answers[0]!.give({ waiting: { id: 'wait-1', requestId: sent[0]!.requestId, state: answered } })
    await settled()
    assert.deepEqual([shown(), getState().waitingTexts], [[], {}])
  })

  test('a message that is already listed leaves with the list, after its answer, in a chat that is ' + state, async t => {
    const { sent, answers } = open(t, state)
    followUp(ID, 'First')
    await settled()
    const { requestId } = sent[0]!
    update({ agentSessions: [chatOf('running', [item(requestId)])] })
    answers[0]!.give()
    await settled()
    assert.deepEqual(shown(), ['First'])
    update({ agentSessions: [chatOf('running')] })
    assert.deepEqual(shown(), [])
  })
}

for (const ends of ['a run', 'a refusal']) test('a message to a quiet chat leaves no copy of its words after ' + ends, async t => {
  const { answers } = open(t, 'done')
  followUp(ID, 'First')
  await settled()
  if (ends === 'a run') answers[0]!.give({ id: 'run-2', state: 'queued' })
  else answers[0]!.fail({ status: 409 })
  await settled()
  assert.deepEqual(getState().waitingTexts, {})
})

test('two messages that wait after a long time are put in line together', () => {
  const line = [item('one', 'paused', { reason: 'away' }), item('two', 'paused', { reason: 'away' })]
  assert.deepEqual(lineAloud(chatOf('running'), line).map(({ text }) => text), ['Your messages wait, because more than an hour passed. Press Send to put them in line.'])
})

test('Try again leaves the same quote in another edit', async t => {
  const { sent, answers } = open(t, 'running')
  const quote = { label: 'Plan it', text: 'By train', runId: 'run-1' }
  followUp(ID, 'First', { quote })
  await settled()
  answers[0]!.fail({ network: true })
  await settled()
  backToBox(ID, { text: 'Other', quote, with: { insteadOf: ['two'] } })
  const reply = unsentReply(ID, sent[0]!.requestId)!
  followUp(ID, reply.text, { quote: reply.quote, ...sentAgainWith(reply) })
  await settled()
  assert.deepEqual([draft(), extrasOf(replyDraftKey(ID)).quote?.text], ['Other', 'By train'])
  answers[1]!.give()
  await settled()
})

test('Try again of a plain message takes nothing from an edit with the same words', async t => {
  const { sent, answers } = open(t, 'running')
  followUp(ID, 'Plan')
  await settled()
  answers[0]!.fail({ network: true })
  await settled()
  putInBox(ID, { text: 'Plan', sent: { ...opus, sources: ['doc-2'] }, insteadOf: ['two'] })
  const reply = unsentReply(ID, sent[0]!.requestId)!
  followUp(ID, reply.text, sentAgainWith(reply))
  await settled()
  assert.deepEqual(sent[1], sent[0])
  answers[1]!.give()
  await settled()
})

test('Edit sends the choices and the files that the box shows', async t => {
  const { sent, answers } = open(t, 'running')
  putInBox(ID, { text: 'Plan', sent: { ...opus, files: [{ fileId: 'file-1', name: 'plan.txt', size: 3 }] }, insteadOf: ['one'] })
  const pick = { ...opus.pick, source: 'claude/third', model: 'haiku' }
  followUp(ID, draft(), { preview: { original: { ...opus, model: 'haiku', pick }, problem: null } })
  await settled()
  const first = sent[0] as Sent & { files?: { fileId: string }[] }
  assert.deepEqual(first, { ...first, model: 'haiku', pick })
  assert.deepEqual(first.files?.map(({ fileId }) => fileId), ['file-1'])
  answers[0]!.give()
  await settled()
})

test('Edit stays in the box while its choices can not be used, says why and checks again', t => {
  const { sent } = open(t, 'running')
  const notices: string[] = []
  Object.assign(globalThis, { notices })
  t.after(() => Object.assign(globalThis, { notices: undefined }))
  let checks = 0
  putInBox(ID, { text: 'Plan', sent: opus, insteadOf: ['one'] })
  assert.equal(followUp(ID, draft(), { preview: { original: opus, problem: 'Choose another account.', retry: () => { checks++ } } }), false)
  assert.deepEqual([sent.length, draft(), notices, checks], [0, 'Plan', ['Choose another account.'], 1])
})

test('a new model joins the choices that the edit shows', t => {
  open(t, 'running')
  putInBox(ID, { text: 'Plan', sent: opus, insteadOf: ['one'] })
  const pick = { ...opus.pick, source: 'claude/third' }
  setSessionModel(ID, 'haiku', { original: { ...opus, pick }, problem: null })
  assert.deepEqual(extrasOf(replyDraftKey(ID)).original, { ...opus, model: 'haiku', pick: { ...pick, model: 'haiku', usualModel: false } })
})

test('a new model belongs to the chat again once the edit is cleared, also when a source stays', t => {
  open(t, 'running')
  putInBox(ID, { text: 'Plan', sent: { ...opus, sources: ['doc-2'] }, insteadOf: ['one'] })
  typeDraft(replyDraftKey(ID), '')
  setSessionModel(ID, 'haiku')
  assert.deepEqual([extrasOf(replyDraftKey(ID)).sources, chat().model], [['doc-2'], 'haiku'])
})

for (const way of ['Try again', 'Edit']) test('a refused edit keeps its choices for ' + way, async t => {
  const { sent, answers } = open(t, 'done')
  putInBox(ID, { text: 'Plan', sent: opus, insteadOf: ['one'] })
  followUp(ID, draft())
  await settled()
  answers[0]!.fail({ status: 409, code: 'not_waiting' })
  await settled()
  const { requestId } = sent[0]!
  const reply = unsentReply(ID, requestId)!
  assert.equal(reply.reason, 'refused')
  if (way === 'Edit') {
    editReply(ID, requestId)
    assert.deepEqual([draft(), extrasOf(replyDraftKey(ID)).original], ['Plan', opus])
    return
  }
  followUp(ID, reply.text, sentAgainWith(reply))
  await settled()
  assert.notEqual(sent[1]!.requestId, requestId)
  assert.deepEqual(sent[1], { ...sent[1], ...opus })
  answers[1]!.give()
  await settled()
})
