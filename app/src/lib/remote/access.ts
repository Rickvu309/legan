import type { Doc, DocAccess } from '../../../../shared/index.ts'
import { same } from './records.ts'
import type { Data } from './records.ts'
import { isData } from './stored.ts'

export const accessOf = (doc: Pick<Doc, 'access' | 'owner'>, me: string): DocAccess[] => doc.access || [{ person: doc.owner, role: 'Owner' }, ...(doc.owner !== me ? [{ person: me, role: 'Can edit' }] satisfies DocAccess[] : [])]

export const passedTo = (doc: Pick<Doc, 'access' | 'owner'>, person: string, me: string): Pick<Doc, 'access' | 'owner'> => ({
  owner: person,
  access: [{ person, role: 'Owner' }, ...accessOf(doc, me).filter(one => one.person !== person).map((one): DocAccess => (one.role === 'Owner' ? { ...one, role: 'Can edit' } : one))],
})

const isAccess = (list: unknown): list is DocAccess[] => Array.isArray(list) && list.every(isData)

const whoOf = ({ person, email }: DocAccess): string => (person ? `person ${person}` : `email ${(email ?? '').toLowerCase()}`)

const byWho = (list: readonly DocAccess[]): Map<string, DocAccess> => new Map(list.map(one => [whoOf(one), one]))

const smaller = (one: DocAccess, other: DocAccess): DocAccess['role'] => (one.role === 'Can edit' && other.role === 'Can edit' ? 'Can edit' : 'Can view')

const ROLES: readonly (DocAccess['role'] | undefined)[] = [undefined, 'Can view', 'Can edit', 'Owner']

const ownerIn = (list: readonly DocAccess[]): DocAccess | undefined => list.find(one => one.role === 'Owner')

export function accessAfter(now: unknown, from: unknown, to: unknown): unknown {
  if (now === undefined || !isAccess(now) || !isAccess(from) || !isAccess(to)) return to
  const [here, before, after] = [now, from, to].map(byWho)
  const owner = ownerIn(to)
  const passed = !!owner && !!ownerIn(from) && before!.get(whoOf(owner))?.role !== 'Owner'
  const left = now.flatMap(one => {
    const [was, next] = [before!.get(whoOf(one)), after!.get(whoOf(one))]
    if (passed && next === owner) return [{ ...one, role: owner.role }]
    if (one.role === 'Owner' ? !passed || was?.role !== 'Owner' : same(was, next)) return [one]
    if (!next) return one.role === 'Owner' ? [{ ...one, role: 'Can edit' as const }] : []
    return [{ ...one, role: was?.role === one.role ? next.role : smaller(one, next) }]
  })
  const all = [...left, ...to.filter(one => !before!.has(whoOf(one)) && !here!.has(whoOf(one)))]
  return passed ? [...all.filter(one => one.role === 'Owner'), ...all.filter(one => one.role !== 'Owner')] : all
}

const widthOf = (visibility: unknown): number => {
  const at = ['Only you', 'Restricted'].indexOf(String(visibility))
  return at >= 0 ? at : visibility === 'Workspace' ? 3 : 2
}

export const visibilityAfter = (now: unknown, from: unknown, to: unknown): unknown => (same(now ?? null, from ?? null) || widthOf(to) < widthOf(now) ? to : now)

export function overtaken(now: Data, from: Data, to: Data): boolean {
  const [current, old, next] = [now, from, to].map(doc => doc['owner'] ?? null)
  if (old === next || current === next) return false
  if (current !== old) return true
  const [here, before, after] = [now, from, to].map(doc => (isAccess(doc['access']) ? doc['access'] : null))
  const owner = after && ownerIn(after)
  if (!here || !before || !owner) return false
  const [role, was] = [here, before].map(list => ROLES.indexOf(byWho(list).get(whoOf(owner))?.role))
  return role! < was!
}
