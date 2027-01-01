import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { AGENT_IDS, can, isAgent, listed, nameOf, namesOf } from '../../platform/agents/agentList.ts'
import { HttpError } from '../../platform/index.ts'
import { computerCredential, isHubKey, mayUseComputer as mayUse, sharedRuns, type MachinesHandle } from '../machines/index.ts'
import type { AgentAbility, AgentId, ByOrder, QueuedCause, SourceAnswer, SourceFacts, SourcePick, SourcePlace, SourceReason, SourceSetting, SourceState, WorkKind, WorkSpec } from '../../../../shared/index.ts'
import { modelName } from '../machines/index.ts'
import { isPicked, mayWorkAt, nextAfter, unpaidHas, type Mark, type OrderFacts, type PickedAccount, type Start } from './accountOrder.ts'
import { decide, NEEDS, NEVER_WAITS, OWN_ACCOUNT_ONLY, placedAgain, usualFor, visibleFor, type Bound, type Chosen, type Decision, type Earlier, type Placed, type Refusal, type RuleFacts, type RulePlace, type WaitsFor } from './rule.ts'
import { knowsModel, modelLabel, takesModel, withUsual } from './chosenModel.ts'
import { GAP_STATE, type Gap, type Holds } from '../../platform/holders/holders.ts'
import { hubRefusal } from './hubUse.ts'
import { defaultAgent, defaultComputer, settingFor } from './setting.ts'
import { AGENT_UNKNOWN, computersPage, isAddress, LOGIN, notForBuilds, onlyWith, saysWaiting, waitsForAgent, type ToChoose } from './waits.ts'

export type TooOld = NonNullable<ReturnType<MachinesHandle['tooOldFor']>>

export type Known = SourceFacts & Awaited<ReturnType<MachinesHandle['hubs']['others']>>['state'] & OrderFacts & { sharedAddresses?: boolean; orderOf?: string; settings: unknown; blocked: ReadonlyMap<string, 'runner_outdated' | 'windows'>; knowModes: ReadonlySet<string>; holds: Holds; gaps: ReadonlyMap<string, Gap>; limits: ReadonlyMap<string, number>; builders: ReadonlySet<string>; held: (machine: string | null, work: WorkSpec | null) => TooOld | null }

export type Asked = { kind: WorkKind; starter: string; pick?: SourcePick | null; earlier?: Earlier | null; repository?: string | null; machine?: string | null; modes?: boolean; outside?: boolean; byHand?: boolean; free?: boolean; spread?: boolean; mark?: Mark; action?: WorkSpec['action']; online?: boolean; install?: boolean }

const NEEDS_RUNNER: ReadonlySet<WorkKind> = new Set(['chat', 'document', 'message', 'thread', 'factory_chat'])

const AFTER_THE_COMPUTER: ReadonlySet<SourceState> = new Set(['ready', 'signed_out', 'expired', 'changed', 'disconnected', 'runner_outdated', 'hub_off', 'hub_limit'])

const program = z.enum(AGENT_IDS)
const rest = { model: modelName.nullish(), usualModel: z.boolean().optional(), machine: z.string().min(1).max(100).nullish(), chosen: z.literal(true).optional() }
const pickSchema = z.union([z.object({ source: z.string().min(1).max(200), account: z.string().regex(/^[\w-]{1,64}$/).optional(), pickedAccount: z.literal(true).optional(), ...rest }), z.object({ agent: program, ...rest })])

export const readPick = (value: unknown): SourcePick | null => (value === undefined || value === null ? null : pickSchema.parse(value))

const blockedAt = ({ blocked, knowModes }: Known, modes: boolean, { machine, agent }: SourcePlace) =>
  blocked.get(`${machine}/${agent}`) ?? (modes && !knowModes.has(`${machine}/${agent}`) ? 'runner_outdated' : undefined)

