import { hashOf } from './pages.ts'
import type { SourceState } from '../../../../shared/index.ts'
import { isAgent, mayPick } from '../../platform/agents/agentList.ts'
import type { Computer } from '../machines/index.ts'

export type Readiness = { is: 'ready' } | { is: 'other_only' } | { is: 'off'; until: string; since: Date | null }

type Seen = Pick<Computer, 'name' | 'os' | 'status' | 'lastSeenAt' | 'pausedAt' | 'agents'>

const seenAt = (computer: Seen): number => (computer.lastSeenAt ? new Date(computer.lastSeenAt).getTime() : 0)
const claudeOf = (computer: Seen) => computer.agents.find(agent => mayPick(agent.id, 'botConversation'))
const onlyWorks = (id: string): boolean => isAgent(id) && !mayPick(id, 'botConversation')

const NO_WINDOWS = 'Claude Code is ready on a Mac or a Linux computer. Legan can’t yet keep work inside its own folder on Windows'

export function readiness(all: readonly Seen[], triesWindows: boolean): Readiness {
  const computers = triesWindows ? all : all.filter(c => !/^windows/i.test(c.os ?? ''))
  if (computers.some(c => c.status === 'online' && !c.pausedAt && claudeOf(c) && !claudeOf(c)?.problem)) return { is: 'ready' }
  const latest = computers.filter(claudeOf).toSorted((a, b) => seenAt(b) - seenAt(a))
  if (!latest.length && computers.some(c => c.agents.some(agent => onlyWorks(agent.id) && !agent.problem))) return { is: 'other_only' }
  if (!latest.length && all.some(claudeOf)) return { is: 'off', until: NO_WINDOWS, since: null }
  const reachable = latest.filter(c => c.status === 'online')
  const [computer] = [...reachable.filter(c => c.pausedAt), ...reachable, ...latest]
  if (!computer) return { is: 'off', until: 'a computer with Claude Code is connected in Router', since: null }
  if (computer.status !== 'online') return { is: 'off', until: `${computer.name} is on`, since: computer.lastSeenAt ? new Date(computer.lastSeenAt) : null }
  if (computer.pausedAt) return { is: 'off', until: `${computer.name} is no longer paused`, since: null }
  return { is: 'off', until: `Claude Code is ready on ${computer.name}`, since: null }
}

export type Wait = { state: string; computer: string | null; guest?: true }

type Until = { about: string; until: string; since: Date | null }

const ANY = 'Claude Code is ready on one of your computers'

const RULE: Record<Exclude<SourceState, 'ready'> | 'choose', (computer: string, guest?: true) => string> & Partial<Record<string, (computer: string, guest?: true) => string>> = {
  offline: computer => `${computer} is on`,
  paused: computer => `${computer} is no longer paused`,
  agent_missing: computer => `Claude Code is ready on ${computer}`,
  agent_not_ready: computer => `Claude Code is ready on ${computer}`,
  agent_outdated: computer => `Claude Code is up to date on ${computer}`,
  runner_outdated: computer => `Legan on ${computer} has updated itself. It does that when it is idle`,
  windows: () => NO_WINDOWS,
  signed_out: computer => `you sign in to Claude Code on ${computer}`,
  expired: computer => `you sign in to Claude Code again on ${computer}`,
  changed: computer => `you connect Claude Code on ${computer} in Router`,
  disconnected: computer => `you connect Claude Code on ${computer} in Router`,
  hub_off: (computer, guest) => guest ? `${computer}’s hub answers` : `the hub on ${computer} answers`,
  hub_limit: computer => `your limit on ${computer}’s hub starts again`,
  source_removed: () => 'you choose another AI for the conversation in Router. The AI address it used is gone',
  source_off: computer => `you turn on the AI address on ${computer} in Settings, Computers`,
  sources_off: () => 'you choose another AI for the conversation in Router. Legan isn’t using AI addresses of your own at the moment',
  key_refused: computer => `you change the key of the AI address on ${computer}, because it was refused`,
  company_settings: () => 'you choose another AI for the conversation in Router. Company settings on that computer decide which AI it uses',
  only_by_choice: (hub, guest) => guest ? `you sign in to Claude Code on one of your computers, or choose ${hub}’s hub for the conversation in Router` : ANY,
  choose: () => 'you choose your default computer in Router',
}

export function answersWhen(wait: Wait | null, all: readonly Seen[], triesWindows: boolean): Until | null {
  if (!wait) return null
  const ready = readiness(all, triesWindows)
  if (wait.computer || wait.state === 'choose' || ready.is === 'ready') {
    const named = wait.state === 'offline' ? all.filter(c => c.name === wait.computer).toSorted((a, b) => seenAt(b) - seenAt(a))[0] : undefined
    return { about: `waits:${wait.state}:${wait.computer ? hashOf(wait.computer) : ''}`, until: RULE[wait.state]?.(wait.computer ?? 'your computer', wait.guest) ?? ANY, since: named?.lastSeenAt ? new Date(named.lastSeenAt) : null }
  }
  return ready.is === 'off' ? { about: 'off', until: ready.until, since: ready.since } : { about: 'off', until: ANY, since: null }
}
