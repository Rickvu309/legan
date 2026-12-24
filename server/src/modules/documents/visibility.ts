import type { AccountId } from '../../platform/index.ts'
import type { WorkspaceHandle, WorkspaceRecord } from '../workspace/index.ts'

const SETTINGS = { collection: 'storeValues', id: 'settings' }

export type Scope = { visibility: string; team?: string }

type Team = { id: string; name: string; archived: boolean; joined: boolean; private: boolean }

const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})

function teamOf(record: WorkspaceRecord): Team | null {
  if (record.deleted || !record.data) return null
  const access = record.data['access']
  return { id: record.id, name: str(record.data['name']), archived: record.data['archived'] === true, joined: record.data['joined'] === true, private: access === 'invite' || access === 'private' }
}

export const openTeam = (record: WorkspaceRecord | null): boolean => {
  const team = record && teamOf(record)
  return !!team && available(team)
}

export function mayEdit(doc: Readonly<Record<string, unknown>>, person: AccountId): boolean {
  if (doc['owner'] === person) return true
  const access = Array.isArray(doc['access']) ? doc['access'].map(obj) : null
  const shared = access?.find(entry => entry['person'] === person)
  if (shared) return shared['role'] === 'Owner' || shared['role'] === 'Can edit'
  return !access && doc['visibility'] !== 'Only you' && doc['draft'] !== true
}

const available = (t: Team) => !t.archived && (!t.private || t.joined)

export async function documentScope(records: WorkspaceHandle, accountId: AccountId, place: { project: string | null; team: string | null }): Promise<Scope> {
  const teams = (await records.list(accountId, 'teams')).flatMap(r => teamOf(r) ?? [])
  if (place.project) return { visibility: teams.find(t => t.id === place.team)?.name || 'Restricted' }
  const chosen = teams.find(t => available(t) && t.id === place.team)
  if (chosen) return { team: chosen.id, visibility: chosen.name }
  const settings = await records.get(accountId, SETTINGS.collection, SETTINGS.id)
  const access = str(obj(obj(obj(obj(settings?.data)['value'])['features'])['documents'])['access'])
  const joined = access === 'Team' ? teams.find(t => available(t) && t.joined) : undefined
  if (joined) return { team: joined.id, visibility: joined.name }
  return { visibility: access === 'Workspace' ? 'Workspace' : 'Only you' }
}
