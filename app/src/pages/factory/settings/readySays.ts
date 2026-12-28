import type { AgentId } from '../../../../../shared/index.ts'
import { can } from '../../../lib/agent/computer.ts'
import { agentsThat } from '../kit/agentsThat.ts'

export function readySays(agent: AgentId, builds: boolean): string {
  const [chats, orders] = [can(agent, 'factoryChat'), can(agent, 'builds')]
  if (!chats && !orders) return `Doesn’t work in the Factory yet. Use ${agentsThat('factoryChat', 'builds')}.`
  const now = [chats && 'chats', orders && builds && 'work orders'].filter(Boolean)
  return now.length ? `Ready for ${now.join(' and ')}.` : ''
}
