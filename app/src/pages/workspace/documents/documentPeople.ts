import type { Doc, DocRevision, Person, Workspace } from '../../../../../shared/index.ts'

export const LEGAN = { id: 'legan', name: 'Legan' }

type Owned = Pick<Doc, 'owner' | 'createdBy'>

type Edited = Owned & Pick<Doc, 'touched' | 'editor' | 'updatedBy'> & { revisions?: readonly Pick<DocRevision, 'who'>[] }

export const ownerIdOf = (doc: Owned): string | null => doc.owner ?? (doc.createdBy === 'legan' ? 'legan' : null)

export function editorIdOf(doc: Edited): string | null {
  if (doc.touched) return doc.editor || ownerIdOf(doc)
  return doc.revisions?.[0]?.who || doc.updatedBy || ownerIdOf(doc)
}

export function personOf<P extends Pick<Person, 'id' | 'name'>>(id: string | null | undefined, people: readonly P[], me: string | null | undefined, workspace?: Pick<Workspace, 'id'> & { isShared?: boolean }) {
  if (!id) return { person: null, name: 'No one' }
  if (id === 'legan') return { person: LEGAN, name: LEGAN.name }
  const useReader = workspace?.isShared !== true && String(id).startsWith('acct_')
  const found = people.find(p => p.id === (useReader ? me : id))
  return found ? { person: found, name: found.name } : { person: null, name: 'a former member', former: true }
}
