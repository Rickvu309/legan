import type { AgentAbility, AgentId, ByOrder, ComputerReason, HubBecause, SourceComputer, SourcePick, SourcePlace, SourceReason, SourceSetting, SourceState, WorkKind } from '../../../../shared/index.ts'
import { can, isAgent } from '../../platform/agents/agentList.ts'
import { computerCredential, isHubKey, mayUseComputer as mayUse } from '../machines/index.ts'
import type { Gap } from '../../platform/holders/holders.ts'
import type { AnyOf } from './line.ts'
import { hasModel, modelLabel, namedModel, takesModel, type NamedTogether } from './chosenModel.ts'
import { becauseOfModel } from './modelWaits.ts'
import { withYes } from './yesStarts.ts'
import { allLack, costs, follow, holds, isPicked, mayWorkAt, noOtherHas, type Mark, type OrderFacts, type PickedAccount } from './accountOrder.ts'

export type Earlier = { source: string | null; agent: AgentId; model: string | null; machine: string | null; code?: string; hubBecause?: HubBecause; account?: string; brought?: true; picked?: PickedAccount | null; modelChosen?: true; named?: NamedTogether | undefined }

export type RulePlace = SourcePlace & { gap?: Gap }

export type RuleFacts = OrderFacts & { anew?: (agent: AgentId) => SourceSetting; places: readonly RulePlace[]; computers: readonly SourceComputer[]; home: string | null; starter: string }

export type RuleAsk = {
  kind: WorkKind
  pick?: SourcePick | null
  earlier?: Earlier | null
  setting: SourceSetting
  repository?: string | null
  machine?: string | null
  byHand?: boolean
  free?: boolean
  spread?: boolean
  mark?: Mark
  onlyAccount?: boolean
}

export type WaitsFor = { state: SourceState | 'choose' | 'only_by_choice' | 'no_place' | 'no_repository' | 'not_shared' | 'rests' | 'not_in_order' | 'no_model' | 'personal_plan'; model?: string; unpaid?: string; paid?: string; several?: true; others?: true; instead?: string; computer: string | null; version?: string | null; unchecked?: true; needsCommand?: true; unnamed?: SourcePlace['unnamed']; hub?: string; guest?: true; name?: string; costs?: boolean; asks?: true; hubOff?: true; gap?: Gap; until?: string }

type Was = { source: string | null; model: string | null; prefer: string | null; account?: string; set?: true; brought?: true; again?: true }
type Moved = ByOrder & { was: Was }

export type Bound = { agent: AgentId; source: string | null; only: string | null; prefer: string | null; repository: string | null; lent: boolean; set?: true | undefined; code?: string; hubBecause?: HubBecause; account?: string; free?: true; brought?: true; byOrder?: Moved; noneWith?: string; spread?: true; model?: string; named?: NamedTogether; anySource?: true }

export type Held = { bound: Bound; picked: PickedAccount | null }

export type Placed = { source: string | null; label: string | null; machine: string | null; lender: string | null; because: ComputerReason | null; waits: WaitsFor | null; hubBecause?: HubBecause; anyOf?: AnyOf }

export type Chosen = Placed & { agent: AgentId | null; model: string | null; reason: SourceReason; bound: Bound | null; picked: PickedAccount | null }

export type Refusal = 'agent_unknown' | 'agent_not_for_builds' | 'account_not_lent' | 'not_your_source' | 'source_unknown' | 'needs_claude' | 'machine_unknown' | 'only_its_own_account' | 'cannot_start' | 'personal_plan'

export type Decision = Chosen | { refused: Refusal; waits: WaitsFor | null; source?: string | null; agent?: AgentId }

export const NO_AI: ReadonlySet<WorkKind> = new Set(['delivery', 'checks'])
export const NEEDS: Readonly<Partial<Record<WorkKind, AgentAbility>>> = { thread: 'botConversation', factory_chat: 'factoryChat', test: 'agentTests' }
export const OWN_ACCOUNT_ONLY: ReadonlySet<WorkKind> = new Set(['test'])
export const NEVER_WAITS: ReadonlySet<WorkKind> = new Set(['build', 'test'])

