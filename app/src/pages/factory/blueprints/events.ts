import type { Blueprint, SpecRevision, WorkOrder } from '../../../../../shared/index.ts'
import { listWords } from './state.ts'

export type BlueprintEvent = { id: string; text: string; at: string }

type Facts = { revisions: readonly SpecRevision[]; workOrders: readonly WorkOrder[] }

export function eventsOf({ id, createdAt }: Pick<Blueprint, 'id' | 'createdAt'>, { revisions, workOrders }: Facts): BlueprintEvent[] {
  const approvals = revisions.filter(r => r.of === id && r.cause === 'approved').map(r => {
    const pins = r.requirements.flatMap(pin => {
      const kept = revisions.find(one => one.of === pin.id && one.n === pin.revision)
      return kept ? [`${kept.key} revision ${pin.revision}`] : []
    })
    return { id: r.id, text: `approved revision ${r.n}${pins.length ? ` with ${listWords(pins)}` : ''}`, at: r.at }
  })
  const orders = workOrders.filter(o => o.pins?.blueprint.id === id).map(o => ({ id: o.id, text: `added ${o.key} from revision ${o.pins!.blueprint.revision}`, at: o.createdAt }))
  return [{ id: 'created', text: 'created the blueprint', at: createdAt }, ...[...approvals, ...orders].toSorted((a, b) => a.at.localeCompare(b.at))]
}
