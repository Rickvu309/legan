import type { AccountId, Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Reader } from './index.ts'
import { documentPlace, placeRolesIn, projectPlace, soleOwner, type DocumentPlace } from './reading.ts'
import { teamPlace } from './teamAccess.ts'

type Data = Readonly<Record<string, unknown>>
export type Rights = Pick<IdentityHandle, 'membersIn' | 'advanceReaders'>
type Row = { data: Data | null; deleted: boolean }
type Entry = { collection: string; isNew: boolean; passed: Map<string, object | null> }
export type Touched = Map<string, Entry>

const places: Readonly<Record<string, (data: unknown) => object | null>> = { teams: teamPlace, projects: projectPlace, documents: documentPlace }

const isMoved = ({ passed }: Entry) => passed.size > 1

export function noteRights(touched: Touched, key: string, collection: string, row: Row | null, after: Data | null): void {
  if (!Object.hasOwn(places, collection)) return
  const isNew = touched.get(key)?.isNew ?? (collection === 'documents' && !row)
  if (isNew && !after) return void touched.delete(key)
  const pass = (passed: Entry['passed'], data: Data | null) => {
    const place = places[collection]!(data)
    return passed.set(JSON.stringify(place), place)
  }
  const passed = touched.get(key)?.passed ?? (isNew ? new Map() : pass(new Map(), row?.deleted ? null : row?.data ?? null))
  touched.set(key, { collection, isNew, passed: pass(passed, after) })
}

export async function advanceRights(tx: Tx, rights: Rights, workspace: AccountId, touched: Touched): Promise<void> {
  const changed = [...touched.values()].filter(isMoved)
  if (!changed.length) return
  const { rows } = await tx.query<{ transaction_isolation: string }>('show transaction_isolation')
  if (rows[0]?.transaction_isolation !== 'read committed') throw new Error('A change of rights requires read committed isolation.')
  const members = await rights.membersIn(tx, workspace)
  const [only] = members
  if (!only || (members.length === 1 && soleOwner({ role: only.role, sole: true }))) return
  const everyone = changed.some(({ collection }) => collection !== 'documents')
  const roles = everyone ? null : await placeRolesIn(tx, workspace)
  const moves = changed.map(({ passed }) => [...passed.values()] as (DocumentPlace | null)[])
  const people = members.filter(({ person, role }) => {
    if (!roles) return true
    const roleIn = roles({ workspace, person } satisfies Reader, role)
    return moves.some(([first = null, ...rest]) => {
      const before = roleIn(first)
      return rest.some(place => roleIn(place) !== before)
    })
  })
  if (people.length) await rights.advanceReaders(tx, workspace, people.map(({ person }) => person))
}
