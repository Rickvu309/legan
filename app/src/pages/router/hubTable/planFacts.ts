import type { Computer, Hub, HubPlan, HubPlanBefore, HubPlanBlocked, HubPlanComputer, HubPlanFrom, HubPlanLeftOut, HubReason, HubUse } from '../../../../../shared/index.ts'
import { howItUpdates } from '../../../lib/updates/updates.ts'
import { refusalText } from '../hubFacts.ts'
import { REASON_TEXT } from '../hubRequests.ts'
import { MAC_ASKS, waitsForMac } from '../tailscaleSignIn.ts'
import type { Failed, OnTable } from './tableFacts.ts'
import { ADD, AGAIN, APPROVE, INSTALL, REFUSED, and, shortName } from './words.ts'

type Known = Pick<Computer, 'id' | 'name' | 'status'> & Partial<Pick<Computer, 'os' | 'notTaken' | 'updateCommand'>>

type Standing = Pick<OnTable, 'state' | 'says' | 'why' | 'act' | 'waitsFor' | 'atMac'>

const NOBODY: ReadonlySet<string> = new Set()

const START = 'Start Tailscale'

const NAMED = 3

const LEFT_OUT: Record<HubPlanLeftOut, { says: string; does: string }> = {
  windows: { says: 'Runs Windows', does: 'runs Windows' },
  paused: { says: 'Legan is paused', does: 'is paused' },
  too_old: { says: 'Legan updates first', does: 'needs a newer Legan' },
  other_hub: { says: 'Uses another hub', does: 'uses another hub' },
  teammates_hub: { says: 'Uses a teammate’s hub', does: 'uses a teammate’s hub' },
  removed: { says: 'Left out', does: 'is left out' },
}

const OWN_BLOCKED: Record<Exclude<HubPlanBlocked, keyof typeof REFUSED>, { says: string; why: (name: string, hub: string) => string; act: string | null }> = {
  tailscale_stopped: { says: 'Tailscale is off', why: name => `Tailscale is off on ${name}. Start it, and ${name} joins automatically.`, act: START },
  tailscale_unreadable: { says: 'Can’t read Tailscale', why: name => `Legan can’t read Tailscale on ${name}. Check there that Tailscale is open and isn’t waiting for an answer.`, act: AGAIN },
  paused: { says: 'Paused', why: name => `Legan is paused on ${name}. Resume it, and ${name} switches on its own.`, act: null },
  two_networks: { says: 'Other Tailscale network', why: (name, hub) => `${name} and ${hub} are in different Tailscale networks. Sign in to both with the same Tailscale account, and ${name} joins automatically.`, act: AGAIN },
}

const isMacAsking = (reason: HubPlanBlocked | HubPlan['hub']['reason'], os: string | undefined): boolean => reason === 'tailscale_unreadable' && waitsForMac('unreadable', os)

const isOwn = (reason: HubPlanBlocked): reason is keyof typeof OWN_BLOCKED => reason in OWN_BLOCKED

function leftOutWhy(reason: HubPlanLeftOut, { id, name, ...computer }: Known, uses: readonly HubUse[]): string {
  switch (reason) {
    case 'windows': return 'Runs Windows. Legan can’t send its work through a hub yet.'
    case 'paused': return `Legan is paused on ${name}. Resume it, and ${name} joins automatically.`
    case 'too_old': return `Legan on ${name} needs an update. ${howItUpdates('joins_hub', computer)}`
    case 'other_hub': return `${name} uses another of your hubs. This hub would replace it.`
    case 'teammates_hub': return `${name} uses ${uses.find(({ machine }) => machine === id)?.name ?? 'a teammate'}’s hub. This hub would replace it.`
    case 'removed': return LEFT(name)
  }
}

export const LEFT = (name: string): string => `You left ${name} out of this hub, so Legan won’t add it on its own.`

const TAKES: Partial<Record<HubPlanLeftOut, string>> = { other_hub: 'Use this hub', teammates_hub: 'Use this hub', removed: ADD }

const COMES: ReadonlySet<HubPlanLeftOut> = new Set(['paused', 'too_old'])

export type InMove = { from: string; step: 'before' | 'over' | 'back' }

