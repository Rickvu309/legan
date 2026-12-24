import type { AgentId, ComputerReason, SourceComputer, SourcePick, SourcePlace, SourceReason, SourceSetting, SourceState, WorkKind } from '../../../../shared/index.ts'

export type Earlier = { source: string | null; agent: AgentId; model: string | null; machine: string | null }

export type RuleFacts = { places: readonly SourcePlace[]; computers: readonly SourceComputer[]; home: string | null }

export type RuleAsk = {
  kind: WorkKind
  pick?: SourcePick | null
  earlier?: Earlier | null
  setting: SourceSetting
  repository?: string | null
  machine?: string | null
}

export type WaitsFor = { state: SourceState | 'no_place' | 'no_repository' | 'not_shared'; computer: string | null; version?: string | null }

export type Bound = { agent: AgentId; source: string | null; only: string | null; prefer: string | null; repository: string | null; lent: boolean }

export type Placed = { source: string | null; label: string | null; machine: string | null; lender: string | null; because: ComputerReason | null; waits: WaitsFor | null }

export type Chosen = Placed & { agent: AgentId | null; model: string | null; reason: SourceReason; bound: Bound | null }

export type Refusal = 'source_unknown' | 'needs_claude' | 'machine_unknown' | 'cannot_start'

export type Decision = Chosen | { refused: Refusal; waits: WaitsFor | null }

const NO_AI: ReadonlySet<WorkKind> = new Set(['delivery', 'checks'])
export const CLAUDE_ONLY: ReadonlySet<WorkKind> = new Set(['thread', 'factory_chat'])
const NEVER_WAITS: ReadonlySet<WorkKind> = new Set(['build', 'test'])

const holds = (place: SourcePlace, key: string): boolean => place.source === key || place.own === key

function sourceFor({ agent, prefer, only }: Bound, { places, home }: RuleFacts): string | null {
  const own = places.filter(place => place.agent === agent && (only === null || place.machine === only))
  return (own.find(place => place.machine === prefer) ?? own.find(place => place.machine === home) ?? own.find(place => place.state === 'ready') ?? own[0])?.source ?? null
}

const waitAt = ({ state, machineName, version }: SourcePlace): WaitsFor => ({ state, computer: machineName, ...(version && { version }) })

const first = <T extends { machine: string }>(list: readonly T[], order: readonly (string | null)[]): T[] => {
  const rank = ({ machine }: T) => { const at = order.indexOf(machine); return at < 0 ? order.length : at }
  return list.toSorted((a, b) => rank(a) - rank(b))
}

function lentPlace(bound: Bound, facts: RuleFacts, source: string, all: readonly SourcePlace[]): Placed {
  const target = facts.computers.find(c => c.id === bound.only)
  const lenders = first(all, [facts.home])
  const lender = lenders.find(place => place.state === 'ready' && place.shares)
  const waits: WaitsFor | null = !target ? { state: 'no_place', computer: null }
    : target.state !== 'ready' ? { state: target.state, computer: target.name }
    : bound.repository !== null && !target.repositories.includes(bound.repository) ? { state: 'no_repository', computer: target.name }
    : lender ? null
    : !lenders[0] ? { state: 'no_place', computer: null }
    : lenders[0].state === 'ready' ? { state: 'not_shared', computer: lenders[0].machineName } : waitAt(lenders[0])
  return { source, label: all[0]?.label ?? null, machine: bound.only, lender: waits ? null : lender?.machine ?? null, because: waits ? null : 'picked', waits }
}

