import type { AgentId, AgentRun, AgentSession, AiKind, Computer, HeldAccount, Hub, HubAsk, HubPlan, HubPlanComputer, HubPlanFrom, HubPlanMissing } from '../../../../../shared/index.ts'
import type { Account } from '../../../lib/accounts/accounts.ts'
import { AGENTS } from '../../../lib/agent/computer.ts'
import { WORK_ROWS } from '../../../lib/defaultAgent/workRows.ts'
import type { AppState } from '../../../lib/store.ts'
import { leganCommand } from '../../../lib/agent/fixes.ts'
import { REASON_TEXT, teammatesUnknown } from '../hubRequests.ts'
import { jobTitle } from '../jobs.ts'
import { and, shortName } from './tableFacts.ts'

export type MovePlan = HubPlan & { from: HubPlanFrom }

export type MoveStep = 'accounts' | 'moving' | 'back' | 'ended'

export type Place = Pick<Computer, 'id' | 'name' | 'status'>

export type Uses = { teammates: Teammate[] | null; devices: string[] | null }

export type Teammate = { id: string; name: string | null }

const MOST_NAMED = 3
const NOBODY: ReadonlySet<string> = new Set()

export const NOTHING_TO_DO = 'You don’t have to do anything.'
export const COSTS = 'What can cost money'
export const LEAVE_OUT = 'Leave it out'
export const KEYS_STAY = (to: string): string => `Your keys and sign-ins don’t move, and Legan never sees them. You add them again on ${shortName(to)}.`

export const isMove = (plan: HubPlan | null | undefined): plan is MovePlan => !!plan?.from

export const moveStepOf = ({ from: { endedAt, stays, go } }: MovePlan): MoveStep => endedAt !== null ? 'ended' : stays ? 'back' : go ? 'moving' : 'accounts'

export type Old = { name: string; runs: boolean; away: boolean; says: string }

export function oldHub({ state }: Pick<HubPlanFrom, 'state'>, computer: Pick<Place, 'name' | 'status'> | undefined): Old {
  const name = shortName(computer?.name ?? 'the old hub')
  if (computer?.status !== 'online') return { name, runs: false, away: !!computer, says: computer ? `${name} is offline.` : 'The old hub’s computer was removed.' }
  if (state === 'off' || state === 'waits') return { name, runs: false, away: false, says: `The hub on ${name} is off.` }
  return { name, runs: true, away: false, says: `${name} is still your hub.` }
}

export const teammatesOf = (hub: Pick<Hub, 'guests'> | undefined): Teammate[] => (hub?.guests ?? []).filter(({ removed }) => !removed).map(({ id, name }) => ({ id, name }))

export const usesOf = (hub: Pick<Hub, 'guests' | 'allowed'> | undefined): Uses =>
  hub ? { teammates: hub.guests ? teammatesOf(hub) : null, devices: hub.allowed?.map(({ name }) => name) ?? null } : { teammates: [], devices: [] }

const list = (texts: readonly string[]): string => new Intl.ListFormat('en-GB').format(texts)

const some = (names: readonly string[], many: string): string => names.length > MOST_NAMED ? `${names.length} ${many}` : and(names)

function whoOf(teammates: readonly Teammate[]): string {
  const named = teammates.flatMap(({ name }) => name ?? [])
  const unnamed = teammates.length - named.length
  return list([...named.map(shortName), ...(unnamed ? [`${unnamed === 1 ? 'a teammate' : `${unnamed} teammates`} without a readable name`] : [])])
}

const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

export type CodeText = { text: string; one: boolean }

export function codesText(teammates: readonly Teammate[], to: string, old: Old | null): string | null {
  if (!teammates.length) return null
  const who = sentence(whoOf(teammates))
  const one = teammates.length === 1
  const needs = one ? 'needs a new code' : 'need a new code each'
  const now = !old ? '' : old.runs ? ` ${one ? 'uses' : 'use'} ${old.name} and` : ` can’t use a hub now and`
  return `${who}${now} ${needs} for ${shortName(to)}.`
}

export const unknownText = (teammates: Uses['teammates'], old: string, to: string): string | null =>
  teammates ? null : `${teammatesUnknown(old)} Each of them needs a new code for ${shortName(to)}.`

export function devicesText(devices: readonly string[] | null, old: string, to: string, loses = false): string | null {
  if (devices?.length === 0) return null
  const allow = `run ${leganCommand('hub allow')} with its name in Terminal on ${shortName(to)}`
  if (!devices) return `If you allowed a device of your own on ${old} with a command, its key works only there. For a new key, ${allow}.`
  const one = devices.length === 1
  const names = list(devices)
  const key = one ? 'its key works' : 'their keys work'
  return `${loses ? `${names} will have no hub, because ${key} only on ${old}.` : `${names} can use ${old} with a key of ${one ? 'its' : 'their'} own, and ${key} only there.`} For a new key${one ? '' : ' for each'}, ${allow}.`
}