function placeNow(place: SourcePlace, known: Known, modes: boolean, outside: boolean): RulePlace {
  if (!AFTER_THE_COMPUTER.has(place.state)) return place
  const state = blockedAt(known, modes, place)
  const gap = state || !outside ? undefined : known.gaps.get(`${place.machine}/${place.agent}`)
  return gap ? { ...place, state: GAP_STATE[gap.needs], gap } : { ...place, state: state ?? place.state }
}

const anewFrom = (kind: WorkKind, known: Known, outside = false) => (agent: AgentId): SourceSetting => {
  const setting = settingFor(kind, known.settings, outside ? known.holds : null, known.ended)
  return setting.agent === agent ? setting : { ...defaultAgent(known.settings, agent), source: null }
}

export const mayWorkNow = (kind: WorkKind, starter: string, { agent, ...account }: Start & Mark & { agent: AgentId }, known: Known): boolean =>
  mayWorkAt(agent, account, factsFor(kind, starter, known, {}))

function factsFor(kind: WorkKind, starter: string, known: Known, { modes = false, outside = false }: Pick<Asked, 'modes' | 'outside'>): RuleFacts {
  const at = (place: SourcePlace): RulePlace => (NEEDS_RUNNER.has(kind) ? placeNow(place, known, modes, outside) : { ...place, state: place.buildState ?? place.state })
  const fits = (place: SourcePlace) => {
    if (!place.audience || place.audience.kind === 'person') return true
    const computer = known.computers.find(one => one.id === place.machine)
    return !!computer && !sharedRuns.sharedWorkBlock(computer, { kind, addresses: known.sharedAddresses === true, source: sharedRuns.sharedSource(place) })
  }
  return {
    starter,
    computers: known.computers,
    home: defaultComputer(known.settings),
    places: known.places.filter(fits).map(at),
    ...(known.named && { named: known.named.filter(fits).map(at) }),
    ...(known.order && known.orderOf === starter && { order: known.order, rests: known.rests ?? new Map<string, string>() }),
  }
}

function refusingShared(asked: Asked, known: Known) {
  const machine = asked.pick?.machine ?? asked.machine
  const computer = known.computers.find(one => one.id === machine && mayUse(one, asked.starter))
  if (!computer?.audience || computer.audience.kind === 'person') return null
  const places = known.places.filter(place => place.machine === machine && (!asked.pick?.source || [place.source, place.own].includes(asked.pick.source)) && (!asked.pick?.agent || place.agent === asked.pick.agent))
  const checks = { ...(asked.online !== undefined && { online: asked.online }), ...(asked.install !== undefined && { install: asked.install }) }
  const question = { kind: asked.kind, addresses: known.sharedAddresses === true, ...(asked.action && { action: asked.action }), ...checks }
  if (!places.length) return sharedRuns.sharedWorkBlock(computer, question)
  const blocked = places.map(place => sharedRuns.sharedWorkBlock(computer, { ...question, source: sharedRuns.sharedSource(place) }))
  return blocked.some(one => !one) ? null : blocked[0] ?? null
}

export const NOT_YOUR_SOURCE = 'This would use somebody else’s computer or AI account. Choose one of your own, then send it again.'
const accountAt = (place: SourcePlace | undefined): string | null => (place?.hub === undefined ? place?.own.split('/')[0] ?? null : place.own)

const REFUSED: Record<Exclude<Refusal, 'machine_unknown' | 'cannot_start' | 'only_its_own_account' | 'needs_claude' | 'agent_not_for_builds' | 'account_not_lent'>, string> = {
  agent_unknown: AGENT_UNKNOWN.error,
  not_your_source: NOT_YOUR_SOURCE,
  source_unknown: 'That account isn’t on any of your computers now. Choose another one, then send it again.',
  personal_plan: computerCredential.PERSONAL_PLAN.error,
}

