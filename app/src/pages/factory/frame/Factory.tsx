import type { ComponentType } from 'react'
import { Button, Crumbs, EmptyState, Panel } from '../../../design-system/index.ts'
import { factoryOn } from '../../../lib/available.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { BlueprintPage } from '../blueprints/BlueprintPage.tsx'
import type { RecordKind } from '../kit/kinds.ts'
import { KINDS } from '../kit/kinds.ts'
import { RequirementPage } from '../requirements/RequirementPage.tsx'
import { ReviewPage } from '../review/ReviewPage.tsx'
import { WorkOrderPage } from '../work-orders/WorkOrderPage.tsx'
import { FactoryFrame } from './FactoryFrame.tsx'
import { MODULES } from './modules.ts'
import type { ModuleId } from './paths.ts'

export type RouteProps = { params: Record<string, string>; query: Record<string, string>; path: string }

type RecordRoute = { module: ModuleId; collection: (typeof KINDS)[RecordKind]['collection']; Page: ComponentType<RouteProps> }

const RECORDS: Record<string, RecordRoute> = {
  requirement: { module: 'requirements', collection: 'requirements', Page: RequirementPage },
  blueprint: { module: 'blueprints', collection: 'blueprints', Page: BlueprintPage },
  'work-order': { module: 'work-orders', collection: 'workOrders', Page: WorkOrderPage },
  review: { module: 'work-orders', collection: 'workOrders', Page: ReviewPage },
}

export function Factory(props: RouteProps) {
  const { params, path } = props
  const [, first = '', , last] = path.split('/')
  const record = RECORDS[last === 'review' ? 'review' : first]
  const projectId = useStore(s => record ? s[record.collection]?.find(one => one.key === params['id'])?.project : params['project'])
  const project = useStore(s => s.projects.find(one => one.id === projectId))
  const on = useStore(factoryOn)
  if (record) {
    const page = <record.Page {...props} />
    return project ? <FactoryFrame project={project} module={record.module} current={params['id'] ?? null}>{page}</FactoryFrame> : page
  }
  const module = MODULES.find(one => one.id === (params['module'] ?? 'home'))
  if (!on) return <Notice title="The software factory is off" text="Turn it on for this workspace, then open the project again." action="Open Settings" to="/settings/factory" />
  if (!project) return <Notice title="Project not found" text="It may have been deleted." action="Back to projects" to="/projects" />
  if (!module) return <Notice title="Page not found" text="This page was moved or never existed." action={`Back to ${project.name}`} to={`/factory/${project.id}`} />
  return <FactoryFrame project={project} module={module.id} current={null}><module.Page key={project.id} project={project} section={params['section'] ?? null} /></FactoryFrame>
}

function Notice({ title, text, action, to }: { title: string; text: string; action: string; to: string }) {
  return (
    <Panel title={<Crumbs items={[{ label: 'Factory' }]} />}>
      <EmptyState title={title} text={text}><Button kind="primary" onClick={() => navigate(to)}>{action}</Button></EmptyState>
    </Panel>
  )
}
