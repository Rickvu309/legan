import { useLayoutEffect, useSyncExternalStore } from 'react'
import type { Project } from '../../../../../../shared/index.ts'
import { navigate } from '../../../../lib/router.ts'
import { useStore } from '../../../../lib/store.ts'
import { ModulePanel } from '../../frame/ModulePanel.tsx'
import { KINDS, recordPath } from '../../kit/kinds.ts'
import type { DocKind } from '../content.ts'
import { lastOpen } from './lastOpen.ts'
import { treeOrder } from './place.ts'
import { SpecTree } from './SpecTree.tsx'
import { Start } from './Start.tsx'
import { useSpecs } from './useSpecs.ts'
import './tree.css'

const DRAWER = '(width < 900px)'

const onResize = (changed: () => void) => {
  const list = matchMedia(DRAWER)
  list.addEventListener('change', changed)
  return () => list.removeEventListener('change', changed)
}

const ARRIVING = new Set(['starting', 'connecting'])

export function SpecIndex({ kind, project }: { kind: DocKind; project: Project }) {
  const { records, sections } = useSpecs(kind, project.id)
  const narrow = useSyncExternalStore(onResize, () => matchMedia(DRAWER).matches)
  const arriving = useStore(s => ARRIVING.has(s.remote?.status ?? 'live'))
  const last = lastOpen(kind, project.id)
  const [first] = treeOrder(sections)
  const open = narrow ? undefined : (records.find(one => one.key === last) ?? records.find(one => one.id === first))?.key
  useLayoutEffect(() => {
    if (open) navigate(recordPath(kind, open), { replace: true })
  }, [kind, open])
  if (open) return null
  return (
    <ModulePanel project={project} module={KINDS[kind].module}>
      {records.length ? <div className="doc-tree-page"><SpecTree kind={kind} project={project.id} /></div> : !arriving && <Start kind={kind} project={project.id} />}
    </ModulePanel>
  )
}
