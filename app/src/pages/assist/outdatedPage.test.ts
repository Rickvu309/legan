import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { setImmediate as settled } from 'node:timers/promises'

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
const { startWork, runAgain, retryStart } = await import('./sessions.ts')
const { pendingOf } = await import('./pendingWork.ts')
const { whyNotDone } = await import('./issueWork.ts')
const { scriptLocks } = await import('./sendLock.ts')
const { scriptRuns } = await import('./replies.ts')
hooks.deregister()

const RELOAD = 'Reload this page to go on with this work.'
const at = new Date().toISOString()
const ask = 'Count the pages.'
const TOOL = { id: 'client-memo' }

function oldPage(t: { after(fn: () => void): void }) {
  const shared = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', { value: { getItem: (key: string) => shared.get(key) ?? null, setItem: (key: string, value: string) => shared.set(key, value), removeItem: (key: string) => shared.delete(key) }, configurable: true })
  const taken: { sources?: string[]; files?: unknown[]; message?: string | null | undefined }[] = []
  const server = { refuses: true }
  const answers = async (input: object) => {
    taken.push(input)
    if (server.refuses) throw Object.assign(new Error(RELOAD), { status: 409, code: 'page_outdated' })
    return { id: 'run-new', state: 'queued' }
  }
  scriptLocks(null)
  scriptRuns({ start: answers, answer: answers, rerun: (_run: string, input: object) => answers(input), stop: answers } as unknown as Parameters<typeof scriptRuns>[0])
  t.after(() => { scriptRuns(null); scriptLocks(undefined) })
  const issue = { id: 'ADV-9', title: 'Write the memo', team: null, status: 'todo', labels: [] }
  update({
    session: { me: 'mv', signedIn: true }, people: [{ id: 'mv', role: 'Admin' }], settings: { agent: { enabled: true } }, inbox: [],
    agentSessions: [], stoppedWork: {}, pendingWork: {}, pendingReplies: {}, refusedRuns: {}, rerunning: {}, composerDrafts: {}, projects: [], teams: [], documents: [], connections: [], activity: {}, agentAccounts: [], agentRuns: [], issues: [issue],
    computers: [{ id: 'laptop', name: 'Laptop', status: 'online', lastSeenAt: at, agents: [{ agent: 'claude', state: 'ready', version: '9.0.0' }] }],
    computer: { status: 'online', name: 'Laptop', agent: 'claude', agents: { claude: { version: '9.0.0', state: 'ready' } }, enabled: {}, models: {} },
  } as unknown as Parameters<typeof update>[0])
  return { taken, server }
}
const asked = (id: string) => (pendingOf(getState(), id)?.input as { message?: string } | undefined)?.message
const chatOn = (issue: string | null) => ({ id: 'ses-old', issue, document: null, documents: [], project: null, title: 'Memo', agent: 'claude', activities: [], runs: [{ id: 'run-old', state: 'failed', startedAt: at, endedAt: at, agent: 'claude', model: 'sonnet' }] })

test('a new chat refused because this page is out of date says to reload it, keeps its words and can be sent again', async t => {
  const { taken, server } = oldPage(t)
  const id = startWork({ prompt: ask })!
  await settled()
  assert.deepEqual([pendingOf(getState(), id)?.error, asked(id)], [RELOAD, ask])
  update({ pendingWork: {} })
  assert.equal(asked(id), ask)
  server.refuses = false
  await retryStart(id)
  assert.deepEqual(taken.map(({ message }) => message), [ask, ask])
})

test('a first start on an issue refused because this page is out of date says to reload it and keeps its words', async t => {
  oldPage(t)
  const id = startWork({ issue: 'ADV-9', prompt: ask, tool: TOOL })!
  await settled()
  const start = pendingOf(getState(), id)
  assert.deepEqual([whyNotDone(start, null), asked(id)], [RELOAD, ask])
})

