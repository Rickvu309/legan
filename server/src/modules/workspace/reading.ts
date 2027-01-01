import { z } from 'zod'
import type { DocAccessRole, PersonRole } from '../../../../shared/index.ts'
import type { Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import { roleOf } from './access.ts'
import { dataFor, issuePlace, mayRead, namedTeamPlace, numbersFor, personIn, PLACED_BY_DATA, PROJECT_PLACED, projectRecordPlace, updatePlace, viewPlace } from './recordAccess.ts'
import { leadOf, teamPlace } from './teamAccess.ts'
import type { Reader, WorkspaceRecord } from './index.ts'

export { personIn, storedPerson } from './recordAccess.ts'

type Reading = {
  role: PersonRole | 'Owner' | null
  sole: boolean
  projectOpen(id: string): boolean
  documentRole(data: unknown): DocAccessRole | null
  recordFor(record: WorkspaceRecord): WorkspaceRecord | null
  numbersFor(numbers: Readonly<Record<string, number>>, records: readonly WorkspaceRecord[]): Record<string, number>
}

const id = z.string().min(1)
const members = z.array(id)
const project = z.object({ team: id.nullish(), members: members.optional(), lead: z.unknown().optional() })
  .refine(value => value.team !== undefined || value.members !== undefined || leadOf(value) !== null)
const document = z.object({
  owner: id.nullish(),
  visibility: z.string().optional(),
  draft: z.boolean().optional(),
  team: id.nullish(),
  project: id.nullish(),
  access: z.array(z.object({ person: id.nullish(), role: z.enum(['Owner', 'Can edit', 'Can view']) })).optional(),
})

export function projectPlace(data: unknown): { team: string | null | undefined; members: readonly string[]; lead: string | null } | null {
  const place = project.safeParse(data).data
  return place ? { team: place.team, members: place.members ?? [], lead: leadOf(place) } : null
}
const teamNamed = (data: unknown) => z.object({ team: id }).safeParse(data).data?.team
export type DocumentPlace = z.infer<typeof document>
const documentPlace = (data: unknown) => document.safeParse(data).data ?? null

export function placesOf(workspace: Reader['workspace']) {
  const people = (place: { members: readonly string[]; lead: string | null }): string[] => [...new Set([...place.members, ...(place.lead === null ? [] : [place.lead])].map(one => personIn(workspace, one)))].toSorted()
  return {
    teams(data: unknown) {
      if (data === null) return null
      const place = teamPlace(data)
      return place ? { access: place.access, members: people(place) } : { access: 'private', members: [] }
    },
    projects(data: unknown) {
      if (data === null) return null
      const place = projectPlace(data)
      return place ? { team: place.team, members: people(place) } : { team: teamNamed(data), members: [] }
    },
    documents(data: unknown): DocumentPlace | null {
      const place = documentPlace(data)
      return place && { ...place, owner: personIn(workspace, place.owner), access: place.access?.map(entry => ({ ...entry, person: personIn(workspace, entry.person) })) }
    },
    issues: issuePlace,
    savedViews: (data: WorkspaceRecord['data']) => viewPlace(workspace, data),
    orgViews: (data: WorkspaceRecord['data']) => viewPlace(workspace, data),
    templates: namedTeamPlace,
    automations: namedTeamPlace,
    ...Object.fromEntries(PROJECT_PLACED.map(collection => [collection, collection === 'updates' ? updatePlace : projectRecordPlace])),
  }
}

type PlacesOf = ReturnType<typeof placesOf>

async function placesIn(tx: Tx, workspace: Reader['workspace']) {
  const placeOf = placesOf(workspace)
  const teams = new Map<string, NonNullable<ReturnType<PlacesOf['teams']>>>()
  const projects = new Map<string, NonNullable<ReturnType<PlacesOf['projects']>>>()
  const { rows } = await tx.query<{ collection: string; id: string; data: unknown }>(
    `select collection, id, data from workspace_records
     where account_id = $1 and not deleted and collection in ('teams', 'projects')`,
    [workspace],
  )
  for (const row of rows) {
    if (row.collection === 'teams') {
      const value = placeOf.teams(row.data)
      if (value) teams.set(row.id, value)
    } else {
      const value = placeOf.projects(row.data)
      if (value) projects.set(row.id, value)
    }
  }
  return { teams, projects }
}

export type ChangedPlace = { collection: string; id: string; before: Readonly<Record<string, unknown>> | null; after: Readonly<Record<string, unknown>> | null }

export async function lostProjectReaders(tx: Tx, workspace: Reader['workspace'], changes: readonly ChangedPlace[], people: readonly { person: Reader['person']; role: PersonRole | 'Owner' }[]) {
  const now = await placesIn(tx, workspace)
  const before = { teams: new Map(now.teams), projects: new Map(now.projects) }
  const changedProjects = new Set<string>()
  const changedTeams = new Set<string>()
  for (const change of changes) {
    const { collection, id: named, before: previous } = change
    if (collection === 'teams') {
      changedTeams.add(named)
      if (previous) before.teams.set(named, previous as NonNullable<ReturnType<PlacesOf['teams']>>)
      else before.teams.delete(named)
    }
    if (collection === 'projects') {
      changedProjects.add(named)
      if (previous) before.projects.set(named, previous as NonNullable<ReturnType<PlacesOf['projects']>>)
      else before.projects.delete(named)
    }
  }
  for (const [projectId, { team }] of before.projects) {
    if (team && changedTeams.has(team)) changedProjects.add(projectId)
  }
  return people.flatMap(({ person, role }) => {
    const reader = { workspace, person }
    const open = (places: typeof now, projectId: string): boolean => {
      const data = places.projects.get(projectId)
      return !!data && mayRead({ collection: 'projects', id: projectId, data }, reader, { ...places, role })
    }
    const projects = [...changedProjects].filter(projectId => open(before, projectId) && !open(now, projectId))
    return projects.length ? [{ person, projects }] : []
  })
}

export function soleOwner(member: Pick<Reading, 'role' | 'sole'>): boolean {
  return member.sole && member.role === 'Owner'
}

const writePlaces = Symbol('writePlaces')
type WriteTx = Tx & { [writePlaces]?: { workspace: Reader['workspace']; places?: ReturnType<typeof placesIn> } }

export function withWritePlaces(tx: Tx, workspace: Reader['workspace']): WriteTx {
  return { ...tx, [writePlaces]: { workspace } }
}

export async function placeRolesIn(tx: WriteTx, workspace: Reader['workspace']) {
  const placeOf = placesOf(workspace)
  const kept = tx[writePlaces]
  const all = await (kept?.workspace === workspace ? kept.places ??= placesIn(tx, workspace) : placesIn(tx, workspace))
  return (reader: Reader, role: PersonRole | 'Owner', factory = role === 'Owner') => {
    const places = { ...all, role, factory }
    const placesThen = ({ collection, id: named, data }: WorkspaceRecord) => {
      if (collection !== 'teams' && collection !== 'projects') return places
      const then = placeOf[collection](data)
      if (!then || JSON.stringify(then) === JSON.stringify(all[collection].get(named))) return places
      return { ...places, [collection]: new Map<string, unknown>(all[collection]).set(named, then) } as typeof places
    }
    const documentRole = (data: unknown): DocAccessRole | null => {
      const place = placeOf.documents(data)
      return place && roleOf(place, reader, places)
    }
    return {
      documentRole,
      projectOpen: (named: string): boolean => {
        const data = all.projects.get(named)
        return !!data && mayRead({ collection: 'projects', id: named, data }, reader, places)
      },
      answerFor: (collection: string, place: WorkspaceRecord['data']): unknown => (collection === 'documents' ? documentRole(place) : mayRead({ collection, id: '', data: place }, reader, places)),
      recordFor(record: WorkspaceRecord): WorkspaceRecord | null {
        if (record.deleted) return !PLACED_BY_DATA.includes(record.collection) && mayRead({ ...record, data: {} }, reader, places) ? record : null
        const now = dataFor(record, reader, places)
        const then = placesThen(record)
        const data = then === places ? now : dataFor({ ...record, data: now }, reader, then)
        return data && { ...record, data }
      },
      numbersFor: (numbers: Readonly<Record<string, number>>, records: readonly WorkspaceRecord[]) =>
        numbersFor(numbers, records.filter(({ collection }) => collection === 'teams'), reader, places),
    }
  }
}

export async function documentRolesIn(tx: Tx, workspace: Reader['workspace']) {
  const rolesOf = await placeRolesIn(tx, workspace)
  return (reader: Reader, role: PersonRole | 'Owner') => rolesOf(reader, role).documentRole
}

export async function readingIn(tx: Tx, reader: Reader, membershipIn: IdentityHandle['membershipIn']): Promise<Reading> {
  const member = await membershipIn(tx, reader)
  if (!member) return { role: null, sole: false, projectOpen: () => false, documentRole: () => null, recordFor: () => null, numbersFor: () => ({}) }
  if (soleOwner(member)) return { ...member, projectOpen: () => true, documentRole: () => 'Owner', recordFor: record => record, numbersFor: numbers => ({ ...numbers }) }
  const rolesOf = await placeRolesIn(tx, reader.workspace)
  return { ...member, sole: false, ...rolesOf(reader, member.role, member.factory) }
}