export type Pay = { pair: string; to: string; also?: string[] }

const isCost = ({ reason }: HubPlanMissing): boolean => reason === 'costs'
const isAbsent = ({ reason, kind }: HubPlanMissing): boolean => reason === 'absent' && kind === 'account'

export const spareFor = (own: readonly HeldAccount[], ownKeys: ReadonlySet<string>, accounts: HubPlanFrom['accounts'], agent: string | null): Had['offers'] => {
  const paired = new Set(Object.values(accounts).map(({ to }) => to))
  return own.filter(one => ownKeys.has(one.id) && one.agent === agent && one.state !== 'off' && !paired.has(one.id)).map(one => ({ id: one.id, name: one.name, costs: one.kind !== 'local' }))
}

const offerOf = ({ agent, pair, ...one }: HubPlanMissing, spare: ReadonlySet<string>): KeepsAct[] => pair !== null && spare.has(agent) ? [{ does: 'offer', pair, agent, name: labelOf({ agent, pair, ...one }), label: 'Use one that’s there' }] : []

export type Deciding = { waits: boolean; others: ReadonlySet<string>; work?: readonly AiKind[]; byItself?: boolean }

const eitherOf = new Intl.ListFormat('en-GB', { type: 'disjunction' })

function sayingNo(agent: AgentId, names: readonly string[], here: string, { waits, others, work = [] }: Deciding): string {
  const remove = `remove ${and(names)} from the hub on ${here}.`
  const kinds = WORK_ROWS.flatMap(({ kind, label }) => work.includes(kind) ? [`“${label}”`] : [])
  const choose = [
    `choose another account for ${kinds.length ? and(kinds) : 'every kind of work'}${waits ? ', and send again what already waits' : ''}.`,
    ...(others.has(agent) ? [] : [`Or ${remove}`]), `Legan asks again only when work like this needs ${eitherOf.format(names)}.`,
  ].join(' ')
  return `${waits ? 'New work like this waits until you decide. ' : ''}If you don’t want the cost, ${others.size ? choose : remove}`
}

export const otherAccounts = (accounts: readonly Pick<Account, 'agent' | 'offered' | 'canPick' | 'hub'>[], ...going: string[]): ReadonlySet<string> =>
  new Set(accounts.flatMap(({ agent, offered, canPick, hub }) => offered && canPick && (!hub || hub.guest || (!going.includes(hub.machine) && hub.state === 'answers')) ? [agent] : []))

const costing = ({ to, also = [] }: Pick<HubPlanMissing, 'to' | 'also'>): string[] => to ? [to, ...also].map(({ label }) => `“${shortName(label)}”`) : []

export function costsOf(missing: readonly HubPlanMissing[], to: string, spare: ReadonlySet<string> = NOBODY, deciding: Deciding = { waits: false, others: NOBODY }): Keeps[] {
  const here = shortName(to)
  return missing.flatMap((one): Keeps[] => {
    const { reason, agent, account, label, pair, to: other } = one
    if (reason !== 'costs' || !other) return []
    const about = { id: `costs:${pair ?? agent}:${other.account}`, asks: true }
    if (account === null) {
      const names = costing(one)
      const several = names.length > 1
      return [{
        ...about, says: `${AGENTS[agent].label} can use ${and(names)} on ${here}`,
        under: `${several ? 'They cost' : `${and(names)} costs`} money for each use. ${deciding.byItself ? 'This is for work that Legan sends to the hub by itself, also when you choose only the program or the computer for it.' : 'This is for work that names no account, also when Legan sends it to the hub by itself.'} ${sayingNo(agent, names, here, deciding)}`,
        acts: pair === null ? [] : [{ does: 'pay', pair, to: other.account, ...(one.also?.length && { also: one.also.map(more => more.account) }), label: several ? 'Use them' : `Use ${shortName(other.label)}` }, ...(deciding.others.size ? [{ does: 'choose' as const, label: 'Choose another account' }] : [])],
      }]
    }
    const name = shortName(other.label)
    return [{
      ...about, says: `${label ? `Work that used “${shortName(label)}”` : AGENTS[agent].label} can use “${name}” on ${here}`, under: `“${name}” costs money for each use.`,
      acts: pair === null ? [] : [{ does: 'pay', pair, to: other.account, label: `Use ${name}` }, ...offerOf(one, spare), { does: 'add' as const, pair, name: labelOf(one), way: 'local' as const, label: 'Add a model' }],
    }]
  })
}

export type HadAct = { does: 'sign_in'; agent: AgentId; label: string } | { does: 'add'; way: 'key' | 'local'; label: string }

