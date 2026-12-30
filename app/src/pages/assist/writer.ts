import type { AgentSession, SessionActivity } from '../../../../shared/index.ts'

export const isPersons = (a: Pick<SessionActivity, 'type' | 'by'>): boolean => a.type === 'prompt' && !a.by

export const firstAsked = (activities: readonly SessionActivity[]): SessionActivity | undefined => activities.find(isPersons)

export function startedByChat({ activities }: Pick<AgentSession, 'activities'>): { id: string; chat: string } | null {
  const first = activities.find(a => a.type === 'prompt')
  return first?.by?.by === 'agent' ? { id: first.id, chat: first.by.chat } : null
}