function changingOver({ name, status }: Known, hub: { name: string; on: boolean }, { from, step }: InMove): Standing {
  const waits = (text: string, why: string): Standing => ({ state: 'waits', says: { tone: 'neutral', text }, why, act: null })
  if (step === 'before') return waits('Switches when you move', `${name} switches when you press Move to ${shortName(hub.name)}.`)
  const back = step === 'back'
  if (status !== 'online') return waits(back ? 'Switches back once it’s online' : 'Switches when it’s back', `${name} is offline. It ${back ? 'switches back' : 'switches'} on its own when it’s back.`)
  if (!hub.on) return waits(back ? 'Switches back when the hub is on' : 'Switches when the hub is on', `${name} ${back ? 'switches back' : 'switches'} on its own when the hub on ${hub.name} is on.`)
  return { state: 'joining', says: { tone: 'pending', text: back ? 'Switching back…' : 'Switching…' }, why: `${name} ${back ? 'switches back' : 'switches'} on its own. ${from} stays its hub until then.`, act: null }
}

const ON_ITS_OWN = (name: string): Standing => ({ state: 'waits', says: { tone: 'neutral', text: 'Offline' }, why: `${name} is offline. When it’s back, approve it in Tailscale, and it joins automatically.`, act: null, waitsFor: 'approval' })

export function standingIn({ state, reason }: HubPlanComputer, computer: Known, hub: { name: string; on: boolean }, uses: readonly HubUse[] = [], move: InMove | null = null): Standing {
  const { name } = computer
  if (move && state === 'joining') return changingOver(computer, hub, move)
  if (move && state === 'blocked' && reason === 'too_old') return { state: 'refused', says: { tone: 'error', text: REFUSED.too_old }, why: leftOutWhy('too_old', computer, uses), act: null }
  if ((state === 'needs_tailscale' || state === 'needs_approval') && computer.status !== 'online') return ON_ITS_OWN(name)
  switch (state) {
    case 'needs_tailscale': return { state: 'asks', says: null, why: `${name} needs Tailscale first. Install it there, and this page continues on its own.`, act: INSTALL }
    case 'needs_approval': return { state: 'asks', says: null, why: `${name} joins automatically after you approve it in Tailscale.`, act: APPROVE }
    case 'joining': return !hub.on ? { state: 'waits', says: { tone: 'neutral', text: 'Waits for the hub' }, why: `${name} joins automatically when the hub on ${hub.name} is on.`, act: null }
      : computer.status === 'online' ? { state: 'joining', says: { tone: 'pending', text: 'Joining…' }, why: 'Checking both computers with Tailscale.', act: null }
        : { state: 'waits', says: { tone: 'neutral', text: 'Joins when it’s back' }, why: `Waiting for ${name} to come back.`, act: null }
    case 'joined': return { state: 'joining', says: { tone: 'pending', text: 'Joining…' }, why: `${name} has joined. Waiting for the hub to say so.`, act: null }
    case 'left_out': {
      const left = reason as HubPlanLeftOut
      const act = TAKES[left] ?? null
      return { state: act ? 'offers' : COMES.has(left) ? 'later' : 'unable', says: { tone: null, text: LEFT_OUT[left]?.says ?? 'Left out' }, why: leftOutWhy(left, computer, uses) ?? `${name} can’t join this hub now.`, act }
    }
    case 'blocked': {
      const blocked = reason as HubPlanBlocked
      if (isMacAsking(blocked, computer.os)) return { state: 'refused', says: { tone: 'pending', text: 'Open Tailscale there' }, why: `Open Tailscale on ${name} and allow what macOS asks. It asks only once. Then this page continues on its own.`, act: AGAIN, atMac: true }
      if (isOwn(blocked)) {
        const { says, why, act } = OWN_BLOCKED[blocked]
        return { state: 'refused', says: { tone: 'error', text: says }, why: why(name, hub.name), act }
      }
      return { state: 'refused', says: { tone: 'error', text: REFUSED[blocked] ?? 'Refused' }, why: refusalText({ by: 'hub', reason: blocked }, name, hub.name), act: AGAIN }
    }
  }
}

export function inMove({ hub, from }: Pick<HubPlan, 'hub' | 'from'>, name: string | undefined): InMove | null {
  return from && hub.machine !== from.machine ? { from: name ?? 'The old hub', step: from.stays ? 'back' : from.go ? 'over' : 'before' } : null
}

const quietly = (text: string, why: string): Standing => ({ state: 'later', says: { tone: null, text }, why, act: null })

function oldHubStanding({ state, stays, go, endedAt }: HubPlanFrom, name: string, status: Known['status']): Standing {
  const says = quietly
  if (stays) return says('Stays a hub of its own', `${name} keeps its hub. You can turn it off on its page.`)
  if (state === 'off') return says('Its hub is off', `The hub on ${name} is off.`)
  if (status !== 'online') return says('Offline', `${name} is offline. It turns off its hub as soon as it’s back.`)
  if (endedAt !== null) return says('Its hub is still on', `The hub on ${name} is still on.`)
  return go ? says('Turns off its hub last', `${name} turns off its hub when nothing uses it any more.`) : says('Your hub now', `${name} stays your hub until you move.`)
}

