import { isLive, latestRun } from '../../../lib/agent/agentSession.ts'

export function documentRun(state, documentId) {
  if (!documentId) return null
  return state.agentSessions?.find(session => {
    const run = latestRun(session)
    if (!isLive(run)) return false
    const record = state.agentRuns?.find(r => r.id === run.id)
    const issue = session.issue ? state.issues?.find(i => i.id === session.issue) : null
    return (record?.document ?? issue?.document ?? session.document) === documentId
  }) ?? null
}
