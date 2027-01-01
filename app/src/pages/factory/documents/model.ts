import type { Doc, Project } from '../../../../../shared/index.ts'
import { markTold } from '../../../lib/told/told.ts'
import { documentMark } from '../../../lib/documentMark.ts'
import { modulePath } from '../frame/paths.ts'

export type DocumentNode = { id: string; label: string; to: string; icon: string; doc: Doc; children: DocumentNode[] }

export type DocumentRow = DocumentNode & { depth: number; last: boolean }

export type DocumentOrder = 'newest' | 'name'

type Holder = Pick<Project, 'id' | 'resources'>

const collator = new Intl.Collator('vi', { numeric: true })

export const documentsPath = (project: string, id = ''): string => modulePath(project, 'documents', id)

export function belongsTo(project: Holder, documents: readonly Doc[]): (id: string) => boolean {
  const byId = new Map(documents.map(doc => [doc.id, doc]))
  const linked = new Set(project.resources)
  return id => {
    const seen = new Set<string>()
    for (let doc = byId.get(id); doc && !seen.has(doc.id); doc = byId.get(doc.parent ?? '')) {
      if (linked.has(doc.id) || doc.project === project.id) return true
      if (doc.project) return false
      seen.add(doc.id)
    }
    return false
  }
}

function rootOf(doc: Doc, byId: ReadonlyMap<string, Doc>): boolean {
  const seen = new Set([doc.id])
  for (let above = byId.get(doc.parent ?? ''); above; above = byId.get(above.parent ?? '')) {
    if (above.id === doc.id) return true
    if (seen.has(above.id)) return false
    seen.add(above.id)
  }
  return !byId.has(doc.parent ?? '')
}

export function documentTree(project: string, newestFirst: readonly Doc[], order: DocumentOrder): DocumentNode[] {
  const byId = new Map(newestFirst.map(doc => [doc.id, doc]))
  const rank = new Map(newestFirst.map((doc, i) => [doc.id, i]))
  const inside = new Map<string, Doc[]>()
  const roots: Doc[] = []
  for (const doc of newestFirst) {
    if (rootOf(doc, byId)) roots.push(doc)
    else inside.set(doc.parent!, [...inside.get(doc.parent!) ?? [], doc])
  }
  const newest = (node: DocumentNode): number => Math.min(rank.get(node.id)!, ...node.children.map(newest))
  const sorted = (nodes: DocumentNode[]): DocumentNode[] => nodes.toSorted(order === 'name'
    ? (a, b) => collator.compare(a.label, b.label)
    : (a, b) => newest(a) - newest(b))
  const nodeOf = (doc: Doc): DocumentNode => ({
    id: doc.id, label: doc.title.trim() || 'Untitled', to: documentsPath(project, doc.id), icon: documentMark(doc), doc,
    children: sorted((inside.get(doc.id) ?? []).map(nodeOf)),
  })
  return sorted(roots.map(nodeOf))
}

export const documentRows = (nodes: readonly DocumentNode[], depth = 0): DocumentRow[] =>
  nodes.flatMap((node, i) => [{ ...node, depth, last: i === nodes.length - 1 }, ...documentRows(node.children, depth + 1)])

export function editorOf(doc: Doc): string | null {
  const owner = doc.owner ?? (doc.createdBy === 'legan' ? 'legan' : null)
  return doc.touched ? doc.editor || owner : doc.revisions?.[0]?.who || doc.updatedBy || owner
}

type Nesting = { id: string; parent: string | null }

export function canNest(project: Holder, { id, parent }: Nesting, documents: readonly Doc[]): boolean {
  const moved = documents.find(doc => doc.id === id)
  if (!moved || (moved.parent ?? null) === parent) return false
  if (parent === null) return belongsTo(project, documents.map(doc => doc.id === id ? { ...doc, parent: '' } : doc))(id)
  return documents.some(doc => doc.id === parent)
}

export type SavingClient = {
  onRefused(fn: (change: { collection: string; id: string; data?: Record<string, unknown> | null }, reason?: string, info?: { told?: boolean }) => void): () => void
  idle(): Promise<void>
  copy(collection: string, id: string): { data: Record<string, unknown> | null } | null
}

export async function nestingSaved(client: SavingClient, id: string, parent: string | null): Promise<boolean> {
  let refused = false
  const off = client.onRefused((change, _reason, info) => {
    if (change.collection !== 'documents' || change.id !== id) return
    refused = true
    if (info) info.told = true
    if ('parent' in (change.data ?? {})) markTold(change)
  })
  await client.idle()
  off()
  return !refused || (client.copy('documents', id)?.data?.['parent'] ?? null) === parent
}
