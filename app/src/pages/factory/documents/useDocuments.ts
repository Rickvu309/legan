import { useMemo } from 'react'
import type { Doc, Project } from '../../../../../shared/index.ts'
import { available } from '../../../lib/available.ts'
import { useStore } from '../../../lib/store.ts'
import { whenText } from '../../../lib/when.ts'
import { documentRole, recentlyEdited } from '../../workspace/documents/index.ts'
import { belongsTo, documentTree, type DocumentNode, type DocumentOrder } from './model.ts'

export function useDocumentTree(project: Project, order: DocumentOrder): DocumentNode[] {
  const documents = useStore(s => s.documents)
  const session = useStore(s => s.session)
  return useMemo(() => {
    const here = belongsTo(project, documents)
    return documentTree(project.id, recentlyEdited(documents.filter(doc => here(doc.id) && documentRole(doc, session))), order)
  }, [documents, session, project, order])
}

export function editedText(doc: Doc): string {
  const at = doc.touched ? new Date(doc.touched).toISOString() : doc.updatedAt
  return whenText(available('demoCalendar') ? doc.updated ?? at : at ?? doc.updated, { day: true })
}

const ORDER = 'legan.factory.documents.order'

export function storedOrder(): DocumentOrder {
  try {
    return localStorage.getItem(ORDER) === 'name' ? 'name' : 'newest'
  } catch {
    return 'newest'
  }
}

export function storeOrder(order: DocumentOrder): void {
  try {
    localStorage.setItem(ORDER, order)
  } catch {}
}