export type Had = {
  id: string
  name: string
  kind: HeldAccount['kind']
  state: 'here' | 'missing' | 'off'
  says: string
  needs: string | null
  act: HadAct | null
  offers: { id: string; name: string; costs: boolean }[]
}

type HadAsk = { old: readonly HeldAccount[]; own: readonly HeldAccount[]; oldKeys: ReadonlySet<string>; ownKeys: ReadonlySet<string>; from: Pick<HubPlanFrom, 'accounts' | 'missing'>; oldName: string; to: string }

function needText(missing: readonly HubPlanMissing[], one = true): string | null {
  const by = new Set(missing.flatMap(entry => entry.by))
  const it = one ? 'it' : 'them'
  const texts = [by.has('setting') && `work is set to ${it}`, by.has('order') && `${one ? 'it’s' : 'they’re'} in your order of accounts`, by.has('waiting') && `work waits for ${it}`].filter(text => text !== false)
  return texts.length ? `${sentence(list(texts))}.` : null
}

export function hadOf({ old, own, oldKeys, ownKeys, from: { accounts, missing }, oldName, to }: HadAsk): Had[] {
  const [there, here] = [shortName(oldName), shortName(to)]
  return old.map((account): Had => {
    const { id, name, kind, agent, source } = account
    const about = { id, name, kind, needs: null, act: null, offers: [] }
    if (oldKeys.has(id)) {
      const pair = Object.hasOwn(accounts, id) ? own.find(one => one.id === accounts[id]!.to) : undefined
      const needs = needText(missing.filter(one => isAbsent(one) && one.account === id))
      if (pair && missing.some(one => isCost(one) && one.account === id)) return { ...about, state: 'missing', says: `“${pair.name}” on ${here} costs money for each use. It waits for your yes` }
      if (pair && pair.state !== 'off' && !needs) return { ...about, state: 'here', says: `Uses “${pair.name}” on ${here}` }
      if (account.state === 'off' && !needs) return { ...about, state: 'off', says: `Turned off on ${there}` }
      const way = kind === 'local' ? 'local' as const : 'key' as const
      return { ...about, state: 'missing', needs, says: pair ? `“${pair.name}” on ${here} ${pair.state === 'off' ? 'is turned off' : 'can’t do the same work'}` : `Not on ${here} yet`, act: { does: 'add', way, label: way === 'key' ? 'Add key' : 'Add model' }, offers: spareFor(own, ownKeys, accounts, agent) }
    }
    const works = (one: HeldAccount) => one.state === 'ready' || one.state === 'limit' || one.state === 'unknown' || one.state === 'paused'
    const same = source === null ? undefined : own.find(one => one.source === source)
    if (same && works(same)) return { ...about, state: 'here', says: kind === 'subscription' ? `Signed in on ${here} too` : `Works on ${here} too` }
    if (account.state === 'disconnected') return { ...about, state: 'off', says: `Disconnected on ${there}` }
    const needs = needText(missing.filter(one => one.kind === 'subscription' && one.agent === agent && (one.account === null || one.account === id || one.account === source)))
    if (kind !== 'subscription' || agent === null) return { ...about, state: 'missing', needs, says: `Set in ${agent ? AGENTS[agent as AgentId].label : 'a program'} on ${there}. Set it there on ${here} too` }
    const other = own.some(one => one.agent === agent && one.kind === 'subscription' && !ownKeys.has(one.id) && works(one))
    if (other) return { ...about, state: 'missing', needs, says: `${here} is signed in with another account` }
    return { ...about, state: 'missing', needs, says: same ? `The sign-in on ${here} doesn’t work now` : `Not signed in on ${here}`, act: { does: 'sign_in', agent: agent as AgentId, label: same ? 'Sign in again' : 'Sign in' } }
  })
}

export function hadCount(had: readonly Had[], to: string): string | null {
  const counted = had.filter(({ state }) => state !== 'off')
  return counted.length ? `${counted.filter(({ state }) => state === 'here').length} of ${counted.length} on ${shortName(to)}` : null
}

const labelOf = ({ kind, agent, label }: HubPlanMissing): string => shortName(label ?? (kind === 'subscription' ? AGENTS[agent].planSignIn?.label.replace(/ account$/, '') ?? AGENTS[agent].label : `an account for ${AGENTS[agent].label}`))

export const labelsOf = (missing: readonly HubPlanMissing[]): string[] => [...new Set(missing.map(labelOf))]

const namesOf = (costs: readonly HubPlanMissing[]): string[] => [...new Set(costs.flatMap(costing))]

const isOrAre = (names: readonly string[]): string => names.length === 1 ? 'is' : 'are'

export function offerText(offer: { name: string; costs: boolean }, had: Pick<Had, 'name'>, to: string): string[] {
  return [
    `Work that used “${had.name}” then uses “${offer.name}” on ${shortName(to)}.`,
    ...(offer.costs ? [`Your provider charges for “${offer.name}” per use.`] : []),
  ]
}

