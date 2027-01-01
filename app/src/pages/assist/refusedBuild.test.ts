import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { setImmediate as settled } from 'node:timers/promises'
import type { AppState } from '../../lib/store.ts'

const standIns = new Map([
  ['/design-system/index.ts', 'export const statusLabel = id => id, confirmDialog = async () => true, toast = () => {}'],
  ['/lib/available.ts', 'export const available = feature => feature !== "localRunner", hiddenPath = () => false'],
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
    for (const [path, source] of standIns) {
      if (url.endsWith(path)) return { format: 'module', shortCircuit: true, source }
    }
    return next(url, context)
  },
})
const { getState, update } = await import('../../lib/store.ts')
const { followUp, startWork, stopRun, workOnIssue } = await import('./sessions.ts')
const { keptStops, scriptRuns } = await import('./replies.ts')
const { scriptLocks } = await import('./sendLock.ts')
hooks.deregister()

type Sent = { requestId: string; sessionId: string; agent: string; model: string | null; machineId: string; message: string | null; insteadOf?: string[]; pick?: { chosen?: true } }

const ISSUE = 'ADV-1'
const computer = (id: string, status: string) => ({ id, name: id, status, agents: [{ id: 'claude' }, { id: 'codex' }] })

async function refusedOnce(t: { after: (fn: () => void) => void }, ask?: string) {
  const sent: Sent[] = []
  scriptLocks(null)
  scriptRuns({ start: (input: Sent) => { sent.push(input); return Promise.reject(Object.assign(new Error('Not ready.'), { code: 'machine_offline', status: 409 })) } } as unknown as Parameters<typeof scriptRuns>[0])
  t.after(() => { scriptRuns(null); scriptLocks(undefined) })
  update({
    session: { me: 'mv' }, settings: {}, people: [{ id: 'mv', role: 'Admin', teams: ['mkt'] }], teams: [{ id: 'mkt', name: 'Marketing' }],
    issues: [{ id: ISSUE, title: 'Lease', team: 'mkt', status: 'todo', assignee: 'mv' }], projects: [], documents: [], agentSessions: [], activity: {}, pendingWork: {}, stoppedWork: {}, composerDrafts: {},
    computers: [computer('one', 'online'), computer('two', 'offline')], computer: { agent: 'claude', machine: 'one' },
  } as unknown as Partial<AppState>)
  assert.ok(startWork({ issue: ISSUE, agent: 'claude', prompt: ask }))
  await settled()
  return sent
}

const entries = () => getState().activity[ISSUE]!.filter(entry => entry.kind === 'session').map(entry => entry.session)
const waiting = () => Object.keys(getState().pendingWork ?? {})

test('Build pressed again after a refusal sends the same start and leaves one entry on the issue', async t => {
  const sent = await refusedOnce(t)
  assert.ok(startWork({ issue: ISSUE, agent: 'claude' }))
  await settled()
  assert.equal(sent.length, 2)
  assert.equal(sent[1]!.requestId, sent[0]!.requestId)
  assert.deepEqual(entries(), [sent[0]!.sessionId])
  assert.deepEqual(waiting(), [sent[0]!.sessionId])
})

for (const [what, agent, model, machine] of [['agent', 'codex', null, 'one'], ['model', 'claude', 'opus', 'one'], ['computer', 'claude', null, 'two']] as const) {
  test(`Build pressed again with another ${what} carries it, in place of the refused start`, async t => {
    const sent = await refusedOnce(t)
    if (machine === 'two') update({ computers: [computer('one', 'offline'), computer('two', 'online')] } as unknown as Partial<AppState>)
    assert.ok(startWork({ issue: ISSUE, agent, model }))
    await settled()
    const [first, second] = sent
    assert.deepEqual([second?.agent, second?.model, second?.machineId], [agent, model, machine])
    assert.notEqual(second!.requestId, first!.requestId)
    assert.deepEqual(second!.insteadOf, [first!.requestId])
    assert.deepEqual(entries(), [first!.sessionId])
    assert.deepEqual(waiting(), [first!.sessionId])
  })
}

test('Build after a refused question in a comment starts by itself and keeps the question', async t => {
  const sent = await refusedOnce(t, 'What does the lease say?')
  assert.ok(startWork({ issue: ISSUE, agent: 'claude' }))
  await settled()
  assert.deepEqual(sent.map(({ message }) => message), ['What does the lease say?', null])
  assert.equal(waiting().length, 2)
  assert.equal(new Set(entries()).size, 2)
  assert.ok(startWork({ issue: ISSUE, agent: 'claude' }))
  await settled()
  assert.equal(sent[2]!.requestId, sent[1]!.requestId)
  assert.equal(waiting().length, 2)
  assert.equal(new Set(entries()).size, 2)
})

test('a tool started after a refused question in a comment keeps the question, and started again it is the same start', async t => {
  const sent = await refusedOnce(t, 'What does the lease say?')
  for (let press = 0; press < 2; press++) {
    assert.ok(startWork({ issue: ISSUE, agent: 'claude', prompt: 'Write the memo.', tool: { id: 'client-memo' } }))
    await settled()
  }
  assert.deepEqual(sent.map(({ message }) => message), ['What does the lease say?', 'Write the memo.', 'Write the memo.'])
  assert.equal(sent[2]!.requestId, sent[1]!.requestId)
  assert.deepEqual(waiting(), [sent[0]!.sessionId, sent[1]!.sessionId])
})

