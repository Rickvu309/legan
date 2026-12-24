import type { Computer } from '../machines/index.ts'

export type Readiness = { is: 'ready' } | { is: 'codex_only' } | { is: 'off'; until: string; since: Date | null }

type Seen = Pick<Computer, 'name' | 'os' | 'status' | 'lastSeenAt' | 'pausedAt' | 'agents'>

const seenAt = (computer: Seen): number => (computer.lastSeenAt ? new Date(computer.lastSeenAt).getTime() : 0)
const claudeOf = (computer: Seen) => computer.agents.find(agent => agent.id === 'claude')

const NO_WINDOWS = 'Claude Code is ready on a Mac or a Linux computer. Legan can’t yet keep work inside its own folder on Windows'

export function readiness(all: readonly Seen[], triesWindows: boolean): Readiness {
  const computers = triesWindows ? all : all.filter(c => !/^windows/i.test(c.os ?? ''))
  if (computers.some(c => c.status === 'online' && !c.pausedAt && claudeOf(c) && !claudeOf(c)?.problem)) return { is: 'ready' }
  const latest = computers.filter(claudeOf).toSorted((a, b) => seenAt(b) - seenAt(a))
  if (!latest.length && computers.some(c => c.agents.some(agent => agent.id === 'codex' && !agent.problem))) return { is: 'codex_only' }
  if (!latest.length && all.some(claudeOf)) return { is: 'off', until: NO_WINDOWS, since: null }
  const reachable = latest.filter(c => c.status === 'online')
  const [computer] = [...reachable.filter(c => c.pausedAt), ...reachable, ...latest]
  if (!computer) return { is: 'off', until: 'a computer with Claude Code is connected in Settings, Computers', since: null }
  if (computer.status !== 'online') return { is: 'off', until: `${computer.name} is on`, since: computer.lastSeenAt ? new Date(computer.lastSeenAt) : null }
  if (computer.pausedAt) return { is: 'off', until: `${computer.name} is no longer paused`, since: null }
  return { is: 'off', until: `Claude Code is ready on ${computer.name}`, since: null }
}

export type Wait = { state: string; computer: string | null }

type Until = { about: string; until: string; since: Date | null }

const ANY = 'Claude Code is ready on one of your computers'

const RULE: Partial<Record<string, (computer: string) => string>> = {
  offline: computer => `${computer} is on`,
  paused: computer => `${computer} is no longer paused`,
  agent_missing: computer => `Claude Code is ready on ${computer}`,
  agent_not_ready: computer => `Claude Code is ready on ${computer}`,
  agent_outdated: computer => `Claude Code is up to date on ${computer}`,
  runner_outdated: computer => `Legan on ${computer} has updated itself. It does that when it is idle`,
  windows: () => NO_WINDOWS,
  signed_out: computer => `you sign in to Claude Code on ${computer}`,
  expired: computer => `you sign in to Claude Code again on ${computer}`,
  changed: computer => `you connect Claude Code on ${computer} in Settings, Computers`,
  disconnected: computer => `you connect Claude Code on ${computer} in Settings, Computers`,
  hub_off: computer => `the hub on ${computer} is on`,
  choose: () => 'you choose your default computer in Settings, Computers',
}

export function answersWhen(wait: Wait | null, all: readonly Seen[], triesWindows: boolean): Until | null {
  const ready = readiness(all, triesWindows)
  if (wait && (wait.computer || wait.state === 'choose' || ready.is === 'ready')) {
    const named = wait.state === 'offline' ? all.filter(c => c.name === wait.computer).toSorted((a, b) => seenAt(b) - seenAt(a))[0] : undefined
    return { about: `waits:${wait.state}:${wait.computer ?? ''}`, until: RULE[wait.state]?.(wait.computer ?? 'your computer') ?? ANY, since: named?.lastSeenAt ? new Date(named.lastSeenAt) : null }
  }
  if (ready.is === 'ready') return null
  return ready.is === 'off' ? { about: 'off', until: ready.until, since: ready.since } : { about: 'off', until: ANY, since: null }
}
