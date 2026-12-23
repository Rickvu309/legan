import type { WorkOrdersView } from '../../../../../shared/index.ts'
import type { Arranged, OrderFacts, OrderGroup } from './arrange.ts'
import type { OrderRow } from './row.ts'

export type OrdersViewProps = {
  project: string
  rows: readonly OrderRow[]
  arranged: Arranged
  facts: OrderFacts
  view: WorkOrdersView
  set: (change: Partial<WorkOrdersView>) => void
  openId: string | null
  onOpen: (key: string) => void
  onAdd: (group: OrderGroup) => void
  onClear: () => void
}
