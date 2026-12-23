import { useMemo } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Button, Crumbs, EmptyState, Panel, useHotkey } from '../../../design-system/index.ts'
import { navigate, useRoute } from '../../../lib/router.ts'
import { getState, uid, useStore } from '../../../lib/store.ts'
import { DocPage, documentRole, placement } from '../../workspace/documents/index.ts'
import { FormatBar } from '../docs/FormatBar.tsx'
import type { ModulePageProps } from '../frame/modules.ts'
import { DocumentList } from './DocumentList.tsx'
import { belongsTo, documentsPath } from './model.ts'

export function Documents({ project, section }: ModulePageProps) {
  useHotkey('n d', () => navigate(documentsPath(project.id, 'new')))
  return section ? <OpenDocument project={project} id={section} /> : <DocumentList project={project} />
}

function OpenDocument({ project, id }: { project: Project; id: string }) {
  const { query } = useRoute()
  const documentId = useMemo(() => id === 'new' ? uid('doc') : id, [id])
  const hidden = useStore(s => {
    const doc = s.documents.find(one => one.id === id)
    return !!doc && !documentRole(doc, s.session.me)
  })
  const list = documentsPath(project.id)
  const inside = id === 'new' && getState().documents.some(one => one.id === query['inside']) ? query['inside'] : null
  const home = {
    list,
    path: (to: string) => to === id || to === 'new' || belongsTo(getState().projects.find(one => one.id === project.id) ?? project, getState().documents)(to) ? documentsPath(project.id, to) : `/document/${to}`,
    place: { ...placement({ project: project.id }), ...(inside && { parent: inside }) },
  }
  if (hidden) {
    return (
      <Panel title={<Crumbs items={[{ label: 'Documents', to: list }, { label: 'No access' }]} />}>
        <EmptyState title="You can’t open this document" text="Ask its owner to share it with you."><Button kind="primary" onClick={() => navigate(list)}>Back to documents</Button></EmptyState>
      </Panel>
    )
  }
  return <DocPage key={documentId} documentId={documentId} params={{ id }} query={query} home={home} formatBar={bar => <FormatBar bar={bar} />} />
}
