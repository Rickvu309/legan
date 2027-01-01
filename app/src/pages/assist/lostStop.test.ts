import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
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
const { update } = await import('../../lib/store.ts')
const { stopRun } = await import('./sessions.ts')
const { scriptRuns } = await import('./replies.ts')
const { scriptLocks } = await import('./sendLock.ts')
hooks.deregister()

const LOST = { state: 'lost', machine: 'one', stopRequested: false }

for (const [what, record, reaches] of [
  ['runs', { ...LOST, state: 'running' }, true],
  ['lost contact', LOST, true],
  ['lost contact and was asked to stop', { ...LOST, stopRequested: true }, false],
  ['lost contact with a computer that was removed', { ...LOST, machine: 'two' }, false],
  ['is stopping', { ...LOST, state: 'stopping', stopRequested: true }, false],
  ['is done', { ...LOST, state: 'done' }, false],
] as const) test(`Stop ${reaches ? 'reaches' : 'sends nothing for'} a chat whose job ${what}`, async t => {
  const stopped: string[] = []
  scriptLocks(null)
  scriptRuns({ stop: async (run: string) => { stopped.push(run); return { id: run, state: record.state } } } as unknown as Parameters<typeof scriptRuns>[0])
  t.after(() => { scriptRuns(null); scriptLocks(undefined) })
  const at = '2026-12-24T10:00:00.000Z'
  update({
    session: { me: 'mv' }, settings: {}, people: [{ id: 'mv' }], issues: [], documents: [], activity: {}, pendingWork: {}, stoppedWork: {}, composerDrafts: {},
    computers: [{ id: 'one', name: 'one', status: 'offline', agents: [{ id: 'claude' }] }], computer: { agent: 'claude', machine: 'one' },
    agentRuns: [{ id: 'job', session: 'chat', agent: 'claude', ...record }],
    agentSessions: [{ id: 'chat', title: 'Lease', agent: 'claude', createdAt: at, activities: [{ id: 'ask', type: 'prompt', at, body: 'Count the pages.', runId: 'job' }], runs: [{ id: 'job', state: record.state, agent: 'claude', startedAt: at }] }],
  } as unknown as Partial<AppState>)
  await stopRun('chat')
  assert.deepEqual(stopped, reaches ? ['job'] : [])
})
