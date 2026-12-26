import type { Doc, DocAccess } from '../../../../shared/index.ts'

type Shared = Pick<Doc, 'access' | 'owner' | 'visibility' | 'draft'>

export function accessOf(doc: Shared, me: string, passedOn = false): DocAccess[] {
  const isOpen = doc.visibility === 'Workspace' && !doc.draft
  const alone = doc.owner === me || (passedOn && !isOpen)
  return doc.access || [{ person: doc.owner, role: 'Owner' }, ...(alone ? [] : [{ person: me, role: 'Can edit' }] satisfies DocAccess[])]
}

export const passedTo = (doc: Shared, person: string, me: string): Pick<Doc, 'access' | 'owner'> => ({
  owner: person,
  access: [{ person, role: 'Owner' }, ...accessOf(doc, me, true).filter(one => one.person !== person).map((one): DocAccess => (one.role === 'Owner' ? { ...one, role: 'Can edit' } : one))],
})