export const visibleFor = <T extends Pick<RuleFacts, 'computers' | 'places'>>(kind: WorkKind, starter: string, facts: T): T =>
  NEVER_WAITS.has(kind) ? { ...facts, computers: facts.computers.filter(c => mayUse(c, starter)).map(c => ({ ...c, checking: [] })), places: facts.places.filter(p => mayUse(p, starter)) } : facts

const mine = (facts: RuleFacts): RuleFacts => ({ ...facts, places: facts.places.filter(place => mayUse(place, facts.starter)), ...(facts.named && { named: facts.named.filter(place => mayUse(place, facts.starter)) }) })

export function notYours({ source, only }: Pick<Bound, 'source' | 'only'>, { places, computers, starter }: Pick<RuleFacts, 'places' | 'starter'> & { computers: readonly Pick<SourceComputer, 'id' | 'owner' | 'audience'>[] }): boolean {
  if (!computers.length) return false
  const asked = computers.find(c => c.id === only)
  if (asked ? !mayUse(asked, starter) : !computers.some(c => mayUse(c, starter))) return true
  if (isHubKey(source)) return false
  const held = places.filter(place => source !== null && holds(place, source))
  return held.length > 0 && !held.some(place => mayUse(place, starter))
}

type Usual = Pick<Bound, 'agent' | 'prefer' | 'only' | 'repository' | 'model' | 'named'>

function usualOf(all: readonly RulePlace[], { prefer, repository }: Usual, home: string | null, asks: boolean): { place: RulePlace | null; choose: boolean } {
  const signIns = all.filter(place => place.hub === undefined)
  const own = signIns.length === all.length || signIns.some(place => !place.off) ? signIns : all.filter(place => place.hub !== undefined && !place.asks)
  const held = own.find(place => place.machine === prefer)
  if (held) return { place: held, choose: false }
  const on = own.filter(place => place.on)
  const usable = on.length ? on : own
  const notWindows = usable.filter(place => place.state !== 'windows')
  const others = notWindows.length ? notWindows : usable
  const several = on.length > 0 && new Set(others.map(place => place.source)).size > 1
  const marks = new Set(others.filter(place => !place.unmarked).map(place => place.source))
  const alike = repository === null && marks.size <= 1 && marks.size < others.length && new Set(others.map(place => place.label)).size === 1
  const usual = usable.find(place => place.machine === home) ?? (several && !alike && asks ? null : others.find(place => place.state === 'ready') ?? others[0])
  return { place: usual ?? null, choose: several && !usual }
}

function sourceFor(bound: Usual, { places, home }: Pick<RuleFacts, 'places' | 'home'>): { source: string | null; choose: boolean } {
  const there = places.filter(place => place.agent === bound.agent && !place.custom && !place.guest && (bound.only === null || place.machine === bound.only))
  const plain = usualOf(there, bound, home, true)
  if (there.every(place => takesModel(place, bound))) return { source: plain.place?.source ?? null, choose: plain.choose }
  const mayCost = plain.place ? costs(plain.place) : there.every(costs)
  const within = there.filter(place => mayCost || !costs(place))
  const able = within.filter(place => takesModel(place, bound))
  const { place, choose } = able.length ? usualOf(able, bound, home, true) : usualOf(within, bound, home, false)
  return { source: place?.source ?? null, choose }
}

export const waitAt = ({ state, machineName, version, unchecked, needsCommand, unnamed, hub, guest, custom, label, gap }: RulePlace): WaitsFor => ({ state, computer: machineName, ...(gap && { gap }), ...(unchecked && state === 'agent_not_ready' && { unchecked }), ...(needsCommand && state === 'runner_outdated' && { needsCommand }), ...(unnamed && state === 'agent_not_ready' && { unnamed }), ...(version && { version }), ...(custom && { name: label }), ...((['hub_off', 'hub_limit', 'source_off'].includes(state) || (state === 'runner_outdated' && !custom)) && hub && { hub, ...(guest && { guest }) }) })

const first = <T extends { machine: string }>(list: readonly T[], order: readonly (string | null)[]): T[] => {
  const rank = ({ machine }: T) => { const at = order.indexOf(machine); return at < 0 ? order.length : at }
  return list.toSorted((a, b) => rank(a) - rank(b))
}

