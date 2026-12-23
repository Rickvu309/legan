import type { OrdersViewProps } from './viewProps.ts'

export function OrdersRoadmap({ arranged }: OrdersViewProps) {
  return <p>{arranged.count}</p>
}
