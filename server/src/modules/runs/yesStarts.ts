import type { AccountOrder } from '../../../../shared/index.ts'
import { holds, placesOf, unpaidIn } from './accountOrder.ts'
import { listsModel } from './chosenModel.ts'
import type { Bound, Placed, RuleFacts } from './rule.ts'

type Found = Pick<Placed, 'waits'> & { bound?: Bound | null; source?: string | null; machine?: string | null }

const yesesIn = (facts: RuleFacts): { places: RuleFacts['places']; order: AccountOrder }[] =>
  (Object.keys(facts.order ?? {}) as (keyof AccountOrder)[]).flatMap(agent => (facts.order?.[agent] ?? []).flatMap((entry, at, entries) => {
    const places = placesOf(entry, agent, facts)
    const unpaid = unpaidIn(entry, places)
    if (!unpaid) return []
    const paid = { at: '', ...(unpaid.rev !== undefined && { rev: unpaid.rev }) }
    return [{ places, order: { ...facts.order, [agent]: entries.with(at, { ...entry, paid }) } }]
  }))

export function withYes<T extends Found>(found: T, look: (facts: RuleFacts) => T, facts: RuleFacts): T {
  const { waits, bound } = found
  if (waits?.state !== 'no_model' && !(waits?.state === 'rests' && waits.model !== undefined)) return found
  for (const { places, order } of yesesIn(facts)) {
    const then = look({ ...facts, order })
    const { source, machine, bound: to } = then
    if (then.waits || !source || to?.model === undefined) continue
    const model = to.model
    const place = places.find(one => holds(one, source) && one.machine === machine && one.account === to.account && listsModel(one, model))
    if (place) return { ...found, waits: { ...waits, unpaid: place.label }, ...(bound?.byOrder?.until !== undefined && { bound: { ...bound, byOrder: { ...bound.byOrder, unpaid: place.label } } }) }
  }
  return found
}