function notThere({ kind, pick, machine, starter }: Asked, { computers, blocked }: Known): string {
  const computer = computers.find(c => c.id === (pick?.machine ?? machine) && mayUse(c, starter))
  if (!computer) return 'That computer isn’t one of your computers now. Choose another one.'
  if (!pick?.agent) return 'That computer can’t use this account. Choose another computer, then send it again.'
  if (computer.state === 'offline') return `“${computer.name}” is offline. Wake it up, or choose another computer. If it’s on already, start Legan again there.`
  if (computer.state === 'paused') return `“${computer.name}” is paused. Resume it in ${computersPage(kind)}, or choose another computer.`
  const agent = nameOf(pick.agent)
  const signingInHelps = can(pick.agent, USES[kind] ?? 'documents') && !blocked.has(`${computer.id}/${pick.agent}`)
  if (signingInHelps && computer.signedOut?.includes(pick.agent)) return `${agent} isn’t signed in on “${computer.name}”. Run ${LOGIN} ${pick.agent} there, or choose another computer or another agent.`
  return `${agent} isn’t ready on “${computer.name}”. Choose another computer or another agent.`
}

type Visible = Known & { ownComputers: Known['computers']; starter: string }

function visibleTo(kind: WorkKind, starter: string, given: Known): Visible {
  const visible = visibleFor(kind, starter, given)
  const own = visible.computers.filter(c => mayUse(c, starter))
  const shared = own.some(c => c.owner !== starter)
  const owned = shared ? own.filter(c => c.owner === starter) : own
  const personal = given.forComputers(new Set(owned.map(c => c.id)))
  const places = shared ? visible.places.map(place => place.owner === starter || place.hub !== undefined ? place : {
    ...place, label: nameOf(place.agent), shares: false,
  }) : visible.places
  return { ...visible, places, ownComputers: own, starter, ...personal }
}

const leftAt = ({ left }: Known, source: string | null | undefined) => (source ? left.get(source) : undefined)

const USES: Partial<Record<WorkKind, AgentAbility>> = { ...NEEDS, build: 'builds' }

export const waitsForChoice = (agent: string, kind: WorkKind, outside: Holds | null): boolean =>
  listed(agent)?.byChoice === true && can(agent, USES[kind] ?? 'documents') && (!outside || outside(agent))

function toChoose(kind: WorkKind, outside: boolean, known: Visible, own: Known['computers']): ToChoose | null {
  const ready = factsFor(kind, known.starter, known, { outside }).places.filter(place => place.state === 'ready' && isAgent(place.agent) && own.some(c => c.id === place.machine) && computerCredential.mayUseComputerCredential(place, known.starter, computerCredential.credentialAt(place)))
  return ready[0] && ready.every(({ agent }) => waitsForChoice(agent, kind, outside ? known.holds : null)) ? { agent: ready[0].agent, computer: ready[0].machineName } : null
}

const says = (kind: WorkKind, bound: Bound, { source, waits }: Placed, known: Visible, { outside = false, unsent = false }: { outside?: boolean | undefined; unsent?: boolean } = {}) =>
  waits && saysWaiting(waits, { kind, agent: bound.agent, source, computers: known.ownComputers, left: leftAt(known, source), byItself: !!bound.hubBecause, picked: bound.only !== null, toChoose: () => toChoose(kind, outside, known, known.ownComputers), unsent })

export type Look = Placed & { bound: Bound; picked: PickedAccount | null; model?: string | null; hubEnded: boolean; ended?: { model: string | null; source_reason: 'default_agent' }; waiting: { cause: QueuedCause; text: string } | null }

const CHOOSES_ANEW: ReadonlySet<WorkKind> = new Set(['thread'])

const MOVES: ReadonlySet<SourceReason | null> = new Set(['your_setting', 'default_agent'])

const unpicked = ({ agent, prefer, set, repository, lent }: Bound): Bound => ({ agent, source: null, only: null, prefer: set ? null : prefer, repository, lent })