type PressAsk = { plan: MovePlan; onOld: ReadonlySet<string>; computers: readonly Place[]; had: readonly Had[]; usable: boolean; old: Old; to: string }

export type Press = { lines: string[]; blocked: string | undefined }

const namesIn = (entries: readonly HubPlanComputer[], computers: readonly Pick<Place, 'id' | 'name'>[]): string[] => entries.flatMap(({ machine }) => computers.find(({ id }) => id === machine)?.name ?? [])

const stuckIn = (entries: readonly HubPlanComputer[]): HubPlanComputer[] => entries.filter(({ state }) => state !== 'joining' && state !== 'joined' && state !== 'left_out')

function leftBehind({ plan: { hub, computers: entries }, onOld, computers }: Pick<KeepsAsk, 'plan' | 'onOld' | 'computers'>): string[] {
  const goes = new Set([hub.machine, ...entries.filter(({ state }) => state !== 'left_out').map(({ machine }) => machine)])
  return computers.filter(({ id }) => onOld.has(id) && !goes.has(id)).map(({ name }) => name)
}

export function pressOf({ plan, onOld, computers, had, usable, old, to }: PressAsk): Press {
  const { hub, computers: entries, from: { missing } } = plan
  const here = shortName(to)
  const others = entries.filter(({ machine, state }) => machine !== hub.machine && state !== 'left_out')
  const names = namesIn(others, computers)
  const stuck = namesIn(stuckIn(others), computers)
  const goes = names.filter(name => !stuck.includes(name))
  const out = leftBehind({ plan, onOld, computers })
  const who = names.length ? old.runs ? some(names, 'computers') : list(names) : null
  const one = names.length === 1
  const needed = missing.filter(isAbsent)
  const costs = namesOf(missing.filter(isCost))
  const labels = labelsOf(needed)
  const quiet = had.filter(({ state, needs }) => state === 'missing' && needs === null).map(({ name }) => name)
  const stays = `${who ?? 'Your work'} ${old.runs ? `${who && !one ? 'stay' : 'stays'} on ${old.name}` : `${who && !one ? 'have' : 'has'} no hub`} until you`
  const lines = needed.length
    ? [`Work needs ${and(labels)}, and ${labels.length === 1 ? 'it isn’t' : 'they aren’t'} on ${here}. ${stays} add ${labels.length === 1 ? 'it' : 'them'}.`]
    : costs.length ? [] : [[
      goes.length ? `${some(goes, 'computers')} ${goes.length === 1 ? 'changes' : 'change'} to ${here}.` : stuck.length ? '' : `${here} becomes your hub.`,
      stuck.length ? `${old.runs ? some(stuck, 'computers') : list(stuck)} can’t change yet${old.runs ? `, and ${stuck.length === 1 ? 'uses' : 'use'} ${old.name} until then` : ` and ${stuck.length === 1 ? 'has' : 'have'} no hub until then`}.` : '',
      old.runs ? `${stuck.length ? 'After that' : 'Then'} the hub on ${old.name} turns off.` : old.away ? `When ${old.name} is back, it turns off its hub by itself.` : '',
    ].filter(Boolean).join(' ')]
  if (out.length) lines.push(`${list(out)} ${out.length === 1 ? 'has' : 'have'} no hub after the move.`)
  if (costs.length) lines.push(`Work can use ${and(costs)} on ${here}, and ${costs.length === 1 ? 'that costs' : 'they cost'} money for each use. ${stays} decide.`)
  if (quiet.length) lines.push(`${and(quiet)} ${quiet.length === 1 ? 'isn’t' : 'aren’t'} on ${here}. Nothing in Legan is set to ${quiet.length === 1 ? 'it' : 'them'}.`)
  return { lines, blocked: hub.state !== 'on' ? `The hub on ${here} isn’t on yet.` : usable ? undefined : 'Add an account first.' }
}

export type KeepsAct = { does: 'choose'; label: string } | { does: 'leave_out' | 'help' | 'open'; machine: string; label: string } | { does: 'accounts'; label: string } | { does: 'again'; label: string } | (Pay & { does: 'pay'; label: string }) | { does: 'add'; pair: string; name: string; way: 'key' | 'local'; label: string } | { does: 'offer'; pair: string; name: string; agent: AgentId; label: string } | { does: 'sign_in'; agent: AgentId; label: string } | { does: 'without'; label: string }

export type Keeps = { id: string; says: string; under: string; asks: boolean; acts: KeepsAct[] }

export type Help = (entry: HubPlanComputer, computer: Place) => { why: string; act: string | null }

type Run = Pick<AgentRun, 'id' | 'session' | 'choice' | 'work' | 'state' | 'machine' | 'requestedMachine' | 'queuedCause'>

