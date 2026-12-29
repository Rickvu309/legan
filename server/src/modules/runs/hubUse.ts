import { listed, nameOf } from '../../platform/agents/agentList.ts'
import { isHubKey } from '../machines/index.ts'

const agentAt = (source: string): string => source.split('/')[0] ?? ''

export function hubRefusal(source: string | null | undefined): { reason: 'hub_not_for_agent'; error: string } | null {
  if (!source || !isHubKey(source)) return null
  const agent = agentAt(source)
  if (listed(agent)?.protocol !== 'openai-chat') return null
  return { reason: 'hub_not_for_agent', error: `${nameOf(agent)} can’t use a hub yet. Choose another account for it, then send this again.` }
}
