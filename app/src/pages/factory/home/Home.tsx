import type { Project } from '../../../../../shared/index.ts'
import { Button, EmptyState } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { ModulePanel } from '../frame/ModulePanel.tsx'
import { compose } from '../kit/compose.ts'
import { StageMark, stageOf } from '../kit/marks.tsx'
import { dayText } from '../kit/kinds.ts'
import { RecordList } from '../kit/RecordList.tsx'
import { useRecords } from '../kit/useEdits.ts'

const NONE: never[] = []
const SHOWN = ['Needs you', 'Working'] as const

export function Home({ project }: { project: Project }) {
  const attempts = useStore(s => s.workAttempts) ?? NONE
  const rows = useRecords('workOrders', project.id).map(order => {
    const latest = attempts.find(one => one.id === order.latestAttempt)?.state
    const { words, short, group } = stageOf(order.stage, latest)
    return { group, row: { key: order.key, title: order.title, words, ...(short && { short }), mark: <StageMark stage={order.stage} latestAttempt={latest} />, date: dayText(order.updatedAt ?? order.createdAt) } }
  })
  const started = useRecords('requirements', project.id).length > 0
  return (
    <ModulePanel project={project} module="home">
      <RecordList kind="workOrder" groups={SHOWN.map(name => ({ id: name, label: name, rows: rows.filter(one => one.group === name).map(one => one.row) }))} empty={started ? (
        <EmptyState variant="compact" title="Nothing needs you" text="Work orders that wait for your answer or your review show up here." />
      ) : (
        <EmptyState variant="compact" title={`Start with what ${project.name} should do`} text="A requirement says what the software should do and how you will know it works.">
          <Button kind="primary" onClick={() => compose.requirement?.({ project: project.id })}>New requirement</Button>
        </EmptyState>
      )} />
    </ModulePanel>
  )
}