export function placeAgain(kind: WorkKind, { bound: before, picked_account }: { bound: Bound; picked_account: PickedAccount | null }, starter: string, given: Known, { modes = false, outside = false, label = null, reason = null, model = null }: { modes?: boolean; outside?: boolean; label?: string | null; reason?: SourceReason | null; model?: string | null } = {}): Look {
  const barred = waitsForAgent(before.agent, kind)
  if (barred) return { source: before.source, label, machine: null, lender: null, because: null, waits: { state: 'no_place', computer: null }, bound: before, picked: picked_account, hubEnded: false, waiting: barred }
  const known = visibleTo(kind, starter, given)
  const ended = known.ended(before.source) && CHOOSES_ANEW.has(kind)
  const facts = factsFor(kind, starter, known, { modes, outside })
  const start = ended ? { bound: unpicked(before), picked: null } : { bound: before, picked: picked_account }
  const { ordered, bound, picked, ...now } = placedAgain(kind, start, model, facts, { moves: !NEVER_WAITS.has(kind) && !ended && (!!before.free || MOVES.has(reason)), anew: anewFrom(kind, known, outside) })
  const placed = names(now.source) && now.label === null && now.waits && label !== null ? { ...now, label, waits: { ...now.waits, name: label } } : now
  const settled = { ...bound, source: placed.source, ...(placed.hubBecause && { hubBecause: placed.hubBecause }) }
  const moved = ordered && ![bound, settled].some(one => isDeepStrictEqual(one, before))
  return { ...placed, bound, picked, ...(moved && { model: ordered.model }), hubEnded: known.ended(placed.source), ...(ended && { ended: { model: defaultAgent(known.settings, bound.agent).model, source_reason: 'default_agent' as const } }), waiting: says(kind, bound, placed, known, { outside }) }
}

function refusal(asked: Asked, { refused, waits, source = null, agent: named }: Extract<Decision, { refused: Refusal }>, known: Visible) {
  if (refused === 'agent_not_for_builds') return { reason: refused, text: notForBuilds(named ?? ''), machine: null, account: null }
  const hub = hubRefusal(asked.pick?.source)
  if (hub) return { reason: hub.reason, text: hub.error, machine: null, account: asked.pick?.source ?? null }
  const picked = known.places.filter(p => p.source === asked.pick?.source || p.own === asked.pick?.source)
  const pickedAgent = picked[0]?.agent ?? asked.pick?.agent
  if (refused === 'account_not_lent') return { reason: refused, text: `Legan can’t lend a ${nameOf(named ?? '')} account yet, ${picked[0] ? `so only builds on ${picked[0].machineName} can use this account. Build there, or choose another account.` : 'so choose another account.'}`, machine: null, account: null }
  const textOf = (why: keyof typeof REFUSED | 'machine_unknown' | 'only_its_own_account' | 'needs_claude'): string => {
    if (why === 'only_its_own_account') return `An agent tests only with the ${nameOf(pickedAgent ?? settingFor(asked.kind, known.settings, asked.outside ? known.holds : null, known.ended).agent)} account of the computer that built the attempt. Sign in to it there, then try again.`
    if (why === 'machine_unknown') return notThere(asked, known)
    if (why !== 'needs_claude') return REFUSED[why]
    if (asked.kind === 'test') return `Only ${namesOf('agentTests')} can test an attempt for now.${pickedAgent ? ` ${nameOf(pickedAgent)} can’t yet.` : ''}`
    return onlyWith(namesOf(USES[asked.kind] ?? 'documents'))
  }
  if (refused !== 'cannot_start') return { reason: refused, text: textOf(refused), machine: null, account: isHubKey(asked.pick?.source) ? asked.pick.source : null }
  const own = known.computers.filter(c => mayUse(c, asked.starter))
  const near = own.find(c => c.id === asked.pick?.machine || (!asked.pick?.machine && c.name === waits?.computer))?.id ?? null
  const agent = pickedAgent ?? settingFor(asked.kind, known.settings, asked.outside ? known.holds : null, known.ended).agent
  const usable = picked.length ? picked : known.places.filter(p => p.agent === agent && p.machine === near && !p.custom && !p.guest)
  const account = accountAt(usable.find(p => p.machine === near) ?? usable[0])
  const said = waits && saysWaiting(waits, { kind: asked.kind, agent, source: asked.pick?.source ?? source, computers: own, left: leftAt(known, asked.pick?.source ?? source), toChoose: () => toChoose(asked.kind, asked.outside ?? false, known, own), refused: true })
  const text = said?.text ?? `${nameOf(agent)} can’t start this now.`
  const { repository } = asked
  const holder = waits?.state === 'no_repository' && !asked.pick && !asked.earlier && repository && own.find(c => c.state === 'ready' && c.repositories.includes(repository))
  return holder ? { reason: refused, text, machine: holder.id, account: null } : { reason: refused, text, machine: near, account }
}

