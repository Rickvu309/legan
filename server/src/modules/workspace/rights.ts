import type { AccountId, Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Reader } from './index.ts'
import { lostProjectReaders, placeRolesIn, placesOf, soleOwner, type ChangedPlace } from './reading.ts'
import { PLACED_BY_DATA } from './recordAccess.ts'

type Data = Readonly<Record<string, unknown>>
export type FactoryLoss = { person: AccountId; projects: readonly string[] | null }
export type FactoryLossHandler = (tx: Tx, workspace: AccountId, losses: readonly FactoryLoss[]) => Promise<void>
export type TeamAccessHandler = (tx: Tx, workspace: AccountId, teams: readonly string[]) => Promise<void>
export type TeamRenameNotice = (tx: Tx, workspace: AccountId, teams: readonly string[], channel: string) => Promise<void>
export type Rights = Pick<IdentityHandle, 'membersIn' | 'advanceReaders'> & { moved?: (tx: Tx, workspace: AccountId) => Promise<void>; teamsMoved?: TeamAccessHandler; teamRenameNotice?: TeamRenameNotice; factoryLost?: FactoryLossHandler; factoryOpen?: (workspace: AccountId) => boolean }
type Row = { data: Data | null; deleted: boolean }
type Entry = ChangedPlace & { isNew: boolean; passed: Map<string, Data | null>; teamName?: { before: unknown; after: unknown } }
export type Touched = Map<string, Entry>

const isAnsweredByPerson = (collection: string) => collection === 'documents' || PLACED_BY_DATA.includes(collection)
const isMoved = ({ passed }: Entry) => passed.size > 1

export function noteRights(workspace: AccountId, touched: Touched, key: string, collection: string, id: string, row: Row | null, after: Data | null): void {
  const placeOf: Readonly<Record<string, (data: Data | null) => Data | null>> = placesOf(workspace)
  if (!Object.hasOwn(placeOf, collection)) return
  const prior = touched.get(key)
  const isNew = prior?.isNew ?? (isAnsweredByPerson(collection) && !row)
  if (isNew && !after) return void touched.delete(key)
  const place = (data: Data | null) => {
    const preview = placeOf[collection]!(data)
    return collection === 'teams' && preview ? { ...preview, archived: data?.['archived'] === true } : preview
  }
  const before = prior ? prior.before : place(row?.deleted ? null : row?.data ?? null)
  const next = place(after)
  const passed = prior?.passed ?? (isNew ? new Map<string, Data | null>() : new Map([[JSON.stringify(before), before]]))
  passed.set(JSON.stringify(next), next)
  const teamName = collection === 'teams' && before && next
    ? { before: prior?.teamName ? prior.teamName.before : row?.data?.['name'], after: after?.['name'] }
    : undefined
  touched.set(key, { collection, id, isNew, passed, before, after: next, ...(teamName && { teamName }) })
}

export const renamedTeams = (touched: Touched): string[] =>
  [...touched.values()].flatMap(({ id, teamName }) => teamName && teamName.before !== teamName.after ? [id] : [])

export async function advanceRights(tx: Tx, rights: Rights, workspace: AccountId, touched: Touched): Promise<void> {
  const changed = [...touched.values()].filter(isMoved)
  if (!changed.length) return
  await rights.moved?.(tx, workspace)
  const { rows } = await tx.query<{ transaction_isolation: string }>('show transaction_isolation')
  if (rows[0]?.transaction_isolation !== 'read committed') throw new Error('A change of rights requires read committed isolation.')
  const members = await rights.membersIn(tx, workspace)
  const [only] = members
  if (!only || soleOwner(only)) return
  const teams = changed.filter(({ collection }) => collection === 'teams').map(({ id }) => id)
  if (teams.length) await rights.teamsMoved?.(tx, workspace, teams)
  if (rights.factoryLost && rights.factoryOpen?.(workspace)) {
    const places = changed.filter(({ collection, before, after }) => {
      if (collection === 'projects') return !!before && (!after || (after['team'] !== null && before['team'] !== after['team']))
      if (collection !== 'teams' || !before || after?.['access'] === 'open') return false
      return !after || before['access'] === 'open' || (before['members'] as string[]).some(person => !(after['members'] as string[]).includes(person))
    })
    if (places.length) {
      const losses = await lostProjectReaders(tx, workspace, changed.filter(({ collection }) => collection === 'teams' || collection === 'projects'), members.filter(({ person, role }) => person !== workspace && role !== 'Guest'))
      if (losses.length) await rights.factoryLost(tx, workspace, losses)
    }
  }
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
