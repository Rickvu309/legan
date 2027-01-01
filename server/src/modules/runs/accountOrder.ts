import { computerCredential, mayUseComputer } from '../machines/index.ts'
import type { AccountOrder, AgentId, NextAccount, OrderAccount, OrderEntry, SkippedAccount, SourcePlace } from '../../../../shared/index.ts'
import type { MachinesHandle } from '../machines/index.ts'
import { listsModel, takesModel, type NamedTogether, type Wanted } from './chosenModel.ts'

export type OrderFacts = { order?: AccountOrder; rests?: ReadonlyMap<string, string>; named?: readonly SourcePlace[] }

export const withCosts = ({ costsMoney }: Pick<MachinesHandle, 'costsMoney'>, places: readonly SourcePlace[], signIns: Parameters<MachinesHandle['costsMoney']>[1]): SourcePlace[] =>
  places.map(place => ({ ...place, costs: costsMoney(place, signIns) }))

type Accounts = { places: readonly SourcePlace[]; named?: readonly SourcePlace[]; starter: string }

export const holds = (place: SourcePlace, key: string): boolean => place.source === key || place.own === key

export const costs = (place: SourcePlace): boolean => place.costs !== false

const mayStand = (place: SourcePlace, starter: string): boolean => !place.guest && computerCredential.mayUseComputerCredential(place, starter, computerCredential.credentialAt(place))

export function placesOf({ source, account }: Pick<OrderEntry, 'source' | 'account'>, agent: AgentId, { places, named = [], starter }: Accounts): SourcePlace[] {
  const found = account === undefined ? places.filter(place => place.hub === undefined && holds(place, source)) : named.filter(place => place.source === source && place.account === account)
  return found.filter(place => place.agent === agent && mayStand(place, starter))
}

const isPaid = ({ paid }: OrderEntry, place: SourcePlace): boolean => !costs(place) || (!!paid && paid.rev === place.rev)

export const unpaidIn = (entry: OrderEntry, places: readonly SourcePlace[]): SourcePlace | undefined => places.find(place => !isPaid(entry, place))

const BEST: Partial<Record<SourcePlace['state'], number>> = { ready: 0, offline: 2, paused: 2 }
const rank = ({ state }: SourcePlace): number => BEST[state] ?? 1

export type Start = { source: string | null; account?: string | undefined }
export type Followed = { place: SourcePlace; skipped: SkippedAccount[]; until: string | null; without?: true; others?: true }

const sameAccount = (place: SourcePlace, source: string, account: string | undefined): boolean => holds(place, source) && place.account === account

const personalToSomeoneElse = (agent: AgentId, { source, account }: Start, { places, named = [], starter }: Accounts): boolean =>
  source !== null && (account === undefined ? places : named).some(place =>
    place.agent === agent && sameAccount(place, source, account) && mayUseComputer(place, starter) && !computerCredential.mayUseComputerCredential(place, starter, computerCredential.credentialAt(place)))

const listedIn = (agent: AgentId, facts: Accounts & OrderFacts, wanted: Wanted = {}): { place: SourcePlace; may: boolean; lacks: boolean }[] =>
  (facts.order?.[agent] ?? []).flatMap(entry => {
    const found = placesOf(entry, agent, facts)
    return found[0] ? [{ place: found[0], may: !unpaidIn(entry, found), lacks: !found.some(place => takesModel(place, wanted)) }] : []
  })

export const unpaidHas = (agent: AgentId, facts: Accounts & OrderFacts, { model }: Wanted): boolean =>
  model !== undefined && (facts.order?.[agent] ?? []).some(entry => {
    const found = placesOf(entry, agent, facts)
    return !!unpaidIn(entry, found) && found.some(place => listsModel(place, model))
  })

export function noOtherHas(agent: AgentId, { source, account }: Start, facts: Accounts & OrderFacts, wanted: Wanted): boolean {
  const others = listedIn(agent, facts, wanted).filter(({ place, may }) => may && !(source !== null && sameAccount(place, source, account)))
  return others.length > 0 && others.every(({ lacks }) => lacks) && !unpaidHas(agent, facts, wanted)
}

export function allLack(agent: AgentId, { source, account }: Start, facts: Accounts & OrderFacts, wanted: Wanted): SourcePlace | null {
  const entries = source === null ? facts.order?.[agent] ?? [] : [{ source, ...(account !== undefined && { account }) }]
  const places = entries.flatMap(entry => placesOf(entry, agent, facts))
  return places.some(place => takesModel(place, wanted)) ? null : places[0] ?? null
}