const signInAt = (known: Known, source: string | null, machine: string | null, starter: string): string | null =>
  accountAt(known.places.find(place => place.source === source && place.machine === machine && computerCredential.mayUseComputerCredential(place, starter, computerCredential.credentialAt(place))))

export type Choice = Chosen & { waiting: Look['waiting']; account: string | null }

const names = (source: string | null | undefined): boolean => isAddress(source ?? null) || isHubKey(source)

function keepsModel({ pick, earlier }: Asked, known: Known): SourcePick | null {
  if (!pick || pick.model !== undefined) return pick ?? null
  const all = [...known.places, ...known.named ?? []].filter(place => place.source === pick.source || place.own === pick.source)
  const agent = all[0]?.agent
  const knows = all.some(place => knowsModel(place, earlier?.model ?? null) || (!!place.custom && takesModel(place, { model: earlier?.model ?? undefined, named: earlier?.named })))
  if (earlier?.modelChosen && (!agent || agent === earlier.agent) && (!names(earlier.source) || knows)) return { ...pick, model: earlier.model }
  if (names(pick.source)) return { ...pick, model: null }
  const keeps = !agent || (agent === earlier?.agent && !names(earlier.source))
  const model = keeps ? earlier?.model ?? null : defaultAgent(known.settings, agent).model
  return { ...pick, model, ...withUsual(model, false) }
}

const OF_PLACE: ReadonlySet<WaitsFor['state']> = new Set(['no_repository', 'no_place', 'offline', 'paused'])

function waitsAt({ source, waits, bound }: Chosen, { kind, starter, modes = false, outside = false, repository }: Asked & { repository: string }, known: Known): string | null {
  const { places, home } = factsFor(kind, starter, known, { modes, outside })
  const holds = new Set(known.computers.filter(c => mayUse(c, starter) && c.repositories.includes(repository)).map(c => c.id))
  const same = places.filter(p => p.source === source && p.state === waits?.state && p.machineName === waits.computer && holds.has(p.machine) && (bound?.only ?? p.machine) === p.machine)
  return (same.find(p => p.machine === home) ?? same[0])?.machine ?? null
}

function decided(all: Asked, known: Known): Decision {
  const ended = NEVER_WAITS.has(all.kind) && !all.machine && known.ended(all.earlier?.source ?? null)
  const asked = ended ? { ...all, earlier: null } : all
  const setting = settingFor(asked.kind, known.settings, asked.outside ? known.holds : null, source => known.ended(source) || (ended && known.guests(source)))
  const look = (repository: string | null | undefined) => decide({ ...asked, ...(asked.byHand && { pick: keepsModel(asked, known), onlyAccount: asked.pick?.model === undefined }), repository, setting }, { ...factsFor(asked.kind, asked.starter, known, asked), anew: anewFrom(asked.kind, known, asked.outside) })
  const there = look(asked.repository)
  if (asked.kind !== 'factory_chat' || !asked.repository) return there
  if (!('refused' in there) && !there.waits) return { ...there, bound: there.bound && { ...there.bound, repository: null, prefer: there.machine, set: there.machine === there.bound.prefer ? there.bound.set : undefined } }
  const anywhere = look(null)
  if ('refused' in there || 'refused' in anywhere || !anywhere.waits || !there.waits || OF_PLACE.has(there.waits.state)) return anywhere
  const near = waitsAt(there, { ...asked, repository: asked.repository }, known)
  return near && anywhere.bound && !anywhere.bound.prefer ? { ...anywhere, waits: there.waits, bound: { ...anywhere.bound, prefer: near } } : anywhere
}

