import { useEffect } from 'react'
import { newRequestId } from '../../../lib/remote/index.ts'
import { refreshesItself } from '../kit/mayDeliver.ts'
import { getState, useStore } from '../../../lib/store.ts'
import { factoryApi } from '../api.ts'
import { nowMs } from '../kit/clock.ts'
import { fleet } from '../kit/fleet.ts'
import { canRefresh, duePulls, mayHaveChanged } from './duePulls.ts'

const asked = new Map<string, number>()

function refreshDue(orders: ReadonlySet<string>): void {
  const { workOrders = [], workDeliveries = [], workAttempts = [] } = getState()
  const computers = new Map(fleet().computers.map(one => [one.id, one]))
  const open = workOrders.flatMap(order => {
    const delivery = orders.has(order.id) ? workDeliveries.find(one => one.id === order.latestDelivery) : undefined
    const attempt = workAttempts.find(one => one.id === delivery?.attempt)
    const machine = refreshesItself(attempt, delivery) && attempt?.target.machine
    return delivery?.pullRequest && mayHaveChanged(order, delivery) && machine && canRefresh(computers.get(machine)) ? [{ id: delivery.id, seenAt: delivery.pullRequest.seenAt }] : []
  })
  const now = nowMs()
  for (const id of duePulls(open, asked, now)) {
    asked.set(id, now)
    factoryApi().refreshDelivery(id, { requestId: newRequestId('refresh') }).catch(() => {})
  }
}

export function useFreshPulls(orders: readonly string[]): void {
  const key = orders.toSorted().join(' ')
  const live = useStore(s => !s.remote || s.remote.status === 'live')
  useEffect(() => { if (live && key) refreshDue(new Set(key.split(' '))) }, [live, key])
}
