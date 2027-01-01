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

function startsAt({ waits, source, machine, bound }: Found, places: RuleFacts['places']) {
  const model = bound?.model
  if (waits || !source || model === undefined) return undefined
  return places.find(place => holds(place, source) && place.machine === machine && listsModel(place, model))
}

export function withYes<T extends Found>(found: T, look: (facts: RuleFacts) => T, facts: RuleFacts, alreadyWaiting: (facts: RuleFacts) => Found = look): T {
  const { waits, bound } = found
  if (waits?.state !== 'no_model' && !(waits?.state === 'rests' && waits.model !== undefined)) return found
  for (const { places, order } of yesesIn(facts)) {
    const yes = { ...facts, order }
    const place = startsAt(look(yes), places)
    if (place && startsAt(alreadyWaiting(yes), places) === place) return { ...found, waits: { ...waits, unpaid: place.label }, ...(bound?.byOrder?.until !== undefined && { bound: { ...bound, byOrder: { ...bound.byOrder, unpaid: place.label } } }) }
  }
  return found
}
