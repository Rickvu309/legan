import type { AgentSession } from '../../../../shared/index.ts'

type DeckWork = { items?: readonly { id: string }[]; chat?: { id: string } | null }

export function deckTarget({ items = [], chat = null }: DeckWork = {}, sessions: readonly Pick<AgentSession, 'id' | 'issue'>[] = []): { issue: string | null; session: string | null } {
  const item = items[0]
  if (item) return { issue: item.id, session: sessions.find(s => s.issue === item.id)?.id ?? null }
  return { issue: null, session: chat?.id ?? null }
}