function lentPlace(bound: Bound, facts: RuleFacts, source: string, all: readonly SourcePlace[]): Placed {
  const target = facts.computers.find(c => c.id === bound.only)
  const lenders = target?.owner === facts.starter ? first(all.filter(place => place.owner === facts.starter), [facts.home]) : []
  const lender = lenders.find(place => place.state === 'ready' && place.shares)
  const waits: WaitsFor | null = !target ? { state: 'no_place', computer: null }
    : target.state !== 'ready' ? { state: target.state, computer: target.name }
    : bound.repository !== null && !target.repositories.includes(bound.repository) ? { state: 'no_repository', computer: target.name }
    : lender ? null
    : !lenders[0] ? { state: 'no_place', computer: null }
    : lenders[0].state === 'ready' ? { state: 'not_shared', computer: lenders[0].machineName } : waitAt(lenders[0])
  return { source, label: all[0]?.label ?? null, machine: bound.only, lender: waits ? null : lender?.machine ?? null, because: waits ? null : 'picked', waits }
}

const offered = (places: readonly SourcePlace[]): SourcePlace | undefined => places.find(place => place.custom) ?? places.find(place => place.guest) ?? places.find(place => place.asks)

export const hubBecause = (named: string | null): HubBecause => (named === null ? 'no_sign_in' : 'no_sign_in_there')

function checkedAt({ agent, only, prefer, repository }: Pick<Bound, 'agent' | 'only' | 'prefer' | 'repository'>, { computers, home, starter }: RuleFacts): WaitsFor | null {
  if (repository !== null) return null
  const checking = computers.filter(c => c.state === 'ready' && mayUse(c, starter) && (only === null || c.id === only) && c.checking?.includes(agent))
  const computer = checking.find(c => c.id === prefer) ?? checking.find(c => c.id === home) ?? checking[0]
  return computer ? { state: 'agent_not_ready', computer: computer.name, unchecked: true } : null
}

function awayAt({ only, repository }: Bound, { computers }: RuleFacts): WaitsFor | null {
  const computer = repository === null ? computers.find(c => c.id === only) : undefined
  return computer && computer.state !== 'ready' ? { state: computer.state, computer: computer.name } : null
}

const notInOrder = (only: string | null, at: { source: string | null; label: string | null }, { computers }: Pick<RuleFacts, 'computers'>): WaitsFor => ({
  state: 'not_in_order', computer: computers.find(({ id }) => id === only)?.name ?? null, ...(only !== null && isHubKey(at.source) && at.label !== null && { hub: at.label }),
})

function anyOf({ spread, repository, prefer, set }: Bound, chosen: string, ready: readonly SourcePlace[], home: string | null): { anyOf?: AnyOf } {
  if (!spread || repository !== null || (prefer !== null && !set)) return {}
  const all = [...new Set(ready.map(({ machine }) => machine))]
  return all.length > 1 ? { anyOf: { first: chosen === home || chosen === prefer ? chosen : null, all } } : {}
}

