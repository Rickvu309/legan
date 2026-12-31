import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import type { AgentSession } from '../../../../../shared/index.ts'

const hooks = registerHooks({
  load(url, context, next) {
    if (url.endsWith('/design-system/index.ts')) return { format: 'module', shortCircuit: true, source: 'export const confirmDialog = async () => true, toast = text => { (globalThis.ownChatToasts ??= []).push(text) }, statusLabel = String' }
    if (url.endsWith('/workspace/documents/index.ts')) return { format: 'module', shortCircuit: true, source: 'export const flushOpenEdits = () => {}' }
    if (url.endsWith('/assist/outsideChoice.tsx')) return { format: 'module', shortCircuit: true, source: 'export const OutsidePlace = null, useOutsideChoice = () => ({})' }
    if (url.endsWith('/assist/AccountLine.tsx')) return { format: 'module', shortCircuit: true, source: 'export const AccountLine = null, usesHeader = () => false' }
    return next(url, context)
  },
})
globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location
const { getState, startStore, update } = await import('../../../lib/store.ts')
const { markSeen, setSessionModel } = await import('../sessions.ts')
const { archive, markDoneWithUndo, markUnread, offersProjects, pin, rename, setProject, snooze } = await import('./triage.ts')
hooks.deregister()

const toasts = (): unknown[] => (globalThis as { ownChatToasts?: unknown[] }).ownChatToasts ?? []
const chat = (id: string, more: object = {}): AgentSession => ({
  id, issue: null, document: null, project: null, title: id, agent: 'claude', createdAt: '2027-01-12T09:00:00.000Z', runs: [], plan: null, sessionId: null,
  activities: [{ id: 'one', at: '2027-01-12T09:30:00.000Z', type: 'prompt', body: 'Hello' }], ...more,
} as AgentSession)

const ACTIONS = { markSeen, markDoneWithUndo, archive, pin, markUnread, model: (id: string) => setSessionModel(id, 'opus'), rename: (id: string) => rename(id, 'Another title'), 'move to a project': (id: string) => setProject(id, 'p1'), snooze: (id: string) => snooze(id, '2027-02-01T09:00:00.000Z') }

for (const [name, act] of Object.entries(ACTIONS)) {
  test(`${name} changes only a chat of the person’s own`, () => {
    for (const [isShared, mine, changes] of [[false, false, true], [true, true, true], [true, false, false]] as const) {
      startStore([{ data: { runs: [], composerDrafts: {} } } as unknown as Parameters<typeof startStore>[0][number]])
      const before = [chat('a', mine ? { mine: true } : {})]
      update(s => ({ workspace: { ...s.workspace, isShared }, agentSessions: before }))
      const said = toasts().length
      act('a')
      assert.equal(getState().agentSessions[0] !== before[0], changes)
      if (!changes) assert.equal(toasts().length, said)
    }
  })
}

test('a chat in a project can be moved out of it, though no project can be chosen', () => {
  assert.equal(offersProjects({ project: null }, []), false)
  assert.equal(offersProjects({ project: null }, [{ id: 'p1' }]), true)
  assert.equal(offersProjects({ project: 'gone' }, []), true)
})
