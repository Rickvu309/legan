export const LEGAN = { id: 'legan', name: 'Legan' }

export const ownerIdOf = doc => doc.owner ?? (doc.createdBy === 'legan' ? 'legan' : null)

export function editorIdOf(doc) {
  if (doc.touched) return doc.editor || ownerIdOf(doc)
  return doc.revisions?.[0]?.who || doc.updatedBy || ownerIdOf(doc)
}

export function personOf(id, people, me) {
  if (!id) return { person: null, name: 'No one' }
  if (id === 'legan') return { person: LEGAN, name: LEGAN.name }
  const found = people.find(p => p.id === (String(id).startsWith('acct_') ? me : id))
  return found ? { person: found, name: found.name } : { person: null, name: 'a former member', former: true }
}