export function placeFor(asked: Bound, all: RuleFacts): Placed {
  const facts = mine(all)
  const removed = asked.repository === null && !facts.computers.some(c => c.id === asked.only)
  const bound = removed ? { ...asked, only: null } : asked
  const blocked = (place: SourcePlace) => place.agent === bound.agent &&
    !computerCredential.mayUseComputerCredential({ owner: place.owner, allowed: true }, facts.starter, computerCredential.credentialAt(place))
  let personal: SourcePlace | undefined
  facts.places = facts.places.filter(place => {
    if (!blocked(place)) return true
    if (!personal && (bound.only === null || place.machine === bound.only) && (bound.source === null || holds(place, bound.source))) personal = place
    return false
  })
  if (facts.named) facts.named = facts.named.filter(place => !blocked(place))
  const unavailable = (): Placed => ({ source: bound.source, label: null, machine: bound.only, lender: null, because: null, waits: { state: 'personal_plan', computer: personal?.machineName ?? null } })
  const found = bound.source === null ? sourceFor(bound, facts) : null
  if (found?.choose) return { source: null, label: null, machine: bound.only, lender: null, because: null, waits: { state: 'choose', computer: null } }
  const could = found?.source === null ? facts.places.filter(place => place.agent === bound.agent && place.on && (bound.only === null || place.machine === bound.only) && takesModel(place, bound)) : []
  const byChoice = offered(could)
  if (byChoice?.asks && facts.order?.[bound.agent]?.length) return { source: null, label: null, machine: bound.only, lender: null, because: null, waits: notInOrder(bound.only, byChoice, facts) }
  if (byChoice) return { source: null, label: null, machine: bound.only, lender: null, because: null, waits: { state: 'only_by_choice', computer: byChoice.machineName, name: byChoice.label, costs: byChoice.costs === true, ...(byChoice.asks && { asks: true, ...(byChoice.state === 'hub_off' && { hubOff: true }) }), ...(byChoice.hub && byChoice.guest && { hub: byChoice.hub, guest: true }) } }
  const known = found ? found.source : facts.places.find(place => holds(place, bound.source ?? ''))?.source ?? bound.source
  const held = bound.account === undefined ? facts.places.filter(place => place.source === known) : (facts.named ?? []).filter(place => place.source === known && place.account === bound.account)
  if (bound.lent && known !== null) {
    const placed = lentPlace(bound, facts, known, held)
    return placed.waits && personal ? unavailable() : placed
  }
  const label = held[0]?.label ?? null
  const why = found && isHubKey(known) ? { hubBecause: hubBecause(bound.only) } : {}
  const has = (place: SourcePlace) => bound.repository === null || !!facts.computers.find(c => c.id === place.machine)?.repositories.includes(bound.repository)
  const here = held.filter(place => bound.only === null || place.machine === bound.only)
  const inReach = here.filter(has)
  const able = inReach.filter(place => takesModel(place, bound))
  const ranked = first(able.length ? able : inReach, [bound.prefer, facts.home, bound.code ?? null])
  const ready = ranked.find(place => place.state === 'ready')
  const lacking = able.length ? undefined : ready ?? ranked[0]
  if (lacking) return { source: known, label, machine: bound.only, lender: null, because: null, waits: { state: 'no_model', computer: lacking.machineName, ...(lacking.custom && { name: lacking.label }), model: modelLabel(bound.model ?? '') }, ...why }
  const chosen = ready
  if (!chosen) {
    if (personal && !here.length) return unavailable()
    const nearest = ranked.find(place => place.state !== 'windows') ?? ranked[0]
    const near = nearest ?? here[0]
    const checked = near || known !== null ? null : checkedAt(bound, facts) ?? awayAt(bound, facts)
    const waits: WaitsFor = nearest ? waitAt(nearest) : checked ?? { state: near ? 'no_repository' : 'no_place', computer: near?.machineName ?? facts.computers.find(c => c.id === bound.only)?.name ?? null }
    return { source: known, label, machine: bound.only, lender: null, because: null, waits, ...why }
  }
  const because = chosen.machine === bound.only ? 'picked'
    : chosen.machine === bound.prefer && (bound.set || !bound.spread) ? bound.set ? 'picked' : 'holds_conversation'
    : chosen.machine === facts.home ? 'your_default'
    : bound.repository !== null ? 'has_repository'
    : 'same_source'
  return { source: known, label, machine: chosen.machine, lender: null, because, waits: null, ...why, ...anyOf(bound, chosen.machine, ranked.filter(place => place.state === 'ready'), facts.home) }
}

function withinOrder(placed: Placed, { bound: { agent, source, account, only, brought }, picked }: Held, facts: RuleFacts): Placed {
  if (placed.waits?.state === 'personal_plan') return placed
  if (mayWorkAt(agent, { source: placed.source, account, picked, ...(source !== null && { brought }) }, facts)) return placed
  const waits: WaitsFor = source === null ? notInOrder(only, placed, facts) : { state: 'not_in_order', computer: null, ...(placed.label !== null && { name: placed.label }) }
  return { ...(source === null ? { source, label: null } : { source: placed.source, label: placed.label }), machine: only, lender: null, because: null, waits }
}

const placeHeld = (held: Held, facts: RuleFacts): Placed => withinOrder(resting(placeFor(held.bound, facts), held.bound), held, facts)

export const placeInOrder = (held: Held, facts: RuleFacts): Placed => becauseOfModel(placeHeld(held, facts), held, mine(facts), placeHeld)

