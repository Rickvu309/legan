import { useLayoutEffect } from 'react'
import type { Project } from '../../../../../../shared/index.ts'
import { navigate } from '../../../../lib/router.ts'
import { ModulePanel } from '../../frame/ModulePanel.tsx'
import { KINDS, recordPath } from '../../kit/kinds.ts'
import type { DocKind } from '../../kit/spec.ts'
import { useArriving } from '../../kit/useArriving.ts'
import { FromAgents } from '../../suggest/SuggestionBox.tsx'
import { lastOpen } from './lastOpen.ts'
import { treeOrder } from './place.ts'
import { SpecTree } from './SpecTree.tsx'
import { Start } from './Start.tsx'
import { useDrawer } from './useDrawer.ts'
import { useSpecs } from './useSpecs.ts'
import './tree.css'

export function SpecIndex({ kind, project }: { kind: DocKind; project: Project }) {
  const { records, sections } = useSpecs(kind, project.id)
  const narrow = useDrawer()
  const arriving = useArriving()
  const last = lastOpen(kind, project.id)
  const [first] = treeOrder(sections)
  const open = narrow ? undefined : (records.find(one => one.key === last) ?? records.find(one => one.id === first))?.key
  useLayoutEffect(() => {
    if (open) navigate(recordPath(kind, open), { replace: true })
  }, [kind, open])
  if (open) return null
  return (
    <ModulePanel project={project} module={KINDS[kind].module}>
      {records.length ? <div className="doc-tree-page"><SpecTree kind={kind} project={project.id} /></div> : !arriving && <>{narrow && <div className="doc-start-agents"><FromAgents project={project.id} kind={kind} /></div>}<Start kind={kind} project={project.id} /></>}
    </ModulePanel>
  )
}
