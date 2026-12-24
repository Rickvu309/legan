export type BotEntry = {
  id: string
  seq: number
  kind: 'message' | 'card' | 'notice' | 'question'
  subkind: string | null
  author: 'person' | 'legan'
  origin: 'own' | 'outside' | 'legan'
  channel: string
  itemId: string | null
  text: string | null
  content: Record<string, unknown>
  reason: string | null
  heldBack: string | null
  belongsTo: string | null
  version: number
  expiresAt: string | null
  answer: string | null
  answeredAt: string | null
  at: string
  changedAt: string
}

export type BotPage = { entries: BotEntry[]; before: string | null }

export type BotChange = { id: string; entry: BotEntry | null }

export type BotAnswering = { turn: string; run: string | null }

export type BotNews = { changes: BotChange[]; answering?: BotAnswering | null }

export type BotState = { account: string; on: boolean; until: string | null; answering: BotAnswering | null }
