import type { Arranged, OrderFacts } from './arrange.ts'
import type { OrderRow } from './row.ts'
import type { OrdersView } from './view.ts'

export type OrdersToolbarProps = { project: string; rows: readonly OrderRow[]; arranged: Arranged; facts: OrderFacts; views: OrdersView; search: string; onSearch: (text: string) => void }

export function OrdersToolbar({ arranged }: OrdersToolbarProps) {
  return <p>{arranged.count}</p>
}
