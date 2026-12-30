import type { Computer, HubPlan, HubPlanBefore, HubPlanBlocked, HubPlanComputer, HubPlanLeftOut, HubReason, HubUse } from '../../../../../shared/index.ts'
import { howItUpdates } from '../../../lib/updates/updates.ts'
import { refusalText } from '../hubFacts.ts'
import { REASON_TEXT } from '../hubRequests.ts'
import type { OnTable } from './tableFacts.ts'
import { AGAIN, APPROVE, INSTALL, REFUSED, and, shortName } from './words.ts'

type Known = Pick<Computer, 'id' | 'name' | 'status'> & Partial<Pick<Computer, 'notTaken' | 'updateCommand'>>

type Standing = Pick<OnTable, 'state' | 'says' | 'why' | 'act'>

const START = 'Start Tailscale'

const NAMED = 3

const LEFT_OUT: Record<HubPlanLeftOut, { says: string; does: string }> = {
  windows: { says: 'Runs Windows', does: 'runs Windows' },
  paused: { says: 'Paused', does: 'is paused' },
  too_old: { says: 'Legan is too old', does: 'needs a newer Legan' },
  other_hub: { says: 'Uses another hub', does: 'uses another hub' },
  teammates_hub: { says: 'Uses a teammate’s hub', does: 'uses a teammate’s hub' },
  removed: { says: 'Taken out', does: 'was taken out of this hub' },
}

const OWN_BLOCKED: Record<Exclude<HubPlanBlocked, keyof typeof REFUSED>, { says: string; why: (name: string, hub: string) => string; act: string }> = {
  tailscale_stopped: { says: 'Tailscale is off', why: name => `Tailscale is off on ${name}. Start it, and ${name} joins by itself.`, act: START },
  tailscale_unreadable: { says: 'Can’t read Tailscale', why: name => `Legan can’t read Tailscale on ${name}. Check there that Tailscale is open and asks for nothing.`, act: AGAIN },
  two_networks: { says: 'Other Tailscale network', why: (name, hub) => `${name} and ${hub} are in different Tailscale networks. Sign in to both with the same Tailscale account, and ${name} joins by itself.`, act: AGAIN },
}

const isOwn = (reason: HubPlanBlocked): reason is keyof typeof OWN_BLOCKED => reason in OWN_BLOCKED

function leftOutWhy(reason: HubPlanLeftOut, { id, name, ...computer }: Known, uses: readonly HubUse[]): string {
  switch (reason) {
    case 'windows': return 'Runs Windows. Legan can’t send its work through a hub yet.'
    case 'paused': return `Legan is paused on ${name}. Resume it, and ${name} joins by itself.`
    case 'too_old': return `Legan on ${name} is too old. ${howItUpdates('joins_hub', computer)}`
    case 'other_hub': return `${name} uses another of your hubs. This hub would replace it.`
    case 'teammates_hub': return `${name} uses ${uses.find(({ machine }) => machine === id)?.name ?? 'a teammate'}’s hub. This hub would replace it.`
    case 'removed': return `You took ${name} out of this hub, so Legan doesn’t add it by itself.`
  }
}

const TAKES: Partial<Record<HubPlanLeftOut, string>> = { other_hub: 'Use this hub', teammates_hub: 'Use this hub', removed: 'Add again' }

