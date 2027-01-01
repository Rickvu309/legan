import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { SyncedKey } from '../../../../shared/index.ts'
import { assemble, changes, type Data, type Entry } from '../../lib/remote/records.ts'
import { SYNCED, VALUES } from '../../lib/remote/keys.ts'
import { getState, type AppState } from '../../lib/store.ts'
import { detachIssue } from '../issue/lifecycle.ts'
import { deleteSnapshot, withoutDocument } from './documents/documentState.ts'
import { detachProject } from './projectDelete.ts'

type Case = { name: string; shared?: true; delete: { collection: 'issues' | 'projects' | 'documents'; id: string }; rows: Record<string, Record<string, Data>>; gone: string[]; changed: Record<string, Data>; bin?: Data }

const { now, cases } = JSON.parse(readFileSync(new URL('../../../../server/src/modules/workspace/lifecycleRules.json', import.meta.url), 'utf8')) as { now: string; cases: Case[] }
const KEYS = ['teams', 'projects', 'initiatives', 'issues', 'activity', 'documents', 'favorites', 'runs', 'agentSessions', 'inbox', 'reviews', 'reviewsPending', 'updates', 'drafts', 'library', 'pins', 'deletedDocuments'] as const satisfies readonly SyncedKey[]
const EMPTY = { records: [], map: {}, value: [] }

function stateOf({ rows, shared }: Case): AppState {
  const entries = (key: SyncedKey): Entry[] => Object.entries(rows[SYNCED[key] === 'value' ? VALUES : key] ?? {}).flatMap(([id, data]) => (SYNCED[key] !== 'value' || id === key ? [{ collection: SYNCED[key] === 'value' ? VALUES : key, id, data }] : []))
  const held = Object.fromEntries(KEYS.map(key => [key, entries(key).length ? assemble(key, entries(key), undefined) : EMPTY[SYNCED[key]]]))
  const state = getState()
  return { ...state, ...held, workspace: { ...state.workspace, isShared: !!shared, role: 'Owner' }, session: { ...state.session, me: 'mv', alone: !shared } } as AppState
}

function removed(state: AppState, { collection, id }: Case['delete']): Partial<AppState> {
  if (collection === 'issues') return detachIssue(state, state.issues.find(issue => issue.id === id)!).changes
  if (collection === 'projects') return detachProject(state, id)!.changes as Partial<AppState>
  const entry = deleteSnapshot(state, id, Date.parse(now))!
  return { ...(entry.personal && { deletedDocuments: [entry] }), ...withoutDocument(state, id, entry.projects) }
}

for (const one of cases) {
  test(`the page deletes as the shared table says: ${one.name}`, () => {
    const before = stateOf(one)
    const after = { ...before, ...removed(before, one.delete) }
    const sent = KEYS.flatMap(key => changes(key, before[key], after[key])).filter(({ collection }) => collection !== 'storeOrder')
    const nameOf = ({ collection, id }: { collection: string; id: string }) => `${collection}/${id}`
    assert.deepEqual(sent.filter(({ op }) => op === 'delete').map(nameOf).toSorted(), one.gone.toSorted())
    const { [`deletedDocuments/${one.delete.id}`]: bin, ...changed } = Object.fromEntries(sent.filter(({ op }) => op !== 'delete').map(change => {
      const earlier = one.rows[change.collection]?.[change.id] ?? {}
      const data = change.op === 'put' && Object.keys(earlier).length ? { ...Object.fromEntries(Object.keys(earlier).map(field => [field, null])), ...change.data } : change.data ?? {}
      return [nameOf(change), Object.fromEntries(Object.entries(data).filter(([field, value]) => field !== 'id' && JSON.stringify(value ?? null) !== JSON.stringify(earlier[field] ?? null)))]
    }))
    assert.deepEqual(changed, one.changed)
    assert.deepEqual(bin && { id: one.delete.id, ...bin }, one.bin)
  })
}
