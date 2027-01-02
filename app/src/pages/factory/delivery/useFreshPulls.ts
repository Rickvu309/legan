import { useEffect, useSyncExternalStore } from 'react'
import { refreshesItself } from '../kit/mayDeliver.ts'
import { getState, useStore } from '../../../lib/store.ts'
import { factoryApi } from '../api.ts'
import { nowMs } from '../kit/clock.ts'
import { fleet } from '../kit/fleet.ts'
import { canRefresh, duePulls, mayHaveChanged } from './duePulls.ts'
import { laterOf } from './words.ts'

const TICK_MS = 5000
const ANSWERS_WITHIN_MS = 5000

const asked = new Map<string, number>()
const looked = new Map<string, string>()
const watching = new Set<() => void>()

const visible = (): boolean => document.visibilityState === 'visible'

function look(id: string, again: boolean): void {
  factoryApi().lookDelivery(id).then(({ checkedAt, looking }) => {
    if (checkedAt && looked.get(id) !== checkedAt) {
      looked.set(id, checkedAt)
      for (const tell of watching) tell()
    }
    if (looking && again) setTimeout(() => { if (visible()) look(id, false) }, ANSWERS_WITHIN_MS)
  }, () => {})
}

function lookAtDue(orders: ReadonlySet<string>): void {
  const { workOrders = [], workDeliveries = [], workAttempts = [] } = getState()
  const computers = new Map(fleet().computers.map(one => [one.id, one]))
  const open = workOrders.flatMap(order => {
    const delivery = orders.has(order.id) ? workDeliveries.find(one => one.id === order.latestDelivery) : undefined
    const attempt = workAttempts.find(one => one.id === delivery?.attempt)
    const machine = refreshesItself(attempt, delivery) && attempt?.target.machine
    return delivery?.pullRequest && mayHaveChanged(order, delivery) && machine && canRefresh(computers.get(machine)) ? [{ id: delivery.id, seenAt: laterOf(delivery.pullRequest.seenAt, looked.get(delivery.id)) }] : []
  })
  const now = nowMs()
  for (const id of duePulls(open, asked, now)) {
    asked.set(id, now)
    look(id, true)
  }
}

export function useFreshPulls(orders: readonly string[]): void {
  const key = orders.toSorted().join(' ')
  const live = useStore(s => !s.remote || s.remote.status === 'live')
  useEffect(() => {
    if (!live || !key) return
    const shown = new Set(key.split(' '))
    const due = () => { if (visible()) lookAtDue(shown) }
    due()
    const ticking = setInterval(due, TICK_MS)
    document.addEventListener('visibilitychange', due)
    return () => {
      clearInterval(ticking)
      document.removeEventListener('visibilitychange', due)
    }
  }, [live, key])
}

const watch = (tell: () => void): (() => void) => {
  watching.add(tell)
  return () => { watching.delete(tell) }
}

export function useLookedAt(delivery: string | undefined): string | null {
  return useSyncExternalStore(watch, () => (delivery && looked.get(delivery)) || null)
}
