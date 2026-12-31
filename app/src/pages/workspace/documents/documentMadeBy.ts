import type { AgentSession, Doc, Issue, SessionActivity, SessionRun } from '../../../../../shared/index.ts'
import { isUnread, latestRun } from '../../../lib/agent/agentSession.ts'
import { isOwnChat } from '../../../lib/rights/rights.ts'

type Thread = Pick<AgentSession, 'id' | 'issue' | 'document' | 'documents' | 'createdAt'> & {
  activities: readonly Pick<SessionActivity, 'at'>[]
  runs: readonly Pick<SessionRun, 'endedAt' | 'startedAt'>[]
}

type Item = Pick<Issue, 'id' | 'title'>

const touchedAt = (s: Thread): string => [s.createdAt, ...s.activities.map(a => a.at), ...s.runs.map(r => r.endedAt ?? r.startedAt)].filter(Boolean).sort().at(-1) ?? ''

const touches = (s: Thread, id: string): boolean => s.document === id || !!s.documents?.includes(id)

export const unseenResults = (id: string, sessions: readonly AgentSession[]): string[] =>
  sessions.filter(s => touches(s, id) && latestRun(s)?.state === 'done' && isUnread(s) && isOwnChat(s)).map(s => s.id)

export function workOf<S extends Thread, I extends Item>(doc: Pick<Doc, 'id' | 'issue'>, sessions: readonly S[], issues: readonly I[]) {
  const threads = sessions.filter(s => touches(s, doc.id)).sort((a, b) => touchedAt(b).localeCompare(touchedAt(a)))
  const ids = [...new Set([doc.issue, ...threads.map(s => s.issue)].filter(Boolean))]
  const chat = threads.find(s => s.document === doc.id) ?? threads.reduce<S | null>((first, s) => !first || (s.createdAt ?? '') < (first.createdAt ?? '') ? s : first, null)
  return { threads, items: ids.map(id => issues.find(i => i.id === id)).filter((i): i is I => Boolean(i)), chat }
}

export const threadTitle = (session: Pick<AgentSession, 'title' | 'issue'>, issues: readonly Item[]): string => session.title?.trim() || issues.find(i => i.id === session.issue)?.title || 'Untitled thread'