export type KeepsAsk = { plan: MovePlan; onOld: ReadonlySet<string>; models: ReadonlySet<string>; computers: readonly Place[]; runs: readonly Run[]; sessions: readonly Pick<AgentSession, 'id' | 'title'>[]; old: Old; to: string; help: Help; uses?: Uses; spare?: ReadonlySet<string>; others?: ReadonlySet<string> }

const titlesOf = (jobs: readonly string[], runs: readonly Run[], sessions: readonly Pick<AgentSession, 'id' | 'title'>[]): string[] =>
  jobs.map(id => {
    const run = runs.find(one => one.id === id)
    return run ? jobTitle(run, sessions.find(({ id: session }) => session === run.session)?.title) : 'Untitled job'
  })

function quoted(titles: readonly string[]): string {
  const shown = titles.slice(0, MOST_NAMED).map(title => `“${title}”`)
  const more = titles.length - shown.length
  return list([...shown, ...(more ? [`${more} more ${more === 1 ? 'job' : 'jobs'}`] : [])])
}

function computerKeeps(entry: HubPlanComputer, computer: Place, { to, old, help, plan }: KeepsAsk): Keeps {
  const { machine, state } = entry
  const name = shortName(computer.name)
  const isOwn = machine === plan.hub.machine
  const leaves: KeepsAct[] = isOwn || plan.from.stays ? [] : [{ does: 'leave_out', machine, label: LEAVE_OUT }]
  const target = plan.from.stays ? 'goes back' : 'changes over'
  const without = leaves.length ? ` ${LEAVE_OUT}: then it has no hub.` : ''
  const about = { id: `computer:${machine}`, says: `${name} hasn’t ${plan.from.stays ? 'gone back' : 'changed over'}` }
  if (computer.status !== 'online') return { ...about, under: `${plan.from.stays ? 'It goes back once it’s online.' : 'It changes over when it’s back.'}${without}`, asks: false, acts: leaves }
  if (state === 'joining') return { ...about, under: plan.hub.state === 'on' ? plan.from.missing.some(isCost) ? `It waits until you decide about the cost.${without}` : plan.from.missing.some(isAbsent) && !plan.from.stays ? `It waits for the account that is missing on ${shortName(to)}.${without}` : `It ${target} by itself.${without}` : `It ${target} when the hub on ${shortName(to)} is on.${without}`, asks: false, acts: leaves }
  const { why, act } = help(entry, computer)
  return { ...about, says: `${name} can’t ${plan.from.stays ? 'go back' : 'change over'}`, under: `${why}${old.runs ? ` Until then it uses ${old.name}.` : ''}${without}`, asks: true, acts: [...(entry.reason === 'paused' ? [{ does: 'open' as const, machine, label: `Open ${name}` }] : act ? [{ does: 'help' as const, machine, label: act }] : []), ...leaves] }
}

export const modelsOf = (hub: Pick<Hub, 'accounts'> | undefined): ReadonlySet<string> => new Set(hub?.accounts.flatMap(({ id, kind }) => kind === 'local' ? [id] : []))

function addsFor(one: HubPlanMissing, models: ReadonlySet<string>, spare: ReadonlySet<string>): KeepsAct[] {
  const { pair } = one
  if (pair === null) return []
  const isModel = models.has(pair)
  return [...offerOf(one, spare), { does: 'add', pair, name: labelOf(one), way: isModel ? 'local' : 'key', label: isModel ? 'Add model' : 'Add key' }]
}

function goneOf(missing: readonly HubPlanMissing[], to: string, models: ReadonlySet<string>, spare: ReadonlySet<string>): Keeps[] {
  return missing.filter(isAbsent).map(one => ({
    id: `gone:${one.agent}:${one.account}`, asks: true, says: `${sentence(labelOf(one))} isn’t on ${shortName(to)} any more`, under: needText([one]) ?? '',
    acts: addsFor(one, models, spare),
  }))
}

export function endKeeps({ from: { missing, stays } }: Pick<MovePlan, 'from'>, to: string, models: ReadonlySet<string>, spare: ReadonlySet<string> = NOBODY, others = NOBODY): Keeps[] {
  const here = shortName(to)
  return [...costsOf(missing, to, spare, { waits: true, others }), ...(stays ? goneOf(missing, to, models, spare) : missing.filter(one => !isCost(one)).map((one, at): Keeps => ({
    id: `${one.kind}:${one.agent}:${one.account ?? at}`, asks: true, says: `${sentence(labelOf(one))} isn’t on ${here}`, under: needText([one]) ?? '',
    acts: one.kind === 'subscription' ? [{ does: 'sign_in', agent: one.agent, label: 'Sign in' }] : addsFor(one, models, spare),
  })))]
}

