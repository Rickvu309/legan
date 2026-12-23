import type { Project } from '../../../../../shared/index.ts'
import { Button, EmptyState } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { compose } from '../kit/compose.ts'
import { ModulePanel } from '../frame/ModulePanel.tsx'
import { dayText } from '../kit/kinds.ts'
import { SpecMark } from '../kit/marks.tsx'
import { RecordList } from '../kit/RecordList.tsx'
import { useRecords } from '../kit/useEdits.ts'
import { openNewBlueprint } from './NewBlueprint.tsx'
import { blueprintState } from './state.ts'
import { useRequirements } from './useRequirements.ts'

const NONE: never[] = []

export function Blueprints({ project }: { project: Project }) {
  const blueprints = useRecords('blueprints', project.id)
  const requirements = useRequirements(project.id)
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  const rows = blueprints.map(b => {
    const { state, words, linked } = blueprintState(b, requirements, revisions)
    return {
      key: b.key, title: b.title, words, ...(state === 'edited' && { short: 'Edited' }), mark: <SpecMark state={state} />,
      chips: linked.flatMap(r => (r.record ? [r.record.key] : [])),
      date: dayText(b.updatedAt ?? b.createdAt),
    }
  })
  const ready = requirements.some(r => !r.archivedAt)
  return (
    <ModulePanel project={project} module="blueprints">
    <RecordList kind="blueprint" groups={[{ id: 'all', rows }]} empty={(
      <EmptyState variant="compact" illustration="issues" title="No blueprints yet"
        text={ready ? 'A blueprint says how a requirement will be built. You approve it before work starts.' : 'Start with a requirement. A blueprint is written for one or more of them.'}>
        {ready ? <Button kind="primary" onClick={() => openNewBlueprint({ project: project.id })}>New blueprint</Button>
          : <Button kind="primary" onClick={() => compose.requirement?.({ project: project.id })}>New requirement</Button>}
      </EmptyState>
    )} />
    </ModulePanel>
  )
}
