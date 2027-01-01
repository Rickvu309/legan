import type { AgentId, Computer } from '../../../../shared/index.ts'
import { AGENTS as LIST } from './agentList.ts'
import { AGENTS, isWindows } from './computer.ts'
import { olderThan } from './minimum.ts'

type Seen = Pick<Computer, 'agents' | 'os' | 'runnerVersion'>

const NOT_LINUX = /^\s*$|^mac|darwin|bsd/i

function getsTools({ os, runnerVersion }: Seen, id: AgentId, version: string): boolean {
  const from = LIST[id].toolsFrom
  return !!from && !!runnerVersion && from.systems.includes('Linux') && !isWindows({ os }) && !NOT_LINUX.test(os) && !olderThan(runnerVersion, from.legan) && !olderThan(version, from.agent)
}

export function slowEnd(computer: Seen, id: AgentId, toolsOn: boolean): { version: string; seconds: number; fixed: string } | null {
  const slow = AGENTS[id].slowEnd
  const agent = computer.agents.find(one => one.id === id)
  if (!toolsOn || !slow || !agent?.version || agent.problem || !getsTools(computer, id, agent.version)) return null
  return !olderThan(agent.version, slow.from) && olderThan(agent.version, slow.fixed) ? { version: agent.version, seconds: slow.seconds, fixed: slow.fixed } : null
}
