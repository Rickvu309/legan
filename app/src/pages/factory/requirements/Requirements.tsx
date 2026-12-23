import type { Project } from '../../../../../shared/index.ts'
import { Button, EmptyState } from '../../../design-system/index.ts'
import { ModulePanel } from '../frame/ModulePanel.tsx'
import { dayText } from '../kit/kinds.ts'
import { RecordList } from '../kit/RecordList.tsx'
import { specState } from '../kit/spec.ts'
import { useRecords } from '../kit/useEdits.ts'
import { openNewRequirement } from './NewRequirement.tsx'

export function Requirements({ project }: { project: Project }) {
  const requirements = useRecords('requirements', project.id)
  const blueprints = useRecords('blueprints', project.id)
  const rows = requirements.map(r => ({
    key: r.key,
    title: r.title,
    chips: [
      ...(r.criteria.length ? [r.criteria.length === 1 ? '1 criterion' : `${r.criteria.length} criteria`] : []),
      ...blueprints.filter(b => b.requirements.includes(r.id)).map(b => b.key),
    ],
    words: specState(r).words,
    short: specState(r).short,
    date: dayText(r.updatedAt ?? r.createdAt),
  }))
  return (
    <ModulePanel project={project} module="requirements">
    <RecordList kind="requirement" groups={[{ id: 'all', rows }]} empty={(
      <EmptyState variant="compact" illustration="issues" title="No requirements yet" text="A requirement says what the software should do and how you will know it works.">
        <Button kind="primary" onClick={() => openNewRequirement({ project: project.id })}>New requirement</Button>
      </EmptyState>
    )} />
    </ModulePanel>
  )
}
