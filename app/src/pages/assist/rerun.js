import { isLive, latestRun } from '../../lib/agent/agentSession.ts'

export function pendingRerun(session, rerun) {
  const last = latestRun(session)
  if (!rerun || !last || rerun.from !== last.id || isLive(last)) return null
  return { id: rerun.from + ':again', state: 'queued', startedAt: rerun.at, agent: last.agent, ...(last.model && { model: last.model }) }
}

export function withRerun(session, rerun) {
  const run = pendingRerun(session, rerun)
  return run ? { ...session, runs: [...session.runs, run] } : session
}
