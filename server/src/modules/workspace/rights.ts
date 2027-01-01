import type { AccountId, Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Reader } from './index.ts'
import { placeRolesIn, placesOf, soleOwner } from './reading.ts'
import { PLACED_BY_DATA } from './recordAccess.ts'

type Data = Readonly<Record<string, unknown>>
export type Rights = Pick<IdentityHandle, 'membersIn' | 'advanceReaders'> & { moved?: (tx: Tx, workspace: AccountId) => Promise<void> }
type Row = { data: Data | null; deleted: boolean }
type Entry = { collection: string; isNew: boolean; passed: Map<string, Data | null> }
export type Touched = Map<string, Entry>

const isAnsweredByPerson = (collection: string) => collection === 'documents' || PLACED_BY_DATA.includes(collection)
const isMoved = ({ passed }: Entry) => passed.size > 1

export function noteRights(workspace: AccountId, touched: Touched, key: string, collection: string, row: Row | null, after: Data | null): void {
  const placeOf: Readonly<Record<string, (data: Data | null) => Data | null>> = placesOf(workspace)
  if (!Object.hasOwn(placeOf, collection)) return
  const isNew = touched.get(key)?.isNew ?? (isAnsweredByPerson(collection) && !row)
  if (isNew && !after) return void touched.delete(key)
  const pass = (passed: Entry['passed'], data: Data | null) => {
    const place = placeOf[collection]!(data)
    return passed.set(JSON.stringify(place), place)
  }
  const passed = touched.get(key)?.passed ?? (isNew ? new Map() : pass(new Map(), row?.deleted ? null : row?.data ?? null))
  touched.set(key, { collection, isNew, passed: pass(passed, after) })
}

export async function advanceRights(tx: Tx, rights: Rights, workspace: AccountId, touched: Touched): Promise<void> {
  const changed = [...touched.values()].filter(isMoved)
  if (!changed.length) return
  await rights.moved?.(tx, workspace)
  const { rows } = await tx.query<{ transaction_isolation: string }>('show transaction_isolation')
  if (rows[0]?.transaction_isolation !== 'read committed') throw new Error('A change of rights requires read committed isolation.')
  const members = await rights.membersIn(tx, workspace)
  const [only] = members
  if (!only || soleOwner(only)) return
  const everyone = changed.some(({ collection }) => !isAnsweredByPerson(collection))
  const roles = everyone ? null : await placeRolesIn(tx, workspace)
  const moves = changed.map(({ collection, passed }) => ({ collection, places: [...passed.values()] }))
  const people = members.filter(({ person, role }) => {
    if (!roles) return true
    const { answerFor } = roles({ workspace, person } satisfies Reader, role)
    return moves.some(({ collection, places: [first = null, ...rest] }) => {
      const before = answerFor(collection, first)
      return rest.some(place => answerFor(collection, place) !== before)
    })
  })
  if (people.length) await rights.advanceReaders(tx, workspace, people.map(({ person }) => person))
}
