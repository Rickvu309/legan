import type { Doc, DocAccess } from '../../../../../shared/index.ts'
import { accessOf, passedTo } from '../../../lib/access/access.ts'
import { getState, patch } from '../../../lib/store.ts'

const isSame = (one: DocAccess, other: DocAccess): boolean => (other.person ? one.person === other.person : !one.person && one.email?.toLowerCase() === other.email?.toLowerCase())

export const added = (list: readonly DocAccess[], entry: DocAccess): DocAccess[] => (list.some(one => isSame(one, entry)) ? [...list] : [...list, entry])

export const withRole = (list: readonly DocAccess[], entry: DocAccess, role: 'Can edit' | 'Can view' | null): DocAccess[] => list.flatMap(one => (!isSame(one, entry) || one.role === 'Owner' ? [one] : role ? [{ ...one, role }] : []))

export function shareDocument(id: string, change: (list: DocAccess[]) => DocAccess[], more: Pick<Partial<Doc>, 'visibility'> = {}): boolean {
  if (!getState().documents.some(one => one.id === id)) return false
  patch('documents', id, current => ({ ...more, access: change(accessOf(current, getState().session.me)), draft: false }))
  return true
}

export function passDocument(id: string, person: string): boolean {
  const doc = getState().documents.find(one => one.id === id)
  if (!doc || doc.owner === person) return false
  patch('documents', id, current => passedTo(current, person, getState().session.me))
  return true
}
