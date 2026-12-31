import type { AccountId, Tx } from '../../platform/index.ts'
import type { Policy, Reader, WorkspaceHandle, WorkspaceRecord } from '../workspace/index.ts'

const SETTINGS = { collection: 'storeValues', id: 'settings' }

export type Scope = { visibility: string; team?: string }

type Team = { id: string; name: string; archived: boolean; joined: boolean; private: boolean }

const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})

function teamOf(record: WorkspaceRecord, person?: string): Team | null {
  if (record.deleted || !record.data) return null
  const { access, members } = record.data
  const joined = person !== undefined && Array.isArray(members) ? members.includes(person) : record.data['joined'] === true
  return { id: record.id, name: str(record.data['name']), archived: record.data['archived'] === true, joined, private: access === 'invite' || access === 'private' }
}

export const openTeam = (record: WorkspaceRecord | null): boolean => {
  const team = record && teamOf(record)
  return !!team && available(team)
}

const available = (t: Team) => !t.archived && (!t.private || t.joined)

const reserved = new Set(['Only you', 'Restricted', 'Workspace'])

async function projectVisibility(records: WorkspaceHandle, accountId: AccountId, id: string, options: { tx?: Tx }): Promise<string> {
  const project = await records.get<string>(accountId, 'projects', id, options)
  if (!project?.data || project.deleted) return 'Restricted'
  const teamId = project.data['team']
  if (teamId !== null && teamId !== undefined) {
    if (typeof teamId !== 'string' || !teamId.trim()) return 'Restricted'
    const team = await records.get<string>(accountId, 'teams', teamId, options)
    if (team && !team.deleted) return str(team.data?.['name']) || 'Restricted'
  }
  const members = project.data['members']
  if (!Array.isArray(members)) return 'Restricted'
  for (const member of members) if (!str(member)) return 'Restricted'
  const name = str(project.data['name'])
  return name && !reserved.has(name) ? name : 'Restricted'
}

export async function documentSettings(records: WorkspaceHandle, accountId: AccountId, options: { tx?: Tx } = {}) {
  const settings = await records.get(accountId, SETTINGS.collection, SETTINGS.id, options)
  return obj(obj(obj(obj(settings?.data)['value'])['features'])['documents'])
}

export async function documentScope(records: WorkspaceHandle, writer: AccountId | Reader, place: { project: string | null; team: string | null }, options: { tx?: Tx } = {}): Promise<Scope> {
  const [accountId, person] = typeof writer === 'string' ? [writer] : [writer.workspace, records.storedPerson(writer)]
  if (place.project) return { visibility: await projectVisibility(records, accountId, place.project, options) }
  const teams = (await records.list(accountId, 'teams', options)).flatMap(r => teamOf(r, person) ?? [])
  const chosen = teams.find(t => available(t) && t.id === place.team)
  if (chosen) return { team: chosen.id, visibility: chosen.name }
  const access = str((await documentSettings(records, accountId, options))['access'])
  const joined = access === 'Team' ? teams.find(t => available(t) && t.joined) : undefined
  if (joined) return { team: joined.id, visibility: joined.name }
  return { visibility: access === 'Workspace' ? 'Workspace' : 'Only you' }
}

type Change = Parameters<NonNullable<Policy['rewrite']>>[0]

const CLOSED = ['Only you', 'Restricted']
const timeOf = (value: unknown): number => (typeof value === 'number' ? value : 0)

async function namesPlace({ before, next, read }: Change): Promise<boolean> {
  const [team, visibility] = [str(next['team']), str(next['visibility'])]
  const isMove = timeOf(next['movedAt']) > timeOf(before?.['movedAt'])
  if (!team) return visibility === 'Workspace' && (isMove || visibility !== str(before?.['visibility']))
  if (!isMove && team === str(before?.['team'])) return false
  const target = await read('teams', team)
  return target !== null && target['archived'] !== true
}

export async function closesWithoutPlace(change: Change): Promise<Change['next']> {
  const { before, next } = change
  if (!str(before?.['project']) || str(next['project']) || await namesPlace(change)) return next
  const { team: _team, ...rest } = next
  return { ...rest, visibility: CLOSED.includes(str(next['visibility'])) ? next['visibility'] : 'Restricted', ...(next['pinnedToTeam'] ? { pinnedToTeam: null } : {}) }
}
