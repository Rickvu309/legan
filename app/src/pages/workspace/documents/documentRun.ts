import type { AgentRun, Issue } from '../../../../../shared/index.ts'
import { isLive, latestRun } from '../../../lib/agent/agentSession.ts'

type RunSession = { issue?: string | null; document?: string | null; runs: readonly { id: string; state?: string }[] }

type RunsState<S> = {
  agentSessions?: readonly S[]
  agentRuns?: readonly Pick<AgentRun, 'id' | 'document'>[]
  issues?: readonly Pick<Issue, 'id' | 'document'>[]
}

export function documentRun<S extends RunSession>(state: RunsState<S>, documentId: string | null | undefined): S | null {
  if (!documentId) return null
  return state.agentSessions?.find(session => {
    const run = latestRun(session)
    if (!run || !isLive(run)) return false
    const record = state.agentRuns?.find(r => r.id === run.id)
    const issue = session.issue ? state.issues?.find(i => i.id === session.issue) : null
    return (record?.document ?? issue?.document ?? session.document) === documentId
  }) ?? null
}
