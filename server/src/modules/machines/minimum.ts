import { listed } from '../../platform/agents/agentList.ts'
import { isBehind } from './install.ts'
import type { ComputerAgent } from './mirror.ts'

export const numbersOf = (version: string | null): string | null => version?.split(/[-+]/)[0] ?? null

export function withMinimum(agent: ComputerAgent, os: string): ComputerAgent {
  if (agent.problem) return agent
  const known = listed(agent.id)
  const oldest = known && (os.startsWith('macOS') ? known.oldestOnMac : known.oldest)
  const version = numbersOf(agent.version)
  const tooOld = oldest === null || (version !== null && /^\d+\.\d+\.\d+$/.test(version) && isBehind(version, oldest))
  return tooOld ? { ...agent, problem: 'outdated' } : agent
}
