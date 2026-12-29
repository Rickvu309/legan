import type { AgentId } from '../../../../../shared/index.ts'
import { anyAgent, can } from '../../../lib/agent/computer.ts'

export function readySays(agent: AgentId, builds: boolean): string {
  const [chats, orders] = [can(agent, 'factoryChat'), can(agent, 'builds')]
  if (!chats && !orders) return `Doesn’t work in the Factory yet. Use ${anyAgent('builds')}.`
  const now = [chats && 'chats', orders && builds && 'work orders'].filter(Boolean)
  return now.length ? `Ready for ${now.join(' and ')}.` : ''
}
