import { isDeepStrictEqual } from 'node:util'
import type { AccountOrder, OrderEntry, SourceRoutes, SourceSetting } from '../../../../shared/index.ts'
import { isAgent } from '../../platform/agents/agentList.ts'
import type { MachinesHandle } from '../machines/index.ts'
import { defaultComputer, listOf, part, sameEntry } from './setting.ts'

type Followers = Parameters<MachinesHandle['hubFollowers']>[0]
type Move = Parameters<Followers['follow']>[1]
type Need = Awaited<ReturnType<Followers['needs']>>[number]

type Spot = { source: string; machine?: string }
export type Left = { routes: Record<string, Spot>; order: Record<string, string[]> }
type Link = { was: OrderEntry; now: OrderEntry }
type KeptList = { was: OrderEntry[]; now: OrderEntry[]; links: Link[] }
export type Kept = { routes: Record<string, { was: Spot; now: Spot; paid?: true }>; order: Record<string, KeptList>; paid?: Move['paid'] }

export const readKept = (kept: unknown): Kept => ({ routes: {}, order: {}, ...(kept as Partial<Kept> | null) })

const isSet = (value: unknown): boolean => typeof part(value, 'source') === 'string' || part(value, 'source') === null
const routesOf = (settings: unknown) => Object.entries((part(settings, 'routes') ?? {}) as Record<string, SourceSetting>).filter(([, set]) => isSet(set))
const ordersOf = (settings: unknown) => Object.keys((part(settings, 'order') ?? {}) as object).map(agent => [agent, listOf(settings, agent) as OrderEntry[]] as const).filter(([, list]) => list.every(isSet))
const spotOf = ({ source, machine }: SourceSetting): Spot => ({ source: source ?? '', ...(machine !== undefined && { machine }) })
const sameSpot = (set: SourceSetting | undefined, spot: Spot) => set !== undefined && isDeepStrictEqual(spotOf(set), spot)
const distinct = (list: readonly OrderEntry[]) => list.filter((one, at) => list.findIndex(other => sameEntry(other, one)) === at)

export const holdsWork = (list: readonly string[], agent: string): boolean => list.includes(agent)

const usesHub = (source: string, hub: string) => source.endsWith(`/hub/${hub}`)

export function leftAt(settings: unknown, hub: string, only: readonly string[]): Left {
  const order = ordersOf(settings).map(([agent, list]) => [agent, list.flatMap(({ source, account }) => (usesHub(source, hub) ? [account ?? ''] : []))] as const)
  return {
    routes: Object.fromEntries(routesOf(settings).filter(([, set]) => usesHub(set.source ?? '', hub) || set.machine === hub || only.includes(set.source ?? '')).map(([kind, set]) => [kind, spotOf(set)])),
    order: Object.fromEntries(order.filter(([, list]) => list.length)),
  }
}

const isLeft = ({ routes }: Left, kind: string, spot: Spot) => isDeepStrictEqual(routes[kind], spot)

export function stillLeft(now: Left, last: Left, hub: string): Left | null {
  const routes = Object.entries(now.routes)
  if (routes.some(([kind, spot]) => usesHub(spot.source, hub) && !isLeft(last, kind, spot)) || Object.entries(now.order).some(([agent, list]) => list.some(id => !last.order[agent]?.includes(id)))) return null
  return { routes: Object.fromEntries(routes.filter(([kind, spot]) => isLeft(last, kind, spot))), order: now.order }
}

const waitsAt = ({ waiting }: Move, machine: string | null) => machine !== null && waiting.some(one => one === machine)

type Moved = { data: { routes?: SourceRoutes; order?: AccountOrder }; kept: Kept }

function patchOf(settings: unknown, routes: Record<string, SourceSetting>, order: Record<string, OrderEntry[]>): Moved['data'] | null {
  const data = {
    ...(Object.keys(routes).length && { routes: { ...(part(settings, 'routes') as object), ...routes } as SourceRoutes }),
    ...(Object.keys(order).length && { order: { ...(part(settings, 'order') as object), ...order } as AccountOrder }),
  }
  return Object.keys(data).length ? data : null
}

function movedOrder(list: readonly OrderEntry[], agent: string, { from, to, accounts }: Move, left: Left | null): { now: OrderEntry[]; links: Link[] } | null {
  const next = list.map(one => {
    const pair = one.source === `${agent}/hub/${from}` && one.account !== undefined && (!left || left.order[agent]?.includes(one.account)) && Object.hasOwn(accounts, one.account) ? accounts[one.account] : undefined
    if (!pair) return one
    const { paid: _paid, ...rest } = one
    return { ...rest, source: `${agent}/hub/${to}`, account: pair.to, ...(pair.paid && { paid: pair.paid }) } as OrderEntry
  })
  if (next.every((one, at) => one === list[at])) return null
  const now = distinct(next).map(one => (one.paid ? one : next.find(other => other.paid && sameEntry(other, one)) ?? one))
  return { now, links: list.flatMap((was, at) => { const found = now.find(one => sameEntry(one, next[at]!)); return found ? [{ was, now: found }] : [] }) }
}

const before = (list: readonly OrderEntry[], kept: KeptList | undefined): OrderEntry[] =>
  isDeepStrictEqual(list, kept?.now) ? kept!.was : distinct(list.flatMap(one => { const links = kept?.links.filter(({ now }) => sameEntry(now, one)) ?? []; return links.length ? links.map(({ was }) => was) : [one] }))

