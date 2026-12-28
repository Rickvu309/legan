import type { AccountId, Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Reader } from './index.ts'
import { documentRolesIn, soleOwner } from './reading.ts'
import { teamPlace } from './teamAccess.ts'

type Data = Readonly<Record<string, unknown>>
export type Rights = Pick<IdentityHandle, 'membersIn' | 'advanceReaders'>
export type Touched = Map<string, { collection: string; before: Data | null; after: Data | null }>

const documentFields = ['owner', 'visibility', 'draft', 'team', 'project', 'access']
const fieldsOf = (data: Data | null, fields: readonly string[]) => JSON.stringify(data && fields.map(field => data[field]))

const placeOf: Readonly<Record<string, (data: Data | null) => string>> = {
  teams: data => JSON.stringify(teamPlace(data)),
  projects: data => fieldsOf(data, ['team', 'members']),
  documents: data => fieldsOf(data, documentFields),
}

export const holdsRights = (collection: string) => Object.hasOwn(placeOf, collection)

export async function advanceRights(tx: Tx, rights: Rights, workspace: AccountId, touched: Touched): Promise<void> {
  const changed = [...touched.values()].filter(({ collection, before, after }) => placeOf[collection]!(before) !== placeOf[collection]!(after))
  if (!changed.length) return
  const { rows } = await tx.query<{ transaction_isolation: string }>('show transaction_isolation')
  if (rows[0]?.transaction_isolation !== 'read committed') throw new Error('A change of rights requires read committed isolation.')
  const members = await rights.membersIn(tx, workspace)
  const [only] = members
  if (!only || (members.length === 1 && soleOwner({ role: only.role, sole: true }))) return
  const everyone = changed.some(({ collection }) => collection !== 'documents')
  const roles = everyone ? null : await documentRolesIn(tx, workspace)
  const people = members.filter(({ person, role }) => {
    if (!roles) return true
    const roleIn = roles({ workspace, person } satisfies Reader, role)
    return changed.some(({ before, after }) => (before && roleIn(before)) !== (after && roleIn(after)))
  })
  if (people.length) await rights.advanceReaders(tx, workspace, people.map(({ person }) => person))
}
