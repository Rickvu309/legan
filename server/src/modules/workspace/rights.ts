import type { AccountId, Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Reader } from './index.ts'
import { documentPlace, documentRolesIn, projectPlace, soleOwner } from './reading.ts'
import { teamPlace } from './teamAccess.ts'

type Data = Readonly<Record<string, unknown>>
export type Rights = Pick<IdentityHandle, 'membersIn' | 'advanceReaders'>
type Row = { data: Data | null; deleted: boolean }
type Entry = { collection: string; isNew: boolean; before: Data | null; after: Data | null }
export type Touched = Map<string, Entry>

const places: Readonly<Record<string, (data: unknown) => object | null>> = { teams: teamPlace, projects: projectPlace, documents: documentPlace }

function moved({ collection, before, after }: Entry): boolean {
  const [was, is] = [before, after].map(data => JSON.stringify(places[collection]!(data)))
  return was !== is
}

export function noteRights(touched: Touched, key: string, collection: string, row: Row | null, after: Data | null): void {
  if (!Object.hasOwn(places, collection)) return
  const isNew = touched.get(key)?.isNew ?? (collection === 'documents' && !row)
  if (isNew && !after) touched.delete(key)
  else touched.set(key, { collection, isNew, before: touched.has(key) ? touched.get(key)!.before : isNew ? after : row?.deleted ? null : row?.data ?? null, after })
}

export async function advanceRights(tx: Tx, rights: Rights, workspace: AccountId, touched: Touched): Promise<void> {
  const changed = [...touched.values()].filter(moved)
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