function newHubStanding({ stays, go, endedAt }: HubPlanFrom, name: string): Standing {
  if (stays || endedAt !== null) return quietly('Your hub now', `${name} is your hub.`)
  return quietly('Your next hub', go ? `Your computers switch to ${name}.` : `${name} becomes your hub when you move.`)
}

export type Beside = { machine: string; standing: (name: string, status: Known['status']) => Standing }

export function besideIn(move: Pick<HubPlan, 'hub' | 'from'> | null | undefined, hub: string): Beside | null {
  const { from } = move ?? {}
  if (!move || !from) return null
  if (move.hub.machine === hub) return { machine: from.machine, standing: (name, status) => oldHubStanding(from, name, status) }
  return from.machine === hub ? { machine: move.hub.machine, standing: name => newHubStanding(from, name) } : null
}

export const isSettled = ({ hub, computers }: HubPlan): boolean => hub.state === 'on' && computers.every(({ state }) => state === 'joined' || state === 'left_out')

export const UNTICKED = 'Has no hub after the move'

export function moversOf(before: HubPlanBefore, computers: readonly Known[], users: ReadonlySet<string>, changed: ReadonlySet<string>): Joiner[] {
  return joinersOf({ ...before, computers: before.computers.filter(({ machine }) => machine !== before.hub.machine && users.has(machine)) }, computers, [], NOBODY).map(joiner => {
    const { id, left, blocked, says } = joiner
    const joins = !changed.has(id)
    const computer = computers.find(one => one.id === id)
    return { ...joiner, left: null, may: true, joins, says: !joins ? UNTICKED : left || blocked || says.startsWith('Needs') ? says : computer?.status === 'online' ? 'Switches automatically' : 'Switches when it’s back' }
  })
}

export function moversLine(movers: readonly Joiner[], from: string): string {
  if (!movers.length) return `No other computer uses the hub on ${from}.`
  const names = (list: readonly Joiner[]) => few(list.map(({ name }) => name))
  const [goes, blocked, out] = [movers.filter(one => one.joins), movers.filter(one => one.joins && one.blocked), movers.filter(one => !one.joins)]
  return [
    goes.length ? `${names(goes)} ${goes.length === 1 ? 'switches' : 'switch'} with it.` : 'No other computer switches with it.',
    blocked.length > 2 ? `${blocked.length} of them can’t yet, each for its own reason.` : blocked.map(one => `${shortName(one.name)} can’t yet, because ${one.blocked}.`).join(' '),
    out.length ? `${names(out)} ${out.length === 1 ? 'has' : 'have'} no hub after the move.` : '',
  ].filter(Boolean).join(' ')
}

export type Joiner = { id: string; name: string; joins: boolean; may: boolean; left: HubPlanLeftOut | null; blocked: string | null; says: string }

const JOINS: Record<Exclude<HubPlanComputer['state'], 'left_out' | 'blocked'>, [here: string, away: string]> = {
  needs_tailscale: ['Needs Tailscale first', 'Needs Tailscale first, when it’s back'], needs_approval: ['Needs your approval in Tailscale', 'Needs your approval in Tailscale, when it’s back'],
  joining: ['Joins automatically', 'Joins when it’s back'], joined: ['Uses it already', 'Uses it already'],
}

const BLOCKED: Partial<Record<HubPlanBlocked, string>> = { tailscale_stopped: 'Tailscale is off there', tailscale_unreadable: 'Legan can’t read its Tailscale', two_networks: 'it’s in another Tailscale network', paused: 'Legan is paused there', too_old: 'Legan there needs an update' }

export function joinersOf(before: HubPlanBefore, computers: readonly Known[], uses: readonly HubUse[], changed: ReadonlySet<string>): Joiner[] {
  const hub = { name: computers.find(({ id }) => id === before.hub.machine)?.name ?? 'the hub', on: true }
  return before.computers.flatMap((entry): Joiner[] => {
    const computer = computers.find(({ id }) => id === entry.machine)
    if (!computer) return []
    const { id, name, os, status } = computer
    const { state, reason } = entry
    if (reason === 'removed') return [{ id, name, left: null, blocked: null, may: true, joins: changed.has(id), says: 'You left it out before' }]
    const says = state === 'left_out' || state === 'blocked' ? standingIn(entry, computer, hub, uses).why : JOINS[state][status === 'online' ? 0 : 1]
    const left = state === 'left_out' ? reason as HubPlanLeftOut : null
    const blocked = state !== 'blocked' ? null : isMacAsking(reason as HubPlanBlocked, os) ? 'Tailscale must be opened there first' : BLOCKED[reason as HubPlanBlocked] ?? 'the hub refuses it'
    const may = !left && state !== 'joined'
    return [{ id, name, left, blocked, may, joins: !left && !(may && changed.has(id)), says }]
  })
}

