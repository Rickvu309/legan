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

export type BotPage = { entries: BotEntry[]; before: string | null; after?: string | null }

export type BotHit = Pick<BotEntry, 'id' | 'at' | 'kind' | 'subkind' | 'author' | 'origin' | 'channel' | 'itemId'> & { text: string }

export type BotFound = { hits: BotHit[]; before: string | null }

export type BotDay = { day: string; zone: string; messages: number; said: string; seen: string }

export type BotChange = { id: string; entry: BotEntry | null }

export type BotAnswering = { turn: string; run: string | null }

export type BotNews = { changes: BotChange[]; answering?: BotAnswering | null }

export type BotState = { account: string; on: boolean; until: string | null; answering: BotAnswering | null; subagents?: boolean; linesUp?: true }

export type BotNoticeKind = 'needs_you' | 'finished' | 'failed' | 'due'

export type BotNoticeMode = 'at_once' | 'morning' | 'off'

export type BotNotices = {
  kinds: Record<BotNoticeKind, BotNoticeMode>
  quiet: { from: string; to: string }
  dailyLimit: number
  note: string | null
  noteTakesOver: boolean
  pause: { since: string; until: string | null } | null
  destination: string
  connected: Record<string, boolean>
  carries: Record<string, boolean>
  zone: { own: string | null; workspace: string | null; used: string }
  reads?: { on: boolean; lastAt: string | null }
  hubOff: boolean
}

export type BotNoticesChange = {
  kinds?: Partial<Record<BotNoticeKind, BotNoticeMode>>
  quiet?: { from: string; to: string }
  dailyLimit?: number
  note?: string | null
  pause?: 'off' | 'tomorrow' | 'week' | 'until_on'
  destination?: string
  zone?: string | null
  mayRead?: boolean
  hubOff?: boolean
}

export type BotFact = { id: string; text: string; savedAt: string }

export type BotClosedFact = BotFact & { closedAt: string; replacedBy: string | null }

export type BotFacts = { facts: BotFact[]; closed: BotClosedFact[]; pausedSince: string | null }
