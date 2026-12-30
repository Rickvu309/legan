export type SubagentState = 'works' | 'waits_for_place' | 'cant_start' | 'asks_main' | 'asks_you' | 'lost' | 'ended'

export type SubagentStoppedBy = 'person' | 'main_agent' | 'with_main'

export type SubagentWaiting = { name: string; title: string; session: string; state: SubagentState; why?: string; until?: string; stoppedBy?: SubagentStoppedBy }

export type SubagentsUsed = { all: number; cached: number; notCounted: number }

export type SubagentsOfChat = {
  subagents: SubagentWaiting[]
  ready: number
  goesOn: 'when_done' | 'after_your_answer' | 'at_limit_end' | 'with_your_message' | null
  until: string | null
  used: SubagentsUsed
  webEnded: string | null
}

export type SubagentsChat = { main: SubagentsOfChat } | { subagent: { of: string; stoppedBy: SubagentStoppedBy | null } }