export function standingIn({ state, reason }: HubPlanComputer, computer: Known, hub: { name: string; on: boolean }, uses: readonly HubUse[] = []): Standing {
  const { name } = computer
  switch (state) {
    case 'needs_tailscale': return { state: 'asks', says: null, why: `${name} needs Tailscale first. Install it there, and the page goes on by itself.`, act: INSTALL }
    case 'needs_approval': return { state: 'asks', says: null, why: `${name} joins by itself after you approve it in Tailscale.`, act: APPROVE }
    case 'joining': return !hub.on ? { state: 'waits', says: { tone: 'neutral', text: 'Joins when the hub is on' }, why: `${name} joins by itself when the hub on ${hub.name} is on.`, act: null }
      : computer.status === 'online' ? { state: 'joining', says: { tone: 'pending', text: 'Joining…' }, why: 'Checking both computers with Tailscale.', act: null }
        : { state: 'waits', says: { tone: 'neutral', text: 'Joins when it’s back' }, why: `Waiting for ${name} to come back.`, act: null }
    case 'joined': return { state: 'joining', says: { tone: 'pending', text: 'Joining…' }, why: `${name} has joined. Waiting for the hub to say so.`, act: null }
    case 'left_out': {
      const left = reason as HubPlanLeftOut
      const act = TAKES[left] ?? null
      return { state: act ? 'offers' : 'unable', says: { tone: null, text: LEFT_OUT[left]?.says ?? 'Left out' }, why: leftOutWhy(left, computer, uses) ?? `${name} can’t join this hub now.`, act }
    }
    case 'blocked': {
      const blocked = reason as HubPlanBlocked
      if (isOwn(blocked)) {
        const { says, why, act } = OWN_BLOCKED[blocked]
        return { state: 'refused', says: { tone: 'error', text: says }, why: why(name, hub.name), act }
      }
      return { state: 'refused', says: { tone: 'error', text: REFUSED[blocked] ?? 'Refused' }, why: refusalText({ by: 'hub', reason: blocked }, name, hub.name), act: AGAIN }
    }
  }
}

export type Joiner = { id: string; name: string; joins: boolean; may: boolean; left: HubPlanLeftOut | null; says: string }

const JOINS: Record<Exclude<HubPlanComputer['state'], 'left_out' | 'blocked'>, string> = { needs_tailscale: 'Needs Tailscale first', needs_approval: 'Needs your approval in Tailscale', joining: 'Joins by itself', joined: 'Uses it already' }

export function joinersOf(before: HubPlanBefore, computers: readonly Known[], uses: readonly HubUse[], out: ReadonlySet<string>): Joiner[] {
  const hub = { name: computers.find(({ id }) => id === before.hub.machine)?.name ?? 'the hub', on: true }
  return before.computers.flatMap((entry): Joiner[] => {
    const computer = computers.find(({ id }) => id === entry.machine)
    if (!computer) return []
    const { id, name, status } = computer
    const { state, reason } = entry
    const says = state === 'left_out' || state === 'blocked' ? standingIn(entry, computer, hub, uses).why
      : status !== 'online' && state !== 'joined' ? 'Joins when it’s back' : JOINS[state]
    const left = state === 'left_out' ? reason as HubPlanLeftOut : null
    const may = !left && state !== 'joined'
    return [{ id, name, left, may, joins: !left && !(may && out.has(id)), says }]
  })
}

export const namedIn = (joiners: readonly Joiner[]): string[] => joiners.filter(({ joins, left }) => joins || left).map(({ id }) => id)

const few = (names: readonly string[]): string => names.length > NAMED ? `${names.length} computers` : and(names)

export function joinersLine(joiners: readonly Joiner[]): string {
  if (!joiners.length) return 'You have no other computer yet. One that you add later can join then.'
  const names = (list: readonly Joiner[]) => list.map(({ name }) => name)
  const [joins, mine, left] = [names(joiners.filter(one => one.joins)), names(joiners.filter(one => one.may && !one.joins)), joiners.filter(one => one.left)]
  const reasons = left.map(({ name, left: reason }) => `${shortName(name)} ${LEFT_OUT[reason!]?.does ?? 'can’t join now'}`)
  return [
    joins.length ? `${few(joins)} will use it.` : 'No other computer will use it yet.',
    left.length > 2 ? `${left.length} others stay out, each for its own reason.` : left.length ? `${reasons.join(' and ')}, so ${left.length === 1 ? 'it stays' : 'they stay'} out.` : '',
    mine.length ? `You left out ${few(mine)}.` : '',
  ].filter(Boolean).join(' ')
}

export const canLeave = (plan: HubPlan | undefined, machine: string): boolean => {
  const state = plan?.computers.find(one => one.machine === machine)?.state
  return !!state && state !== 'joined' && state !== 'left_out'
}

export const reasonOf = ({ reason }: HubPlan['hub']): HubReason | null => reason && reason in REASON_TEXT ? reason as HubReason : null

