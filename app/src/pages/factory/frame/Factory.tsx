import { useEffect, type ComponentType } from 'react'
import { Button, Crumbs, EmptyState, Panel } from '../../../design-system/index.ts'
import { factoryOn } from '../../../lib/available.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { BlueprintPage } from '../blueprints/BlueprintPage.tsx'
import { KINDS, type RecordKind } from '../kit/kinds.ts'
import { RecordNotFound } from '../kit/RecordPage.tsx'
import { RequirementPage } from '../requirements/RequirementPage.tsx'
import { ReviewPage } from '../review/ReviewPage.tsx'
import { WorkOrderPage } from '../work-orders/WorkOrderPage.tsx'
import { FactoryFrame } from './FactoryFrame.tsx'
import { MODULES } from './modules.ts'
import { visited } from './recent.ts'

export type RouteProps = { params: Record<string, string>; query: Record<string, string>; path: string }

type RecordRoute = { kind: RecordKind; Page?: ComponentType<RouteProps> }

const RECORDS: Record<string, RecordRoute> = {
  requirement: { kind: 'requirement', Page: RequirementPage },
  blueprint: { kind: 'blueprint', Page: BlueprintPage },
  'work-order': { kind: 'workOrder', Page: WorkOrderPage },
  review: { kind: 'workOrder', Page: ReviewPage },
}

export function Factory(props: RouteProps) {
  const { params, path } = props
  const [, first = '', , last] = path.split('/')
  const route = RECORDS[last === 'review' ? 'review' : first]
  const kind = route?.kind ?? null
  const key = params['id'] ?? null
  const projectId = useStore(s => kind ? s[KINDS[kind].collection]?.find(one => one.key === key)?.project : params['project'])
  const project = useStore(s => s.projects.find(one => one.id === projectId))
  const on = useStore(factoryOn)
  const id = kind ? KINDS[kind].module : params['module'] ?? 'home'
  const module = MODULES.find(one => one.id === id)
  const recordId = useStore(s => kind ? s[KINDS[kind].collection]?.find(one => one.key === key)?.id : undefined)
  useEffect(() => { if (kind && recordId && projectId) visited(projectId, { kind, id: recordId }) }, [kind, recordId, projectId])
  if (kind && !projectId) return <RecordNotFound kind={kind} id={key ?? ''} />
  if (!on && !kind) return <Notice title="The software factory is off" text="Turn it on for this workspace, then open the project again." action="Open Settings" to="/settings/factory" />
  if (!project && route?.Page) return <route.Page {...props} />
  if (!project) return <Notice title="Project not found" text="It may have been deleted." action="Back to projects" to="/projects" />
  if (!module) return <Notice title="Page not found" text="This page was moved or never existed." action={`Back to ${project.name}`} to={`/factory/${project.id}`} />
  return (
    <FactoryFrame project={project} module={module.id} current={key}>
      {route?.Page ? <route.Page {...props} /> : <module.Page key={project.id} project={project} section={params['section'] ?? null} kind={kind} record={key} />}
    </FactoryFrame>
  )
}

function Notice({ title, text, action, to }: { title: string; text: string; action: string; to: string }) {
  return (
    <Panel title={<Crumbs items={[{ label: 'Factory' }]} />}>
      <EmptyState title={title} text={text}><Button kind="primary" onClick={() => navigate(to)}>{action}</Button></EmptyState>
    </Panel>
  )
}
