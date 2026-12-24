import type { Computer } from '../machines/index.ts'

export type Readiness = { is: 'ready' } | { is: 'codex_only' } | { is: 'off'; until: string; since: Date | null }

type Seen = Pick<Computer, 'name' | 'status' | 'lastSeenAt' | 'pausedAt' | 'agents'>

const seenAt = (computer: Seen): number => (computer.lastSeenAt ? new Date(computer.lastSeenAt).getTime() : 0)
const claudeOf = (computer: Seen) => computer.agents.find(agent => agent.id === 'claude')

export function readiness(computers: readonly Seen[]): Readiness {
  if (computers.some(c => c.status === 'online' && !c.pausedAt && claudeOf(c) && !claudeOf(c)?.problem)) return { is: 'ready' }
  const latest = computers.filter(claudeOf).toSorted((a, b) => seenAt(b) - seenAt(a))
  if (!latest.length && computers.some(c => c.agents.some(agent => agent.id === 'codex' && !agent.problem))) return { is: 'codex_only' }
  const reachable = latest.filter(c => c.status === 'online')
  const [computer] = [...reachable.filter(c => c.pausedAt), ...reachable, ...latest]
  if (!computer) return { is: 'off', until: 'a computer with Claude Code is connected in Settings, Computers', since: null }
  if (computer.status !== 'online') return { is: 'off', until: `${computer.name} is on`, since: computer.lastSeenAt ? new Date(computer.lastSeenAt) : null }
  if (computer.pausedAt) return { is: 'off', until: `${computer.name} is no longer paused`, since: null }
  return { is: 'off', until: `Claude Code is ready on ${computer.name}`, since: null }
}
