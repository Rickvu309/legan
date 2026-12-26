import { useMemo, useState } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Tree, copyWithToast, toast } from '../../../design-system/index.ts'
import { cutTitle } from '../../../lib/titles/titles.ts'
import { pageLink } from '../../../lib/pageLink.ts'
import { navigate } from '../../../lib/router.ts'
import { getState, patch } from '../../../lib/store.ts'
import { documentRole } from '../../workspace/documents/index.ts'
import { canNest, documentsPath } from './model.ts'
import { moveDocument } from './moveDocument.ts'
import { storedOrder, useDocumentTree } from './useDocuments.ts'

type Move = Parameters<typeof canNest>[1]

const ALL = 'All documents'

export function DocumentsAside({ project, current }: { project: Project; current: string | null }) {
  const items = useDocumentTree(project, storedOrder())
  const [renaming, setRenaming] = useState<string | null>(null)
  const sections = useMemo(() => [{ id: 'all', label: ALL, items, addLabel: 'New document', empty: 'No documents yet.' }], [items])
  const docOf = (id: string) => getState().documents.find(one => one.id === id)
  const canEdit = (id: string) => {
    const doc = docOf(id)
    return !!doc && !['Can view', null, undefined].includes(documentRole(doc, getState().session.me))
  }
  const canMove = (move: Move) => canEdit(move.id) && canNest(project, move, getState().documents)
  const rename = (id: string, typed: string) => {
    const title = cutTitle(typed)
    patch('documents', id, { title })
    if (title !== typed) toast('Title shortened to 500 characters')
  }
  return (
    <Tree id={`documents-${project.id}`} label="Documents" sections={sections} selected={current}
      onAdd={({ parent }) => navigate(documentsPath(project.id, 'new') + (parent ? `?inside=${encodeURIComponent(parent)}` : ''))}
      renaming={renaming} onRenamingChange={setRenaming} onRename={rename}
      menu={({ id }) => [
        { id: 'link', label: 'Copy link', icon: 'link', onSelect: () => copyWithToast(pageLink(documentsPath(project.id, id)), 'Link copied') },
        ...(canEdit(id) ? [{ id: 'rename', label: 'Rename', icon: 'edit', shortcut: 'F2', onSelect: () => setRenaming(id) }] : []),
      ]}
      canMove={canMove} onMove={move => moveDocument(ALL, move)} />
  )
}