export function choose(asked: Asked, given: Known): Choice {
  const shared = refusingShared(asked, given)
  if (shared) throw new HttpError(422, shared.reason, shared.text)
  const known = visibleTo(asked.kind, asked.starter, given)
  const decision = decided(asked, known)
  if ('refused' in decision) {
    const { reason, text } = refusal(asked, decision, known)
    throw new HttpError(reason === 'cannot_start' || reason === AGENT_UNKNOWN.reason ? 409 : reason === 'not_your_source' ? 403 : 422, reason, text)
  }
  return { ...decision, account: signInAt(known, decision.source, decision.lender ?? decision.machine, asked.starter), waiting: decision.bound && says(asked.kind, decision.bound, decision, known, { outside: asked.outside }) }
}

export function namesItsOwn({ kind, pick = null, agent = null }: { kind: WorkKind; pick?: SourcePick | null; agent?: Bound['agent'] | null }, settings: unknown, latest: (Pick<Earlier, 'source' | 'agent'> & { bound: Bound | null }) | null = null): boolean {
  if (pick?.source) return names(pick.source)
  const setting = settingFor(kind, settings)
  const usual = [setting.agent, defaultAgent(settings).agent, null]
  const decides = pick ? usualFor<Pick<Earlier, 'source' | 'agent'>>(pick.agent, latest, setting) : latest ? usualFor(agent ?? latest.agent, latest) : usual.includes(agent) ? setting : null
  return names(decides?.source) && !(decides === latest && latest?.bound?.hubBecause)
}

export function orderIn(bound: Bound | null): { order?: ByOrder } {
  const { skipped = [], until, anew, without, unpaid, others } = bound?.byOrder ?? {}
  return skipped.length || anew ? { order: { skipped, ...(until !== undefined && { until }), ...(anew && { anew }), ...(without !== undefined && { without }), ...(unpaid !== undefined && { unpaid }), ...(others && { others }) } } : {}
}

export function nextFor(kind: WorkKind, starter: string, { agent, source, account, model, modelChosen }: Pick<Earlier, 'agent' | 'source' | 'account' | 'model' | 'modelChosen'>, given: Known, modes: boolean): Pick<SourceAnswer, 'next' | 'noneWith'> {
  if (OWN_ACCOUNT_ONLY.has(kind) || given.orderOf !== starter) return {}
  const facts = factsFor(kind, starter, visibleTo(kind, starter, given), { modes })
  const asked = modelChosen ? model ?? undefined : undefined
  const next = nextAfter(agent, { source, account }, facts, { model: asked })
  if (next) return { next }
  return asked !== undefined && !unpaidHas(agent, facts, { model: asked }) && nextAfter(agent, { source, account }, facts) ? { noneWith: modelLabel(asked) } : {}
}

export function answerFor(asked: Asked, given: Known): SourceAnswer {
  const shared = refusingShared(asked, given)
  if (shared) return { chosen: null, waiting: null, refused: { reason: shared.reason, text: shared.text, machine: asked.pick?.machine ?? asked.machine ?? null, account: null } }
  const known = visibleTo(asked.kind, asked.starter, given)
  const decision = decided(asked, known)
  if ('refused' in decision) return { chosen: null, waiting: null, refused: refusal(asked, decision, known) }
  const { agent, source, label, model, machine, reason, because, lender, bound, picked, hubBecause } = decision
  return {
    chosen: { agent, source, label, model, machine, reason, because, account: signInAt(known, source, lender ?? machine, asked.starter), ...(hubBecause && { hubBecause }), ...(bound?.account !== undefined && { hubAccount: bound.account }), ...(isPicked(picked, { source, account: bound?.account }, known) && { pickedAccount: true as const }), ...(bound?.brought && { brought: true as const }), ...(bound?.model !== undefined && { modelChosen: true as const }), ...orderIn(bound) },
    waiting: bound && says(asked.kind, bound, decision, known, { outside: asked.outside, unsent: true }),
    refused: null,
  }
}
