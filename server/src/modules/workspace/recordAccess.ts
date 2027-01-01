import type { roleOf } from './access.ts'
import type { Reader, WorkspaceRecord } from './index.ts'

type Places = Parameters<typeof roleOf>[2] & { factory?: boolean }
type Subject = { reader: Reader; places: Places }
type Reach = 'everyone' | 'owner' | 'nobody'
type Read = Pick<WorkspaceRecord, 'collection' | 'id' | 'data'>
type Data = NonNullable<WorkspaceRecord['data']>

const FACTORY_PROJECTS: ReadonlySet<string> = new Set([
  'requirements', 'blueprints', 'factoryRevisions', 'workOrders', 'workAttempts', 'workReviews', 'specProposals',
  'guidanceNotes', 'workDeliveries', 'factoryPhases', 'factoryComments', 'factorySuggestions', 'testCases',
  'testRuns', 'testResults', 'feedback', 'feedbackThemes',
])
export const PROJECT_PLACED: readonly string[] = ['updates', ...FACTORY_PROJECTS]
export const PLACED_BY_DATA: readonly string[] = ['issues', 'savedViews', 'orgViews', 'templates', 'automations', ...PROJECT_PLACED]
const PLACED_BY_KIND: readonly string[] = ['labels', 'labelGroups', 'labelMeta', 'people', 'storeValues']
export const PLACE_FIELDS: readonly string[] = ['team', 'project', 'importedPrivate', 'owner', 'shared', 'access', 'members', 'lead', 'target', 'kind']

const TEAM_OUTSIDE = ['name', 'key', 'icon', 'color', 'access', 'archived']
const AUTOMATION_NAMED = ['id', 'name']
const WORKSPACE_SHOWN = ['id', 'name', 'initials', 'slug', 'color']
const STORED_OWNER = 'mv'

export function personIn<T>(workspace: Reader['workspace'], stored: T): T | Reader['workspace'] {
  return stored === STORED_OWNER ? workspace : stored
}

export function storedPerson(workspace: Reader['workspace'], person: Reader['person']): string {
  return person === workspace ? STORED_OWNER : person
}

export function allowedWeb(reader: Reader, web: unknown): boolean {
  return !!web && typeof web === 'object' && 'by' in web && personIn(reader.workspace, web.by) === reader.person
}

export function withOwnWeb<T extends Data>(reader: Reader, data: T): T {
  return data['web'] && !allowedWeb(reader, data['web']) ? { ...data, web: null } : data
}

const unplaced = (value: unknown) => value === null || value === undefined || value === ''
const only = (data: Data, fields: readonly string[]): Data => Object.fromEntries(Object.entries(data).filter(([field]) => fields.includes(field)))

function nameIn(value: unknown): string | false | null {
  if (unplaced(value)) return null
  return typeof value === 'string' ? value : false
}

export function issuePlace(data: WorkspaceRecord['data']): { team: string | null | undefined; project: string | false | null; importedPrivate: boolean } | null {
  if (!data) return null
  const { team, project, importedPrivate } = data
  return { team: team === null || typeof team === 'string' ? team : undefined, project: nameIn(project), importedPrivate: !!importedPrivate }
}

export function viewPlace(workspace: Reader['workspace'], data: WorkspaceRecord['data']): { owner: string | false | null; shared: string | null } | null {
  return data && { owner: nameIn(personIn(workspace, data['owner'])), shared: data['shared'] === 'Only me' ? null : nameIn(data['shared']) || null }
}

export function namedTeamPlace(data: WorkspaceRecord['data']): { team: string | false | null } | null {
  return data && { team: nameIn(data['team']) }
}

export function projectRecordPlace(data: WorkspaceRecord['data']) {
  return data && { project: nameIn(data['project']) }
}

export function updatePlace(data: WorkspaceRecord['data']) {
  return data && { kind: data['kind'], target: nameIn(data['target']) }
}

function strictest(one: Reach, other: Reach): Reach {
  if (one === 'nobody' || other === 'nobody') return 'nobody'
  return one === 'owner' || other === 'owner' ? 'owner' : 'everyone'
}

function teamLetsIn(id: string, { reader: { person }, places }: Subject): boolean {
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
  if (subject.places.role === 'Guest' && !project.members.includes(subject.reader.person)) return 'nobody'
  return teamReach(project.team, subject)
}

function placedProjectReach(project: unknown, subject: Subject): Reach {
  return typeof project === 'string' && subject.places.projects.has(project) ? projectReach(project, subject) : 'nobody'
}

