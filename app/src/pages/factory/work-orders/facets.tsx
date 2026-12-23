import type { WorkOrderStage } from '../../../../../shared/index.ts'
import { Avatar, PRIORITIES, PriorityIcon, type FilterPanelOption } from '../../../design-system/index.ts'
import { StageMark, stageOf } from '../kit/marks.tsx'
import { useRecords } from '../kit/useEdits.ts'
import { MOVING_PHASES, RELATIONS, type FilterField, type OrderFacts } from './arrange.ts'
import { TYPES } from './row.ts'

export type OrderFacet = { field: FilterField; label: string; icon: string; options: FilterPanelOption[] }

const STAGES: WorkOrderStage[] = ['needs_input', 'failed', 'review', 'changes_requested', 'accepted', 'delivery_failed', 'queued', 'running', 'delivering', 'ready', 'draft', 'delivered', 'canceled']

const named = ({ id, key, title }: { id: string; key: string; title: string }): FilterPanelOption => ({ id, label: `${key} ${title}` })

export function useOrderFacets(project: string, facts: OrderFacts): OrderFacet[] {
  const requirements = useRecords('requirements', project)
  return [
    { field: 'stage', label: 'Stage', icon: 'dashedCircle', options: STAGES.map(id => ({ id, label: stageOf(id).short ?? stageOf(id).words, iconNode: <StageMark stage={id} /> })) },
    { field: 'assignee', label: 'Assignee', icon: 'person2', options: [{ id: 'none', label: 'No assignee', icon: 'person' }, ...facts.people.map(({ id, name }) => ({ id, label: name, iconNode: <Avatar id={id} size={18} /> }))] },
    { field: 'phase', label: 'Phase', icon: 'calendar', options: [...MOVING_PHASES, ...facts.phases.map(({ id, name }) => ({ id, label: name })), { id: 'none', label: 'No phase' }].map(one => ({ ...one, icon: 'calendar' })) },
    { field: 'relation', label: 'Relation', icon: 'hierarchy', options: [...RELATIONS] },
    { field: 'type', label: 'Type', icon: 'shapes', options: TYPES },
    { field: 'priority', label: 'Priority', icon: 'bars', options: PRIORITIES.map(({ id, label }) => ({ id, label, iconNode: <PriorityIcon priority={id} /> })) },
    { field: 'blueprint', label: 'Blueprint', icon: 'facBlueprints', options: [...facts.blueprints.map(named), { id: 'none', label: 'No blueprint' }] },
    { field: 'requirement', label: 'Requirement', icon: 'facRequirements', options: [...requirements.map(named), { id: 'none', label: 'No requirement' }] },
    { field: 'label', label: 'Label', icon: 'tag', options: [...facts.labels.map(({ id, name, color }) => ({ id, label: name, iconNode: <span className="wo-dot" style={{ background: color }} /> })), { id: 'none', label: 'No label' }] },
  ]
}