export function moveThere(settings: unknown, move: Move, kept: Kept, left: Left | null = null): Moved | null {
  const { from, to, alike } = move
  const home = defaultComputer(settings)
  const routes: Record<string, SourceSetting> = {}
  const order: Record<string, OrderEntry[]> = {}
  const next: Kept = { routes: { ...kept.routes }, order: { ...kept.order } }
  for (const [kind, set] of routesOf(settings)) {
    if (left && !isLeft(left, kind, spotOf(set))) continue
    const goes = set.source === `${set.agent}/hub/${from}` && !holdsWork(move.without, set.agent) && !waitsAt(move, set.machine ?? home)
    const now = goes ? { ...set, source: `${set.agent}/hub/${to}` } : set.machine === from && alike.includes(set.source ?? '') ? { ...set, machine: to } : null
    if (!now) continue
    routes[kind] = now
    next.routes[kind] = { was: spotOf(set), now: spotOf(now), ...(goes && holdsWork(move.paid, set.agent) && { paid: true }) }
  }
  if (!waitsAt(move, home)) for (const [agent, list] of ordersOf(settings)) {
    const moved = movedOrder(list, agent, move, left)
    if (!moved) continue
    const earlier = kept.order[agent]
    order[agent] = moved.now
    next.order[agent] = { was: before(list, earlier), now: moved.now, links: moved.links.flatMap(({ was, now }) => { const first = earlier?.links.filter(link => sameEntry(link.now, was)) ?? []; return first.length ? first.map(link => ({ was: link.was, now })) : [{ was, now }] }) }
  }
  const data = patchOf(settings, routes, order)
  return data && { data, kept: next }
}

export function giveBack(settings: unknown, move: Move, kept: Kept, waiting: Left | null = null): Moved | null {
  const { to, lost } = move
  const home = defaultComputer(settings)
  const routes: Record<string, SourceSetting> = {}
  const order: Record<string, OrderEntry[]> = {}
  const left: Kept = { routes: { ...kept.routes }, order: { ...kept.order } }
  for (const [kind, set] of routesOf(settings)) {
    const back = kept.routes[kind]
    if (waiting && !isLeft(waiting, kind, spotOf(set))) continue
    if (!back || !sameSpot(set, back.now) || waitsAt(move, back.was.machine === back.now.machine ? set.machine ?? home : null)) continue
    if (back.was.source === `${set.agent}/hub/${to}` && lost.work.some(({ agent, paid }) => agent === set.agent && paid === !!back.paid)) continue
    const { machine: _machine, ...rest } = set
    routes[kind] = { ...rest, ...back.was }
    delete left.routes[kind]
  }
  const isLost = ({ source, account }: OrderEntry) => source.endsWith(`/hub/${to}`) && lost.accounts.includes(account ?? '')
  if (!waitsAt(move, home)) for (const [agent, list] of ordersOf(settings)) {
    const back = kept.order[agent]
    if (!back?.links.some(({ was, now }) => !sameEntry(was, now) && !isLost(was))) continue
    const was = before(list, back)
    const links = back.links.filter(link => isLost(link.was) && list.some(one => sameEntry(one, link.now)))
    const now = distinct(was.flatMap(one => (isLost(one) ? links.filter(link => sameEntry(link.was, one)).map(link => list.find(each => sameEntry(each, link.now)) ?? link.now) : [one])))
    order[agent] = now
    if (links.length) left.order[agent] = { was, now, links }
    else delete left.order[agent]
  }
  const data = patchOf(settings, routes, order)
  return data && { data, kept: left }
}

export function settingsNeed(settings: unknown, { from, to, only, back }: Move, kept: Kept, left: Left | null = null): Need[] {
  const routes = routesOf(settings).filter(([kind, set]) => isAgent(set.agent) && (!left || isLeft(left, kind, spotOf(set))))
  const orders = ordersOf(settings).flatMap(([agent, list]) => (isAgent(agent) ? [[agent, list.filter(one => !left || !usesHub(one.source, from) || left.order[agent]?.includes(one.account ?? ''))] as const] : []))
  if (back) return [
    ...routes.flatMap(([kind, set]): Need[] => { const one = kept.routes[kind]; return one && sameSpot(set, one.now) && one.was.source === `${set.agent}/hub/${to}` ? [{ by: 'setting', agent: set.agent, account: null, kept: true, paid: !!one.paid }] : [] }),
    ...orders.flatMap(([agent, list]) => (kept.order[agent]?.links ?? []).filter(({ was, now }) => was.source === `${agent}/hub/${to}` && list.some(one => sameEntry(one, now))).map(({ was }): Need => ({ by: 'order', agent, account: was.account ?? null, kept: true }))),
  ]
  return [
    ...routes.flatMap(([, { agent, source }]): Need[] => (source !== null && only.includes(source) ? [{ by: 'setting', agent, account: null, signIn: source }] : source === `${agent}/hub/${from}` ? [{ by: 'setting', agent, account: null }] : [])),
    ...orders.flatMap(([agent, list]) => list.filter(({ source }) => source === `${agent}/hub/${from}`).map(({ account }): Need => ({ by: 'order', agent, account: account ?? null }))),
  ]
}
