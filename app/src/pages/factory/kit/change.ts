import { useMemo } from 'react'
import type { PullRequest, WorkDelivery, WorkOrder } from '../../../../../shared/index.ts'
import { useStore } from '../../../lib/store.ts'

export type Change = { state: 'none' | PullRequest['state']; pull: PullRequest | null }

const NOTHING: Change = { state: 'none', pull: null }

const NONE: never[] = []

const known = new WeakMap<readonly WorkDelivery[], ReadonlyMap<string, WorkDelivery> | null>()

function deliveryFor(list: readonly WorkDelivery[], id: string): WorkDelivery | undefined {
  const index = known.get(list)
  if (index) return index.get(id)
  if (index === undefined) {
    known.set(list, null)
    return list.find(one => one.id === id)
  }
  const first = new Map<string, WorkDelivery>()
  for (const one of list) if (!first.has(one.id)) first.set(one.id, one)
  known.set(list, first)
  return first.get(id)
}

export function changeOf(order: Pick<WorkOrder, 'stage' | 'latestDelivery'>, deliveries: readonly WorkDelivery[]): Change {
  if (order.stage === 'canceled') return NOTHING
  if (order.latestDelivery === null) return NOTHING
  const pull = deliveryFor(deliveries, order.latestDelivery)?.pullRequest
  return pull ? { state: pull.state, pull } : NOTHING
}

export const waitingOn = (blockedBy: readonly string[], orders: ReadonlyMap<string, WorkOrder>, deliveries: readonly WorkDelivery[]): { order: WorkOrder; pull: PullRequest | null }[] => blockedBy.flatMap(id => {
  const order = orders.get(id)
  if (!order || order.stage === 'canceled') return []
  const { state, pull } = changeOf(order, deliveries)
  return state === 'merged' && !pull?.otherBranch ? [] : [{ order, pull }]
})

export const unmergedOf = ({ blockedBy = [] }: Pick<WorkOrder, 'blockedBy'>, orders: ReadonlyMap<string, WorkOrder>, deliveries: readonly WorkDelivery[]): string[] => blockedBy.filter(id => {
  const order = orders.get(id)
  const pull = order && changeOf(order, deliveries).pull
  return pull?.state !== 'merged' || !!pull.otherBranch
})

export const changesOf = (orders: readonly WorkOrder[], deliveries: readonly WorkDelivery[]): ReadonlyMap<string, Change> => new Map(orders.map(one => [one.id, changeOf(one, deliveries)]))

export function useChanges(): ReadonlyMap<string, Change> {
  const orders = useStore(s => s.workOrders) ?? NONE
  const deliveries = useStore(s => s.workDeliveries) ?? NONE
  return useMemo(() => changesOf(orders, deliveries), [orders, deliveries])
}
