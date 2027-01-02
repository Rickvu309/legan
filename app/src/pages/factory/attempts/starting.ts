import type { AgentRun, AgentSession, SessionActivity, WorkAttempt } from '../../../../../shared/index.ts'
import { runsOf } from './runs.ts'

export const STARTING = 'Starting'

export type Startable = { workAttempts?: readonly WorkAttempt[] | undefined; agentRuns?: readonly AgentRun[] | undefined; agentSessions?: readonly AgentSession[] | undefined }

const STEPS: ReadonlySet<SessionActivity['type']> = new Set(['thought', 'action', 'elicitation', 'response', 'error'])

export function isStarting(attempt: Pick<WorkAttempt, 'order' | 'n' | 'run' | 'state'>, records: readonly AgentRun[] | undefined, session: Pick<AgentSession, 'activities'> | undefined): boolean {
  if (attempt.state !== 'queued' && attempt.state !== 'running') return false
  const run = runsOf(attempt, records).at(-1)
  if (attempt.state === 'queued') return !!run && !run.queuedCause && !run.queuedReason
  if (!session) return false
  const id = run?.id ?? attempt.run
  const last = session.activities.findLast(one => one.runId === id && (one.type === 'prompt' || STEPS.has(one.type)))
  return !last || last.type === 'prompt'
}

export const startingIn = ({ workAttempts = [], agentRuns, agentSessions = [] }: Startable): string =>
  workAttempts.filter(one => (one.state === 'queued' || one.state === 'running') && isStarting(one, agentRuns, agentSessions.find(session => session.id === one.session))).map(one => one.id).join(' ')

export const startsNow = (starting: string, attempt: string | null | undefined): boolean => !!attempt && starting.split(' ').includes(attempt)
