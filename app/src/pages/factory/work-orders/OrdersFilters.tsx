import type { WorkOrderGrouping, WorkOrderSort } from '../../../../../shared/index.ts'
import { FilterPanel, type FilterPanelChecks, type FilterPanelChoice } from '../../../design-system/index.ts'
import { countsOf, type OrderFacts } from './arrange.ts'
import { useOrderFacets } from './facets.tsx'
import { columnOf, COLUMNS } from './OrdersColumns.tsx'
import type { OrderRow } from './row.ts'
import { DEFAULT_VIEW, sameView, type OrdersView } from './view.ts'

const GROUPS: { id: WorkOrderGrouping; label: string }[] = [
  { id: 'phase', label: 'Phase' }, { id: 'stage', label: 'Stage' }, { id: 'priority', label: 'Priority' }, { id: 'assignee', label: 'Assignee' },
  { id: 'blueprint', label: 'Blueprint' }, { id: 'label', label: 'Label' }, { id: 'none', label: 'No grouping' },
]

const SORT_OPTIONS: { id: WorkOrderSort; label: string }[] = [
  { id: 'manual', label: 'Manual' }, { id: 'key', label: 'Number' }, { id: 'name', label: 'Name' }, { id: 'stage', label: 'Stage' }, { id: 'priority', label: 'Priority' },
  { id: 'assignee', label: 'Assignee' }, { id: 'phase', label: 'Phase' }, { id: 'type', label: 'Type' }, { id: 'created', label: 'Created' }, { id: 'updated', label: 'Updated' },
]

type Props = { anchor: HTMLElement | null; onClose: () => void; project: string; rows: readonly OrderRow[]; facts: OrderFacts; views: OrdersView; search: string }

export function OrdersFilters({ anchor, onClose, project, rows, facts, views: { view, set }, search }: Props) {
  const filters = useOrderFacets(project, facts).map(({ field, label, icon, options }): FilterPanelChecks => {
    const count = countsOf(field, rows, view, search, facts)
    return {
      id: field, label, icon, options: options.map(one => ({ ...one, count: count(one.id) })), values: view.filters.find(one => one.field === field)?.values ?? [],
      onChange: values => set({ filters: [...view.filters.filter(one => one.field !== field), ...(values.length ? [{ field, values }] : [])] }),
    }
  })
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
