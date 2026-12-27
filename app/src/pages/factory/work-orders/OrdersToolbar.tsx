import type { WorkOrdersView } from '../../../../../shared/index.ts'
import { IconButton, ListTools, toast } from '../../../design-system/index.ts'
import { CreateButton } from '../frame/ModulePanel.tsx'
import { Filtered } from '../kit/Filtered.tsx'
import { StopAll } from '../press/StopAll.tsx'
import type { Arranged, OrderFacts } from './arrange.ts'
import { useOrderFacets } from './facets.tsx'
import { orderCount, ORDERS } from './orders-bulk.ts'
import { csvOf, saveCsv } from './orders-csv.ts'
import { OrdersFilters } from './OrdersFilters.tsx'
import { OrdersSavedViews } from './OrdersSavedViews.tsx'
import type { OrderRow } from './row.ts'
import type { OrdersView } from './view.ts'
import './orders-icons.ts'
import './orders-table.css'

export type OrdersToolbarProps = { project: string; rows: readonly OrderRow[]; arranged: Arranged; facts: OrderFacts; views: OrdersView; search: string; onSearch: (text: string) => void; onClear: () => void }

const VIEWS = [
  { id: 'table', label: 'Table', icon: 'woTable' },
  { id: 'board', label: 'Board', icon: 'woBoard' },
  { id: 'roadmap', label: 'Roadmap', icon: 'woRoadmap' },
]

export function OrdersToolbar({ project, rows, arranged, facts, views, search, onSearch, onClear }: OrdersToolbarProps) {
  const { view, set } = views
  const save = () => {
    saveCsv(`work-orders-${facts.today}.csv`, csvOf(arranged.groups, facts))
    toast(`${orderCount(arranged.count)} exported`)
  }
  const facets = useOrderFacets(project, facts).map(({ field, options }) => ({ options, values: view.filters.find(one => one.field === field)?.values ?? [] }))
  return (
    <><ListTools noun={ORDERS} search={search} onSearch={onSearch} filtersOn={view.filters.length}
      panel={at => <OrdersFilters {...at} project={project} rows={rows} facts={facts} views={views} search={search} />}
      saved={narrow => <OrdersSavedViews views={views} narrow={narrow} />}
      view={{ value: view.show, options: VIEWS, onChange: show => set({ show: show as WorkOrdersView['show'] }) }}
      end={<>
        <IconButton kind="secondary" icon="woExport" label="Export as CSV" disabledReason={arranged.count ? undefined : 'Clear the filters to export work orders.'} onClick={save} />
        <StopAll project={project} rows={rows} />
        <CreateButton project={project} module="work-orders" />
      </>} />
      <Filtered count={arranged.count} total={rows.length} search={search} filters={facets} onClear={onClear} /></>
  )
}
