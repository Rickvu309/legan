import type { AgentId, Computer } from '../../../../shared/index.ts'
import { AGENTS as LIST } from './agentList.ts'
import { olderThan } from './minimum.ts'

type Seen = Pick<Computer, 'agents' | 'os' | 'runnerVersion'>

export type SlowEnd = (computer: Seen) => { version: string; seconds: number; fixed: string } | null

const NOT_LINUX = /^\s*$|^mac|^windows|darwin|bsd/i

function getsTools({ os, runnerVersion }: Seen, id: AgentId, version: string): boolean {
  const from = LIST[id].toolsFrom
  return !!from && !!runnerVersion && from.systems.includes('Linux') && !NOT_LINUX.test(os) && !olderThan(runnerVersion, from.legan) && !olderThan(version, from.agent)
}

export function slowEnd(id: AgentId, { from, fixed, seconds }: { from: string; fixed: string; seconds: number }): SlowEnd {
  return computer => {
    const agent = computer.agents.find(one => one.id === id)
    if (!agent?.version || agent.problem || !getsTools(computer, id, agent.version)) return null
    return !olderThan(agent.version, from) && olderThan(agent.version, fixed) ? { version: agent.version, seconds, fixed } : null
  }
}