const idsWhere = (joiners: readonly Joiner[], fits: (joiner: Joiner) => boolean): string[] => joiners.filter(fits).map(({ id }) => id)

export const listFrom = (joiners: readonly Joiner[]): { computers: string[]; leftOut: string[] } =>
  ({ computers: idsWhere(joiners, ({ joins, left }) => joins || !!left), leftOut: idsWhere(joiners, ({ joins, may }) => may && !joins) })

const few = (names: readonly string[]): string => names.length > NAMED ? `${names.length} computers` : and(names)

export function joinersLine(joiners: readonly Joiner[]): string {
  if (!joiners.length) return 'You have no other computer yet. One that you add later can join then.'
  const names = (list: readonly Joiner[]) => list.map(({ name }) => name)
  const [joins, blocked] = [names(joiners.filter(one => one.joins && !one.blocked)), joiners.filter(one => one.joins && one.blocked)]
  const [mine, left] = [names(joiners.filter(one => one.may && !one.joins)), joiners.filter(one => one.left)]
  const reasons = left.map(({ name, left: reason }) => `${shortName(name)} ${LEFT_OUT[reason!]?.does ?? 'can’t join now'}`)
  return [
    joins.length ? `${few(joins)} will use it.` : 'No other computer will use it yet.',
    blocked.length > 2 ? `${blocked.length} more can’t join yet, each for its own reason.` : blocked.map(one => `${shortName(one.name)} can’t join yet, because ${one.blocked}.`).join(' '),
    left.length > 2 ? `${left.length} others stay out, each for its own reason.` : left.length ? `${reasons.join(' and ')}, so ${left.length === 1 ? 'it stays' : 'they stay'} out for now.` : '',
    mine.length ? `You left out ${few(mine)}.` : '',
  ].filter(Boolean).join(' ')
}

export function wayIn(plan: HubPlan | undefined, machine: string, usesAnother = false): 'add' | 'again' | 'use' {
  const entry = plan?.computers.find(one => one.machine === machine)
  if (!plan || (usesAnother && (!entry || entry.state === 'left_out'))) return 'use'
  if (!entry || entry.reason === 'removed') return 'add'
  return entry.state === 'left_out' ? 'use' : 'again'
}

export function isLeftOut(hub: Pick<Hub, 'leftOut'> | undefined, plan: HubPlan | undefined, machine: string): boolean {
  const entry = plan?.computers.find(one => one.machine === machine)
  return entry ? entry.reason === 'removed' : !!hub?.leftOut?.includes(machine)
}

export type Failure = { text: string; old: boolean; left: boolean }

export const failuresNow = (failed: Readonly<Record<string, Failure>>, isLeft: (machine: string) => boolean): Failed =>
  Object.fromEntries(Object.entries(failed).filter(([machine, { left }]) => left === isLeft(machine)).map(([machine, { text, old }]) => [machine, { text, old }]))

export const canLeave = (plan: HubPlan | undefined, machine: string): boolean => {
  const { state, reason } = plan?.computers.find(one => one.machine === machine) ?? {}
  return !!state && state !== 'joined' && (state !== 'left_out' || COMES.has(reason as HubPlanLeftOut))
}

export const reasonOf = ({ reason }: HubPlan['hub']): HubReason | null => reason && reason in REASON_TEXT ? reason as HubReason : null

export type FirstStep = { by: 'tailscale' | 'command' | 'open_computer' | 'press' | 'waits'; title: string; says: string; act: string | null; problem: boolean }

const THEN_ON = 'the hub turns on'

const WAKE = 'Wake it up, or start Legan there'

const NOT_READY = 'The hub isn’t ready yet'

const NO_PRESS: ReadonlySet<HubPlan['hub']['reason']> = new Set(['earlier_ending', 'not_open', 'windows'])

