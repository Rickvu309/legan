import type { Doc, DocAccess } from '../../../../shared/index.ts'
import { same } from './records.ts'
import { isData } from './stored.ts'

export const accessOf = (doc: Pick<Doc, 'access' | 'owner'>, me: string): DocAccess[] => doc.access || [{ person: doc.owner, role: 'Owner' }, ...(doc.owner !== me ? [{ person: me, role: 'Can edit' }] satisfies DocAccess[] : [])]

const isAccess = (list: unknown): list is DocAccess[] => Array.isArray(list) && list.every(isData)

const whoOf = ({ person, email }: DocAccess): string => (person ? `person ${person}` : `email ${(email ?? '').toLowerCase()}`)

const byWho = (list: readonly DocAccess[]): Map<string, DocAccess> => new Map(list.map(one => [whoOf(one), one]))

const smaller = (one: DocAccess, other: DocAccess): DocAccess['role'] => (one.role === 'Can edit' && other.role === 'Can edit' ? 'Can edit' : 'Can view')

export function accessAfter(now: unknown, from: unknown, to: unknown): unknown {
  if (now === undefined || !isAccess(now) || !isAccess(from) || !isAccess(to)) return to
  const [here, before, after] = [now, from, to].map(byWho)
  const left = now.flatMap(one => {
    const [was, next] = [before!.get(whoOf(one)), after!.get(whoOf(one))]
    if (one.role === 'Owner' || same(was, next)) return [one]
    if (!next) return []
    return [{ ...one, role: was?.role === one.role ? next.role : smaller(one, next) }]
  })
  return [...left, ...to.filter(one => !before!.has(whoOf(one)) && !here!.has(whoOf(one)))]
}
