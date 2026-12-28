import { z } from 'zod'
import type { DocAccessRole, PersonRole } from '../../../../shared/index.ts'
import type { Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import { roleOf } from './access.ts'
import { teamPlace } from './teamAccess.ts'
import type { Reader } from './index.ts'

type Reading = {
  role: PersonRole | 'Owner' | null
  sole: boolean
  documentRole(data: unknown): DocAccessRole | null
}

const id = z.string().min(1)
const members = z.array(id)
const project = z.object({ team: id.nullish(), members: members.optional() })
  .refine(value => value.team !== undefined || value.members !== undefined)
const document = z.object({
  owner: id.nullish(),
  visibility: z.string().optional(),
  draft: z.boolean().optional(),
  team: id.nullish(),
  project: id.nullish(),
  access: z.array(z.object({ person: id.nullish(), role: z.enum(['Owner', 'Can edit', 'Can view']) })).optional(),
})

async function placesIn(tx: Tx, workspace: Reader['workspace']) {
  const teams = new Map<string, NonNullable<ReturnType<typeof teamPlace>>>()
  const projects = new Map<string, { team: string | null | undefined; members: string[] }>()
  const { rows } = await tx.query<{ collection: string; id: string; data: unknown }>(
    `select collection, id, data from workspace_records
     where account_id = $1 and not deleted and collection in ('teams', 'projects')`,
    [workspace],
  )
  for (const row of rows) {
    if (row.collection === 'teams') {
      const value = teamPlace(row.data)
      if (value) teams.set(row.id, value)
    } else {
      const value = project.safeParse(row.data)
      if (value.success) projects.set(row.id, { team: value.data.team, members: value.data.members ?? [] })
    }
  }
  return { teams, projects }
}

export function soleOwner(member: Pick<Reading, 'role' | 'sole'>): boolean {
  return member.sole && member.role === 'Owner'
}

export async function documentRolesIn(tx: Tx, workspace: Reader['workspace']) {
  const places = await placesIn(tx, workspace)
  return (reader: Reader, role: PersonRole | 'Owner') => (data: unknown): DocAccessRole | null => {
    const value = document.safeParse(data)
    return value.success ? roleOf(value.data, reader, { ...places, role }) : null
  }
}

export async function readingIn(tx: Tx, reader: Reader, membershipIn: IdentityHandle['membershipIn']): Promise<Reading> {
  const member = await membershipIn(tx, reader)
  if (!member) return { role: null, sole: false, documentRole: () => null }
  if (soleOwner(member)) return { ...member, documentRole: () => 'Owner' }
  const roles = await documentRolesIn(tx, reader.workspace)
  return { ...member, sole: false, documentRole: roles(reader, member.role) }
}
