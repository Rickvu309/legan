import type { AgentSession } from '../../../../shared/index.ts'
import { isOwnChat } from '../../lib/rights/rights.ts'
import { getState } from '../../lib/store.ts'

export const seesSubagents = (chat: { id: string; mine?: unknown }): boolean => getState().subagentsHere === true && isOwnChat(chat)

export function moveSign(chat: Pick<AgentSession, 'id' | 'runs' | 'moveSuggestion'> & { mine?: unknown }): string | null {
  const sign = chat.moveSuggestion
  const run = chat.runs.at(-1)
  if (!sign || !run || sign.run !== run.id || run.state !== 'running' || (run.moving && !['canceled', 'refused'].includes(run.moving.state))) return null
  return getState().computer.subagents?.on && seesSubagents(chat) ? sign.id : null
}