export const setToHub = (state: Pick<AppState, 'computer' | 'settings' | 'conversation'>, machine: string): string[] =>
  WORK_ROWS.flatMap(({ kind, label, shown }) => (shown?.(state) ?? true) && state.computer.routes?.[kind]?.source?.endsWith(`/hub/${machine}`) ? [label] : [])

export function setKeeps(labels: readonly string[], { runs, says }: Pick<Old, 'runs' | 'says'>, name: string): Keeps[] {
  if (runs || !labels.length) return []
  const one = labels.length === 1
  return [{
    id: 'set', asks: true, says: `${and(labels.map(label => `“${label}”`))} ${one ? 'is' : 'are'} still set to the hub on ${shortName(name)}`,
    under: `${says} New work of ${one ? 'this kind' : 'these kinds'} goes to another account once you choose one. A job that already waits has to be sent again, with “Send to another account” if it’s there.`, acts: [{ does: 'choose', label: 'Choose another account' }],
  }]
}

const asksFor = (agent: string) => (one: HubPlanMissing): boolean => isCost(one) && one.account === null && one.agent === agent

export const notOnHub = (missing: readonly HubPlanMissing[], asks: readonly HubAsk[] = []): HubPlanMissing[] => missing.filter(one => !asks.some(({ agent }) => asksFor(agent)(one)))

export const asksOn = (asks: readonly HubAsk[] = [], drawn: readonly HubPlanMissing[], to: string, others: ReadonlySet<string>, ended: readonly HubPlanMissing[] = []): Keeps[] =>
  asks.filter(({ agent }) => !drawn.some(asksFor(agent))).flatMap(({ agent, accounts: [first = null, ...also], work }) => costsOf([{ agent, kind: 'account', reason: 'costs', account: null, label: null, pair: agent, to: first, also, by: ['new'] }], to, NOBODY, { waits: true, others, work, byItself: !ended.some(asksFor(agent)) }))

const notOffText = ({ reason }: Pick<HubPlanFrom, 'reason'>, name: string): string =>
  reason === 'too_old' ? `Legan on ${name} is too old to turn it off from here. Run ${leganCommand('hub off')} in Terminal there.` : (REASON_TEXT[reason ?? 'failed'] ?? REASON_TEXT.failed)(name, 'hub_off')

export function keepsOf(ask: KeepsAsk): Keeps[] {
  const { plan, onOld, models, computers, runs, sessions, old, to, spare = NOBODY, others = NOBODY } = ask
  const { from } = plan
  const here = shortName(to)
  const keeps = costsOf(from.missing, to, spare, { waits: false, others })
  if (keeps.length && !old.runs && !from.stays) keeps[0]!.acts.push({ does: 'without', label: 'Move without it' })
  if (from.stays) keeps.push(...goneOf(from.missing, to, models, spare))
  else for (const kind of ['account', 'subscription'] as const) {
    const missing = from.missing.filter(one => one.kind === kind && !isCost(one))
    if (!missing.length || (kind === 'subscription' && old.runs)) continue
    const labels = labelsOf(missing)
    const it = labels.length === 1 ? 'it' : 'them'
    keeps.push({
      id: kind, asks: true,
      says: `${sentence(and(labels))} ${isOrAre(labels)}n’t on ${here}`,
      under: kind === 'subscription' ? `Work that needs ${it} waits until you sign in on ${here}, or until ${old.name} is back.` : needText(missing, labels.length === 1) ?? '',
      acts: [{ does: 'accounts', label: 'See the accounts' }, ...(old.runs ? [] : [{ does: 'without' as const, label: `Move without ${it}` }])],
    })
  }
  for (const entry of plan.computers) {
    const computer = computers.find(({ id }) => id === entry.machine)
    if (!computer || entry.state === 'joined') continue
    if (entry.state !== 'left_out') keeps.push(computerKeeps(entry, computer, ask))
    else if (entry.reason === 'other_hub' && !from.stays && onOld.has(entry.machine)) {
      const name = shortName(computer.name)
      keeps.push({
        id: `computer:${entry.machine}`, asks: true, says: `${name} ${old.runs ? 'uses' : 'is set to use'} ${old.name} again`,
        under: old.runs ? `You chose that, ${from.state === 'on' ? `so ${old.name} stays on. ${LEAVE_OUT}: then it has no hub.` : `but ${old.name} turns off its hub. Then ${name} has no hub.`}`
          : `You chose that, but ${old.away ? `${old.name} is offline` : `the hub on ${old.name} is off`}, so ${name} has no hub. The move ends when it uses ${here} or you leave it out.`,
        acts: [{ does: 'help', machine: entry.machine, label: `Use ${here}` }, { does: 'leave_out', machine: entry.machine, label: LEAVE_OUT }],
      })
    }
  }
  if (from.jobs.length) {
    const titles = titlesOf(from.jobs, runs, sessions)
    keeps.push({ id: 'jobs', asks: false, says: `${quoted(titles)} still ${titles.length === 1 ? 'runs' : 'run'} through ${old.name}`, under: titles.length === 1 ? 'It ends there first.' : 'They end there first.', acts: [] })
  }
  if (from.teammates > 0) keeps.push({ id: 'teammates', asks: false, says: from.teammates === 1 ? `A job of a teammate still runs through ${old.name}` : `${from.teammates} jobs of teammates still run through ${old.name}`, under: from.teammates === 1 ? 'It ends there first.' : 'They end there first.', acts: [] })
  const sent = old.away ? runs.filter(({ state, machine, requestedMachine, queuedCause }) => state === 'queued' && queuedCause === 'chosen_offline' && (machine ?? requestedMachine) === from.machine).length : 0
  if (sent) keeps.push({ id: 'sent', asks: false, says: `${sent === 1 ? '1 job waits' : `${sent} jobs wait`} for ${old.name} itself`, under: `Send ${sent === 1 ? 'it' : 'them'} to another computer, or wait until ${old.name} is back.`, acts: [] })
  if (from.state === 'blocked') keeps.push({
    id: 'off', asks: true, says: `${old.name} didn’t turn off its hub`, acts: [{ does: 'again', label: 'Try again' }],
    under: notOffText(from, old.name),
  })
  return keeps
}

