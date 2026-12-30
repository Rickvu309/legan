import type { Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Reader } from './index.ts'
import { documentRolesIn, soleOwner } from './reading.ts'
import { sourcesOpenIn, type Sources } from './visible.ts'

export type Writes = 'yes' | 'not theirs' | 'not for all'

export async function writesInto(tx: Tx, people: Pick<IdentityHandle, 'membershipIn' | 'membersIn'>, reader: Reader, documentId: string, sources: () => Promise<Sources | null>): Promise<Writes> {
  const { workspace, person } = reader
  const member = await people.membershipIn(tx, reader)
  if (person === workspace && member && soleOwner(member)) return 'yes'
  const { rows: [document] } = await tx.query<{ data: unknown }>("select data from workspace_records where account_id = $1 and collection = 'documents' and id = $2 and not deleted", [workspace, documentId])
  if (!member || !document) return 'not theirs'
  const roleIn = await documentRolesIn(tx, workspace)
  const roleOf = (one: Pick<typeof members[number], 'person' | 'role'>) => roleIn({ workspace, person: one.person }, one.role)(document.data)
  const own = roleOf({ person, role: member.role })
  if (own !== 'Owner' && own !== 'Can edit') return 'not theirs'
  const members = await people.membersIn(tx, workspace)
  if (!members.some(one => one.person !== person && roleOf(one))) return 'yes'
  const given = await sources()
  return given && (await sourcesOpenIn(tx, workspace, people, document.data, given)) ? 'yes' : 'not for all'
}