const resting = (placed: Placed, { byOrder, only }: Bound): Placed =>
  byOrder?.until === undefined ? placed : { ...placed, machine: only, lender: null, because: null, waits: { state: 'rests', computer: null, until: byOrder.until, ...(byOrder.others && { others: true as const }), ...(byOrder.without !== undefined && { model: byOrder.without, ...(byOrder.skipped.length > 1 && { several: true }) }) } }

function isFreeToFollow({ agent, source, account, anySource, ...wanted }: Bound, facts: RuleFacts): boolean {
  if (!anySource || wanted.model === undefined || !allLack(agent, { source, account }, facts, wanted)) return false
  const to = follow(agent, { source: null }, facts, wanted)
  return !!to && takesModel(to.place, wanted)
}

function inOrder(kind: WorkKind, before: Bound, model: string | null, facts: RuleFacts): { bound: Bound; model: string | null } | null {
  if (OWN_ACCOUNT_ONLY.has(kind) || before.only !== null || before.lent) return null
  const { byOrder, brought, account, set, source, prefer, hubBecause: _because, ...rest } = before
  const listed = !!facts.order?.[before.agent]?.length
  if (!listed && !byOrder) return null
  const was: Was = byOrder?.was ?? (isFreeToFollow(before, facts) ? { source: null, model, prefer } : { source, model, prefer, ...(account !== undefined && { account }), ...(set && { set }), ...(brought && { brought }) })
  const found = follow(before.agent, was, facts, before)
  if (!found) {
    const gone = was.source !== null && !facts.places.some(place => holds(place, was.source ?? ''))
    if (!byOrder || gone) return { bound: { ...before, free: true }, model }
    const { model: earlier, again: _again, ...start } = was
    return { bound: { ...rest, ...start, prefer: was.prefer ?? prefer, free: true, ...(was.again && { byOrder: { skipped: [], was } }) }, model: earlier }
  }
  const { place, skipped, until } = found
  const without = found.without && before.model !== undefined ? modelLabel(before.model) : undefined
  const others = without !== undefined && !!found.others
  const isBrought = was.brought || was.source === null || !holds(place, was.source) || place.account !== was.account
  const stays = until !== null && NEVER_WAITS.has(kind)
  return {
    bound: {
      ...rest, source: place.source, prefer: set || was.set ? null : prefer, free: true, ...(isBrought && { brought: true as const }), ...(place.account !== undefined && { account: place.account }),
      ...(!stays && { byOrder: { skipped, was, ...(until !== null && { until }), ...(without !== undefined && { without }), ...(others && { others }) } }), ...(stays && without !== undefined && !others && { noneWith: without }),
    },
    model: place.hub !== undefined ? before.model ?? null : place.custom ? place.custom.model ?? before.model ?? null : was.model,
  }
}

function fromTheStart({ agent, only, repository, code, spread, named, model: asked }: Bound, set: SourceSetting, facts: RuleFacts): Held & { model: string | null } {
  const address = facts.places.find(place => place.custom && set.source !== null && holds(place, set.source))
  const lacks = asked !== undefined && !!address && !takesModel(address, { model: asked, named })
  const instead = lacks ? insteadOfAddress(address, asked, facts, { only, repository, near: null }) : undefined
  const leaves = lacks && (instead !== undefined || !!facts.order?.[agent]?.length)
  const { source, machine } = only === null && set.agent === agent && !leaves ? set : { source: instead ?? null, machine: null }
  const prefer = source === null ? null : machine ?? null
  const custom = facts.places.find(place => source !== null && holds(place, source))?.custom
  const model = asked ?? custom?.model ?? set.model
  const where = { source, prefer, ...(prefer !== null && { set: true as const }) }
  return { bound: { agent, only, repository, lent: false, free: true, ...(code !== undefined && { code }), ...(spread && { spread }), ...(asked !== undefined && { model: asked }), ...(named && { named }), ...where, byOrder: { skipped: [], was: { ...where, model, again: true } } }, picked: pickedBy(set, source), model }
}

const pickedBy = ({ source: named }: SourceSetting, source: string | null = named): PickedAccount | null => (named !== null && source !== null ? { source: named } : null)

