import { listed } from '../../platform/agents/agentList.ts'
import { isBehind } from './install.ts'
import type { ComputerAgent } from './mirror.ts'

export function withMinimum(agent: ComputerAgent, os: string): ComputerAgent {
  if (agent.problem) return agent
  const known = listed(agent.id)
  const oldest = known && (os.startsWith('macOS') ? known.oldestOnMac : known.oldest)
  const tooOld = oldest === null || (agent.version !== null && /^\d+\.\d+\.\d+$/.test(agent.version) && isBehind(agent.version, oldest))
  return tooOld ? { ...agent, problem: 'outdated' } : agent
}