export const keepsTitle = (step: MoveStep, old: Old, to: string): string => step === 'back' ? `What still has to go back to ${shortName(to)}` : old.runs ? `What still keeps ${old.name} on` : 'What is still open'

export function nothingToDo(plan: MovePlan, keeps: readonly Keeps[], someoneNeedsKey: boolean, hubAsks: boolean): boolean {
  return !hubAsks && !someoneNeedsKey && moveStepOf(plan) !== 'accounts' && !keeps.some(({ asks }) => asks) && (plan.hub.state === 'on' || plan.hub.state === 'turning_on')
}

export type Offers = { now: boolean; stay: boolean }

export const offersOf = (plan: MovePlan, old: Old): Offers => {
  const step = moveStepOf(plan)
  const isOn = old.runs && plan.from.state === 'on'
  return { now: step === 'moving' && isOn, stay: (step === 'accounts' || step === 'moving') && isOn }
}

export type Question = { title: string; lines: string[]; button: string }

type AskOf = Omit<KeepsAsk, 'help' | 'models'>

const waitsForYes = (costs: readonly string[]): string => `Work that can use ${and(costs)} waits until you say yes to the cost.`

export function nowQuestion({ plan, onOld, computers, runs, sessions, old, to, uses: { teammates, devices } = usesOf(undefined) }: AskOf): Question {
  const { hub, computers: entries, from } = plan
  const here = shortName(to)
  const left = leftBehind({ plan, onOld, computers })
  const open = entries.filter(({ state }) => state !== 'joined' && state !== 'left_out')
  const known = (away: boolean) => open.filter(({ machine, state }) => machine !== hub.machine && computers.some(({ id, status }) => id === machine && (away ? status !== 'online' : status === 'online' && state !== 'joining')))
  const [away, stuck, coming] = [namesIn(known(true), computers), namesIn(known(false), computers), namesIn(open.filter(({ machine, state }) => state === 'joining' && computers.some(({ id, status }) => id === machine && status === 'online')), computers)]
  const titles = titlesOf(from.jobs, runs, sessions)
  const [labels, costs] = [labelsOf(from.missing.filter(isAbsent)), namesOf(from.missing.filter(isCost))]
  const lines = [
    coming.length && `${some(coming, 'computers')} ${coming.length === 1 ? 'changes' : 'change'} over first.`,
    titles.length && `${titles.length === 1 ? 'This job ends' : 'These jobs end'}: ${quoted(titles)}.`,
    from.teammates && (from.teammates === 1 ? 'A job of a teammate ends.' : `${from.teammates} jobs of teammates end.`),
    away.length && `${list(away)} ${away.length === 1 ? 'has no hub until it’s back. Then it changes' : 'have no hub until they’re back. Then they change'} to ${here} by ${away.length === 1 ? 'itself' : 'themselves'}.`,
    stuck.length && `${list(stuck)} ${stuck.length === 1 ? 'has no hub until it' : 'have no hub until they'} can change to ${here}.`,
    left.length && `${list(left)} still ${left.length === 1 ? 'uses' : 'use'} ${old.name} and will have no hub.`,
    teammates?.length && `${sentence(whoOf(teammates))} ${teammates.length === 1 ? 'uses' : 'use'} ${old.name} and will have no hub until they have a new code for ${here}.`,
    !teammates && teammatesUnknown(old.name),
    devicesText(devices, old.name, to, true),
    labels.length && `Work that needs ${and(labels)} waits until you add ${labels.length === 1 ? 'it' : 'them'} on ${here}.`,
    costs.length && waitsForYes(costs),
    old.away && `${old.name} is offline, so Legan can’t say if something else uses its hub.`,
  ].filter(line => typeof line === 'string')
  return { title: `Turn off the hub on ${old.name} now?`, lines: lines.length ? lines : ['Nothing uses it any more.'], button: 'Turn off now' }
}

