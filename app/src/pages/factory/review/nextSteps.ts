import type { Blueprint, Criterion, SpecProposal, SpecRevision, WorkOrder } from '../../../../../shared/index.ts'
import { newerRevision, takeCriteria, type CriterionChange } from '../work-orders/newer.ts'

export type CriteriaMove = { criteria: Criterion[]; changes: CriterionChange[] }

export function moveOf(own: readonly Criterion[], changes: readonly CriterionChange[]): CriteriaMove {
  const taken = changes.filter(({ id, change, before }) => change === 'added' || own.some(one => one.id === id && one.text === before))
  return { criteria: takeCriteria(own, taken, new Set(taken.map(one => one.id))), changes: taken }
}

export type NextStep =
  | { step: 'decide' }
  | { step: 'approve'; blueprint: Blueprint }
  | { step: 'use'; blueprint: Blueprint; revision: number; move: CriteriaMove }
  | { step: 'used'; blueprint: number }
  | { step: 'closed' }
  | { step: 'dismissed' }

const OPEN: readonly WorkOrder['stage'][] = ['draft', 'ready', 'failed', 'review', 'changes_requested']

export function nextStepOf(proposal: SpecProposal, order: WorkOrder, blueprint: Blueprint | undefined, revisions: readonly SpecRevision[]): NextStep {
  if (proposal.state === 'proposed') return { step: 'decide' }
  if (proposal.state === 'dismissed' || proposal.revision === null) return { step: 'dismissed' }
  if (!blueprint || !order.pins) return { step: 'closed' }
  const wanted = proposal.revision
  const holds = (own: number | undefined, requirements: readonly { id: string; revision: number }[]) =>
    proposal.kind === 'blueprint' ? (own ?? 0) >= wanted : (requirements.find(pin => pin.id === proposal.of)?.revision ?? 0) >= wanted
  if (holds(order.pins.blueprint.revision, order.pins.requirements)) return { step: 'used', blueprint: order.pins.blueprint.revision }
  if (!OPEN.includes(order.stage)) return { step: 'closed' }
  const { approved } = blueprint
  if (!approved || !holds(approved.revision, approved.requirements)) return { step: 'approve', blueprint }
  const newer = newerRevision(order, { blueprints: [blueprint], revisions })
  return newer ? { step: 'use', blueprint, revision: newer.blueprint.to, move: moveOf(order.criteria, newer.criteria) } : { step: 'approve', blueprint }
}

export function nextRevision(blueprint: Blueprint, linked: readonly { id: string; mark: string; revision: number | null; revisionMark: string | null }[], mark: string, revisions: readonly SpecRevision[]): number {
  const n = blueprint.revision ?? 0
  const last = revisions.find(item => item.of === blueprint.id && item.n === n)
  const pins = linked.map(item => ({ id: item.id, revision: (item.revision ?? 0) + (item.mark === item.revisionMark ? 0 : 1) }))
  const same = mark === blueprint.revisionMark && last?.requirements.length === pins.length && last.requirements.every((pin, i) => pin.id === pins[i]?.id && pin.revision === pins[i]?.revision)
  return same ? n : n + 1
}
