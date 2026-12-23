import type { OrdersViewProps } from './viewProps.ts'

export function OrdersBoard({ arranged }: OrdersViewProps) {
  return <p>{arranged.count}</p>
}
