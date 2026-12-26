import { useMemo } from 'react'
import type { AgentRun, Blueprint, PullRequest, WorkAttempt, WorkDelivery, WorkOrder } from '../../../../../shared/index.ts'
import { useTime } from '../../../lib/presentation.ts'
import { useStore } from '../../../lib/store.ts'
import { heldWords, holdOf } from '../attempts/held.ts'
import { waitingOn } from '../kit/change.ts'
import { byPlace, planningOf } from '../kit/fields.ts'
import { stageOf } from '../kit/marks.tsx'
import { lineWords } from '../press/words.ts'
import { stageIs } from '../kit/stages.ts'
import { conflictWords, openIn } from '../review/pairsNow.ts'
import { useRecords } from '../kit/useEdits.ts'
import type { OrderRef, OrderRow } from './row.ts'

type Facts = { attempts: readonly WorkAttempt[]; deliveries: readonly WorkDelivery[]; blueprints: readonly Blueprint[]; runs?: readonly AgentRun[]; every?: readonly WorkOrder[]; time?: (text: string) => string }

const refOf = ({ id, key, title }: Pick<WorkOrder, 'id' | 'key' | 'title'>): OrderRef => ({ id, key, name: title })

export const settled = (order: Pick<WorkOrder, 'stage'>): boolean => stageIs(order.stage, 'over')

const IN_LINE = { words: 'In line', short: 'In line', tone: 'progress' } as const

function queuedWords(attempt: WorkAttempt, run: AgentRun | undefined, time: (text: string) => string): string | null {
  const hold = holdOf(attempt, run)
  return hold ? time(heldWords(hold)) : run?.queuedReason ?? null
}

export function rowsOf(orders: readonly WorkOrder[], { attempts, deliveries, blueprints, runs = [], every = orders, time = text => text }: Facts): OrderRow[] {
  const byId = new Map(orders.map(one => [one.id, one]))
  const attemptBy = new Map(attempts.map(one => [one.id, one]))
  const runBy = new Map(runs.map(one => [one.id, one]))
  const known = new Map(every.map(one => [one.id, one]))
  const results = { orders: every, attempts, deliveries }
  const open = openIn(results)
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
    const latest = order.latestAttempt ? attemptBy.get(order.latestAttempt) : undefined
    const state = latest?.state ?? null
    const { words, short, group, tone } = order.line ? { ...stageOf(order.stage), ...IN_LINE } : stageOf(order.stage, state)
    const why = order.line ? lineWords(order.line.why, known) : (order.stage === 'queued' && latest && queuedWords(latest, runBy.get(latest.run), time)) || null
    const under = parent ? byId.get(parent) : undefined
    const source = order.pins ? sources.get(order.pins.blueprint.id) : undefined
    const own = children.get(order.id) ?? []
    return {
      ...planning,
      id: order.id, key: order.key, name: order.title, order, stage: order.stage, state, words, short: short ?? words, group, tone, why, conflict: conflictWords(order, open, results),
      parent: under ? refOf(under) : null,
      blueprint: source ? refOf(source) : null,
      requirements: order.pins?.requirements.map(pin => pin.id) ?? [],
      pull: pulls.get(order.id) ?? null,
      waitsFor: waitingOn(blockedBy, byId, deliveries).map(({ order: one, pull }) => ({ ...refOf(one), pull })),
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
  const runs = useStore(s => s.agentRuns) ?? NONE
  const every = useStore(s => s.workOrders) ?? NONE
  const time = useTime()
  return useMemo(() => rowsOf(orders, { attempts, deliveries, blueprints, runs, every, time }), [orders, attempts, deliveries, blueprints, runs, every, time])
}
