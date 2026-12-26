import { isBehind } from './install.ts'
import type { ComputerAgent } from './store.ts'

const OLDEST: Partial<Record<string, string>> = { claude: '2.1.319', codex: '0.139.0' }
const OLDEST_ON_MAC: typeof OLDEST = { ...OLDEST, codex: '0.156.0' }

export function withMinimum(agent: ComputerAgent, os: string): ComputerAgent {
  const oldest = (os.startsWith('macOS') ? OLDEST_ON_MAC : OLDEST)[agent.id]
  const tooOld = !agent.problem && oldest !== undefined && /^\d+\.\d+\.\d+$/.test(agent.version) && isBehind(agent.version, oldest)
  return tooOld ? { ...agent, problem: 'outdated' } : agent
}
