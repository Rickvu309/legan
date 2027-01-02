import type { Blueprint, SpecRevision, WorkOrder } from '../../../../../shared/index.ts'
import { approvalStepOf, stepOf, type StepEvent } from '../kit/steps.ts'
import { listWords } from './state.ts'

type Facts = { revisions: readonly SpecRevision[]; workOrders: readonly WorkOrder[] }

export function eventsOf({ id, createdAt, createdBy }: Pick<Blueprint, 'id' | 'createdAt' | 'createdBy'>, { revisions, workOrders }: Facts): StepEvent[] {
  const approvals = revisions.filter(r => r.of === id).flatMap(r => {
    const approval = approvalStepOf(r)
    if (!approval) return []
    const pins = r.requirements.flatMap(pin => {
      const kept = revisions.find(one => one.of === pin.id && one.n === pin.revision)
      return kept ? [`${kept.key} revision ${pin.revision}`] : []
    })
    return [{ id: r.id, text: `approved revision ${r.n}${pins.length ? ` with ${listWords(pins)}` : ''}`, at: approval.at, step: stepOf(approval) }]
  })
  const orders = workOrders.filter(o => o.pins?.blueprint.id === id).map(o => ({ id: o.id, text: `added ${o.key} from revision ${o.pins!.blueprint.revision}`, at: o.createdAt, step: o.createdBy }))
  return [{ id: 'created', text: 'created the blueprint', at: createdAt, step: createdBy }, ...[...approvals, ...orders].toSorted((a, b) => a.at.localeCompare(b.at))]
}
