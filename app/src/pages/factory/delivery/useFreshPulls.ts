import { useEffect } from 'react'
import { newRequestId } from '../../../lib/remote/index.ts'
import { getState, useStore } from '../../../lib/store.ts'
import { factoryApi } from '../api.ts'
import { changeOf } from '../kit/change.ts'
import { nowMs } from '../kit/clock.ts'
import { fleet } from '../kit/fleet.ts'
import { duePulls } from './duePulls.ts'

const asked = new Map<string, number>()

function refreshDue(orders: ReadonlySet<string>): void {
  const { workOrders = [], workDeliveries = [], workAttempts = [] } = getState()
  const online = new Set(fleet().computers.flatMap(one => one.status === 'online' && !one.pausedAt ? [one.id] : []))
  const open = workOrders.flatMap(order => {
    const { state, pull } = orders.has(order.id) ? changeOf(order, workDeliveries) : { state: 'none', pull: null }
    const delivery = workDeliveries.find(one => one.id === order.latestDelivery)
    const machine = workAttempts.find(one => one.id === delivery?.attempt)?.target.machine
    return state === 'open' && pull && delivery && machine && online.has(machine) ? [{ id: delivery.id, seenAt: pull.seenAt }] : []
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
