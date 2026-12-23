import type { WorkOrderGrouping, WorkOrderSort, WorkOrderStage } from '../../../../../shared/index.ts'
import { Avatar, FilterPanel, PRIORITIES, PriorityIcon, type FilterPanelChecks, type FilterPanelChoice, type FilterPanelOption } from '../../../design-system/index.ts'
import { StageMark, stageOf } from '../kit/marks.tsx'
import { useRecords } from '../kit/useEdits.ts'
import { countsOf, MOVING_PHASES, RELATIONS, type FilterField, type OrderFacts } from './arrange.ts'
import { columnOf, COLUMNS } from './OrdersColumns.tsx'
import { TYPES, type OrderRow } from './row.ts'
import { DEFAULT_VIEW, sameView, type OrdersView } from './view.ts'

const GROUPS: { id: WorkOrderGrouping; label: string }[] = [
  { id: 'phase', label: 'Phase' }, { id: 'stage', label: 'Stage' }, { id: 'priority', label: 'Priority' }, { id: 'assignee', label: 'Assignee' },
  { id: 'blueprint', label: 'Blueprint' }, { id: 'label', label: 'Label' }, { id: 'none', label: 'No grouping' },
]

const SORT_OPTIONS: { id: WorkOrderSort; label: string }[] = [
  { id: 'manual', label: 'Manual' }, { id: 'key', label: 'Number' }, { id: 'name', label: 'Name' }, { id: 'stage', label: 'Stage' }, { id: 'priority', label: 'Priority' },
  { id: 'assignee', label: 'Assignee' }, { id: 'phase', label: 'Phase' }, { id: 'type', label: 'Type' }, { id: 'created', label: 'Created' }, { id: 'updated', label: 'Updated' },
]

const STAGES: WorkOrderStage[] = ['needs_input', 'failed', 'review', 'changes_requested', 'accepted', 'delivery_failed', 'queued', 'running', 'delivering', 'ready', 'draft', 'delivered', 'canceled']

type Props = { anchor: HTMLElement | null; onClose: () => void; project: string; rows: readonly OrderRow[]; facts: OrderFacts; views: OrdersView; search: string }

export function OrdersFilters({ anchor, onClose, project, rows, facts, views: { view, set }, search }: Props) {
  const requirements = useRecords('requirements', project)
  const filter = (field: FilterField, label: string, icon: string, options: FilterPanelOption[]): FilterPanelChecks => {
    const count = countsOf(field, rows, view, search, facts)
    return {
      id: field, label, icon, options: options.map(one => ({ ...one, count: count(one.id) })), values: view.filters.find(one => one.field === field)?.values ?? [],
      onChange: values => set({ filters: [...view.filters.filter(one => one.field !== field), ...(values.length ? [{ field, values }] : [])] }),
    }
  }
  const named = ({ id, key, title }: { id: string; key: string; title: string }): FilterPanelOption => ({ id, label: `${key} ${title}` })
  const filters = [
    filter('stage', 'Stage', 'dashedCircle', STAGES.map(id => ({ id, label: stageOf(id).short ?? stageOf(id).words, iconNode: <StageMark stage={id} /> }))),
    filter('assignee', 'Assignee', 'person2', [{ id: 'none', label: 'No assignee', icon: 'person' }, ...facts.people.map(({ id, name }) => ({ id, label: name, iconNode: <Avatar id={id} size={18} /> }))]),
    filter('phase', 'Phase', 'calendar', [...MOVING_PHASES, ...facts.phases.map(({ id, name }) => ({ id, label: name })), { id: 'none', label: 'No phase' }].map(one => ({ ...one, icon: 'calendar' }))),
    filter('relation', 'Relation', 'hierarchy', [...RELATIONS]),
    filter('type', 'Type', 'shapes', TYPES),
    filter('priority', 'Priority', 'bars', PRIORITIES.map(({ id, label }) => ({ id, label, iconNode: <PriorityIcon priority={id} /> }))),
    filter('blueprint', 'Blueprint', 'facBlueprints', [...facts.blueprints.map(named), { id: 'none', label: 'No blueprint' }]),
    filter('requirement', 'Requirement', 'facRequirements', [...requirements.map(named), { id: 'none', label: 'No requirement' }]),
    filter('label', 'Label', 'tag', [...facts.labels.map(({ id, name, color }) => ({ id, label: name, iconNode: <span className="wo-dot" style={{ background: color }} /> })), { id: 'none', label: 'No label' }]),
  ]
  const group: FilterPanelChoice = { id: 'group', label: 'Group by', icon: 'rows', options: GROUPS, value: view.group, onChange: id => set({ group: id as WorkOrderGrouping, closed: [] }) }
  const sort: FilterPanelChoice = {
    id: 'sort', label: 'Sort', icon: 'sortArrows', options: SORT_OPTIONS, value: view.sort, onChange: id => set({ sort: id as WorkOrderSort, ...(id === 'manual' && { direction: 'asc' }) }),
    ...(view.sort !== 'manual' && { direction: view.direction, onDirectionChange: direction => set({ direction }) }),
  }
  const offered = COLUMNS.filter(one => one.id !== columnOf(view.group))
  const hidden = view.columns.hidden ?? []
  const columns: FilterPanelChecks = {
    id: 'columns', label: 'Columns', icon: 'columns', options: [...offered], values: offered.flatMap(({ id }) => hidden.includes(id) ? [] : [id]),
    onChange: shown => set({ columns: { ...view.columns, hidden: [...hidden.filter(id => !offered.some(one => one.id === id)), ...offered.flatMap(({ id }) => shown.includes(id) ? [] : [id])] } }),
  }
  const children: FilterPanelChoice = { id: 'children', label: 'Children', icon: 'children', options: [{ id: 'show', label: 'Show all children' }, { id: 'hide', label: 'Hide all children' }], value: view.children ? 'show' : 'hide', onChange: id => set({ children: id === 'show' }) }
  const plain = { ...DEFAULT_VIEW, show: view.show, filters: view.filters }
  return (
    <FilterPanel anchor={anchor} onClose={onClose} display={[group, sort, ...(view.show === 'table' ? [columns] : []), children]} filters={filters}
      onClear={() => set({ filters: [] })} {...(!sameView(view, plain) && { onReset: () => set(plain) })} />
  )
}
