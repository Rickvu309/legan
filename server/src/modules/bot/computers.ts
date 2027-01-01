import { hashOf } from './pages.ts'
import type { AgentId, SourcePlace, SourceState } from '../../../../shared/index.ts'
import { can, firstAble, isAgent, listed, nameOf } from '../../platform/agents/agentList.ts'
import { untilUpdated } from '../../platform/updates/updates.ts'
import type { Computer } from '../machines/index.ts'

export type Readiness = { is: 'ready' } | { is: 'other_only'; choose: { agent: AgentId; computer: string } | null } | { is: 'off'; until: string; since: Date | null }

type Seen = Pick<Computer, 'name' | 'os' | 'status' | 'lastSeenAt' | 'pausedAt' | 'agents'>

const seenAt = (computer: Seen): number => (computer.lastSeenAt ? new Date(computer.lastSeenAt).getTime() : 0)
const noWindows = (name: string): string => `${name} is ready on a Mac or a Linux computer. Legan can’t yet keep work inside its own folder on Windows`

export function readiness(all: readonly Seen[], triesWindows: boolean, agent: AgentId = firstAble('botConversation')): Readiness {
  const name = nameOf(agent)
  const itOn = (computer: Seen) => computer.agents.find(({ id }) => id === agent)
  const computers = triesWindows && can(agent, 'windows') ? all : all.filter(c => !/^windows/i.test(c.os ?? ''))
  if (computers.some(c => c.status === 'online' && !c.pausedAt && itOn(c) && !itOn(c)?.problem)) return { is: 'ready' }
  const latest = computers.filter(itOn).toSorted((a, b) => seenAt(b) - seenAt(a))
  const others = latest.length ? [] : computers.flatMap(c => c.agents.flatMap(({ id, problem }) => (isAgent(id) && !problem ? [{ agent: id, computer: c.name, online: c.status === 'online' && !c.pausedAt }] : [])))
  if (others.length) {
    const able = others.find(other => other.online && can(other.agent, 'botConversation'))
    return { is: 'other_only', choose: able ? { agent: able.agent, computer: able.computer } : null }
  }
  if (!latest.length && all.some(itOn)) return { is: 'off', until: noWindows(name), since: null }
  const reachable = latest.filter(c => c.status === 'online')
  const [computer] = [...reachable.filter(c => c.pausedAt), ...reachable, ...latest]
  if (!computer) return { is: 'off', until: `a computer with ${name} is connected in Router`, since: null }
  if (computer.status !== 'online') return { is: 'off', until: `${computer.name} is on`, since: computer.lastSeenAt ? new Date(computer.lastSeenAt) : null }
  if (computer.pausedAt) return { is: 'off', until: `${computer.name} is no longer paused`, since: null }
  return { is: 'off', until: `${name} is ready on ${computer.name}`, since: null }
}

export function toTalk(ready: Readiness, agent: AgentId, routed = false): string {
  const choose = ready.is === 'other_only' ? ready.choose : null
  const how = routed ? 'To talk with me here, choose it in Router for “The conversation with Legan”.' : 'Choose it as your default agent to talk with me here.'
  return `${choose ? `${nameOf(choose.agent)} is ready on “${choose.computer}”. ${how}` : `To talk with me here, connect a computer with ${nameOf(agent)}.`} Until then, each message becomes a piece of work.`
}

export type Wait = { agent?: AgentId; state: string; computer: string | null; guest?: true; unnamed?: SourcePlace['unnamed']; needsCommand?: true } | { refused: { reason: string; text: string } }

type Until = { about: string; until: string; since: Date | null }

const anywhere = (name: string): string => `${name} is ready on one of your computers`

type Says = (computer: string, name: string, guest?: true, command?: boolean) => string

const RULE: Record<Exclude<SourceState, 'ready'> | 'choose', Says> & Partial<Record<string, Says>> = {
  offline: computer => `${computer} is on`,
  paused: computer => `${computer} is no longer paused`,
  agent_missing: (computer, name) => `${name} is ready on ${computer}`,
  agent_not_ready: (computer, name) => `${name} is ready on ${computer}`,
  agent_outdated: (computer, name) => `${name} is up to date on ${computer}`,
  runner_outdated: (computer, _name, _guest, command = false) => untilUpdated(computer, command),
  windows: (_computer, name) => noWindows(name),
  signed_out: (computer, name) => `you sign in to ${name} on ${computer}`,
  expired: (computer, name) => `you sign in to ${name} again on ${computer}`,
  changed: (computer, name) => `you connect ${name} on ${computer} in Router`,
  disconnected: (computer, name) => `you connect ${name} on ${computer} in Router`,
  hub_off: (computer, _name, guest) => guest ? `${computer}’s hub answers` : `the hub on ${computer} answers`,
  hub_limit: computer => `your limit on ${computer}’s hub starts again`,
  source_removed: () => 'you choose another AI for the conversation in Router. The AI address it used is gone',
  source_off: computer => `you turn on the AI address on ${computer} in Router`,
  sources_off: () => 'you choose another AI for the conversation in Router. Legan isn’t using AI addresses of your own at the moment',
  key_refused: computer => `you change the key of the AI address on ${computer}, because it was refused`,
  company_settings: () => 'you choose another AI for the conversation in Router. Company settings on that computer decide which AI it uses',
  only_by_choice: (hub, name, guest) => guest ? `you sign in to ${name} on one of your computers, or choose ${hub}’s hub for the conversation in Router` : anywhere(name),
  choose: () => 'you choose your default computer in Router',
  not_in_order: (_computer, name) => `you say yes again to the cost of an account in your order for ${name}, or choose an account for the conversation in Router`,
  rests: (_computer, name) => `one of the ${name} accounts in your order is back from its limit`,
}

const NOT_OWN: ReadonlySet<SourcePlace['unnamed']> = new Set(['team', 'organization', 'unclear'])

export function answersWhen(wait: Wait | null, all: readonly Seen[], triesWindows: boolean): Until | null {
  if (!wait || 'refused' in wait) return null
  const agent = wait.agent ?? firstAble('botConversation')
  const name = nameOf(agent)
  if (wait.unnamed) {
    const computer = wait.computer ?? 'your computer'
    const notOwn = NOT_OWN.has(wait.unnamed)
    const until = notOwn ? `you sign in to ${name} on ${computer} with your own account` : wait.unnamed === 'key' ? `you sign in to ${name} on ${computer} with a ${listed(agent)?.planSignIn.label}` : `${name} on ${computer} tells Legan which account it uses. Check the sign-in there`
    return { about: `unnamed:${notOwn ? 'own_account' : wait.unnamed}:${hashOf(computer)}`, until, since: null }
  }
  const ready = readiness(all, triesWindows, agent)
  const command = wait.state === 'runner_outdated' && !!wait.needsCommand
  if (wait.computer || wait.state === 'choose' || wait.state === 'rests' || wait.state === 'not_in_order' || ready.is === 'ready') {
    const named = wait.state === 'offline' ? all.filter(c => c.name === wait.computer).toSorted((a, b) => seenAt(b) - seenAt(a))[0] : undefined
    return { about: `waits:${wait.state}:${wait.computer ? hashOf(wait.computer) : ''}${command ? ':command' : ''}`, until: RULE[wait.state]?.(wait.computer ?? 'your computer', name, wait.guest, command) ?? anywhere(name), since: named?.lastSeenAt ? new Date(named.lastSeenAt) : null }
  }
  return ready.is === 'off' ? { about: 'off', until: ready.until, since: ready.since } : { about: 'off', until: anywhere(name), since: null }
}