test('Build on its way after a refused question in a comment is work that goes on', async t => {
  await refusedOnce(t, 'What does the lease say?')
  scriptRuns({ start: () => new Promise(() => {}) } as unknown as Parameters<typeof scriptRuns>[0])
  const build = startWork({ issue: ISSUE, agent: 'claude' })
  assert.deepEqual(workOnIssue(ISSUE), [build])
})

const outcomes = {
  'after the answer': { arrivesFirst: false, answers: true },
  'before the answer': { arrivesFirst: true, answers: true },
  'and the answer gets lost': { arrivesFirst: true, answers: false },
}
for (const [when, { arrivesFirst, answers }] of Object.entries(outcomes)) {
  test(`a start whose chat arrives ${when} waits no longer, also once that chat is deleted`, async t => {
    const [first] = await refusedOnce(t)
    let finish = () => {}
    const answer = new Promise((resolve, reject) => { finish = () => answers ? resolve({ id: 'run-1', state: 'queued' }) : reject(Object.assign(new Error('Lost.'), { network: true })) })
    scriptRuns({ start: () => answer } as unknown as Parameters<typeof scriptRuns>[0])
    assert.ok(startWork({ issue: ISSUE, agent: 'claude' }))
    const arrive = () => update({ agentSessions: [{ id: first!.sessionId, issue: ISSUE, activities: [], runs: [{ id: 'run-1', requestId: first!.requestId, state: 'done' }] }] } as unknown as Partial<AppState>)
    if (arrivesFirst) arrive()
    assert.deepEqual(waiting(), [first!.sessionId])
    finish()
    await settled()
    if (!arrivesFirst) arrive()
    assert.deepEqual(waiting(), [])
    update({ agentSessions: [] })
    assert.deepEqual(workOnIssue(ISSUE), [])
  })
}

test('a start that took a reply along keeps it after the chat has arrived, so the issue can show it', async t => {
  const [first] = await refusedOnce(t, 'What does the lease say?')
  const sent: Sent[] = []
  scriptRuns({ start: async (input: Sent) => { sent.push(input); return { id: 'run-1', state: 'queued' } } } as unknown as Parameters<typeof scriptRuns>[0])
  assert.ok(followUp(first!.sessionId, 'Only this year.'))
  await settled()
  assert.deepEqual(sent.map(({ message }) => message), ['What does the lease say?\n\nOnly this year.'])
  update({ agentSessions: [{ id: first!.sessionId, issue: ISSUE, activities: [], runs: [{ id: 'run-1', requestId: sent[0]!.requestId, state: 'done' }] }] } as unknown as Partial<AppState>)
  assert.deepEqual(waiting(), [first!.sessionId])
})

for (const [what, model, kept] of [['the same choice keeps', null, true], ['another model does not keep', 'grok-4', false]] as const) {
  test(`Build pressed again after a reload with ${what} the click of an agent that is taken by choice only`, async t => {
    const sent = await refusedOnce(t)
    assert.ok(startWork({ issue: ISSUE, agent: 'grok', touched: { agent: 'grok', model: null, chosen: true } }))
    await settled()
    update({ pendingWork: {}, composerDrafts: { ...getState().composerDrafts } })
    assert.ok(startWork({ issue: ISSUE, agent: 'grok', model, touched: { agent: 'grok', model } }))
    await settled()
    const [, marked, again] = sent
    assert.equal(marked!.pick?.chosen, true)
    assert.deepEqual([again!.requestId === marked!.requestId, again!.pick?.chosen], kept ? [true, true] : [false, undefined])
  })
}

test('Build pressed again after a stop and a lost connection goes on, and the old stop is gone', async t => {
  const [first] = await refusedOnce(t)
  const id = first!.sessionId
  const sent: Sent[] = []
  const stopped: string[] = []
  let lose = () => {}
  scriptRuns({ start: (input: Sent) => { sent.push(input); return new Promise((_, reject) => { lose = () => reject(Object.assign(new Error('Lost.'), { network: true })) }) } } as unknown as Parameters<typeof scriptRuns>[0])
  assert.ok(startWork({ issue: ISSUE, agent: 'codex' }))
  await settled()
  await stopRun(id)
  assert.equal(keptStops(getState()).length, 1)
  lose()
  await settled()
  assert.deepEqual(waiting(), [])
  scriptRuns({
    start: async (input: Sent) => { sent.push(input); return { id: 'run-2', state: 'queued' } },
    stop: async (run: string) => { stopped.push(run); return { id: run, state: 'stopped' } },
  } as unknown as Parameters<typeof scriptRuns>[0])
  assert.ok(startWork({ issue: ISSUE, agent: 'codex' }))
  await settled()
  assert.equal(sent.length, 2)
  assert.equal(sent[1]!.requestId, sent[0]!.requestId)
  assert.deepEqual(stopped, [])
  assert.deepEqual(keptStops(getState()), [])
  assert.deepEqual(waiting(), [id])
})
