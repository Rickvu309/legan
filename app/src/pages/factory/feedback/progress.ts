import type { Blueprint, Requirement, WorkOrder } from '../../../../../shared/index.ts'
import type { StageGroup } from '../kit/stages.ts'
import { counted } from './model.ts'

type Source = { requirements?: readonly string[] | undefined; workOrders?: readonly string[] | undefined }

type Records = { requirements: readonly Requirement[]; blueprints: readonly Blueprint[]; orders: readonly WorkOrder[]; groupOf: (order: WorkOrder) => StageGroup }

export type Chain = { requirements: Requirement[]; blueprints: Blueprint[]; orders: WorkOrder[] }

export type Step = { at: 'nothing' } | { at: 'requirement'; record: Requirement; words: string } | { at: 'blueprint'; record: Blueprint; words: string } | { at: 'workOrder' | 'delivered'; record: WorkOrder; words: string; short: string | null }

const FIRST: readonly StageGroup[] = ['Needs you', 'Working', 'Ready', 'Draft', 'Delivered', 'Canceled']

export const mostPressing = (orders: readonly WorkOrder[], groupOf: Records['groupOf']): WorkOrder[] => orders.toSorted((a, b) => FIRST.indexOf(groupOf(a)) - FIRST.indexOf(groupOf(b)))

export function chainOf(source: Source, { requirements, blueprints, orders }: Omit<Records, 'groupOf'>): Chain {
  const own = requirements.filter(one => source.requirements?.includes(one.id))
  const ids = new Set(own.map(one => one.id))
  return {
    requirements: own,
    blueprints: blueprints.filter(one => one.requirements.some(id => ids.has(id))),
    orders: orders.filter(one => source.workOrders?.includes(one.id) || one.pins?.requirements.some(pin => ids.has(pin.id))),
  }
}

export function stepOf({ requirements, blueprints, orders }: Chain, groupOf: Records['groupOf']): Step {
  const alive = orders.filter(one => groupOf(one) !== 'Canceled')
  const [order] = mostPressing(alive, groupOf)
  if (order) {
    const inGroup = (group: StageGroup) => alive.filter(one => groupOf(one) === group).length
    const total = counted(alive.length, 'work order')
    if (groupOf(order) === 'Delivered') return { at: 'delivered', record: order, words: alive.length === 1 ? `${total}, delivered` : `${total}, all delivered`, short: alive.length === 1 ? null : `All ${alive.length} delivered` }
    const waiting = inGroup('Needs you')
    const delivered = inGroup('Delivered')
    const working = inGroup('Working')
    const [n, rest] = waiting ? [waiting, waiting === 1 ? 'needs you' : 'need you'] : working ? [working, 'being built'] : delivered ? [delivered, 'delivered'] : ['none', 'started']
    return { at: 'workOrder', record: order, words: `${total}, ${n} ${rest}`, short: alive.length === 1 ? null : n === 'none' ? total : `${n} of ${alive.length} ${rest}` }
  }
  const blueprint = blueprints.find(one => one.approved) ?? blueprints[0]
  if (blueprint) return { at: 'blueprint', record: blueprint, words: blueprint.approved ? 'Blueprint approved, no work order yet' : 'The blueprint needs your approval' }
  const [requirement] = requirements
  return requirement ? { at: 'requirement', record: requirement, words: 'Requirement written, no blueprint yet' } : { at: 'nothing' }
}