function whyBlocked(reason: HubPlan['hub']['reason'], name: string, os: string | undefined): FirstStep {
  const says = (title: string, text: string, more: Partial<FirstStep> = {}): FirstStep => ({ by: 'press', title, says: text, act: AGAIN, problem: true, ...more })
  if (isMacAsking(reason, os)) return says(`Open Tailscale on ${name}`, `${MAC_ASKS} Then this page continues on its own.`, { by: 'tailscale', act: null, problem: false })
  switch (reason) {
    case 'paused': return says(`Legan is paused on ${name}`, `Resume it, and ${THEN_ON}.`, { by: 'open_computer', act: `Open ${name}`, problem: false })
    case 'too_old': return says(`Run this on ${name}`, 'Legan there needs an update to turn on the hub from here.', { by: 'command', act: null, problem: false })
    case 'blocks_incoming': return says(`Tailscale on ${name} blocks incoming connections`, `Allow them in Tailscale there, and ${THEN_ON}.`, { by: 'waits', act: null })
    case 'tailscale_stopped': return says(`Start Tailscale on ${name}`, `It’s installed, but it’s off. Start it there, and ${THEN_ON}.`, { by: 'tailscale', act: null, problem: false })
    case 'tailscale_unreadable': return says(`Legan can’t read Tailscale on ${name}`, `Check on ${name} that Tailscale is open and isn’t waiting for an answer.`, { by: 'tailscale' })
    default: return says(NOT_READY, (REASON_TEXT[reason as HubReason] ?? REASON_TEXT.failed)(name, 'hub_on'), NO_PRESS.has(reason) ? { by: 'waits', act: null } : {})
  }
}

export function firstStepOf({ state, reason }: HubPlan['hub'], name: string, online: boolean, os?: string): FirstStep {
  const step = (title: string, says: string, more: Partial<FirstStep> = {}): FirstStep => ({ by: 'waits', title, says, act: null, problem: false, ...more })
  switch (state) {
    case 'needs_tailscale': return step(`Install Tailscale on ${name}`, online ? 'This page continues once it’s installed.' : `${name} is offline. ${WAKE}, then install it there.`, { by: 'tailscale' })
    case 'needs_approval': return step(`Sign ${name} in to Tailscale`, online ? `Do it on ${name} itself. This page continues on its own.` : `${name} is offline. ${WAKE}, and this page continues on its own.`, { by: 'tailscale' })
    case 'turning_on': return online ? step('Turning on the hub', 'This takes a moment. You can stay on this page.') : step(`Waiting for ${name}`, `It’s offline. ${WAKE}, and ${THEN_ON}.`)
    case 'on': return step('The hub is on', 'This page opens it in a moment.')
    case 'off': return step('Turn on the hub', `The hub on ${name} was turned off, so the setup has stopped. Your other computers join when it’s on again.`, { by: 'press', act: 'Turn on' })
    case 'blocked': return whyBlocked(reason, name, os)
  }
}

export function othersLine({ computers }: HubPlan, known: readonly Known[]): string {
  const inState = (...states: HubPlanComputer['state'][]) => computers.filter(({ state }) => states.includes(state)).flatMap(({ machine }) => known.find(({ id }) => id === machine)?.name ?? [])
  const [asks, goes] = [inState('needs_approval', 'needs_tailscale', 'blocked'), inState('joining', 'joined')]
  if (!asks.length && !goes.length) return 'You can add them once the hub is on.'
  return [
    goes.length ? `${few(goes)} ${goes.length === 1 ? 'joins automatically' : 'join automatically'}.` : '',
    asks.length ? `${few(asks)} ${asks.length === 1 ? 'needs' : 'need'} you after that.` : '',
  ].filter(Boolean).join(' ')
}

export const isStopped = (plan: HubPlan | null | undefined, on: boolean): boolean => on && plan?.hub.state === 'off'

export function hubText(plan: HubPlan | undefined, name: string, online = true, os?: string): { problem: string | null; text: string | null; goesOn: boolean } {
  const { state, reason } = plan?.hub ?? {}
  if (plan && !online && firstStepOf(plan.hub, name, online).by === 'tailscale') return { problem: null, text: `Waiting for ${name}. It’s offline. ${WAKE}, and the setup goes on.`, goesOn: true }
  if (state === 'blocked') {
    const { title, says, by } = whyBlocked(reason!, name, os)
    return { problem: title === NOT_READY ? says : `${title}. ${says}`, text: null, goesOn: by === 'open_computer' || by === 'waits' }
  }
  const { title, says } = plan ? firstStepOf(plan.hub, name, online) : { title: '', says: '' }
  if (state === 'turning_on' && !online) return { problem: null, text: `${title}. ${says}`, goesOn: true }
  return { problem: null, goesOn: false, text: state === 'off' ? says : null }
}