test('a tool sent again on an issue and refused because this page is out of date says to reload it and keeps its words', async t => {
  oldPage(t)
  update({ agentSessions: [chatOn('ADV-9')] } as unknown as Parameters<typeof update>[0])
  assert.equal(startWork({ issue: 'ADV-9', prompt: ask, tool: TOOL }), 'ses-old')
  await settled()
  const kept = getState().pendingReplies?.['ses-old']
  assert.deepEqual([whyNotDone(null, kept ?? null), kept?.text], [RELOAD, ask])
})

test('Run again refused because this page is out of date says to reload it', async t => {
  oldPage(t)
  update({ agentSessions: [chatOn(null)] } as unknown as Parameters<typeof update>[0])
  await runAgain('ses-old')
  assert.equal(getState().refusedRuns?.['ses-old']?.text, RELOAD)
})

function issueWithInputs(t: Parameters<typeof oldPage>[0]) {
  const { taken, server } = oldPage(t)
  server.refuses = false
  update(s => ({
    issues: s.issues.map(issue => ({ ...issue, files: [{ fileId: 'data', name: 'data.csv', size: 30, text: 'ok', lineCount: 3, truncated: false }] })),
    documents: [{ id: 'outline', title: 'Outline', issue: 'ADV-9' }],
  } as unknown as Partial<typeof s>))
  return taken
}

test('starting work from New issue or the assignee menu sends Build inputs to the run', async t => {
  const taken = issueWithInputs(t)
  assert.ok(startWork({ issue: 'ADV-9', includeIssueInputs: true }))
  await settled()
  assert.equal(taken.length, 1)
  assert.deepEqual(taken[0]?.sources, ['outline'])
  assert.deepEqual(taken[0]?.files, [{ fileId: 'data' }])
})

test('starting an issue task from chat sends only the prompt and issue context', async t => {
  const taken = issueWithInputs(t)
  assert.ok(startWork({ issue: 'ADV-9', prompt: ask, parent: 'chat', project: null }))
  await settled()
  assert.equal(taken.length, 1)
  assert.deepEqual(taken[0]?.sources, [])
  assert.equal(taken[0]?.files, undefined)
})

test('opening a prompt link with an issue sends no files or documents', async t => {
  const taken = issueWithInputs(t)
  assert.ok(startWork({ issue: 'ADV-9', prompt: ask, project: null }))
  await settled()
  assert.equal(taken.length, 1)
  assert.deepEqual(taken[0]?.sources, [])
  assert.equal(taken[0]?.files, undefined)
})

test('assigning an issue with an existing chat sends its inputs in that chat', async t => {
  const taken = issueWithInputs(t)
  update({ agentSessions: [chatOn('ADV-9')] } as unknown as Parameters<typeof update>[0])
  assert.equal(startWork({ issue: 'ADV-9', includeIssueInputs: true }), 'ses-old')
  await settled()
  assert.equal(taken.length, 1)
  assert.deepEqual(taken[0]?.sources, ['outline'])
  assert.deepEqual(taken[0]?.files, [{ fileId: 'data' }])
})

test('waiting work goes to the computer picked for it, with the account it has', async t => {
  const { taken, server } = oldPage(t)
  server.refuses = false
  const chat = chatOn(null)
  update({ agentSessions: [{ ...chat, runs: [{ ...chat.runs[0]!, state: 'queued' }] }] } as unknown as Parameters<typeof update>[0])
  await runAgain('ses-old', 'claude/mark/one', 'office')
  assert.deepEqual(taken.map(input => ({ ...input, requestId: null })), [{ requestId: null, pick: { source: 'claude/mark/one', pickedAccount: true, machine: 'office' }, ifWaiting: true }])
})

test('a job that goes on elsewhere names the account of a hub that the page showed, and that the person pressed it', async t => {
  const { taken, server } = oldPage(t)
  server.refuses = false
  update({ agentSessions: [chatOn(null)] } as unknown as Parameters<typeof update>[0])
  await runAgain('ses-old', 'claude/hub/desk', null, 'deepseek')
  assert.deepEqual(taken.map(input => (input as { pick?: unknown }).pick), [{ source: 'claude/hub/desk', pickedAccount: true, account: 'deepseek' }])
})