export function placeFor(asked: Bound, facts: RuleFacts): Placed {
  const removed = asked.repository === null && !facts.computers.some(c => c.id === asked.only)
  const bound = removed ? { ...asked, only: null } : asked
  const known = bound.source === null ? sourceFor(bound, facts) : facts.places.find(place => holds(place, bound.source ?? ''))?.source ?? bound.source
  const all = facts.places.filter(place => place.source === known)
  if (bound.lent && known !== null) return lentPlace(bound, facts, known, all)
  const label = all[0]?.label ?? null
  const has = (place: SourcePlace) => bound.repository === null || !!facts.computers.find(c => c.id === place.machine)?.repositories.includes(bound.repository)
  const here = all.filter(place => bound.only === null || place.machine === bound.only)
  const ranked = first(here.filter(has), [bound.prefer, facts.home])
  const chosen = ranked.find(place => place.state === 'ready')
  if (!chosen) {
    const near = ranked[0] ?? here[0]
    const waits: WaitsFor = ranked[0] ? waitAt(ranked[0]) : { state: near ? 'no_repository' : 'no_place', computer: near?.machineName ?? facts.computers.find(c => c.id === bound.only)?.name ?? null }
    return { source: known, label, machine: bound.only, lender: null, because: null, waits }
  }
  const because = chosen.machine === bound.only ? 'picked'
    : chosen.machine === bound.prefer ? 'holds_conversation'
    : chosen.machine === facts.home ? 'your_default'
    : bound.repository !== null ? 'has_repository'
    : 'same_source'
  return { source: known, label, machine: chosen.machine, lender: null, because, waits: null }
}

function picked({ earlier, setting }: RuleAsk, pick: SourcePick, { places }: RuleFacts): { source: string | null; agent: AgentId | null } {
  if (pick.source) {
    const place = places.find(p => holds(p, pick.source ?? ''))
    return { source: place?.source ?? null, agent: place?.agent ?? null }
  }
  const usual = [earlier, setting].find(one => one?.agent === pick.agent)?.source ?? null
  const place = places.find(p => usual !== null && holds(p, usual) && (!pick.machine || p.machine === pick.machine))
  return { source: place?.source ?? null, agent: pick.agent ?? null }
}

export function decide(ask: RuleAsk, facts: RuleFacts): Decision {
  const { kind, pick, earlier, setting } = ask
  if (NO_AI.has(kind)) {
    const machine = facts.computers.find(c => c.id === ask.machine)
    if (!machine) return { refused: 'machine_unknown', waits: null }
    return { agent: null, model: null, reason: 'built_here', bound: null, source: null, label: null, machine: machine.id, lender: null, because: 'built_here', waits: null }
  }
  const claudeOnly = CLAUDE_ONLY.has(kind)
  const repository = ask.repository ?? null
  let bound: Bound
  let model: string | null
  let reason: SourceReason
  if (pick) {
    const { source, agent } = picked(ask, pick, facts)
    if (!agent) return { refused: 'source_unknown', waits: null }
    const there = !pick.machine || facts.places.some(p => p.machine === pick.machine && (source === null ? p.agent === agent : p.source === source))
    const lent = !there && source !== null && NEVER_WAITS.has(kind) && facts.computers.some(c => c.id === pick.machine)
    if (!there && !lent) return { refused: 'machine_unknown', waits: null }
    bound = { agent, source, only: pick.machine ?? null, prefer: earlier?.machine ?? null, repository, lent }
    model = pick.model ?? null
    reason = 'picked'
  } else if (earlier && !(claudeOnly && earlier.agent !== 'claude')) {
    const only = ask.machine ?? null
    bound = { agent: earlier.agent, source: earlier.source, only, prefer: earlier.machine, repository, lent: only !== null && earlier.source !== null && !facts.places.some(p => p.machine === only && holds(p, earlier.source ?? '')) }
    model = earlier.model
    reason = 'continues'
  } else {
    const own = !claudeOnly || setting.agent === 'claude'
    bound = { agent: own ? setting.agent : 'claude', source: own ? setting.source : null, only: null, prefer: null, repository, lent: false }
    model = own ? setting.model : null
    reason = bound.source === null ? 'default_agent' : 'your_setting'
  }
  if (claudeOnly && bound.agent !== 'claude') return { refused: 'needs_claude', waits: null }
  const placed = placeFor(bound, facts)
  if (placed.waits && NEVER_WAITS.has(kind) && !(reason === 'continues' && ask.machine)) return { refused: 'cannot_start', waits: placed.waits }
  return { ...placed, agent: bound.agent, model, reason, bound: { ...bound, source: placed.source } }
}
