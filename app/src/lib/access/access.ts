import type { Doc, DocAccess } from '../../../../shared/index.ts'

export const accessOf = (doc: Pick<Doc, 'access' | 'owner'>, me: string): DocAccess[] => doc.access || [{ person: doc.owner, role: 'Owner' }, ...(doc.owner !== me ? [{ person: me, role: 'Can edit' }] satisfies DocAccess[] : [])]

export const passedTo = (doc: Pick<Doc, 'access' | 'owner'>, person: string, me: string): Pick<Doc, 'access' | 'owner'> => ({
  owner: person,
  access: [{ person, role: 'Owner' }, ...accessOf(doc, me).filter(one => one.person !== person).map((one): DocAccess => (one.role === 'Owner' ? { ...one, role: 'Can edit' } : one))],
})
