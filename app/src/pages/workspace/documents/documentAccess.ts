import type { Doc, DocAccess } from '../../../../../shared/index.ts'
import { accessOf, passedTo } from '../../../lib/access/access.ts'
import { getState, patch } from '../../../lib/store.ts'
import { documentLocationChange, documentPermissions, type LocationChange } from './documentState.ts'

const isSame = (one: DocAccess, other: DocAccess): boolean => (other.person ? one.person === other.person : !one.person && one.email?.toLowerCase() === other.email?.toLowerCase())

export const added = (list: readonly DocAccess[], entry: DocAccess): DocAccess[] => (list.some(one => isSame(one, entry)) ? [...list] : [...list, entry])

export const withRole = (list: readonly DocAccess[], entry: DocAccess, role: 'Can edit' | 'Can view' | null): DocAccess[] => list.flatMap(one => (!isSame(one, entry) || one.role === 'Owner' ? [one] : role ? [{ ...one, role }] : []))

export function shareDocument(id: string, change: (list: DocAccess[]) => DocAccess[], more: Pick<Partial<Doc>, 'visibility'> = {}): boolean {
  const state = getState()
  const doc = state.documents.find(one => one.id === id)
  if (!doc) return false
  const { shareable, manage } = documentPermissions(doc, state)
  if (!shareable) return false
  const me = state.session.me
  if (manage) {
    const access = change(accessOf({ ...doc, owner: doc.owner ?? me }, me))
    patch('documents', id, { ...more, access, draft: false })
  } else {
    const current = doc.access ?? []
    const access = change(current)
    if (more.visibility !== undefined || current.some((entry, i) => entry !== access[i])) return false
    if (access.slice(current.length).some(entry => entry.person === me || entry.person === doc.owner || entry.role === 'Owner')) return false
    patch('documents', id, { access })
  }
  return true
}

export function moveDocument(id: string, changes: LocationChange): boolean {
  const state = getState()
  const doc = state.documents.find(one => one.id === id)
  if (!doc || !documentPermissions(doc, state).manage) return false
  patch('documents', id, documentLocationChange(doc, changes, state.projects))
  return true
}

export function passDocument(id: string, person: string): boolean {
  const state = getState()
  const doc = state.documents.find(one => one.id === id)
  const me = state.session.me
  if (!doc || (doc.owner ?? me) === person || !documentPermissions(doc, state).manage) return false
  patch('documents', id, passedTo({ ...doc, owner: doc.owner ?? me }, person, me))
  return true
}
