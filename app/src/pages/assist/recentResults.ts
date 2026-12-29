import type { AgentSession, Doc } from '../../../../shared/index.ts'
import { isLive, latestRun } from '../../lib/agent/agentSession.ts'
import { readableDocuments } from './access.ts'
import { sessionDocumentIds } from './sessionDocuments.ts'

export type RecentResult = { id: string; session: string; title: string; kind: 'deck' | 'document'; at: string }

type Made = Pick<AgentSession, 'id' | 'runs' | 'document' | 'activities'> & { documents?: readonly string[] | undefined }

type Listed = Pick<Doc, 'id' | 'title' | 'kind' | 'sample'> & Parameters<typeof readableDocuments>[0][number]

export function recentResults(sessions: readonly Made[], documents: readonly Listed[], reader: Parameters<typeof readableDocuments>[1], most = 3): RecentResult[] {
  const byId = new Map(readableDocuments(documents, reader).map(doc => [doc.id, doc]))
  const latest = new Map<string, RecentResult>()
  for (const session of sessions) {
    const run = latestRun(session)
    const at = run && !isLive(run) && run.state === 'done' && session.activities.at(-1)?.type !== 'elicitation' ? run.endedAt : undefined
    if (!at) continue
    for (const id of sessionDocumentIds(session)) {
      const doc = byId.get(id)
      if (!doc || doc.sample || (latest.get(id)?.at ?? '') >= at) continue
      latest.set(id, { id, session: session.id, title: doc.title || 'Untitled', kind: doc.kind === 'deck' ? 'deck' : 'document', at })
    }
  }
  return [...latest.values()].sort((a, b) => b.at.localeCompare(a.at)).slice(0, most)
}
