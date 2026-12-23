import type { OrdersViewProps } from './viewProps.ts'

export function OrdersTable({ arranged }: OrdersViewProps) {
  return <p>{arranged.count}</p>
}
