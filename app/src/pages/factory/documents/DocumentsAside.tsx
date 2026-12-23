import type { CSSProperties } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { SidebarItem } from '../../../design-system/index.ts'
import type { DocumentNode } from './model.ts'
import { storedOrder, useDocumentTree } from './useDocuments.ts'
import './documents.css'

export function DocumentsAside({ project, current }: { project: Project; current: string | null }) {
  const tree = useDocumentTree(project, storedOrder())
  if (!tree.length) return <p className="fac-aside-empty">No documents yet.</p>
  return <nav aria-label="Documents" className="fac-doc-tree"><Branch nodes={tree} current={current} depth={0} /></nav>
}

function Branch({ nodes, current, depth }: { nodes: readonly DocumentNode[]; current: string | null; depth: number }) {
  return (
    <ul style={{ '--fac-doc-depth': Math.min(depth, 6) } as CSSProperties}>
      {nodes.map(node => (
        <li key={node.id}>
          <SidebarItem icon={node.icon} to={node.to} current={node.id === current}>{node.label}</SidebarItem>
          {!!node.children.length && <Branch nodes={node.children} current={current} depth={depth + 1} />}
        </li>
      ))}
    </ul>
  )
}
