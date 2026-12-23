import type { Project } from '../../../../../shared/index.ts'
import { Button, EmptyState } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { ModulePanel } from '../frame/ModulePanel.tsx'
import { dayText, listPath } from '../kit/kinds.ts'
import { STAGE_GROUPS, StageMark, stageOf } from '../kit/marks.tsx'
import { RecordList } from '../kit/RecordList.tsx'
import { useRecords } from '../kit/useEdits.ts'
import { openNewWorkOrder } from './NewWorkOrder.tsx'

const NONE: never[] = []

export function WorkOrders({ project }: { project: Project }) {
  const orders = useRecords('workOrders', project.id)
  const attempts = useStore(s => s.workAttempts) ?? NONE
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  const buildable = useRecords('blueprints', project.id).some(one => one.approved)
  const rows = orders.map(order => {
    const latest = attempts.find(one => one.id === order.latestAttempt)?.state
    const { words, short, group } = stageOf(order.stage, latest)
    const from = revisions.find(one => one.of === order.pins?.blueprint.id)?.key
    return {
      group,
      row: {
        key: order.key, title: order.title, words, ...(short && { short }), mark: <StageMark stage={order.stage} latestAttempt={latest} />, date: dayText(order.updatedAt ?? order.createdAt),
        chips: [...(from ? [from] : []), ...(order.attempts > 1 ? [`Attempt ${order.attempts}`] : [])],
      },
    }
  })
  const groups = STAGE_GROUPS.map(name => ({ id: name, label: name, rows: rows.filter(one => one.group === name).map(one => one.row) }))
  return (
    <ModulePanel project={project} module="work-orders">
    <RecordList kind="workOrder" groups={groups} empty={buildable ? (
      <EmptyState variant="compact" illustration="issues" title="No work orders yet" text="A work order is one piece of a blueprint that an agent can build and you can check.">
        <Button kind="primary" onClick={() => openNewWorkOrder({ project: project.id })}>New work order</Button>
      </EmptyState>
    ) : (
      <EmptyState variant="compact" illustration="issues" title="No work orders yet" text="Approve a blueprint first. A work order is built from an approved revision.">
        <Button kind="primary" onClick={() => navigate(listPath('blueprint', project.id))}>See blueprints</Button>
      </EmptyState>
    )} />
    </ModulePanel>
  )
}
