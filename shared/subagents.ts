import type { AgentId } from './agents.ts'

export type SubagentState = 'works' | 'waits_for_place' | 'cant_start' | 'asks_main' | 'asks_you' | 'lost' | 'ended'

export type SubagentStoppedBy = 'person' | 'main_agent' | 'with_main'

export type SubagentWaiting = { session: string; state: SubagentState; stoppedBy?: SubagentStoppedBy }

export type SubagentsUsed = { all: number; cached: number; notCounted: number; others?: number }

export type ChatBuild = { order: string; attempt: string | null; line: 'waits' | 'refused' | 'out' | null; stops: boolean; withChat?: true; press?: string; leftBy?: string; lostAt?: string }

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

export type SubagentsFile = { id: string; name: string; outside: boolean } | { closed: true }

export type SubagentsWish = { id: string; chat: string; kind: SubagentsWishKind; review?: true; text: string | null; files?: SubagentsFile[]; shows?: string; outside: boolean; agent: AgentId; at: string }

export type SubagentsWishAnswer = { state: SubagentsWishState; refused?: { reason: string; text: string } }

export type MessagesUsed = { run: string; messages: number }

export type SubagentsTalkKind = 'review' | 'question' | 'work'

export type SubagentsTalkState = 'waits' | 'answered' | 'waits_for_chat' | 'works' | 'done' | 'open' | 'agreed' | 'undecided' | 'left' | 'stopped' | 'failed'

export type SubagentsTalk = {
  id: string
  chat: string | null
  agent: AgentId
  asks: 'this' | 'other'
  kind: SubagentsTalkKind
  state: SubagentsTalkState
  round: number
  mostRounds: number
  openPoints: number
  messages: number
  needsYou: boolean
  mayStop: boolean
  why: string | null
  at: string
}

export type SubagentsEarlierTalks = { talks: SubagentsTalk[]; before: string | null }

export type SubagentsPoint = { number: number; text: string }

export type SubagentsTalkMessage = {
  id: string
  chat: string | null
  agent: AgentId
  side: 'asks' | 'answers'
  kind: SubagentsTalkKind
  round: number | null
  at: string
  text: string | null
  missing: 'deleted' | 'closed' | null
  files?: SubagentsFile[]
  filesState?: 'waits' | 'went'
  outside: boolean
  end: { state: 'agreed' | 'open' | 'answered' | 'done' | 'failed' | 'stopped'; points: SubagentsPoint[]; why: string | null } | null
}

export type SubagentsTalkText = {
  talk: SubagentsTalk
  messages: SubagentsTalkMessage[]
  before: string | null
  open: { points: SubagentsPoint[]; answer: SubagentsTalkMessage; reply: SubagentsTalkMessage } | null
}

export type SubagentsTalkSign = { id: string; rev: number; needsYou?: true }

export type MoveSuggestion = { id: string; run: string; machine: string; computer: string; source: string; agent: AgentId; model?: string }

export type SubagentsChat = { moveSuggestion?: MoveSuggestion } & (
  | { moveSuggestion: MoveSuggestion; talks?: SubagentsTalk[]; earlierTalks?: number }
  | { main: SubagentsOfChat; wishes?: SubagentsWish[]; messagesUsed?: MessagesUsed; talks?: SubagentsTalk[]; earlierTalks?: number }
  | { wishes: SubagentsWish[]; messagesUsed?: MessagesUsed; talks?: SubagentsTalk[]; earlierTalks?: number }
  | { messagesUsed: MessagesUsed; talks?: SubagentsTalk[]; earlierTalks?: number }
  | { talks: SubagentsTalk[]; earlierTalks?: number }
  | { subagent: { of: string; stoppedBy: SubagentStoppedBy | null }; talks?: SubagentsTalk[]; earlierTalks?: number }
)
