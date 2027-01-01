import type { AgentSession } from '../../../../shared/index.ts'
import { isLive, latestRun, opensTurn } from '../../lib/agent/agentSession.ts'

type Chat = Pick<AgentSession, 'runs' | 'activities'>

type Seen = { after?: string | undefined; stored?: boolean }

export type Next = 'waits' | 'send' | 'stopped' | 'left'

const seen = new Map<string, Seen>()

export function goesOnByItself(chat: Chat): 'waiting' | 'working' | null {
  const run = latestRun(chat)
  if (!run || !isLive(run) || run.state === 'stopping') return null
  const prompt = chat.activities.findLast(a => opensTurn(a) && a.runId === run.id)
  return prompt?.by?.by !== 'legan' ? null : run.state === 'queued' ? 'waiting' : 'working'
}

export const waitForTurnAfter = (requestId: string, run: string | undefined): void => { seen.set(requestId, { after: run }) }

export const forgetWaiting = (requestId: string): void => { seen.delete(requestId) }

export function nextFor(chat: Chat, requestId: string, { isSending, isStored }: { isSending: boolean; isStored: () => boolean }): Next {
  const run = latestRun(chat)
  const known = seen.get(requestId)
  const own = goesOnByItself(chat)
  if (isSending || (isLive(run) && own !== 'waiting')) {
    seen.set(requestId, { ...(isSending && known), stored: known?.stored || isStored() })
    return 'waits'
  }
  if (!known) return 'left'
  if (known.after && known.after === run?.id) return 'waits'
  if (run?.state === 'waiting_input') return 'left'
  if (run?.state === 'stopped' && run.interrupted !== true) return 'stopped'
  return known.stored && !isStored() ? 'left' : 'send'
}
