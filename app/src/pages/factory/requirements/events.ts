import type { Requirement, SpecProposal, SpecRevision, WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { approvalStepOf, stepOf, type StepEvent } from '../kit/steps.ts'

type Facts = {
  revisions: readonly SpecRevision[]
  workOrders: readonly WorkOrder[]
  proposals: readonly SpecProposal[]
  attempts: readonly WorkAttempt[]
}

export function eventsOf({ id, createdAt, createdBy }: Pick<Requirement, 'id' | 'createdAt' | 'createdBy'>, { revisions, workOrders, proposals, attempts }: Facts): StepEvent[] {
  const approvals = revisions.filter(r => r.kind === 'blueprint').flatMap(r => {
    const approval = approvalStepOf(r)
    const pin = r.requirements.find(p => p.id === id)
    return pin && approval ? [{ id: `approved-${r.id}`, text: `approved ${r.key} with revision ${pin.revision}`, at: approval.at, step: stepOf(approval) }] : []
  })
  const orders = workOrders.filter(o => o.pins?.requirements.some(p => p.id === id)).map(o => ({ id: `order-${o.id}`, text: `added ${o.key}`, at: o.createdAt, step: o.createdBy }))
  const accepted = proposals.filter(p => p.of === id && p.state === 'accepted' && p.decidedAt).map(p => {
    const order = workOrders.find(o => o.id === p.order)?.key ?? 'a work order'
    const attempt = attempts.find(a => a.id === p.attempt)
    return { id: `proposal-${p.id}`, text: `accepted a change from ${order}${attempt ? `, attempt ${attempt.n}` : ''}`, at: p.decidedAt! }
  })
  return [{ id: 'created', text: 'created the requirement', at: createdAt, step: createdBy }, ...[...approvals, ...orders, ...accepted].toSorted((a, b) => a.at.localeCompare(b.at))]
}
