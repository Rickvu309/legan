import { useMemo } from 'react'
import type { Blueprint, PullRequest, WorkAttempt, WorkDelivery, WorkOrder, WorkOrderStage } from '../../../../../shared/index.ts'
import type { Tone } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { changeOf } from '../kit/change.ts'
import { byPlace, planningOf } from '../kit/fields.ts'
import { stageOf } from '../kit/marks.tsx'
import { useRecords } from '../kit/useEdits.ts'
import type { OrderRef, OrderRow } from './row.ts'

const TONES: Record<WorkOrderStage, Tone> = {
  draft: 'neutral',
  ready: 'info',
  queued: 'progress',
  running: 'progress',
  needs_input: 'warning',
  failed: 'danger',
  review: 'review',
  changes_requested: 'warning',
  accepted: 'review',
  delivering: 'progress',
  delivery_failed: 'danger',
  delivered: 'success',
  canceled: 'neutral',
}

type Facts = { attempts: readonly WorkAttempt[]; deliveries: readonly WorkDelivery[]; blueprints: readonly Blueprint[] }

const refOf = ({ id, key, title }: Pick<WorkOrder, 'id' | 'key' | 'title'>): OrderRef => ({ id, key, name: title })

export const settled = (order: Pick<WorkOrder, 'stage'>): boolean => order.stage === 'delivered' || order.stage === 'canceled'

export function rowsOf(orders: readonly WorkOrder[], { attempts, deliveries, blueprints }: Facts): OrderRow[] {
  const byId = new Map(orders.map(one => [one.id, one]))
  const stateBy = new Map(attempts.map(one => [one.id, one.state]))
  const pulls = new Map<string, PullRequest>()
  for (const one of deliveries.toSorted((a, b) => a.n - b.n)) if (one.pullRequest) pulls.set(one.order, one.pullRequest)
  const sources = new Map(blueprints.map(one => [one.id, one]))
  const children = new Map<string, WorkOrder[]>()
  const blocks = new Map<string, OrderRef[]>()
  for (const one of orders) {
    const { parent, blockedBy } = planningOf(one)
    if (parent) children.set(parent, [...(children.get(parent) ?? []), one])
    for (const id of blockedBy) blocks.set(id, [...(blocks.get(id) ?? []), refOf(one)])
  }
  return orders.map(order => {
    const { parent, blockedBy, ...planning } = planningOf(order)
    const state = (order.latestAttempt && stateBy.get(order.latestAttempt)) || null
    const { words, short, group } = stageOf(order.stage, state)
    const under = parent ? byId.get(parent) : undefined
    const source = order.pins ? sources.get(order.pins.blueprint.id) : undefined
    const own = children.get(order.id) ?? []
    return {
      ...planning,
      id: order.id, key: order.key, name: order.title, order, stage: order.stage, state, words, short: short ?? words, group, tone: TONES[order.stage],
      parent: under ? refOf(under) : null,
      blueprint: source ? refOf(source) : null,
      requirements: order.pins?.requirements.map(pin => pin.id) ?? [],
      pull: pulls.get(order.id) ?? null,
      waitsFor: blockedBy.flatMap(id => {
        const one = byId.get(id)
        if (!one || one.stage === 'canceled') return []
        const { state, pull } = changeOf(one, deliveries)
        return state === 'merged' ? [] : [{ ...refOf(one), pull: state === 'none' ? null : pull }]
      }),
      blocks: blocks.get(order.id) ?? [],
      children: { total: own.length, done: own.filter(one => one.stage === 'delivered').length },
      created: order.createdAt,
      updated: order.updatedAt ?? order.createdAt,
    }
  }).toSorted((a, b) => byPlace(a.order, b.order))
}

const NONE: never[] = []

export function useOrderRows(project: string): OrderRow[] {
  const orders = useRecords('workOrders', project)
  const attempts = useStore(s => s.workAttempts) ?? NONE
  const deliveries = useStore(s => s.workDeliveries) ?? NONE
  const blueprints = useStore(s => s.blueprints) ?? NONE
  return useMemo(() => rowsOf(orders, { attempts, deliveries, blueprints }), [orders, attempts, deliveries, blueprints])
}
