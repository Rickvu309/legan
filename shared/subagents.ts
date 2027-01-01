import type { AgentId } from './agents.ts'

export type SubagentState = 'works' | 'waits_for_place' | 'cant_start' | 'asks_main' | 'asks_you' | 'lost' | 'ended'

export type SubagentStoppedBy = 'person' | 'main_agent' | 'with_main'

export type SubagentWaiting = { session: string; state: SubagentState; stoppedBy?: SubagentStoppedBy }

export type SubagentsUsed = { all: number; cached: number; notCounted: number }

export type ChatBuild = { order: string; attempt: string | null; line: 'waits' | 'refused' | 'out' | null; stops: boolean; withChat?: true; lostAt?: string }

export type SubagentsOfChat = {
  subagents: SubagentWaiting[]
  ready: number
  goesOn: 'when_done' | 'after_your_answer' | 'at_limit_end' | 'with_your_message' | null
  until: string | null
  used: SubagentsUsed
  webEnded: string | null
  builds?: ChatBuild[]
}

export type SubagentsWishKind = 'read' | 'ask' | 'work'

export type SubagentsWishState = 'open' | 'sent' | 'no' | 'gone'

export type SubagentsWish = { id: string; chat: string; kind: SubagentsWishKind; text: string | null; outside: boolean; agent: AgentId; at: string }

export type SubagentsWishAnswer = { state: SubagentsWishState; refused?: { reason: string; text: string } }

export type MessagesUsed = { run: string; messages: number }

export type SubagentsChat = { main: SubagentsOfChat; wishes?: SubagentsWish[]; messagesUsed?: MessagesUsed } | { wishes: SubagentsWish[]; messagesUsed?: MessagesUsed } | { messagesUsed: MessagesUsed } | { subagent: { of: string; stoppedBy: SubagentStoppedBy | null } }