function issueReach(data: Data, subject: Subject): Reach {
  const team = teamReach(data['team'], subject)
  if (!unplaced(data['project'])) return strictest(team, projectReach(data['project'], subject))
  if (data['importedPrivate']) return strictest(team, 'owner')
  return subject.places.role === 'Guest' ? 'nobody' : team
}

const namedTeamReach = (team: unknown, subject: Subject): Reach => (unplaced(team) ? 'everyone' : teamReach(team, subject))

function viewReach(data: Data, subject: Subject): Reach {
  const { reader: { workspace, person }, places: { role } } = subject
  const { owner, shared } = viewPlace(workspace, data)!
  if (owner ? owner === person : role === 'Owner') return 'everyone'
  if (role === 'Guest' || !shared) return 'nobody'
  return shared === 'Workspace' || teamLetsIn(shared, subject) ? 'everyone' : 'nobody'
}

function reachOf({ collection, id, data }: Read, subject: Subject): Reach {
  const { places } = subject
  if (!data) return 'nobody'
  if (collection === 'issues') return issueReach(data, subject)
  if (collection === 'updates') {
    const { kind, target } = updatePlace(data)!
    if (!target) return 'nobody'
    if (kind === 'initiative') return 'owner'
    return kind === 'project' ? placedProjectReach(target, subject) : 'nobody'
  }
  if (collection === 'checkTries') return (places.factory ?? places.role === 'Owner') ? 'everyone' : 'nobody'
  if (FACTORY_PROJECTS.has(collection)) {
    const { project } = projectRecordPlace(data)!
    if (!(places.factory ?? places.role === 'Owner')) return 'nobody'
    return project === null ? 'owner' : placedProjectReach(project, subject)
  }
  if (collection === 'projects') return places.projects.has(id) ? projectReach(id, subject) : strictest('owner', teamReach(data['team'], subject))
  if (collection === 'savedViews' || collection === 'orgViews') return viewReach(data, subject)
  if (places.role === 'Guest') return 'nobody'
  if (collection === 'teamActivity') return teamLetsIn(id, subject) ? 'everyone' : 'nobody'
  if (collection === 'teams') return teamLetsIn(id, subject) ? 'everyone' : 'owner'
  if (collection === 'templates' || collection === 'automations') return namedTeamReach(data['team'], subject)
  if (collection === 'storeValues') return id === 'workspace' ? 'everyone' : 'owner'
  return PLACED_BY_KIND.includes(collection) ? 'everyone' : 'nobody'
}

export function mayRead(record: Read, reader: Reader, places: Places): boolean {
  const reach = reachOf(record, { reader, places })
  return reach === 'everyone' || (reach === 'owner' && places.role === 'Owner')
}

export function dataFor(record: Read, reader: Reader, places: Places): WorkspaceRecord['data'] {
  const { collection, id, data } = record
  if (!data || !mayRead(record, reader, places)) return null
  const subject = { reader, places }
  if (collection === 'issues') return withOwnWeb(reader, data)
  if (collection === 'teams') {
    if (!Object.hasOwn(data, 'members') || !teamLetsIn(id, subject)) return only(data, TEAM_OUTSIDE)
    return { ...data, joined: places.teams.get(id)!.members.includes(reader.person) }
  }
  if (collection === 'people') {
    if (personIn(reader.workspace, id) === reader.person) {
      const teams = [...places.teams].flatMap(([team, place]) => place.members.includes(reader.person) ? [team] : [])
      return { ...data, teams: teams.toSorted() }
    }
    const shown = places.role === 'Owner' || places.role === 'Admin' ? data : Object.fromEntries(Object.entries(data).filter(([key]) => key !== 'factory'))
    return Array.isArray(shown['teams']) ? { ...shown, teams: shown['teams'].filter(team => typeof team === 'string' && teamLetsIn(team, subject)) } : shown
  }
  if (places.role === 'Owner') return data
  if (collection === 'automations') return only(data, AUTOMATION_NAMED)
  if (collection !== 'storeValues') return data
  const value = data['value']
  return value && typeof value === 'object' ? { value: only(value as Data, WORKSPACE_SHOWN) } : {}
}

export function numbersFor(numbers: Readonly<Record<string, number>>, teams: readonly Read[], reader: Reader, places: Places): Record<string, number> {
  if (places.role === 'Guest') return {}
  const whole = new Map<unknown, boolean>()
  for (const { id, data } of teams) {
    const key = data?.['key']
    whole.set(key, (whole.get(key) ?? true) && teamLetsIn(id, { reader, places }))
  }
  return Object.fromEntries(Object.entries(numbers).filter(([key]) => whole.get(key) ?? places.role === 'Owner'))
}
