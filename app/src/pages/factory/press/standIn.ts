import type { LineReason, SourcePick, WorkOrder } from '../../../../../shared/index.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { getState, patch, uid } from '../../../lib/store.ts'
import { startAttempt, stopRun } from '../attempts/standIn.ts'
import type { PressAsk, Pressed, StoppedAll } from '../calls.ts'
import { byId } from '../kit/byId.ts'
import { nowISO } from '../kit/clock.ts'
import { fleet } from '../kit/fleet.ts'
import { stageIs } from '../kit/stages.ts'
import { inReview, reviewLimitOf, waitOf } from './line.ts'
import { lineWords } from './words.ts'

const picks = new Map<string, SourcePick>()

const ordersOf = (): readonly WorkOrder[] => getState().workOrders ?? []

const waitNow = (order: WorkOrder): LineReason | null => waitOf(order, byId(ordersOf()), getState().workDeliveries ?? [])

const limitOf = (project: string): number => reviewLimitOf(getState().projects.find(one => one.id === project))

function start(order: WorkOrder, pick: SourcePick): void {
  const account = 'source' in pick ? fleet().accounts.find(one => one.source === pick.source || one.id === pick.source)?.id : undefined
  startAttempt(order, { machine: pick.machine ?? '', account: account ?? '', model: pick.model ?? null })
}

const stay = (order: WorkOrder, press: string, why: LineReason): void => patch('workOrders', order.id, { line: { press, at: nowISO(), why } })

export function press({ project, orders, pick, anyway }: PressAsk): Pressed {
  const count = inReview(ordersOf(), project)
  if (count >= limitOf(project) && !anyway) throw new ApiError({ code: 'reviews_waiting', message: `${lineWords({ kind: 'reviews', count }, new Map())}. Review ${count === 1 ? 'it' : 'them'} first, or build anyway.`, status: 409 })
  const pressed: Pressed = { id: uid('prs'), started: [], waiting: [], refused: [] }
  for (const id of orders) {
    const order = ordersOf().find(one => one.id === id)
    if (!order) continue
    const why = waitNow(order)
    try {
      if (why) {
        stay(order, pressed.id, why)
        picks.set(id, pick)
        pressed.waiting.push(id)
      } else {
        start(order, pick)
        pressed.started.push(id)
      }
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
      pressed.refused.push({ order: id, reason: error.code, text: error.message })
    }
  }
  return pressed
}

export function lookAtLine(): void {
  for (const { id } of ordersOf().filter(one => one.line && picks.has(one.id))) {
    const order = ordersOf().find(one => one.id === id)!
    const count = inReview(ordersOf(), order.project)
    const coming = ordersOf().filter(one => one.project === order.project && stageIs(one.stage, 'beingBuilt')).length
    const why = waitNow(order) ?? (count + coming >= limitOf(order.project) ? { kind: 'reviews' as const, count } : null)
    if (why) {
      if (JSON.stringify(why) !== JSON.stringify(order.line!.why)) stay(order, order.line!.press, why)
      continue
    }
    try {
      start(order, picks.get(id)!)
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
      stay(order, order.line!.press, { kind: 'refused', reason: error.code, text: error.message })
    }
  }
}

export function leaveLine(order: WorkOrder): { workOrder: WorkOrder; left: boolean } {
  if (!order.line && stageIs(order.stage, 'beingBuilt')) throw new ApiError({ code: 'work_order_building', message: `${order.key} is already being built, so it’s no longer in line. To end it, stop the build.`, status: 409 })
  patch('workOrders', order.id, { line: null })
  return { workOrder: { ...order, line: null }, left: !!order.line }
}

export function goOn(hold: string): void {
  for (const { id, run, hold: own } of getState().workAttempts ?? []) {
    if (own?.id !== hold) continue
    patch('workAttempts', id, { hold: undefined })
    patch('agentRuns', run, { queuedCause: null, queuedReason: null })
  }
}

export function stopAll(project: string): StoppedAll {
  const own = ordersOf().filter(one => one.project === project)
  const inLine = own.filter(one => one.line)
  for (const order of inLine) leaveLine(order)
  const live = own.filter(one => stageIs(one.stage, 'beingBuilt'))
  for (const { latestAttempt } of live) {
    const run = getState().workAttempts?.find(one => one.id === latestAttempt)?.run
    if (run) stopRun(run)
  }
  return { stopped: live.map(one => one.id), removed: inLine.map(one => one.id) }
}
