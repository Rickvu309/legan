import type { roleOf } from './access.ts'
import type { Reader, WorkspaceRecord } from './index.ts'

type Places = Parameters<typeof roleOf>[2]
type Subject = { person: string; places: Places }
type Reach = 'everyone' | 'owner' | 'nobody'
type Read = Pick<WorkspaceRecord, 'collection' | 'id' | 'data'>

const TEAM_OUTSIDE = ['name', 'key', 'icon', 'color', 'access', 'archived']

const unplaced = (value: unknown) => value === null || value === undefined || value === ''

function projectNamed(value: unknown): string | false | null {
  if (unplaced(value)) return null
  return typeof value === 'string' ? value : false
}

export function issuePlace(data: WorkspaceRecord['data']): { team: string | null | undefined; project: string | false | null; importedPrivate: boolean } | null {
  if (!data) return null
  const { team, project, importedPrivate } = data
  return { team: team === null || typeof team === 'string' ? team : undefined, project: projectNamed(project), importedPrivate: !!importedPrivate }
}

function strictest(one: Reach, other: Reach): Reach {
  if (one === 'nobody' || other === 'nobody') return 'nobody'
  return one === 'owner' || other === 'owner' ? 'owner' : 'everyone'
}

function teamLetsIn(id: string, { person, places }: Subject): boolean {
  const team = places.teams.get(id)
  return !!team && (team.access === 'open' || team.members.includes(person))
}

function teamReach(id: unknown, subject: Subject): Reach {
  if (id === null) return 'everyone'
  if (typeof id !== 'string' || !subject.places.teams.has(id)) return 'owner'
  return teamLetsIn(id, subject) ? 'everyone' : 'nobody'
}

function projectReach(id: unknown, subject: Subject): Reach {
  const project = typeof id === 'string' ? subject.places.projects.get(id) : undefined
  if (!project) return 'owner'
  if (subject.places.role === 'Guest' && !project.members.includes(subject.person)) return 'nobody'
  return teamReach(project.team, subject)
}

function issueReach(data: NonNullable<WorkspaceRecord['data']>, subject: Subject): Reach {
  const team = teamReach(data['team'], subject)
  if (!unplaced(data['project'])) return strictest(team, projectReach(data['project'], subject))
  if (data['importedPrivate']) return strictest(team, 'owner')
  return subject.places.role === 'Guest' ? 'nobody' : team
}

function reachOf(record: Read, subject: Subject): Reach {
  const { places } = subject
  if (!record.data) return 'nobody'
  if (record.collection === 'issues') return issueReach(record.data, subject)
  if (record.collection === 'projects') {
    return places.projects.has(record.id) ? projectReach(record.id, subject) : strictest('owner', teamReach(record.data['team'], subject))
  }
  if (places.role === 'Guest') return 'nobody'
  if (record.collection === 'teams') return teamLetsIn(record.id, subject) ? 'everyone' : 'owner'
  return record.collection === 'labels' || record.collection === 'labelGroups' ? 'everyone' : 'nobody'
}

export function mayRead(record: Read, { person }: Pick<Reader, 'person'>, places: Places): boolean {
  const reach = reachOf(record, { person, places })
  return reach === 'everyone' || (reach === 'owner' && places.role === 'Owner')
}

export function dataFor(record: Read, { person }: Pick<Reader, 'person'>, places: Places): WorkspaceRecord['data'] {
  if (!record.data || !mayRead(record, { person }, places)) return null
  if (record.collection !== 'teams' || teamLetsIn(record.id, { person, places })) return record.data
  return Object.fromEntries(Object.entries(record.data).filter(([field]) => TEAM_OUTSIDE.includes(field)))
}

export function numbersFor(numbers: Readonly<Record<string, number>>, teams: readonly Read[], { person }: Pick<Reader, 'person'>, places: Places): Record<string, number> {
  if (places.role === 'Guest') return {}
  const whole = new Map<unknown, boolean>()
  for (const { id, data } of teams) {
    const key = data?.['key']
    whole.set(key, (whole.get(key) ?? true) && teamLetsIn(id, { person, places }))
  }
  return Object.fromEntries(Object.entries(numbers).filter(([key]) => whole.get(key) ?? places.role === 'Owner'))
}