export function accountNow(kind: WorkKind, { bound: before, picked }: Held, model: string | null, facts: RuleFacts, { moves, anew }: { moves: boolean; anew: (agent: AgentId) => SourceSetting }): Held & { model: string | null; again?: true } | null {
  const found = moves ? inOrder(kind, before, model, facts) : null
  const { bound } = found ?? { bound: before }
  if (mayWorkAt(bound.agent, { ...bound, picked }, facts)) return found && { ...found, picked }
  const start = fromTheStart(before, anew(before.agent), facts)
  return { ...start, ...inOrder(kind, start.bound, start.model, facts), again: true }
}

export type Again = Placed & { bound: Bound; picked: PickedAccount | null; ordered: ReturnType<typeof accountNow> }

type How = { moves: boolean; anew: (agent: AgentId) => SourceSetting }

function lookAgain(kind: WorkKind, start: Held, model: string | null, facts: RuleFacts, how: How): Again {
  const ordered = how.moves ? accountNow(kind, start, model, facts, how) : null
  const { bound, picked } = ordered ?? start
  return { ...placeInOrder({ bound, picked }, facts), bound, picked, ordered }
}

export function placedAgain(kind: WorkKind, start: Held, model: string | null, given: RuleFacts, how: How): Again {
  const look = (facts: RuleFacts) => lookAgain(kind, start, model, facts, how)
  return withYes(look(given), look, given)
}

export const usualFor = <T extends { agent: AgentId }>(agent: AgentId | undefined, ...ways: (T | null | undefined)[]): T | null => ways.find(one => one?.agent === agent) ?? null

type Named = { source: string | null; agent: AgentId | null; account?: string; brought?: true; picked: PickedAccount | null }

function namedBy({ earlier, setting }: RuleAsk, pick: SourcePick, { places }: RuleFacts): Named {
  if (pick.source) {
    const place = places.find(p => holds(p, pick.source ?? ''))
    const at = { source: place?.source ?? null, ...(isHubKey(place?.source) && pick.account !== undefined && { account: pick.account }) }
    const before = [earlier?.picked, pickedBy(setting)].find(one => isPicked(one, at, { places })) ?? null
    return { ...at, agent: place?.agent ?? null, picked: pick.pickedAccount && at.source !== null ? { ...at, source: at.source } : before }
  }
  const last = usualFor(pick.agent, earlier)
  const from = last ?? usualFor(pick.agent, setting)
  const named = from?.source ?? null
  const place = places.find(p => named !== null && holds(p, named) && (!pick.machine || p.machine === pick.machine))
  const source = place?.source ?? (pick.machine ? null : named)
  const agent = pick.agent ?? null
  if (source === null) return { source, agent, picked: null }
  return { source, agent, ...(last?.account !== undefined && { account: last.account }), ...(last?.brought && { brought: true }), picked: last ? last.picked ?? null : pickedBy(setting) }
}

const nearest = ({ earlier, setting }: RuleAsk, source: string | null): Pick<Bound, 'prefer' | 'set'> =>
  earlier?.machine ? { prefer: earlier.machine } : setting.machine && source !== null && source === setting.source ? { prefer: setting.machine, set: true } : { prefer: null }

function insteadOfAddress(at: SourcePlace | undefined, model: string, { order, places, computers, starter, home }: RuleFacts, { only, repository, near }: Pick<Bound, 'only' | 'repository'> & { near: string | null }): string | null | undefined {
  if (!at?.custom || order?.[at.agent]?.length) return undefined
  const holdsCode = (machine: string) => repository === null || !!computers.find(({ id }) => id === machine)?.repositories.includes(repository)
  const free = places.filter(place => place.agent === at.agent && place.owner === starter && !costs(place) && !place.custom && !place.guest && place.hub === undefined && place.on && (only === null || place.machine === only) && holdsCode(place.machine) && hasModel(place, model))
  const bound = { agent: at.agent, prefer: near, only, repository, model }
  const { source, choose } = sourceFor(bound, { places: free, home })
  return source ?? (choose && sourceFor(bound, { places, home }).choose ? null : undefined)
}

const lacksModel = (place: SourcePlace, model: string): Decision => ({ refused: 'cannot_start', waits: { state: 'no_model', computer: place.machineName, name: place.label, model: modelLabel(model) }, source: place.source })

const MOVES: ReadonlySet<SourceReason | null> = new Set(['your_setting', 'default_agent'])

