import type { SyncedKey } from '../../../../../shared/index.ts'
import { getState, update, type AppState } from '../../store.ts'
import { SYNCED, VALUES } from '../keys.ts'
import { assemble, changes, type Data, type Entry } from '../records.ts'

export type DeleteCase = { name: string; shared?: true; serverOnly?: true; delete: { collection: string; id: string }; rows: Record<string, Record<string, Data>>; gone: string[]; changed: Record<string, Data>; bin?: Data }

const KEYS = ['teams', 'projects', 'initiatives', 'issues', 'activity', 'documents', 'favorites', 'runs', 'agentSessions', 'inbox', 'reviews', 'reviewsPending', 'updates', 'drafts', 'library', 'pins', 'deletedDocuments'] as const satisfies readonly SyncedKey[]
const EMPTY = { records: [], map: {}, value: [] }

function open({ rows, shared }: DeleteCase): AppState {
  const entriesOf = (key: SyncedKey): Entry[] => {
    const collection = SYNCED[key] === 'value' ? VALUES : key
    return Object.entries(rows[collection] ?? {}).flatMap(([id, data]) => (collection === key || id === key ? [{ collection, id, data }] : []))
  }
  const held = Object.fromEntries(KEYS.flatMap(key => {
    const entries = entriesOf(key)
    return entries.length ? [[key, assemble(key, entries, undefined)]] : key === 'reviewsPending' ? [] : [[key, EMPTY[SYNCED[key]]]]
  }))
  update({ reviewsPending: 0, ...held, workspace: { isShared: !!shared, role: 'Owner' }, session: { workspace: 'kestrelco', me: 'mv', alone: !shared } } as unknown as Partial<AppState>)
  return getState()
}

export function sentFor(one: DeleteCase, remove: (state: AppState) => Partial<AppState>) {
  const before = open(one)
  const after = { ...before, ...remove(before) }
  const sent = KEYS.flatMap(key => changes(key, before[key], after[key])).filter(({ collection }) => collection !== 'storeOrder')
  const gone = sent.flatMap(({ op, collection, id }) => (op === 'delete' ? [`${collection}/${id}`] : [])).toSorted()
  const written = Object.fromEntries(sent.filter(({ op }) => op !== 'delete').map(({ op, collection, id, data = {} }) => {
    const earlier = one.rows[collection]?.[id] ?? {}
    const whole = op === 'put' ? { ...Object.fromEntries(Object.keys(earlier).map(field => [field, null])), ...data } : data
    return [`${collection}/${id}`, Object.fromEntries(Object.entries(whole).filter(([field, value]) => field !== 'id' && JSON.stringify(value ?? null) !== JSON.stringify(earlier[field] ?? null)))]
  }))
  const { [`deletedDocuments/${one.delete.id}`]: bin, ...changed } = written
  return { gone, changed, bin: bin && { id: one.delete.id, ...bin } }
}
