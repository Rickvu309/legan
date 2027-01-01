import type { AgentSession, MessagesUsed, SubagentsChat } from '../../../../shared/index.ts'
import { latestRun, sessionState } from '../../lib/agent/agentSession.ts'
import { isOwnChat } from '../../lib/rights/rights.ts'
import { seesSubagents } from './seesSubagents.ts'
import { asksFirst } from './askFirst.ts'
import type { Reason } from './threadVoice.ts'

type Chat = Pick<AgentSession, 'id' | 'runs' | 'activities' | 'wishes'> & { mine?: unknown }

const WRITES = 'mcp__legan__message_chat'

export const GO_ON = 'Go on. You may send more messages to other chats.'

export const wroteToChats = (chat: Chat): boolean => isOwnChat(chat) && chat.activities.some(({ action }) => action?.tool === WRITES || !!action?.folded?.tools[WRITES])

export function usedHere(chat: Chat, read: SubagentsChat | null): MessagesUsed | null {
  const used = read && 'messagesUsed' in read ? read.messagesUsed : undefined
  if (!used || used.run !== latestRun(chat)?.id || sessionState(chat) !== 'complete' || asksFirst(chat) || !seesSubagents(chat)) return null
  return used
}

export const messagesUsedLine = ({ messages }: MessagesUsed): string => `This request has used its ${messages} messages to other chats. Let Legan go on if it isn’t done yet.`

export const usedAloud = (used: MessagesUsed): Reason[] => [{ key: `${used.run}\nmessages`, text: messagesUsedLine(used) }]
