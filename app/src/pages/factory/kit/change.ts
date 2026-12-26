import { useMemo } from 'react'
import type { PullRequest, WorkDelivery, WorkOrder } from '../../../../../shared/index.ts'
import { useStore } from '../../../lib/store.ts'

export type Change = { state: 'none' | PullRequest['state']; pull: PullRequest | null }

const NOTHING: Change = { state: 'none', pull: null }

const NONE: never[] = []

export function changeOf(order: Pick<WorkOrder, 'stage' | 'latestDelivery'>, deliveries: readonly WorkDelivery[]): Change {
  if (order.stage !== 'delivered' && order.stage !== 'closed') return NOTHING
  const pull = deliveries.find(one => one.id === order.latestDelivery)?.pullRequest
  return pull ? { state: pull.state, pull } : NOTHING
}

export const waitingOn = (blockedBy: readonly string[], orders: ReadonlyMap<string, WorkOrder>, deliveries: readonly WorkDelivery[]): { order: WorkOrder; pull: PullRequest | null }[] => blockedBy.flatMap(id => {
  const order = orders.get(id)
  if (!order || order.stage === 'canceled') return []
  const { state, pull } = changeOf(order, deliveries)
  return state === 'merged' ? [] : [{ order, pull }]
})

export const unmergedOf = ({ blockedBy = [] }: Pick<WorkOrder, 'blockedBy'>, orders: ReadonlyMap<string, WorkOrder>, deliveries: readonly WorkDelivery[]): string[] => blockedBy.filter(id => {
  const order = orders.get(id)
  return !order || changeOf(order, deliveries).state !== 'merged'
})

export const changesOf = (orders: readonly WorkOrder[], deliveries: readonly WorkDelivery[]): ReadonlyMap<string, Change> => new Map(orders.map(one => [one.id, changeOf(one, deliveries)]))

export function useChanges(): ReadonlyMap<string, Change> {
  const orders = useStore(s => s.workOrders) ?? NONE
  const deliveries = useStore(s => s.workDeliveries) ?? NONE
  return useMemo(() => changesOf(orders, deliveries), [orders, deliveries])
}