export const mayMove = (kind: WorkKind, { free }: Bound, reason: SourceReason | null): boolean => !NEVER_WAITS.has(kind) && (!!free || MOVES.has(reason))

const anewFor = ({ setting }: RuleAsk, facts: RuleFacts) => (agent: AgentId): SourceSetting => facts.anew?.(agent) ?? (setting.agent === agent ? setting : { agent, source: null, model: null })

export function decide(ask: RuleAsk, given: RuleFacts): Decision {
  const look = (facts: RuleFacts) => decideOn(ask, facts)
  const found = look(given)
  if ('refused' in found || !found.bound) return withYes(found, look, given)
  const { bound, picked, model, reason } = found
  return withYes(found, look, given, facts => lookAgain(ask.kind, { bound, picked }, model, facts, { moves: mayMove(ask.kind, bound, reason), anew: anewFor(ask, facts) }))
}

function decideOn(ask: RuleAsk, given: RuleFacts): Decision {
  const all = visibleFor(ask.kind, given.starter, given)
  const facts = NEVER_WAITS.has(ask.kind) ? all : mine(all)
  const { kind, pick, earlier, setting } = ask
  if (NO_AI.has(kind)) {
    const machine = facts.computers.find(c => c.id === ask.machine && mayUse(c, facts.starter))
    if (!machine) return { refused: 'machine_unknown', waits: null }
    return { agent: null, model: null, reason: 'built_here', bound: null, picked: null, source: null, label: null, machine: machine.id, lender: null, because: 'built_here', waits: null }
  }
  const needs = NEEDS[kind]
  const repository = ask.repository ?? null
  let bound: Bound
  let model: string | null
  let reason: SourceReason
  let picked: PickedAccount | null
  let moves = !ask.machine && !ask.byHand
  if (pick) {
    if (notYours({ source: pick.source ?? null, only: pick.machine ?? null }, all)) return { refused: 'not_your_source', waits: null }
    const { source, agent, account, brought, picked: named } = namedBy(ask, pick, facts)
    if (!agent || (pick.source && account !== undefined && !facts.named?.some(p => p.source === source && p.account === account))) return { refused: 'source_unknown', waits: null }
    const there = !pick.machine || facts.places.some(p => p.machine === pick.machine && (source === null ? p.agent === agent : p.source === source))
      || (source === null && checkedAt({ agent, only: pick.machine, prefer: null, repository }, facts) !== null)
    const chosen = facts.places.find(p => source !== null && p.source === source)
    const lent = !there && source !== null && !chosen?.custom && !isHubKey(source) && NEVER_WAITS.has(kind) && facts.computers.some(c => c.id === pick.machine)
    if (!there && !lent) return { refused: 'machine_unknown', waits: null }
    const asked = namedModel(pick)
    const both = pick.source && !ask.onlyAccount && chosen?.custom && asked !== undefined ? { source: chosen.source, model: asked } : undefined
    const together = ask.mark ? ask.mark.named : both ?? (pick.source && source !== earlier?.source ? undefined : earlier?.named)
    const instead = pick.source || ask.mark || asked === undefined || (chosen && takesModel(chosen, { model: asked, named: together })) ? undefined : insteadOfAddress(chosen, asked, facts, { only: pick.machine ?? null, repository, near: ask.earlier?.machine ?? null })
    const at = instead === undefined ? source : instead
    bound = { agent, source: at, only: pick.machine ?? null, ...nearest(ask, at), repository, lent, ...(account !== undefined && { account }), ...((ask.mark ? ask.mark.brought : brought) && { brought: true }) }
    picked = ask.mark ? ask.mark.picked ?? null : instead !== undefined ? null : named
    model = chosen?.custom && !pick.source && asked === undefined ? chosen.custom.model : pick.model ?? chosen?.custom?.model ?? null
    if (model !== null && asked === model) bound = { ...bound, model, ...(together && { named: together }) }
    reason = ask.byHand ? 'sent_by_hand' : 'picked'
    moves &&= !pick.source && !pick.machine && (earlier?.agent !== agent || !!ask.free)
  } else if (earlier && (!needs || can(earlier.agent, needs))) {
    const only = ask.machine ?? null
    bound = { agent: earlier.agent, source: earlier.source, only, ...nearest(ask, earlier.source), repository, lent: only !== null && earlier.source !== null && !isHubKey(earlier.source) && !facts.places.some(p => (p.custom || p.machine === only) && holds(p, earlier.source ?? '')), ...(earlier.hubBecause && isHubKey(earlier.source) && { hubBecause: earlier.hubBecause }), ...(earlier.account !== undefined && { account: earlier.account }), ...(earlier.brought && { brought: true }) }
    picked = earlier.picked ?? null
    model = earlier.model
    if (earlier.modelChosen && model !== null) bound = { ...bound, model, ...(earlier.named && { named: earlier.named }) }
    reason = 'continues'
    moves &&= !!ask.free
  } else {
    bound = { agent: setting.agent, source: setting.source, only: OWN_ACCOUNT_ONLY.has(kind) ? ask.machine ?? null : null, ...nearest({ ...ask, earlier: null }, setting.source), repository, lent: false }
    picked = pickedBy(setting)
    model = setting.model ?? facts.places.find(p => holds(p, setting.source ?? ''))?.custom?.model ?? null
    reason = bound.source === null ? 'default_agent' : 'your_setting'
  }
  if (earlier?.code) bound = { ...bound, code: earlier.code }
  if (ask.spread && kind === 'chat' && !earlier) bound = { ...bound, spread: true }
  if (!isAgent(bound.agent)) return { refused: 'agent_unknown', waits: null }
  if (kind === 'build' && !can(bound.agent, 'builds')) return { refused: 'agent_not_for_builds', waits: null, agent: bound.agent }
  const stays = !!ask.mark || !!pick?.source || (!!ask.machine && !OWN_ACCOUNT_ONLY.has(kind))
  const anew = (agent: AgentId): SourceSetting => {
    const set = anewFor(ask, facts)(agent)
    return pick?.model ? { ...set, model: pick.model } : set
  }
  const now = stays ? null : accountNow(kind, { bound, picked }, model, facts, { moves, anew })
  if (now) ({ bound, picked, model } = now)
  if (now?.again && !pick) reason = anew(bound.agent).source === null ? 'default_agent' : 'your_setting'
  const address = NEVER_WAITS.has(kind) && facts.places.find(p => p.custom && holds(p, bound.source ?? ''))
  if (address) {
    if (address.audience && address.audience.kind !== 'person' && bound.model !== undefined && !hasModel(address, bound.model)) return lacksModel(address, bound.model)
    model = bound.model ?? address.custom?.model ?? null
  }
  if (kind === 'build' && bound.model !== undefined && bound.noneWith === undefined && noOtherHas(bound.agent, bound, facts, bound)) bound = { ...bound, noneWith: modelLabel(bound.model) }
  if (notYours(bound, all)) return { refused: 'not_your_source', waits: null }
  if (kind === 'build' && bound.lent && !can(bound.agent, 'lending')) return { refused: 'account_not_lent', waits: null, agent: bound.agent }
  if (needs && !can(bound.agent, needs)) return { refused: 'needs_claude', waits: null }
  const other = ask.byHand && bound.model !== undefined ? facts.places.find(p => p.custom?.model && holds(p, bound.source ?? '') && !takesModel(p, bound)) : undefined
  if (other) return lacksModel(other, bound.model ?? '')
  const placed = placeInOrder({ bound, picked }, facts)
  if (placed.waits?.state === 'personal_plan') return { refused: 'personal_plan', waits: placed.waits }
  if (ask.byHand && placed.waits?.state === 'no_model') return { refused: 'cannot_start', waits: placed.waits, source: placed.source }
  if (OWN_ACCOUNT_ONLY.has(kind) && (bound.lent || placed.waits?.state === 'only_by_choice' || [bound.source, placed.source].some(source => isHubKey(source) || facts.places.some(p => p.custom && holds(p, source ?? ''))))) return { refused: 'only_its_own_account', waits: null }
  if (placed.waits && NEVER_WAITS.has(kind) && !(reason === 'continues' && ask.machine)) return { refused: 'cannot_start', waits: placed.waits, source: placed.source }
  return { ...placed, agent: bound.agent, model, reason, picked, bound: { ...bound, source: placed.source, ...(bound.source === null && bound.model !== undefined && { anySource: true as const }), ...(placed.hubBecause && { hubBecause: placed.hubBecause }) } }
}
