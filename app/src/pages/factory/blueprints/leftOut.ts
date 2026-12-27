import type { Blueprint, Criterion, SpecPin, SpecRevision, WorkOrder } from '../../../../../shared/index.ts'
import { stageIs } from '../kit/stages.ts'
import { carries, lastingId } from '../lasting.ts'

export type LeftOut = Criterion & { requirement: { id: string; key: string; title: string }; before: string | null }

type Order = Pick<WorkOrder, 'key' | 'criteria' | 'pins' | 'stage' | 'archivedAt'>

const sameWords = (a: Criterion, b: Criterion): boolean => a.text.trim() === b.text.trim()

export function leftOut({ id, approved }: Pick<Blueprint, 'id' | 'approved'>, orders: readonly Order[], revisions: readonly SpecRevision[]): LeftOut[] | null {
  if (!approved) return null
  const kept = new Map(revisions.map(one => [`${one.of}:${one.n}`, one]))
  const revisionOf = (pin: SpecPin) => kept.get(`${pin.id}:${pin.revision}`)
  const counted = orders.filter(order => order.pins?.blueprint.id === id && !order.archivedAt && order.stage !== 'canceled')
  const left: LeftOut[] = []
  for (const pin of approved.requirements) {
    const now = revisionOf(pin)
    if (!now) return null
    const holders = counted.map(order => {
      const from = order.pins!.requirements.find(one => one.id === pin.id)
      return { order, from, old: from && revisionOf(from) }
    })
    if (holders.some(({ from, old }) => from && !old)) return null
    for (const criterion of now.criteria) {
      if (!criterion.text.trim()) continue
      let carried = false
      let before: string | null = null
      for (const { order, old: revision } of holders) {
        const old = revision?.criteria.find(one => one.id === criterion.id)
        const own = order.criteria.find(one => [criterion, old].some(source => source && carries(one, { requirement: pin.id, criterion: source })))
        if (!own) continue
        if (!old || sameWords(old, criterion) || sameWords(own, criterion) || stageIs(order.stage, 'takesRevision')) carried = true
        else before = order.key
      }
      if (!carried) left.push({ id: lastingId({ requirement: pin.id, criterion }), text: criterion.text, requirement: { id: pin.id, key: now.key, title: now.title }, before })
    }
  }
  return left
}