export function withoutQuestion({ from }: Pick<MovePlan, 'from'>, to: string): Question {
  const [labels, costs] = [labelsOf(from.missing.filter(one => !isCost(one))), namesOf(from.missing.filter(isCost))]
  const add = labels.length === 1 ? 'it' : 'them'
  const all = [...labels, ...costs]
  const it = all.length === 1 ? 'it' : 'them'
  const needs = costs.length ? and(labels) : add
  return { title: `Move without ${and(all)}?`, lines: [...(labels.length ? [`Work that needs ${needs} waits until you add ${add} on ${shortName(to)}.`] : []), ...(costs.length ? [waitsForYes(costs)] : [])], button: `Move without ${it}` }
}

export function stayQuestion({ plan: { hub, computers: entries }, computers, old, to }: Pick<KeepsAsk, 'plan' | 'computers' | 'old' | 'to'>): Question {
  const back = namesIn(entries.filter(({ state }) => state === 'joined'), computers)
  const here = shortName(to)
  const label = `Stay on ${old.name}`
  return {
    title: `${label}?`, button: label,
    lines: [
      back.length ? `${some(back, 'computers')} ${back.length === 1 ? 'goes' : 'go'} back to ${old.name}. Jobs that began on ${here} end there first.` : 'No computer has changed over yet.',
      ...(hub.state === 'on' ? [`${here} stays on as a hub of its own. You can turn it off on its page.`] : []),
    ],
  }
}

export type End = { title: string; still: string | null; codes: string | null; unknown: string | null; devices: string | null; keys: { text: string; command: string } | null }

const inShell = (text: string): string => `'${text.replaceAll('\'', '\'\\\'\'')}'`

export function endOf({ plan, onOld, computers, old, to, uses: { teammates, devices }, oldAccounts }: { plan: MovePlan; onOld: ReadonlySet<string>; computers: readonly Place[]; old: Old; to: string; uses: Uses; oldAccounts: Hub['accounts'] }): End {
  const { from, hub, computers: entries } = plan
  const here = shortName(to)
  const users = namesIn(entries.filter(({ machine, state }) => state === 'joined' && machine !== hub.machine), computers)
  const use = users.length ? ` ${some(users, 'computers')} ${users.length === 1 ? 'uses' : 'use'} it.` : ''
  const gone = !computers.some(({ id }) => id === from.machine)
  const offline = !gone && computers.find(({ id }) => id === from.machine)!.status !== 'online'
  const says = gone ? '' : from.reason === 'turned_on_since' ? ` The hub on ${old.name} was turned on again there, or somebody let in a teammate or a device there. So it stays on.`
    : from.state === 'off' ? ` The hub on ${old.name} is off.`
      : offline || from.state === 'waits' ? ` ${old.name} turns off its hub by itself when it’s back.`
        : from.state === 'turning_off' ? ` ${old.name} turns off its hub now.` : ` The hub on ${old.name} is still on.`
  const isStillOn = !gone && !offline && (from.state === 'blocked' || (from.state === 'on' && from.reason !== 'turned_on_since'))
  const keys = oldAccounts.filter(({ kind }) => kind === 'key')
  if (from.stays) return { title: `${here} is your hub again.${use}`, still: null, codes: null, unknown: null, devices: null, keys: null }
  const left = leftBehind({ plan, onOld, computers })
  const isOn = isStillOn || from.reason === 'turned_on_since'
  const others = !left.length ? '' : isOn ? ` ${list(left)} still ${left.length === 1 ? 'uses' : 'use'} ${old.name}.` : ` ${list(left)} ${left.length === 1 ? 'has' : 'have'} no hub.`
  return {
    title: `${here} is your hub now.${use}${says}${others}`,
    still: isStillOn ? [from.state === 'blocked' && notOffText(from, old.name), from.reason !== 'too_old' && `To turn it off, open its page and choose Turn off the hub in the menu.`].filter(Boolean).join(' ') : null,
    codes: codesText(teammates ?? [], to, null),
    unknown: gone ? null : unknownText(teammates, old.name, to),
    devices: gone ? null : devicesText(devices, old.name, to),
    keys: keys.length && !gone ? {
      text: `${old.name} still has ${keys.length === 1 ? 'its key' : 'its keys'}. To remove ${keys.length === 1 ? 'it' : 'them'}, run this in Terminal there. It works while the hub is off.`,
      command: keys.map(({ label }) => leganCommand(`hub remove ${inShell(label)}`)).join('\n'),
    } : null,
  }
}
