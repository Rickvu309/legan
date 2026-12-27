import type { Blueprint, Criterion, SpecRevision } from '../../../../../shared/index.ts'
import { lastingId } from '../lasting.ts'

export type Offer = Criterion & { from: string }

export function offersOf(blueprint: Pick<Blueprint, 'approved'> | undefined, revisions: readonly SpecRevision[]): Offer[] {
  const offers = new Map<string, Offer>()
  for (const pin of blueprint?.approved?.requirements ?? []) {
    const revision = revisions.find(one => one.of === pin.id && one.n === pin.revision)
    for (const criterion of revision?.criteria ?? []) {
      const id = lastingId({ requirement: pin.id, criterion })
      offers.set(id, { id, text: criterion.text, from: revision!.key })
    }
  }
  return [...offers.values()]
}

export function withOffers(own: readonly Criterion[], before: readonly Offer[], now: readonly Offer[], only?: readonly string[]): Criterion[] {
  const kept = own.filter(one => !before.some(offer => offer.id === one.id && offer.text === one.text))
  return [...now.filter(offer => (!only || only.includes(offer.id)) && !kept.some(one => one.id === offer.id)).map(({ id, text }) => ({ id, text })), ...kept]
}
