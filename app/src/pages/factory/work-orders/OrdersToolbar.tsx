import type { WorkOrdersView } from '../../../../../shared/index.ts'
import { IconButton, ListTools, toast } from '../../../design-system/index.ts'
import type { Arranged, OrderFacts } from './arrange.ts'
import { orderCount, ORDERS } from './orders-bulk.ts'
import { csvOf, saveCsv } from './orders-csv.ts'
import { OrdersFilters } from './OrdersFilters.tsx'
import { OrdersSavedViews } from './OrdersSavedViews.tsx'
import type { OrderRow } from './row.ts'
import type { OrdersView } from './view.ts'
import './orders-icons.ts'
import './orders-table.css'

export type OrdersToolbarProps = { project: string; rows: readonly OrderRow[]; arranged: Arranged; facts: OrderFacts; views: OrdersView; search: string; onSearch: (text: string) => void }

const VIEWS = [
  { id: 'table', label: 'Table', icon: 'woTable' },
  { id: 'board', label: 'Board', icon: 'woBoard' },
  { id: 'roadmap', label: 'Roadmap', icon: 'woRoadmap' },
]

export function OrdersToolbar({ project, rows, arranged, facts, views, search, onSearch }: OrdersToolbarProps) {
  const { view, set } = views
  const save = () => {
    saveCsv(`work-orders-${facts.today}.csv`, csvOf(arranged.groups, facts))
    toast(`${orderCount(arranged.count)} exported`)
  }
  return (
    <ListTools noun={ORDERS} search={search} onSearch={onSearch} filtersOn={view.filters.length}
      panel={at => <OrdersFilters {...at} project={project} rows={rows} facts={facts} views={views} search={search} />}
      saved={narrow => <OrdersSavedViews views={views} narrow={narrow} />}
      view={{ value: view.show, options: VIEWS, onChange: show => set({ show: show as WorkOrdersView['show'] }) }}
      end={<IconButton kind="secondary" icon="woExport" label="Export as CSV" disabled={!arranged.count} onClick={save} />} />
  )
}
