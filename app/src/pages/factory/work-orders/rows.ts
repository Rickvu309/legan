import { stopWords } from '../../../lib/presentation.ts'
import { useMemo } from 'react'
import type { AgentRun, Blueprint, PullRequest, WorkAttempt, WorkDelivery, WorkOrder } from '../../../../../shared/index.ts'
import { useTimePassed } from '../../../lib/timePassed/useTimePassed.ts'
import { byId as indexOf } from '../kit/byId.ts'
import { checksUntil, stoppedCheck } from './waiting.ts'
import { useTime } from '../../../lib/presentation.ts'
import { useStore } from '../../../lib/store.ts'
import { HELD, heldWords, holdOf, saidOf } from '../attempts/held.ts'
import { moveWords } from '../attempts/move.ts'
import { STARTING, startingIn, startsNow } from '../attempts/starting.ts'
import { waitingOn } from '../kit/change.ts'
import { byPlace, planningOf } from '../kit/fields.ts'
import { stageOf } from '../kit/marks.tsx'
import { lineWords } from '../press/words.ts'
import { stageIs } from '../kit/stages.ts'
import { conflictWords, openIn } from '../review/pairsNow.ts'
import { useRecords } from '../kit/useEdits.ts'
import type { OrderRef, OrderRow } from './row.ts'

type Facts = { now?: number; attempts: readonly WorkAttempt[]; deliveries: readonly WorkDelivery[]; blueprints: readonly Blueprint[]; runs?: readonly AgentRun[]; every?: readonly WorkOrder[]; time?: (text: string) => string; starting?: string }

const refOf = ({ id, key, title }: Pick<WorkOrder, 'id' | 'key' | 'title'>): OrderRef => ({ id, key, name: title })

export const settled = (order: Pick<WorkOrder, 'stage'>): boolean => stageIs(order.stage, 'over')

const IN_LINE = { words: 'In line', short: 'In line', tone: 'progress' } as const

export function rowsOf(orders: readonly WorkOrder[], { attempts, deliveries, blueprints, runs = [], every = orders, now = Date.now(), time = text => text, starting = '' }: Facts): OrderRow[] {
  const byId = new Map(orders.map(one => [one.id, one]))
  const attemptBy = new Map(attempts.map(one => [one.id, one]))
  const runBy = new Map(runs.map(one => [one.id, one]))
  const known = new Map(every.map(one => [one.id, one]))
  const results = { orders: every, attempts, deliveries }
  const open = openIn(results)
  const pulls = new Map<string, PullRequest>()
  for (const one of deliveries.toSorted((a, b) => a.n - b.n)) if (one.pullRequest) pulls.set(one.order, one.pullRequest)
  const stoppedFor = (id: string): OrderRow['stopped'] => {
    const before = known.get(id)
    const delivery = before?.stage === 'delivered' && before.latestDelivery && indexOf(deliveries).get(before.latestDelivery)
    const reason = delivery && stoppedCheck(delivery, now)
    return reason && before ? { key: before.key, reason } : undefined
  }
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
    const queued = !order.line && order.stage === 'queued' ? latest : undefined
    const run = queued && runBy.get(queued.run)
    const hold = queued && holdOf(queued, run)
    const moves = order.stage === 'running' && moveWords(latest)
    const starts = !order.line && !hold && (order.stage === 'queued' || order.stage === 'running') && startsNow(starting, latest?.id)
    const { words, short, group, tone } = order.line ? { ...stageOf(order.stage), ...IN_LINE } : { ...stageOf(order.stage, state), ...(hold && { words: HELD }), ...(starts && { words: STARTING, short: STARTING }), ...(moves && { words: moves, short: latest?.moving?.waits ? 'Waiting to move' : 'Moving' }) }
    const stopped = order.line?.why.kind === 'merge' ? order.line.why.orders.map(stoppedFor).find(one => one) : undefined
    const why = stopped ? `Legan no longer checks if ${stopped.key} is merged` : order.line ? lineWords(order.line.why, known) : order.lineEnded ? lineWords(order.lineEnded, known) : hold ? time(heldWords(hold, true)) : moves ? latest?.moving?.waits?.text ?? null : (stopWords(latest?.reason) ?? saidOf(run)) || null
    const under = parent ? byId.get(parent) : undefined
    const source = order.pins ? sources.get(order.pins.blueprint.id) : undefined
    const own = children.get(order.id) ?? []
    return {
      ...planning,
      id: order.id, key: order.key, name: order.title, order, stage: order.stage, state, ...(starts && { starts }), words, short: short ?? words, group, tone, why, stopped, conflict: conflictWords(order, open, results),
      parent: under ? refOf(under) : null,
      blueprint: source ? refOf(source) : null,
      requirements: order.pins?.requirements.map(pin => pin.id) ?? [],
      pull: pulls.get(order.id) ?? null,
      waitsFor: waitingOn(blockedBy, byId, deliveries).map(({ order: one, pull }) => ({ ...refOf(one), pull, ...(stoppedFor(one.id) && { stopped: true as const }) })),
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
  const deadlines = useMemo(() => deliveries.map(delivery => {
    const until = checksUntil(delivery.endedAt)
    return delivery.pullRequest?.state === 'open' && Number.isFinite(until) ? new Date(until).toISOString() : null
  }), [deliveries])
  const now = useTimePassed(deadlines).getTime()
  const time = useTime()
  const starting = useStore(startingIn)
  return useMemo(() => rowsOf(orders, { attempts, deliveries, blueprints, runs, every, time, now, starting }), [orders, attempts, deliveries, blueprints, runs, every, time, now, starting])
}
