import type { SessionRun } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'
import { isLive, latestRun } from '../../lib/agent/agentSession.ts'

type Rerun = NonNullable<NonNullable<AppState['rerunning']>[string]>
type WithRuns = { runs: readonly SessionRun[] }

export function pendingRerun(session: WithRuns, rerun: Rerun | null | undefined): SessionRun | null {
  const last = latestRun(session)
  if (!rerun || !last || rerun.from !== last.id || isLive(last)) return null
  return { id: rerun.from + ':again', state: 'queued', startedAt: rerun.at, agent: last.agent, ...(last.model && { model: last.model }) }
}

export function withRerun<S extends WithRuns>(session: S, rerun: Rerun | null | undefined): S {
  const run = pendingRerun(session, rerun)
  return run ? { ...session, runs: [...session.runs, run] } : session
}
