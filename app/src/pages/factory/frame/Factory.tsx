import { useEffect, type ComponentType } from 'react'
import { factoryOn } from '../../../lib/available.ts'
import { useStore } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { FACTORY_START } from './paths.ts'
import { BlueprintPage } from '../blueprints/BlueprintPage.tsx'
import { KINDS, type RecordKind } from '../kit/kinds.ts'
import { RecordNotFound } from '../kit/RecordPage.tsx'
import { RequirementPage } from '../requirements/RequirementPage.tsx'
import { ReviewPage } from '../review/ReviewPage.tsx'
import { LoneWorkOrder } from '../work-orders/LoneWorkOrder.tsx'
import { FactoryFrame } from './FactoryFrame.tsx'
import { MODULES } from './modules.ts'
import { Notice } from './Notice.tsx'
import { openedProject, visited } from './recent.ts'

export type RouteProps = { params: Record<string, string>; query: Record<string, string>; path: string }

type RecordRoute = { kind: RecordKind; Page?: ComponentType<RouteProps>; WithoutProject?: ComponentType<RouteProps> }

const RECORDS: Record<string, RecordRoute> = {
  requirement: { kind: 'requirement', Page: RequirementPage },
  blueprint: { kind: 'blueprint', Page: BlueprintPage },
  'work-order': { kind: 'workOrder', WithoutProject: LoneWorkOrder },
  'test-case': { kind: 'testCase' },
  'test-run': { kind: 'testRun' },
  review: { kind: 'workOrder', Page: ReviewPage },
  feedback: { kind: 'feedback' },
  theme: { kind: 'theme' },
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
  const section = params['section'] ?? null
  const openDocument = useStore(s => id === 'documents' ? s.documents.find(one => one.id === section)?.id : undefined)
  useEffect(() => { if (openDocument && projectId) visited(projectId, { kind: 'document', id: openDocument }) }, [openDocument, projectId])
  const opened = project?.id
  useEffect(() => { if (opened) openedProject(opened) }, [opened])
  if (kind && !projectId) return <RecordNotFound kind={kind} id={key ?? ''} />
  if (!on && !kind) return <Notice title="The software factory is off" text="Turn it on for this workspace, then open the project again." action="Open Settings" to="/settings/factory" />
  const Alone = route?.Page ?? route?.WithoutProject
  if (!project && Alone) return <Alone {...props} />
  if (!project) return <Notice title="Project not found" text="It may have been deleted." action="Back to the Factory" to={FACTORY_START} />
  if (params['module'] === 'search' && !section && actions.ProjectResults) return (
    <FactoryFrame project={project} module="search" current={null}>
      <actions.ProjectResults key={project.id} project={project.id} query={props.query} />
    </FactoryFrame>
  )
  const item = params['item'] ?? null
  if (!module || (item && module.deeper !== section)) return <Notice title="Page not found" text="This page was moved or never existed." action={`Back to ${project.name}`} to={`/factory/${project.id}`} />
  return (
    <FactoryFrame project={project} module={module.id} section={kind ? KINDS[kind].section ?? null : section} current={key ?? (id === 'documents' || id === 'agents' ? section : null)}>
      {route?.Page ? <route.Page {...props} /> : <module.Page key={project.id} project={project} section={section} item={item} kind={kind} record={key} />}
    </FactoryFrame>
  )
}