export type FirstStep = { by: 'tailscale' | 'command' | 'open_computer' | 'press' | 'waits'; title: string; says: string; act: string | null; problem: boolean }

const BY_ITSELF = 'the hub turns on by itself'

function whyBlocked(reason: HubPlan['hub']['reason'], name: string): FirstStep {
  const says = (title: string, text: string, more: Partial<FirstStep> = {}): FirstStep => ({ by: 'press', title, says: text, act: AGAIN, problem: true, ...more })
  switch (reason) {
    case 'paused': return says(`Legan is paused on ${name}`, `Resume it, and ${BY_ITSELF}.`, { by: 'open_computer', act: `Open ${name}`, problem: false })
    case 'too_old': return says(`Run this on ${name}`, 'Legan there is too old to turn on the hub from here.', { by: 'command', act: null, problem: false })
    case 'blocks_incoming': return says(`Tailscale on ${name} blocks incoming connections`, `Allow them in Tailscale there, and ${BY_ITSELF}.`, { by: 'waits', act: null })
    case 'tailscale_stopped': return says(`Start Tailscale on ${name}`, `It’s installed, but it’s off. Start it there, and ${BY_ITSELF}.`, { by: 'tailscale', act: null, problem: false })
    case 'tailscale_unreadable': return says(`Legan can’t read Tailscale on ${name}`, `Check on ${name} that Tailscale is open and asks for nothing.`, { by: 'tailscale' })
    default: return says('The hub isn’t ready yet', (REASON_TEXT[reason as HubReason] ?? REASON_TEXT.failed)(name, 'hub_on'))
  }
}

export function firstStepOf({ state, reason }: HubPlan['hub'], name: string, online: boolean): FirstStep {
  const step = (title: string, says: string, more: Partial<FirstStep> = {}): FirstStep => ({ by: 'waits', title, says, act: null, problem: false, ...more })
  switch (state) {
    case 'needs_tailscale': return step(`Install Tailscale on ${name}`, 'This page goes on by itself when it’s there.', { by: 'tailscale' })
    case 'needs_approval': return step(`Sign ${name} in to Tailscale`, `Do it on ${name} itself. This page goes on by itself.`, { by: 'tailscale' })
    case 'turning_on': return online ? step('Turning on the hub', 'This takes a moment. This page goes on by itself.') : step(`Waiting for ${name}`, `It’s offline. Wake it, or start Legan on it again, and ${BY_ITSELF}.`)
    case 'on': return step('The hub is on', 'This page opens it in a moment.')
    case 'off': return step('Turn on the hub', `The hub on ${name} was turned off, so nothing goes on by itself. Your other computers join when it’s on again.`, { by: 'press', act: 'Turn on' })
    case 'blocked': return whyBlocked(reason, name)
  }
}

export function othersLine({ computers }: HubPlan, known: readonly Known[]): string {
  const inState = (...states: HubPlanComputer['state'][]) => computers.filter(({ state }) => states.includes(state)).flatMap(({ machine }) => known.find(({ id }) => id === machine)?.name ?? [])
  const [asks, goes] = [inState('needs_approval', 'needs_tailscale', 'blocked'), inState('joining', 'joined')]
  if (!asks.length && !goes.length) return 'You can bring them in when the hub is on.'
  return [
    goes.length ? `${few(goes)} ${goes.length === 1 ? 'joins by itself' : 'join by themselves'}.` : '',
    asks.length ? `${few(asks)} ${asks.length === 1 ? 'needs' : 'need'} you after that.` : '',
  ].filter(Boolean).join(' ')
}

export const isStopped = (plan: HubPlan | null | undefined, on: boolean): boolean => on && plan?.hub.state === 'off'

export function hubText(plan: HubPlan | undefined, name: string): { problem: string | null; text: string | null; goesOn: boolean } {
  if (plan?.hub.state === 'blocked') {
    const { title, says, act, by } = whyBlocked(plan.hub.reason, name)
    return { problem: act === AGAIN ? says : `${title}. ${says}`, text: null, goesOn: by === 'open_computer' || by === 'waits' }
  }
  return { problem: null, goesOn: false, text: plan?.hub.state === 'off' ? firstStepOf(plan.hub, name, true).says : null }
}
