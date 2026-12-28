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

const available = (t: Team) => !t.archived && (!t.private || t.joined)

const reserved = new Set(['Only you', 'Restricted', 'Workspace'])

async function projectVisibility(records: WorkspaceHandle, accountId: AccountId, id: string): Promise<string> {
  const project = await records.get<string>(accountId, 'projects', id)
  if (!project?.data || project.deleted) return 'Restricted'
  const teamId = project.data['team']
  if (teamId !== null && teamId !== undefined) {
    if (typeof teamId !== 'string' || !teamId.trim()) return 'Restricted'
    const team = await records.get<string>(accountId, 'teams', teamId)
    if (team && !team.deleted) return str(team.data?.['name']) || 'Restricted'
  }
  const members = project.data['members']
  if (!Array.isArray(members)) return 'Restricted'
  for (const member of members) if (!str(member)) return 'Restricted'
  const name = str(project.data['name'])
  return name && !reserved.has(name) ? name : 'Restricted'
}

export async function documentScope(records: WorkspaceHandle, accountId: AccountId, place: { project: string | null; team: string | null }): Promise<Scope> {
  if (place.project) return { visibility: await projectVisibility(records, accountId, place.project) }
  const teams = (await records.list(accountId, 'teams')).flatMap(r => teamOf(r) ?? [])
  const chosen = teams.find(t => available(t) && t.id === place.team)
  if (chosen) return { team: chosen.id, visibility: chosen.name }
  const settings = await records.get(accountId, SETTINGS.collection, SETTINGS.id)
  const access = str(obj(obj(obj(obj(settings?.data)['value'])['features'])['documents'])['access'])
  const joined = access === 'Team' ? teams.find(t => available(t) && t.joined) : undefined
  if (joined) return { team: joined.id, visibility: joined.name }
  return { visibility: access === 'Workspace' ? 'Workspace' : 'Only you' }
}