export const mayStay = (agent: AgentId, { source, account }: Start, facts: Accounts & OrderFacts): boolean =>
  (facts.order?.[agent] ?? []).some(entry => {
    const found = placesOf(entry, agent, facts)
    return (found.length ? found.some(place => source !== null && sameAccount(place, source, account)) : entry.source === source && entry.account === account && !personalToSomeoneElse(agent, entry, facts)) && !unpaidIn(entry, found)
  })

export type PickedAccount = { source: string; account?: string }

export type Mark = { brought?: true | undefined; picked?: PickedAccount | null | undefined; named?: NamedTogether | undefined }

export const isPicked = (picked: PickedAccount | null | undefined, { source, account }: Start, { places }: { places: readonly SourcePlace[] }): boolean =>
  !!picked && source !== null && picked.account === account && (picked.source === source || places.some(place => holds(place, picked.source) && holds(place, source)))

export function mayWorkAt(agent: AgentId, { source, account, brought, picked }: Start & Mark, facts: Accounts & OrderFacts): boolean {
  if (brought) return mayStay(agent, { source, account }, facts)
  const isFree = () => !(account === undefined ? facts.places : facts.named ?? []).some(place => place.agent === agent && source !== null && sameAccount(place, source, account) && costs(place))
  return source === null || isPicked(picked, { source, account }, facts) || !facts.order?.[agent]?.length || isFree() || mayStay(agent, { source, account }, facts)
}

export function nextAfter(agent: AgentId, { source, account }: Start, facts: Accounts & OrderFacts, wanted?: Wanted): NextAccount | null {
  const place = listedIn(agent, facts, wanted).find(({ place: one, may, lacks }) => may && !lacks && !facts.rests?.has(one.source) && !(source !== null && sameAccount(one, source, account)))?.place
  return place ? { source: place.source, label: place.label, state: place.state, costs: costs(place), model: place.custom?.model ?? null, ...(place.account !== undefined && { account: place.account }) } : null
}

export function follow(agent: AgentId, { source, account }: Start, facts: Accounts & OrderFacts, wanted?: Wanted): Followed | null {
  const { rests = new Map<string, string>() } = facts
  const listed = listedIn(agent, facts, wanted)
  const begins = source === null ? null : listed.find(({ place }) => sameAccount(place, source, account)) ??
    (personalToSomeoneElse(agent, { source, account }, facts) ? null : undefined)
  if (begins === undefined || (begins && !begins.lacks && !rests.has(begins.place.source))) return null
  const usable = listed.filter(({ may, lacks }) => may && !lacks).map(({ place }) => place)
  if (begins?.lacks && !usable.length) return null
  const all = begins && !begins.lacks ? [begins.place, ...usable.filter(place => place !== begins.place)] : usable
  const at = all.findIndex(place => !rests.has(place.source))
  const skipped = (at < 0 ? all : all.slice(0, at)).map(place => ({ source: place.source, until: rests.get(place.source) ?? '', ...(place.account !== undefined && { account: place.account }) }))
  const place = all[Math.max(at, 0)]
  if (!place) {
    const lacking = listed.find(({ may, lacks }) => may && lacks)
    return lacking ? { place: lacking.place, skipped: [], until: null } : null
  }
  const without = at < 0 && listed.some(one => one.may && one.lacks)
  const others = at < 0 && !!wanted && unpaidHas(agent, facts, wanted)
  return { place, skipped, ...(without && { without }), ...(others && { others }), until: at < 0 ? skipped.map(({ until }) => until).toSorted((a, b) => (Date.parse(a) || 0) - (Date.parse(b) || 0))[0] ?? null : null }
}

export function accountsToOrder({ places, named = [], starter }: Accounts, rests: ReadonlyMap<string, string>): OrderAccount[] {
  const all = [...places.filter(place => place.hub === undefined), ...named].filter(place => place.owner === starter && mayStand(place, starter))
  const groups = Map.groupBy(all, ({ agent, source, account }) => JSON.stringify([agent, source, account]))
  return [...groups.values()].flatMap(group => {
    const [best] = group.toSorted((a, b) => rank(a) - rank(b))
    if (!best) return []
    const { source, account, agent, label, state, rev } = best
    return [{ source, agent, label, state, computers: [...new Set(group.map(place => place.machineName))], costs: costs(best), restsUntil: rests.get(source) ?? null, ...(account !== undefined && { account }), ...(rev !== undefined && { rev }) }]
  })
}
