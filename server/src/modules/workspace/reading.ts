import { z } from 'zod'
import type { DocAccessRole, PersonRole } from '../../../../shared/index.ts'
import type { Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import { roleOf } from './access.ts'
import { issuePlace, mayRead } from './recordAccess.ts'
import { leadOf, teamPlace } from './teamAccess.ts'
import type { Reader } from './index.ts'

type Reading = {
  role: PersonRole | 'Owner' | null
  sole: boolean
  documentRole(data: unknown): DocAccessRole | null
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

const STORED_OWNER = 'mv'

export function personIn<T>(workspace: Reader['workspace'], stored: T): T | Reader['workspace'] {
  return stored === STORED_OWNER ? workspace : stored
}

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

export function soleOwner(member: Pick<Reading, 'role' | 'sole'>): boolean {
  return member.sole && member.role === 'Owner'
}

export async function placeRolesIn(tx: Tx, workspace: Reader['workspace']) {
  const all = await placesIn(tx, workspace)
  return (reader: Reader, role: PersonRole | 'Owner') => {
    const places = { ...all, role }
    return {
      documents: (place: DocumentPlace | null): DocAccessRole | null => place && roleOf(place, reader, places),
      issues: (place: ReturnType<PlacesOf['issues']>): boolean => mayRead({ collection: 'issues', id: '', data: place }, reader, places),
    }
  }
}

export async function documentRolesIn(tx: Tx, workspace: Reader['workspace']) {
  const roles = await placeRolesIn(tx, workspace)
  const placeOf = placesOf(workspace)
  return (reader: Reader, role: PersonRole | 'Owner') => {
    const roleIn = roles(reader, role).documents
    return (data: unknown) => roleIn(placeOf.documents(data))
  }
}

export async function readingIn(tx: Tx, reader: Reader, membershipIn: IdentityHandle['membershipIn']): Promise<Reading> {
  const member = await membershipIn(tx, reader)
  if (!member) return { role: null, sole: false, documentRole: () => null }
  if (soleOwner(member)) return { ...member, documentRole: () => 'Owner' }
  const roles = await documentRolesIn(tx, reader.workspace)
  return { ...member, sole: false, documentRole: roles(reader, member.role) }
}
